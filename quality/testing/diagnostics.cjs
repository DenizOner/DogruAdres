'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const storage=new AsyncLocalStorage();
let defaultTestContextResolver=null;
const DIAGNOSTIC_ADAPTER=Symbol.for('dogruadres.test.diagnosticAdapter');
let commandContextCache=null;
const testLedgers=new Map();
function getTestLedger(testId,seed={}) {
 const key=String(testId||'');
 if(!key)return null;
 let ledger=testLedgers.get(key);
 if(!ledger){
  // Keep the AsyncLocalStorage context itself as the ledger. A shallow copy
  // causes declaration flags (for example fixtureStateDeclared) to diverge
  // when the adapter deliberately resets them after its entry declaration.
  // Runtime hook/matcher captures then update one object while terminal
  // records read the stale copy. Reusing this mutable per-test object keeps
  // callback, hook, matcher and terminal evidence on the same lifecycle.
  ledger=seed&&typeof seed==='object'?seed:{};
  ledger.id=key;
  if(!Array.isArray(ledger.gateResults))ledger.gateResults=[];
  if(ledger.lastGateResult===undefined)ledger.lastGateResult=null;
  testLedgers.set(key,ledger);
 }else if(seed&&typeof seed==='object'&&seed!==ledger){
  for(const [name,value] of Object.entries(seed)){
   if(name==='gateResults'){
    if(Array.isArray(value)&&value!==ledger.gateResults)ledger.gateResults.push(...value.map(snapshot));
   }else if(ledger[name]===undefined||ledger[name]===null){
    ledger[name]=value;
   }
  }
  seed.gateResults=ledger.gateResults;
 }
 // Do not allow an accidental long-running worker to retain unlimited test state.
 if(testLedgers.size>2000){
  const oldest=testLedgers.keys().next().value;
  if(oldest!==key)testLedgers.delete(oldest);
 }
 return ledger;
}

function mergeObservedGateInputs(inputData,context){
 const base=inputData&&typeof inputData==='object'&&!Array.isArray(inputData)
  ? inputData
  : (inputData==null?{}:{declaredInput:inputData});
 const sourceGates=[
  ...(context?.declaredContext?.intermediateGateResults||[]),
  ...(context?.gateResults||[])
 ];
 const eligibleGates=sourceGates.filter(gate=>
  Object.prototype.hasOwnProperty.call(gate,'expected')||
  Object.prototype.hasOwnProperty.call(gate,'actual')
 );
 const observedGateInputs=eligibleGates.slice(-100).map(gate=>({
  gate:gate.gate||gate.method||gate.name||'unnamed-gate',
  status:gate.status||'UNKNOWN',
  expected:gate.expected,
  actual:gate.actual
 }));
 const observedGateInputsTotal=Math.max(
  eligibleGates.length,
  context?.gateInputsTotal||0,
  context?.declaredContext?.intermediateGateResults?.length||0
 );
 return {
  ...base,
  observedGateInputs,
  observedGateInputsTotal,
  observedGateInputsOmitted:Math.max(0,observedGateInputsTotal-observedGateInputs.length)
 };
}
function summarizeGateResults(gates,omitted=0){
 const statuses=gates.map(gate=>String(gate?.status||'UNKNOWN').toUpperCase());
 const passed=statuses.filter(status=>status==='PASS').length;
 const failed=statuses.filter(status=>status==='FAIL').length;
 const skipped=statuses.filter(status=>status==='SKIP'||status==='SKIPPED').length;
 const unclassified=statuses.length-passed-failed-skipped;
 const total=statuses.length+omitted;
 const outcome=failed?'FAIL':omitted?'INCOMPLETE':unclassified?'UNCLASSIFIED':total?'PASS':'NO_ASSERTION_GATES';
 return {total,recorded:statuses.length,omitted,passed,failed,skipped,unclassified,outcome};
}
// Track the callback body of assert.throws()/assert.rejects() separately from
// the enclosing test context, so expected negative cases are not false FAIL gates.

function isDiagnosticObject(value) {
 return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function buildScenarioReport(fields = {}, event = 'TEST_CASE_PASS', context = null) {
 const declared = context?.declaredContext || {};
 const automatic = context?.automaticContext || {};
 const testName = fields.testName || context?.name || 'unnamed test scenario';
 const testFile = fields.testFile || context?.file || null;
 const scenarioCandidates=[
  fields.scenario,
  declared.scenario,
  automatic.scenario,
  context?.scenario
 ];
 // Empty objects are truthy in JavaScript but are not usable scenario
 // records. Select the first candidate with a non-empty scenario name.
 const scenario=scenarioCandidates.find(candidate=>
  isDiagnosticObject(candidate)&&
  typeof candidate.name==='string'&&
  candidate.name.trim().length>0
 )||{
  name:redactString(testName),
  source:'terminal-scenario-report',
  file:testFile
 };
 const initialState = fields.initialState ?? declared.initialState ?? automatic.initialState ??
  { captureSource: 'terminal-scenario-report-runtime', ...runtimeSnapshot() };
 const inputDataSource = fields.inputData ?? declared.inputData ?? automatic.inputData ?? {};
 // The current terminal event has already snapshotted its fields. For the
 // scenario report, restore the original callback arguments from the per-test
 // ledger so appendRecord can apply the bounded per-item snapshot and preserve
 // the callback arguments as a semantic JSON array for machine consumers.
 const originalCallbackArguments = context?.automaticContext?.inputData?.callbackArguments;
 const inputData = Array.isArray(originalCallbackArguments)
  ? { ...inputDataSource, callbackArguments: originalCallbackArguments }
  : inputDataSource;
 const intermediateGateResults = Array.isArray(fields.intermediateGateResults)
  ? fields.intermediateGateResults
  : Array.isArray(declared.intermediateGateResults)
   ? declared.intermediateGateResults
   : Array.isArray(context?.gateResults) ? context.gateResults : [];
 const terminalStatus = fields.status || event.replace(/^TEST_CASE_/, '') || 'COMPLETED';
 const expected = fields.expected ?? declared.expected ?? automatic.expected ??
  { status: 'PASS', source: 'terminal-scenario-report-contract' };
 const actual = fields.actual ?? declared.actual ?? automatic.actual ?? { status: terminalStatus };
 const sections = {
  scenario: isDiagnosticObject(scenario) && typeof scenario.name === 'string' && scenario.name.trim().length > 0,
  initialState: isDiagnosticObject(initialState) && Object.keys(initialState).length > 0,
  inputData: isDiagnosticObject(inputData) && Object.keys(inputData).length > 0,
  intermediateGateResults: Array.isArray(intermediateGateResults),
  expected: expected !== null && expected !== undefined,
  actual: actual !== null && actual !== undefined
 };
 const missing = Object.entries(sections).filter(([, complete]) => !complete).map(([name]) => name);
 return {
  scenarioReportSchema: 'da-test-scenario-report-v1',
  reportStatus: missing.length ? 'INCOMPLETE' : 'COMPLETE',
  reportMissingSections: missing,
  testId: fields.testId ?? context?.id ?? null,
  testName: redactString(testName),
  testFile,
  testLine: fields.testLine ?? context?.line ?? null,
  testOutcome: actual?.status || terminalStatus,
  scenario,
  initialState,
  inputData,
  intermediateGateResults,
  expected,
  actual,
  scenarioContextCompleteness: fields.scenarioContextCompleteness || null,
  diagnosticSummary: fields.diagnosticSummary || null
 };
}

const expectedAssertionStorage=new AsyncLocalStorage();
const instrumentedAssertionLibraries=new WeakSet();
const SECRET_KEY=/(password|passwd|secret|token|authorization|cookie|credential|private.?key|api.?key|database.?url|connection.?string|dsn|session|da.?session|jsessionid|phpsessid|(?:^|[_-])sid$)/i;
const SECRET_VALUE=[
 /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
 /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
 /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
 /(?:(?:https?|postgres(?:ql)?|mysql|redis|mongodb):\/\/)[^/@\s:]+:[^/@\s]+@/gi,
 /((?:"?(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|database[_-]?url|dsn|connection[_-]?string|credential|private.?key)"?)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
 /([?&](?:access_token|refresh_token|token|code|secret|api[_-]?key|signature|sig)=)[^&#\s]+/gi,
 /((?:"?(?:da[_-]?session|session(?:[_-]?(?:id|token|cookie))?|sid|jsessionid|phpsessid)"?)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
 /((?:set-cookie|cookie)\s*:\s*)[^\r\n]+/gi
];
function redactString(value){let out=String(value);for(const re of SECRET_VALUE)out=out.replace(re,(m,p)=>p?p+'[REDACTED]':'[REDACTED]');return out.length>4000?out.slice(0,4000)+'…[truncated '+(out.length-4000)+' chars]':out;}

function withExpectedAssertionCallback(method,args){
 if(!['throws','rejects'].includes(String(method))||typeof args[0]!=='function')return args;
 const wrapped=[...args],callback=wrapped[0];
 wrapped[0]=function(...callbackArgs){
  return expectedAssertionStorage.run({method:String(method)},()=>Reflect.apply(callback,this,callbackArgs));
 };
 return wrapped;
}
function recordExpectedAssertionThrow(method,args,error,options={},started=null){
 const serialized=serializeError(error),context=expectedAssertionStorage.getStore();
 appendRecord('ASSERTION_EXPECTED_THROW',{
  method:String(method),
  durationMs:started===null?null:Date.now()-started,
  expected:{outcome:'throw',assertion:context?.method||'throws'},
  actual:{outcome:'thrown',name:error?.name||'Error',message:redactString(error?.message||error)},
  error:serialized
 },options);
 appendRecord('GATE_RESULT',{
  gate:'assertion:'+String(method),
  status:'PASS',
  expected:{throwExpected:true,assertion:context?.method||'throws'},
  actual:{thrown:true,name:error?.name||'Error',message:redactString(error?.message||error)},
  error:serialized
 },options);
}
function serializeError(error,depth=0,seen=new WeakSet()){
 if(!error||typeof error!=='object')return{message:redactString(error)};
 if(seen.has(error))return{name:'Error',message:'[Circular cause]'};seen.add(error);
 const out={name:redactString(error.name||'Error'),message:redactString(error.message||String(error)),
 code:error.code==null?null:redactString(error.code),operator:error.operator==null?null:redactString(error.operator),
 actual:snapshot(error.actual,depth+1,seen,'actual'),expected:snapshot(error.expected,depth+1,seen,'expected'),
 stack:String(error.stack||'').split('\n').slice(0,24).map(redactString)};
 if(error.cause&&depth<3)out.cause=serializeError(error.cause,depth+1,seen);return out;
}
function snapshot(value,depth=0,seen=new WeakSet(),key=''){
 if(SECRET_KEY.test(key))return'[REDACTED]';
 if(value===undefined)return'[undefined]';if(value===null||typeof value==='boolean'||typeof value==='number')return value;
 if(typeof value==='string')return redactString(value);if(typeof value==='bigint')return value.toString()+'n';
 if(typeof value==='function')return'[Function '+(value.name||'anonymous')+']';if(typeof value!=='object')return redactString(value);
 if(value instanceof Date)return Number.isFinite(value.getTime())?value.toISOString():'[Invalid Date]';
 if(Buffer.isBuffer(value))return{type:'Buffer',length:value.length};
 if(value instanceof Error)return serializeError(value,depth+1,seen);
 if(depth>=5)return'[Max diagnostic depth]';if(seen.has(value))return'[Circular]';seen.add(value);
 if(Array.isArray(value)){const values=value.slice(0,20).map(x=>snapshot(x,depth+1,seen));seen.delete(value);return{type:'Array',length:value.length,values,...(value.length>values.length?{omitted:value.length-values.length}:{})};}
 const out={},keys=Object.keys(value);
 for(const name of keys.slice(0,40)){if(SECRET_KEY.test(name)){out[name]='[REDACTED]';continue;}try{const d=Object.getOwnPropertyDescriptor(value,name);if(d)out[name]='value'in d?snapshot(d.value,depth+1,seen,name):'[Getter omitted]';}catch(e){out[name]='[Snapshot error: '+redactString(e.message||e)+']';}}
 if(keys.length>40)out.__omittedPropertyCount=keys.length-40;seen.delete(value);return out;
}
function compactDiagnosticValue(value,depth=0,seen=new WeakSet(),key=''){
 if(SECRET_KEY.test(key))return'[REDACTED]';
 if(value===undefined||value===null||typeof value!=='object')return snapshot(value,depth,seen,key);
 if(value instanceof Error)return{type:'Error',...serializeError(value)};
 if(value instanceof Date)return Number.isFinite(value.getTime())?value.toISOString():'[Invalid Date]';
 if(Buffer.isBuffer(value))return{type:'Buffer',length:value.length};
 if(seen.has(value))return'[Circular]';
 seen.add(value);
 if(Array.isArray(value)){
  const limit=depth<2?4:2;
  const preview=value.slice(0,limit).map(item=>compactDiagnosticValue(item,depth+1,seen));
  seen.delete(value);
  return value.length<=limit
   ? preview
   : {type:'Array',length:value.length,preview,omitted:value.length-preview.length};
 }
 const keys=Object.keys(value);
 if(depth>=2||keys.length>12){
  const type=value.constructor?.name&&value.constructor.name!=='Object'?value.constructor.name:'Object';
  seen.delete(value);
  return{type,propertyCount:keys.length,keys:keys.slice(0,12)};
 }
 const out={};
 for(const name of keys){
  if(SECRET_KEY.test(name)){out[name]='[REDACTED]';continue;}
  try{
   const descriptor=Object.getOwnPropertyDescriptor(value,name);
   if(descriptor)out[name]='value'in descriptor
    ? compactDiagnosticValue(descriptor.value,depth+1,seen,name)
    : '[Getter omitted]';
  }catch(error){out[name]='[Snapshot error: '+redactString(error?.message||error)+']';}
 }
 seen.delete(value);
 return out;
}
function runtimeSnapshot(){
 const environment={};for(const key of ['CI','GITHUB_ACTIONS','GITHUB_JOB','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','GITHUB_SHA','GITHUB_REF','NODE_ENV','TEST_TYPE','RUNNER_OS'])if(process.env[key]!==undefined)environment[key]=redactString(process.env[key]);
 return{runtime:process.version,versions:{node:process.versions?.node,bun:process.versions?.bun||null},platform:process.platform,arch:process.arch,os:os.release(),cwd:process.cwd(),pid:process.pid,environment};
}
const sourceContextCache=new Map();
// Memoize per-test source inventory as well as parsed file content. This LRU is
// independently bounded and stores pristine snapshots for later callers.
const sourceScenarioResultCache=new Map();
const SOURCE_SCENARIO_RESULT_CACHE_LIMIT=128;
function contextRegexCanStart(chars,index){
 const prefix=chars.slice(Math.max(0,index-16),index).join('');
 if(/\b(?:return|throw|case|delete|void|typeof|instanceof|in|of|yield|await)\s*$/.test(prefix))return true;
 for(let cursor=index-1;cursor>=0;cursor--){
  const previous=chars[cursor];
  if(/\s/.test(previous))continue;
  return /[=(:,!&|?{};\[\];\n]/.test(previous)||
   (cursor>=1&&chars[cursor-1]==='='&&previous==='>');
 }
 return true;
}
function contextMaskSource(source){
 const chars=String(source).split('');
 let state='code',quote='';
 for(let i=0;i<chars.length;i++){
  const c=chars[i],next=chars[i+1];
  if(state==='code'){
   if(c==='/'&&next==='/'){chars[i]=chars[i+1]=' ';i++;state='line';}
   else if(c==='/'&&next==='*'){chars[i]=chars[i+1]=' ';i++;state='block';}
   else if(c==='/'&&contextRegexCanStart(chars,i)){chars[i]=' ';state='regex';}
   else if(c==='"'||c==="'"||c.charCodeAt(0)===96){quote=c;chars[i]=' ';state='string';}
  }else if(state==='line'){
   if(c==='\n')state='code';else chars[i]=' ';
  }else if(state==='block'){
   if(c==='*'&&next==='/'){chars[i]=chars[i+1]=' ';i++;state='code';}
   else if(c!=='\n')chars[i]=' ';
  }else if(state==='string'){
   if(c==='\\'){chars[i]=' ';if(next!==undefined&&next!=='\n')chars[++i]=' ';}
   else if(c===quote){chars[i]=' ';state='code';}
   else if(c!=='\n')chars[i]=' ';
  }else if(state==='regex'||state==='regex-class'){
   if(c==='\\'){chars[i]=' ';if(next!==undefined&&next!=='\n')chars[++i]=' ';}
   else if(state==='regex'&&c==='['){chars[i]=' ';state='regex-class';}
   else if(state==='regex-class'&&c===']'){chars[i]=' ';state='regex';}
   else if(state==='regex'&&c==='/'){chars[i]=' ';state='code';}
   else if(c!=='\n')chars[i]=' ';
   else state='code';
  }
 }
 return chars.join('');
}
function contextMatchingDelimiter(masked,start,open,close){
 let depth=0;
 for(let i=start;i<masked.length;i++){
  if(masked[i]===open)depth++;
  else if(masked[i]===close&&--depth===0)return i;
 }
 return -1;
}
function contextTopLevelSegments(masked,start,end){
 const segments=[];let segmentStart=start,round=0,square=0,curly=0;
 for(let i=start;i<end;i++){
  const c=masked[i];
  if(c==='(')round++;else if(c===')')round--;
  else if(c==='[')square++;else if(c===']')square--;
  else if(c==='{')curly++;else if(c==='}')curly--;
  else if(c===','&&round===0&&square===0&&curly===0){segments.push({start:segmentStart,end:i});segmentStart=i+1;}
 }
 if(segmentStart<end)segments.push({start:segmentStart,end});
 return segments;
}
function contextDynamicTitle(rawTitle){
 const raw=String(rawTitle||'').trim();
 if(!raw)return{kind:'unknown-expression',display:'dynamic test title'};
 const tick=String.fromCharCode(96);
 const redactPart=value=>redactString(String(value||'').replace(/\s+/g,' ').trim()).slice(0,140);
 if(raw[0]===tick&&raw.at(-1)===tick){
  const inner=raw.slice(1,-1);
  const hasInterpolation=inner.includes('$'+'{');
  if(!hasInterpolation)return{kind:'template-literal',display:redactPart(inner),staticParts:[redactPart(inner)],interpolationIdentifiers:[]};
  const staticParts=inner.split(/\$\{[\s\S]*?\}/g).map(redactPart).filter(Boolean);
  const interpolationIdentifiers=[...new Set([...inner.matchAll(/\$\{\s*([A-Za-z_$][\w$]*)/g)].map(match=>match[1]))].slice(0,12);
  const display=staticParts.length===0?'dynamic template title':staticParts.length===1
   ? staticParts[0]+' …'
   : staticParts[0]+' … '+staticParts.at(-1);
  return{kind:'template-expression',display,staticParts,interpolationIdentifiers};
 }
 const concatenated=raw.match(/^(['"])((?:\\.|[^\\])*?)\1\s*\+/s);
 if(concatenated){
  const prefix=redactPart(concatenated[2]);
  const identifiers=[...new Set([...raw.slice(concatenated[0].length).matchAll(/\b([A-Za-z_$][\w$]*)\b/g)].map(match=>match[1]))]
   .filter(name=>!['String','Number','Boolean','JSON'].includes(name)).slice(0,12);
  return{kind:'concatenated-expression',display:prefix?prefix+' …':'dynamic concatenated title',staticParts:prefix?[prefix]:[],interpolationIdentifiers:identifiers};
 }
 const identifiers=[...new Set([...raw.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)].map(match=>match[1]))].slice(0,12);
 return{kind:'dynamic-expression',display:'dynamic test title'+(identifiers.length?' ('+identifiers.join(', ')+')':''),staticParts:[],interpolationIdentifiers:identifiers};
}

function contextCallBlocks(source,masked,names){
 const escaped=names.join('|');
  const pattern=new RegExp('(?<![A-Za-z0-9_$])(?:(?:t|ctx|context|testContext)\\.)?(?:'+escaped+')\\s*(?:\\.[A-Za-z_$][\\w$]*)*\\s*\\(','g');
 const blocks=[];
 for(const match of masked.matchAll(pattern)){
  const open=masked.indexOf('(',match.index);
  const close=contextMatchingDelimiter(masked,open,'(',')');
  if(close<0)continue;
  const line=source.slice(0,match.index).split(/\r?\n/).length;
  const callName=match[0].slice(0,match[0].lastIndexOf('(')).trim();
  let callOpen=open,callClose=close;
  let tableInputEvidence=[];
  let tableInputDescriptor=null;
  let args=contextTopLevelSegments(masked,open+1,close);
  let titleArg=args[0]||null;
  let titleRaw=titleArg?source.slice(titleArg.start,titleArg.end).trim():'';
  let titleMatch=titleRaw.match(/^(['"])([\s\S]*?)\1$/);
  const isTableFactory=/^(?:(?:t|ctx|context|testContext)\.)?(?:test|it)\.(?:each|for)$/.test(callName);
  if(isTableFactory){
   const tableData=args[0];
   if(tableData){
    tableInputDescriptor=contextDescribeExpression(source.slice(tableData.start,tableData.end),masked.slice(tableData.start,tableData.end));
    tableInputEvidence=contextSafeLiteralEvidence(source,masked,tableData.start,tableData.end,'parameterizedCaseData');
   }
   let chainOpen=close+1;
   while(chainOpen<masked.length&&/\s/.test(masked[chainOpen]))chainOpen++;
   if(masked[chainOpen]==='('){
    const chainClose=contextMatchingDelimiter(masked,chainOpen,'(',')');
    if(chainClose>chainOpen){
     callOpen=chainOpen;callClose=chainClose;
     args=contextTopLevelSegments(masked,chainOpen+1,chainClose);
     titleArg=args[0]||null;
     titleRaw=titleArg?source.slice(titleArg.start,titleArg.end).trim():'';
     titleMatch=titleRaw.match(/^(['"])([\s\S]*?)\1$/);
    }
   }
  }
  const titleExpression=titleMatch?null:contextDynamicTitle(titleRaw);
  const callKind=/^(?:(?:t|ctx|context|testContext)\.)?(?:test|it)(?:\.|$)/.test(callName)?'test':
   /^(?:describe|suite)(?:\.|$)/.test(callName)?'suite':
   /^(?:beforeEach|beforeAll|afterEach|afterAll)(?:\.|$)/.test(callName)?'hook':'other';
  const callbackArgIndex=callKind==='hook'?0:1;
  let bodyStart=-1,bodyEnd=-1;
  const callbackSegment=args[callbackArgIndex];
  if(callbackSegment){
   const candidate=masked.slice(callbackSegment.start,callClose);
   const arrow=candidate.indexOf('=>'),functionAt=candidate.indexOf('function');
   const marker=arrow>=0?callbackSegment.start+arrow+2:functionAt>=0?callbackSegment.start+functionAt:-1;
   if(marker>=0){
    const brace=masked.indexOf('{',marker);
    if(brace>=0&&brace<callClose){
     const braceClose=contextMatchingDelimiter(masked,brace,'{','}');
     if(braceClose>=0&&braceClose<callClose){bodyStart=brace;bodyEnd=braceClose;}
    }
   }
  }
  blocks.push({
   name:callName,kind:callKind,line,
   endLine:source.slice(0,callClose+1).split(/\r?\n/).length,
   title:titleMatch?redactString(titleMatch[2]):null,
   titleExpression,
   open:callOpen,close:callClose,bodyStart,bodyEnd,callbackArgIndex,
   parameterized:isTableFactory,tableInputDescriptor,tableInputEvidence
  });
 }
 return blocks;
}
function contextDescribeLiteral(raw,key){
 const value=String(raw||'').trim();
 if(SECRET_KEY.test(String(key||'')))return'[REDACTED]';
 if(/^(['"])[\s\S]*\1$/.test(value))return redactString(value.slice(1,-1)).slice(0,120);
 if(/^-?(?:\d[\d_]*\.?[\d_]*|\.[\d_]+)(?:e[+-]?\d[\d_]*)?$/i.test(value)){
  const numeric=Number(value.replace(/_/g,''));
  return Number.isFinite(numeric)?numeric:undefined;
 }
 if(/^0[xob][\da-f_]+n?$/i.test(value)){
  try{
   const normalized=value.replace(/_/g,'').replace(/n$/i,'');
   const integer=BigInt(normalized);
   return integer<=BigInt(Number.MAX_SAFE_INTEGER)&&integer>=BigInt(Number.MIN_SAFE_INTEGER)
    ?Number(integer):integer.toString()+'n';
  }catch{return undefined;}
 }
 if(value==='true')return true;if(value==='false')return false;if(value==='null')return null;
 if(value==='undefined')return'[undefined]';
 if(value==='NaN'||value==='Infinity'||value==='+Infinity'||value==='-Infinity')return value.replace(/^\+/,'');
 if(/^-?\d[\d_]*n$/.test(value))return value.replace(/_/g,'');
 return undefined;
}
function contextSafeLiteralEvidence(source,masked,start,end,basePath='',depth=0){
 if(depth>8||start<0||end<=start)return[];
 // Trim using original text: the masked view blanks string contents by design.
 // Using masked whitespace here would skip every quoted literal before parsing.
 while(start<end&&/\s/.test(source[start]))start++;
 while(end>start&&/\s/.test(source[end-1]))end--;
 if(start>=end)return[];
 const originalCode=masked.slice(start,end).trim();
 const assertion=originalCode.match(/\s+as\s+(?:const|any|unknown|[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:<[^>]*>)?(?:\[\])?)\s*$/);
 if(assertion){
  const assertedEnd=start+assertion.index;
  return contextSafeLiteralEvidence(source,masked,start,assertedEnd,basePath,depth);
 }
 const openIndex=start+(masked.slice(start,end).length-masked.slice(start,end).trimStart().length);
 if(masked[openIndex]==='('){
  const close=contextMatchingDelimiter(masked,openIndex,'(',')');
  if(close===end-1)return contextSafeLiteralEvidence(source,masked,openIndex+1,close,basePath,depth);
 }
 const raw=source.slice(start,end),code=masked.slice(start,end).trim();
 if(!raw)return[];
 const originalStart=start,rawFirst=raw[0];
 const first=(rawFirst==='{'||rawFirst==='[')?rawFirst:masked[originalStart];
 const results=[],inputPath=basePath||'$input',slash=String.fromCharCode(92);
 const sourceRange=(from,to)=>({
  startLine:source.slice(0,from).split(/\r?\n/).length,
  endLine:source.slice(0,to).split(/\r?\n/).length
 });
 const append=(value,pathName,kind,from=start,to=end)=>{
  if(value===undefined||value==='[REDACTED]')return;
  results.push({path:pathName||inputPath,kind,value,sourceRange:sourceRange(from,to)});
 };
 const decodeQuoted=value=>{
  if(value[0]==='"'){
   try{return JSON.parse(value);}catch{return undefined;}
  }
  const inner=value.slice(1,-1);
  let output='';
  for(let index=0;index<inner.length;index++){
   const character=inner[index];
   if(character!==slash){output+=character;continue;}
   if(index+1>=inner.length)return undefined;
   const escape=inner[++index];
   switch(escape){
    case 'n': output+='\n';break;
    case 'r': output+='\r';break;
    case 't': output+='\t';break;
    case 'b': output+='\b';break;
    case 'f': output+='\f';break;
    case 'v': output+='\v';break;
    case '0': output+='\0';break;
    case '\\': output+='\\';break;
    case "'": output+="'";break;
    case '"': output+='"';break;
    case '\n': break;
    case '\r': if(inner[index+1]==='\n')index++;break;
    case 'x': {
     const hex=inner.slice(index+1,index+3);
     if(!/^[0-9a-f]{2}$/i.test(hex))return undefined;
     output+=String.fromCharCode(parseInt(hex,16));index+=2;break;
    }
    case 'u': {
     if(inner[index+1]==='{'){
      const close=inner.indexOf('}',index+2);
      if(close<0)return undefined;
      const hex=inner.slice(index+2,close);
      if(!/^[0-9a-f]{1,6}$/i.test(hex))return undefined;
      const codePoint=parseInt(hex,16);
      if(codePoint>0x10ffff)return undefined;
      output+=String.fromCodePoint(codePoint);index=close;break;
     }
     const hex=inner.slice(index+1,index+5);
     if(!/^[0-9a-f]{4}$/i.test(hex))return undefined;
     output+=String.fromCharCode(parseInt(hex,16));index+=4;break;
    }
    default: return undefined;
   }
  }
  return redactString(output);
 };
 if(first==='{'){
  const close=contextMatchingDelimiter(masked,originalStart,'{','}');
  if(close<0||close>=end)return[];
  const objectSegments=contextTopLevelSegments(masked,originalStart+1,close)
   .filter(segment=>source.slice(segment.start,segment.end).trim());
  if(!objectSegments.length){
   append({},inputPath,'empty-object-literal');
   return results;
  }
  for(const segment of objectSegments){
   const colon=contextFindTopLevelChar(masked,segment.start,segment.end,':');
   if(colon<0)continue;
   let key=source.slice(segment.start,colon).trim();
   if((key.startsWith('"')&&key.endsWith('"'))||(key.startsWith("'")&&key.endsWith("'")))key=key.slice(1,-1);
   if(!key)continue;
   if(SECRET_KEY.test(key)){
    const sensitiveValue=source.slice(colon+1,segment.end).trim();
    // Empty/null/undefined secret slots contain no credential material.
    if(sensitiveValue==="''"||sensitiveValue==='""'||sensitiveValue==='null'||sensitiveValue==='undefined'){
     results.push(...contextSafeLiteralEvidence(
      source,masked,colon+1,segment.end,inputPath+'.'+key,depth+1
     ));
    }
    continue;
   }
   results.push(...contextSafeLiteralEvidence(
    source,masked,colon+1,segment.end,inputPath+'.'+key,depth+1
   ));
   if(results.length>=240)return results.slice(0,240);
  }
  return results;
 }
 if(first==='['){
  const close=contextMatchingDelimiter(masked,originalStart,'[',']');
  if(close<0||close>=end)return[];
  const arraySegments=contextTopLevelSegments(masked,originalStart+1,close)
   .filter(segment=>source.slice(segment.start,segment.end).trim());
  if(!arraySegments.length){
   append([],inputPath,'empty-array-literal');
   return results;
  }
  let index=0;
  for(const segment of arraySegments){
   results.push(...contextSafeLiteralEvidence(
    source,masked,segment.start,segment.end,inputPath+'['+index+']',depth+1
   ));
   index++;
   if(results.length>=240)return results.slice(0,240);
  }
  return results;
 }
 const tick=String.fromCharCode(96);
 if(rawFirst===tick&&raw.at(-1)===tick){
  const inner=raw.slice(1,-1),hasInterpolation=inner.includes('$'+'{');
  if(!hasInterpolation){
   const value=decodeQuoted('"'+inner.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"');
   if(value!==undefined)append(value,inputPath,'template-literal');
  }else{
   const staticParts=inner.split(/\$\{[\s\S]*?\}/g).filter(Boolean);
   for(let index=0;index<staticParts.length&&results.length<80;index++){
    const value=decodeQuoted('"'+staticParts[index].replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"');
    if(value!==undefined&&value!=='')append(value,inputPath+'.static['+index+']','template-static-segment');
   }
  }
  return results;
 }
 if((rawFirst==='"'||rawFirst==="'")&&raw.at(-1)===rawFirst){
  const value=decodeQuoted(raw);
  if(value!==undefined)append(redactString(value),inputPath,'string-literal');
  return results;
 }
 const literalKey=inputPath.split(/[.[]/).at(-1);
 const emptySecretLiteral=SECRET_KEY.test(literalKey)&&/^(?:''|""|null|undefined)$/.test(raw);
 const literal=contextDescribeLiteral(raw,emptySecretLiteral?'':literalKey);
 if(literal!==undefined){
  const kind=literal==='[undefined]'?'undefined-literal':
   ['NaN','Infinity','-Infinity'].includes(literal)?'special-number-literal':
   typeof literal==='string'?'string-literal':'primitive-literal';
  append(literal,inputPath,kind);
  return results;
 }
 // A repeated string literal is deterministic when the repetition count is
 // itself a safe integer literal. This covers common test.each table inputs.
 const repeatedString=raw.match(/^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\.repeat\(\s*(\d{1,4})\s*\)$/);
 if(repeatedString){
  const base=decodeQuoted(repeatedString[1]),count=Number(repeatedString[2]);
  if(base!==undefined&&count<=1024){
   append(base.repeat(count),inputPath,'repeated-string-literal');
   return results;
  }
 }
 // Factory/constructor calls are not evaluated. Their direct argument
 // expressions are traversed so nested literal request/config values remain
 // available as source evidence.
 const call=code.match(/^(?:new\s+)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\(/);
 if(call){
  const open=masked.indexOf('(',originalStart),close=contextMatchingDelimiter(masked,open,'(',')');
  if(close>open&&close<end){
   for(const [index,segment] of contextTopLevelSegments(masked,open+1,close).entries()){
    results.push(...contextSafeLiteralEvidence(
     source,masked,segment.start,segment.end,inputPath+'.argument['+index+']',depth+1
    ));
    if(results.length>=240)return results.slice(0,240);
   }
  }
 }
 return results;
}
function contextDescribeExpression(raw,masked){
 const text=String(raw||'').trim(),code=String(masked||'').trim();
 if(!text)return{kind:'empty'};
 if(text[0]==='{'){
  const close=code.lastIndexOf('}'),segments=contextTopLevelSegments(code,1,close>=0?close:code.length);
  const propertyNames=[],literalProperties=[];
  for(const segment of segments){
   const part=raw.slice(segment.start,segment.end).trim(),partMask=masked.slice(segment.start,segment.end).trim();
   const colon=partMask.indexOf(':');if(colon<0)continue;
   const key=part.slice(0,colon).trim().replace(/^['"]|['"]$/g,'');
   if(!/^[A-Za-z_$][\w$-]*$/.test(key))continue;
   propertyNames.push(key);
   const literal=contextDescribeLiteral(part.slice(colon+1),key);
   if(literal!==undefined&&literalProperties.length<16)literalProperties.push({key,value:literal});
  }
  return{kind:'object-literal',propertyNames:[...new Set(propertyNames)].slice(0,40),literalProperties};
 }
 if(text[0]==='['){
  const close=code.lastIndexOf(']'),elements=contextTopLevelSegments(code,1,close>=0?close:code.length).filter(x=>masked.slice(x.start,x.end).trim());
  return{kind:'array-literal',elementCount:elements.length};
 }
 const literal=contextDescribeLiteral(text);
 if(literal!==undefined)return{kind:typeof literal==='string'?'string-literal':'primitive-literal',value:literal};
 const tick=String.fromCharCode(96);
 if(text[0]===tick&&text.at(-1)===tick){
  return{kind:text.includes('$'+'{')?'template-expression':'template-literal',...(text.includes('$'+'{')?{}:{value:redactString(text.slice(1,-1)).slice(0,120)})};
 }
 const call=code.match(/^((?:new\s+)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/);
 if(call)return{kind:'call-expression',callee:call[1].replace(/^new\s+/,'')};
 if(/^\s*(?:async\s+)?function\b|^\s*(?:async\s*)?\([^)]*\)\s*=>|^\s*[A-Za-z_$][\w$]*\s*=>/.test(code))return{kind:'function-expression'};
 const member=code.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)$/);
 if(member){
  const segments=member[1].split('.');
  return{kind:'member-expression',identifier:member[1],object:segments.slice(0,-1).join('.'),property:segments.at(-1)};
 }
 const identifier=code.match(/^([A-Za-z_$][\w$]*)$/);
 if(identifier)return{kind:'identifier-reference',identifier:identifier[1]};
 return{kind:'expression'};
}
function contextReadInitializer(source,masked,start,end){
 let cursor=start;while(cursor<end&&/\s/.test(source[cursor]))cursor++;
 if(cursor>=end)return{kind:'uninitialized'};
 const first=masked[cursor];let finish=cursor;
 if(first==='{'||first==='['){
  finish=contextMatchingDelimiter(masked,cursor,first,first==='{'?'}':']');
  if(finish<0||finish>=end)finish=end-1;
 }else{
  let round=0,square=0,curly=0;
  for(let i=cursor;i<end;i++){
   const c=masked[i];
   if(c==='(')round++;else if(c===')'){if(round===0)break;round--;}
   else if(c==='[')square++;else if(c===']'){if(square===0)break;square--;}
   else if(c==='{')curly++;else if(c==='}'){if(curly===0)break;curly--;}
   if((c===';'||c==='\n')&&round===0&&square===0&&curly===0){finish=i-1;break;}
   finish=i;
  }
 }
 const expressionEnd=Math.max(cursor,finish+1);
 const raw=source.slice(cursor,expressionEnd).trim();
 const described=contextDescribeExpression(raw,masked.slice(cursor,expressionEnd));
 const safeLiteralValues=contextSafeLiteralEvidence(source,masked,cursor,expressionEnd);
 return{...described,safeLiteralValues};
}
function contextFindTopLevelChar(masked,start,end,needle){
 let round=0,square=0,curly=0,angle=0;
 for(let i=start;i<end;i++){
  const c=masked[i];
  if(c===needle&&round===0&&square===0&&curly===0&&angle===0){
   if(needle==='='&&(masked[i+1]==='>'||masked[i+1]==='='||masked[i-1]==='='||masked[i-1]==='!'||masked[i-1]==='<'||masked[i-1]==='>'))continue;
   return i;
  }
  if(c==='(')round++;else if(c===')')round=Math.max(0,round-1);
  else if(c==='[')square++;else if(c===']')square=Math.max(0,square-1);
  else if(c==='{')curly++;else if(c==='}')curly=Math.max(0,curly-1);
  else if(c==='<')angle++;else if(c==='>')angle=Math.max(0,angle-1);
 }
 return -1;
}
function contextStatementEnd(masked,start,end,source=masked){
 let round=0,square=0,curly=0,angle=0;
 for(let i=start;i<end;i++){
  const c=masked[i];
  if(c===';'&&round===0&&square===0&&curly===0&&angle===0)return i;
  if(c==='\n'&&round===0&&square===0&&curly===0&&angle===0){
   // Use original characters for ASI boundaries. The masked view deliberately
   // blanks literal bodies, so its last visible character may be '=' even
   // when the source statement is a complete string/template literal.
   let before=i-1;while(before>=start&&/\s/.test(source[before]))before--;
   let after=i+1;while(after<end&&/\s/.test(source[after]))after++;
   const previous=before>=start?source[before]:'';
   const next=after<end?source[after]:'';
   if('=,:.?+-*/&|'.includes(previous)||'.([,?:'.includes(next))continue;
   return i;
  }
  if(c==='(')round++;else if(c===')'){if(round===0)return i;round--;}
  else if(c==='[')square++;else if(c===']'){if(square===0)return i;square--;}
  else if(c==='{')curly++;else if(c==='}'){if(curly===0)return i;curly--;}
  else if(c==='<')angle++;else if(c==='>')angle=Math.max(0,angle-1);
 }
 return end;
}
function contextBindingPatternNames(masked,start,end){
 while(start<end&&/\s/.test(masked[start]))start++;
 while(end>start&&/\s/.test(masked[end-1]))end--;
 if(start>=end)return[];
 if(masked.slice(start,start+3)==='...')return contextBindingPatternNames(masked,start+3,end);
 if(masked[start]==='{'){
  const close=contextMatchingDelimiter(masked,start,'{','}');
  if(close<0||close>end)return[];
  const names=[];
  for(const segment of contextTopLevelSegments(masked,start+1,close)){
   let left=segment.start,right=segment.end;
   while(left<right&&/\s/.test(masked[left]))left++;
   while(right>left&&/\s/.test(masked[right-1]))right--;
   if(left>=right)continue;
   const equal=contextFindTopLevelChar(masked,left,right,'=');
   if(equal>=0)right=equal;
   const colon=contextFindTopLevelChar(masked,left,right,':');
   if(colon>=0)left=colon+1;
   names.push(...contextBindingPatternNames(masked,left,right));
  }
  return [...new Set(names)];
 }
 if(masked[start]==='['){
  const close=contextMatchingDelimiter(masked,start,'[',']');
  if(close<0||close>end)return[];
  const names=[];
  for(const segment of contextTopLevelSegments(masked,start+1,close)){
   let left=segment.start,right=segment.end;
   while(left<right&&/\s/.test(masked[left]))left++;
   while(right>left&&/\s/.test(masked[right-1]))right--;
   if(left>=right)continue;
   const equal=contextFindTopLevelChar(masked,left,right,'=');
   if(equal>=0)right=equal;
   names.push(...contextBindingPatternNames(masked,left,right));
  }
  return [...new Set(names)];
 }
 const colon=contextFindTopLevelChar(masked,start,end,':');
 if(colon>=0)end=colon;
 const raw=masked.slice(start,end).trim().replace(/^\.\.\./,'');
 const match=raw.match(/^([A-Za-z_$][\w$]*)\??$/);
 return match?[match[1]]:[];
}
function contextBindingEvidence(source,masked,start,end,scope){
 if(start<0||end<0||end<=start)return[];
 const region=masked.slice(start,end),bindings=[];
 const declaration=/\b(const|let|var)\s+/g;
 for(const match of region.matchAll(declaration)){
  const declarationStart=start+match.index+match[0].length;
  const statementEnd=contextStatementEnd(masked,declarationStart,end,source);
  const parts=contextTopLevelSegments(masked,declarationStart,statementEnd);
  for(const part of parts){
   let left=part.start,right=part.end;
   while(left<right&&/\s/.test(masked[left]))left++;
   while(right>left&&/\s/.test(source[right-1]))right--;
   if(left>=right)continue;
   const equals=contextFindTopLevelChar(masked,left,right,'=');
   const patternEnd=equals>=0?equals:right;
   const names=contextBindingPatternNames(masked,left,patternEnd);
   if(!names.length)continue;
   let expression={kind:'uninitialized'};
   let safeLiteralValues=[];
   if(equals>=0){
    const expressionStart=equals+1;
    expression=contextReadInitializer(source,masked,expressionStart,right);
    safeLiteralValues=contextSafeLiteralEvidence(source,masked,expressionStart,right,names[0]);
   }
   const declarationKind=match[1];
   const declarationLine=source.slice(0,start+match.index).split(/\r?\n/).length;
   for(const name of names)bindings.push({
    name,line:declarationLine,scope,declarationKind,
    bindingPattern:redactString(source.slice(left,patternEnd).trim()).slice(0,180),
    ...expression,safeLiteralValues
   });
  }
  declaration.lastIndex=Math.max(declaration.lastIndex,statementEnd+1);
  if(bindings.length>=160)break;
 }
 // For-of / for-in loop targets are test inputs, not just control syntax.
 const loopPattern=/\bfor\s*(?:await\s*)?\(\s*(?:const|let|var)\s+([^)]*?)\s+(of|in)\s+([^)]*)\)/g;
 for(const match of region.matchAll(loopPattern)){
  const leftStart=start+match.index+match[0].indexOf(match[1]);
  const names=contextBindingPatternNames(masked,leftStart,leftStart+match[1].length);
  const iterableStart=start+match.index+match[0].lastIndexOf(match[3]);
  const iterableRaw=source.slice(iterableStart,Math.min(end,iterableStart+match[3].length)).trim();
  const iterable=contextDescribeExpression(iterableRaw,match[3].trim());
  const safeLiteralValues=contextSafeLiteralEvidence(source,masked,iterableStart,Math.min(end,iterableStart+match[3].length),'iterationData');
  for(const name of names)bindings.push({
   name,line:source.slice(0,start+match.index).split(/\r?\n/).length,
   scope,declarationKind:'loop-binding',iterationKind:match[2],...iterable,safeLiteralValues
  });
 }
 for(const match of region.matchAll(/\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)){
  bindings.push({name:match[1],line:source.slice(0,start+match.index).split(/\r?\n/).length,scope,declarationKind:'function-declaration',kind:'function'});
 }
 for(const match of region.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\b/g)){
  bindings.push({name:match[1],line:source.slice(0,start+match.index).split(/\r?\n/).length,scope,declarationKind:'class-declaration',kind:'class'});
 }
 // Direct property assignments form real scenario inputs too.
 const assignmentPattern=/\b([A-Za-z_$][\w$]*(?:(?:\.[A-Za-z_$][\w$]*)|(?:\[[^\]\n]+\]))*)\s*(?<![=!<>])=(?!=|>)/g;
 for(const match of region.matchAll(assignmentPattern)){
  const before=region.slice(Math.max(0,match.index-16),match.index);
  if(/\b(?:const|let|var)\s*$/.test(before))continue;
  const left=match[1];
  const rhsStart=start+match.index+match[0].length;
  const rhsEnd=contextStatementEnd(masked,rhsStart,end,source);
  const safeLiteralValues=contextSafeLiteralEvidence(source,masked,rhsStart,rhsEnd,'assignment:'+left);
  if(!safeLiteralValues.length)continue;
  const line=source.slice(0,start+match.index).split(/\r?\n/).length;
  bindings.push({name:left,line,scope,declarationKind:'scenario-assignment',kind:'assignment-expression',safeLiteralValues});
  assignmentPattern.lastIndex=Math.max(assignmentPattern.lastIndex,rhsEnd-start+1);
  if(bindings.length>=200)break;
 }
 return bindings.slice(0,200);
}
function contextDirectScopeRanges(masked,start,end,children){
 const contained=(children||[]).filter(block=>block.open>=start&&block.close<end&&block.close>=block.open)
  .filter(block=>!(children||[]).some(parent=>parent!==block&&parent.open>start&&parent.open<block.open&&parent.close>block.close&&parent.close<end))
  .sort((left,right)=>left.open-right.open||right.close-left.close);
 const ranges=[];let cursor=start;
 for(const block of contained){
  if(block.open>cursor)ranges.push({start:cursor,end:block.open});
  cursor=Math.max(cursor,block.close+1);
 }
 if(cursor<end)ranges.push({start:cursor,end});
 return ranges.filter(range=>range.end>range.start);
}
function contextBindingsInScope(source,masked,start,end,children,scope){
 return contextDirectScopeRanges(masked,start,end,children)
  .flatMap(range=>contextBindingEvidence(source,masked,range.start,range.end,scope));
}
function contextCallInputEvidence(source,masked,start,end){
 if(start<0||end<0||end<=start)return[];
 const region=masked.slice(start,end),pattern=/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g;
 const ignored=new Set([
  'if','for','while','switch','catch','function','describe','suite','context','test','it',
  'beforeEach','beforeAll','afterEach','afterAll','expect','assert','require','import','return','throw','super',
  // Assertion matchers carry expected/output values, not scenario input values.
  'toBe','toEqual','toStrictEqual','toMatchObject','toHaveBeenCalledWith','toHaveBeenLastCalledWith',
  'toHaveBeenNthCalledWith','toContain','toContainEqual','toMatch','toThrow','toHaveLength',
  'toBeTruthy','toBeFalsy','toBeNull','toBeUndefined','toBeDefined','toBeGreaterThan',
  'toBeGreaterThanOrEqual','toBeLessThan','toBeLessThanOrEqual','toBeInstanceOf',
  'toHaveProperty','toBeCloseTo','toHaveBeenCalled','toHaveBeenCalledTimes',
  'equal','strictEqual','deepEqual','deepStrictEqual','ok','fail','throws','rejects','doesNotThrow'
 ]);
 const results=[];
 for(const match of region.matchAll(pattern)){
  const callee=match[1],short=callee.split('.').at(-1);
  if(ignored.has(short))continue;
  const open=start+match.index+match[0].lastIndexOf('(');
  const close=contextMatchingDelimiter(masked,open,'(',')');
  if(close<0||close>end)continue;
  const args=contextTopLevelSegments(masked,open+1,close).slice(0,12).map((part,index)=>({
    index,...contextDescribeExpression(source.slice(part.start,part.end),masked.slice(part.start,part.end)),
    safeLiteralValues:contextSafeLiteralEvidence(source,masked,part.start,part.end,'call:'+callee+'.argument['+index+']')
   }));
  results.push({callee,line:source.slice(0,start+match.index).split(/\r?\n/).length,argumentCount:args.length,arguments:args});
  if(results.length>=60)break;
 }
 return results;
}
function contextCallbackParameters(masked,block){
 if(!block||block.bodyStart<0)return[];
 const args=contextTopLevelSegments(masked,block.open+1,block.close);
 const callbackArg=args[block.callbackArgIndex??1];
 if(!callbackArg)return[];
 const signature=masked.slice(callbackArg.start,block.bodyStart),parens=signature.lastIndexOf(')');
 if(parens>=0){
  const open=signature.lastIndexOf('(',parens);
  if(open>=0)return contextBindingPatternNames(masked,callbackArg.start+open+1,callbackArg.start+parens);
 }
 const arrow=signature.match(/\b([A-Za-z_$][\w$]*)\s*$/);
 return arrow?[arrow[1]]:[];
}
function contextCallNames(masked,start,end){
 if(start<0||end<0)return[];
 const names=new Set(),region=masked.slice(start,end);
 const pattern=/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g;
 const ignored=new Set(['if','for','while','switch','catch','function','describe','suite','test','it','beforeEach','beforeAll','afterEach','afterAll','expect','assert','require','import','return','throw','super']);
 for(const match of region.matchAll(pattern)){
  const name=match[1];if(!ignored.has(name.split('.').at(-1)))names.add(name);
  if(names.size>=40)break;
 }
 return[...names];
}
function contextAssertionNames(masked,start,end){
 if(start<0||end<0)return[];
 const region=masked.slice(start,end),names=new Set();
 for(const match of region.matchAll(/\.(to[A-Z][A-Za-z0-9_$]*)\s*\(/g))names.add(match[1]);
 for(const match of region.matchAll(/\bassert\.([A-Za-z_$][\w$]*)\s*\(/g))names.add('assert.'+match[1]);
 return[...names].slice(0,40);
}
function contextJsonLiteralEvidence(value,basePath='',depth=0,key=''){
 if(depth>8||SECRET_KEY.test(String(key||'')))return[];
 const pathName=basePath||'$json';
 if(value===null||typeof value==='boolean'||typeof value==='number'){
  return[{path:pathName,kind:value===null?'null-literal':typeof value,value}];
 }
 if(typeof value==='string'){
  const safe=redactString(value);
  return safe==='[REDACTED]'?[]:[{path:pathName,kind:'json-string-literal',value:safe}];
 }
 if(Array.isArray(value)){
  const result=[];
  for(let index=0;index<value.length&&result.length<240;index++){
   result.push(...contextJsonLiteralEvidence(value[index],pathName+'['+index+']',depth+1,String(index)));
  }
  return result.slice(0,240);
 }
 if(value&&typeof value==='object'){
  const result=[];
  for(const [name,child] of Object.entries(value)){
   if(SECRET_KEY.test(name))continue;
   result.push(...contextJsonLiteralEvidence(child,pathName+'.'+name,depth+1,name));
   if(result.length>=240)break;
  }
  return result.slice(0,240);
 }
 return[];
}
function contextImportedMemberLiteralEvidence(source,testFile,testBlock,callInputEvidence){
 if(!testFile||!testBlock||testBlock.bodyStart<0)return[];
 const roots=[process.env.GITHUB_WORKSPACE,process.cwd()].filter(Boolean).map(root=>path.resolve(root));
 const references=new Map();
 for(const call of callInputEvidence||[]){
  for(const argument of call.arguments||[]){
   if(argument.kind!=='member-expression'||!argument.object)continue;
   const [binding,...members]=argument.identifier.split('.');
   if(!binding||!members.length)continue;
   if(!references.has(binding))references.set(binding,new Set());
   references.get(binding).add(members.join('.'));
  }
 }
 if(!references.size)return[];
 const imported=new Map();
 const importPattern=/\bimport\s*\{([^}]+)\}\s*from\s*(['"])([^'"]+)\2/g;
 for(const match of source.matchAll(importPattern)){
  const specifier=match[3];
  if(!specifier.startsWith('.'))continue;
  for(const item of match[1].split(',')){
   const parsed=item.trim().match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
   if(!parsed)continue;
   const exported=parsed[1],local=parsed[2]||exported;
   if(references.has(local))imported.set(local,{exported,specifier,references:references.get(local)});
  }
 }
 const evidence=[];
 for(const [local,reference] of imported){
  const base=path.resolve(path.dirname(testFile),reference.specifier);
  const candidates=[
   base,base+'.ts',base+'.tsx',base+'.js',base+'.mjs',base+'.cjs',
   path.join(base,'index.ts'),path.join(base,'index.tsx'),path.join(base,'index.js')
  ];
  let resolved=null,moduleSource=null;
  for(const candidate of candidates){
   if(!roots.some(root=>candidate===root||candidate.startsWith(root+path.sep)))continue;
   try{if(fs.statSync(candidate).isFile()){resolved=candidate;moduleSource=fs.readFileSync(candidate,'utf8');break;}}catch{/* try next supported extension */}
  }
  if(!resolved||moduleSource===null)continue;
  const moduleMasked=contextMaskSource(moduleSource);
  const escaped=reference.exported.replace(/[.*+?^{}()|[\]\\]/g,'\\function contextImportedJsonEvidence(source,testFile,testBlock){');
  const declaration=new RegExp('\\bexport\\s+(?:const|let|var)\\s+'+escaped+'\\s*=').exec(moduleMasked);
  if(!declaration)continue;
  const expressionStart=declaration.index+declaration[0].length;
  const expressionEnd=contextStatementEnd(moduleMasked,expressionStart,moduleMasked.length,moduleSource);
  if(expressionEnd<=expressionStart)continue;
  const values=contextSafeLiteralEvidence(moduleSource,moduleMasked,expressionStart,expressionEnd,'import:'+reference.specifier+'.'+reference.exported);
  for(const value of values){
   const prefix='import:'+reference.specifier+'.'+reference.exported+'.';
   const tail=value.path.startsWith(prefix)?value.path.slice(prefix.length):'';
   if(reference.references.has(tail))evidence.push({...value,source:'static-imported-constant:'+reference.exported,line:testBlock.line,localBinding:local});
  }
 }
 return evidence.slice(0,240);
}
function contextImportedJsonEvidence(source,testFile,testBlock){
 if(!testFile||!testBlock||testBlock.bodyStart<0||testBlock.bodyEnd<=testBlock.bodyStart)return[];
 const body=contextMaskSource(source.slice(testBlock.bodyStart,testBlock.bodyEnd));
 const imported=[];
 const pattern=/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"]+\.json)\2/g;
 for(const match of source.matchAll(pattern)){
  const binding=match[1],specifier=match[3];
  const identifierPattern=new RegExp('\\b'+binding+'\\b');
  if(!identifierPattern.test(body))continue;
  try{
   const resolved=path.resolve(path.dirname(testFile),specifier);
   const roots=[process.env.GITHUB_WORKSPACE,process.cwd()].filter(Boolean).map(root=>path.resolve(root));
   if(!roots.some(root=>resolved===root||resolved.startsWith(root+path.sep)))continue;
   const parsed=JSON.parse(fs.readFileSync(resolved,'utf8'));
   imported.push(...contextJsonLiteralEvidence(parsed,'json:'+specifier+'.'+binding,0,binding));
   if(imported.length>=240)break;
  }catch{/* Unreadable/dynamic imports are not literal evidence. */}
 }
 return imported.slice(0,240);
}
function contextLocalHelperDefinitions(source,masked){
 const definitions=[],seen=new Set();
 const add=(name,line,start,end,kind)=>{
  if(!name||start<0||end<=start||seen.has(name))return;
  seen.add(name);
  definitions.push({name,line,start,end,kind});
 };
 const functions=/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
 for(const match of masked.matchAll(functions)){
  const open=masked.indexOf('(',match.index),close=contextMatchingDelimiter(masked,open,'(',')');
  if(close<0)continue;
  let brace=close+1;
  while(brace<masked.length&&/\s/.test(masked[brace]))brace++;
  if(masked[brace]!== '{'){
   while(brace<masked.length&&masked[brace]!=='{'&&masked[brace]!==';')brace++;
  }
  if(masked[brace]!=='{')continue;
  const bodyEnd=contextMatchingDelimiter(masked,brace,'{','}');
  if(bodyEnd<0)continue;
  add(match[1],source.slice(0,match.index).split(/\r?\n/).length,brace+1,bodyEnd,'function-declaration');
 }
 const variables=/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g;
 for(const match of masked.matchAll(variables)){
  const name=match[1];
  if(seen.has(name))continue;
  const expressionStart=match.index+match[0].length;
  const statementEnd=contextStatementEnd(masked,expressionStart,masked.length,source);
  const region=masked.slice(expressionStart,statementEnd);
  const arrow=region.indexOf('=>');
  if(arrow<0)continue;
  let bodyStart=expressionStart+arrow+2;
  while(bodyStart<statementEnd&&/\s/.test(masked[bodyStart]))bodyStart++;
  if(masked[bodyStart]==='{'){
   const bodyEnd=contextMatchingDelimiter(masked,bodyStart,'{','}');
   if(bodyEnd>bodyStart)add(name,source.slice(0,match.index).split(/\r?\n/).length,bodyStart+1,bodyEnd,'arrow-function');
  }else{
   add(name,source.slice(0,match.index).split(/\r?\n/).length,bodyStart,statementEnd,'arrow-expression');
  }
 }
 return definitions;
}
function contextHelperReturnEvidence(source,masked,testBlock,callInputEvidence){
 if(!testBlock||testBlock.bodyStart<0||testBlock.bodyEnd<=testBlock.bodyStart)return[];
 const definitions=contextLocalHelperDefinitions(source,masked);
 if(!definitions.length)return[];
 const byName=new Map(definitions.map(item=>[item.name,item]));
 const pending=(callInputEvidence||[]).flatMap(item=>[
  item.callee.split('.').at(-1),
  ...(item.arguments||[]).map(argument=>argument.kind==='identifier-reference'?argument.identifier:null)
 ]).filter(Boolean);
 const visited=new Set(),results=[];
 while(pending.length&&visited.size<32&&results.length<240){
  const name=pending.shift();
  if(visited.has(name))continue;
  visited.add(name);
  const definition=byName.get(name);
  if(!definition)continue;

  // Exclude nested function bodies from this helper's own lexical scope.
  const nestedBlocks=definitions.filter(item=>
   item!==definition&&item.start>=definition.start&&item.end<=definition.end
  ).map(item=>({open:item.start-1,close:item.end}));
  const directRanges=contextDirectScopeRanges(masked,definition.start,definition.end,nestedBlocks);
  for(const range of directRanges){
   // A helper may construct values in local bindings before returning them.
   const bindings=contextBindingEvidence(source,masked,range.start,range.end,'helper:'+name);
   for(const binding of bindings){
    for(const item of binding.safeLiteralValues||[]){
     results.push({...item,source:'local-helper-binding:'+name+':'+binding.name,line:binding.line});
     if(results.length>=240)break;
    }
   }
   // Follow only calls that resolve to local helper definitions. This captures
   // factory chains such as persisted() -> source() without evaluating code.
   const nestedCalls=contextCallInputEvidence(source,masked,range.start,range.end);
   for(const call of nestedCalls){
    const nested=call.callee.split('.').at(-1);
    if(byName.has(nested)&&!visited.has(nested)&&pending.length<32)pending.push(nested);
    for(const argument of call.arguments||[]){
     for(const item of argument.safeLiteralValues||[]){
      results.push({...item,source:'local-helper-call:'+name+'->'+call.callee,line:call.line});
      if(results.length>=240)break;
     }
    }
   }
  }

  const region=masked.slice(definition.start,definition.end);
  const returnPattern=/\breturn\b/g;
  for(const match of region.matchAll(returnPattern)){
   let returnStart=definition.start+match.index+match[0].length;
   while(returnStart<definition.end&&/\s/.test(source[returnStart]))returnStart++;
   if(returnStart>=definition.end)continue;
   const returnEnd=contextStatementEnd(masked,returnStart,definition.end,source);
   if(returnEnd<=returnStart)continue;
   const evidence=contextSafeLiteralEvidence(source,masked,returnStart,returnEnd,'helper-return:'+name);
   for(const item of evidence){
    results.push({...item,source:'local-helper-return:'+name,line:source.slice(0,returnStart).split(/\r?\n/).length});
    if(results.length>=240)break;
   }
   const returnedCalls=contextCallInputEvidence(source,masked,returnStart,returnEnd);
   for(const call of returnedCalls){
    const nested=call.callee.split('.').at(-1);
    if(byName.has(nested)&&!visited.has(nested)&&pending.length<32)pending.push(nested);
   }
   if(results.length>=240)break;
  }

  if(definition.kind==='arrow-expression'&&!/\breturn\b/.test(region)){
   const evidence=contextSafeLiteralEvidence(source,masked,definition.start,definition.end,'helper-return:'+name);
   for(const item of evidence)results.push({...item,source:'local-helper-return:'+name,line:definition.line});
  }
 }
 return results.slice(0,240);
}
function sourceScenarioContext(testFile,testName,sourceLine=null){
 const fallback={
  status:'unavailable',sourceFile:testFile?redactString(testFile):null,registrationLine:null,
  registrationLineSource:'unresolved',suitePath:[],setupHookDeclarations:[],
  setupHookFixtureDeclarations:[],testBodyEvidence:null,fixtureDeclarations:[],
  fixtureStateCapture:{status:'SOURCE_IDENTIFIERS_ONLY',runtimeValuesCaptured:false,reason:'Live lexical fixture values are not visible to external JavaScript test adapters.'},
  nearbyFixtureBindingNames:[],
  contextLimitations:'Static declaration metadata is not a runtime fixture snapshot. Live callback inputs and assertion operands are captured separately.'
 };
 if(!testFile)return fallback;
 let absolute;
 try{const raw=String(testFile);absolute=raw.startsWith('file:')?require('node:url').fileURLToPath(raw):path.resolve(raw);}
 catch(error){return{...fallback,reason:redactString(error.message)};}
 const roots=[process.env.GITHUB_WORKSPACE,process.cwd()].filter(Boolean).map(root=>path.resolve(root));
 if(!roots.some(root=>absolute===root||absolute.startsWith(root+path.sep)))return{...fallback,status:'outside-workspace'};
 let stat;
 try{stat=fs.statSync(absolute);if(!stat.isFile())return fallback;}
 catch(error){return{...fallback,reason:redactString(error.message)};}
 const resultKey=[absolute,stat.mtimeMs,stat.ctimeMs,stat.size,String(testName||''),String(sourceLine??'')].join('\0');
 const memoized=sourceScenarioResultCache.get(resultKey);
 if(memoized){
  sourceScenarioResultCache.delete(resultKey);
  sourceScenarioResultCache.set(resultKey,memoized);
  return structuredClone(memoized);
 }
 let cached=sourceContextCache.get(absolute);
 if(!cached||cached.mtimeMs!==stat.mtimeMs||cached.ctimeMs!==stat.ctimeMs||cached.size!==stat.size){
  try{const content=fs.readFileSync(absolute,'utf8');cached={mtimeMs:stat.mtimeMs,ctimeMs:stat.ctimeMs,size:stat.size,content,lines:content.split(/\r?\n/)};sourceContextCache.set(absolute,cached);if(sourceContextCache.size>500)sourceContextCache.delete(sourceContextCache.keys().next().value);}
  catch(error){return{...fallback,reason:redactString(error.message)};}
 }
 const original=cached.content,lines=cached.lines;
 if(!cached.masked)cached.masked=contextMaskSource(original);
 if(!cached.callBlocks)cached.callBlocks=contextCallBlocks(original,cached.masked,['describe','suite','test','it','beforeEach','beforeAll','afterEach','afterAll']);
 const masked=cached.masked,allBlocks=cached.callBlocks;
 if(!cached.testBlocks)cached.testBlocks=allBlocks.filter(block=>block.kind==='test');
 const testBlocks=cached.testBlocks;
 if(!cached.lineOffsets){
  const offsets=new Array(lines.length);let offset=0;
  for(let index=0;index<lines.length;index++){offsets[index]=offset;offset+=lines[index].length+1;}
  cached.lineOffsets=offsets;
 }
 const requestedName=String(testName||'').split(/\s+›\s+/).pop().replace(/\s+\[case\s+\d+\]$/i,'').trim();
 const titleMatches=(title,name)=>{
  if(!title||!name)return false;
  if(title===name||title.includes(name)||name.includes(title))return true;
  const template=title.replace(/%[sdifjoOc]/g,'__DA_PARAM__').replace(/\$[A-Za-z_$][\w$]*/g,'__DA_PARAM__');
  const escaped=template.split('__DA_PARAM__').map(part=>part.replace(/[.*+?^{}|[\]\\]/g,'\\$&')).join('.*');
  try{return new RegExp('^'+escaped+'(?:\\s+\\[case\\s+\\d+\\])?$').test(name);}catch{return false;}
 };
 const sourceOffsetForLine=line=>
  Number.isInteger(line)&&line>=1&&line<=cached.lineOffsets.length
   ? cached.lineOffsets[line-1] : -1;
 const reportedOffset=sourceOffsetForLine(sourceLine);
 let testBlock=testBlocks.find(block=>block.line===sourceLine);
 let matchMethod=testBlock?'EXACT_REGISTRATION_LINE':null;
 if(!testBlock&&reportedOffset>=0){
  const containing=testBlocks.filter(block=>block.open<=reportedOffset&&block.close>=reportedOffset);
  if(containing.length){
   testBlock=containing.sort((left,right)=>(left.close-left.open)-(right.close-right.open))[0];
   matchMethod='SOURCE_LINE_WITHIN_TEST_CALLBACK';
  }
 }
 if(!testBlock&&requestedName){
  const titleCandidates=testBlocks.filter(block=>titleMatches(block.title,requestedName));
  if(titleCandidates.length===1){
   testBlock=titleCandidates[0];
   matchMethod='UNIQUE_SCENARIO_TITLE';
  }else if(titleCandidates.length>1&&reportedOffset>=0){
   testBlock=titleCandidates.find(block=>block.open<=reportedOffset&&block.close>=reportedOffset)||
    titleCandidates.find(block=>block.line===sourceLine)||null;
   if(testBlock)matchMethod='DUPLICATE_TITLE_DISAMBIGUATED_BY_SOURCE_LINE';
  }
 }
 const reportedLine=Number.isInteger(sourceLine)&&sourceLine>0&&sourceLine<=lines.length?sourceLine:null;
 const registrationLine=testBlock?.line??null;
 const contextLine=registrationLine??reportedLine;
 const registrationLineSource=testBlock
  ? (matchMethod==='EXACT_REGISTRATION_LINE'?'framework-registration-location':'source-context-resolution')
  : reportedLine!==null?'reported-source-line-unmatched':'unresolved';
 const lineIndex=contextLine?contextLine-1:lines.length-1;
 const registrationOffset=testBlock?.open??(contextLine?sourceOffsetForLine(contextLine):-1);
 const suiteBlocks=allBlocks.filter(block=>/^(?:describe|suite)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&block.bodyEnd>registrationOffset&&block.bodyStart<registrationOffset).sort((a,b)=>a.bodyStart-b.bodyStart);
 const suitePath=suiteBlocks.map(block=>({name:block.title||'unnamed suite',line:block.line}));
 const setupBlocks=allBlocks.filter(block=>
  /^(?:(?:t|ctx|context|testContext)\.)?(?:beforeEach|beforeAll|afterEach|afterAll)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&
  suiteBlocks.some(suite=>block.open>suite.bodyStart&&block.close<suite.bodyEnd)
 ).slice(-40);
 const setupHookDeclarations=setupBlocks.map(block=>({hook:block.name,line:block.line}));
 const setupHookFixtureDeclarations=setupBlocks.flatMap(block=>contextBindingEvidence(original,masked,block.bodyStart,block.bodyEnd,block.name));
 const suiteFixtureDeclarations=suiteBlocks.flatMap(suite=>{
  const children=allBlocks.filter(block=>block!==suite&&block.open>suite.bodyStart&&block.close<suite.bodyEnd);
  return contextBindingsInScope(original,masked,suite.bodyStart,suite.bodyEnd,children,'suite:'+String(suite.title||'unnamed suite'));
 });
 if(!cached.rootBlocks){
  cached.rootBlocks=allBlocks.filter(block=>block.open>=0&&block.close<original.length)
   .filter(block=>!allBlocks.some(parent=>parent!==block&&parent.open<block.open&&parent.close>block.close));
 }
 const rootBlocks=cached.rootBlocks;
 if(!cached.moduleFixtureDeclarations)
  cached.moduleFixtureDeclarations=contextBindingsInScope(original,masked,0,masked.length,rootBlocks,'module-scope');
 const moduleFixtureDeclarations=cached.moduleFixtureDeclarations;
 const testBodyBindings=testBlock&&testBlock.bodyStart>=0?contextBindingEvidence(original,masked,testBlock.bodyStart,testBlock.bodyEnd,'test-body'):[];
 const callbackParameterNames=testBlock?contextCallbackParameters(masked,testBlock):[];
 const callbackParameterBindings=callbackParameterNames.map(name=>({
  name,line:testBlock.line,scope:'test-callback-parameter',declarationKind:'callback-parameter',kind:'callback-parameter'
 }));
 const callInputEvidence=testBlock&&testBlock.bodyStart>=0?contextCallInputEvidence(original,masked,testBlock.bodyStart,testBlock.bodyEnd):[];
 const helperReturnInputEvidence=contextHelperReturnEvidence(original,masked,testBlock,callInputEvidence);
 const testBodyEvidence=testBlock?{
  title:testBlock.title??testBlock.titleExpression?.display??null,
  titleDynamic:Boolean(!testBlock.title),titleExpression:testBlock.titleExpression??null,
  line:testBlock.line,callbackParameters:callbackParameterNames,
  sourceRange:{startLine:testBlock.bodyStart>=0?original.slice(0,testBlock.bodyStart).split(/\r?\n/).length:testBlock.line,endLine:testBlock.bodyEnd>=0?original.slice(0,testBlock.bodyEnd).split(/\r?\n/).length:testBlock.endLine||testBlock.line},
  localBindings:testBodyBindings,actionCalls:contextCallNames(masked,testBlock.bodyStart,testBlock.bodyEnd),
  callInputEvidence,
  assertionMatchers:contextAssertionNames(masked,testBlock.bodyStart,testBlock.bodyEnd),
  controlFlow:{
   ifCount:(masked.slice(testBlock.bodyStart,testBlock.bodyEnd).match(/\bif\s*\(/g)||[]).length,
   switchCount:(masked.slice(testBlock.bodyStart,testBlock.bodyEnd).match(/\bswitch\s*\(/g)||[]).length,
   tryCount:(masked.slice(testBlock.bodyStart,testBlock.bodyEnd).match(/\btry\s*\{/g)||[]).length,
   awaitCount:(masked.slice(testBlock.bodyStart,testBlock.bodyEnd).match(/\bawait\b/g)||[]).length,
   throwCount:(masked.slice(testBlock.bodyStart,testBlock.bodyEnd).match(/\bthrow\b/g)||[]).length
  }
 }:{status:'unresolved',reason:'Could not map the test title/registration line to a source callback.'};
 const nearby=lines.slice(Math.max(0,lineIndex-100),Math.min(lines.length,lineIndex+140)).join('\n');
 const fixturePattern=/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,relevantName=/(?:mock|fake|stub|fixture|state|input|payload|request|response|user|person|org|organization|store|vehicle|service|repo|client|db|event|token|auth|session|cart|order|result|expected|actual|body|data|scenario)/i,fixtureNames=[];
 for(const match of nearby.matchAll(fixturePattern)){if(relevantName.test(match[1])&&!fixtureNames.includes(match[1]))fixtureNames.push(match[1]);if(fixtureNames.length>=30)break;}
 const fixtureDeclarations=[...moduleFixtureDeclarations,...suiteFixtureDeclarations,...setupHookFixtureDeclarations,...testBodyBindings,...callbackParameterBindings].slice(0,240);
 const parameterizedInputEvidence=testBlock?.tableInputEvidence||[];
 const importedJsonInputEvidence=contextImportedJsonEvidence(original,absolute,testBlock)
  .map(item=>({...item,source:'static-json-import',line:testBlock?.line}));
 const importedMemberInputEvidence=contextImportedMemberLiteralEvidence(original,absolute,testBlock,callInputEvidence);
 const bindingSafeLiteralEvidence=fixtureDeclarations.flatMap(binding=>{
  const direct=binding.safeLiteralValues||[];
  const fallback=(binding.literalProperties||[]).map(property=>({
   path:(binding.name||'fixture')+'.'+property.key,
   kind:'legacy-object-literal-property',value:property.value
  }));
  return (Array.isArray(binding.safeLiteralValues)?direct:fallback).map(item=>({
   ...item,source:'binding:'+binding.scope+':'+binding.name,line:binding.line
  }));
 });
 const callSafeLiteralEvidence=callInputEvidence.flatMap(call=>
  (call.arguments||[]).flatMap(argument=>{
   const direct=argument.safeLiteralValues||[];
   const fallback=(argument.literalProperties||[]).map(property=>({
    path:'argument['+argument.index+'].'+property.key,
    kind:'call-object-literal-property',value:property.value
   }));
   return (Array.isArray(argument.safeLiteralValues)?direct:fallback).map(item=>({
    ...item,source:'call:'+call.callee,line:call.line
   }));
  })
 );
 const safeLiteralInputEvidence=[...bindingSafeLiteralEvidence,...callSafeLiteralEvidence,
  ...parameterizedInputEvidence.map(item=>({...item,source:'parameterized-case-data',line:testBlock?.line})),
  ...importedJsonInputEvidence,...importedMemberInputEvidence,...helperReturnInputEvidence
 ].filter(item=>item&&item.value!=='[REDACTED]').slice(0,240);
 const safeLiteralInputValueCount=safeLiteralInputEvidence.length;
 const literalFixtureValueCount=fixtureDeclarations.reduce((sum,item)=>
  sum+(item.safeLiteralValues?.length||item.literalProperties?.length||('value'in item?1:0)),0);
 const fixtureDeclarationInventory={
  status:!testBlock?'UNRESOLVED':fixtureDeclarations.length?'DECLARATIONS_FOUND':'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES',
  scopesInspected:['module-scope',...suiteBlocks.map(block=>'suite:'+String(block.title||'unnamed suite')),...setupBlocks.map(block=>block.name),'test-body','test-callback-parameter'],
  declarationCount:fixtureDeclarations.length,declarations:fixtureDeclarations,
  scenarioInputEvidenceCount:callInputEvidence.length,
  safeLiteralInputValueCount,safeLiteralInputEvidence,
  parameterizedInputValueCount:parameterizedInputEvidence.length,
  noLocalDeclarationsIsValid:fixtureDeclarations.length===0&&Boolean(testBlock)
 };
 const workspace=roots.find(root=>absolute===root||absolute.startsWith(root+path.sep))||process.cwd(),sourceFile=path.relative(workspace,absolute).split(path.sep).join('/');
 const fingerprintStart=Math.max(0,lineIndex-100),fingerprintEnd=Math.min(lines.length,lineIndex+140);
 const sourceFingerprint=crypto.createHash('sha256').update(lines.slice(fingerprintStart,fingerprintEnd).join('\n')).digest('hex').slice(0,16);
 const result={
  status:testBlock?'available':reportedLine!==null?'partial':'unavailable',sourceFile,
  testName:redactString(testName||''),registrationLine,reportedLine,registrationLineSource,
  sourceMapping:{
   matched:Boolean(testBlock),matchMethod,reportedLine,
   registrationLine:testBlock?.line??null,
   scenarioTitle:testBlock?.title??testBlock?.titleExpression?.display??null,
   scenarioTitleDynamic:Boolean(testBlock&&!testBlock.title),
   scenarioTitleExpression:testBlock?.titleExpression??null,
   scenarioName:redactString(testName||'')
  },suitePath,
  setupHookDeclarations,moduleFixtureDeclarations,suiteFixtureDeclarations,
  setupHookFixtureDeclarations,testBodyEvidence,fixtureDeclarations,fixtureDeclarationInventory,
  callInputEvidence,parameterizedInputEvidence,importedJsonInputEvidence,
  importedMemberInputEvidence,helperReturnInputEvidence,safeLiteralInputEvidence,safeLiteralInputValueCount,
  nearbyFixtureBindingNames:fixtureNames,sourceFingerprint,
  fixtureStateCapture:{
   status:literalFixtureValueCount?'SOURCE_LITERAL_DECLARATIONS_AVAILABLE':fixtureDeclarations.length?'SOURCE_DECLARATIONS_AVAILABLE':testBlock?'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES':'SOURCE_IDENTIFIERS_ONLY',
   runtimeValuesCaptured:false,fixtureDeclarationCount:fixtureDeclarations.length,literalFixtureValueCount,
   safeLiteralInputValueCount,
   sourceCallInputLiteralValueCount:callSafeLiteralEvidence.length,
   parameterizedLiteralInputValueCount:parameterizedInputEvidence.length,
   reason:'Static source declarations and safe literal call/table inputs are retained. Runtime lexical values remain separate.'
  },
  contextLimitations:'Static source declarations describe fixture construction and scenario operations, not their runtime values. Callback arguments, assertion operands and actual runtime fixtures are recorded separately when available.'
 };
 sourceScenarioResultCache.set(resultKey,structuredClone(result));
 if(sourceScenarioResultCache.size>SOURCE_SCENARIO_RESULT_CACHE_LIMIT)
  sourceScenarioResultCache.delete(sourceScenarioResultCache.keys().next().value);
 return result;
}
function sourceFileScenarioContext(testFile,scenarioName='standalone-script-scenario'){
 const fallback={
  status:'unavailable',sourceFile:testFile?redactString(testFile):null,
  fixtureDeclarations:[],
  fixtureDeclarationInventory:{status:'UNRESOLVED',scopesInspected:['script-file'],declarationCount:0,declarations:[],noLocalDeclarationsIsValid:false},
  fixtureStateCapture:{status:'UNRESOLVED',runtimeValuesCaptured:false,fixtureDeclarationCount:0,literalFixtureValueCount:0}
 };
 if(!testFile)return fallback;
 let absolute;
 try{
  const raw=String(testFile);
  absolute=raw.startsWith('file:')?require('node:url').fileURLToPath(raw):path.resolve(raw);
 }catch(error){return{...fallback,reason:redactString(error.message)};}
 const roots=[process.env.GITHUB_WORKSPACE,process.cwd()].filter(Boolean).map(root=>path.resolve(root));
 if(!roots.some(root=>absolute===root||absolute.startsWith(root+path.sep)))return{...fallback,status:'outside-workspace'};
 let source;
 try{source=fs.readFileSync(absolute,'utf8');}
 catch(error){return{...fallback,reason:redactString(error.message)};}
 const masked=contextMaskSource(source);
 const fixtureDeclarations=contextBindingEvidence(source,masked,0,masked.length,'script-file');
 const callInputEvidence=contextCallInputEvidence(source,masked,0,masked.length);
 const literalFixtureValueCount=fixtureDeclarations.reduce((sum,item)=>
  sum+(item.safeLiteralValues?.length||item.literalProperties?.length||('value'in item?1:0)),0);
 const bindingSafeLiteralEvidence=fixtureDeclarations.flatMap(binding=>{
  const direct=binding.safeLiteralValues||[];
  const fallback=[
   ...(binding.literalProperties||[]).map(property=>({path:(binding.name||'fixture')+'.'+property.key,kind:'legacy-object-literal-property',value:property.value})),
   ...(!direct.length&&!binding.literalProperties?.length&&Object.hasOwn(binding,'value')?[{path:binding.name||'$fixture',kind:'legacy-literal-value',value:binding.value}]:[])
  ];
  return (direct.length?direct:fallback).map(item=>({...item,source:'binding:'+binding.scope+':'+binding.name,line:binding.line}));
 });
 const callSafeLiteralEvidence=callInputEvidence.flatMap(call=>
  (call.arguments||[]).flatMap(argument=>{
   const direct=argument.safeLiteralValues||[];
   const fallback=[
    ...(argument.literalProperties||[]).map(property=>({path:'argument['+argument.index+'].'+property.key,kind:'call-object-literal-property',value:property.value})),
    ...(!direct.length&&!argument.literalProperties?.length&&Object.hasOwn(argument,'value')?[{path:'argument['+argument.index+']',kind:'legacy-literal-value',value:argument.value}]:[])
   ];
   return (direct.length?direct:fallback).map(item=>({...item,source:'call:'+call.callee,line:call.line}));
  })
 );
 const safeLiteralInputEvidence=[...bindingSafeLiteralEvidence,...callSafeLiteralEvidence]
  .filter(item=>item&&item.value!=='[REDACTED]').slice(0,240);
 const safeLiteralInputValueCount=safeLiteralInputEvidence.length;
 const workspace=roots.find(root=>absolute===root||absolute.startsWith(root+path.sep))||process.cwd();
 const sourceFile=path.relative(workspace,absolute).split(path.sep).join('/');
 const inventoryStatus=fixtureDeclarations.length?'DECLARATIONS_FOUND':'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES';
 const inventory={
  status:inventoryStatus,
  scopesInspected:['script-file'],
  declarationCount:fixtureDeclarations.length,
  declarations:fixtureDeclarations,
  scenarioInputEvidenceCount:callInputEvidence.length,
  safeLiteralInputValueCount,safeLiteralInputEvidence,
  noLocalDeclarationsIsValid:fixtureDeclarations.length===0
 };
 return{
  status:'available',
  sourceFile,
  testName:redactString(scenarioName),
  registrationLine:1,
  registrationLineSource:'standalone-script-source-inventory',
  sourceMapping:{matched:true,matchMethod:'STANDALONE_SCRIPT_SOURCE_INVENTORY',reportedLine:1,registrationLine:1,scenarioTitle:redactString(scenarioName)},
  suitePath:[],
  setupHookDeclarations:[],
  moduleFixtureDeclarations:fixtureDeclarations,
  suiteFixtureDeclarations:[],
  setupHookFixtureDeclarations:[],
  testBodyEvidence:{
   status:'standalone-script-source-inventory',
   title:redactString(scenarioName),
   line:1,
   callbackParameters:[],
   localBindings:fixtureDeclarations,
   actionCalls:[...new Set(callInputEvidence.map(item=>item.callee))].slice(0,80),
   callInputEvidence,
   assertionMatchers:contextAssertionNames(masked,0,masked.length),
   controlFlow:{scriptLevel:true}
  },
  fixtureDeclarations,safeLiteralInputEvidence,safeLiteralInputValueCount,callInputEvidence,
  fixtureDeclarationInventory:inventory,
  nearbyFixtureBindingNames:fixtureDeclarations.map(item=>item.name).slice(0,80),
  sourceFingerprint:crypto.createHash('sha256').update(source).digest('hex').slice(0,16),
  fixtureStateCapture:{
   status:literalFixtureValueCount?'SOURCE_LITERAL_DECLARATIONS_AVAILABLE':inventoryStatus,
   runtimeValuesCaptured:false,
   fixtureDeclarationCount:fixtureDeclarations.length,
   literalFixtureValueCount,safeLiteralInputValueCount,
   reason:'Standalone source inventory includes safe literals from local declarations and direct call arguments; it never claims that local variables were observed at runtime.'
  },
  contextLimitations:'One script-level inventory represents a standalone acceptance script, not a registered test() callback. Runtime assertions and live script inputs are recorded separately.'
 };
}
function stableTestId(testFile,testName,sourceLine=null){
 return crypto.createHash('sha256').update([
  process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||'local',
  String(testFile||'unknown-test-file'),String(testName||'unnamed test'),String(sourceLine??'')
 ].join('\\0')).digest('hex').slice(0,32);
}
function scenarioIdentity(context){
 const scenario=context?.scenario&&typeof context.scenario==='object'?context.scenario:{};
 const identity={
  name:redactString(scenario.name||context?.name||'unnamed test scenario'),
  source:redactString(scenario.source||'test-registration-title'),
  file:scenario.file??context?.file??null,
  line:scenario.line??context?.line??null
 };
 if(scenario.parameterization)identity.parameterization=compactDiagnosticValue(scenario.parameterization);
 return identity;
}
function appendRecord(event,fields={},options={}){
 let context=options.isolateTestContext ? null : storage.getStore();
 if(!options.isolateTestContext){
  const explicitTestId=fields?.testId==null?null:String(fields.testId);
  if(explicitTestId&&String(context?.id||'')!==explicitTestId){
   const existingLedger=testLedgers.get(explicitTestId);
   if(existingLedger){
    context=getTestLedger(explicitTestId,existingLedger);
   }else{
   const reporterTestName=fields.testName||fields.name||'unnamed test';
   const reporterTestFile=fields.testFile||fields.file||null;
   const reporterTestLine=fields.testLine??fields.line??null;
   const reporterSourceContext=sourceScenarioContext(reporterTestFile,reporterTestName,reporterTestLine);
   const reporterScenario=fields.scenario||{
    name:reporterTestName,source:'framework-test-reporter-and-source-index',
    file:reporterTestFile,sourceContext:reporterSourceContext
   };
   const reporterInputData={
    ...(fields.inputData||{testName:reporterTestName,testFile:reporterTestFile,captureSource:'framework-test-reporter'}),
    sourceContext:reporterSourceContext,
    fixtureDeclarationInventory:reporterSourceContext.fixtureDeclarationInventory||{status:'UNRESOLVED',declarationCount:0,declarations:[]},
    fixtureDeclarations:reporterSourceContext.fixtureDeclarations||[],
    moduleFixtureDeclarations:reporterSourceContext.moduleFixtureDeclarations||[],
    suiteFixtureDeclarations:reporterSourceContext.suiteFixtureDeclarations||[],
    setupHookFixtureDeclarations:reporterSourceContext.setupHookFixtureDeclarations||[],
    callInputEvidence:reporterSourceContext.testBodyEvidence?.callInputEvidence||[],
    suitePath:reporterSourceContext.suitePath||[],
    testBodyEvidence:reporterSourceContext.testBodyEvidence||null
   };
   context=getTestLedger(explicitTestId,{
    id:explicitTestId,name:reporterTestName,file:reporterTestFile,
    line:reporterTestLine,runner:options.runner||fields.runner||process.env.DA_TEST_RUNNER||'unknown',
    sourceContext:reporterSourceContext,scenario:reporterScenario,
    gateResults:[],lastGateResult:null,reportedContext:false,
    automaticContext:{
     scenario:reporterScenario,
     initialState:{
      ...runtimeSnapshot(),
      sourceContext:reporterSourceContext,
      fixtureDeclarationInventory:reporterSourceContext.fixtureDeclarationInventory||{status:'UNRESOLVED',declarationCount:0,declarations:[]},
      fixtureStateCapture:reporterSourceContext.fixtureStateCapture
     },
     inputData:reporterInputData,
     intermediateGateResults:[],
     expected:{status:'PASS'},
     actual:{status:'RUNNING'}
    }
   });
   }
  }
  else if(context?.id){
   context=getTestLedger(context.id,context);
  }else if(!context&&process.env.DA_TEST_CASE_ID){
   context=commandContextCache ||= {
    id:process.env.DA_TEST_CASE_ID,
    name:redactString(process.env.DA_TEST_CASE_NAME||'script-level acceptance scenario'),
    file:process.env.DA_TEST_CASE_FILE||null,
    line:null,
    runner:process.env.DA_TEST_RUNNER||'command-wrapper',
    scenario:{name:redactString(process.env.DA_TEST_CASE_NAME||'script-level acceptance scenario'),source:'runner-command-context',file:process.env.DA_TEST_CASE_FILE||null},
    gateResults:[],lastGateResult:null,reportedContext:false,
    automaticContext:{initialState:runtimeSnapshot(),inputData:{script:process.env.DA_TEST_CASE_FILE||null,arguments:snapshot(process.argv.slice(1)),captureSource:'runner-command-context'},intermediateGateResults:[],expected:{exitCode:0},actual:{status:'RUNNING'}}
   };
  }
 }
 // Keep a bounded, per-test ledger so terminal records carry the exact
 // assertion/gate path that led to PASS or FAIL, not just the final status.
 if(context&&['GATE_RESULT','GATE_CALL_RESULT','GATE_CALL_THROW'].includes(event)&&Array.isArray(context.gateResults)){
  const gate=snapshot({...fields,status:fields.status||(event==='GATE_CALL_THROW'?'FAIL':'PASS')});
  context.gateResultsTotal=(context.gateResultsTotal||0)+1;
  if(Object.prototype.hasOwnProperty.call(gate,'expected')||Object.prototype.hasOwnProperty.call(gate,'actual')){
   context.gateInputsTotal=(context.gateInputsTotal||0)+1;
  }
  context.gateResults.push(gate);
  if(context.gateResults.length>500){
   context.gateResults.shift();
   context.gateResultsOmitted=(context.gateResultsOmitted||0)+1;
  }
  context.lastGateResult=gate;
 }
 if(context&&/^TEST_CASE_(?:PASS|FAIL|SKIP|TODO|ERROR|EXPECTED_FAILURE|UNEXPECTED_SUCCESS)$/.test(event)){
  const declared=context.declaredContext||{};
  const terminalStatus=fields.status||event.slice('TEST_CASE_'.length);
  const terminalGates=[
   ...(declared.intermediateGateResults||[]),
   ...(fields.intermediateGateResults||[]),
   ...(context.gateResults||[])
  ];
  const gateSummary=summarizeGateResults(terminalGates,context.gateResultsOmitted||0);
  const assertionGateSummary=summarizeGateResults(
   terminalGates.filter(gate=>String(gate?.gate||'').startsWith('assertion:')),
   context.gateResultsOmitted||0
  );
  const expected=fields.expected??(
   context.expectedDeclared&&declared.expected!=null
    ? declared.expected
    : {status:'PASS',allRecordedGates:'PASS',source:'test-runner-terminal-contract'}
  );
  const actual=fields.actual??(
   context.actualDeclared&&declared.actual!=null
    ? declared.actual
    : {
      status:terminalStatus,
      gateSummary,
      ...(fields.callbackResult===undefined?{}:{callbackResult:fields.callbackResult}),
      ...(fields.error?{error:fields.error}:{})
     }
  );
  const initialState=context.fixtureStateDeclared
   ? declared.initialState
   : (context.automaticContext?.initialState??declared.initialState??fields.initialState??runtimeSnapshot());
  const inputData=context.inputDataDeclared
   ? declared.inputData
   : (context.automaticContext?.inputData??declared.inputData??fields.inputData??null);
  fields={
   ...declared,
   ...context.automaticContext,
   ...fields,
   scenario:{...(context.scenario||{}),...(declared.scenario||{})},
   initialState,
   inputData:mergeObservedGateInputs(inputData,context),
   intermediateGateResults:terminalGates,
   expected,
   actual,
   scenarioContextCompleteness:{
    initialState:context.fixtureStateDeclared?'EXPLICIT_FIXTURE_STATE':(context.sourceContext?.fixtureStateCapture?.status||'RUNTIME_AND_SOURCE_IDENTIFIERS_ONLY'),
    inputData:context.inputDataDeclared?'EXPLICIT_INPUTS_PLUS_OBSERVED_GATES':(context.fixtureStateRuntimeCaptured?'CALLBACK_ARGUMENTS_PLUS_RUNTIME_FIXTURE_BINDINGS_AND_GATES':(context.runtimeCallbackArgumentsCaptured?'RUNTIME_CALLBACK_ARGUMENTS_PLUS_OBSERVED_GATES':'CALLBACK_ARGUMENTS_PLUS_OBSERVED_GATES')),
    intermediateGateResults:gateSummary.omitted?'BOUNDED_WITH_OMISSIONS':(gateSummary.total?'CAPTURED':'NO_ASSERTION_GATES_OBSERVED'),
    expectedActual:(context.expectedDeclared&&context.actualDeclared)?'EXPLICIT':'AGGREGATED_TEST_RESULT_AND_GATE_SUMMARY',
    domainFixtureValues:context.fixtureStateDeclared?'DECLARED':(context.fixtureStateRuntimeCaptured?'RUNTIME_CAPTURED':'NOT_CAPTURED_BY_JAVASCRIPT_RUNNER')
   },
   diagnosticSummary:{
    assertionCount:assertionGateSummary.total,
    recordedAssertionCount:assertionGateSummary.recorded,
    omittedGateResults:assertionGateSummary.omitted,
    passedAssertions:assertionGateSummary.passed,
    failedAssertions:assertionGateSummary.failed,
    skippedAssertions:assertionGateSummary.skipped,
    unclassifiedAssertions:assertionGateSummary.unclassified,
    gateOutcome:assertionGateSummary.outcome
   }
  };
 }
 if(context&&event==='RUN_FINISH'){
  const declared=context.declaredContext||{},automatic=context.automaticContext||{};
  const declaredGates=Array.isArray(declared.intermediateGateResults)?declared.intermediateGateResults:[];
  const terminalGates=Array.isArray(fields.intermediateGateResults)?fields.intermediateGateResults:(context.gateResults||[]);
  const initialState=context.fixtureStateDeclared?declared.initialState:(fields.initialState??automatic.initialState??runtimeSnapshot());
  const inputData=context.inputDataDeclared?declared.inputData:(fields.inputData??automatic.inputData??{});
  fields={...declared,...automatic,...fields,
   testId:context.id,
   testName:fields.testName||context.name,
   testFile:fields.testFile||context.file||null,
   scenario:{...(context.scenario||{}),...(declared.scenario||{})},
   initialState,
   inputData:mergeObservedGateInputs(inputData,context),
   intermediateGateResults:[...declaredGates,...terminalGates].slice(-500),
   expected:fields.expected??declared.expected??automatic.expected??{exitCode:0,source:'command-terminal-contract'},
   actual:fields.actual??declared.actual??automatic.actual??{status:fields.status||'COMPLETED'}
  };
 }
 const safeFields=snapshot(fields);
 // Keep semantic lists as JSON arrays so consumers can use array operations.
 // Arbitrary payload arrays remain size-bounded snapshot descriptors.
 const preserveArray=(target,source,key,limit=100)=>{
  if(!target||!source||!Array.isArray(source[key]))return;
  target[key]=source[key].slice(0,limit).map(item=>snapshot(item));
  if(source[key].length>limit)target[key+'Omitted']=source[key].length-limit;
 };
 preserveArray(safeFields,fields,'reportMissingSections',100);
 preserveArray(safeFields,fields,'callbackParameterNames',100);
 preserveArray(safeFields,fields,'outerBindingNames',100);
 preserveArray(safeFields,fields,'suiteScopeIds',100);
 preserveArray(safeFields,fields,'unavailableBindings',100);
 for(const section of ['initialState','inputData','metadata']){
  const sourceSection=fields[section],targetSection=safeFields[section];
  if(!sourceSection||typeof sourceSection!=='object'||!targetSection||typeof targetSection!=='object')continue;
  for(const key of ['hookFixtureBindings','fixtureBindingCheckpoints','callbackParameterNames','callbackArguments','outerBindingNames','suiteScopeIds','parameterNames','reportMissingSections']){
   preserveArray(targetSection,sourceSection,key,100);
  }
  if(sourceSection.callbackArgumentCapture&&targetSection.callbackArgumentCapture){
   preserveArray(targetSection.callbackArgumentCapture,sourceSection.callbackArgumentCapture,'parameterNames',100);
  }
 }
 // Keep per-test gate sequences as JSON arrays so consumers can iterate them.
 if(Array.isArray(fields.intermediateGateResults)){
  safeFields.intermediateGateResults=fields.intermediateGateResults.slice(0,500).map(item=>snapshot(item));
  const omitted=Math.max(0,fields.intermediateGateResults.length-500)+(context?.gateResultsOmitted||0);
  if(omitted)safeFields.intermediateGateResultsOmitted=omitted;
 }
 // Preserve the bounded list shape for observed assertion operands too; these
 // values are intended for machine consumption, not human-only display.
 if(fields.inputData&&typeof fields.inputData==='object'&&Array.isArray(fields.inputData.observedGateInputs)){
  safeFields.inputData={
   ...safeFields.inputData,
   observedGateInputs:fields.inputData.observedGateInputs.slice(0,100).map(item=>snapshot(item))
  };
  if(fields.inputData.observedGateInputs.length>100){
   safeFields.inputData.observedGateInputsOmitted=fields.inputData.observedGateInputs.length-100;
  }
 }
 const record={schema:'da-test-diagnostic-v1',recordId:crypto.randomUUID(),
 runId:process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||('local-'+process.pid),timestamp:new Date().toISOString(),
 runner:options.runner||process.env.DA_TEST_RUNNER||'unknown',event,
 ...(context?{testId:context.id,testName:context.name,testFile:context.file||null,testLine:context.line??null,scenario:scenarioIdentity(context)}:{}),...safeFields};
 const line=JSON.stringify(record)+'\n',target=process.env.DA_TEST_DIAGNOSTICS_FILE;
 if(target){fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,line,{flag:'a',mode:0o600});}
 else try{process.stderr.write('[DA_TEST_DIAG] '+line);}catch{/* never mask the original test result */}
 if(context&&event==='RUN_FINISH'&&context.declaredContext){
  const declared=context.declaredContext;
  // Standalone acceptance scripts have one runner-owned scenario rather than
  // framework test cases. Preserve its explicit fixture and input context on
  // the command's terminal record as well.
  const terminalFields={
   ...declared,
   ...fields,
   scenario:{...(context.scenario||{}),...(declared.scenario||{})},
   initialState:declared.initialState??context.automaticContext?.initialState??fields.initialState??runtimeSnapshot(),
   inputData:mergeObservedGateInputs(declared.inputData??context.automaticContext?.inputData??fields.inputData??null,context),
   intermediateGateResults:[...(declared.intermediateGateResults||[]),...(fields.intermediateGateResults||[]),...(context.gateResults||[])]
  };
  Object.assign(record,terminalFields);
 }
 const terminalTestEvent=/^TEST_CASE_(?:PASS|FAIL|SKIP|TODO|ERROR|EXPECTED_FAILURE|UNEXPECTED_SUCCESS)$/.test(event);
 if(terminalTestEvent||(event==='RUN_FINISH'&&Boolean(context?.id||record.testId))){
  const scenarioReport=buildScenarioReport(record,event,context);
  appendRecord('TEST_SCENARIO_REPORT',scenarioReport,{
   runner:options.runner||record.runner||'unknown',
   isolateTestContext:true
  });
 }
 if(context&&/^TEST_CASE_(?:PASS|FAIL|SKIP|TODO|ERROR|EXPECTED_FAILURE|UNEXPECTED_SUCCESS)$/.test(event))testLedgers.delete(String(context.id));
 return record;
}
function createDiagnosticTest(register,options={}){
 if(register?.[DIAGNOSTIC_ADAPTER])return register;
 if(typeof register!=='function')throw new TypeError('A test registration function is required');
 function invoke(registrar,args,registrationOptions={}){
  const copy=[...args];
  // Some runners accept options/timeout after the callback. Locate the last
  // callable argument instead of assuming that the callback is always last.
  let index=-1;
  for(let candidate=copy.length-1;candidate>=0;candidate--){
   if(typeof copy[candidate]==='function'){index=candidate;break;}
  }
  const callback=index>=0?copy[index]:null;
  if(typeof callback!=='function'){
   appendRecord('TEST_CASE_REGISTERED',{testName:copy[0],callbackPresent:false,initialState:runtimeSnapshot()},options);
   return Reflect.apply(registrar,undefined,copy);
  }
  const registrationContext=typeof options.resolveContext==='function'?options.resolveContext(copy[0],callback)||{}:{};
  const baseTestName=redactString(copy[0]??callback.name??'anonymous test');
  const testFile=options.testFile||options.file||registrationContext.testFile||null;
  const testLine=registrationContext.line??null;
  const registrationIdentity=crypto.randomUUID();
  let invocationCount=0;

  copy[index]=async function(...callbackArgs){
   invocationCount++;
   // A parameterized registration may execute the same wrapped callback for
   // many rows. Allocate a fresh identity and gate ledger per invocation so
   // evidence from different rows can never bleed into one testcase.
   const parameterizedCaseIndex=registrationOptions.parameterized?invocationCount:null;
   const testName=parameterizedCaseIndex===null
    ? baseTestName
    : redactString(baseTestName+' [case '+parameterizedCaseIndex+']');
   const sourceContext=sourceScenarioContext(testFile,testName,testLine);
   const context={
    id:typeof options.testId==='function'
      ? options.testId(testName,callback,registrationContext,callbackArgs,parameterizedCaseIndex)
      : stableTestId(testFile,testName+'|'+registrationIdentity,testLine),
    name:testName,file:testFile,line:testLine,runner:options.runner||'unknown',
    reportedContext:false,startedAt:Date.now(),gateResults:[],lastGateResult:null,declaredContext:null,
    sourceContext,parameterizedCaseIndex,
    scenario:{
     name:testName,
     source:parameterizedCaseIndex===null?'test-registration-title-and-source-index':'parameterized-test-row-and-source-index',
     file:testFile,line:testLine,sourceContext,
     ...(parameterizedCaseIndex===null?{}:{parameterization:{method:registrationOptions.method||'unknown',caseIndex:parameterizedCaseIndex}})
    }
   };
   const started=Date.now();
   return storage.run(context,async()=>{
    const automaticContext={
     scenario:context.scenario,
     initialState:{
      ...runtimeSnapshot(),
      sourceContext,
      fixtureDeclarationInventory:sourceContext?.fixtureDeclarationInventory||{
       status:'UNRESOLVED',scopesInspected:[],declarationCount:0,declarations:[]
      },
      fixtureStateCapture:{
       status:sourceContext?.fixtureStateCapture?.status||'SOURCE_IDENTIFIERS_ONLY',
       runtimeValuesCaptured:false,
       fixtureDeclarationCount:sourceContext?.fixtureStateCapture?.fixtureDeclarationCount||0,
       literalFixtureValueCount:sourceContext?.fixtureStateCapture?.literalFixtureValueCount||0,
       setupHookDeclarations:sourceContext?.setupHookDeclarations||[],
       setupHookFixtureDeclarations:sourceContext?.setupHookFixtureDeclarations||[],
       testBodyLocalBindings:sourceContext?.testBodyEvidence?.localBindings||[],
       reason:sourceContext?.fixtureStateCapture?.reason||'JavaScript runner adapters cannot inspect runtime lexical fixture values; reportTestContext(initialState) remains the live-value path.'
      }
     },
     inputData:{
      scenarioName:context.name,testName:context.name,testFile:context.file,sourceLine:context.line,
      sourceContext,
      fixtureDeclarationInventory:sourceContext?.fixtureDeclarationInventory||{
       status:'UNRESOLVED',scopesInspected:[],declarationCount:0,declarations:[]
      },
      fixtureDeclarations:sourceContext?.fixtureDeclarations||[],
      moduleFixtureDeclarations:sourceContext?.moduleFixtureDeclarations||[],
      suiteFixtureDeclarations:sourceContext?.suiteFixtureDeclarations||[],
      callInputEvidence:sourceContext?.testBodyEvidence?.callInputEvidence||[],
      safeLiteralInputEvidence:sourceContext?.safeLiteralInputEvidence||[],
      safeLiteralInputValueCount:sourceContext?.safeLiteralInputValueCount||0,
      parameterizedInputEvidence:sourceContext?.parameterizedInputEvidence||[],
      suitePath:sourceContext?.suitePath||[],
      setupHookDeclarations:sourceContext?.setupHookDeclarations||[],
      setupHookFixtureDeclarations:sourceContext?.setupHookFixtureDeclarations||[],
      testBodyEvidence:sourceContext?.testBodyEvidence||null,
      nearbyFixtureBindingNames:sourceContext?.nearbyFixtureBindingNames||[],
      callbackArguments:callbackArgs, captureSource:'diagnostic-test-adapter',declared:false,
      ...(parameterizedCaseIndex===null?{}:{parameterization:{method:registrationOptions.method||'unknown',caseIndex:parameterizedCaseIndex}})
     },
     intermediateGateResults:[],
     expected:{status:'PASS',allRecordedGates:'PASS',source:'test-completion-contract'},
     actual:{status:'RUNNING'}
    };
    context.automaticContext=automaticContext;
    reportAutomaticTestContext(testName,{
     testFile,
     registrationLine:testLine,
     capturePhase:'test-callback-entry-before-user-code',
     captureSource:'shared-js-adapter-explicit-declaration',
     fixtureBindings:{},
     outerFixtureBindings:{},
     localSetupBindings:{},
     callbackParameters:{
      values:callbackArgs,
      argumentCount:callbackArgs.length,
      parameterizedCaseIndex
     },
     intermediateGateResults:[],
     expected:automaticContext.expected,
     actual:{status:'RUNNING',phase:'TEST_CALLBACK_ENTRY'},
     context:{
      declarationMode:'ADAPTER_GENERATED_EXPLICIT',
      captureSource:'shared-js-test-adapter',
      capturePhase:'test-callback-entry-before-user-code'
     }
    });
    // This entry declaration must not freeze RUNNING as the terminal outcome.
    context.fixtureStateDeclared=false;
    context.inputDataDeclared=false;
    context.expectedDeclared=false;
    context.actualDeclared=false;
    appendRecord('TEST_CONTEXT_AUTO',automaticContext,options);
    appendRecord('TEST_CASE_START',{...automaticContext},options);
    try{
     const result=await Reflect.apply(callback,this,callbackArgs);
     appendRecord('TEST_CASE_PASS',{
      status:'PASS',durationMs:Date.now()-started,
      callbackResult:result===undefined?{present:false}:{present:true,value:result},
      contextReported:context.reportedContext
     },options);
     return result;
    }catch(error){
     appendRecord('TEST_CASE_FAIL',{
      status:'FAIL',durationMs:Date.now()-started,
      contextReported:context.reportedContext,error:serializeError(error),
      ...(error?.expected===undefined?{}:{expected:error.expected}),
      ...(error?.actual===undefined?{}:{actual:error.actual})
     },options);
     throw error;
    }
   });
  };
  return Reflect.apply(registrar,undefined,copy);
 }
 function diagnosticTest(...args){return invoke(register,args);}
 // Bun 1.4.x throws from the .only getter while CI=true. Do not read it
 // during module initialization; defer native access until a test explicitly
 // calls test.only(), where Bun's own safety guard should still apply.
 for(const method of ['skip','todo','concurrent','failing']){
  let nativeMethod;
  try{nativeMethod=register[method];}
  catch(error){appendRecord('TEST_ADAPTER_OPTION_UNAVAILABLE',{method,reason:redactString(error?.message||error)},options);continue;}
  if(typeof nativeMethod==='function')diagnosticTest[method]=(...args)=>invoke(nativeMethod,args);
 }
 diagnosticTest.only=(...args)=>invoke(register.only,args);
 // Wrap both table-style APIs. Frameworks expand the table into independent
 // callback invocations; invoke() creates a distinct identity for every row.
 for(const method of ['each','for']){
  try{
   const nativeMethod=register[method];
   if(typeof nativeMethod==='function'){
    diagnosticTest[method]=(...tableArgs)=>{
     const tableRegistrar=Reflect.apply(nativeMethod,register,tableArgs);
     return(...testArgs)=>invoke(tableRegistrar,testArgs,{parameterized:true,method});
    };
   }
  }catch(error){
   appendRecord('TEST_ADAPTER_OPTION_UNAVAILABLE',{method,reason:redactString(error?.message||error)},options);
  }
 }
 try{
  const skipIf=register.skipIf;
  if(typeof skipIf==='function')diagnosticTest.skipIf=condition=>condition?diagnosticTest.skip:diagnosticTest;
 }catch(error){appendRecord('TEST_ADAPTER_OPTION_UNAVAILABLE',{method:'skipIf',reason:redactString(error?.message||error)},options);}
 try{
  const todoIf=register.todoIf;
  if(typeof todoIf==='function')diagnosticTest.todoIf=condition=>condition?diagnosticTest.todo:diagnosticTest;
 }catch(error){appendRecord('TEST_ADAPTER_OPTION_UNAVAILABLE',{method:'todoIf',reason:redactString(error?.message||error)},options);}
 Object.defineProperty(diagnosticTest,DIAGNOSTIC_ADAPTER,{value:true});
 return diagnosticTest;
}

function setTestContextResolver(resolver){
 if(resolver!==null&&typeof resolver!=='function')throw new TypeError('The test context resolver must be a function or null.');
 defaultTestContextResolver=resolver;
}
function reportTestContext(testContext,details={}){
 const runtimeState=runtimeSnapshot();
 const suppliedInitial=details.initialState;
 const initialState=suppliedInitial==null?runtimeState:(suppliedInitial&&typeof suppliedInitial==='object'&&!Array.isArray(suppliedInitial)?{...runtimeState,...suppliedInitial}:{...runtimeState,declaredInitialState:suppliedInitial});
 const payload={scenario:details.scenario??null,initialState,inputData:details.inputData??null,
 intermediateGateResults:details.intermediateGateResults||details.gateResults||[],expected:details.expected??null,actual:details.actual??null,context:details.context||null};
 const active=storage.getStore();
 let resolved={};
 if(!active&&typeof defaultTestContextResolver==='function'){
  try{resolved=defaultTestContextResolver()||{};}catch(error){appendRecord('TEST_CONTEXT_RESOLVER_ERROR',{status:'WARN',error:serializeError(error)});}
 }
 if(!active&&!resolved.testId&&process.env.DA_TEST_CASE_ID){
  resolved={
   testId:process.env.DA_TEST_CASE_ID,
   testName:process.env.DA_TEST_CASE_NAME||'script-level acceptance scenario',
   testFile:process.env.DA_TEST_CASE_FILE||null
  };
 }
 const context=active||(
  resolved.testId?getTestLedger(resolved.testId,{
   id:resolved.testId,name:redactString(resolved.testName||testContext?.fullName||testContext?.name||'unnamed test'),
   file:resolved.testFile||null,line:resolved.line??null,runner:process.env.DA_TEST_RUNNER||'jest',
   scenario:{name:redactString(resolved.testName||'unnamed test'),source:'framework-current-test-state',file:resolved.testFile||null},
   gateResults:[],lastGateResult:null,reportedContext:false,
   automaticContext:{initialState:runtimeSnapshot(),inputData:{testName:resolved.testName||null,testFile:resolved.testFile||null,captureSource:'framework-current-test-state'},intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}}
  }):null
 );
 if(context){
  context.reportedContext=true;context.declaredContext=payload;
  context.fixtureStateDeclared=Object.prototype.hasOwnProperty.call(details,'initialState')&&details.initialState!=null;
  context.inputDataDeclared=Object.prototype.hasOwnProperty.call(details,'inputData')&&details.inputData!=null;
  context.expectedDeclared=Object.prototype.hasOwnProperty.call(details,'expected')&&details.expected!=null;
  context.actualDeclared=Object.prototype.hasOwnProperty.call(details,'actual')&&details.actual!=null;
  context.scenario={...(context.scenario||{}),...(details.scenario||{}),name:details.scenario?.name||context.name,source:details.scenario?.source||'explicit-reportTestContext'};
 }
 appendRecord('TEST_CONTEXT',{
  ...(context?{testId:context.id,testName:context.name,testFile:context.file||null,scenario:context.scenario}:
   {testName:resolved.testName||testContext?.fullName||testContext?.name||null}),
  ...payload
 });
 if(typeof testContext?.diagnostic==='function')try{testContext.diagnostic('DA_TEST_CONTEXT:'+JSON.stringify(snapshot(payload)));}catch{/* supplemental */}
}



const pendingHookFixtureCaptures = new Map();
const hookFixtureCapturesByContext = new WeakMap();

function hookLifecycleName(name){
 const parts=String(name||'').split('.');
 for(let index=parts.length-1;index>=0;index--){
  if(/^(?:beforeEach|beforeAll|afterEach|afterAll)$/.test(parts[index]))return parts[index];
 }
 return parts.at(-1)||'unknown-hook';
}

function hookFixtureScopeKey(metadata,scopeId){
 const file=metadata.testFile||metadata.sourceFile||'unknown-test-file';
 return path.resolve(file)+'::'+String(scopeId||'__root__');
}
function pushBounded(list,item,limit=80){
 list.push(item);
 if(list.length>limit)list.splice(0,list.length-limit);
}
function attachHookFixture(context,item){
 if(!context?.automaticContext)return false;
 const initial=context.automaticContext.initialState||
  (context.automaticContext.initialState={...runtimeSnapshot()});
 const input=context.automaticContext.inputData||
  (context.automaticContext.inputData={});
 const fixtures=initial.hookFixtureBindings||(initial.hookFixtureBindings=[]);
 const inputs=input.hookFixtureBindings||(input.hookFixtureBindings=[]);
 pushBounded(fixtures,item);
 pushBounded(inputs,item);
 context.hookFixtureCaptureCount=(context.hookFixtureCaptureCount||0)+1;
 context.fixtureStateRuntimeCaptured=true;
 if(context.sourceContext?.fixtureStateCapture){
  context.sourceContext.fixtureStateCapture={
   ...context.sourceContext.fixtureStateCapture,
   status:'RUNTIME_CAPTURED',
   runtimeValuesCaptured:true,
   hookFixtureCaptureCount:context.hookFixtureCaptureCount
  };
 }
 return true;
}
function takePendingHookFixtures(metadata,skipHookNamesByScope=new Map()){
 const result=[],ambiguous=[],scopeIds=metadata.suiteScopeIds||['__root__'];
 for(const scopeId of scopeIds){
  const key=hookFixtureScopeKey(metadata,scopeId);
  const pending=pendingHookFixtureCaptures.get(key);
  if(!pending)continue;
  const skipNames=skipHookNamesByScope.get(scopeId)||new Set();
  for(const item of pending.beforeAll){
   if(!skipNames.has('beforeAll'))result.push({...item,correlation:'PERSISTENT_SUITE_SETUP'});
  }
  const expected=Number(metadata.expectedBeforeEachHookCountByScope?.[scopeId]||0);
  if(expected>0){
   if(skipNames.has('beforeEach')){
    pending.beforeEach.splice(0,Math.min(expected,pending.beforeEach.length));
   }else if(pending.beforeEach.length===expected){
    for(const item of pending.beforeEach.splice(0,expected))result.push({...item,correlation:'SERIAL_HOOK_ORDER'});
   }else if(pending.beforeEach.length){
    ambiguous.push({
     scopeId,expectedHookCaptures:expected,observedPendingHookCaptures:pending.beforeEach.length,
     reason:'Concurrent or incomplete setup-hook execution could not be mapped to one test without risking cross-test attribution.'
    });
    if(pending.beforeEach.length>Math.max(expected*4,20))pending.beforeEach.splice(0,pending.beforeEach.length-Math.max(expected*2,10));
   }
  }
  if(!pending.beforeAll.length&&!pending.beforeEach.length)pendingHookFixtureCaptures.delete(key);
 }
 return {fixtures:result,ambiguous};
}
function captureScenarioBindings(metadata={},bindingGetters={}){
 const phase=metadata.phase||'CALLBACK_ENTRY';
 let context=storage.getStore(),resolved={};
 const suiteLevelSetup=phase.startsWith('HOOK_')&&hookLifecycleName(metadata.hookName)==='beforeAll';
 if(!context&&!suiteLevelSetup&&typeof defaultTestContextResolver==='function'){
  try{resolved=defaultTestContextResolver()||{};}catch(error){
   appendRecord('TEST_CONTEXT_RESOLVER_ERROR',{status:'WARN',error:serializeError(error)});
  }
 }
 if(!context&&!resolved.testId&&process.env.DA_TEST_CASE_ID){
  resolved={testId:process.env.DA_TEST_CASE_ID,testName:process.env.DA_TEST_CASE_NAME||'script-level acceptance scenario',testFile:process.env.DA_TEST_CASE_FILE||null};
 }
 if(!context&&resolved.testId){
  const sourceContext=resolved.sourceContext||sourceScenarioContext(resolved.testFile||metadata.testFile,resolved.testName,metadata.sourceLine);
  context=getTestLedger(resolved.testId,{
   id:resolved.testId,name:redactString(resolved.testName||'unnamed test'),
   file:resolved.testFile||metadata.testFile||null,line:metadata.sourceLine??resolved.line??null,
   runner:process.env.DA_TEST_RUNNER||'jest',sourceContext,
   scenario:{name:redactString(resolved.testName||'unnamed test'),source:'runtime-lexical-binding-capture',sourceContext},
   gateResults:[],lastGateResult:null,reportedContext:false,
   automaticContext:{
    scenario:{name:redactString(resolved.testName||'unnamed test'),source:'runtime-lexical-binding-capture',sourceContext},
    initialState:{...runtimeSnapshot(),sourceContext,fixtureStateCapture:sourceContext.fixtureStateCapture},
    inputData:{testName:resolved.testName||null,testFile:resolved.testFile||metadata.testFile||null,sourceContext,captureSource:'runtime-lexical-binding-scope'},
    intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}
   }
  });
 }

 const capturedBindings={},unavailableBindings=[],rawValues={};
 const parameterNames=new Set(metadata.callbackParameterNames||[]);
 for(const [name,getter] of Object.entries(bindingGetters||{}).slice(0,40)){
  try{
   const value=typeof getter==='function'?getter():getter;
   rawValues[name]=value;
   capturedBindings[name]={
    available:true,
    value:value===undefined?{$type:'undefined'}:snapshot(value)
   };
  }catch(error){
   unavailableBindings.push({name,error:typeof error?.name==='string'?error.name:'UNAVAILABLE'});
  }
 }
 const contextParameter=(metadata.callbackParameterNames||[])
  .map(name=>rawValues[name])
  .find(value=>value&&typeof value==='object')||null;

 if(phase.startsWith('HOOK_')){
  const item={
   testFile:metadata.testFile||context?.file||null,
   runner:context?.runner||process.env.DA_TEST_RUNNER||'unknown',
   hookName:metadata.hookName||'unknown-hook',
   hookScopeId:metadata.hookScopeId||'__root__',
   suiteScopeIds:metadata.suiteScopeIds||['__root__'],
   sourceLine:metadata.sourceLine,captureId:metadata.captureId,phase,
   capturedBindings,unavailableBindings,
   capturedBindingCount:Object.keys(capturedBindings).length
  };

  // A nested suite can execute while an unrelated outer test's
  // AsyncLocalStorage context is active. Attach directly only when file
  // identity proves that the active context belongs to this hook's test file.
  const sameSourceTest=Boolean(
   context&&context.file&&metadata.testFile&&
   path.resolve(context.file)===path.resolve(metadata.testFile)
  );
  if(contextParameter){
   const existing=hookFixtureCapturesByContext.get(contextParameter)||[];
   pushBounded(existing,item);
   hookFixtureCapturesByContext.set(contextParameter,existing);
  }

  if(sameSourceTest&&context){
   if(!context.automaticContext){
    context.automaticContext={
     scenario:context.scenario,initialState:{...runtimeSnapshot(),sourceContext:context.sourceContext},
     inputData:{testName:context.name,testFile:context.file,sourceContext:context.sourceContext},
     intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}
    };
   }
   if(phase==='HOOK_EXIT'&&['beforeEach','beforeAll'].includes(hookLifecycleName(item.hookName))){
    attachHookFixture(context,{...item,correlation:'ACTIVE_TEST_CONTEXT'});
   }else{
    const initial=context.automaticContext.initialState||(context.automaticContext.initialState={...runtimeSnapshot()});
    const input=context.automaticContext.inputData||(context.automaticContext.inputData={});
    const checkpoints=initial.fixtureBindingCheckpoints||(initial.fixtureBindingCheckpoints=[]);
    const inputCheckpoints=input.fixtureBindingCheckpoints||(input.fixtureBindingCheckpoints=[]);
    if(checkpoints.length<25)checkpoints.push(item);
    else initial.fixtureBindingCheckpointsOmitted=(initial.fixtureBindingCheckpointsOmitted||0)+1;
    if(inputCheckpoints.length<25)inputCheckpoints.push(item);
    else input.fixtureBindingCheckpointsOmitted=(input.fixtureBindingCheckpointsOmitted||0)+1;
   }
  }

  // Keep a suite/file queue even when another ALS context is active. The
  // testcase consumes this only if the shared test context matches or the
  // expected serial beforeEach hook count is unambiguous.
  if(phase==='HOOK_EXIT'&&['beforeEach','beforeAll'].includes(hookLifecycleName(item.hookName))){
   const scopeId=item.hookScopeId||'__root__';
   const key=hookFixtureScopeKey(metadata,scopeId);
   const pending=pendingHookFixtureCaptures.get(key)||{beforeAll:[],beforeEach:[]};
   if(hookLifecycleName(item.hookName)==='beforeAll')pushBounded(pending.beforeAll,item);
   else pushBounded(pending.beforeEach,item);
   pendingHookFixtureCaptures.set(key,pending);
   if(pendingHookFixtureCaptures.size>500){
    const oldest=pendingHookFixtureCaptures.keys().next().value;
    if(oldest!==key)pendingHookFixtureCaptures.delete(oldest);
   }
  }

  appendRecord('TEST_FIXTURE_BINDINGS',{
   ...(sameSourceTest&&context?{testId:context.id,testName:context.name}:{}),
   ...item,
   correlated:sameSourceTest&&Boolean(context),
   correlationStatus:sameSourceTest&&context?'ACTIVE_TEST_CONTEXT':(contextParameter?'TEST_CONTEXT_OBJECT_PENDING':'FILE_AND_SUITE_SCOPE_PENDING')
  },{runner:item.runner});
  return {captured:Object.keys(capturedBindings).length,unavailable:unavailableBindings.length,correlated:sameSourceTest&&Boolean(context)};
 }
 if(!context){
  appendRecord('TEST_FIXTURE_BINDINGS',{
   testFile:metadata.testFile||null,runner:process.env.DA_TEST_RUNNER||'unknown',
   phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,
   capturedBindings,unavailableBindings,capturedBindingCount:Object.keys(capturedBindings).length,
   correlated:false,correlationStatus:'NO_ACTIVE_TEST_CONTEXT'
  });
  return {captured:Object.keys(capturedBindings).length,unavailable:unavailableBindings.length,correlated:false};
 }
 if(!context.automaticContext){
  context.automaticContext={
   scenario:context.scenario,
   initialState:{...runtimeSnapshot(),sourceContext:context.sourceContext},
   inputData:{testName:context.name,testFile:context.file,sourceContext:context.sourceContext,captureSource:'runtime-lexical-binding-scope'},
   intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}
  };
 }
 const initial=context.automaticContext.initialState||
  (context.automaticContext.initialState={...runtimeSnapshot()});
 const input=context.automaticContext.inputData||
  (context.automaticContext.inputData={});
 if(phase==='CALLBACK_ENTRY'){
  // Bind framework hook-local snapshots to this test only when the framework
  // passes the same context object or the per-suite hook queue is unambiguous.
  const correlatedHooks=[];
  const matchedHookNamesByScope=new Map();
  if(contextParameter){
   const fromContext=hookFixtureCapturesByContext.get(contextParameter)||[];
   for(const item of fromContext){
    correlatedHooks.push({...item,correlation:'SHARED_TEST_CONTEXT_OBJECT'});
    if(item.hookScopeId){
     const names=matchedHookNamesByScope.get(item.hookScopeId)||new Set();
     names.add(hookLifecycleName(item.hookName));
     matchedHookNamesByScope.set(item.hookScopeId,names);
    }
   }
   hookFixtureCapturesByContext.delete(contextParameter);
  }
  const pending=takePendingHookFixtures(metadata,matchedHookNamesByScope);
  correlatedHooks.push(...pending.fixtures);
  if(correlatedHooks.length){
   const existingInitial=initial.hookFixtureBindings||[];
   const existingInput=input.hookFixtureBindings||[];
   initial.hookFixtureBindings=[...existingInitial,...correlatedHooks];
   input.hookFixtureBindings=[...existingInput,...correlatedHooks];
  }
  const totalHookFixtureCaptures=Math.max(
   context.hookFixtureCaptureCount||0,
   initial.hookFixtureBindings?.length||0
  );
  if(pending.ambiguous.length){
   initial.hookFixtureCaptureWarnings=pending.ambiguous;
   input.hookFixtureCaptureWarnings=pending.ambiguous;
  }
  initial.fixtureBindings=capturedBindings;
  initial.fixtureStateCapture={
   ...(initial.fixtureStateCapture||context.sourceContext?.fixtureStateCapture||{}),
   status:Object.keys(capturedBindings).length||totalHookFixtureCaptures?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_ATTEMPTED',
   runtimeValuesCaptured:Object.keys(capturedBindings).length>0||totalHookFixtureCaptures>0,
   capturedBindingCount:Object.keys(capturedBindings).length,
   unavailableBindingCount:unavailableBindings.length,
   hookFixtureCaptureCount:totalHookFixtureCaptures,
   hookFixtureCaptureWarnings:pending.ambiguous.length,
   sourceLine:metadata.sourceLine
  };
  input.fixtureBindings=capturedBindings;
  const callbackArguments={};
  for(const name of metadata.callbackParameterNames||[]){
   if(Object.prototype.hasOwnProperty.call(capturedBindings,name))callbackArguments[name]=capturedBindings[name];
  }
  input.callbackArguments=callbackArguments;
  input.callbackArgumentCapture={
   parameterNames:metadata.callbackParameterNames||[],
   capturedParameterCount:Object.keys(callbackArguments).length
  };
  context.runtimeCallbackArgumentsCaptured=Object.keys(callbackArguments).length>0;
  input.fixtureBindingCapture={
   phase,sourceLine:metadata.sourceLine,unavailableBindings,
   hookFixtureCaptureCount:correlatedHooks.length,hookFixtureCaptureWarnings:pending.ambiguous
  };
  if(context.sourceContext?.fixtureStateCapture){
   context.sourceContext.fixtureStateCapture={
    ...context.sourceContext.fixtureStateCapture,
    status:Object.keys(capturedBindings).length||totalHookFixtureCaptures?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_ATTEMPTED',
    runtimeValuesCaptured:Object.keys(capturedBindings).length>0||totalHookFixtureCaptures>0,
    capturedBindingCount:Object.keys(capturedBindings).length,
    hookFixtureCaptureCount:totalHookFixtureCaptures,
    unavailableBindingCount:unavailableBindings.length
   };
  }
  context.fixtureStateRuntimeCaptured=Object.keys(capturedBindings).length>0||totalHookFixtureCaptures>0;
 }else if(phase==='SCRIPT_FIXTURE_DECLARATION'){
  // A standalone acceptance script has no framework callback. Preserve the
  // actual module-scope values captured after each declaration in its one
  // command-level scenario, while keeping a bounded chronological trail.
  const fixtures=initial.fixtureBindings||(initial.fixtureBindings={});
  Object.assign(fixtures,capturedBindings);
  context.scriptFixtureCaptureCount=(context.scriptFixtureCaptureCount||0)+1;
  const capturedBindingCount=Object.keys(fixtures).length;
  initial.fixtureStateCapture={
   ...(initial.fixtureStateCapture||context.sourceContext?.fixtureStateCapture||{}),
   status:capturedBindingCount?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_ATTEMPTED',
   runtimeValuesCaptured:capturedBindingCount>0,
   capturedBindingCount,
   scriptFixtureCapturePoints:context.scriptFixtureCaptureCount,
   captureSource:'standalone-script-runtime-fixture',
   lastCaptureSourceLine:metadata.sourceLine
  };
  input.fixtureBindings=fixtures;
  input.scriptFixtureCapturePoints=context.scriptFixtureCaptureCount;
  context.fixtureStateRuntimeCaptured=capturedBindingCount>0;
  const checkpoints=initial.fixtureBindingCheckpoints||(initial.fixtureBindingCheckpoints=[]);
  if(checkpoints.length<100)checkpoints.push({phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,bindings:capturedBindings,unavailableBindings});
  else initial.fixtureBindingCheckpointsOmitted=(initial.fixtureBindingCheckpointsOmitted||0)+1;
  const inputCheckpoints=input.fixtureBindingCheckpoints||(input.fixtureBindingCheckpoints=[]);
  if(inputCheckpoints.length<100)inputCheckpoints.push({phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,bindings:capturedBindings,unavailableBindings});
  else input.fixtureBindingCheckpointsOmitted=(input.fixtureBindingCheckpointsOmitted||0)+1;
 }else{
  const checkpoints=initial.fixtureBindingCheckpoints||(initial.fixtureBindingCheckpoints=[]);
  if(checkpoints.length<25)checkpoints.push({phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,bindings:capturedBindings,unavailableBindings});
  else initial.fixtureBindingCheckpointsOmitted=(initial.fixtureBindingCheckpointsOmitted||0)+1;
  const inputCheckpoints=input.fixtureBindingCheckpoints||(input.fixtureBindingCheckpoints=[]);
  if(inputCheckpoints.length<25)inputCheckpoints.push({phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,bindings:capturedBindings,unavailableBindings});
  else input.fixtureBindingCheckpointsOmitted=(input.fixtureBindingCheckpointsOmitted||0)+1;
 }
 appendRecord('TEST_FIXTURE_BINDINGS',{
  testId:context.id,testName:context.name,testFile:context.file||metadata.testFile||null,
  runner:context.runner,phase,sourceLine:metadata.sourceLine,captureId:metadata.captureId,
  capturedBindings,unavailableBindings,capturedBindingCount:Object.keys(capturedBindings).length
 },{
  runner:context.runner||process.env.DA_TEST_RUNNER||'unknown',
  // The command ledger is already updated above. Reconstructing a reporter
  // context here duplicates the full source inventory in every event and can
  // make large standalone-test logs exceed Node's single-string limit.
  isolateTestContext:phase==='SCRIPT_FIXTURE_DECLARATION'
 });
 return {captured:Object.keys(capturedBindings).length,unavailable:unavailableBindings.length,correlated:true};
}
function reportAutomaticTestContext(scenarioName,details={}){
 const active=currentTestContext();
 const title=redactString(scenarioName||active?.name||'unnamed test scenario');
 const fixtureBindings=details.fixtureBindings&&typeof details.fixtureBindings==='object'?details.fixtureBindings:{};
 const outerFixtureBindings=details.outerFixtureBindings&&typeof details.outerFixtureBindings==='object'?details.outerFixtureBindings:{};
 const localSetupBindings=details.localSetupBindings&&typeof details.localSetupBindings==='object'?details.localSetupBindings:fixtureBindings;
 const callbackParameters=details.callbackParameters&&typeof details.callbackParameters==='object'?details.callbackParameters:{};
 const sourceContext=active?.sourceContext||null;
 const testFile=details.testFile||active?.file||null;
 const registrationLine=details.registrationLine??active?.line??null;
 const allFixtures={...outerFixtureBindings,...fixtureBindings};
 return reportTestContext(null,{
  scenario:{
   name:title,
   source:'explicit-test-scenario-context',
   file:testFile,
   line:registrationLine,
   parameterized:Boolean(details.parameterized),
   captureSource:details.captureSource||'test-callback-runtime-bindings'
  },
  initialState:{
   ...runtimeSnapshot(),
   sourceContext,
   fixtureDeclarationInventory:sourceContext?.fixtureDeclarationInventory||{status:'UNRESOLVED',declarationCount:0,declarations:[]},
   fixtureCapture:{
    status:'RUNTIME_VALUES_CAPTURED',
    runtimeValuesCaptured:true,
    capturePhase:details.capturePhase||'after-leading-setup-before-first-action',
    fixtureBindingNames:Object.keys(allFixtures)
   },
   fixtureBindings:allFixtures
  },
  inputData:{
   scenarioName:title,
   callbackParameters,
   outerFixtureBindings,
   localSetupBindings,
   fixtureBindings:allFixtures,
   sourceContext,
   fixtureDeclarationInventory:sourceContext?.fixtureDeclarationInventory||{status:'UNRESOLVED',declarationCount:0,declarations:[]},
   fixtureDeclarations:sourceContext?.fixtureDeclarations||[],
   callInputEvidence:sourceContext?.testBodyEvidence?.callInputEvidence||[],
   testFile,
   registrationLine,
   parameterized:Boolean(details.parameterized),
   capturePhase:details.capturePhase||'after-leading-setup-before-first-action'
  },
  intermediateGateResults:details.intermediateGateResults||[],
  expected:details.expected??null,
  actual:details.actual??null,
  context:{
   ...(details.context&&typeof details.context==='object'&&!Array.isArray(details.context)?details.context:{}),
   captureSource:details.captureSource||'test-callback-runtime-bindings',
   fixtureBindingNames:Object.keys(allFixtures),
   callbackParameterNames:Object.keys(callbackParameters),
   scenarioOperations:details.scenarioOperations||null
  }
 });
}

function reportGateResult(gate,expected,actual,details={}){
 const status=details.status?String(details.status).toUpperCase():(Object.is(expected,actual)?'PASS':'FAIL');
 const value=status==='PASS'?compactDiagnosticValue:snapshot;
 return appendRecord('GATE_RESULT',{gate,status,expected:value(expected),actual:value(actual),reason:details.reason||null,evidence:details.evidence||null,durationMs:details.durationMs??null,error:details.error?serializeError(details.error):null});
}
function traceDiagnosticCall(name,implementation){
 return(...args)=>{const started=Date.now(),callId=crypto.randomUUID();appendRecord('GATE_CALL_BEGIN',{callId,gate:name,inputData:args.map(value=>compactDiagnosticValue(value)),initialState:runtimeSnapshot()});
  const pass=value=>{appendRecord('GATE_CALL_RESULT',{callId,gate:name,status:'PASS',durationMs:Date.now()-started,expected:'function returns without throwing',actual:compactDiagnosticValue(value)});return value;};
  const fail=error=>{appendRecord('GATE_CALL_THROW',{callId,gate:name,status:'FAIL',durationMs:Date.now()-started,expected:'function returns without throwing',actual:error?.message,error:serializeError(error)});throw error;};
  try{const result=Reflect.apply(implementation,undefined,args);return result&&typeof result.then==='function'?result.then(pass,fail):pass(result);}catch(error){return fail(error);}
 };
}
function createDiagnosticAssert(assertionLibrary, options = {}) {
  const equalityMethods = new Set(['equal', 'strictEqual', 'deepEqual', 'deepStrictEqual', 'partialDeepStrictEqual', 'match', 'doesNotMatch', 'notEqual', 'notStrictEqual', 'notDeepEqual', 'notDeepStrictEqual']);
  function recordGate(method, args, status, error) {
    appendRecord('GATE_RESULT', {
      gate: 'assertion:' + method,
      status,
      expected: error
        ? (error.expected !== undefined ? snapshot(error.expected) : equalityMethods.has(String(method)) ? snapshot(args[1]) : { assertion: method, outcome: 'failure' })
        : equalityMethods.has(String(method)) ? compactDiagnosticValue(args[1]) : { assertion: method, outcome: 'success' },
      actual: error
        ? (error.actual !== undefined ? snapshot(error.actual) : snapshot(args[0]))
        : compactDiagnosticValue(args[0]),
      error: error ? serializeError(error) : null
    }, options);
  }
  return new Proxy(assertionLibrary, {
    apply(target, thisArg, args) {
      const started = Date.now();
      appendRecord('ASSERTION_BEGIN', { method: 'assert', arguments:args.map(value=>compactDiagnosticValue(value)) }, options);
      try {
        const result = Reflect.apply(target, target, args);
        appendRecord('ASSERTION_PASS', { method: 'assert', durationMs: Date.now() - started }, options);
        recordGate('assert', args, 'PASS', null);
        return result;
      } catch (error) {
        appendRecord('ASSERTION_FAIL', {
          method: 'assert', durationMs: Date.now() - started,
          expected: error && error.expected, actual: error && error.actual,
          error: serializeError(error)
        }, options);
        recordGate('assert', args, 'FAIL', error);
        throw error;
      }
    },
    get(target, property) {
      const implementation = Reflect.get(target, property, target);
      if (typeof implementation !== 'function' || property === 'AssertionError') return implementation;
      return (...args) => {
        const started = Date.now();
        appendRecord('ASSERTION_BEGIN', {
          method: String(property),
          expected: equalityMethods.has(String(property)) ? compactDiagnosticValue(args[1]) : null,
          actual: compactDiagnosticValue(args[0]),
          arguments: args.map(value=>compactDiagnosticValue(value))
        }, options);
        const callArgs = withExpectedAssertionCallback(String(property), args);
        try {
          const result = Reflect.apply(implementation, target, callArgs);
          if (result && typeof result.then === 'function') {
            return result.then(value => {
              appendRecord('ASSERTION_PASS', { method: String(property), durationMs: Date.now() - started }, options);
              recordGate(String(property), args, 'PASS', null);
              return value;
            }, error => {
              if (expectedAssertionStorage.getStore()) {
                recordExpectedAssertionThrow(String(property), args, error, options, started);
                throw error;
              }
              appendRecord('ASSERTION_FAIL', {
                method: String(property), durationMs: Date.now() - started,
                expected: error && error.expected, actual: error && error.actual,
                error: serializeError(error)
              }, options);
              recordGate(String(property), args, 'FAIL', error);
              throw error;
            });
          }
          appendRecord('ASSERTION_PASS', { method: String(property), durationMs: Date.now() - started }, options);
          recordGate(String(property), args, 'PASS', null);
          return result;
        } catch (error) {
          if (expectedAssertionStorage.getStore()) {
            recordExpectedAssertionThrow(String(property), args, error, options, started);
            throw error;
          }
          appendRecord('ASSERTION_FAIL', {
            method: String(property), durationMs: Date.now() - started,
            expected: error && error.expected, actual: error && error.actual,
            error: serializeError(error)
          }, options);
          recordGate(String(property), args, 'FAIL', error);
          throw error;
        }
      };
    }
  });
}

function instrumentExpectTree(tree,context,actual,matcherPath=[],options={}){
 return new Proxy(tree,{
  get(target,property){
   const member=Reflect.get(target,property,target);
   if(['not','resolves','rejects','soft','poll'].includes(String(property)))return instrumentExpectTree(member,context,actual,[...matcherPath,String(property)],options);
   if(typeof member!=='function')return member;
   return(...args)=>withTestContext(context,()=>{
    const method=[...matcherPath,String(property)].join('.'),expected=args.length?args[0]:null,started=Date.now();
    appendRecord('ASSERTION_BEGIN',{runner:options.runner||context.runner,method,expected:compactDiagnosticValue(expected),actual:compactDiagnosticValue(actual)},options);
    const complete=value=>{
     appendRecord('ASSERTION_PASS',{runner:options.runner||context.runner,method,durationMs:Date.now()-started},options);
     appendRecord('GATE_RESULT',{runner:options.runner||context.runner,gate:'assertion:'+method,status:'PASS',expected:compactDiagnosticValue(expected),actual:compactDiagnosticValue(actual)},options);
     return value;
    };
    const fail=error=>{
     const serialized=serializeError(error),resolvedExpected=serialized.expected??expected,resolvedActual=serialized.actual??actual;
     appendRecord('ASSERTION_FAIL',{runner:options.runner||context.runner,method,durationMs:Date.now()-started,expected:resolvedExpected,actual:resolvedActual,error:serialized},options);
     appendRecord('GATE_RESULT',{runner:options.runner||context.runner,gate:'assertion:'+method,status:'FAIL',expected:resolvedExpected,actual:resolvedActual,error:serialized},options);
     throw error;
    };
    try{const result=Reflect.apply(member,target,args);return result&&typeof result.then==='function'?result.then(complete,fail):complete(result);}catch(error){return fail(error);}
   });
  }
 });
}
function createDiagnosticExpect(expectationFactory,options={}){
 if(typeof expectationFactory!=='function')throw new TypeError('A callable expect factory is required');
 return new Proxy(expectationFactory,{
  apply(target,thisArg,args){
   const inherited=storage.getStore(),resolved=typeof options.resolveContext==='function'?options.resolveContext():{};
   const name=resolved.testName||inherited?.name||process.env.DA_TEST_CASE_NAME||'unnamed test';
   const file=resolved.testFile||inherited?.file||process.env.DA_TEST_CASE_FILE||null;
   const testId=resolved.testId||inherited?.id||process.env.DA_TEST_CASE_ID||stableTestId(file,name,resolved.line??null);
   const useInherited=inherited&&(!resolved.testId||String(inherited.id||'')===String(resolved.testId));
   const sourceContext=resolved.sourceContext||inherited?.sourceContext||sourceScenarioContext(file,name,resolved.line??null);
   const seed=useInherited?inherited:{
    id:testId,name:redactString(name),file,line:resolved.line??null,sourceContext,
    runner:options.runner||'unknown',scenario:{name:redactString(name),source:'framework-test-name-and-source-index',file,line:resolved.line??null,sourceContext},
    gateResults:[],lastGateResult:null,reportedContext:false,
    automaticContext:{scenario:{name:redactString(name),source:'framework-test-name-and-source-index',file,line:resolved.line??null,sourceContext},initialState:{...runtimeSnapshot(),sourceContext},
     inputData:{scenarioName:redactString(name),testName:redactString(name),testFile:file,sourceContext,captureSource:'framework-test-state',declared:false},
     intermediateGateResults:[],expected:{status:'PASS',source:'test-completion-contract'},actual:{status:'RUNNING'}}
   };
   const context=getTestLedger(testId,seed);
   const expectation=Reflect.apply(target,thisArg,args);
   return instrumentExpectTree(expectation,context,args[0],[],options);
  },
  get(target,property){
   const value=Reflect.get(target,property,target);
   return typeof value==='function'?value.bind(target):value;
  }
 });
}

function createTestContext(fields = {}) {
 return {
  id: fields.id || crypto.randomUUID(),
  name: redactString(fields.name || 'anonymous test'),
  file: fields.file || null,
  runner: fields.runner || process.env.DA_TEST_RUNNER || 'unknown',
  startedAt: Date.now(),
  reportedContext: false
 };
}
function withTestContext(context, callback) {
 return storage.run(context, callback);
}
function currentTestContext() {
 const context = storage.getStore();
 return context ? snapshot(context) : null;
}

function installDiagnosticAssertions(assertionLibrary, options = {}) {
 if (!assertionLibrary || (typeof assertionLibrary !== 'object' && typeof assertionLibrary !== 'function')) {
  throw new TypeError('An assertion library object is required.');
 }
 if (instrumentedAssertionLibraries.has(assertionLibrary)) return assertionLibrary;
 instrumentedAssertionLibraries.add(assertionLibrary);
 const methods = Object.getOwnPropertyNames(assertionLibrary).filter(key =>
  key.startsWith('assert') || ['fail','ok','equal','notEqual','strictEqual','notStrictEqual','deepEqual','notDeepEqual','deepStrictEqual','notDeepStrictEqual','partialDeepStrictEqual','match','doesNotMatch','throws','rejects','doesNotThrow','doesNotReject','ifError'].includes(key)
 );
 for (const method of methods) {
  const original = assertionLibrary[method];
  if (typeof original !== 'function' || method === 'AssertionError') continue;
  const wrapped = function (...args) {
   const started = Date.now();
   const equality = /^(?:equal|strictEqual|deepEqual|deepStrictEqual|match|doesNotMatch|notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual)$/.test(method);
   const expected = equality ? args[1] : null;
   const actual = args[0];
   appendRecord('ASSERTION_BEGIN',{method,expected:compactDiagnosticValue(expected),actual:compactDiagnosticValue(actual),arguments:args.map(value=>compactDiagnosticValue(value))},options);
   const pass = value => {
    appendRecord('ASSERTION_PASS',{method,durationMs:Date.now()-started},options);
    appendRecord('GATE_RESULT',{gate:'assertion:'+method,status:'PASS',expected:compactDiagnosticValue(expected??{assertion:method,outcome:'success'}),actual:compactDiagnosticValue(actual)},options);
    return value;
   };
   const fail = error => {
    appendRecord('ASSERTION_FAIL',{method,durationMs:Date.now()-started,expected:error?.expected??expected,actual:error?.actual??actual,error:serializeError(error)},options);
    appendRecord('GATE_RESULT',{gate:'assertion:'+method,status:'FAIL',expected:error?.expected??expected,actual:error?.actual??actual,error:serializeError(error)},options);
    throw error;
   };
   const callArgs=withExpectedAssertionCallback(method,args);
   try {
    const result = Reflect.apply(original, assertionLibrary, callArgs);
    return result && typeof result.then === 'function' ? result.then(pass,error=>{
      if(expectedAssertionStorage.getStore()){
       recordExpectedAssertionThrow(method,args,error,options,started);
       throw error;
      }
      return fail(error);
    }) : pass(result);
   } catch (error) {
    if(expectedAssertionStorage.getStore()){
     recordExpectedAssertionThrow(method,args,error,options,started);
     throw error;
    }
    return fail(error);
   }
  };
  try { Object.defineProperty(assertionLibrary,method,{...Object.getOwnPropertyDescriptor(assertionLibrary,method),value:wrapped}); }
  catch { try { assertionLibrary[method] = wrapped; } catch { /* frozen assertion library: reporter still records failures */ } }
 }
 return assertionLibrary;
}

module.exports={reportAutomaticTestContext,appendRecord,snapshot,compactDiagnosticValue,serializeError,runtimeSnapshot,sourceScenarioContext,sourceFileScenarioContext,stableTestId,createDiagnosticTest,setTestContextResolver,reportTestContext,reportGateResult,traceDiagnosticCall,createDiagnosticAssert,createDiagnosticExpect,redactString,createTestContext,withTestContext,currentTestContext,installDiagnosticAssertions,captureScenarioBindings};
