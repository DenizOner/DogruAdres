import assert from 'node:assert/strict';import{test,reportTestContext}from'./node-test.mjs';import{parseJUnit}from'./junit.mjs';
test('JUnit parser keeps testcase identity and expected/actual failure context',t=>{
 reportTestContext(t,{initialState:{fixture:'JUnit testcase XML'},inputData:{testcases:3,oneFailure:true,oneSkipped:true},intermediateGateResults:[],expected:{statuses:['FAIL','SKIP','PASS'],expected:'410',actual:'200'},actual:{statuses:['FAIL','SKIP','PASS'],expected:'410',actual:'200'}});
 const xml='<testsuite><testcase classname="access.policy" name="rejects expired token" time="0.012" file="policy.test.ts"><failure message="AssertionError">Expected: 410\nReceived: 200</failure></testcase><testcase name="skip"><skipped message="unsupported"/></testcase><testcase name="pass"/></testsuite>';
 const cases=parseJUnit(xml);assert.equal(cases.length,3);assert.deepEqual(cases.map(x=>x.status),['FAIL','SKIP','PASS']);
 assert.equal(cases[0].expected,'410');assert.equal(cases[0].actual,'200');assert.equal(cases[0].file,'policy.test.ts');
});
test('JUnit parser decodes XML entities and accepts self-closing testcase elements',t=>{
 reportTestContext(t,{initialState:{fixture:'minimal-junit'},inputData:{testcases:2,xmlEntities:true},gateResults:[{gate:'xml-entity-decode',expected:'a & b',actual:'a & b',status:'PASS'}],expected:{parsedCases:2}});
 const cases=parseJUnit('<testsuite><testcase name="a &amp; b" classname="x"/><testcase name="err"><error>Bearer abcdefghijklmnop</error></testcase></testsuite>');
 assert.equal(cases[0].name,'a & b');assert.equal(cases[0].status,'PASS');assert.equal(cases[1].status,'FAIL');
});
