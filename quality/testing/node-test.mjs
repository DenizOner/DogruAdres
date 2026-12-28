import nodeTest from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import d from './diagnostics.cjs';

function resolveTestFile() {
  const stack = String(new Error().stack || '').split(/\\r?\\n/);
  for (const line of stack) {
    if (/node-test\\.mjs|diagnostics\\.cjs|node-preload\\.mjs/.test(line)) continue;
    const fileUrl = line.match(/(file:\\/\\/\\/.*?\\.(?:test|spec)\\.[cm]?[jt]sx?):(\\d+):(\\d+)/i);
    if (fileUrl) {
      try {
        return {
          testFile: resolve(fileURLToPath(fileUrl[1])),
          line: Number(fileUrl[2])
        };
      } catch { /* inspect the next stack frame */ }
    }
    const plainPath = line.match(/((?:[A-Za-z]:)?[\\/].*?\\.(?:test|spec)\\.[cm]?[jt]sx?):(\\d+):(\\d+)/i);
    if (plainPath) {
      return { testFile: resolve(plainPath[1]), line: Number(plainPath[2]) };
    }
  }
  return { testFile: process.env.DA_TEST_FILE || null, line: null };
}

export const test=d.createDiagnosticTest(nodeTest,{
  runner:'node:test',
  resolveContext:resolveTestFile
});
export const reportTestContext=d.reportTestContext,
 reportGateResult=d.reportGateResult,
 traceDiagnosticCall=d.traceDiagnosticCall,
 createDiagnosticAssert=d.createDiagnosticAssert;
