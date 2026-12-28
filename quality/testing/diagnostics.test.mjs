import assert from 'node:assert/strict';
import{test,reportTestContext,reportGateResult}from'./node-test.mjs';
import{snapshot,serializeError}from'./diagnostics.mjs';
test('diagnostic snapshots redact sensitive properties and bound payloads',t=>{
 const input={organizationId:'synthetic-org-1',password:'never-write-this',nested:{authorization:'Bearer placeholder-value'},long:'x'.repeat(5000)};
 reportTestContext(t,{initialState:{fixture:'isolated',database:'disposable'},inputData:input,
  gateResults:[{gate:'fixture-ready',expected:true,actual:true,status:'PASS'}],expected:{accepted:false},actual:{accepted:false}});
 reportGateResult('fixture-ready',true,true);const result=snapshot(input);
 assert.equal(result.password,'[REDACTED]');assert.equal(result.nested.authorization,'[REDACTED]');assert.ok(result.long.length<4100);
});
test('diagnostic error serialization preserves expected and actual values',t=>{
 reportTestContext(t,{initialState:{fixture:'synthetic Error object'},inputData:{expected:{status:403},actual:{status:200}},expected:{expected:{status:403},actual:{status:200}},actual:{expected:{status:403},actual:{status:200}}});
 const error=new Error('synthetic assertion');error.actual={status:200};error.expected={status:403};
 const result=serializeError(error);assert.deepEqual(result.actual,{status:200});assert.deepEqual(result.expected,{status:403});assert.match(result.message,/synthetic assertion/);
});
