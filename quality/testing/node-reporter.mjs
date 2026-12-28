import diagnostics from './diagnostics.cjs';
const names={'test:start':'RUNNER_TEST_START','test:pass':'RUNNER_TEST_PASS','test:fail':'RUNNER_TEST_FAIL','test:skip':'RUNNER_TEST_SKIP','test:todo':'RUNNER_TEST_TODO','test:diagnostic':'RUNNER_TEST_DIAGNOSTIC','test:plan':'RUNNER_TEST_PLAN','test:summary':'RUNNER_TEST_SUMMARY'};
export function normalizeNodeEvent(event){
 const data=event.data||{};
 const status=event.type==='test:pass'||(event.type==='test:complete'&&data.details?.passed===true)?'PASS':
  event.type==='test:fail'||(event.type==='test:complete'&&data.details?.passed===false)?'FAIL':
  event.type==='test:skip'?'SKIP':event.type==='test:todo'?'TODO':null;
 const isCase=/^test:(?:start|pass|fail|skip|todo|complete)$/.test(event.type);
 const terminal=['PASS','FAIL','SKIP','TODO'].includes(status);
 return{
  runner:'node:test',nodeEvent:event.type,testId:data.testId||null,parentId:data.parentId||null,
  name:data.name||null,file:data.file||null,line:data.line??null,column:data.column??null,
  nesting:data.nesting??null,durationMs:data.duration_ms??null,
  status,
  initialState:event.type==='test:start'?diagnostics.runtimeSnapshot():null,
  inputData:isCase?{testName:data.name||null,testFile:data.file||null,line:data.line??null,column:data.column??null,nesting:data.nesting??null}:null,
  intermediateGateResults:terminal?[{gate:'node-test-runner',expected:'PASS',actual:status,status:status==='PASS'?'PASS':status}]:[],
  expected:terminal?{status:'PASS'}:null,
  actual:terminal?{status,details:data.details||null}:data.details||null,
  details:data.details||null,
  error:data.details?.error?diagnostics.serializeError(data.details.error):null,
  diagnostic:data.message||null
 };
}
const EVENT_MAP={'test:start':'RUNNER_TEST_START','test:pass':'RUNNER_TEST_PASS','test:fail':'RUNNER_TEST_FAIL',
 'test:skip':'RUNNER_TEST_SKIP','test:todo':'RUNNER_TEST_TODO','test:diagnostic':'RUNNER_TEST_DIAGNOSTIC',
 'test:plan':'RUNNER_TEST_PLAN','test:summary':'RUNNER_TEST_SUMMARY'};
export default async function* reporter(source){
 for await(const event of source){
  const payload=normalizeNodeEvent(event);
  const {runner,...fields}=payload;
  diagnostics.appendRecord(EVENT_MAP[event.type]||'RUNNER_EVENT',fields,{runner});
 }
}
