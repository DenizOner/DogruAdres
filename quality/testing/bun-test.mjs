import { test as bunTest, describe, it as bunIt, expect as nativeExpect, mock, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
export * from 'bun:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import diagnostics from './diagnostics.cjs';

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function resolveTestFile() {
  const importerFile = new URL(import.meta.url).searchParams.get('da_test_file');
  if (importerFile) {
    try {
      return importerFile.startsWith('file:') ? resolve(fileURLToPath(importerFile)) : resolve(importerFile);
    } catch { /* fall through to runner and stack based discovery */ }
  }
  if (process.env.DA_TEST_FILE) return resolve(process.env.DA_TEST_FILE);

  // Bun 1.4.2 does not expose the running TestContext from its ordinary
  // beforeEach/afterEach hooks. At registration time the caller frame is the
  // source test file, so use that stable callsite instead of Jest-only state.
  const stack = String(new Error().stack || '').split('\n');
  for (const line of stack) {
    if (/bun-test\.mjs|diagnostics\.cjs/.test(line)) continue;
    const match = line.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):\d+:\d+/i);
    if (match) {
      try { return resolve(fileURLToPath(match[1])); } catch { /* try a plain path below */ }
    }
    const plain = line.match(/((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):\d+:\d+/i);
    if (plain) return resolve(plain[1]);
  }
  return null;
}

export const test = diagnostics.createDiagnosticTest(bunTest, {
  runner: 'bun:test',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export const it = diagnostics.createDiagnosticTest(bunIt, {
  runner: 'bun:test',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
export { describe, mock, beforeAll, afterAll, beforeEach, afterEach };
export const expect = diagnostics.createDiagnosticExpect(nativeExpect, {
  runner: 'bun:test',
  resolveContext: () => ({ testFile: resolveTestFile() })
});
// Vitest-style shorthand used by a small existing Admin suite; Bun's mock factory has the same fn() role.
export const vi = Object.freeze({ fn: mock });
export const reportTestContext = diagnostics.reportTestContext;
export const reportGateResult = diagnostics.reportGateResult;
