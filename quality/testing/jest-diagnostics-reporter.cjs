'use strict';

const crypto = require('node:crypto');
const diagnostics = require('./diagnostics.cjs');

class DogruAdresJestDiagnosticsReporter {
  constructor(config) {
    this.globalConfig = config;
    this.startedAt = Date.now();
    this.caseIds = new Map();
  }

  onRunStart(results) {
    diagnostics.appendRecord('RUN_START', {
      runner: 'jest',
      initialState: diagnostics.runtimeSnapshot(),
      expected: { failedTests: 0, runtimeErrorTestSuites: 0 },
      actual: {
        numTotalTestSuites: results.numTotalTestSuites,
        numTotalTests: results.numTotalTests
      }
    }, { runner: 'jest' });
  }

  onTestStart(test) {
    diagnostics.appendRecord('TEST_FILE_START', {
      runner: 'jest',
      testFile: test.path,
      initialState: diagnostics.runtimeSnapshot(),
      inputData: { testFile: test.path }
    }, { runner: 'jest' });
  }

  onTestCaseStart(test, testCase) {
    const key = test.path + '::' + testCase.fullName;
    const testId = crypto.randomUUID();
    this.caseIds.set(key, testId);
    diagnostics.appendRecord('TEST_CASE_START', {
      runner: 'jest',
      testId,
      testName: testCase.fullName,
      testFile: test.path,
      initialState: diagnostics.runtimeSnapshot(),
      inputData: { testName: testCase.fullName, testFile: test.path },
      intermediateGateResults: [],
      expected: { status: 'PASS' },
      actual: { status: 'RUNNING' }
    }, { runner: 'jest' });
  }

  onTestResult(test, result) {
    for (const item of result.testResults || []) {
      const testName = item.fullName || [...(item.ancestorTitles || []), item.title].join(' › ');
      const key = test.testFilePath + '::' + testName;
      const testId = this.caseIds.get(key) || null;
      const status = item.status === 'passed' ? 'PASS'
        : item.status === 'pending' || item.status === 'skipped' ? 'SKIP'
        : item.status === 'todo' ? 'TODO' : 'FAIL';
      const errors = (item.failureDetails || []).map(error => diagnostics.serializeError(error));
      const firstError = errors[0] || null;

      diagnostics.appendRecord('TEST_CASE_' + status, {
        runner: 'jest',
        testId,
        testName,
        testFile: test.testFilePath,
        status,
        durationMs: item.duration ?? null,
        initialState: diagnostics.runtimeSnapshot(),
        inputData: { testName, testFile: test.testFilePath },
        intermediateGateResults: [{
          gate: 'jest-testcase-result',
          expected: { status: 'PASS' },
          actual: { status },
          status: status === 'PASS' ? 'PASS' : status
        }],
        expected: firstError?.expected ?? { status: 'PASS' },
        actual: firstError?.actual ?? { status },
        failureMessages: item.failureMessages || [],
        error: errors
      }, { runner: 'jest' });
    }

    diagnostics.appendRecord('TEST_FILE_FINISH', {
      runner: 'jest',
      testFile: test.testFilePath,
      status: result.numFailingTests || result.testExecError ? 'FAIL' : 'PASS',
      expected: { numFailingTests: 0, testExecError: null },
      actual: {
        numPassingTests: result.numPassingTests,
        numFailingTests: result.numFailingTests,
        numPendingTests: result.numPendingTests,
        numTodoTests: result.numTodoTests,
        testExecError: result.testExecError ? diagnostics.serializeError(result.testExecError) : null
      }
    }, { runner: 'jest' });
  }

  onRunComplete(contexts, results) {
    diagnostics.appendRecord('RUN_FINISH', {
      runner: 'jest',
      status: results.success ? 'PASS' : 'FAIL',
      durationMs: Date.now() - this.startedAt,
      expected: { numFailedTests: 0, numFailedTestSuites: 0 },
      actual: {
        numTotalTests: results.numTotalTests,
        numPassedTests: results.numPassedTests,
        numFailedTests: results.numFailedTests,
        numPendingTests: results.numPendingTests,
        numTodoTests: results.numTodoTests,
        numFailedTestSuites: results.numFailedTestSuites
      }
    }, { runner: 'jest' });
  }

  getLastError() {
    return undefined;
  }
}

module.exports = DogruAdresJestDiagnosticsReporter;
