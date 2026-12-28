#!/usr/bin/env node
import{spawn}from'node:child_process';import{mkdirSync,readFileSync,existsSync}from'node:fs';import{tmpdir}from'node:os';
import{basename,dirname,join}from'node:path';import{fileURLToPath}from'node:url';import{randomUUID}from'node:crypto';
import d from'./diagnostics.cjs';import{recordJUnit}from'./junit.mjs';
const raw=process.argv.slice(2),command=raw[0]==='--'?raw.slice(1):raw;
if(!command.length){process.stderr.write('Usage: node quality/testing/runner.mjs -- <test-command> [args...]\n');process.exit(2);}
const runId=process.env.DA_TEST_RUN_ID||process.env.GITHUB_RUN_ID||('local-'+randomUUID()),dir=join(process.env.RUNNER_TEMP||process.env.TMPDIR||tmpdir(),'dogruadres-test-diagnostics');
mkdirSync(dir,{recursive:true});const stamp=new Date().toISOString().replace(/[:.]/g,'-'),safe=runId.replace(/[^A-Za-z0-9_.-]/g,'_');
const outputFile=join(dir,safe+'-'+stamp+'-'+process.pid+'.jsonl'),junitFile=join(dir,safe+'-'+stamp+'-'+process.pid+'.junit.xml');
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
if(name==='bun'&&args[0]==='test'){junit=true;const preload=join(dirname(fileURLToPath(import.meta.url)),'bun-preload.mjs');finalArgs=['test','--preload',preload,...args.slice(1)];if(!args.some(x=>x.startsWith('--reporter=')))finalArgs.push('--reporter=junit','--reporter-outfile='+junitFile);env.DA_TEST_RUNNER='bun:test';}
if(name==='python'||name==='python3')env.DA_TEST_RUNNER='python:unittest';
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
child.on('close',(code,signal)=>{if(outBuffer)inspect(outBuffer,'stdout');if(errBuffer)inspect(errBuffer,'stderr');
 let junitError=null;
 if(junit){
  if(!existsSync(junitFile)){junitError=new Error('Bun did not produce the expected JUnit report.');d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(junitError)});}
  else try{const cases=recordJUnit(readFileSync(junitFile,'utf8'),{command:label,diagnosticsFile:outputFile});if(!cases.length){junitError=new Error('Bun JUnit report contains no testcase records.');d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(junitError)});}}
  catch(e){junitError=e;d.appendRecord('JUNIT_DIAGNOSTIC_ERROR',{command:label,error:d.serializeError(e)});}
 }
 const finalCode=code===0&&junitError?1:code;
 const status=finalCode===0?'PASS':'FAIL';d.appendRecord('RUN_FINISH',{runId,command:label,status,expected:{exitCode:0,junitCases:junit?'> 0':'not-required'},actual:{exitCode:finalCode,originalExitCode:code,signal,junitDiagnosticError:junitError?d.serializeError(junitError):null},
 durationMs:Date.now()-started,stdoutTail:outTail,stderrTail:errTail,spawnError:spawnError?d.serializeError(spawnError):null,diagnosticFile:outputFile});
 process.exitCode=finalCode===null?1:finalCode;});
