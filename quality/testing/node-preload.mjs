import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');
const nativeTest = require('node:test');

diagnostics.installDiagnosticAssertions(strictAssert, { runner: 'node:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: 'node:test' });
}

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
