import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, reportTestContext } from './node-test.mjs';
import { parseJUnit, recordJUnit } from './junit.mjs';
test('JUnit parser keeps testcase identity and expected/actual failure context',t=>{
 reportTestContext(t,{initialState:{fixture:'JUnit testcase XML'},inputData:{testcases:3,oneFailure:true,oneSkipped:true},intermediateGateResults:[],expected:{statuses:['FAIL','SKIP','PASS'],expected:'410',actual:'200'},actual:{statuses:['FAIL','SKIP','PASS'],expected:'410',actual:'200'}});
 const xml='<testsuite><testcase classname="access.policy" name="rejects expired token" time="0.012" file="policy.test.ts"><failure message="AssertionError">Expected: 410\nReceived: 200</failure></testcase><testcase name="skip"><skipped message="unsupported"/></testcase><testcase name="pass"/></testsuite>';
 const cases=parseJUnit(xml);assert.equal(cases.length,3);assert.deepEqual(cases.map(x=>x.status),['FAIL','SKIP','PASS']);
 assert.equal(cases[0].expected,'410');assert.equal(cases[0].actual,'200');assert.equal(cases[0].file,'policy.test.ts');
});
test('JUnit fallback writes legacy Bun test identity and result into the shared JSONL schema',t=>{
 reportTestContext(t,{
  initialState:{fixture:'synthetic Bun JUnit report'},
  inputData:{legacyTest:'native bun:test import',testFile:'legacy-bun.test.ts',line:27},
  intermediateGateResults:[],
  expected:{fallbackContext:true,finalStatus:'FAIL'},
  actual:{status:'RUNNING'}
 });

 const parentDiagnosticsFile=process.env.DA_TEST_DIAGNOSTICS_FILE;
 assert.ok(parentDiagnosticsFile,'the shared runner must provide the JSONL output path');

 // This fixture intentionally represents one failing legacy Bun testcase.
 // Its synthetic TEST_CASE_FAIL records must not leak into the parent test run.
 const fixtureDirectory=mkdtempSync(join(tmpdir(),'dogruadres-junit-fixture-'));
 const diagnosticsFile=join(fixtureDirectory,'fixture.jsonl');
 const previousDiagnosticsFile=process.env.DA_TEST_DIAGNOSTICS_FILE;
 process.env.DA_TEST_DIAGNOSTICS_FILE=diagnosticsFile;
 try {
  const xml='<testsuite><testcase classname="legacy.access" name="rejects expired invitation" time="0.015" file="legacy-bun.test.ts" line="27"><failure message="AssertionError">Expected: 410\\nReceived: 200</failure></testcase></testsuite>';
  const cases=recordJUnit(xml,{command:'bun test legacy-bun.test.ts',diagnosticsFile});
  assert.equal(cases[0].status,'FAIL');

  const records=readFileSync(diagnosticsFile,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const context=records.find(record=>record.event==='TEST_CONTEXT_AUTO'&&record.testName==='rejects expired invitation');
  const result=records.find(record=>record.event==='TEST_CASE_FAIL'&&record.testName==='rejects expired invitation');
  assert.ok(context,'legacy Bun testcase receives a structured context record');
  assert.equal(context.testFile,'legacy-bun.test.ts');
  assert.equal(context.inputData.line,'27');
  assert.equal(result.actual.status,'FAIL');
  assert.equal(result.expected.status,'PASS');
  assert.match(result.error,/Expected: 410/);

  // The parent JSONL ledger is shared by concurrently running test workers.
  // Reading and JSON-parsing it mid-run can observe another worker's partially
  // appended line. This assertion only needs to prove that this synthetic
  // fixture did not write its testcase identity into the parent sink; the
  // final repository-wide diagnostics validator checks JSONL integrity after
  // all workers have exited.
  const parentDiagnostics=readFileSync(parentDiagnosticsFile,'utf8');
  const leakedParentRecord=parentDiagnostics.split(/\r?\n/).some(line =>
    line.includes('"event":"TEST_CASE_FAIL"') &&
    line.includes('"testName":"rejects expired invitation"')
  );
  assert.equal(leakedParentRecord,false,
    'the synthetic fixture failure must not leak into the parent test-run ledger');
 } finally {
  // Restore the parent runner's sink even if one of the fixture assertions fails.
  if(previousDiagnosticsFile===undefined) delete process.env.DA_TEST_DIAGNOSTICS_FILE;
  else process.env.DA_TEST_DIAGNOSTICS_FILE=previousDiagnosticsFile;
  rmSync(fixtureDirectory,{recursive:true,force:true});
 }
});
test('JUnit parser decodes XML entities and accepts self-closing testcase elements',t=>{
 reportTestContext(t,{initialState:{fixture:'minimal-junit'},inputData:{testcases:2,xmlEntities:true},gateResults:[{gate:'xml-entity-decode',expected:'a & b',actual:'a & b',status:'PASS'}],expected:{parsedCases:2},actual:{parsedCases:2}});
 const cases=parseJUnit('<testsuite><testcase name="a &amp; b" classname="x"/><testcase name="err"><error>Bearer abcdefghijklmnop</error></testcase></testsuite>');
 assert.equal(cases[0].name,'a & b');assert.equal(cases[0].status,'PASS');assert.equal(cases[1].status,'FAIL');
});
