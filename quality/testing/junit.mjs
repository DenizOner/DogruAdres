import d from './diagnostics.cjs';
import { basename } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

function decode(v){return String(v||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim();}
function attr(tag,key){const m=new RegExp('\\b'+key+'="([^"]*)"').exec(tag);return m?decode(m[1]):null;}
function body(xml,key){const m=new RegExp('<'+key+'\\b[^>]*>([\\s\\S]*?)<\\/'+key+'>').exec(xml);return m?decode(m[1].replace(/<[^>]*>/g,' ')):null;}
export function parseJUnit(xml){const out=[];for(const m of String(xml).matchAll(/<testcase\b(?:[^>]*?\/>|[^>]*>[\s\S]*?<\/testcase>)/g)){
 const block=m[0],tag=/^<testcase\b[^>]*/.exec(block)?.[0]||block,fail=body(block,'failure'),err=body(block,'error'),skip=/<skipped\b/.test(block),bad=fail!==null||err!==null,msg=fail||err;
 const expected=msg&&/Expected:\s*([\s\S]*?)(?:\n\s*Received:|$)/i.exec(msg)?.[1]?.trim(),actual=msg&&/Received:\s*([\s\S]*?)(?:\n\s*(?:at\s|$)|$)/i.exec(msg)?.[1]?.trim();
 out.push({name:attr(tag,'name')||'unknown test',className:attr(tag,'classname'),file:attr(tag,'file'),line:attr(tag,'line'),durationSeconds:Number(attr(tag,'time')||0),status:bad?'FAIL':skip?'SKIP':'PASS',expected:expected||null,actual:actual||null,failure:msg||null});}return out;}

function readDiagnosticRecords(path) {
 if(!path||!existsSync(path))return [];
 try {
  return readFileSync(path,'utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
 } catch { return []; }
}
function sameSource(a,b) {
 if(!a||!b)return true;
 return basename(String(a).replace(/\\/g,'/'))===basename(String(b).replace(/\\/g,'/'));
}

export function recordJUnit(xml,meta={}) {
 const {diagnosticsFile,...runMeta}=meta;
 const cases=parseJUnit(xml);
 const existing=readDiagnosticRecords(diagnosticsFile||process.env.DA_TEST_DIAGNOSTICS_FILE);
 const runStart=[...existing].reverse().find(record=>record.event==='BUN_RUNTIME_START') ||
   [...existing].reverse().find(record=>record.event==='RUN_START'&&record.command?.startsWith('bun test'));
 const starts=existing.filter(record=>record.event==='TEST_CASE_START'&&record.runner==='bun:test');
 const usedStarts=new Set();

 for(const x of cases) {
  const match=starts.find(record=>!usedStarts.has(record.recordId)&&record.testName===x.name&&sameSource(record.testFile,x.file));
  const testId=match?.testId||randomUUID();
  if(match)usedStarts.add(match.recordId);

  const initialState=match?.initialState||runStart?.runtime||runStart?.initialState||{
   runner:'bun:test',contextSource:'native-junit-fallback',runtime:'not exposed by the test callback API'
  };
  const inputData=match?.inputData||{
   testName:x.name,testFile:x.file,suite:x.className,line:x.line,
   contextSource:'native-junit-fallback',
   note:'Bun 1.4.2 native test registrations do not expose per-test callback context to preload hooks.'
  };
  const intermediateGateResults=[{
   gate:'junit-testcase-result',
   expected:{status:'PASS'},
   actual:{status:x.status},
   status:x.status==='PASS'?'PASS':x.status
  }];
  const fields={
   ...runMeta,testId,testName:x.name,testFile:x.file,suite:x.className,
   durationMs:Math.round(x.durationSeconds*1000),status:x.status,
   initialState,inputData,intermediateGateResults,
   expected:{status:'PASS'},
   actual:{status:x.status,expected:x.expected,actual:x.actual},
   error:x.failure
  };

  if(!match) {
   d.appendRecord('TEST_CONTEXT_AUTO',{
    ...fields,
    actual:{status:'COMPLETED_FROM_JUNIT',junitStatus:x.status,expected:x.expected,actual:x.actual}
   },{runner:'bun:test',isolateTestContext:true});
   const event=x.status==='FAIL'?'TEST_CASE_FAIL':x.status==='SKIP'?'TEST_CASE_SKIP':x.status==='TODO'?'TEST_CASE_TODO':'TEST_CASE_PASS';
   d.appendRecord(event,fields,{runner:'bun:test',isolateTestContext:true});
  } else {
   d.appendRecord('JUNIT_TEST_CASE_RESULT',fields,{runner:'bun:test'});
  }
 }

 d.appendRecord('RUNNER_TEST_SUMMARY',{
  runner:'bun:test',testCount:cases.length,
  adapterWrappedTestCount:starts.length,
  junitFallbackCount:cases.filter(x=>!starts.some(s=>s.testName===x.name&&sameSource(s.testFile,x.file))).length,
  passed:cases.filter(x=>x.status==='PASS').length,
  failed:cases.filter(x=>x.status==='FAIL').length,
  skipped:cases.filter(x=>x.status==='SKIP').length
 },{runner:'bun:test',isolateTestContext:true});
 return cases;
}
