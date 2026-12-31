import d from './diagnostics.cjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const nativeTest=globalThis.test||globalThis.it;
if(typeof nativeTest!=='function')throw new Error('Jest diagnostic adapter must be imported from a Jest test environment.');

function resolveTestLocation() {
  const stack = String(new Error().stack || '').split(/\r?\n/);
  for (const frame of stack) {
    if (/jest-test\.mjs|diagnostics\.cjs|jest-diagnostics-setup/.test(frame)) continue;
    const match = frame.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (match) {
      try { return { testFile: resolve(fileURLToPath(match[1])), line: Number(match[2]) }; }
      catch { /* inspect the next frame */ }
    }
    const plain = frame.match(/((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (plain) return { testFile: resolve(plain[1]), line: Number(plain[2]) };
  }
  return { testFile: process.env.DA_TEST_FILE || null, line: null };
}

export const test=d.createDiagnosticTest(nativeTest,{runner:'jest',resolveContext:resolveTestLocation});
export const it=test,reportTestContext=d.reportTestContext,reportGateResult=d.reportGateResult;
