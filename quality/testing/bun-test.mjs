import { test as bunTest, describe, it as bunIt, expect, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
import diagnostics from './diagnostics.cjs';

const resolveTestFile = () => {
  try {
    return expect.getState?.().testPath || process.env.DA_TEST_FILE || null;
  } catch {
    return process.env.DA_TEST_FILE || null;
  }
};

export const test = diagnostics.createDiagnosticTest(bunTest, {
  runner: 'bun:test',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export const it = diagnostics.createDiagnosticTest(bunIt, {
  runner: 'bun:test',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export { describe, expect, beforeAll, afterAll, beforeEach, afterEach };
export const reportTestContext = diagnostics.reportTestContext;
export const reportGateResult = diagnostics.reportGateResult;
