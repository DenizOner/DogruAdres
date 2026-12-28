import d from './diagnostics.cjs';
const nativeTest=globalThis.test||globalThis.it;
if(typeof nativeTest!=='function')throw new Error('Jest diagnostic adapter must be imported from a Jest test environment.');
export const test=d.createDiagnosticTest(nativeTest,{runner:'jest',testFile:process.env.DA_TEST_FILE||null});
export const it=test,reportTestContext=d.reportTestContext,reportGateResult=d.reportGateResult;
