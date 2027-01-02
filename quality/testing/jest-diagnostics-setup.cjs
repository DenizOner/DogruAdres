'use strict';

const diagnostics = require('./diagnostics.cjs');
const { createCurrentCaseResolver } = require('./jest-current-case.cjs');
const nativeExpect = global.expect;
globalThis.__DA_TEST_DIAGNOSTICS__ = diagnostics;

function resolveCurrentTestLine(testFile) {
  const stack = String(new Error().stack || '').split(/\r?\n/);
  for (const frame of stack) {
    if (/jest-diagnostics-setup\.cjs|diagnostics\.cjs/.test(frame)) continue;
    const match = frame.match(/(file:\/\/\/.*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (match) {
      try {
        const { fileURLToPath } = require('node:url');
        if (require('node:path').resolve(fileURLToPath(match[1])) === require('node:path').resolve(testFile)) {
          return Number(match[2]);
        }
      } catch { /* inspect the next frame */ }
    }
    const plain = frame.match(/((?:[A-Za-z]:)?[\\/].*?\.(?:test|spec)\.[cm]?[jt]sx?):(\d+):\d+/i);
    if (plain) {
      try {
        if (require('node:path').resolve(plain[1]) === require('node:path').resolve(testFile)) {
          return Number(plain[2]);
        }
      } catch { /* inspect the next frame */ }
    }
  }
  return null;
}

const currentCaseResolver = createCurrentCaseResolver({
  getState: () => typeof nativeExpect?.getState === 'function' ? nativeExpect.getState() : {},
  resolveLine: resolveCurrentTestLine,
  sourceScenarioContext: diagnostics.sourceScenarioContext,
  stableTestId: diagnostics.stableTestId
});
const currentCase = currentCaseResolver.resolve;
function resetCurrentCaseCache() { currentCaseResolver.reset(); }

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
  global.beforeEach(resetCurrentCaseCache);
  global.beforeEach(recordCurrentTest);
}
