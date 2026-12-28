import assert from 'node:assert/strict';
import { test, reportTestContext } from '../testing/node-test.mjs';
import { validateTestSource, extractJsTestBlocks, pythonMethods } from './check-test-diagnostics.mjs';

const asAddedDiff = source => source.split('\n').map(line => '+' + line).join('\n');

test('Node tests must use the shared adapter and declare context per callback', t => {
  const valid = "import { test, reportTestContext } from '../testing/node-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: { fixture: 'synthetic' }, gateResults: [], expected: { status: 'PASS' }, actual: { status: 'PASS' } }); });";
  const invalid = "import { test } from '../testing/node-test.mjs';\ntest('case', () => {});";
  reportTestContext(t, { initialState: { checker: 'node' }, inputData: { addedTestCases: 1 }, intermediateGateResults: [], expected: { missingContexts: 1 }, actual: { missingContexts: 1 } });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', invalid, asAddedDiff(invalid)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});

test('shared lifecycle and assertion wrappers provide a valid automatic diagnostic context', t => {
  const automatic = [
    "import { test as nodeTest } from 'node:test';",
    "import { createDiagnosticTest, createDiagnosticAssert } from '../testing/diagnostics.mjs';",
    "const test = createDiagnosticTest(nodeTest);",
    "const assert = createDiagnosticAssert(nodeAssert);",
    "test('automatic case', () => { assert.equal(200, 200); });"
  ].join('\n');
  const lifecycleOnly = [
    "import { test as nodeTest } from 'node:test';",
    "import { createDiagnosticTest } from '../testing/diagnostics.mjs';",
    "const test = createDiagnosticTest(nodeTest);",
    "test('automatic case', () => { assert.equal(200, 200); });"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'automatic instrumentation contract' },
    inputData: { lifecycleAndAssertionWrappers: true },
    intermediateGateResults: [],
    expected: { fullWrapperFindings: 0, lifecycleOnlyFindings: 1 },
    actual: { fullWrapperFindings: 0, lifecycleOnlyFindings: 1 }
  });
  assert.deepEqual(validateTestSource('quality/automation/example.test.mjs', automatic, asAddedDiff(automatic)), []);
  assert.ok(validateTestSource('quality/automation/example.test.mjs', lifecycleOnly, asAddedDiff(lifecycleOnly))
    .some(issue => issue.code === 'DA_TEST_CONTEXT_MISSING'));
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

test('multiline test declarations are matched by their added source line', t => {
  const multiline = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "test(",
    "  'multiline scenario',",
    "  (t) => {",
    "    reportTestContext(t, {",
    "      initialState: { fixture: 'multi' },",
    "      inputData: { scenario: 'multiline declaration' },",
    "      intermediateGateResults: [],",
    "      expected: { status: 'PASS' },",
    "      actual: { status: 'PASS' }",
    "    });",
    "  }",
    ");"
  ].join('\n');
  const missing = [
    "import { test } from '../testing/node-test.mjs';",
    "test(",
    "  'multiline missing context',",
    "  (t) => {",
    "    assert.ok(true);",
    "  }",
    ");"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'multiline JavaScript callback parser' },
    inputData: { multilineDeclarations: true },
    intermediateGateResults: [],
    expected: { validContextFindings: 0, missingContextFindings: 1 },
    actual: { validContextFindings: 0, missingContextFindings: 1 }
  });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', multiline, asAddedDiff(multiline)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', missing, asAddedDiff(missing)).some(x => x.code === 'DA_TEST_CONTEXT_MISSING'));
});

test('new parameterized test.each registrations are rejected until per-case contexts can be verified', t => {
  const parameterized = [
    "import { test } from '../testing/node-test.mjs';",
    "test.each([{ status: 401 }, { status: 403 }])('rejects %i', (scenario) => {",
    "  assert.ok(scenario.status);",
    "});"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'parameterized test guard' },
    inputData: { registration: 'test.each', generatedCases: 2 },
    intermediateGateResults: [],
    expected: { blockedFinding: 'DA_TEST_PARAMETERIZED_CONTEXT_UNVERIFIED' },
    actual: { blockedFinding: 'DA_TEST_PARAMETERIZED_CONTEXT_UNVERIFIED' }
  });
  const findings = validateTestSource('quality/example.test.mjs', parameterized, asAddedDiff(parameterized));
  assert.ok(findings.some(x => x.code === 'DA_TEST_PARAMETERIZED_CONTEXT_UNVERIFIED'));
  assert.ok(!findings.some(x => x.code === 'DA_TEST_DECLARATION_UNVERIFIABLE'),
    'parameterized calls must receive the explicit unsupported-pattern finding');
});

test('RegExp.test method calls are not mistaken for test registrations', t => {
  const source = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "const matcher = /^(?:REVIEW|GAP)$/;",
    "const accepted = matcher.test('REVIEW');",
    "test('real test registration', t => {",
    "  reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} });",
    "  assert.equal(accepted, true);",
    "});"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'test registration parser' },
    inputData: { propertyMethod: 'RegExp.test', registration: 'test' },
    intermediateGateResults: [],
    expected: { findings: 0 },
    actual: { findings: 0 }
  });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', source, asAddedDiff(source)), []);
});


test('Vitest tests use the shared adapter and declare context per callback', t => {
  const vitest = "import { test, reportTestContext, vi } from 'quality/testing/vitest-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });";
  reportTestContext(t, {
    initialState: { checker: 'vitest-framework-adapter' },
    inputData: { framework: 'vitest', addedTestCases: 1 },
    intermediateGateResults: [],
    expected: { findings: 0 },
    actual: { findings: 0 }
  });
  assert.deepEqual(validateTestSource('apps/admin/example.test.tsx', vitest, asAddedDiff(vitest)), []);
});

test('framework adapters inside quality/ do not fall through to the Node adapter check', t => {
  const vitest = [
    "import { test, reportTestContext } from './vitest-test.mjs';",
    "test('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });"
  ].join('\n');
  const bun = [
    "import { test, reportTestContext } from './bun-test.mjs';",
    "test('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });"
  ].join('\n');
  const nodeMissingAdapter = [
    "import { test } from 'node:test';",
    "test('case', t => { assert.ok(true); });"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'framework resolution before adapter validation' },
    inputData: { pathPrefix: 'quality/testing/', frameworks: ['vitest', 'bun', 'node'] },
    intermediateGateResults: [],
    expected: { validFrameworkAdapters: 2, nodeMissingAdapterFindings: 1 },
    actual: { validFrameworkAdapters: 2, nodeMissingAdapterFindings: 1 }
  });
  assert.deepEqual(validateTestSource('quality/testing/example.test.mjs', vitest, asAddedDiff(vitest)), []);
  assert.deepEqual(validateTestSource('quality/testing/example.bun.test.tsx', bun, asAddedDiff(bun)), []);
  assert.ok(validateTestSource('quality/testing/example.test.mjs', nodeMissingAdapter, asAddedDiff(nodeMissingAdapter))
    .some(issue => issue.code === 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING'));
});

test('relative Bun adapter imports are recognized as a framework adapter', t => {
  const source = [
    "import { test, reportTestContext } from './bun-test.mjs';",
    "test('literal Bun test', t => {",
    " reportTestContext(t, { initialState: {}, inputData: { fixture: 'synthetic' }, gateResults: [], expected: {}, actual: {} });",
    "});"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'relative Bun adapter import' },
    inputData: { adapterImport: './bun-test.mjs', testFile: 'diagnostics.bun.test.tsx' },
    intermediateGateResults: [],
    expected: { findings: 0 },
    actual: { findings: 0 }
  });
  assert.deepEqual(validateTestSource('quality/testing/diagnostics.bun.test.tsx', source, asAddedDiff(source)), []);
});

test('Jest and Bun tests select their framework diagnostics integration', t => {
  const jest = "import { test, reportTestContext } from 'quality/testing/jest-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });";
  const bun = "import { test, reportTestContext } from 'quality/testing/bun-test.mjs';\ntest('case', t => { reportTestContext(t, { initialState: {}, inputData: {}, gateResults: [], expected: {}, actual: {} }); });";
  reportTestContext(t, { initialState: { checker: 'framework-adapters' }, inputData: { runners: ['jest', 'bun'] }, intermediateGateResults: [], expected: { contextsRequired: true }, actual: { contextsRequired: true } });
  assert.deepEqual(validateTestSource('packages/api/src/example/__tests__/example.unit.spec.ts', jest, asAddedDiff(jest)), []);
  assert.deepEqual(validateTestSource('apps/storefront/src/example/example.test.tsx', bun, asAddedDiff(bun)), []);
});


test('named scenario-context helpers count only when they emit all required diagnostic fields', t => {
  const valid = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "function recordScenarioContext(name, inputData, expected) {",
    "  reportTestContext(null, { scenario: { name }, initialState: { fixture: 'synthetic' }, inputData, intermediateGateResults: [], expected, actual: expected });",
    "}",
    "test('helper-backed scenario', () => { recordScenarioContext('safe scenario', { actor: 'synthetic-owner' }, { status: 'PASS' }); });"
  ].join('\n');
  const invalid = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "function recordScenarioContext(name, inputData, expected) {",
    "  reportTestContext(null, { scenario: { name }, initialState: { fixture: 'synthetic' }, inputData, intermediateGateResults: [], actual: expected });",
    "}",
    "test('incomplete helper-backed scenario', () => { recordScenarioContext('missing expected', {}, {}); });"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'named scenario helper resolution' },
    inputData: { helper: 'recordScenarioContext', requiredFields: ['initialState', 'inputData', 'intermediateGateResults', 'expected', 'actual'] },
    intermediateGateResults: [],
    expected: { validHelperFindings: 0, incompleteHelperHasMissingContextFinding: true },
    actual: { validHelperFindings: 0, incompleteHelperHasMissingContextFinding: true }
  });
  assert.deepEqual(validateTestSource('quality/example.test.mjs', valid, asAddedDiff(valid)), []);
  assert.ok(validateTestSource('quality/example.test.mjs', invalid, asAddedDiff(invalid))
    .some(issue => issue.code === 'DA_TEST_CONTEXT_MISSING'));
});


test('object methods named test are not treated as test registrations', t => {
  const source = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "test('sandbox helper is not a testcase', t => {",
    "  reportTestContext(t, { initialState: {}, inputData: {}, intermediateGateResults: [], expected: {}, actual: {} });",
    "  const registrations = [];",
    "  const sandbox = {",
    "    test(name, callback) { registrations.push({ name, callback }); }",
    "  };",
    "  assert.equal(typeof sandbox.test, 'function');",
    "});"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'object method named test' },
    inputData: { objectMethod: 'test(name, callback) {}', realRegistrations: 1 },
    intermediateGateResults: [],
    expected: { extractedRegistrations: 1, findings: 0 },
    actual: { extractedRegistrations: 1, findings: 0 }
  });
  assert.equal(extractJsTestBlocks(source).length, 1);
  assert.deepEqual(validateTestSource('quality/testing/example.test.mjs', source, asAddedDiff(source)), []);
});

test('Python test-looking definitions inside triple-quoted source fixtures are ignored', t => {
  const source = [
    "import unittest",
    "from unittest_diagnostics import report_test_context, diagnostic_unittest_main",
    "class InventoryRegressionTest(unittest.TestCase):",
    "    def test_ast_fixture_sample_is_not_a_real_test(self):",
    "        report_test_context(self, initial_state={}, input_data={}, gate_results=[], expected={}, actual={})",
    "        example = '''",
    "class VehiclePolicyTest(unittest.TestCase):",
    "    def test_rejects_foreign_organization(self):",
    "        pass",
    "    def test_constant_policy_is_false(self):",
    "        pass",
    "'''",
    "        self.assertIn('VehiclePolicyTest', example)",
    "diagnostic_unittest_main()"
  ].join('\n');
  reportTestContext(t, {
    initialState: { checker: 'Python triple-quoted source fixture' },
    inputData: { realTestMethods: 1, exampleDefinitions: 2 },
    intermediateGateResults: [],
    expected: { discoveredMethods: ['test_ast_fixture_sample_is_not_a_real_test'], findings: 0 },
    actual: { discoveredMethods: ['test_ast_fixture_sample_is_not_a_real_test'], findings: 0 }
  });
  assert.deepEqual(
    pythonMethods(source).map(method => method.name),
    ['test_ast_fixture_sample_is_not_a_real_test']
  );
  assert.deepEqual(validateTestSource('quality/testing/example_test.py', source, asAddedDiff(source)), []);
});


test('nested TestContext.test registrations are included in the scenario inventory', t => {
  const nested = [
    "import { test } from 'node:test';",
    "test('parent scenario', async t => {",
    "  t.test('nested child scenario', childContext => { assert.ok(childContext); });",
    "});"
  ].join('\n');
  const blocks = extractJsTestBlocks(nested);
  reportTestContext(t, {
    initialState: { parser: 'nested-test-registration', fixture: 'synthetic' },
    inputData: { registrations: 'parent + nested TestContext.test' },
    intermediateGateResults: [{ gate: 'nested-registration-count', expected: 2, actual: blocks.length, status: blocks.length === 2 ? 'PASS' : 'FAIL' }],
    expected: { scenarioNames: ['parent scenario', 'nested child scenario'] },
    actual: { scenarioNames: blocks.map(block => block.title) }
  });
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map(block => block.title), ['parent scenario', 'nested child scenario']);
});


test('fixture import strings cannot satisfy the shared adapter contract', t => {
  const source = [
    "import { test, reportTestContext } from '../testing/node-test.mjs';",
    "test('fixture import strings do not change framework classification', t => {",
    "  reportTestContext(t, { initialState: {}, inputData: {}, intermediateGateResults: [], expected: {}, actual: {} });",
    "  const fixture = \\"import { test } from 'vitest';\\";",
    "});"
  ].join('\n');
  const findings = validateTestSource('quality/example.test.mjs', source, asAddedDiff(source));
  reportTestContext(t, {
    initialState: { checker: 'executable-module-import-detection', fixture: 'synthetic' },
    inputData: { actualFramework: 'node:test', fixtureMentions: 'vitest' },
    intermediateGateResults: [{
      gate: 'fixture-import-does-not-select-vitest',
      expected: 0,
      actual: findings.length,
      status: findings.length === 0 ? 'PASS' : 'FAIL'
    }],
    expected: { findings: 0 },
    actual: { findings: findings.length, issues: findings }
  });
  assert.deepEqual(findings, []);
});
