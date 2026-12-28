import { createRequire } from 'node:module';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');

// Node's ESM default assert import and CommonJS assert imports reference the
// same built-in object in normal Node test processes. Instrument both forms.
diagnostics.installDiagnosticAssertions(strictAssert, { runner: 'node:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: 'node:test' });
}
