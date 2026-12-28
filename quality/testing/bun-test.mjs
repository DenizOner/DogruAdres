import{test as bunTest,describe,it as bunIt,expect,beforeAll,afterAll,beforeEach,afterEach}from'bun:test';
import d from'./diagnostics.cjs';
export const test=d.createDiagnosticTest(bunTest,{runner:'bun:test',testFile:process.env.DA_TEST_FILE||null});
export const it=d.createDiagnosticTest(bunIt,{runner:'bun:test',testFile:process.env.DA_TEST_FILE||null});
export{describe,expect,beforeAll,afterAll,beforeEach,afterEach};
export const reportTestContext=d.reportTestContext,reportGateResult=d.reportGateResult;
