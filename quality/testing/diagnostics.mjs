import d from './diagnostics.cjs';
export const appendRecord=d.appendRecord,snapshot=d.snapshot,serializeError=d.serializeError,runtimeSnapshot=d.runtimeSnapshot,stableTestId=d.stableTestId;
export const createDiagnosticTest=d.createDiagnosticTest,setTestContextResolver=d.setTestContextResolver,reportTestContext=d.reportTestContext,reportGateResult=d.reportGateResult;
export const traceDiagnosticCall=d.traceDiagnosticCall,createDiagnosticAssert=d.createDiagnosticAssert,createDiagnosticExpect=d.createDiagnosticExpect,redactString=d.redactString;
export const createTestContext=d.createTestContext,withTestContext=d.withTestContext,currentTestContext=d.currentTestContext;
export const installDiagnosticAssertions=d.installDiagnosticAssertions;
