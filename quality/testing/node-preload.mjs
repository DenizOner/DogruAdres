import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');
const nativeTest = require('node:test');
const scenarioTransformer = require('./scenario-context-transform.cjs');
globalThis.__DA_TEST_DIAGNOSTICS__ = diagnostics;

diagnostics.installDiagnosticAssertions(strictAssert, { runner: 'node:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: 'node:test' });
}

/**
 * ESM default imports from node:test capture the original function value,
 * so replacing the module's named export alone cannot wrap those imports.
 * Rewrite only test-source default imports to the already wrapped named
 * export. Namespace and named imports remain unchanged.
 */
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (loaded.format !== 'module' || !url.startsWith('file:') ||
        !/\.(?:test|spec)\.[cm]?[jt]sx?(?:\?|$)/i.test(url) ||
        loaded.source == null) return loaded;

    const original = typeof loaded.source === 'string'
      ? loaded.source
      : Buffer.from(loaded.source).toString('utf8');
    let rewrittenImports = 0;
    let source = original;

    source = source.replace(
      /(\bimport\s+)([A-Za-z_$][\w$]*)(\s+from\s*['"]node:test['"])/g,
      (_match, prefix, localName, suffix) => {
        rewrittenImports++;
        return prefix + '{ test as ' + localName + ' }' + suffix;
      }
    );
    source = source.replace(
      /(\bimport\s+)([A-Za-z_$][\w$]*)(\s*,\s*)\{([^}]*)\}(\s+from\s*['"]node:test['"])/g,
      (_match, prefix, localName, comma, namedImports, suffix) => {
        rewrittenImports++;
        return prefix + '{ test as ' + localName + comma + namedImports.trim() + ' }' + suffix;
      }
    );

    const transformed = scenarioTransformer.instrumentTestSource(source, fileURLToPath(url));
    if (!rewrittenImports && !transformed.changed) return loaded;
    if (transformed.changed) {
      diagnostics.appendRecord('NODE_TEST_SOURCE_CONTEXT_INSTRUMENTATION', {
        status: 'PASS',
        testFile: fileURLToPath(url),
        callbacks: transformed.callbacks,
        localBindingCheckpoints: transformed.localCaptures
      }, { runner: 'node:test' });
    }
    if (rewrittenImports) diagnostics.appendRecord('NODE_TEST_DEFAULT_IMPORT_REWRITE', {
      status: 'PASS',
      testFile: fileURLToPath(url),
      rewrittenDefaultImports: rewrittenImports,
      expected: 'Default node:test registrations route through the shared testcase adapter',
      actual: 'Rewritten to the wrapped named test export'
    }, { runner: 'node:test' });
    return { ...loaded, source: transformed.code };
  }
});

// Wrap named Node test registrations before test modules load. This includes
// legacy tests that import directly from node:test instead of node-test.mjs.
function registrationLocation() {
  const stack = String(new Error().stack || '').split(/\r?\n/);
  for (const line of stack) {
    if (line.includes('node-preload.mjs') || line.includes('diagnostics.cjs')) continue;
    const match = line.match(/((?:file:\/\/\/|[A-Za-z]:[\\/]|\/).*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):(\d+)/i);
    if (match) {
      const location = match[1].replace(/^\s*at\s+/, '');
      let testFile = location;
      try { if (location.startsWith('file:')) testFile = fileURLToPath(location); } catch { /* keep source URL */ }
      return { testFile, line: Number(match[2]) };
    }
  }
  return {};
}

const diagnosticTest = diagnostics.createDiagnosticTest(nativeTest.test, {
  runner: 'node:test',
  resolveContext: registrationLocation
});
nativeTest.test = diagnosticTest;
nativeTest.it = diagnosticTest;
syncBuiltinESMExports();
diagnostics.appendRecord('NODE_TEST_REGISTRATION_ADAPTER', {
  status: 'PASS',
  patchedNamedExports: ['test', 'it'],
  mechanism: 'node:module.syncBuiltinESMExports'
}, { runner: 'node:test' });
