#!/usr/bin/env node
import{spawn}from'node:child_process';import{mkdirSync,readFileSync,existsSync,createReadStream}from'node:fs';import{tmpdir}from'node:os';
import{createInterface}from'node:readline';
import{waitForJsonlRecordCompletion}from'./jsonl-sink.mjs';
import{basename,dirname,join,resolve}from'node:path';import{fileURLToPath}from'node:url';import{createHash,randomUUID}from'node:crypto';
import d from'./diagnostics.cjs';import{recordJUnit}from'./junit.mjs';
const raw=process.argv.slice(2),command=raw[0]==='--'?raw.slice(1):raw;
if(!command.length){process.stderr.write('Usage: node quality/testing/runner.mjs -- <test-command> [args...]\n');process.exit(2);}
const runId=process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||('local-'+randomUUID()),dir=join(process.env.RUNNER_TEMP||process.env.TMPDIR||tmpdir(),'dogruadres-test-diagnostics');
mkdirSync(dir,{recursive:true});const stamp=new Date().toISOString().replace(/[:.]/g,'-'),safe=runId.replace(/[^A-Za-z0-9_.-]/g,'_');
const outputFile=join(dir,safe+'-'+stamp+'-'+process.pid+'.jsonl'),junitFile=join(dir,safe+'-'+stamp+'-'+process.pid+'.junit.xml');
async function collectDiagnosticEvidence(filePath,testId,allowIncompleteWriteRetry=true) {
 const gateEvidence=[];
 let gateEvidenceCount=0,failedGateCount=0,scriptFixtureCapturePoints=0,childRuntime=null;
 const scriptFixtureBindings={},scriptFixtureCheckpoints=[];
 const lines=createInterface({input:createReadStream(filePath,{encoding:'utf8'}),crlfDelay:Infinity});
 let lineNumber=0,byteOffset=0,incompleteWriteOffset=null;
 let incompleteWriteError=null;
 try {
  for await (const line of lines) {
   lineNumber++;
   const currentLineOffset=byteOffset;
   byteOffset+=Buffer.byteLength(line,'utf8')+1;
   if(!line.trim())continue;
   let record;
   try { record=JSON.parse(line); }
   catch(error) {
    incompleteWriteOffset=currentLineOffset;
    incompleteWriteError=Object.assign(
     new Error('Malformed test diagnostic JSONL at line '+lineNumber,{cause:error}),
     {code:'DA_DIAGNOSTIC_JSONL_INCOMPLETE'}
    );
    break;
   }
   if(record.event==='GATE_RESULT') {
    gateEvidenceCount++;
    if(record.status==='FAIL')failedGateCount++;
    gateEvidence.push(record);
    if(gateEvidence.length>500)gateEvidence.shift();
   } else if(record.event==='TEST_FIXTURE_BINDINGS'&&
             record.testId===testId&&record.phase==='SCRIPT_FIXTURE_DECLARATION') {
    scriptFixtureCapturePoints++;
    for(const [name,binding] of Object.entries(record.capturedBindings||{})) {
     if(binding&&binding.available===true)scriptFixtureBindings[name]=binding;
    }
    scriptFixtureCheckpoints.push({
     sourceLine:record.sourceLine??null,
     captureId:record.captureId??null,
     capturedBindings:record.capturedBindings||{},
     unavailableBindings:record.unavailableBindings||[]
    });
    if(scriptFixtureCheckpoints.length>100)scriptFixtureCheckpoints.shift();
   } else if(record.event==='BUN_RUNTIME_START'&&record.runtime) {
    childRuntime=record.runtime;
   } else if(record.event==='RUN_START'&&!childRuntime) {
    childRuntime=record.initialState??null;
   }
  }
 } finally {
  lines.close();
 }
 if (incompleteWriteError) {
  if (!allowIncompleteWriteRetry) throw incompleteWriteError;
  await waitForJsonlRecordCompletion(filePath,incompleteWriteOffset,{
   pollIntervalMs:25,timeoutMs:15000,maxRecordBytes:512*1024
  });
  return collectDiagnosticEvidence(filePath,testId,false);
 }
 return {
  gateEvidence,gateEvidenceCount,failedGateCount,
  scriptFixtureCapturePoints,scriptFixtureBindings,scriptFixtureCheckpoints,
  childRuntime
 };
}

function safeArgs(items){const out=[];let mask=false;for(const rawArg of items){const v=String(rawArg);if(mask){out.push('[REDACTED]');mask=false;continue;}
 if(/^--?(?:password|passwd|secret|token|api-key|db-url|database-url|dsn|connection-string|authorization|cookie|credential)(?:$|=)/i.test(v)){const i=v.indexOf('=');if(i>=0)out.push(v.slice(0,i+1)+'[REDACTED]');else{out.push(v);mask=true;}}
 else out.push(d.redactString(v));}return out;}
const env={...process.env,DA_TEST_RUN_ID:String(runId),DA_TEST_RUNNER:'command-wrapper',DA_TEST_DIAGNOSTICS_FILE:outputFile};
process.env.DA_TEST_RUN_ID=String(runId);
process.env.DA_TEST_RUNNER='command-wrapper';
process.env.DA_TEST_DIAGNOSTICS_FILE=outputFile;
const executable=command[0],name=basename(executable).toLowerCase().replace(/\.exe$/,''),args=command.slice(1);let finalArgs=args,junit=false;
if(name==='node'&&args.includes('--test')){const i=args.indexOf('--test'),reporter=join(dirname(fileURLToPath(import.meta.url)),'node-reporter.mjs'),preload=join(dirname(fileURLToPath(import.meta.url)),'node-preload.mjs');
 finalArgs=[...args.slice(0,i)];
 if(!args.some(x=>x.startsWith('--import')))finalArgs.push('--import='+preload);
 if(!args.some(x=>x.startsWith('--test-reporter=')))finalArgs.push('--test-reporter=spec','--test-reporter='+reporter,'--test-reporter-destination=stdout','--test-reporter-destination=stderr');
 finalArgs.push('--test',...args.slice(i+1));env.DA_TEST_RUNNER='node:test';}
if(name==='bun'&&args[0]==='run'&&args[1]==='jest')env.DA_TEST_RUNNER='jest';
if(name==='bun'&&args[0]==='test'){junit=true;const preload=join(dirname(fileURLToPath(import.meta.url)),'bun-preload.mjs');finalArgs=['test','--preload',preload,...args.slice(1)];if(!args.some(x=>x.startsWith('--reporter=')))finalArgs.push('--reporter=junit','--reporter-outfile='+junitFile);env.DA_TEST_RUNNER='bun:test';const testFiles=args.slice(1).filter(value=>!String(value).startsWith('-')&&/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(String(value)));if(testFiles.length===1)env.DA_TEST_FILE=resolve(testFiles[0]);}
if(name==='python'||name==='python3')env.DA_TEST_RUNNER='python:unittest';
// Standalone acceptance files are not registered through a test framework.
// Give the whole command a deterministic synthetic testcase identity so
// preloaded assert/matcher gates retain their script, scenario and input link.
function scriptTarget(items) {
 const argsToSkip=new Set(['--import','--preload','--require','-r','--loader','--conditions','--inspect-port','--watch-path']);
 const ignored=new Set(['--test','--check','-c','-e','--eval','--version','-v','--help','-h','--inspect','--inspect-brk']);
 if(items.some(item=>ignored.has(String(item))))return null;
 for(let index=0;index<items.length;index++){
  const value=String(items[index]);
  if(argsToSkip.has(value)){index++;continue;}
  if([...argsToSkip].some(flag=>value.startsWith(flag+'=')))continue;
  if(!value.startsWith('-')&&/\.(?:mjs|cjs|js|tsx?|jsx?)$/i.test(value))return value;
 }
 return null;
}
let contextTarget=null,contextRunner=null;
if(name==='node'&&!args.includes('--test'))contextTarget=scriptTarget(args);
else if(name==='bun'&&args[0]==='test')contextTarget=scriptTarget(args.slice(1));
else if(name==='bun'&&args[0]==='run'&&args[1]!=='jest')contextTarget=scriptTarget(args.slice(1));
else if(name==='bun'&&args[0]&&/\.(?:mjs|cjs|js|tsx?|jsx?)$/i.test(String(args[0])))contextTarget=scriptTarget(args);
if(name==='semgrep'&&args.includes('--test')){
 contextTarget=scriptTarget(args);
 contextRunner='semgrep:test';
}
if(name==='ast-grep'&&args[0]==='test'){
 contextTarget=args.find(value=>!String(value).startsWith('-')&&String(value)!=='test')||'quality/ast-grep/tests';
 contextRunner='ast-grep:test';
}
if(name==='node'&&contextTarget&&!args.some(x=>String(x).startsWith('--import'))) {
 const preload=join(dirname(fileURLToPath(import.meta.url)),'node-preload.mjs');
 finalArgs=['--import='+preload,...finalArgs];
 contextRunner='node:script';
}
if(name==='bun'&&contextTarget&&args[0]!=='test') {
 const preload=join(dirname(fileURLToPath(import.meta.url)),'bun-preload.mjs');
 finalArgs=['--preload',preload,...finalArgs];
 contextRunner='bun:script';
}
if(name==='bun'&&args[0]==='test')contextRunner='bun:test';
if(name==='node'&&args.includes('--test'))contextRunner='node:test';
if(contextTarget||contextRunner) {
 const targetFile=contextTarget?resolve(contextTarget):null;
 const targetName=contextTarget?basename(contextTarget):[name,...args.slice(0,3)].join(' ');
 const identity=[String(runId),targetFile||targetName,safeArgs(args).join(' ')].join('\\0');
 env.DA_TEST_CASE_ID=createHash('sha256').update(identity).digest('hex').slice(0,32);
 env.DA_TEST_CASE_NAME=targetName;
 env.DA_TEST_CASE_FILE=targetFile||'';
 env.DA_TEST_RUNNER=contextRunner||env.DA_TEST_RUNNER;
 for(const key of ['DA_TEST_CASE_ID','DA_TEST_CASE_NAME','DA_TEST_CASE_FILE','DA_TEST_RUNNER'])process.env[key]=env[key];
}
const standaloneTargetFile=contextTarget?resolve(contextTarget):null;
const standaloneTargetName=contextTarget?basename(contextTarget):[name,...args.slice(0,3)].join(' ');
const standaloneContextTarget=Boolean(contextTarget&&['node:script','bun:script','semgrep:test','ast-grep:test'].includes(contextRunner));
if(standaloneContextTarget){
 const scenarioContext=d.createTestContext({
  id:process.env.DA_TEST_CASE_ID,
  name:standaloneTargetName,
  file:standaloneTargetFile,
  runner:contextRunner
 });
 d.reportTestContext(scenarioContext,{
  scenario:{name:standaloneTargetName,source:'command-wrapper-explicit-context',file:standaloneTargetFile},
  initialState:{...d.runtimeSnapshot(),captureSource:'command-wrapper-before-child-process'},
  inputData:{cwd:process.cwd(),command:[executable,...safeArgs(finalArgs)].join(' '),arguments:safeArgs(args),argumentCount:args.length},
  intermediateGateResults:[],
  expected:{exitCode:0,source:'command-exit-contract'},
  actual:{status:'RUNNING',phase:'CHILD_PROCESS_START'},
  context:{
   "declarationMode":"ADAPTER_GENERATED_EXPLICIT",
   "captureSource":"command-wrapper",
   "capturePhase":"before-child-process"
  }
 });
}
const started=Date.now(),label=[executable,...safeArgs(finalArgs)].join(' ');
d.appendRecord('RUN_START',{runId,command:label,rawArguments:safeArgs(args),initialState:d.runtimeSnapshot(),inputData:{cwd:process.cwd(),argumentCount:args.length}});
const child=spawn(executable,finalArgs,{cwd:process.cwd(),env,stdio:['inherit','pipe','pipe'],windowsHide:true});
let outTail='',errTail='',outBuffer='',errBuffer='',spawnError=null;const max=12000;
function tail(old,chunk){const next=old+chunk;return next.length>max?next.slice(-max):next;}
function inspect(line,stream){const clean=d.redactString(line.replace(/\r$/,'')),m=/^\s*(PASS|FAIL|BLOCKED|GATE|CHECK|SKIP|NOT TESTED|ALLOW|DENY|REJECT|OBSERVED|TODO)\b/i.exec(clean);
 if(m){const word=m[1].toUpperCase();d.appendRecord('GATE_RESULT',{gate:stream+'-output-marker',status:word==='FAIL'||word==='BLOCKED'?'FAIL':word,expected:'The scenario emits its declared terminal marker.',actual:clean.slice(0,1600),context:{command:label}});}}
function consume(stream,chunk,isOut){const text=chunk.toString('utf8');if(isOut){outTail=tail(outTail,text);outBuffer+=text;}else{errTail=tail(errTail,text);errBuffer+=text;}
 const parts=(isOut?outBuffer:errBuffer).split(/\n/),remainder=parts.pop();for(const line of parts)inspect(line,stream);if(isOut)outBuffer=remainder;else errBuffer=remainder;
 (isOut?process.stdout:process.stderr).write(chunk);}
child.stdout.on('data',x=>consume('stdout',x,true));child.stderr.on('data',x=>consume('stderr',x,false));child.on('error',e=>{spawnError=e;});
child.on('close',async (code,signal)=>{if(outBuffer)inspect(outBuffer,'stdout');if(errBuffer)inspect(errBuffer,'stderr');
 let junitError=null;
 if(junit){
  if(!existsSync(junitFile)){junitError=new Error('Bun did not produce the expected JUnit report.');d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(junitError)});}
  else try{const cases=recordJUnit(readFileSync(junitFile,'utf8'),{command:label,diagnosticsFile:outputFile});if(!cases.length){junitError=new Error('Bun JUnit report contains no testcase records.');d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(junitError)});}}
  catch(e){junitError=e;d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(e)});}
 }
 let finalCode=code===0&&junitError?1:code;
 let diagnosticAggregationError=null;
 let diagnosticEvidence={
  gateEvidence:[],gateEvidenceCount:0,failedGateCount:0,
  scriptFixtureCapturePoints:0,scriptFixtureBindings:{},
  scriptFixtureCheckpoints:[],childRuntime:null
 };
 try {
  diagnosticEvidence=await collectDiagnosticEvidence(outputFile,process.env.DA_TEST_CASE_ID);
 } catch(error) {
  diagnosticAggregationError=error;
  d.appendRecord('DIAGNOSTIC_AGGREGATION_ERROR',{
   status:'FAIL',error:d.serializeError(error),diagnosticFile:outputFile
  });
  if(finalCode===0)finalCode=1;
 }
 let gateEvidence=diagnosticEvidence.gateEvidence;
 let gateEvidenceCount=diagnosticEvidence.gateEvidenceCount;
 let failedGateCount=diagnosticEvidence.failedGateCount;
 const scriptFixtureCapturePoints=diagnosticEvidence.scriptFixtureCapturePoints;
 const scriptFixtureBindings=diagnosticEvidence.scriptFixtureBindings;
 const scriptFixtureCheckpoints=diagnosticEvidence.scriptFixtureCheckpoints;
 const scriptFixtureBindingCount=Object.keys(scriptFixtureBindings).length;
 const fixtureCaptureRequired=Boolean(
  standaloneContextTarget&&
  ['bun:script','node:script'].includes(contextRunner)&&
  /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(standaloneTargetFile||'')
 );
 const fixtureCaptureStatus=scriptFixtureBindingCount>0?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_MISSING';
 if(fixtureCaptureRequired){
  const fixtureGate={
   gate:'standalone-script-runtime-fixture-capture',
   status:scriptFixtureBindingCount>0?'PASS':'FAIL',
   expected:{minimumCapturedFixtureBindings:1,phase:'SCRIPT_FIXTURE_DECLARATION'},
   actual:{captureRecords:scriptFixtureCapturePoints,capturedBindings:scriptFixtureBindingCount}
  };
  d.appendRecord('GATE_RESULT',fixtureGate);
  gateEvidence.push(fixtureGate);
  gateEvidenceCount++;
  if(fixtureGate.status==='FAIL')failedGateCount++;
  if(gateEvidence.length>500)gateEvidence.shift();
 }
 if(fixtureCaptureRequired&&scriptFixtureBindingCount===0){
  const captureError={name:'FixtureCaptureMissingError',message:'Standalone test script completed without a correlated runtime fixture snapshot.'};
  d.appendRecord('RUN_FIXTURE_CAPTURE_FAIL',{
   testId:process.env.DA_TEST_CASE_ID,testName:standaloneTargetName,testFile:standaloneTargetFile,
   expected:{minimumCapturedFixtureBindings:1,phase:'SCRIPT_FIXTURE_DECLARATION'},
   actual:{captureRecords:scriptFixtureCapturePoints,capturedBindings:scriptFixtureBindingCount},
   error:captureError
  });
  if(finalCode===0)finalCode=1;
 }
 const status=finalCode===0?'PASS':'FAIL';
 const childRuntime=diagnosticEvidence.childRuntime;
 const runInitialState={
  ...d.runtimeSnapshot(),
  ...(childRuntime?{childRuntime}:{}),
  captureSource:'standalone-script-runtime-fixture',
  fixtureBindings:scriptFixtureBindings,
  fixtureBindingCheckpoints:scriptFixtureCheckpoints,
  fixtureBindingCheckpointsOmitted:Math.max(0,scriptFixtureCapturePoints-scriptFixtureCheckpoints.length),
  fixtureStateCapture:{
   status:fixtureCaptureStatus,
   runtimeValuesCaptured:scriptFixtureBindingCount>0,
   capturedBindingCount:scriptFixtureBindingCount,
   capturePointCount:scriptFixtureCapturePoints,
   capturePhase:'SCRIPT_FIXTURE_DECLARATION'
  }
 };
 const runInputData={
  cwd:process.cwd(),command:[executable,...safeArgs(finalArgs)].join(' '),
  arguments:safeArgs(args),argumentCount:args.length,
  fixtureBindings:scriptFixtureBindings,
  fixtureBindingCheckpoints:scriptFixtureCheckpoints,
  fixtureBindingCheckpointsOmitted:Math.max(0,scriptFixtureCapturePoints-scriptFixtureCheckpoints.length),
  fixtureStateCapture:{status:fixtureCaptureStatus,capturedBindingCount:scriptFixtureBindingCount,capturePointCount:scriptFixtureCapturePoints}
 };
 d.appendRecord('RUN_FINISH',{
  runId,command:label,status,
  expected:{exitCode:0,junitCases:junit?'> 0':'not-required',failedGates:0,...(fixtureCaptureRequired?{minimumRuntimeFixtureBindings:1}:{})},
  actual:{
   exitCode:finalCode,originalExitCode:code,signal,
   junitDiagnosticError:junitError?d.serializeError(junitError):null,
   assertionGateCount:gateEvidenceCount,failedGateCount,
   ...(fixtureCaptureRequired?{fixtureCaptureStatus,scriptFixtureBindingCount,scriptFixtureCapturePoints:scriptFixtureCapturePoints}:{})
  },
  ...(fixtureCaptureRequired?{
   initialState:runInitialState,
   inputData:runInputData,
   scenarioContextCompleteness:{
    initialState:scriptFixtureBindingCount>0?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_MISSING',
    inputData:scriptFixtureBindingCount>0?'RUNTIME_FIXTURE_VALUES_CAPTURED':'RUNTIME_FIXTURE_VALUES_MISSING',
    intermediateGateResults:gateEvidence.length?'CAPTURED':'NO_ASSERTION_GATES',
    expectedActual:'COMMAND_EXIT_AND_GATE_SUMMARY',
    domainFixtureValues:scriptFixtureBindingCount>0?'RUNTIME_CAPTURED':'RUNTIME_CAPTURE_MISSING'
   }
  }:{}),
  intermediateGateResults:gateEvidence.slice(-500),
  durationMs:Date.now()-started,stdoutTail:outTail,stderrTail:errTail,
  spawnError:spawnError?d.serializeError(spawnError):null,
  diagnosticAggregationError:diagnosticAggregationError?d.serializeError(diagnosticAggregationError):null,
  diagnosticFile:outputFile
 });

 process.exitCode=finalCode===null?1:finalCode;});
