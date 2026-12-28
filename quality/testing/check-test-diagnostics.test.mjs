import assert from 'node:assert/strict';
import { test } from '../testing/node-test.mjs';
import { validateTestSource } from './check-test-diagnostics.mjs';

const asAddedDiff = source => source.split('\n').map(line => '+' + line).join('\n');

test('Node tests must use the adapter and declare per-case context', t => {
  const valid = "import { test, reportTestContext } from '../testing/node-test.mjs';\ntest('case', t => { reportTestContext(t, { inputData: { fixture: 'synthetic' } }); });";
  const noContext = "import { test } from '../testing/node-test.mjs';\ntest('case', () => {});";
  reportTestContext(t, {
    initialState: { checker: 'node', fixture: 'synthetic' },
    inputData: { addedTests: 1, contextCalls: 1 },
    expected: { validFindings: 0, missingContextFindings: 1 },
    actual: { validFindings: 0, missingContextFindings: 1 }
  });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', noContext, asAddedDiff(noContext)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});

test('Python tests must declare context and use the shared runner', t => {
  const valid = "from unittest_diagnostics import report_test_context, diagnostic_unittest_main\nclass Example(unittest.TestCase):\n def test_case(self): report_test_context(self, input_data={'fixture':'synthetic'})\ndiagnostic_unittest_main()";
  const invalid = "import unittest\nclass Example(unittest.TestCase):\n def test_case(self): pass\nunittest.main()";
  reportTestContext(t, {
    initialState: { checker: 'python-unittest', fixture: 'synthetic' },
    inputData: { addedTestCases: 1, contextCalls: 1 },
    expected: { validFindings: 0, invalidContextFinding: 1 },
    actual: { validFindings: 0, invalidContextFinding: 1 }
  });
  assert.deepEqual(validateTestSource('quality/dast/test_example.py', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/dast/test_example.py', invalid, asAddedDiff(invalid)).length > 0);
});

test('Jest and Bun test files select their native adapters and context', t => {
  const jest = "import { test, reportTestContext } from 'quality/testing/jest-test.mjs';\ntest('case', t => { reportTestContext(t, {}); });";
  const bun = "import { test, reportTestContext } from 'quality/testing/bun-test.mjs';\ntest('case', t => { reportTestContext(t, {}); });";
  reportTestContext(t, {
    initialState: { checker: 'framework-adapters', fixture: 'synthetic' },
    inputData: { runners: ['jest', 'bun'], addedTestCases: 2, contextCalls: 2 },
    expected: { validFindings: 0 },
    actual: { validFindings: 0 }
  });
  assert.deepEqual(validateTestSource('packages/api/src/example/__tests__/example.unit.spec.ts', jest, asAddedDiff(jest)), []);
  assert.deepEqual(validateTestSource('apps/storefront/src/example/example.test.tsx', bun, asAddedDiff(bun)), []);
});
