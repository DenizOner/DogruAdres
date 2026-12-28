import d from './diagnostics.cjs';
const names={'test:start':'RUNNER_TEST_START','test:pass':'RUNNER_TEST_PASS','test:fail':'RUNNER_TEST_FAIL','test:skip':'RUNNER_TEST_SKIP','test:todo':'RUNNER_TEST_TODO','test:diagnostic':'RUNNER_TEST_DIAGNOSTIC','test:plan':'RUNNER_TEST_PLAN','test:summary':'RUNNER_TEST_SUMMARY'};
export default async function* reporter(source){for await(const event of source){const x=event.data||{};
 d.appendRecord(names[event.type]||'RUNNER_EVENT',{nodeEvent:event.type,testId:x.testId||null,parentId:x.parentId||null,name:x.name||null,file:x.file||null,
 line:x.line||null,column:x.column||null,nesting:x.nesting??null,durationMs:x.duration_ms??null,
 status:event.type==='test:pass'?'PASS':event.type==='test:fail'?'FAIL':event.type==='test:skip'?'SKIP':event.type==='test:todo'?'TODO':null,
 details:x.details||null,error:x.details?.error?d.serializeError(x.details.error):null,diagnostic:x.message||null},{runner:'node:test'});}}
