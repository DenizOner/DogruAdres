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
  ledger={...seed,id:key,gateResults:Array.isArray(seed.gateResults)?seed.gateResults:[],lastGateResult:seed.lastGateResult||null};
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
const expectedAssertionStorage=new AsyncLocalStorage();
const SECRET_KEY=/(password|passwd|secret|token|authorization|cookie|credential|private.?key|api.?key|database.?url|connection.?string|dsn)/i;
const SECRET_VALUE=[
 /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
 /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
 /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
 /(?:(?:https?|postgres(?:ql)?|mysql|redis|mongodb):\/\/)[^/@\s:]+:[^/@\s]+@/gi,
 /((?:password|passwd|secret|token|api[_-]?key|authorization|database[_-]?url|dsn|connection[_-]?string)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi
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
 if(Buffer.isBuffer(value))return{type:'Buffer',length:value.length,preview:value.subarray(0,32).toString('hex')};
 if(value instanceof Error)return serializeError(value,depth+1,seen);
 if(depth>=5)return'[Max diagnostic depth]';if(seen.has(value))return'[Circular]';seen.add(value);
 if(Array.isArray(value)){const values=value.slice(0,20).map(x=>snapshot(x,depth+1,seen));seen.delete(value);return{type:'Array',length:value.length,values,...(value.length>values.length?{omitted:value.length-values.length}:{})};}
 const out={},keys=Object.keys(value);
 for(const name of keys.slice(0,40)){if(SECRET_KEY.test(name)){out[name]='[REDACTED]';continue;}try{const d=Object.getOwnPropertyDescriptor(value,name);if(d)out[name]='value'in d?snapshot(d.value,depth+1,seen,name):'[Getter omitted]';}catch(e){out[name]='[Snapshot error: '+redactString(e.message||e)+']';}}
 if(keys.length>40)out.__omittedPropertyCount=keys.length-40;seen.delete(value);return out;
}
function runtimeSnapshot(){
 const environment={};for(const key of ['CI','GITHUB_ACTIONS','GITHUB_JOB','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','GITHUB_SHA','GITHUB_REF','NODE_ENV','TEST_TYPE','RUNNER_OS'])if(process.env[key]!==undefined)environment[key]=redactString(process.env[key]);
 return{runtime:process.version,versions:{node:process.versions?.node,bun:process.versions?.bun||null},platform:process.platform,arch:process.arch,os:os.release(),cwd:process.cwd(),pid:process.pid,environment};
}
const sourceContextCache=new Map();
function contextMaskSource(source){
 const chars=String(source).split('');let state='code',quote='';
 for(let i=0;i<chars.length;i++){
  const c=chars[i],next=chars[i+1];
  if(state==='code'){
   if(c==='/'&&next==='/'){chars[i]=chars[i+1]=' ';i++;state='line';}
   else if(c==='/'&&next==='*'){chars[i]=chars[i+1]=' ';i++;state='block';}
   else if(c==='"'||c==="'"||c.charCodeAt(0)===96){quote=c;chars[i]=' ';state='string';}
  }else if(state==='line'){if(c==='\n')state='code';else chars[i]=' ';}
  else if(state==='block'){
   if(c==='*'&&next==='/'){chars[i]=chars[i+1]=' ';i++;state='code';}
   else if(c!=='\n')chars[i]=' ';
  }else if(state==='string'){
   if(c==='\\'){chars[i]=' ';if(next!==undefined&&next!=='\n')chars[++i]=' ';}
   else if(c===quote){chars[i]=' ';state='code';}
   else if(c!=='\n')chars[i]=' ';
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
function contextCallBlocks(source,masked,names){
 const escaped=names.join('|');
 const pattern=new RegExp('(?<![A-Za-z0-9_$.])(?:'+escaped+')\\s*(?:\\.[A-Za-z_$][\\w$]*)*\\s*\\(','g');
 const blocks=[];
 for(const match of masked.matchAll(pattern)){
  const open=masked.indexOf('(',match.index);
  let close=contextMatchingDelimiter(masked,open,'(',')');
  if(close<0)continue;
  const line=source.slice(0,match.index).split(/\r?\n/).length;
  const callName=match[0].slice(0,match[0].lastIndexOf('(')).trim();
  let callOpen=open,callClose=close;
  let args=contextTopLevelSegments(masked,open+1,close);
  let titleArg=args[0]||null;
  let titleRaw=titleArg?source.slice(titleArg.start,titleArg.end).trim():'';
  let titleMatch=titleRaw.match(/^(['"])([\s\S]*?)\1$/);
  // test.each(table)('name %s', callback) and test.for(table)(...).
  // The actual test registration is the chained call after the table factory.
  const isTableFactory=/^(?:test|it)\.(?:each|for)$/.test(callName);
  if(isTableFactory){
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
  const callbackArgIndex=/^(?:beforeEach|beforeAll|afterEach|afterAll)(?:\.|$)/.test(callName)?0:1;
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
   name:callName,line,title:titleMatch?redactString(titleMatch[2]):null,
   open:callOpen,close:callClose,bodyStart,bodyEnd,callbackArgIndex,
   parameterized:isTableFactory
  });
 }
 return blocks;
}
function contextDescribeLiteral(raw,key){
 const value=String(raw||'').trim();
 if(SECRET_KEY.test(String(key||'')))return'[REDACTED]';
 if(/^(['"])[\s\S]*\1$/.test(value))return redactString(value.slice(1,-1)).slice(0,120);
 if(/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value))return Number(value);
 if(value==='true')return true;if(value==='false')return false;if(value==='null')return null;
 return undefined;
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
 const identifier=code.match(/^([A-Za-z_$][\w$]*)$/);
 if(identifier)return{kind:'identifier-reference',identifier:identifier[1]};
 return{kind:'expression'};
}
function contextReadInitializer(source,masked,start,end){
 let cursor=start;while(cursor<end&&/\s/.test(masked[cursor]))cursor++;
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
 const raw=source.slice(cursor,Math.max(cursor,finish+1)).trim();
 return contextDescribeExpression(raw,masked.slice(cursor,Math.max(cursor,finish+1)));
}
function contextBindingEvidence(source,masked,start,end,scope){
 if(start<0||end<0||end<=start)return[];
 const region=masked.slice(start,end),pattern=/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g,bindings=[];
 for(const match of region.matchAll(pattern)){
  const name=match[1],initializerStart=start+match.index+match[0].length;
  const expression=contextReadInitializer(source,masked,initializerStart,end);
  bindings.push({name,line:source.slice(0,start+match.index).split(/\r?\n/).length,scope,...expression});
  if(bindings.length>=40)break;
 }
 return bindings;
}
function contextCallbackParameters(masked,block){
 if(!block||block.bodyStart<0)return[];
 const args=contextTopLevelSegments(masked,block.open+1,block.close);
 const callbackArg=args[block.callbackArgIndex??1];
 if(!callbackArg)return[];
 const signature=masked.slice(callbackArg.start,block.bodyStart),parens=signature.lastIndexOf(')');
 if(parens>=0){
  const open=signature.lastIndexOf('(',parens);
  if(open>=0)return signature.slice(open+1,parens).split(',').map(x=>x.trim().replace(/^\.\.\./,'')).filter(x=>/^[A-Za-z_$][\w$]*$/.test(x));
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
 let cached=sourceContextCache.get(absolute);
 if(!cached||cached.mtimeMs!==stat.mtimeMs||cached.size!==stat.size){
  try{const content=fs.readFileSync(absolute,'utf8');cached={mtimeMs:stat.mtimeMs,size:stat.size,content,lines:content.split(/\r?\n/)};sourceContextCache.set(absolute,cached);if(sourceContextCache.size>500)sourceContextCache.delete(sourceContextCache.keys().next().value);}
  catch(error){return{...fallback,reason:redactString(error.message)};}
 }
 const original=cached.content,lines=cached.lines;
 if(!cached.masked)cached.masked=contextMaskSource(original);
 if(!cached.callBlocks)cached.callBlocks=contextCallBlocks(original,cached.masked,['describe','suite','test','it','beforeEach','beforeAll','afterEach','afterAll']);
 const masked=cached.masked,allBlocks=cached.callBlocks;
 const testBlocks=allBlocks.filter(block=>/^(?:test|it)(?:\.|$)/.test(block.name));
 const requestedName=String(testName||'').split(/\s+›\s+/).pop().replace(/\s+\[case\s+\d+\]$/i,'').trim();
 const normalizeTitle=value=>String(value||'').replace(/%[sdifjoOc]/g,'.*').replace(/\$[A-Za-z_$][\w$]*/g,'.*').replace(/[.*+?^{}|[\]\\]/g,'\\ const requestedName=String(testName||'').split(/\s+›\s+/).pop().trim();
 let testBlock=testBlocks.find(block=>block.line===sourceLine);
 if(!testBlock&&requestedName)testBlock=testBlocks.find(block=>block.title===requestedName||block.title?.includes(requestedName));');
 const titleMatches=(title,name)=>{
  if(!title||!name)return false;
  if(title===name||title.includes(name)||name.includes(title))return true;
  const template=title.replace(/%[sdifjoOc]/g,'__DA_PARAM__').replace(/\$[A-Za-z_$][\w$]*/g,'__DA_PARAM__');
  const escaped=template.split('__DA_PARAM__').map(part=>part.replace(/[.*+?^{}|[\]\\]/g,'\\ const requestedName=String(testName||'').split(/\s+›\s+/).pop().trim();
 let testBlock=testBlocks.find(block=>block.line===sourceLine);
 if(!testBlock&&requestedName)testBlock=testBlocks.find(block=>block.title===requestedName||block.title?.includes(requestedName));')).join('.*');
  try{return new RegExp('^'+escaped+'(?:\\s+\\[case\\s+\\d+\\])?
 let registrationLine=Number.isInteger(sourceLine)&&sourceLine>0&&sourceLine<=lines.length?sourceLine:null;
 let registrationLineSource=registrationLine?'framework-registration-location':'test-title-search';
 if(!testBlock&&requestedName){testBlock=testBlocks.find(block=>titleMatches(block.title,requestedName));if(testBlock){registrationLine=testBlock.line;registrationLineSource='test-title-search';}}
 if(testBlock){registrationLine=testBlock.line;registrationLineSource=sourceLine===testBlock.line?'framework-registration-location':'test-title-search';}
 const lineIndex=registrationLine?registrationLine-1:lines.length-1,registrationOffset=testBlock?.open??(registrationLine?original.split(/\r?\n/).slice(0,lineIndex).join('\n').length:-1);
 const suiteBlocks=allBlocks.filter(block=>/^(?:describe|suite)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&block.bodyEnd>registrationOffset&&block.bodyStart<registrationOffset).sort((a,b)=>a.bodyStart-b.bodyStart);
 const suitePath=suiteBlocks.map(block=>({name:block.title||'unnamed suite',line:block.line}));
 const setupBlocks=allBlocks.filter(block=>
  /^(?:beforeEach|beforeAll|afterEach|afterAll)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&block.line<=(registrationLine||lines.length)&&block.close<registrationOffset&&
  (suiteBlocks.length===0||suiteBlocks.some(suite=>block.open>suite.bodyStart&&block.close<suite.bodyEnd))
 ).slice(-20);
 const setupHookDeclarations=setupBlocks.map(block=>({hook:block.name,line:block.line}));
 const setupHookFixtureDeclarations=setupBlocks.flatMap(block=>contextBindingEvidence(original,masked,block.bodyStart,block.bodyEnd,block.name));
 const suiteFixtureDeclarations=suiteBlocks.flatMap(suite=>{
  const children=allBlocks.filter(block=>
   block!==suite&&block.open>suite.bodyStart&&block.close<suite.bodyEnd&&
   /^(?:describe|suite|test|it)(?:\.|$)/.test(block.name)
  );
  const firstChild=children.reduce((lowest,block)=>Math.min(lowest,block.open),suite.bodyEnd);
  return contextBindingEvidence(original,masked,suite.bodyStart,firstChild,'suite:'+String(suite.title||'unnamed suite'));
 });
 const firstRootSuite=allBlocks.filter(block=>/^(?:describe|suite)(?:\.|$)/.test(block.name)&&block.bodyStart>=0).reduce((lowest,block)=>Math.min(lowest,block.open),testBlock?.open??original.length);
 const moduleFixtureDeclarations=contextBindingEvidence(original,masked,0,firstRootSuite,'module-scope');
 const testBodyBindings=testBlock?contextBindingEvidence(original,masked,testBlock.bodyStart,testBlock.bodyEnd,'test-body'):[];
 const testBodyEvidence=testBlock?{
  title:testBlock.title,line:testBlock.line,callbackParameters:contextCallbackParameters(masked,testBlock),
  sourceRange:{startLine:original.slice(0,testBlock.bodyStart).split(/\r?\n/).length,endLine:original.slice(0,testBlock.bodyEnd).split(/\r?\n/).length},
  localBindings:testBodyBindings,actionCalls:contextCallNames(masked,testBlock.bodyStart,testBlock.bodyEnd),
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
 const fixtureDeclarations=[...moduleFixtureDeclarations,...suiteFixtureDeclarations,...setupHookFixtureDeclarations,...testBodyBindings].slice(0,120);
 const literalFixtureValueCount=fixtureDeclarations.reduce((sum,item)=>sum+(item.literalProperties?.length||('value'in item?1:0)),0);
 const workspace=roots.find(root=>absolute===root||absolute.startsWith(root+path.sep))||process.cwd(),sourceFile=path.relative(workspace,absolute).split(path.sep).join('/');
 const fingerprintStart=Math.max(0,lineIndex-100),fingerprintEnd=Math.min(lines.length,lineIndex+140);
 const sourceFingerprint=crypto.createHash('sha256').update(lines.slice(fingerprintStart,fingerprintEnd).join('\n')).digest('hex').slice(0,16);
 return{
  status:registrationLine&&testBlock?'available':registrationLine?'partial':'unavailable',sourceFile,
  testName:redactString(testName||''),registrationLine,registrationLineSource,suitePath,
  setupHookDeclarations,moduleFixtureDeclarations,suiteFixtureDeclarations,
  setupHookFixtureDeclarations,testBodyEvidence,fixtureDeclarations,
  nearbyFixtureBindingNames:fixtureNames,sourceFingerprint,
  fixtureStateCapture:{
   status:literalFixtureValueCount?'SOURCE_LITERAL_DECLARATIONS_AVAILABLE':fixtureDeclarations.length?'SOURCE_DECLARATIONS_AVAILABLE':'SOURCE_IDENTIFIERS_ONLY',
   runtimeValuesCaptured:false,fixtureDeclarationCount:fixtureDeclarations.length,literalFixtureValueCount,
   reason:'These are static source declarations only. Runtime lexical values remain unavailable unless the test explicitly reports its initialState.'
  },
  contextLimitations:'Static source declarations describe fixture construction and scenario operations, not their runtime values. Callback arguments, assertion operands and actual runtime fixtures are recorded separately when available.'
 };
}
function stableTestId(testFile,testName,sourceLine=null){
 return crypto.createHash('sha256').update([
  process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||'local',
  String(testFile||'unknown-test-file'),String(testName||'unnamed test'),String(sourceLine??'')
 ].join('\\0')).digest('hex').slice(0,32);
}
function appendRecord(event,fields={},options={}){
 let context=options.isolateTestContext ? null : storage.getStore();
 if(!options.isolateTestContext){
  const explicitTestId=fields?.testId==null?null:String(fields.testId);
  if(explicitTestId&&String(context?.id||'')!==explicitTestId){
   const reporterTestName=fields.testName||'unnamed test';
   const reporterTestFile=fields.testFile||null;
   const reporterTestLine=fields.testLine??fields.line??null;
   const reporterSourceContext=sourceScenarioContext(reporterTestFile,reporterTestName,reporterTestLine);
   const reporterScenario=fields.scenario||{
    name:reporterTestName,source:'framework-test-reporter-and-source-index',
    file:reporterTestFile,sourceContext:reporterSourceContext
   };
   const reporterInputData={
    ...(fields.inputData||{testName:reporterTestName,testFile:reporterTestFile,captureSource:'framework-test-reporter'}),
    sourceContext:reporterSourceContext,
    suitePath:reporterSourceContext.suitePath||[],
    setupHookFixtureDeclarations:reporterSourceContext.setupHookFixtureDeclarations||[],
    testBodyEvidence:reporterSourceContext.testBodyEvidence||null,
    fixtureDeclarations:reporterSourceContext.fixtureDeclarations||[]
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
      fixtureStateCapture:reporterSourceContext.fixtureStateCapture
     },
     inputData:reporterInputData,
     intermediateGateResults:[],
     expected:{status:'PASS'},
     actual:{status:'RUNNING'}
    }
   });
  }
  }else if(context?.id){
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
 if(context&&/^TEST_CASE_(?:PASS|FAIL|SKIP|TODO|ERROR)$/.test(event)){
  const declared=context.declaredContext||{};
  const terminalStatus=fields.status||event.slice('TEST_CASE_'.length);
  const terminalGates=[
   ...(declared.intermediateGateResults||[]),
   ...(fields.intermediateGateResults||[]),
   ...(context.gateResults||[])
  ];
  const gateSummary=summarizeGateResults(terminalGates,context.gateResultsOmitted||0);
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
    inputData:context.inputDataDeclared?'EXPLICIT_INPUTS_PLUS_OBSERVED_GATES':'CALLBACK_ARGUMENTS_PLUS_OBSERVED_GATES',
    intermediateGateResults:gateSummary.omitted?'BOUNDED_WITH_OMISSIONS':(gateSummary.total?'CAPTURED':'NO_ASSERTION_GATES_OBSERVED'),
    expectedActual:(context.expectedDeclared&&context.actualDeclared)?'EXPLICIT':'AGGREGATED_TEST_RESULT_AND_GATE_SUMMARY',
    domainFixtureValues:context.fixtureStateDeclared?'DECLARED':'NOT_CAPTURED_BY_JAVASCRIPT_RUNNER'
   },
   diagnosticSummary:{
    assertionCount:gateSummary.total,
    recordedAssertionCount:gateSummary.recorded,
    omittedGateResults:gateSummary.omitted,
    passedAssertions:gateSummary.passed,
    failedAssertions:gateSummary.failed,
    skippedAssertions:gateSummary.skipped,
    unclassifiedAssertions:gateSummary.unclassified,
    gateOutcome:gateSummary.outcome
   }
  };
 }
 const safeFields=snapshot(fields);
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
 ...(context?{testId:context.id,testName:context.name,testFile:context.file||null,testLine:context.line??null,scenario:context.scenario||{name:context.name,source:'test-registration-title'}}:{}),...safeFields};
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
      fixtureStateCapture:{
       status:sourceContext?.fixtureStateCapture?.status||'SOURCE_IDENTIFIERS_ONLY',
       runtimeValuesCaptured:false,
       fixtureDeclarationCount:sourceContext?.fixtureStateCapture?.fixtureDeclarationCount||0,
       literalFixtureValueCount:sourceContext?.fixtureStateCapture?.literalFixtureValueCount||0,
       setupHookDeclarations:snapshot(sourceContext?.setupHookDeclarations||[]),
       setupHookFixtureDeclarations:snapshot(sourceContext?.setupHookFixtureDeclarations||[]),
       testBodyLocalBindings:snapshot(sourceContext?.testBodyEvidence?.localBindings||[]),
       reason:sourceContext?.fixtureStateCapture?.reason||'JavaScript runner adapters cannot inspect runtime lexical fixture values; reportTestContext(initialState) remains the live-value path.'
      }
     },
     inputData:{
      scenarioName:context.name,testName:context.name,testFile:context.file,sourceLine:context.line,
      sourceContext,
      suitePath:snapshot(sourceContext?.suitePath||[]),
      setupHookDeclarations:snapshot(sourceContext?.setupHookDeclarations||[]),
      setupHookFixtureDeclarations:snapshot(sourceContext?.setupHookFixtureDeclarations||[]),
      testBodyEvidence:snapshot(sourceContext?.testBodyEvidence||null),
      fixtureDeclarations:snapshot(sourceContext?.fixtureDeclarations||[]),
      nearbyFixtureBindingNames:snapshot(sourceContext?.nearbyFixtureBindingNames||[]),
      callbackArguments:snapshot(callbackArgs),captureSource:'diagnostic-test-adapter',declared:false,
      ...(parameterizedCaseIndex===null?{}:{parameterization:{method:registrationOptions.method||'unknown',caseIndex:parameterizedCaseIndex}})
     },
     intermediateGateResults:[],
     expected:{status:'PASS',allRecordedGates:'PASS',source:'test-completion-contract'},
     actual:{status:'RUNNING'}
    };
    context.automaticContext=automaticContext;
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
 const payload={scenario:details.scenario??null,initialState:details.initialState??runtimeSnapshot(),inputData:details.inputData??null,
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
function reportGateResult(gate,expected,actual,details={}){
 const status=details.status?String(details.status).toUpperCase():(Object.is(expected,actual)?'PASS':'FAIL');
 return appendRecord('GATE_RESULT',{gate,status,expected,actual,reason:details.reason||null,evidence:details.evidence||null,durationMs:details.durationMs??null,error:details.error?serializeError(details.error):null});
}
function traceDiagnosticCall(name,implementation){
 return(...args)=>{const started=Date.now(),callId=crypto.randomUUID();appendRecord('GATE_CALL_BEGIN',{callId,gate:name,inputData:args,initialState:runtimeSnapshot()});
  const pass=value=>{appendRecord('GATE_CALL_RESULT',{callId,gate:name,status:'PASS',durationMs:Date.now()-started,expected:'function returns without throwing',actual:value});return value;};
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
      expected: error && error.expected !== undefined
        ? error.expected
        : equalityMethods.has(String(method)) ? args[1] : { assertion: method, outcome: 'success' },
      actual: error && error.actual !== undefined ? error.actual : args[0],
      error: error ? serializeError(error) : null
    }, options);
  }
  return new Proxy(assertionLibrary, {
    apply(target, thisArg, args) {
      const started = Date.now();
      appendRecord('ASSERTION_BEGIN', { method: 'assert', arguments: args }, options);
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
          expected: equalityMethods.has(String(property)) ? args[1] : null,
          actual: args[0],
          arguments: args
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
    appendRecord('ASSERTION_BEGIN',{runner:options.runner||context.runner,method,expected,actual},options);
    const complete=value=>{
     appendRecord('ASSERTION_PASS',{runner:options.runner||context.runner,method,durationMs:Date.now()-started},options);
     appendRecord('GATE_RESULT',{runner:options.runner||context.runner,gate:'assertion:'+method,status:'PASS',expected,actual},options);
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
   const sourceContext=sourceScenarioContext(file,name,resolved.line??null);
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
const instrumentedAssertionLibraries = new WeakSet();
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
   appendRecord('ASSERTION_BEGIN',{method,expected,actual,arguments:args},options);
   const pass = value => {
    appendRecord('ASSERTION_PASS',{method,durationMs:Date.now()-started},options);
    appendRecord('GATE_RESULT',{gate:'assertion:'+method,status:'PASS',expected:expected??{assertion:method,outcome:'success'},actual},options);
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

module.exports={appendRecord,snapshot,serializeError,runtimeSnapshot,sourceScenarioContext,stableTestId,createDiagnosticTest,setTestContextResolver,reportTestContext,reportGateResult,traceDiagnosticCall,createDiagnosticAssert,createDiagnosticExpect,redactString,createTestContext,withTestContext,currentTestContext,installDiagnosticAssertions};
).test(name);}catch{return false;}
 };
 let testBlock=testBlocks.find(block=>block.line===sourceLine);
 if(!testBlock&&requestedName)testBlock=testBlocks.find(block=>titleMatches(block.title,requestedName));
 let registrationLine=Number.isInteger(sourceLine)&&sourceLine>0&&sourceLine<=lines.length?sourceLine:null;
 let registrationLineSource=registrationLine?'framework-registration-location':'test-title-search';
 if(!testBlock&&requestedName){testBlock=testBlocks.find(block=>block.title===requestedName);if(testBlock){registrationLine=testBlock.line;registrationLineSource='test-title-search';}}
 if(testBlock){registrationLine=testBlock.line;registrationLineSource=sourceLine===testBlock.line?'framework-registration-location':'test-title-search';}
 const lineIndex=registrationLine?registrationLine-1:lines.length-1,registrationOffset=testBlock?.open??(registrationLine?original.split(/\r?\n/).slice(0,lineIndex).join('\n').length:-1);
 const suiteBlocks=allBlocks.filter(block=>/^(?:describe|suite)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&block.bodyEnd>registrationOffset&&block.bodyStart<registrationOffset).sort((a,b)=>a.bodyStart-b.bodyStart);
 const suitePath=suiteBlocks.map(block=>({name:block.title||'unnamed suite',line:block.line}));
 const setupBlocks=allBlocks.filter(block=>
  /^(?:beforeEach|beforeAll|afterEach|afterAll)(?:\.|$)/.test(block.name)&&block.bodyStart>=0&&block.line<=(registrationLine||lines.length)&&block.close<registrationOffset&&
  (suiteBlocks.length===0||suiteBlocks.some(suite=>block.open>suite.bodyStart&&block.close<suite.bodyEnd))
 ).slice(-20);
 const setupHookDeclarations=setupBlocks.map(block=>({hook:block.name,line:block.line}));
 const setupHookFixtureDeclarations=setupBlocks.flatMap(block=>contextBindingEvidence(original,masked,block.bodyStart,block.bodyEnd,block.name));
 const testBodyBindings=testBlock?contextBindingEvidence(original,masked,testBlock.bodyStart,testBlock.bodyEnd,'test-body'):[];
 const testBodyEvidence=testBlock?{
  title:testBlock.title,line:testBlock.line,callbackParameters:contextCallbackParameters(masked,testBlock),
  sourceRange:{startLine:original.slice(0,testBlock.bodyStart).split(/\r?\n/).length,endLine:original.slice(0,testBlock.bodyEnd).split(/\r?\n/).length},
  localBindings:testBodyBindings,actionCalls:contextCallNames(masked,testBlock.bodyStart,testBlock.bodyEnd),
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
 const fixtureDeclarations=[...setupHookFixtureDeclarations,...testBodyBindings].slice(0,80);
 const literalFixtureValueCount=fixtureDeclarations.reduce((sum,item)=>sum+(item.literalProperties?.length||('value'in item?1:0)),0);
 const workspace=roots.find(root=>absolute===root||absolute.startsWith(root+path.sep))||process.cwd(),sourceFile=path.relative(workspace,absolute).split(path.sep).join('/');
 const fingerprintStart=Math.max(0,lineIndex-100),fingerprintEnd=Math.min(lines.length,lineIndex+140);
 const sourceFingerprint=crypto.createHash('sha256').update(lines.slice(fingerprintStart,fingerprintEnd).join('\n')).digest('hex').slice(0,16);
 return{
  status:registrationLine&&testBlock?'available':registrationLine?'partial':'unavailable',sourceFile,
  testName:redactString(testName||''),registrationLine,registrationLineSource,suitePath,
  setupHookDeclarations,setupHookFixtureDeclarations,testBodyEvidence,fixtureDeclarations,
  nearbyFixtureBindingNames:fixtureNames,sourceFingerprint,
  fixtureStateCapture:{
   status:literalFixtureValueCount?'SOURCE_LITERAL_DECLARATIONS_AVAILABLE':fixtureDeclarations.length?'SOURCE_DECLARATIONS_AVAILABLE':'SOURCE_IDENTIFIERS_ONLY',
   runtimeValuesCaptured:false,fixtureDeclarationCount:fixtureDeclarations.length,literalFixtureValueCount,
   reason:'These are static source declarations only. Runtime lexical values remain unavailable unless the test explicitly reports its initialState.'
  },
  contextLimitations:'Static source declarations describe fixture construction and scenario operations, not their runtime values. Callback arguments, assertion operands and actual runtime fixtures are recorded separately when available.'
 };
}
function stableTestId(testFile,testName,sourceLine=null){
 return crypto.createHash('sha256').update([
  process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||'local',
  String(testFile||'unknown-test-file'),String(testName||'unnamed test'),String(sourceLine??'')
 ].join('\\0')).digest('hex').slice(0,32);
}
function appendRecord(event,fields={},options={}){
 let context=options.isolateTestContext ? null : storage.getStore();
 if(!options.isolateTestContext){
  const explicitTestId=fields?.testId==null?null:String(fields.testId);
  if(explicitTestId&&String(context?.id||'')!==explicitTestId){
   const reporterTestName=fields.testName||'unnamed test';
   const reporterTestFile=fields.testFile||null;
   const reporterTestLine=fields.testLine??fields.line??null;
   const reporterSourceContext=sourceScenarioContext(reporterTestFile,reporterTestName,reporterTestLine);
   const reporterScenario=fields.scenario||{
    name:reporterTestName,source:'framework-test-reporter-and-source-index',
    file:reporterTestFile,sourceContext:reporterSourceContext
   };
   const reporterInputData={
    ...(fields.inputData||{testName:reporterTestName,testFile:reporterTestFile,captureSource:'framework-test-reporter'}),
    sourceContext:reporterSourceContext,
    suitePath:reporterSourceContext.suitePath||[],
    setupHookFixtureDeclarations:reporterSourceContext.setupHookFixtureDeclarations||[],
    testBodyEvidence:reporterSourceContext.testBodyEvidence||null,
    fixtureDeclarations:reporterSourceContext.fixtureDeclarations||[]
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
      fixtureStateCapture:reporterSourceContext.fixtureStateCapture
     },
     inputData:reporterInputData,
     intermediateGateResults:[],
     expected:{status:'PASS'},
     actual:{status:'RUNNING'}
    }
   });
  }
  }else if(context?.id){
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
 if(context&&/^TEST_CASE_(?:PASS|FAIL|SKIP|TODO|ERROR)$/.test(event)){
  const declared=context.declaredContext||{};
  const terminalStatus=fields.status||event.slice('TEST_CASE_'.length);
  const terminalGates=[
   ...(declared.intermediateGateResults||[]),
   ...(fields.intermediateGateResults||[]),
   ...(context.gateResults||[])
  ];
  const gateSummary=summarizeGateResults(terminalGates,context.gateResultsOmitted||0);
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
    inputData:context.inputDataDeclared?'EXPLICIT_INPUTS_PLUS_OBSERVED_GATES':'CALLBACK_ARGUMENTS_PLUS_OBSERVED_GATES',
    intermediateGateResults:gateSummary.omitted?'BOUNDED_WITH_OMISSIONS':(gateSummary.total?'CAPTURED':'NO_ASSERTION_GATES_OBSERVED'),
    expectedActual:(context.expectedDeclared&&context.actualDeclared)?'EXPLICIT':'AGGREGATED_TEST_RESULT_AND_GATE_SUMMARY',
    domainFixtureValues:context.fixtureStateDeclared?'DECLARED':'NOT_CAPTURED_BY_JAVASCRIPT_RUNNER'
   },
   diagnosticSummary:{
    assertionCount:gateSummary.total,
    recordedAssertionCount:gateSummary.recorded,
    omittedGateResults:gateSummary.omitted,
    passedAssertions:gateSummary.passed,
    failedAssertions:gateSummary.failed,
    skippedAssertions:gateSummary.skipped,
    unclassifiedAssertions:gateSummary.unclassified,
    gateOutcome:gateSummary.outcome
   }
  };
 }
 const safeFields=snapshot(fields);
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
 ...(context?{testId:context.id,testName:context.name,testFile:context.file||null,testLine:context.line??null,scenario:context.scenario||{name:context.name,source:'test-registration-title'}}:{}),...safeFields};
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
      fixtureStateCapture:{
       status:sourceContext?.fixtureStateCapture?.status||'SOURCE_IDENTIFIERS_ONLY',
       runtimeValuesCaptured:false,
       fixtureDeclarationCount:sourceContext?.fixtureStateCapture?.fixtureDeclarationCount||0,
       literalFixtureValueCount:sourceContext?.fixtureStateCapture?.literalFixtureValueCount||0,
       setupHookDeclarations:snapshot(sourceContext?.setupHookDeclarations||[]),
       setupHookFixtureDeclarations:snapshot(sourceContext?.setupHookFixtureDeclarations||[]),
       testBodyLocalBindings:snapshot(sourceContext?.testBodyEvidence?.localBindings||[]),
       reason:sourceContext?.fixtureStateCapture?.reason||'JavaScript runner adapters cannot inspect runtime lexical fixture values; reportTestContext(initialState) remains the live-value path.'
      }
     },
     inputData:{
      scenarioName:context.name,testName:context.name,testFile:context.file,sourceLine:context.line,
      sourceContext,
      suitePath:snapshot(sourceContext?.suitePath||[]),
      setupHookDeclarations:snapshot(sourceContext?.setupHookDeclarations||[]),
      setupHookFixtureDeclarations:snapshot(sourceContext?.setupHookFixtureDeclarations||[]),
      testBodyEvidence:snapshot(sourceContext?.testBodyEvidence||null),
      fixtureDeclarations:snapshot(sourceContext?.fixtureDeclarations||[]),
      nearbyFixtureBindingNames:snapshot(sourceContext?.nearbyFixtureBindingNames||[]),
      callbackArguments:snapshot(callbackArgs),captureSource:'diagnostic-test-adapter',declared:false,
      ...(parameterizedCaseIndex===null?{}:{parameterization:{method:registrationOptions.method||'unknown',caseIndex:parameterizedCaseIndex}})
     },
     intermediateGateResults:[],
     expected:{status:'PASS',allRecordedGates:'PASS',source:'test-completion-contract'},
     actual:{status:'RUNNING'}
    };
    context.automaticContext=automaticContext;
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
 const payload={scenario:details.scenario??null,initialState:details.initialState??runtimeSnapshot(),inputData:details.inputData??null,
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
function reportGateResult(gate,expected,actual,details={}){
 const status=details.status?String(details.status).toUpperCase():(Object.is(expected,actual)?'PASS':'FAIL');
 return appendRecord('GATE_RESULT',{gate,status,expected,actual,reason:details.reason||null,evidence:details.evidence||null,durationMs:details.durationMs??null,error:details.error?serializeError(details.error):null});
}
function traceDiagnosticCall(name,implementation){
 return(...args)=>{const started=Date.now(),callId=crypto.randomUUID();appendRecord('GATE_CALL_BEGIN',{callId,gate:name,inputData:args,initialState:runtimeSnapshot()});
  const pass=value=>{appendRecord('GATE_CALL_RESULT',{callId,gate:name,status:'PASS',durationMs:Date.now()-started,expected:'function returns without throwing',actual:value});return value;};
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
      expected: error && error.expected !== undefined
        ? error.expected
        : equalityMethods.has(String(method)) ? args[1] : { assertion: method, outcome: 'success' },
      actual: error && error.actual !== undefined ? error.actual : args[0],
      error: error ? serializeError(error) : null
    }, options);
  }
  return new Proxy(assertionLibrary, {
    apply(target, thisArg, args) {
      const started = Date.now();
      appendRecord('ASSERTION_BEGIN', { method: 'assert', arguments: args }, options);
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
          expected: equalityMethods.has(String(property)) ? args[1] : null,
          actual: args[0],
          arguments: args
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
    appendRecord('ASSERTION_BEGIN',{runner:options.runner||context.runner,method,expected,actual},options);
    const complete=value=>{
     appendRecord('ASSERTION_PASS',{runner:options.runner||context.runner,method,durationMs:Date.now()-started},options);
     appendRecord('GATE_RESULT',{runner:options.runner||context.runner,gate:'assertion:'+method,status:'PASS',expected,actual},options);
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
   const sourceContext=sourceScenarioContext(file,name,resolved.line??null);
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
const instrumentedAssertionLibraries = new WeakSet();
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
   appendRecord('ASSERTION_BEGIN',{method,expected,actual,arguments:args},options);
   const pass = value => {
    appendRecord('ASSERTION_PASS',{method,durationMs:Date.now()-started},options);
    appendRecord('GATE_RESULT',{gate:'assertion:'+method,status:'PASS',expected:expected??{assertion:method,outcome:'success'},actual},options);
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

module.exports={appendRecord,snapshot,serializeError,runtimeSnapshot,sourceScenarioContext,stableTestId,createDiagnosticTest,setTestContextResolver,reportTestContext,reportGateResult,traceDiagnosticCall,createDiagnosticAssert,createDiagnosticExpect,redactString,createTestContext,withTestContext,currentTestContext,installDiagnosticAssertions};
