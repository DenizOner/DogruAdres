'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const storage=new AsyncLocalStorage();
const SECRET_KEY=/(password|passwd|secret|token|authorization|cookie|credential|private.?key|api.?key|database.?url|connection.?string|dsn)/i;
const SECRET_VALUE=[
 /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
 /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
 /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
 /(https?:\/\/)[^/@\s:]+:[^/@\s]+@/gi,
 /((?:password|passwd|secret|token|api[_-]?key|authorization|database[_-]?url|dsn|connection[_-]?string)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi
];
function redactString(value){let out=String(value);for(const re of SECRET_VALUE)out=out.replace(re,(m,p)=>p?p+'[REDACTED]':'[REDACTED]');return out.length>4000?out.slice(0,4000)+'…[truncated '+(out.length-4000)+' chars]':out;}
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
function appendRecord(event,fields={},options={}){
 const context=storage.getStore(),record={schema:'da-test-diagnostic-v1',recordId:crypto.randomUUID(),
 runId:process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||('local-'+process.pid),timestamp:new Date().toISOString(),
 runner:options.runner||process.env.DA_TEST_RUNNER||'unknown',event,
 ...(context?{testId:context.id,testName:context.name,testFile:context.file||null}:{}),...snapshot(fields)};
 const line=JSON.stringify(record)+'\n',target=process.env.DA_TEST_DIAGNOSTICS_FILE;
 if(target){fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,line,{flag:'a',mode:0o600});}
 else try{process.stderr.write('[DA_TEST_DIAG] '+line);}catch{/* never mask the original test result */}
 return record;
}
function createDiagnosticTest(register,options={}){
 if(typeof register!=='function')throw new TypeError('A test registration function is required');
 function invoke(registrar,args){
  const copy=[...args],index=copy.length-1,callback=copy[index];
  if(typeof callback!=='function'){appendRecord('TEST_CASE_REGISTERED',{testName:copy[0],callbackPresent:false,initialState:runtimeSnapshot()},options);return Reflect.apply(registrar,undefined,copy);}
  const context={id:crypto.randomUUID(),name:redactString(copy[0]??callback.name??'anonymous test'),file:options.testFile||options.file||null,runner:options.runner||'unknown',reportedContext:false,startedAt:Date.now()};
  copy[index]=async function(...callbackArgs){const started=Date.now();return storage.run(context,async()=>{
   appendRecord('TEST_CASE_START',{initialState:runtimeSnapshot(),inputData:{callbackArguments:callbackArgs,declared:false,note:'Use reportTestContext() for explicit scenario inputs.'},intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}},options);
   try{const result=await Reflect.apply(callback,this,callbackArgs);appendRecord('TEST_CASE_PASS',{status:'PASS',durationMs:Date.now()-started,expected:{status:'PASS'},actual:{status:'PASS'},contextReported:context.reportedContext},options);return result;}
   catch(error){appendRecord('TEST_CASE_FAIL',{status:'FAIL',durationMs:Date.now()-started,expected:error?.expected??{status:'PASS'},actual:error?.actual??{status:'FAIL'},contextReported:context.reportedContext,error:serializeError(error)},options);throw error;}
  });};
  return Reflect.apply(registrar,undefined,copy);
 }
 function diagnosticTest(...args){return invoke(register,args);}
 for(const method of ['skip','only','todo'])if(typeof register[method]==='function')diagnosticTest[method]=(...args)=>invoke(register[method],args);
 return diagnosticTest;
}
function reportTestContext(testContext,details={}){
 const payload={initialState:details.initialState??runtimeSnapshot(),inputData:details.inputData??null,
 intermediateGateResults:details.intermediateGateResults||details.gateResults||[],expected:details.expected??null,actual:details.actual??null,context:details.context||null};
 const context=storage.getStore();if(context)context.reportedContext=true;appendRecord('TEST_CONTEXT',{...(context?{}:{testName:testContext?.fullName||testContext?.name||null}),...payload});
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
function createDiagnosticAssert(assertions,options={}){
 return new Proxy(assertions,{
  apply(target,thisArg,args){const started=Date.now();appendRecord('ASSERTION_BEGIN',{method:'assert',arguments:args},options);try{const r=Reflect.apply(target,target,args);appendRecord('ASSERTION_PASS',{method:'assert',durationMs:Date.now()-started},options);return r;}catch(e){appendRecord('ASSERTION_FAIL',{method:'assert',durationMs:Date.now()-started,expected:e?.expected,actual:e?.actual,error:serializeError(e)},options);throw e;}},
  get(target,property){const fn=Reflect.get(target,property,target);if(typeof fn!=='function'||property==='AssertionError')return fn;return(...args)=>{const started=Date.now();appendRecord('ASSERTION_BEGIN',{method:String(property),expected:['equal','strictEqual','deepEqual','deepStrictEqual','match','doesNotMatch'].includes(String(property))?args[1]:null,actual:args[0],arguments:args},options);
    try{const result=Reflect.apply(fn,target,args);if(result&&typeof result.then==='function')return result.then(v=>{appendRecord('ASSERTION_PASS',{method:String(property),durationMs:Date.now()-started},options);return v;},e=>{appendRecord('ASSERTION_FAIL',{method:String(property),durationMs:Date.now()-started,expected:e?.expected,actual:e?.actual,error:serializeError(e)},options);throw e;});
     appendRecord('ASSERTION_PASS',{method:String(property),durationMs:Date.now()-started},options);return result;
    }catch(e){appendRecord('ASSERTION_FAIL',{method:String(property),durationMs:Date.now()-started,expected:e?.expected,actual:e?.actual,error:serializeError(e)},options);throw e;}}
  }
 });
}
module.exports={appendRecord,snapshot,serializeError,runtimeSnapshot,createDiagnosticTest,reportTestContext,reportGateResult,traceDiagnosticCall,createDiagnosticAssert,redactString};
