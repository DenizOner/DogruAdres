import { createRequire } from 'node:module';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');

// Patch the shared Node built-in assertion objects before test files import
// them. Assertion failures remain failures; only diagnostic records are added.
diagnostics.installDiagnosticAssertions(strictAssert, { runner: 'node:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: 'node:test' });
}
