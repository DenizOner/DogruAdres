import nodeTest from 'node:test';
import d from './diagnostics.cjs';
export const test=d.createDiagnosticTest(nodeTest,{runner:'node:test',testFile:process.env.DA_TEST_FILE||null});
export const reportTestContext=d.reportTestContext,reportGateResult=d.reportGateResult,traceDiagnosticCall=d.traceDiagnosticCall,createDiagnosticAssert=d.createDiagnosticAssert;
