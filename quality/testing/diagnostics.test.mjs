import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { describe, beforeEach } from 'node:test';
import { reportTestContext, reportGateResult } from './node-test.mjs';
import{snapshot,compactDiagnosticValue,serializeError,installDiagnosticAssertions}from'./diagnostics.mjs';
import diagnostics from './diagnostics.cjs';
import { collectDiagnosticEvidence } from './diagnostic-collector.mjs';
import scenarioTransformer from './scenario-context-transform.cjs';
import nodeImportRewriter from './node-import-rewriter.cjs';
import currentCaseResolverModule from './jest-current-case.cjs';
import transformSourceCacheModule from './jest-transform-source-cache.cjs';
import JestDiagnosticsReporter from './jest-diagnostics-reporter.cjs';


test('Jest current-case resolver caches one testcase and resets between same-title cases',t=>{
 reportTestContext(t,{initialState:{fixture:'synthetic Jest state'},inputData:{scenario:'cache current test name/file/line between assertions'},intermediateGateResults:[],expected:{oneRetry:true,lifecycleReset:true},actual:{status:'RUNNING'}});
 let calls=0; const state={currentTestName:'suite › duplicate title',testPath:'/repo/example.test.mjs'};
 const lines=[null,17,29,41];
 const resolver=currentCaseResolverModule.createCurrentCaseResolver({
  getState:()=>state,resolveLine:()=>lines[calls++],
  sourceScenarioContext:(file,name,line)=>({file,name,line}),
  stableTestId:(file,name)=>String(file)+'::'+String(name)
 });
 assert.equal(resolver.resolve().line,null);
 const retry=resolver.resolve(); assert.equal(retry.line,17);
 assert.strictEqual(resolver.resolve(),retry); assert.equal(calls,2);
 resolver.reset(); assert.equal(resolver.resolve().line,29);
 state.currentTestName='suite › parameterized beta';
 assert.equal(resolver.resolve().line,41); assert.equal(calls,4);
});


test('Jest reporter reuses testcase source context in terminal evidence',t=>{
 reportTestContext(t,{initialState:{fixture:'isolated reporter callbacks'},inputData:{scenario:'source declaration inventory is parsed once per testcase'},intermediateGateResults:[],expected:{sourceAnalysisCalls:1},actual:{status:'RUNNING'}});
 const original={
  appendRecord:diagnostics.appendRecord,
  sourceScenarioContext:diagnostics.sourceScenarioContext,
  runtimeSnapshot:diagnostics.runtimeSnapshot
 };
 const records=[];
 const sourceContext={status:'available',fixtureDeclarations:[{name:'fixture'}]};
 let sourceCalls=0;
 try{
  diagnostics.appendRecord=(event,fields)=>{records.push({event,fields});};
  diagnostics.sourceScenarioContext=()=>{sourceCalls++;return sourceContext;};
  diagnostics.runtimeSnapshot=()=>({runtime:'synthetic-jest'});
  const reporter=new JestDiagnosticsReporter({});
  const testPath='/workspace/reporter-reuse.test.ts';
  reporter.onTestCaseStart(
   {path:testPath},
   {fullName:'suite › reporter evidence reuse',location:{line:18}}
  );
  reporter.onTestResult(
   {testFilePath:testPath},
   {testResults:[{
    fullName:'suite › reporter evidence reuse',
    status:'passed',
    duration:3,
    location:{line:18},
    failureDetails:[],
    failureMessages:[]
   }],
   numFailingTests:0,numPassingTests:1,numPendingTests:0,numTodoTests:0,testExecError:null}
  );
  const start=records.find(item=>item.event==='TEST_CASE_START');
  const finish=records.find(item=>item.event==='TEST_CASE_PASS');
  assert.equal(sourceCalls,1);
  assert.deepEqual(start.fields.scenario.sourceContext,sourceContext);
  assert.deepEqual(finish.fields.scenario.sourceContext,sourceContext);
  assert.equal(reporter.caseIds.size,0);
 }finally{
  diagnostics.appendRecord=original.appendRecord;
  diagnostics.sourceScenarioContext=original.sourceScenarioContext;
  diagnostics.runtimeSnapshot=original.runtimeSnapshot;
 }
});

test('Jest transformed-source cache reuses source and evicts within configured bounds',t=>{
 reportTestContext(t,{initialState:{fixture:'bounded transform cache'},inputData:{scenario:'same-source reuse, source-change invalidation, bounded LRU'},intermediateGateResults:[],expected:{reuse:true,invalidation:true,bounded:true},actual:{status:'RUNNING'}});
 let count=0; const transform=transformSourceCacheModule.createTransformSourceCache((source,file)=>{count++;return file+':'+source.toUpperCase();},{maxEntries:1,maxBytes:1024});
 const a=transform('export const value = 1','/repo/a.test.ts');
 assert.equal(transform('export const value = 1','/repo/a.test.ts'),a); assert.equal(count,1);
 transform('export const value = 2','/repo/a.test.ts'); assert.equal(count,2);
 transform('export const other = 3','/repo/b.test.ts'); assert.equal(transform.stats().entries,1);
 assert.ok(transform.stats().retainedBytes<=transform.stats().maxBytes);
 transform('export const value = 1','/repo/a.test.ts'); assert.equal(count,4);
});

test('Jest source-context cache separates duplicate test titles by registration line',t=>{
 reportTestContext(t,{initialState:{fixture:'temporary duplicate test registrations'},inputData:{scenario:'cache key includes file revision, testcase title and source line'},intermediateGateResults:[],expected:{memoized:true,duplicateTitlesDistinct:true},actual:{status:'RUNNING'}});
 const root=mkdtempSync(join(process.cwd(),'.temporary-jest-source-context-'));
 try{
  const file=join(root,'duplicate.test.mjs');
  writeFileSync(file,["import test from 'node:test';","test('duplicate title', () => {});","test('duplicate title', () => {});","test.each([['alpha'], ['beta']])('parameterized %s', () => {});"].join('\n')+'\n');
  const first=diagnostics.sourceScenarioContext(file,'duplicate title',2);
  const again=diagnostics.sourceScenarioContext(file,'duplicate title',2);
  const second=diagnostics.sourceScenarioContext(file,'duplicate title',3);
  assert.deepEqual(again,first); assert.notStrictEqual(again,first);
  assert.notStrictEqual(first,second);
  assert.equal(first.registrationLine,2); assert.equal(second.registrationLine,3);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('diagnostic aggregation recovers multiple consecutive incomplete JSONL rows', async t => {
  reportTestContext(t, {
    initialState: { fixture:'shared append-only diagnostic sink with delayed writers' },
    inputData: { scenario:'multiple large records become visible one at a time while aggregation is already running' },
    intermediateGateResults: [],
    expected: { recoveredRows:3, gateEvidenceCount:3, invalidCompletedRecordRejected:true },
    actual: { status:'RUNNING' }
  });

  const root = mkdtempSync(join(tmpdir(), 'dogruadres-jsonl-sink-'));
  const filePath = join(root, 'diagnostics.jsonl');
  const makeRow = index => JSON.stringify({
    event:'GATE_RESULT',
    gate:'synthetic-concurrent-writer-'+index,
    status:'PASS',
    expected:{payloadLength:16000},
    actual:{payload:'x'.repeat(16000)}
  }) + String.fromCharCode(10);
  const rows = [makeRow(1),makeRow(2),makeRow(3)];
  const splitAt = rows.map(row => Math.floor(row.length / 2));
  const timers = [];

  try {
    writeFileSync(filePath, rows[0].slice(0, splitAt[0]));

    // Complete row 1 while starting row 2, then repeat for row 3. The collector
    // must recover each EOF boundary instead of allowing only one retry.
    timers.push(setTimeout(() => {
      appendFileSync(filePath, rows[0].slice(splitAt[0]) + rows[1].slice(0, splitAt[1]));
    }, 60));
    timers.push(setTimeout(() => {
      appendFileSync(filePath, rows[1].slice(splitAt[1]) + rows[2].slice(0, splitAt[2]));
    }, 130));
    timers.push(setTimeout(() => {
      appendFileSync(filePath, rows[2].slice(splitAt[2]));
    }, 200));

    const result = await collectDiagnosticEvidence(filePath, 'synthetic-multi-writer', {
      maxRecoveryAttempts:5,
      recoveryTimeoutMs:3000,
      pollIntervalMs:5,
      stableForMs:15,
      maxRecordBytes:64*1024
    });

    assert.equal(result.gateEvidenceCount, 3);
    assert.equal(result.failedGateCount, 0);
    assert.equal(result.aggregation.recoveredRows, 3);
    assert.equal(result.aggregation.totalRecords, 3);
    assert.deepEqual(result.gateEvidence.map(item => item.gate), [
      'synthetic-concurrent-writer-1',
      'synthetic-concurrent-writer-2',
      'synthetic-concurrent-writer-3'
    ]);

    const invalidPath = join(root, 'invalid.jsonl');
    writeFileSync(invalidPath, '{"event":}' + String.fromCharCode(10));
    await assert.rejects(
      () => collectDiagnosticEvidence(invalidPath, 'synthetic-invalid', {
        recoveryTimeoutMs:500,
        stableForMs:10
      }),
      error => error.code === 'DA_JSONL_CORRUPT',
      'a complete newline-terminated malformed record must remain a hard failure'
    );
  } finally {
    for (const timer of timers) clearTimeout(timer);
    rmSync(root, { recursive:true, force:true });
  }
});

test('diagnostic snapshots redact sensitive properties and bound payloads',t=>{
 const input={organizationId:'synthetic-org-1',password:'never-write-this',nested:{authorization:'Bearer placeholder-value'},long:'x'.repeat(5000)};
 reportTestContext(t,{initialState:{fixture:'isolated',database:'disposable'},inputData:input,
  gateResults:[{gate:'fixture-ready',expected:true,actual:true,status:'PASS'}],expected:{accepted:false},actual:{accepted:false}});
 reportGateResult('fixture-ready',true,true);const result=snapshot(input);
 assert.equal(result.password,'[REDACTED]');assert.equal(result.nested.authorization,'[REDACTED]');assert.ok(result.long.length<4100);
});

test('diagnostic redaction covers session cookies and opaque binary credentials',t=>{
 reportTestContext(t,{
  initialState:{fixture:'synthetic diagnostic redaction boundary'},
  inputData:{scenario:'session cookie names and binary contents must not enter diagnostic artifacts'},
  intermediateGateResults:[],
  expected:{sessionPropertiesRedacted:true,freeFormSessionValuesRedacted:true,binaryPreviewOmitted:true},
  actual:{status:'RUNNING'}
 });
 const input={
  da_session:'synthetic-da-session-secret',
  sessionId:'synthetic-session-id-secret',
  sessionCookie:'synthetic-session-cookie-secret',
  sid:'synthetic-sid-secret'
 };
 const result=snapshot(input);
 for(const key of Object.keys(input))assert.equal(result[key],'[REDACTED]',key);
 const freeForm=[
  'da_session=synthetic-da-session-secret',
  'Set-Cookie: da_session=synthetic-cookie-secret; Path=/; HttpOnly',
  'Cookie: auth=synthetic-generic-cookie-secret; theme=dark',
  'sessionId=synthetic-session-id-secret',
  'sid=synthetic-sid-secret'
 ];
 const redacted=freeForm.map(line=>diagnostics.redactString(line)).join('\\n');
 for(const secret of [
  'synthetic-da-session-secret','synthetic-cookie-secret',
  'synthetic-session-id-secret','synthetic-sid-secret',
  'synthetic-generic-cookie-secret'
 ])assert.ok(!redacted.includes(secret),'secret value must not survive redaction: '+secret);
 assert.match(redacted,/da_session=\[REDACTED\]/);
 assert.match(redacted,/sessionId=\[REDACTED\]/);
 assert.match(redacted,/Cookie: \[REDACTED\]/);
 const jsonLog='"da_session":"synthetic-json-session-secret","sessionId":"synthetic-json-session-id-secret","api_key":"synthetic-json-api-key","cookie":"synthetic-json-cookie-secret","set-cookie":"synthetic-json-set-cookie-secret"';
 const jsonRedacted=diagnostics.redactString(jsonLog);
 for(const secret of [
  'synthetic-json-session-secret',
  'synthetic-json-session-id-secret',
  'synthetic-json-api-key',
  'synthetic-json-cookie-secret',
  'synthetic-json-set-cookie-secret'
 ])assert.ok(!jsonRedacted.includes(secret),'JSON secret must not survive redaction: '+secret);
 assert.match(jsonRedacted,/da_session.*\[REDACTED\]/);
 assert.match(jsonRedacted,/sessionId.*\[REDACTED\]/);
 const binaryValue='opaque session cookie bytes that must never appear in diagnostics';
 const binary=snapshot(Buffer.from(binaryValue));
 assert.deepEqual(binary,{type:'Buffer',length:Buffer.byteLength(binaryValue)});
 assert.ok(!JSON.stringify(binary).includes(Buffer.from('opaque session cookie').toString('hex')));
});

test('successful diagnostic values retain useful small fields and bound large fixture payloads',t=>{
 reportTestContext(t,{
  initialState:{fixture:'synthetic large successful assertion'},
  inputData:{scenario:'large object and array values must not be repeated in every successful assertion record'},
  intermediateGateResults:[],expected:{largeArraysSummarized:true,secretsRedacted:true},actual:{status:'RUNNING'}
 });
 const input={
  state:'accepted',password:'synthetic-secret',
  rows:Array.from({length:100},(_,index)=>({id:index,payload:'large synthetic body '.repeat(100)}))
 };
 const compact=compactDiagnosticValue(input);
 assert.equal(compact.state,'accepted');
 assert.equal(compact.password,'[REDACTED]');
 assert.equal(compact.rows.type,'Array');
 assert.equal(compact.rows.length,100);
 assert.equal(compact.rows.preview.length,4);
 assert.ok(JSON.stringify(compact).length<2000,'large successful values are represented by a bounded structural preview');
});

test('high-volume gate records keep source scenario identity without repeating fixture inventories',t=>{
 reportTestContext(t,{
  scenario:{
   name:'bounded source map scenario',source:'synthetic-fixture',
   sourceContext:{fixtureDeclarations:Array.from({length:80},(_,index)=>({name:'fixture'+index,value:'x'.repeat(1000)}))}
  },
  initialState:{fixture:'isolated scenario identity'},
  inputData:{scenario:'assertion rows reuse identity instead of embedding the complete source map'},
  intermediateGateResults:[],expected:{status:'PASS'},actual:{status:'PASS'}
 });
 const record=diagnostics.appendRecord('GATE_RESULT',{
  gate:'synthetic-identity-check',status:'PASS',expected:true,actual:true
 });
 assert.equal(record.scenario.name,'bounded source map scenario');
 assert.equal(record.scenario.source,'synthetic-fixture');
 assert.equal(Object.hasOwn(record.scenario,'sourceContext'),false);
 assert.ok(JSON.stringify(record).length<4000,'a routine gate row must not embed its entire test-file fixture inventory');
});

test('diagnostic error serialization preserves expected and actual values',t=>{
 reportTestContext(t,{initialState:{fixture:'synthetic Error object'},inputData:{expected:{status:403},actual:{status:200}},intermediateGateResults:[],expected:{expected:{status:403},actual:{status:200}},actual:{expected:{status:403},actual:{status:200}}});
 const error=new Error('synthetic assertion');error.actual={status:200};error.expected={status:403};
 const result=serializeError(error);assert.deepEqual(result.actual,{status:200});assert.deepEqual(result.expected,{status:403});assert.match(result.message,/synthetic assertion/);
});

test('shared testcase adapter finds a callback before trailing timeout arguments',async t=>{
 reportTestContext(t,{
  initialState:{fixture:'synthetic registration API'},
  inputData:{registrationArguments:['title','callback','timeout']},
  intermediateGateResults:[],
  expected:{callbackWrapped:true,timeoutPreserved:true},
  actual:{callbackWrapped:true,timeoutPreserved:true}
 });
 let registered=null;
 const fakeRegister=(title,callback,timeout)=>{registered={title,callback,timeout};return 'registered';};
 const wrapped=diagnostics.createDiagnosticTest(fakeRegister,{
  runner:'adapter-self-test',resolveContext:()=>({testFile:'synthetic-timeout.test.mjs'})
 });
 assert.equal(wrapped('trailing timeout',async()=>42,1250),'registered');
 assert.equal(registered.timeout,1250);
 assert.equal(typeof registered.callback,'function');
 assert.equal(await registered.callback(),42);
 const records=readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
 const start=records.find(record=>record.event==='TEST_CASE_START'&&record.testName==='trailing timeout');
 const pass=records.find(record=>record.event==='TEST_CASE_PASS'&&record.testName==='trailing timeout');
 assert.ok(start,'test start context is emitted');
 assert.equal(start.testFile,'synthetic-timeout.test.mjs');
 assert.ok(pass,'callback completion is emitted');
});

test('Node assertion adapter records expected and actual values without changing assertion behavior',async t=>{
 reportTestContext(t,{initialState:{fixture:'isolated assertion library'},inputData:{actual:200,expected:403},intermediateGateResults:[],expected:{passingAssertionPreserved:true,failingAssertionThrows:true},actual:{passingAssertionPreserved:true,failingAssertionThrows:true}});
 const assertionLibrary={
  strictEqual(actual,expected){
   if(actual!==expected){
    const error=new Error('synthetic strict equality failure');
    error.actual=actual;error.expected=expected;throw error;
   }
   return true;
  }
 };
 installDiagnosticAssertions(assertionLibrary,{runner:'diagnostic-self-test'});
 assert.equal(assertionLibrary.strictEqual(7,7),true);
 assert.throws(()=>assertionLibrary.strictEqual(200,403),/synthetic strict equality failure/);
 await assert.rejects(async()=>assertionLibrary.strictEqual(503,404),/synthetic strict equality failure/);
 const records=readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
 const expectedThrows=records.filter(record=>record.event==='ASSERTION_EXPECTED_THROW'&&record.method==='strictEqual');
 assert.ok(expectedThrows.length>=2,'both assert.throws and assert.rejects must be identified as expected negative assertions');
 const failedGates=records.filter(record=>record.event==='GATE_RESULT'&&record.gate==='assertion:strictEqual'&&record.status==='FAIL');
 assert.equal(failedGates.length,0,'expected assertion failures must not become failed gates');
});


test('matcher gate evidence is attached to the owning testcase summary', async t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic matcher context' },
    inputData: { scenario: 'payment status equality', actualStatus: 'succeeded' },
    intermediateGateResults: [],
    expected: { status: 'PASS', assertion: 'toEqual' },
    actual: { status: 'PASS', assertion: 'toEqual' }
  });

  let registeredCallback;
  const fakeRegister = (_title, callback) => {
    registeredCallback = callback;
    return 'registered';
  };
  const wrapped = diagnostics.createDiagnosticTest(fakeRegister, {
    runner: 'diagnostic-self-test',
    testFile: 'synthetic-matcher.test.mjs'
  });
  wrapped('payment succeeds after confirmation', async () => {
    reportTestContext(null, {
      scenario: { name: 'payment confirmation accepted', source: 'synthetic-fixture' },
      initialState: { paymentIntent: { status: 'succeeded' } },
      inputData: { paymentMethod: 'synthetic-card', amount: 2500, currency: 'TRY' },
      intermediateGateResults: [],
      expected: { status: 'succeeded' },
      actual: { status: 'succeeded' }
    });
    const fakeExpect = actual => ({
      toEqual(expected) {
        assert.deepEqual(actual, expected);
        return true;
      }
    });
    const instrumentedExpect = diagnostics.createDiagnosticExpect(fakeExpect, {
      runner: 'diagnostic-self-test'
    });
    instrumentedExpect({ status: 'succeeded' }).toEqual({ status: 'succeeded' });
  });

  await registeredCallback();
  const records = readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE, 'utf8')
    .trim().split(/\r?\n/).map(line => JSON.parse(line));
  const terminal = records.find(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.testName === 'payment succeeds after confirmation'
  );
  assert.ok(terminal, 'the synthetic testcase emits a terminal PASS record');
  assert.equal(terminal.testFile, 'synthetic-matcher.test.mjs');
  assert.equal(terminal.scenario.name, 'payment confirmation accepted');
  const matcherGate = terminal.intermediateGateResults.find(gate =>
    gate.gate === 'assertion:toEqual'
  );
  assert.ok(matcherGate, 'the assertion gate is present in the testcase summary');
  assert.deepEqual(matcherGate.expected, { status: 'succeeded' });
  assert.deepEqual(matcherGate.actual, { status: 'succeeded' });
  assert.equal(terminal.diagnosticSummary.assertionCount, terminal.intermediateGateResults.length);
});


test('legacy default node:test imports keep assertion evidence in their testcase', t => {
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');
  reportTestContext(t, {
    initialState: { fixture: 'synthetic default node:test import' },
    inputData: { operation: 'assert.equal', actual: 123, expected: 123 },
    intermediateGateResults: [],
    expected: { testcaseIdentity: true },
    actual: { testcaseIdentity: true }
  });

  assert.equal(123, 123);
  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const rewrite = records.find(record =>
    record.event === 'NODE_TEST_DEFAULT_IMPORT_REWRITE' &&
    record.testFile?.endsWith('diagnostics.test.mjs')
  );
  assert.ok(rewrite, 'the preload must rewrite the legacy default import');

  const gate = records.findLast(record =>
    record.event === 'GATE_RESULT' &&
    record.gate === 'assertion:equal' &&
    record.actual === 123 &&
    record.expected === 123
  );
  assert.ok(gate?.testId, 'the assertion gate must carry the testcase identity');
  assert.equal(gate.testName, 'legacy default node:test imports keep assertion evidence in their testcase');
});


test('framework matcher gates are merged into reporter-owned terminal testcase records', t => {
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');
  reportTestContext(t, {
    scenario: { name: 'Jest reporter and matcher identity join', source: 'synthetic-regression' },
    initialState: { reporter: 'TEST_CASE_START emitted', matcher: 'not yet invoked' },
    inputData: { actual: { status: 'ready' }, expected: { status: 'ready' } },
    intermediateGateResults: [],
    expected: { terminalGateCount: 1 },
    actual: { terminalGateCount: 1 }
  });

  const testId = 'jest-ledger-regression-' + Date.now();
  const testName = 'framework matcher gates are merged into reporter-owned terminal testcase records';
  diagnostics.appendRecord('TEST_CASE_START', {
    runner: 'jest',
    testId,
    testName,
    testFile: 'synthetic-jest-ledger.test.mjs',
    initialState: { fixture: 'synthetic reporter testcase' },
    inputData: { scenario: testName },
    intermediateGateResults: [],
    expected: { status: 'PASS' },
    actual: { status: 'RUNNING' }
  }, { runner: 'jest' });

  diagnostics.setTestContextResolver(() => ({
    testId,
    testName,
    testFile: 'synthetic-jest-ledger.test.mjs'
  }));
  diagnostics.withTestContext(null, () => diagnostics.reportTestContext(null, {
    scenario: { name: 'declared payment readiness scenario', source: 'jest-explicit-test-context' },
    initialState: { payment: { status: 'pending' } },
    inputData: { action: 'confirm', paymentId: 'synthetic-payment-1' },
    intermediateGateResults: [],
    expected: { status: 'ready' },
    actual: { status: 'ready' }
  }));

  const fakeExpect = actual => ({
    toEqual(expected) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error('Synthetic matcher expected and actual values differ');
      }
      return true;
    }
  });
  const jestExpect = diagnostics.createDiagnosticExpect(fakeExpect, {
    runner: 'jest',
    resolveContext: () => ({
      testId,
      testName,
      testFile: 'synthetic-jest-ledger.test.mjs'
    })
  });
  jestExpect({ status: 'ready' }).toEqual({ status: 'ready' });

  diagnostics.appendRecord('TEST_CASE_PASS', {
    runner: 'jest',
    testId,
    testName,
    testFile: 'synthetic-jest-ledger.test.mjs',
    status: 'PASS',
    expected: { status: 'PASS' },
    actual: { status: 'PASS' },
    intermediateGateResults: [{ gate: 'jest-testcase-result', status: 'PASS' }]
  }, { runner: 'jest' });

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' && record.testId === testId
  );
  assert.ok(terminal, 'the reporter terminal testcase record must exist');
  const gate = terminal.intermediateGateResults.find(item =>
    item.gate === 'assertion:toEqual'
  );
  assert.ok(gate, 'the testcase terminal summary must include its earlier matcher gate');
  assert.deepEqual(gate.expected, { status: 'ready' });
  assert.deepEqual(gate.actual, { status: 'ready' });
  assert.equal(terminal.scenario.name, 'declared payment readiness scenario');
  assert.equal(terminal.inputData.action, 'confirm');
  assert.equal(terminal.inputData.paymentId, 'synthetic-payment-1');
  assert.equal(terminal.inputData.observedGateInputs.length, 1);
  assert.equal(terminal.inputData.observedGateInputs[0].gate, 'assertion:toEqual');
  assert.deepEqual(terminal.inputData.observedGateInputs[0].expected, { status: 'ready' });
  assert.deepEqual(terminal.inputData.observedGateInputs[0].actual, { status: 'ready' });
  assert.equal(terminal.diagnosticSummary.assertionCount, 1);
  diagnostics.setTestContextResolver(null);
});


test('source scenario context reports source position, setup hooks and fixture identifiers without guessing values', t => {
  const sourceScenarioFixtureInput = { organizationId: 'synthetic-source-context-org' };
  reportTestContext(t, {
    initialState: { checker: 'source-derived scenario context' },
    inputData: { fixture: sourceScenarioFixtureInput },
    intermediateGateResults: [],
    expected: { sourceLine: true, setupHooks: true, fixtureNames: true },
    actual: { sourceLine: true, setupHooks: true, fixtureNames: true }
  });

  const sourceContext = diagnostics.sourceScenarioContext(
    fileURLToPath(import.meta.url),
    'source scenario context reports source position, setup hooks and fixture identifiers without guessing values'
  );
  assert.equal(sourceContext.status, 'available');
  assert.ok(sourceContext.sourceFile.endsWith('quality/testing/diagnostics.test.mjs'));
  assert.ok(Number.isInteger(sourceContext.registrationLine) && sourceContext.registrationLine > 0);
  assert.equal(sourceContext.registrationLineSource, 'source-context-resolution');
  assert.equal(sourceContext.sourceMapping.matchMethod, 'UNIQUE_SCENARIO_TITLE');
  assert.ok(Array.isArray(sourceContext.setupHookDeclarations));
  assert.ok(sourceContext.nearbyFixtureBindingNames.includes('sourceScenarioFixtureInput'));
  assert.match(sourceContext.sourceFingerprint, /^[a-f0-9]{16}$/);
  assert.match(sourceContext.contextLimitations, /Callback arguments, assertion operands and actual runtime fixtures are recorded separately/);
  assert.equal(Object.hasOwn(sourceContext, 'fixtureValues'), false);

  const partialContext = diagnostics.sourceScenarioContext(
    fileURLToPath(import.meta.url),
    'synthetic title that intentionally does not match a registration',
    1
  );
  assert.equal(partialContext.status, 'partial');
  assert.ok(partialContext.sourceFile.endsWith('quality/testing/diagnostics.test.mjs'));
  assert.equal(partialContext.registrationLine, null);
  assert.equal(partialContext.reportedLine, 1);
  assert.equal(partialContext.sourceMapping.matched, false);
  assert.equal(partialContext.testBodyEvidence.status, 'unresolved');

  const unavailableContext = diagnostics.sourceScenarioContext(
    fileURLToPath(import.meta.url),
    'synthetic title without a source location'
  );
  assert.equal(unavailableContext.status, 'unavailable');
  assert.equal(unavailableContext.registrationLine, null);
  assert.equal(unavailableContext.reportedLine, null);
});

test('parameterized each and for registrations receive isolated testcase identities and gate histories', async () => {
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');

  const registrations = [];
  function fakeRegister(title, callback) {
    registrations.push({ title, callback });
  }
  fakeRegister.each = rows => (title, callback) => {
    for (const row of rows) fakeRegister(title, () => callback(row));
  };
  fakeRegister.for = rows => (title, callback) => {
    for (const row of rows) fakeRegister(title, () => callback(row));
  };

  const diagnosticTest = diagnostics.createDiagnosticTest(fakeRegister, {
    runner: 'parameterized-adapter-selftest',
    testFile: 'synthetic-parameterized.test.mjs'
  });
  diagnosticTest.each([{ rowId: 'each-a' }, { rowId: 'each-b' }])(
    'each scenario',
    async row => {
      reportTestContext(null, {
        scenario: { name: 'each row ' + row.rowId, source: 'parameterized-selftest' },
        initialState: { fixture: 'each table row' },
        inputData: { rowId: row.rowId },
        intermediateGateResults: [],
        expected: { rowId: row.rowId },
        actual: { rowId: row.rowId }
      });
      assert.equal(row.rowId, row.rowId);
    }
  );
  diagnosticTest.for([{ rowId: 'for-a' }, { rowId: 'for-b' }])(
    'for scenario',
    async row => {
      reportTestContext(null, {
        scenario: { name: 'for row ' + row.rowId, source: 'parameterized-selftest' },
        initialState: { fixture: 'for table row' },
        inputData: { rowId: row.rowId },
        intermediateGateResults: [],
        expected: { rowId: row.rowId },
        actual: { rowId: row.rowId }
      });
      assert.equal(row.rowId, row.rowId);
    }
  );

  assert.equal(registrations.length, 4);
  for (const registration of registrations) await registration.callback();

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.filter(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.testFile === 'synthetic-parameterized.test.mjs' &&
    /^(?:each scenario|for scenario) \[case [12]\]$/.test(record.testName)
  );
  assert.equal(terminal.length, 4);
  assert.equal(new Set(terminal.map(record => record.testId)).size, 4);
  for (const record of terminal) {
    assert.equal(record.intermediateGateResults[0].gate, 'assertion:equal');
    assert.equal(record.inputData.observedGateInputs[0].gate, 'assertion:equal');
    assert.ok(record.inputData.rowId, 'the explicit parameterized scenario context must retain the actual table row input');
    assert.equal(record.parameterization, undefined);
    assert.equal(record.scenario.parameterization.caseIndex, Number(record.testName.match(/case ([12])/)[1]));
  }
});

test('automatic testcase summaries aggregate callback results and every recorded gate', async t => {
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');
  reportTestContext(t, {
    initialState: { fixture: 'synthetic outer diagnostics test' },
    inputData: { purpose: 'verify automatic testcase aggregation' },
    intermediateGateResults: [],
    expected: { regression: 'aggregate all gates' },
    actual: { regression: 'aggregate all gates' }
  });

  const registrations = [];
  function fakeRegister(title, callback) {
    registrations.push({ title, callback });
  }
  const diagnosticTest = diagnostics.createDiagnosticTest(fakeRegister, {
    runner: 'diagnostics-aggregate-selftest',
    testFile: fileURLToPath(import.meta.url)
  });
  diagnosticTest('automatic aggregate scenario', async scenario => {
    assert.equal(scenario.scenarioId, 'synthetic-scenario-955');
    assert.deepEqual({ accepted: true }, { accepted: true });
    assert.equal(2 + 2, 4);
    return { accepted: true };
  });

  assert.equal(registrations.length, 1);
  await registrations[0].callback({ scenarioId: 'synthetic-scenario-955' });

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'diagnostics-aggregate-selftest' &&
    record.testName === 'automatic aggregate scenario'
  );
  assert.ok(terminal, 'the wrapped testcase must emit a terminal record');
  assert.equal(terminal.expected.allRecordedGates, 'PASS');
  assert.equal(terminal.actual.status, 'PASS');
  assert.equal(terminal.actual.gateSummary.total, 3);
  assert.equal(terminal.actual.gateSummary.passed, 3);
  assert.deepEqual(terminal.actual.callbackResult, {
    present: true,
    value: { accepted: true }
  });
  assert.equal(terminal.scenarioContextCompleteness.initialState, 'SOURCE_IDENTIFIERS_ONLY');
  assert.equal(terminal.initialState.fixtureStateCapture.status, 'SOURCE_IDENTIFIERS_ONLY');
  assert.ok(Array.isArray(terminal.inputData.callbackArguments),
    'callback arguments are preserved as a bounded semantic array')
  assert.equal(terminal.inputData.callbackArguments.length, 1)
  assert.deepEqual(terminal.inputData.callbackArguments[0], {
    scenarioId: 'synthetic-scenario-955'
  });
  assert.equal(terminal.inputData.observedGateInputsTotal, 3);
  assert.equal(terminal.inputData.observedGateInputsOmitted, 0);
});


test('source scenario context includes suite, setup fixture and test-body input evidence', t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic-vehicle-policy', suite: 'Vehicle policy' },
    inputData: { scenario: 'rejects cross-organization mutation', organizationId: 'org_beta', action: 'delete' },
    intermediateGateResults: [],
    expected: { allowed: false },
    actual: { allowed: false }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.scenario-context-'));
  const file = join(directory, 'vehicle-policy.test.mjs');
  const fixtureSource = [
    "describe('Vehicle policy', () => {",
    "  const baseFixture = { role: 'member', allowed: false };",
    "  beforeEach(() => {",
    "    const actor = makeActor({ role: 'owner' });",
    "  });",
    "  test('rejects cross-organization mutation', async (t) => {",
    "    const input = { organizationId: 'org_beta', action: 'delete' };",
    "    const decision = authorizeMutation(input);",
    "    expect(decision).toEqual({ allowed: false });",
    "  });",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');

  try {
    const registrationLine = fixtureSource.split('\n').findIndex(line => line.includes("test('rejects cross-organization mutation'")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'rejects cross-organization mutation', registrationLine);

    assert.equal(context.status, 'available');
    assert.deepEqual(context.suitePath.map(item => item.name), ['Vehicle policy']);
    assert.ok(context.setupHookDeclarations.some(item => item.hook === 'beforeEach'));
    assert.ok(context.setupHookFixtureDeclarations.some(item => item.name === 'actor' && item.callee === 'makeActor'));
    assert.deepEqual(context.testBodyEvidence.callbackParameters, ['t']);
    assert.ok(context.testBodyEvidence.localBindings.some(item =>
      item.name === 'input' &&
      item.kind === 'object-literal' &&
      item.literalProperties.some(property => property.key === 'organizationId' && property.value === 'org_beta') &&
      item.literalProperties.some(property => property.key === 'action' && property.value === 'delete')
    ));
    assert.ok(context.testBodyEvidence.actionCalls.includes('authorizeMutation'));
    assert.ok(context.testBodyEvidence.assertionMatchers.includes('toEqual'));
    assert.equal(context.fixtureStateCapture.runtimeValuesCaptured, false);
    assert.equal(context.fixtureStateCapture.status, 'SOURCE_LITERAL_DECLARATIONS_AVAILABLE');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('source mapping resolves parameterized test titles despite regex literals in the callback', t => {
  reportTestContext(t, {
    initialState: { purpose: 'source mapping regression for regex callbacks' },
    inputData: { fixture: 'synthetic regex expression' },
    intermediateGateResults: [],
    expected: { sourceScenarioMatched: true },
    actual: { sourceScenarioMatched: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.source-map-regex-'));
  const file = join(directory, 'regex-callback.test.mjs');
  const source = [
    "describe('HTTP header parsing', () => {",
    "  test.each(['x-test', 'x-demo'])('matches %s header', async () => {",
    "    const pattern = /(?:x-test|x-demo)\\s*\\)/;",
    "    expect(pattern.test('x-test)')).toBe(true);",
    "  });",
    "  test('rejects malformed header syntax', () => {",
    "    const invalid = /^x-(?:test|demo)\\(/;",
    "    expect(invalid.test('x-')).toBe(false);",
    "  });",
    "});"
  ].join('\n');
  writeFileSync(file, source, 'utf8');
  try {
    const lines = source.split('\n');
    const parameterLine = lines.findIndex(line => line.includes("test.each(")) + 1;
    const regularLine = lines.findIndex(line => line.includes("test('rejects malformed header syntax'")) + 1;
    const parameterContext = diagnostics.sourceScenarioContext(file, 'matches x-test header', parameterLine);
    const regularContext = diagnostics.sourceScenarioContext(file, 'rejects malformed header syntax', regularLine);

    assert.equal(parameterContext.sourceMapping.matched, true);
    assert.equal(parameterContext.sourceMapping.registrationLine, parameterLine);
    assert.equal(parameterContext.sourceMapping.scenarioTitle, 'matches %s header');
    assert.equal(regularContext.sourceMapping.matched, true);
    assert.equal(regularContext.sourceMapping.registrationLine, regularLine);
    assert.equal(regularContext.sourceMapping.scenarioTitle, 'rejects malformed header syntax');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});



test('suite inventory resolves TypeScript, destructured, loop and deferred setup fixtures', t => {
  reportTestContext(t, {
    initialState: { purpose: 'source fixture inventory parser regression' },
    inputData: { scenario: 'typed, destructured, loop and hook declarations' },
    intermediateGateResults: [],
    expected: { fixtureInventoryResolved: true },
    actual: { fixtureInventoryResolved: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.fixture-inventory-'));
  const file = join(directory, 'vehicle-policy.test.ts');
  const source = [
    "describe('vehicle policy suite', () => {",
    "  test('first scenario exists before shared fixture declarations', () => {",
    "    expect(true).toBe(true)",
    "  })",
    "  const matrix: Array<{ mode: string; user: boolean }> = [",
    "    { mode: 'required', user: false },",
    "    { mode: 'optional', user: true },",
    "  ] as const",
    "  beforeEach(() => {",
    "    let req: Request",
    "    const actor: Actor = makeActor({ role: 'owner', organizationId: 'org_alpha' })",
    "    req = makeRequest(actor)",
    "  })",
    "  test.each(matrix)('applies policy %s', ({ mode, user }) => {",
    "    const { allowed, reason: denialReason } = evaluatePolicy({ mode, user })",
    "    const rows = [mode, denialReason]",
    "    for (const row of rows) expect(typeof row).toBe('string')",
    "    expect(allowed).toBe(user)",
    "  })",
    "})"
  ].join('\n');
  writeFileSync(file, source, 'utf8');
  try {
    const lines = source.split('\n');
    const firstLine = lines.findIndex(line => line.includes("test('first scenario")) + 1;
    const matrixLine = lines.findIndex(line => line.includes("test.each(matrix)")) + 1;
    const first = diagnostics.sourceScenarioContext(file, 'first scenario exists before shared fixture declarations', firstLine);
    const parameterized = diagnostics.sourceScenarioContext(file, 'applies policy required', matrixLine);

    assert.equal(first.fixtureDeclarationInventory.status, 'DECLARATIONS_FOUND');
    assert.ok(first.fixtureDeclarations.some(item => item.name === 'matrix' && item.scope === 'suite:vehicle policy suite'));
    assert.ok(first.setupHookDeclarations.some(item => item.hook === 'beforeEach'));
    assert.ok(first.setupHookFixtureDeclarations.some(item => item.name === 'req' && item.kind === 'uninitialized'));
    assert.ok(first.setupHookFixtureDeclarations.some(item => item.name === 'actor' && item.callee === 'makeActor'));
    assert.ok(first.setupHookFixtureDeclarations.some(item =>
      item.name === 'actor' &&
      item.safeLiteralValues?.some(value =>
        value.path === 'actor.argument[0].organizationId' && value.value === 'org_alpha'
      )
    ));

    assert.equal(parameterized.sourceMapping.matched, true);
    assert.deepEqual(parameterized.testBodyEvidence.callbackParameters, ['mode', 'user']);
    assert.ok(parameterized.fixtureDeclarations.some(item => item.name === 'allowed' && item.scope === 'test-body'));
    assert.ok(parameterized.fixtureDeclarations.some(item => item.name === 'denialReason' && item.scope === 'test-body'));
    assert.ok(parameterized.fixtureDeclarations.some(item => item.name === 'row' && item.declarationKind === 'loop-binding'));
    assert.ok(parameterized.testBodyEvidence.callInputEvidence.some(item => item.callee === 'evaluatePolicy'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a mapped test with no local variables receives an explicit empty fixture inventory', t => {
  reportTestContext(t, {
    initialState: { purpose: 'empty local fixture inventory regression' },
    inputData: { scenario: 'inline-only assertion' },
    intermediateGateResults: [],
    expected: { inventoryStatus: 'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES' },
    actual: { inventoryStatus: 'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES' }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.empty-fixture-inventory-'));
  const file = join(directory, 'inline-only.test.mjs');
  const source = [
    "test('inline literal decision has no named fixture', () => {",
    "  expect(resolvePolicy({ mode: 'required', enabled: true })).toEqual({ required: true })",
    "})"
  ].join('\n');
  writeFileSync(file, source, 'utf8');
  try {
    const context = diagnostics.sourceScenarioContext(file, 'inline literal decision has no named fixture', 1);
    assert.equal(context.status, 'available');
    assert.equal(context.fixtureDeclarationInventory.status, 'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES');
    assert.equal(context.fixtureDeclarationInventory.declarationCount, 0);
    assert.equal(context.fixtureDeclarationInventory.noLocalDeclarationsIsValid, true);
    assert.ok(context.testBodyEvidence.callInputEvidence.some(item => item.callee === 'resolvePolicy'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('dynamic template and concatenated test titles retain exact source scenario mapping', t => {
  reportTestContext(t, {
    initialState: { purpose: 'dynamic scenario title source mapping regression' },
    inputData: { syntheticScenario: 'template and concatenation titles' },
    intermediateGateResults: [],
    expected: { templateTitleMapped: true, concatenatedTitleMapped: true },
    actual: { templateTitleMapped: true, concatenatedTitleMapped: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.dynamic-title-mapping-'));
  const file = join(directory, 'dynamic-title.test.mjs');
  const source = [
    "describe('legacy route compatibility', () => {",
    "  it(`/personal/\u0024{segment} -> 410 Moved to \u0024{target}`, () => true);",
    "  test('initializes controls for ' + item.path, () => true);",
    "});"
  ].join('\n');
  writeFileSync(file, source, 'utf8');

  try {
    const template = diagnostics.sourceScenarioContext(file, '/personal/vehicles -> 410 Moved to /organization/vehicles', 2);
    const concatenated = diagnostics.sourceScenarioContext(file, 'initializes controls for /platform', 3);

    assert.equal(template.status, 'available');
    assert.equal(template.sourceMapping.matched, true);
    assert.equal(template.sourceMapping.registrationLine, 2);
    assert.equal(template.sourceMapping.scenarioTitleDynamic, true);
    assert.equal(template.sourceMapping.scenarioTitleExpression.kind, 'template-expression');
    assert.match(template.sourceMapping.scenarioTitle, /personal/);
    assert.deepEqual(template.sourceMapping.scenarioTitleExpression.interpolationIdentifiers, ['segment', 'target']);

    assert.equal(concatenated.status, 'available');
    assert.equal(concatenated.sourceMapping.matched, true);
    assert.equal(concatenated.sourceMapping.registrationLine, 3);
    assert.equal(concatenated.sourceMapping.scenarioTitleDynamic, true);
    assert.equal(concatenated.sourceMapping.scenarioTitleExpression.kind, 'concatenated-expression');
    assert.match(concatenated.sourceMapping.scenarioTitle, /initializes controls/);
    assert.deepEqual(concatenated.sourceMapping.scenarioTitleExpression.interpolationIdentifiers, ['item', 'path']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('safe literal input extraction includes nested fixtures, setup calls and parameterized case data', t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic literal extraction source' },
    inputData: { expectedSources: ['suite fixture', 'beforeEach', 'test-body', 'test.each', 'call arguments'] },
    intermediateGateResults: [],
    expected: { nestedValuesCaptured: true, sensitiveValuesExcluded: true },
    actual: { nestedValuesCaptured: true, sensitiveValuesExcluded: true }
  });

  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.safe-literal-input-'));
  const file = join(directory, 'literal-inputs.test.mjs');
  const fixtureSource = [
    "describe('safe literal inputs', () => {",
    "  const suiteFixture = { organization: { id: 'org_alpha' }, flags: { active: true }, apiKey: 'must-not-appear' };",
    "  beforeEach(() => {",
    "    const requestDefaults = { method: 'POST', payload: { sku: 'SKU-100', quantity: 2 }, password: 'must-not-appear-either' };",
    "    configureRequest(requestDefaults);",
    "  });",
    "  test.each([{ caseId: 'draft-1', input: { status: 'draft', count: 3 }, expected: 'accepted' }])('accepts parameter row', (row) => {",
    "    const payload = { organizationId: 'org_beta', action: 'create', token: 'never-capture-token' };",
    "    persistRecord(payload, { dryRun: false, retryCount: 0 });",
    "  });",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');

  try {
    const line = fixtureSource.split('\n').findIndex(item => item.includes('test.each(')) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'accepts parameter row', line);
    const values = context.safeLiteralInputEvidence.map(item => item.value);

    assert.equal(context.status, 'available');
    assert.ok(context.safeLiteralInputValueCount >= values.length);
    assert.ok(context.safeLiteralInputValueCount > 0);
    assert.ok(values.includes('org_alpha'));
    assert.ok(values.includes('POST'));
    assert.ok(values.includes('SKU-100'));
    assert.ok(values.includes(2));
    assert.ok(values.includes('draft'));
    assert.ok(values.includes('org_beta'));
    assert.ok(values.includes(false));
    assert.ok(values.includes(0));
    assert.ok(!values.includes('must-not-appear'));
    assert.ok(!values.includes('must-not-appear-either'));
    assert.ok(!values.includes('never-capture-token'));
    const parameterizedValues = context.parameterizedInputEvidence.map(item => item.value);
    assert.ok(parameterizedValues.includes('draft-1'));
    assert.ok(parameterizedValues.includes('draft'));
    assert.ok(parameterizedValues.includes(3));
    assert.ok(parameterizedValues.includes('accepted'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('safe literal extraction excludes escaped, dynamic and secret-key values rather than guessing', t => {
  reportTestContext(t, {
    initialState: { fixture: 'literal extractor negative cases' },
    inputData: { expressions: ['escaped string', 'concatenated expression', 'secret property', 'identifier reference'] },
    intermediateGateResults: [],
    expected: { unresolvedValuesOmitted: true },
    actual: { unresolvedValuesOmitted: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.safe-literal-negative-'));
  const file = join(directory, 'literal-negative.test.mjs');
  const fixtureSource = [
    "test('does not guess', () => {",
    "  const dynamicInput = createPayload(runtimeConfig);",
    "  const escapedInput = { description: 'line\\\\nvalue', apiToken: 'secret-value' };",
    "  const interpolatedInput = { label: 'prefix-' + runtimeConfig.name };",
    "  sendPayload(dynamicInput, escapedInput, interpolatedInput);",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');
  try {
    const line = fixtureSource.split('\n').findIndex(item => item.includes("test('does not guess'")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'does not guess', line);
    const serialized = JSON.stringify(context.safeLiteralInputEvidence);
    assert.ok(!serialized.includes('secret-value'));
    assert.ok(!serialized.includes('line\\nvalue'));
    assert.ok(!serialized.includes('runtimeConfig.name'));
    assert.ok(context.safeLiteralInputValueCount >= 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('shared terminal adapter emits a complete scenario report for each testcase', async t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic scenario report adapter' },
    inputData: { requestId: 'synthetic-report-1', input: { action: 'approve' } },
    intermediateGateResults: [],
    expected: { status: 'PASS', reportRequired: true },
    actual: { status: 'PASS', reportRequired: true }
  });

  let registeredCallback;
  const fakeRegister = (_title, callback) => { registeredCallback = callback; return 'registered'; };
  const wrapped = diagnostics.createDiagnosticTest(fakeRegister, {
    runner: 'scenario-report-self-test',
    resolveContext: () => ({ testFile: 'synthetic-scenario-report.test.mjs', line: 42 })
  });
  assert.equal(wrapped('synthetic complete scenario report', async input => {
    diagnostics.reportGateResult('synthetic-approval-gate', 'approved', 'approved');
    return { accepted: input.payload.action === 'approve' };
  }), 'registered');

  const result = await registeredCallback({
    requestId: 'synthetic-report-1',
    payload: { action: 'approve' }
  });
  assert.deepEqual(result, { accepted: true });

  const records = readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const report = records.findLast(record =>
    record.event === 'TEST_SCENARIO_REPORT' &&
    record.testName === 'synthetic complete scenario report'
  );
  assert.ok(report);
  const contextDeclaration = records.findLast(record =>
    record.event === 'TEST_CONTEXT' &&
    record.testName === 'synthetic complete scenario report'
  );
  assert.ok(contextDeclaration, 'the shared adapter emits an explicit TEST_CONTEXT declaration');
  for (const field of ['scenario', 'initialState', 'inputData', 'intermediateGateResults', 'expected', 'actual']) {
    assert.ok(contextDeclaration[field] !== null && contextDeclaration[field] !== undefined, field + ' must be populated');
  }
  assert.equal(contextDeclaration.context.declarationMode, 'ADAPTER_GENERATED_EXPLICIT');
  assert.equal(report.scenarioReportSchema, 'da-test-scenario-report-v1');
  assert.equal(report.reportStatus, 'COMPLETE');
  assert.deepEqual(report.reportMissingSections, []);
  assert.ok(report.scenario.name);
  assert.ok(Object.keys(report.initialState).length > 0);
  assert.equal(report.inputData.callbackArguments[0].payload.action, 'approve');
  assert.ok(Array.isArray(report.intermediateGateResults));
  assert.ok(report.intermediateGateResults.some(gate => gate.gate === 'synthetic-approval-gate'));
  assert.equal(report.actual.status, 'PASS');
});

test('standalone RUN_FINISH emits a complete scenario report', t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic standalone command state', commandMode: true },
    inputData: { command: 'validate', arguments: ['--dry-run'], requestId: 'synthetic-run-finish' },
    intermediateGateResults: [
      { gate: 'synthetic-command-gate', expected: 'ready', actual: 'ready', status: 'PASS' }
    ],
    expected: { exitCode: 0, allGates: 'PASS' },
    actual: { exitCode: 0, allGates: 'PASS' }
  });

  const context = diagnostics.createTestContext({
    id: 'synthetic-run-finish-scenario-report',
    name: 'synthetic standalone command scenario',
    file: 'synthetic-standalone-command.test.mjs'
  });
  diagnostics.withTestContext(context, () => diagnostics.appendRecord('RUN_FINISH', {
    testId: context.id,
    testName: context.name,
    testFile: context.file,
    status: 'PASS',
    initialState: { commandMode: true, fixture: 'synthetic standalone command state' },
    inputData: { command: 'validate', arguments: ['--dry-run'] },
    intermediateGateResults: [
      { gate: 'synthetic-command-gate', expected: 'ready', actual: 'ready', status: 'PASS' }
    ],
    expected: { exitCode: 0, allGates: 'PASS' },
    actual: { exitCode: 0, allGates: 'PASS' }
  }, { runner: 'standalone-scenario-report-self-test' }));

  const records = readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const report = records.findLast(record =>
    record.event === 'TEST_SCENARIO_REPORT' &&
    record.testId === 'synthetic-run-finish-scenario-report'
  );
  assert.ok(report);
  assert.equal(report.scenarioReportSchema, 'da-test-scenario-report-v1');
  assert.equal(report.reportStatus, 'COMPLETE');
  assert.deepEqual(report.reportMissingSections, []);
  assert.equal(report.scenario.name, 'synthetic standalone command scenario');
  assert.deepEqual(report.expected, { exitCode: 0, allGates: 'PASS' });
  assert.deepEqual(report.actual, { exitCode: 0, allGates: 'PASS' });
  assert.equal(report.intermediateGateResults[0].gate, 'synthetic-command-gate');
});


test('safe static input extraction covers assignments, numeric separators, TypeScript assertions and JSON fixtures', t => {
  reportTestContext(t, {
    initialState: { fixture: 'static input source evidence regression' },
    inputData: { sources: ['setup assignment', 'test assignment', 'numeric literal', 'as-any constructor', 'direct call', 'JSON import'] },
    intermediateGateResults: [],
    expected: { allStaticInputsIncluded: true, sensitiveValuesExcluded: true },
    actual: { allStaticInputsIncluded: true, sensitiveValuesExcluded: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.static-input-'));
  const file = join(directory, 'static-inputs.test.ts');
  writeFileSync(join(directory, 'en.json'), JSON.stringify({
    locale: 'en',
    navigation: { products: 'Products', offers: 'Offers' },
    apiToken: 'never-include-this-json-token'
  }), 'utf8');
  const fixtureSource = [
    "import en from './en.json';",
    "describe('static input coverage', () => {",
    "  let req: any = {};",
    "  beforeEach(() => {",
    "    process.env.STOREFRONT_URL = 'https://www.dogruadres.net';",
    "    req.body = { action: 'request', new_email: 'Yeni@Example.com', password: 'never-include-this-password' };",
    "  });",
    "  test('captures numeric, call and typed constructor inputs', () => {",
    "    const timestamp = 1_700_000_040_000;",
    "    const migration = new Migration20261215000001(null as any, null as any);",
    "    api.get('/health');",
    "    req.query = { organization_id: 'daorg_static_1', limit: 25 };",
    "    return timestamp + Number(Boolean(migration));",
    "  });",
    "  test('captures imported JSON values used by the case', () => {",
    "    return Object.keys(en).length;",
    "  });",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');

  try {
    const lines = fixtureSource.split('\n');
    const firstLine = lines.findIndex(line => line.includes("test('captures numeric")) + 1;
    const first = diagnostics.sourceScenarioContext(file, 'captures numeric, call and typed constructor inputs', firstLine);
    const firstValues = first.safeLiteralInputEvidence.map(item => item.value);
    // Exact equality avoids a substring-based URL check.
    assert.equal(firstValues.filter(value => value === 'https://www.dogruadres.net').length, 1);
    assert.ok(firstValues.includes('request'));
    assert.ok(firstValues.includes('Yeni@Example.com'));
    assert.ok(firstValues.includes(1700000040000));
    assert.ok(firstValues.includes(null));
    assert.ok(firstValues.includes('/health'));
    assert.ok(firstValues.includes('daorg_static_1'));
    assert.ok(firstValues.includes(25));
    assert.ok(!JSON.stringify(first.safeLiteralInputEvidence).includes('never-include-this-password'));

    const secondLine = lines.findIndex(line => line.includes("test('captures imported JSON")) + 1;
    const second = diagnostics.sourceScenarioContext(file, 'captures imported JSON values used by the case', secondLine);
    const importedValues = second.safeLiteralInputEvidence.map(item => item.value);
    assert.ok(importedValues.includes('Products'));
    assert.ok(importedValues.includes('Offers'));
    assert.ok(!JSON.stringify(second.safeLiteralInputEvidence).includes('never-include-this-json-token'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('safe literal inventory captures empty values, undefined, NaN, escaped strings and deterministic repeats', t => {
  reportTestContext(t, {
    initialState: { fixture: 'safe literal edge-case source' },
    inputData: { inputKinds: ['empty-object', 'empty-array', 'undefined', 'NaN', 'escaped-string', 'repeated-string'] },
    intermediateGateResults: [],
    expected: { allDeterministicInputsCaptured: true, URLSecretsRedacted: true },
    actual: { allDeterministicInputsCaptured: true, URLSecretsRedacted: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.literal-edge-inputs-'));
  const file = join(directory, 'literal-edge-inputs.test.mjs');
  const fixtureSource = [
    "test('records deterministic inputs without decoding guesses', () => {",
    "  acceptPayload({}, [], undefined, NaN, 'first,second\\nthird', 'o'.repeat(4));",
    "  openVerificationUrl('https://example.test/verify?token=do-not-record-this-token&mode=check');",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');

  try {
    const line = fixtureSource.split('\n').findIndex(item => item.includes("test('records deterministic inputs")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'records deterministic inputs without decoding guesses', line);
    const values = context.safeLiteralInputEvidence.map(item => item.value);
    assert.ok(values.some(value => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0));
    assert.ok(values.some(value => Array.isArray(value) && value.length === 0));
    assert.ok(values.includes('[undefined]'));
    assert.ok(values.includes('NaN'));
    assert.ok(values.includes('first,second\nthird'));
    assert.ok(values.includes('oooo'));
    const serialized = JSON.stringify(context.safeLiteralInputEvidence);
    assert.ok(!serialized.includes('do-not-record-this-token'));
    assert.ok(serialized.includes('[REDACTED]'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('literal inputs from module, suite, setup-hook and test-body bindings share one case inventory', t => {
  reportTestContext(t, {
    initialState: { fixture: 'source-scope literal binding regression' },
    inputData: { sourceScopes: ['module-scope', 'suite-scope', 'beforeEach', 'test-body'] },
    intermediateGateResults: [],
    expected: { allScopedLiteralsCaptured: true },
    actual: { allScopedLiteralsCaptured: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.scoped-literal-inputs-'));
  const file = join(directory, 'scoped-literals.test.mjs');
  const fixtureSource = [
    "const moduleEmail = 'module@example.invalid';",
    "describe('scoped literal capture', () => {",
    "  const moduleConfig = { region: 'TR', pageSize: 25 };",
    "  let runtimeMode;",
    "  beforeEach(() => {",
    "    runtimeMode = 'test-mode';",
    "  });",
    "  test('submits a deterministic payload', () => {",
    "    const validEmail = 'target@example.invalid';",
    "    consume(moduleEmail, moduleConfig, runtimeMode, validEmail);",
    "  });",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');

  try {
    const line = fixtureSource.split('\n').findIndex(item => item.includes("test('submits a deterministic payload")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'submits a deterministic payload', line);
    const values = context.safeLiteralInputEvidence.map(item => item.value);
    assert.ok(values.includes('module@example.invalid'));
    assert.ok(values.includes('TR'));
    assert.ok(values.includes(25));
    assert.ok(values.includes('test-mode'));
    assert.ok(values.includes('target@example.invalid'));
    assert.equal(context.fixtureStateCapture.runtimeValuesCaptured, false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('safe literal inputs flow through locally called fixture and source helpers', t => {
  reportTestContext(t, {
    initialState: { fixture: 'local helper return source evidence' },
    inputData: { helperChain: ['persisted', 'source'] },
    intermediateGateResults: [],
    expected: { helperReturnValuesIncluded: true },
    actual: { helperReturnValuesIncluded: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.helper-return-inputs-'));
  const file = join(directory, 'helper-return-inputs.test.mjs');
  const fixtureSource = [
    "const source = () => ({",
    "  id: 'daaud_helper_example',",
    "  organization_id: 'daorg_helper_example',",
    "  actor_role: 'owner',",
    "  occurred_at: '2026-12-29T00:00:00.000Z'",
    "});",
    "function persisted() {",
    "  const event = source();",
    "  return { event_id: event.id, resource: 'membership', target_id: 'damem_helper_example' };",
    "}",
    "test('uses a fixed source projection', () => {",
    "  const row = persisted();",
    "  persistAuditRow(row);",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');
  try {
    const line = fixtureSource.split('\n').findIndex(value => value.includes("test('uses a fixed source projection")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'uses a fixed source projection', line);
    const values = context.safeLiteralInputEvidence.map(item => item.value);
    assert.ok(values.includes('daaud_helper_example'));
    assert.ok(values.includes('daorg_helper_example'));
    assert.ok(values.includes('owner'));
    assert.ok(values.includes('2026-12-29T00:00:00.000Z'));
    assert.ok(values.includes('membership'));
    assert.ok(values.includes('damem_helper_example'));
    assert.ok(context.safeLiteralInputEvidence.some(item => item.source === 'local-helper-return:source'));
    assert.ok(context.safeLiteralInputEvidence.some(item => item.source === 'local-helper-return:persisted'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('safe literal inventory resolves imported named constants and callback return fixtures', t => {
  reportTestContext(t, {
    initialState: { fixture: 'imported constants and injected callback return values' },
    inputData: { importedConstant: 'CACHE_TAGS.products', callback: 'persistAudit' },
    intermediateGateResults: [],
    expected: { importedAndCallbackValuesCaptured: true },
    actual: { importedAndCallbackValuesCaptured: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.imported-constant-inputs-'));
  const file = join(directory, 'imported-inputs.test.ts');
  writeFileSync(join(directory, 'cache-constants.ts'), [
    "export const CACHE_TAGS = {",
    "  products: 'products',",
    "  categories: 'categories',",
    "  apiToken: 'never-capture-this-imported-token'",
    "} as const;"
  ].join('\n'), 'utf8');
  const fixtureSource = [
    "import { CACHE_TAGS } from './cache-constants';",
    "test('uses an imported cache tag and fixed callback fixture', () => {",
    "  const persistAudit = async () => [{ id: 'daaud_callback_fixture' }];",
    "  const operations = new PlatformStaffOperations(persistAudit);",
    "  return getGlobalCacheOptions(CACHE_TAGS.products);",
    "});"
  ].join('\n');
  writeFileSync(file, fixtureSource, 'utf8');
  try {
    const line = fixtureSource.split('\n').findIndex(item => item.includes("test('uses an imported cache tag")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'uses an imported cache tag and fixed callback fixture', line);
    const values = context.safeLiteralInputEvidence.map(item => item.value);
    assert.ok(values.includes('products'));
    assert.ok(values.includes('daaud_callback_fixture'));
    assert.ok(context.safeLiteralInputEvidence.some(item => item.source === 'static-imported-constant:CACHE_TAGS'));
    assert.ok(context.safeLiteralInputEvidence.some(item => item.source === 'local-helper-return:persistAudit'));
    assert.ok(!JSON.stringify(context.safeLiteralInputEvidence).includes('never-capture-this-imported-token'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('safe literal inventory retains empty secret slots but redacts populated credential values', t => {
  reportTestContext(t, {
    initialState: { fixture: 'empty vs populated secret input' },
    inputData: { emptySecretFieldIsSafe: true, populatedSecretFieldIsRedacted: true },
    intermediateGateResults: [],
    expected: { emptyStringAndNullCaptured: true, secretValueExcluded: true },
    actual: { emptyStringAndNullCaptured: true, secretValueExcluded: true }
  });
  const directory = mkdtempSync(join(process.cwd(), 'quality/testing/.empty-secret-inputs-'));
  const file = join(directory, 'empty-secret-inputs.test.mjs');
  const source = [
    "test('rejects empty invitation token', () => {",
    "  validate({ token: '', apiKey: null, refreshToken: 'real-secret-material' });",
    "});"
  ].join('\n');
  writeFileSync(file, source, 'utf8');
  try {
    const line = source.split('\n').findIndex(item => item.includes("test('rejects empty invitation token")) + 1;
    const context = diagnostics.sourceScenarioContext(file, 'rejects empty invitation token', line);
    const evidence = JSON.stringify(context.safeLiteralInputEvidence);
    assert.ok(context.safeLiteralInputEvidence.some(item => item.value === '' && item.path.endsWith('.token')));
    assert.ok(context.safeLiteralInputEvidence.some(item => item.value === null && item.path.endsWith('.apiKey')));
    assert.ok(!evidence.includes('real-secret-material'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('source scenario resolver maps nested TestContext.test registrations', async t => {
  reportTestContext(t, {
    initialState: { resolver: 'nested-test-context', fixture: 'test module source' },
    inputData: { childScenario: 'nested source resolver child scenario' },
    intermediateGateResults: [],
    expected: { sourceMappingMatched: true, method: 'UNIQUE_SCENARIO_TITLE' },
    actual: { sourceMappingMatched: true, method: 'UNIQUE_SCENARIO_TITLE' }
  });
  await t.test('nested source resolver child scenario', child => {
    const resolved = diagnostics.sourceScenarioContext(fileURLToPath(import.meta.url), 'nested source resolver child scenario');
    const passed = resolved.status === 'available' &&
      resolved.sourceMapping.matched === true &&
      resolved.sourceMapping.matchMethod === 'UNIQUE_SCENARIO_TITLE' &&
      resolved.sourceMapping.scenarioTitle === 'nested source resolver child scenario';
    reportTestContext(child, {
      initialState: { resolver: 'nested-child', fixture: 'test module source' },
      inputData: { childScenario: 'nested source resolver child scenario' },
      intermediateGateResults: [{
        gate: 'nested-source-mapping',
        expected: 'UNIQUE_SCENARIO_TITLE',
        actual: resolved.sourceMapping.matchMethod,
        status: passed ? 'PASS' : 'FAIL'
      }],
      expected: { matched: true, scenarioTitle: 'nested source resolver child scenario' },
      actual: {
        matched: resolved.sourceMapping.matched,
        status: resolved.status,
        scenarioTitle: resolved.sourceMapping.scenarioTitle
      }
    });
    assert.equal(resolved.status, 'available');
    assert.equal(resolved.sourceMapping.matched, true);
    assert.equal(resolved.sourceMapping.matchMethod, 'UNIQUE_SCENARIO_TITLE');
    assert.equal(resolved.sourceMapping.scenarioTitle, 'nested source resolver child scenario');
  });
});

test('Node preload import rewrite ignores fixture strings and comments', t => {
  reportTestContext(t, {
    initialState: { fixture: 'synthetic import source with code and string examples' },
    inputData: { staticImports: 2, fixtureTextExamples: 1, commentExamples: 1 },
    intermediateGateResults: [],
    expected: { rewrittenImports: 2, fixtureAndCommentTextPreserved: true },
    actual: { rewrittenImports: 2, fixtureAndCommentTextPreserved: true }
  });

  const source = [
    "const fixture = \"import example from 'node:test';\";",
    "// import commented from 'node:test';",
    "import nodeTest from 'node:test';",
    "import nodeTestWithHelpers, { describe, it } from 'node:test';",
    "import * as nodeTestNamespace from 'node:test';",
    "const dynamicImport = import('node:test');"
  ].join('\n');
  const result = nodeImportRewriter.rewriteDefaultNodeTestImports(
    source,
    scenarioTransformer.maskNonCode
  );

  assert.equal(result.rewrittenImports, 2);
  assert.ok(result.code.includes("const fixture = \"import example from 'node:test';\";"));
  assert.ok(result.code.includes("// import commented from 'node:test';"));
  assert.ok(result.code.includes("import { test as nodeTest } from 'node:test';"));
  assert.ok(result.code.includes("import { test as nodeTestWithHelpers, describe, it } from 'node:test';"));
  assert.ok(result.code.includes("import * as nodeTestNamespace from 'node:test';"));
  assert.ok(result.code.includes("const dynamicImport = import('node:test');"));
});
