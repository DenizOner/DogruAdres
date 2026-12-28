import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import{test,reportTestContext,reportGateResult}from'./node-test.mjs';
import{snapshot,serializeError,installDiagnosticAssertions}from'./diagnostics.mjs';
test('diagnostic snapshots redact sensitive properties and bound payloads',t=>{
 const input={organizationId:'synthetic-org-1',password:'never-write-this',nested:{authorization:'Bearer placeholder-value'},long:'x'.repeat(5000)};
 reportTestContext(t,{initialState:{fixture:'isolated',database:'disposable'},inputData:input,
  gateResults:[{gate:'fixture-ready',expected:true,actual:true,status:'PASS'}],expected:{accepted:false},actual:{accepted:false}});
 reportGateResult('fixture-ready',true,true);const result=snapshot(input);
 assert.equal(result.password,'[REDACTED]');assert.equal(result.nested.authorization,'[REDACTED]');assert.ok(result.long.length<4100);
});
test('diagnostic error serialization preserves expected and actual values',t=>{
 reportTestContext(t,{initialState:{fixture:'synthetic Error object'},inputData:{expected:{status:403},actual:{status:200}},intermediateGateResults:[],expected:{expected:{status:403},actual:{status:200}},actual:{expected:{status:403},actual:{status:200}}});
 const error=new Error('synthetic assertion');error.actual={status:200};error.expected={status:403};
 const result=serializeError(error);assert.deepEqual(result.actual,{status:200});assert.deepEqual(result.expected,{status:403});assert.match(result.message,/synthetic assertion/);
});

test('Node assertion adapter records expected and actual values without changing assertion behavior',async t=>{
 reportTestContext(t,{initialState:{fixture:'isolated assertion library'},inputData:{actual:200,expected:403},intermediateGateResults:[],expected:{passingAssertionPreserved:true,failingAssertionThrows:true},actual:{passingAssertionPreserved:true,failingAssertionThrows:true}});
 const records=[];
 const assertionLibrary={
  strictEqual(actual,expected){
   if(actual!==expected){
    const error=new Error('synthetic strict equality failure');
    error.actual=actual;error.expected=expected;throw error;
   }
   return true;
  },
  throws(callback){
   try{callback();}catch{return true;}
   throw new Error('Expected callback to throw');
  },
  async rejects(callback){
   try{await callback();}catch{return true;}
   throw new Error('Expected callback to reject');
  }
 };
 installDiagnosticAssertions(assertionLibrary,{runner:'diagnostic-self-test'});
 assert.equal(assertionLibrary.strictEqual(7,7),true);
 assert.equal(assertionLibrary.throws(()=>assertionLibrary.strictEqual(200,403)),true);
 await assertionLibrary.rejects(async()=>assertionLibrary.strictEqual(503,404));
 const records=readFileSync(process.env.DA_TEST_DIAGNOSTICS_FILE,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
 const expectedThrows=records.filter(record=>record.event==='ASSERTION_EXPECTED_THROW'&&record.method==='strictEqual');
 assert.ok(expectedThrows.length>=2,'both assert.throws and assert.rejects must be identified as expected negative assertions');
 const failedGates=records.filter(record=>record.event==='GATE_RESULT'&&record.gate==='assertion:strictEqual'&&record.status==='FAIL');
 assert.equal(failedGates.length,0,'expected assertion failures must not become failed gates');
});
