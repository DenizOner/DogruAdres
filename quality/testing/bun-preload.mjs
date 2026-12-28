import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');
const scenarioTransformer = require('./scenario-context-transform.cjs');
globalThis.__DA_TEST_DIAGNOSTICS__ = diagnostics;

// Bun-run standalone acceptance scripts use node:assert as well as Bun matchers.
// Keep assertion outcomes attached to the runner's synthetic command scenario.
diagnostics.installDiagnosticAssertions(strictAssert, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });
}
diagnostics.appendRecord('BUN_ASSERTION_ADAPTER', {
  status: 'PASS',
  patchedModules: ['node:assert', 'node:assert/strict']
}, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });

// Route legacy direct `bun:test` imports through the shared adapter so
// existing suites receive per-test AsyncLocalStorage identity without edits.
const bunTestAdapterPath = resolve(fileURLToPath(new URL('./bun-test.mjs', import.meta.url)));
let nativeTestImportAdapterInstalled = false;
try {
  if (typeof Bun?.plugin === 'function') {
    Bun.plugin({
      name: 'dogruadres-test-diagnostics',
      setup(build) {
        build.onLoad({ filter: /\.(?:test|spec)\.[cm]?[jt]sx?$/i }, async ({ path }) => {
          const sourcePath = String(path).split('?')[0];
          if (/[\\/]node_modules[\\/]/.test(sourcePath) ||
              sourcePath.endsWith('/quality/testing/bun-test.mjs') ||
              sourcePath.endsWith('/quality/testing/scenario-context-transform.cjs')) return;
          const original = await Bun.file(sourcePath).text();
          const transformed = scenarioTransformer.instrumentTestSource(original, sourcePath);
          if (!transformed.changed) return;
          const extension = sourcePath.match(/\.([cm]?[jt]sx?)$/i)?.[1]?.toLowerCase() || 'ts';
          const loader = extension.endsWith('tsx') ? 'tsx' :
            extension.endsWith('jsx') ? 'jsx' :
            extension.endsWith('ts') ? 'ts' : 'js';
          diagnostics.appendRecord('BUN_TEST_SOURCE_CONTEXT_INSTRUMENTATION', {
            status: 'PASS',
            testFile: sourcePath,
            callbacks: transformed.callbacks,
            localBindingCheckpoints: transformed.localCaptures
          }, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });
          return { contents: transformed.code, loader };
        });
        build.onResolve(
          { filter: /^(?:test|bun:test)$/, namespace: 'bun' },
          ({ path, importer }) => {
            if (!/^(?:test|bun:test)$/.test(path)) return;
            let importerPath = String(importer || '');
            try {
              if (importerPath.startsWith('file:')) importerPath = fileURLToPath(importerPath);
              else importerPath = resolve(importerPath);
            } catch { /* leave unresolved importer text for the suffix check */ }
            const importerWithoutQuery = importerPath.split('?')[0];
            if (importerWithoutQuery === bunTestAdapterPath ||
                importerWithoutQuery.endsWith('/quality/testing/bun-test.mjs')) {
              return;
            }
            // A query suffix gives each importing test file its own adapter
            // instance, preserving the importer path even when Bun does not
            // expose the source file in its test callback stack.
            const testFile = importerPath.startsWith('file:')
              ? importerPath
              : resolve(importerPath);
            return { path: bunTestAdapterPath + '?da_test_file=' + encodeURIComponent(testFile) };
          }
        );
      }
    });
    nativeTestImportAdapterInstalled = true;
  }
} catch (error) {
  diagnostics.appendRecord('BUN_NATIVE_TEST_IMPORT_ADAPTER', {
    status: 'WARN',
    expected: 'Native bun:test imports are routed through bun-test.mjs',
    actual: 'Bun runtime plugin registration failed',
    error: diagnostics.serializeError(error)
  }, { runner: 'bun:test' });
}
diagnostics.appendRecord('BUN_NATIVE_TEST_IMPORT_ADAPTER', {
  status: nativeTestImportAdapterInstalled ? 'PASS' : 'WARN',
  adapter: 'quality/testing/bun-test.mjs',
  expected: 'Native bun:test imports use per-test lifecycle and assertion correlation',
  actual: nativeTestImportAdapterInstalled ? 'Runtime import resolver registered' : 'Runtime import resolver unavailable'
}, { runner: 'bun:test' });

// Capture the actual Bun runtime once. Test-level start/finish records are
// emitted by bun-test.mjs; native imports are redirected to that adapter by Bun.plugin.
const bunRuntime = diagnostics.runtimeSnapshot();
diagnostics.appendRecord('BUN_RUNTIME_START', {
  runtime: bunRuntime,
  supportedHooks: ['beforeEach', 'afterEach'],
  perTestAdapter: 'createDiagnosticTest'
}, { runner: 'bun:test' });

// Matcher capture is performed by createDiagnosticExpect in bun-test.mjs.
// Keeping it in the adapter preserves the original actual value and avoids
// mutating Bun's process-global matcher prototypes or emitting duplicate gates.
