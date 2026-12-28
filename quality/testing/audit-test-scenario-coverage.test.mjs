import assert from 'node:assert/strict';
import { test, reportTestContext } from './node-test.mjs';
import { summarize } from './audit-test-scenario-coverage.mjs';

test('repository audit summary reports source-only missing explicit scenario contexts', t => {
  reportTestContext(t, {
    initialState: { audit: 'summary-aggregation', fixtures: 'synthetic' },
    inputData: {
      files: 1,
      registrations: 3,
      explicitContexts: 1,
      missingSourceDeclaredContexts: 2
    },
    intermediateGateResults: [
      { gate: 'source-context-count', expected: 2, actual: 2, status: 'PASS' }
    ],
    expected: {
      sourceMissingExplicitContexts: 2,
      testRegistrationsMissingExplicitScenarioContext: 0
    },
    actual: {
      sourceMissingExplicitContexts: 2,
      testRegistrationsMissingExplicitScenarioContext: 0
    }
  });

  const result = summarize([{
    path: 'quality/example.test.mjs',
    grade: 'FULL_AUTO',
    changedInPr: true,
    testCaseRegistrations: 3,
    explicitScenarioContexts: 1,
    completeDeclaredContextCases: 3,
    sourceExplicitScenarioContexts: 1,
    sourceDeclaredCompleteContextCases: 3,
    adapterDeclaredContextCases: 3,
    automaticStructuredContextCases: 3,
    fixtureStateCaptureCases: 1,
    declaredInitialStateCases: 1,
    missingDeclaredContexts: [],
    missingSourceDeclaredContexts: [
      { name: 'scenario-a', line: 10 },
      { name: 'scenario-b', line: 20 }
    ],
    sourceContextSupportedCases: 3,
    sourceContextMatchedCases: 3,
    sourceContextPartialCases: 0,
    sourceContextUnavailableCases: 0,
    sourceFixtureInventoryCases: 3,
    sourceFixtureInventoryUnresolvedCases: 0,
    sourceFixtureInventoryStatusCounts: { resolved: 3 },
    sourceFixtureDeclarationCases: 3,
    sourceLiteralFixtureEvidenceCases: 2,
    safeLiteralInputEvidenceCases: 2,
    safeLiteralInputValueCount: 7,
    safeLiteralInputScannedCases: 3,
    safeLiteralInputMissingCases: 1,
    sourceSetupHookFixtureCases: 1,
    javascriptTestCaseRegistrations: 3,
    sourceTestBodyEvidenceCases: 3,
    sourceFixtureDeclarationCount: 8,
    sourceLiteralFixtureValueCount: 7,
    completeScenarioReportCases: 3,
    parameterizedRegistrations: 0,
    sourceReadFailures: 0
  }], 1, 1, {});

  assert.equal(result.sourceMissingExplicitContexts, 2);
  assert.equal(result.testRegistrationsMissingExplicitScenarioContext, 0);
  assert.equal(result.completeScenarioReportCoveragePercent, 100);
  assert.equal(result.sourceContextScenarioMatchCoveragePercent, 100);
});
