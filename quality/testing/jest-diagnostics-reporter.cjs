'use strict';
const d=require('./diagnostics.cjs');
class DogruAdresJestDiagnosticsReporter{
 constructor(config){this.globalConfig=config;this.startedAt=Date.now();}
 onRunStart(r){d.appendRecord('RUN_START',{runner:'jest',initialState:d.runtimeSnapshot(),expected:{failedTests:0,runtimeErrorTestSuites:0},actual:{numTotalTestSuites:r.numTotalTestSuites,numTotalTests:r.numTotalTests}},{runner:'jest'});}
 onTestStart(t){d.appendRecord('TEST_FILE_START',{runner:'jest',testFile:t.path,inputData:{testFile:t.path}},{runner:'jest'});}
 onTestCaseStart(t,c){d.appendRecord('TEST_CASE_START',{runner:'jest',testName:c.fullName,testFile:t.path,initialState:d.runtimeSnapshot(),inputData:{declared:false,note:'Use reportTestContext() for explicit scenario inputs.'}},{runner:'jest'});}
 onTestCaseResult(t,c){const s=c.status==='passed'?'PASS':c.status==='skipped'?'SKIP':c.status==='todo'?'TODO':'FAIL';
  d.appendRecord('TEST_CASE_'+s,{runner:'jest',testName:c.fullName,testFile:t.path,status:s,durationMs:c.duration??null,failureMessages:c.failureMessages||[],error:(c.failureDetails||[]).map(e=>d.serializeError(e))},{runner:'jest'});}
 onTestResult(t,r){for(const item of r.testResults||[]){const s=item.status==='passed'?'PASS':item.status==='pending'||item.status==='skipped'?'SKIP':item.status==='todo'?'TODO':'FAIL';d.appendRecord('TEST_CASE_'+s,{runner:'jest',testName:item.fullName||[...(item.ancestorTitles||[]),item.title].join(' › '),testFile:t.testFilePath,status:s,durationMs:item.duration??null,initialState:d.runtimeSnapshot(),inputData:{testName:item.fullName||item.title,testFile:t.testFilePath},
   intermediateGateResults:[{gate:'jest-testcase-result',expected:'PASS',actual:s,status:s==='PASS'?'PASS':s}],expected:{status:'PASS'},actual:{status:s},
   failureMessages:item.failureMessages||[],error:(item.failureDetails||[]).map(e=>d.serializeError(e))},{runner:'jest'});}d.appendRecord('TEST_FILE_FINISH',{runner:'jest',testFile:t.testFilePath,status:r.numFailingTests||r.testExecError?'FAIL':'PASS',
  expected:{numFailingTests:0,testExecError:null},actual:{numPassingTests:r.numPassingTests,numFailingTests:r.numFailingTests,numPendingTests:r.numPendingTests,numTodoTests:r.numTodoTests,
   testExecError:r.testExecError?d.serializeError(r.testExecError):null}},{runner:'jest'});}
 onRunComplete(contexts,r){d.appendRecord('RUN_FINISH',{runner:'jest',status:r.success?'PASS':'FAIL',durationMs:Date.now()-this.startedAt,
  expected:{numFailedTests:0,numFailedTestSuites:0},actual:{numTotalTests:r.numTotalTests,numPassedTests:r.numPassedTests,numFailedTests:r.numFailedTests,
   numPendingTests:r.numPendingTests,numTodoTests:r.numTodoTests,numFailedTestSuites:r.numFailedTestSuites}},{runner:'jest'});}
 getLastError(){return undefined;}
}
module.exports=DogruAdresJestDiagnosticsReporter;
