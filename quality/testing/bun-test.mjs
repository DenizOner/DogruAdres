import { test as bunTest, describe, it as bunIt, expect as nativeExpect, mock, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
export * from 'bun:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import diagnostics from './diagnostics.cjs';

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

export function resolveTestLocation({
  moduleUrl = import.meta.url,
  env = process.env,
  stack = String(new Error().stack || '')
} = {}) {
  const importerFile = new URL(moduleUrl).searchParams.get('da_test_file');
  const importerPath = importerFile
    ? (() => {
      try {
        if (importerFile.startsWith('file:')) {
          // Validate percent-encoding before fileURLToPath. Some Node/Bun
          // combinations preserve malformed sequences (for example %ZZ) as
          // literal path characters rather than rejecting the URI.
          const parsed = new URL(importerFile);
          decodeURIComponent(parsed.pathname);
          return resolve(fileURLToPath(parsed));
        }
        return resolve(importerFile);
      } catch { return null; }
    })()
    : (env.DA_TEST_FILE ? resolve(env.DA_TEST_FILE) : null);

  // Prefer the real registration callsite. The adapter module's own frames
  // are skipped so duplicate titles can still be disambiguated by line.
  const stackLines = String(stack).split(/\r?\n/);
  for (const line of stackLines) {
    if (/bun-test\.mjs|diagnostics\.cjs/.test(line)) continue;
    const match = line.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (match) {
      try {
        // Bun and Node do not always reject malformed percent-encoding in
        // fileURLToPath the same way. Validate the URL path explicitly first.
        const parsed = new URL(match[1]);
        decodeURIComponent(parsed.pathname);
        return { testFile: resolve(fileURLToPath(parsed)), line: Number(match[2]) };
      } catch { /* continue to plain-path discovery */ }
    }
    // Do not start inside a file:// URL's "file:" prefix: its final "e:"
    // otherwise looks like a Windows drive-relative path.
    const plain = line.match(/(?<![A-Za-z0-9_:])((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (plain) return { testFile: resolve(plain[1]), line: Number(plain[2]) };
  }
  return { testFile: importerPath, line: null };
}

export const test = diagnostics.createDiagnosticTest(bunTest, {
  runner: 'bun:test',
  resolveContext: resolveTestLocation
});
export const it = diagnostics.createDiagnosticTest(bunIt, {
  runner: 'bun:test',
  resolveContext: resolveTestLocation
});
export { describe, mock, beforeAll, afterAll, beforeEach, afterEach };
export const expect = diagnostics.createDiagnosticExpect(nativeExpect, {
  runner: 'bun:test',
  resolveContext: resolveTestLocation
});
// Vitest-style shorthand used by a small existing Admin suite; Bun's mock factory has the same fn() role.
export const vi = Object.freeze({ fn: mock });
export const reportTestContext = diagnostics.reportTestContext;
export const reportGateResult = diagnostics.reportGateResult;
