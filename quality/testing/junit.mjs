import crypto from 'node:crypto';
import d from './diagnostics.cjs';
function decode(v){return String(v||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim();}
function attr(tag,key){const m=new RegExp('\\b'+key+'="([^"]*)"').exec(tag);return m?decode(m[1]):null;}
function body(xml,key){const m=new RegExp('<'+key+'\\b[^>]*>([\\s\\S]*?)<\\/'+key+'>').exec(xml);return m?decode(m[1].replace(/<[^>]*>/g,' ')):null;}
export function parseJUnit(xml){const out=[];for(const m of String(xml).matchAll(/<testcase\b(?:[^>]*?\/>|[^>]*>[\s\S]*?<\/testcase>)/g)){
 const block=m[0],tag=/^<testcase\b[^>]*/.exec(block)?.[0]||block,fail=body(block,'failure'),err=body(block,'error'),skip=/<skipped\b/.test(block),bad=fail!==null||err!==null,msg=fail||err;
 const expected=msg&&/Expected:\s*([\s\S]*?)(?:\n\s*Received:|$)/i.exec(msg)?.[1]?.trim(),actual=msg&&/Received:\s*([\s\S]*?)(?:\n\s*(?:at\s|$)|$)/i.exec(msg)?.[1]?.trim();
 out.push({name:attr(tag,'name')||'unknown test',className:attr(tag,'classname'),file:attr(tag,'file'),line:attr(tag,'line'),durationSeconds:Number(attr(tag,'time')||0),status:bad?'FAIL':skip?'SKIP':'PASS',expected:expected||null,actual:actual||null,failure:msg||null});}return out;}
export function recordJUnit(xml,meta={}){const cases=parseJUnit(xml);for(const x of cases){const testId=crypto.randomUUID(),initialState={runner:'bun:test',runtime:'Bun process reported through native JUnit output'},inputData={testName:x.name,testFile:x.file,suite:x.className,line:x.line};
 d.appendRecord('TEST_CONTEXT_AUTO',{...meta,testId,testName:x.name,testFile:x.file,initialState,inputData,intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}},{runner:'bun:test'});
 d.appendRecord('TEST_CASE_START',{...meta,testId,testName:x.name,testFile:x.file,initialState,inputData,intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'RUNNING'}},{runner:'bun:test'});
 d.appendRecord(x.status==='FAIL'?'TEST_CASE_FAIL':x.status==='SKIP'?'TEST_CASE_SKIP':x.status==='TODO'?'TEST_CASE_TODO':'TEST_CASE_PASS',
 {...meta,testId,testName:x.name,testFile:x.file,suite:x.className,durationMs:Math.round(x.durationSeconds*1000),status:x.status,initialState,inputData,intermediateGateResults:[{gate:'junit-testcase-result',expected:'PASS',actual:x.status,status:x.status==='PASS'?'PASS':x.status}],expected:{status:'PASS'},actual:{status:x.status,expected:x.expected,actual:x.actual},error:x.failure},{runner:'bun:test'});}
 d.appendRecord('RUNNER_TEST_SUMMARY',{runner:'bun:test',testCount:cases.length,passed:cases.filter(x=>x.status==='PASS').length,failed:cases.filter(x=>x.status==='FAIL').length,skipped:cases.filter(x=>x.status==='SKIP').length});return cases;}
