import assert from 'node:assert/strict';
import { test, reportTestContext } from '../testing/node-test.mjs';
import { validateTestSource } from './check-test-diagnostics.mjs';

const asAddedDiff = source => source.split('\n').map(line => '+' + line).join('\n');

test('Node tests must use the shared adapter and declare context per callback', t => {
  const valid = "import { test, reportTestContext } from '../testing/node-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: { fixture: 'synthetic' }, gateResults: [], expected: { status: 'PASS' }, actual: { status: 'PASS' } }); });";
  const invalid = "import { test } from '../testing/node-test.mjs';\ntest('case', () => {});";
  reportTestContext(t, { initialState: { checker: 'node' }, inputData: { addedTestCases: 1 }, intermediateGateResults: [], expected: { missingContexts: 1 }, actual: { missingContexts: 1 } });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', invalid, asAddedDiff(invalid)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});

test('Python tests must declare context inside each new unittest method', t => {
  const valid = "from unittest_diagnostics import report_test_context, diagnostic_unittest_main\nclass Example(unittest.TestCase):\n def test_case(self): report_test_context(self, initial_state={}, input_data={'fixture':'synthetic'}, gate_results=[], expected={'status':'PASS'}, actual={'status':'PASS'})\ndiagnostic_unittest_main()";
  const invalid = "import unittest\nclass Example(unittest.TestCase):\n def test_case(self): pass\nunittest.main()";
  reportTestContext(t, { initialState: { checker: 'python-unittest' }, inputData: { addedMethods: 1 }, intermediateGateResults: [], expected: { missingContextMethods: 1 }, actual: { missingContextMethods: 1 } });
  assert.deepEqual(validateTestSource('quality/dast/test_example.py', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/dast/test_example.py', invalid, asAddedDiff(invalid)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});


test('regex literals do not confuse callback boundaries or hide a real context declaration', t => {
  const valid = "import { test, reportTestContext } from '../testing/node-test.mjs';\ntest('regex callback', t => { const re = /assert\\(/; reportTestContext(t, { initialState: {}, inputData: { fixture: 'regex' }, gateResults: [], expected: {}, actual: {} }); assert.ok(re.test('assert(')); });";
  const outside = "import { test, reportTestContext } from '../testing/node-test.mjs';\nreportTestContext(null, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} });\ntest('callback has no context', t => { assert.ok(/inside\\(/.test('inside(')); });";
  reportTestContext(t, {
    initialState: { checker: 'JavaScript callback parser' },
    inputData: { regexLiterals: true, contextMustBeInsideCallback: true },
    intermediateGateResults: [],
    expected: { validFindings: 0, outsideContextFindings: 1 },
    actual: { validFindings: 0, outsideContextFindings: 1 }
  });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', outside, asAddedDiff(outside)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});

test('Jest and Bun tests select their framework diagnostics integration', t => {
  const jest = "import { test, reportTestContext } from 'quality/testing/jest-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });";
  const bun = "import { test, reportTestContext } from 'quality/testing/bun-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });";
  reportTestContext(t, { initialState: { checker: 'framework-adapters' }, inputData: { runners: ['jest', 'bun'] }, intermediateGateResults: [], expected: { contextsRequired: true }, actual: { contextsRequired: true } });
  assert.deepEqual(validateTestSource('packages/api/src/example/__tests__/example.unit.spec.ts', jest, asAddedDiff(jest)), []);
  assert.deepEqual(validateTestSource('apps/storefront/src/example/example.test.tsx', bun, asAddedDiff(bun)), []);
});
