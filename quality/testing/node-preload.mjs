import { createRequire } from 'node:module';
import { syncBuiltinESMExports } from 'node:module';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');
const nativeTest = require('node:test');

// Patch the shared Node built-in assertion objects before test files import them.
diagnostics.installDiagnosticAssertions(strictAssert, { runner: 'node:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: 'node:test' });
}

// Existing named imports are routed through the diagnostic adapter before test modules load.
function registrationLocation() {
  const stack = String(new Error().stack || '').split('\\n');
  for (const line of stack) {
    if (/node-preload\\.mjs|diagnostics\\.cjs/.test(line)) continue;
    const match = line.match(/(file:\\/\\/\\/.*?\\.(?:test|spec)\\.[cm]?[jt]sx?):(\\d+):(\\d+)/i);
    if (match) return { testFile: match[1], line: Number(match[2]) };
  }
  return {};
}

const diagnosticTest = diagnostics.createDiagnosticTest(nativeTest.test, {
  runner: 'node:test',
  resolveContext: registrationLocation
});
try {
  nativeTest.test = diagnosticTest;
  nativeTest.it = diagnosticTest;
  syncBuiltinESMExports();
  diagnostics.appendRecord('NODE_TEST_REGISTRATION_ADAPTER', {
    status: 'PASS',
    patchedNamedExports: ['test', 'it'],
    mechanism: 'node:module.syncBuiltinESMExports'
  }, { runner: 'node:test' });
} catch (error) {
  diagnostics.appendRecord('NODE_TEST_REGISTRATION_ADAPTER', {
    status: 'FAIL',
    expected: 'Named node:test registrations use the shared case wrapper',
    actual: 'Failed to patch builtin exports',
    error: diagnostics.serializeError(error)
  }, { runner: 'node:test' });
  throw error;
}
