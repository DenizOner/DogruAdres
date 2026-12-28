'use strict';

const diagnostics = require('./diagnostics.cjs');
const nativeExpect = global.expect;
globalThis.__DA_TEST_DIAGNOSTICS__ = diagnostics;

function currentCase() {
  const state = typeof nativeExpect?.getState === 'function' ? nativeExpect.getState() : {};
  const testName = state.currentTestName || 'unnamed Jest test';
  const testFile = state.testPath || null;
  const sourceContext = diagnostics.sourceScenarioContext(testFile, testName);
  return {
    testId: diagnostics.stableTestId(testFile, testName),
    testName,
    testFile,
    sourceContext
  };
}

diagnostics.setTestContextResolver(currentCase);

if (typeof nativeExpect === 'function') {
  // The same deterministic testcase identity is used by this matcher wrapper
  // and the reporter, so each assertion is traceable to its owning test.
  global.expect = diagnostics.createDiagnosticExpect(nativeExpect, {
    runner: 'jest',
    resolveContext: currentCase
  });
}

function recordCurrentTest() {
  const current = currentCase();
  diagnostics.appendRecord('TEST_CONTEXT_AUTO', {
    runner: 'jest',
    ...current,
    scenario: { name: current.testName, source: 'jest-current-test-name-and-source-index', file: current.testFile, sourceContext: current.sourceContext },
    initialState: { ...diagnostics.runtimeSnapshot(), sourceContext: current.sourceContext },
    inputData: { scenarioName: current.testName, testName: current.testName, testFile: current.testFile, sourceContext: current.sourceContext, captureSource: 'jest-test-state' },
    intermediateGateResults: [],
    expected: { status: 'PASS', source: 'test-completion-contract' },
    actual: { status: 'RUNNING' }
  }, { runner: 'jest' });
}

if (typeof global.beforeEach === 'function') {
  global.beforeEach(recordCurrentTest);
}
