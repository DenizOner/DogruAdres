import { test as vitestTest, it as vitestIt, describe, expect as nativeExpect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import diagnostics from './diagnostics.cjs';

function resolveTestLocation() {
  const stack = String(new Error().stack || '').split(/\r?\n/);
  for (const line of stack) {
    if (/vitest-test\.mjs|diagnostics\.cjs/.test(line)) continue;
    const match = line.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (match) {
      try { return { testFile: resolve(fileURLToPath(match[1])), line: Number(match[2]) }; }
      catch { /* inspect the next frame */ }
    }
    const plain = line.match(/((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (plain) return { testFile: resolve(plain[1]), line: Number(plain[2]) };
  }
  return { testFile: null, line: null };
}

export const test = diagnostics.createDiagnosticTest(vitestTest, {
  runner: 'vitest',
  resolveContext: resolveTestLocation
});
export const it = diagnostics.createDiagnosticTest(vitestIt, {
  runner: 'vitest',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export { describe, vi, beforeAll, afterAll, beforeEach, afterEach };
export const expect = diagnostics.createDiagnosticExpect(nativeExpect, { runner: 'vitest', resolveContext: resolveTestLocation });
export const reportTestContext = diagnostics.reportTestContext;
export const reportGateResult = diagnostics.reportGateResult;
