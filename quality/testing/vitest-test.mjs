import { test as vitestTest, it as vitestIt, describe, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import diagnostics from './diagnostics.cjs';

function resolveTestFile() {
  const stack = String(new Error().stack || '').split('\n');
  for (const line of stack) {
    if (/vitest-test\.mjs|diagnostics\.cjs/.test(line)) continue;
    const match = line.match(/(file:\/\/\/[^)\s]+?\.(?:test|spec)\.[cm]?[jt]sx?):\d+:\d+/i);
    if (match) {
      try { return resolve(fileURLToPath(match[1])); } catch { /* inspect next frame */ }
    }
    const plain = line.match(/((?:[A-Za-z]:)?[\\/][^)\s]+?\.(?:test|spec)\.[cm]?[jt]sx?):\d+:\d+/i);
    if (plain) return resolve(plain[1]);
  }
  return null;
}

export const test = diagnostics.createDiagnosticTest(vitestTest, {
  runner: 'vitest',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export const it = diagnostics.createDiagnosticTest(vitestIt, {
  runner: 'vitest',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export { describe, expect, vi, beforeAll, afterAll, beforeEach, afterEach };
export const reportTestContext = diagnostics.reportTestContext;
export const reportGateResult = diagnostics.reportGateResult;
