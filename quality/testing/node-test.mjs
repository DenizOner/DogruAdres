import nodeTest from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import d from './diagnostics.cjs';

/**
 * Resolve the actual test registration callsite from a Node stack.
 *
 * `stack` and `env` are injectable so URL decoding, internal
 * frame filtering, path parsing and fallback behavior can be tested without
 * manufacturing runner-specific stack traces.
 */
export function resolveTestFile({
  stack = String(new Error().stack || ''),
  env = process.env
} = {}) {
  const stackLines = String(stack).split(/\r?\n/);
  for (const line of stackLines) {
    if (/node-test\.mjs|diagnostics\.cjs|node-preload\.mjs/.test(line)) continue;

    const fileUrl = line.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):(\d+)/i);
    if (fileUrl) {
      try {
        // Validate percent-encoding explicitly. Runtime implementations differ
        // in how fileURLToPath handles malformed escapes such as "%ZZ".
        const parsed = new URL(fileUrl[1]);
        decodeURIComponent(parsed.pathname);
        return {
          testFile: resolve(fileURLToPath(parsed)),
          line: Number(fileUrl[2])
        };
      } catch {
        // An invalid URL is not trusted; continue to the next stack frame.
      }
    }

    // Require a stack-frame boundary before an absolute path. This avoids
    // accidentally matching a slash embedded in a malformed file: URL.
    const plainPath = line.match(/(?:^|[\\s(])((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):(\d+)/i);
    if (plainPath) {
      return { testFile: resolve(plainPath[1]), line: Number(plainPath[2]) };
    }
  }
  return { testFile: env.DA_TEST_FILE || null, line: null };
}

export const test=d.createDiagnosticTest(nodeTest,{
  runner:'node:test',
  resolveContext:resolveTestFile
});
export const reportTestContext=d.reportTestContext,
 reportGateResult=d.reportGateResult,
 traceDiagnosticCall=d.traceDiagnosticCall,
 createDiagnosticAssert=d.createDiagnosticAssert;
