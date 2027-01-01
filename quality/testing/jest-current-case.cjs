'use strict';
function createCurrentCaseResolver(options = {}) {
  const { getState, resolveLine, sourceScenarioContext, stableTestId } = options;
  for (const [name, value] of Object.entries({ getState, resolveLine, sourceScenarioContext, stableTestId })) {
    if (typeof value !== 'function') throw new TypeError(`createCurrentCaseResolver requires a ${name} function`);
  }
  let cachedKey = null, cachedValue = null, retryUsed = false;
  function reset() { cachedKey = null; cachedValue = null; retryUsed = false; }
  function resolve() {
    const state = getState() || {};
    const testName = state.currentTestName || 'unnamed Jest test';
    const testFile = state.testPath || null;
    const key = JSON.stringify([testFile, testName]);
    if (cachedValue && key === cachedKey) {
      if (cachedValue.line === null && !retryUsed) {
        retryUsed = true;
        const candidate = testFile ? resolveLine(testFile) : null;
        if (Number.isInteger(candidate) && candidate > 0) {
          cachedValue = { ...cachedValue, line: candidate,
            sourceContext: sourceScenarioContext(testFile, testName, candidate) };
        }
      }
      return cachedValue;
    }
    const candidate = testFile ? resolveLine(testFile) : null;
    const line = Number.isInteger(candidate) && candidate > 0 ? candidate : null;
    cachedKey = key;
    retryUsed = line !== null;
    cachedValue = { testId: stableTestId(testFile, testName), testName, testFile, line,
      sourceContext: sourceScenarioContext(testFile, testName, line) };
    return cachedValue;
  }
  return { resolve, reset };
}
module.exports = { createCurrentCaseResolver };
