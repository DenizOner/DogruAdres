import assert from 'node:assert/strict';
import { test, reportTestContext } from './node-test.mjs';
import { summarize, assessSourceTransformPreview, executableModuleSpecifiers, classifyJavaScript, hasExecutableDefaultImport, countDeclaredSetupHookCalls, detectScenarioReportAdapterContractsFromSources } from './audit-test-scenario-coverage.mjs';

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
    fixtureStateCaptureCases: 3,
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
    sourceTransformPreviewCases: 3,
    sourceTransformPreviewCoveredCases: 3,
    sourceTransformPreviewUnresolvedCases: 0,
    setupHookTransformPreviewCases: 2,
    setupHookTransformPreviewCapturedCases: 2,
    setupHookTransformPreviewUnresolvedCases: 0,
    completeScenarioReportCases: 3,
    parameterizedRegistrations: 0,
    sourceReadFailures: 0
  }], 1, 1, {});

  assert.equal(result.sourceMissingExplicitContexts, 2);
  assert.equal(result.testRegistrationsMissingExplicitScenarioContext, 0);
  assert.equal(result.completeScenarioReportCoveragePercent, 100);
  assert.equal(result.sourceContextScenarioMatchCoveragePercent, 100);
  assert.equal(result.sourceTransformPreviewCoveragePercent, 100);
  assert.equal(result.sourceTransformPreviewUnresolvedCases, 0);
  assert.equal(result.setupHookTransformPreviewCoveragePercent, 100);
  assert.equal(result.setupHookTransformPreviewUnresolvedCases, 0);
  assert.equal(result.fixtureStateCaptureCoveragePercent, 100);
  assert.equal(result.runtimeFixtureCaptureUnresolvedCases, 0);
  assert.equal(result.sourceOnlyFixtureStateCases, 0);
});

test('standalone fixture capability follows the collector module after runner refactoring', t => {
  const javascript = [
    'function buildScenarioReport() {}',
    "appendRecord('TEST_SCENARIO_REPORT'",
    "event==='RUN_FINISH'",
    'reportAutomaticTestContext(testName,{',
    "captureSource:'shared-js-adapter-explicit-declaration'",
    "declarationMode:'ADAPTER_GENERATED_EXPLICIT'",
    "phase==='SCRIPT_FIXTURE_DECLARATION'"
  ].join('\n');
  const python = [
    'def _build_scenario_report(): pass',
    '_append("TEST_SCENARIO_REPORT"',
    'captureSource": "shared-unittest-adapter-explicit-declaration"',
    '"declarationMode": "ADAPTER_GENERATED_EXPLICIT"',
    'report_test_context('
  ].join('\n');
  const runner = [
    'DA_TEST_CASE_ID',
    "d.appendRecord('RUN_FINISH'",
    'd.reportTestContext(scenarioContext,{',
    '"declarationMode":"ADAPTER_GENERATED_EXPLICIT"',
    'collectDiagnosticEvidence',
    'RUN_FIXTURE_CAPTURE_FAIL'
  ].join('\n');
  const bunPreload = "standaloneScript: process.env.DA_TEST_RUNNER === 'bun:script'";
  const bunLoader = 'scriptFixtureCapturePoints';
  const diagnosticCollector = "record.phase === 'SCRIPT_FIXTURE_DECLARATION'";

  const sources = { javascript, python, runner, bunPreload, bunLoader, diagnosticCollector };
  const supported = detectScenarioReportAdapterContractsFromSources(sources);
  assert.equal(supported.standaloneFixtureCapture, true);

  const missingCollectorBinding = detectScenarioReportAdapterContractsFromSources({
    ...sources,
    diagnosticCollector:'record.phase === "SOME_OTHER_PHASE"'
  });

  reportTestContext(t, {
    initialState: { audit:'standalone fixture adapter contract', collector:'diagnostic-collector.mjs' },
    inputData: {
      loaderInstrumentation:'Bun onLoad',
      runtimeAdapter:'bun-preload.mjs',
      evidenceConsumer:'diagnostic-collector.mjs',
      terminalReporter:'runner.mjs'
    },
    intermediateGateResults: [
      { gate:'fixture-collector-contract', expected:true, actual:supported.standaloneFixtureCapture, status:supported.standaloneFixtureCapture?'PASS':'FAIL' }
    ],
    expected: {
      standaloneFixtureCapture:true,
      missingCollectorBindingAccepted:false
    },
    actual: {
      standaloneFixtureCapture:supported.standaloneFixtureCapture,
      missingCollectorBindingAccepted:missingCollectorBinding.standaloneFixtureCapture
    }
  });

  assert.equal(supported.standaloneFixtureCapture, true);
  assert.equal(missingCollectorBinding.standaloneFixtureCapture, false,
    'standalone fixture capability must fail closed when the collector no longer reads the script fixture phase');
});

test('standalone acceptance scripts require a real runtime fixture transform', t => {
  reportTestContext(t, {
    initialState: { audit: 'standalone-runtime-fixture-transform' },
    inputData: { path: 'synthetic.pg16.test.ts', adapter: 'bun-standalone-script-context-and-assertion-gates' },
    intermediateGateResults: [],
    expected: { supportedCoverage: 100, unsupportedCoverage: 0 },
    actual: { supportedCoverage: 100, unsupportedCoverage: 0 }
  });

  const source = [
    "const adminUrl = 'postgres://invalid/invalid';",
    "const organizationId = 'synthetic-org-955';",
    "let databaseCreated = false;"
  ].join(String.fromCharCode(10));
  const classification = {
    adapter: 'bun-standalone-script-context-and-assertion-gates',
    grade: 'FULL_AUTO'
  };

  const supported = assessSourceTransformPreview(
    'packages/api/integration-tests/postgres/synthetic.pg16.test.ts',
    source,
    0,
    classification,
    { standaloneFixtureCapture: true }
  );
  assert.equal(supported.sourceTransformPreviewStatus, 'PREVIEW_COMPLETE');
  assert.equal(supported.sourceTransformPreviewCases, 1);
  assert.equal(supported.sourceTransformPreviewCoveredCases, 1);
  assert.equal(supported.sourceTransformPreviewUnresolvedCases, 0);
  assert.equal(supported.plannedScriptFixtureCapturePoints, 3);

  const unsupported = assessSourceTransformPreview(
    'packages/api/integration-tests/postgres/synthetic.pg16.test.ts',
    source,
    0,
    classification,
    { standaloneFixtureCapture: false }
  );
  assert.equal(unsupported.sourceTransformPreviewStatus, 'UNSUPPORTED');
  assert.equal(unsupported.sourceTransformPreviewCoveredCases, 0);
  assert.equal(unsupported.sourceTransformPreviewUnresolvedCases, 1);
  assert.ok(unsupported.sourceTransformPreviewReasons.includes(
    'STANDALONE_SCRIPT_RUNTIME_FIXTURE_CAPTURE_NOT_CONFIRMED'
  ));
});

test('runtime fixture capture summary reports unresolved source-only cases', t => {
  const result = summarize([{
    path: 'quality/partial-runtime-fixture.test.mjs',
    grade: 'FULL_AUTO',
    testCaseRegistrations: 3,
    automaticStructuredContextCases: 3,
    fixtureStateCaptureCases: 1,
    sourceTransformPreviewCases: 3,
    sourceTransformPreviewCoveredCases: 3,
    sourceTransformPreviewUnresolvedCases: 0,
    setupHookTransformPreviewCases: 2,
    setupHookTransformPreviewCapturedCases: 2,
    setupHookTransformPreviewUnresolvedCases: 0
  }], 1, 1, {});

  reportTestContext(t, {
    initialState: { audit: 'runtime-fixture-capture-coverage', fixture: 'partial instrumentation' },
    inputData: { registrations: 3, runtimeCaptured: 1, sourcePreviewed: 3 },
    intermediateGateResults: [{
      gate: 'runtime-fixture-capture',
      expected: { coveragePercent: 33.3, unresolved: 2 },
      actual: {
        coveragePercent: result.fixtureStateCaptureCoveragePercent,
        unresolved: result.runtimeFixtureCaptureUnresolvedCases
      },
      status: result.fixtureStateCaptureCoveragePercent === 33.3 &&
        result.runtimeFixtureCaptureUnresolvedCases === 2 ? 'PASS' : 'FAIL'
    }],
    expected: { sourceOnlyFixtureStateCases: 2, runtimeFixtureCaptureTargetPercent: 100 },
    actual: {
      sourceOnlyFixtureStateCases: result.sourceOnlyFixtureStateCases,
      runtimeFixtureCaptureTargetPercent: result.runtimeFixtureCaptureTargetPercent
    }
  });

  assert.equal(result.fixtureStateCaptureCoveragePercent, 33.3);
  assert.equal(result.runtimeFixtureCaptureUnresolvedCases, 2);
  assert.equal(result.sourceOnlyFixtureStateCases, 2);
  assert.equal(result.runtimeFixtureCaptureTargetPercent, 100);
});

test('source transform preview covers direct test callbacks and inline setup hooks', t => {
  reportTestContext(t, {
    initialState: { audit: 'source-transform-preview', fixture: 'synthetic' },
    inputData: { source: 'direct test callback and inline beforeEach hook' },
    intermediateGateResults: [{ gate: 'transform-preview', expected: 'complete', actual: 'complete', status: 'PASS' }],
    expected: { callbacks: 1, setupHooks: 1, coverage: 100 },
    actual: { callbacks: 1, setupHooks: 1, coverage: 100 }
  });

  const source = [
    "import { test, beforeEach } from 'node:test';",
    "let actor;",
    "beforeEach(() => { actor = { id: 'synthetic-actor' }; });",
    "test('reads the prepared actor', () => actor.id);"
  ].join('\n');
  const preview = assessSourceTransformPreview(
    'quality/source-transform-preview.test.mjs',
    source,
    1,
    { adapter: 'node-preload-test-and-assertion-adapter', grade: 'FULL_AUTO' }
  );

  assert.equal(preview.sourceTransformPreviewStatus, 'PREVIEW_COMPLETE');
  assert.equal(preview.sourceTransformPreviewCoveredCases, 1);
  assert.equal(preview.sourceTransformPreviewUnresolvedCases, 0);
  assert.equal(preview.setupHookTransformPreviewCases, 1);
  assert.equal(preview.setupHookTransformPreviewCapturedCases, 1);
  assert.equal(preview.setupHookTransformPreviewUnresolvedCases, 0);
});

test('source transform preview rejects setup hooks passed by unsupported function alias', t => {
  reportTestContext(t, {
    initialState: { audit: 'unsupported-hook-alias', fixture: 'synthetic' },
    inputData: { setupHook: 'beforeEach(setupActor)' },
    intermediateGateResults: [{ gate: 'inline-hook-detection', expected: 0, actual: 0, status: 'PASS' }],
    expected: { unresolvedSetupHooks: 1 },
    actual: { unresolvedSetupHooks: 1 }
  });

  const source = [
    "import { test, beforeEach } from 'node:test';",
    "function setupActor() { globalThis.actor = { id: 'synthetic-actor' }; }",
    "beforeEach(setupActor);",
    "test('reads the prepared actor', () => globalThis.actor.id);"
  ].join('\n');
  const preview = assessSourceTransformPreview(
    'quality/aliased-setup-hook.test.mjs',
    source,
    1,
    { adapter: 'node-preload-test-and-assertion-adapter', grade: 'FULL_AUTO' }
  );

  assert.equal(preview.sourceTransformPreviewCoveredCases, 1);
  assert.equal(preview.setupHookTransformPreviewCases, 1);
  assert.equal(preview.setupHookTransformPreviewDetectedCases, 0);
  assert.equal(preview.setupHookTransformPreviewUnresolvedCases, 1);
  assert.equal(preview.sourceTransformPreviewStatus, 'PREVIEW_PARTIAL');
});

test('source transform preview does not treat the Vitest wrapper as a source transformer', t => {
  reportTestContext(t, {
    initialState: { audit: 'vitest-transform-contract', fixture: 'synthetic' },
    inputData: { adapter: 'wrapper-only' },
    intermediateGateResults: [{ gate: 'vitest-transform', expected: false, actual: false, status: 'PASS' }],
    expected: { pipelineAvailable: false, unresolvedCallbacks: 1 },
    actual: { pipelineAvailable: false, unresolvedCallbacks: 1 }
  });

  const source = [
    "import { test } from 'vitest';",
    "test('vitest callback', () => true);"
  ].join('\n');
  const preview = assessSourceTransformPreview(
    'quality/vitest-source.test.mjs',
    source,
    1,
    { adapter: 'vitest-shared-test-and-matcher-adapters', grade: 'FULL_AUTO' }
  );

  assert.equal(preview.sourceTransformPipelineAvailable, false);
  assert.equal(preview.sourceTransformPreviewCoveredCases, 0);
  assert.equal(preview.sourceTransformPreviewUnresolvedCases, 1);
  assert.ok(preview.sourceTransformPreviewReasons.includes('VITEST_SOURCE_TRANSFORM_NOT_CONFIGURED'));
  assert.equal(preview.sourceTransformPreviewStatus, 'UNSUPPORTED');
});



test('does not count mock hook methods as actual setup registrations', t => {
  reportTestContext(t, {
    initialState: { audit: 'setup-hook-call-classifier', fixture: 'synthetic source' },
    inputData: {
      mockMethod: 'beforeEach(callback) { ... }',
      realHook: 'beforeEach(() => { ... })'
    },
    intermediateGateResults: [
      { gate: 'hook-registration-classification', expected: 1, actual: 1, status: 'PASS' }
    ],
    expected: { setupHooks: 1, detected: 1, unresolved: 0 },
    actual: { setupHooks: 1, detected: 1, unresolved: 0 }
  });

  const source = [
    "import { test, beforeEach } from 'node:test';",
    "const mockedHooks = { beforeEach(callback) { return callback; } };",
    "let fixture;",
    "beforeEach(() => { fixture = { id: 'synthetic-fixture' }; });",
    "test('reads setup fixture', () => fixture.id);"
  ].join('\n');
  const preview = assessSourceTransformPreview(
    'quality/setup-hook-mock-method.test.mjs',
    source,
    1,
    { adapter: 'node-preload-test-and-assertion-adapter', grade: 'FULL_AUTO' }
  );

  assert.equal(preview.setupHookTransformPreviewCases, 1);
  assert.equal(preview.setupHookTransformPreviewDetectedCases, 1);
  assert.equal(preview.setupHookTransformPreviewCapturedCases, 1);
  assert.equal(preview.setupHookTransformPreviewUnresolvedCases, 0);
  assert.equal(preview.sourceTransformPreviewStatus, 'PREVIEW_COMPLETE');
});


test('module classifier ignores framework imports embedded in fixture strings', t => {
  const fixtureOnly = [
    "const sample = \"import { test } from 'vitest';\";",
    "const commentLike = \"// require('node:test')\";",
  ].join('\n');
  const modules = executableModuleSpecifiers(fixtureOnly);
  const classification = classifyJavaScript('quality/testing/example.test.mjs', fixtureOnly, []);
  reportTestContext(t, {
    initialState: { parser: 'masked-module-specifiers', fixture: 'synthetic' },
    inputData: { actualModuleCount: modules.length, fixtureContainsModuleText: true },
    intermediateGateResults: [{ gate: 'no-false-import', expected: 0, actual: modules.length, status: modules.length === 0 ? 'PASS' : 'FAIL' }],
    expected: { modules: [], grade: 'UNVERIFIED' },
    actual: { modules, grade: classification.grade, adapter: classification.adapter }
  });
  assert.deepEqual(modules, []);
  assert.equal(classification.grade, 'UNVERIFIED');
});

test('default node:test import keeps its dedicated preload classification', t => {
  const source = [
    "import nodeTest from 'node:test';",
    "nodeTest('case', () => {});"
  ].join('\n');
  reportTestContext(t, {
    initialState: { parser: 'node-test-default-import', fixture: 'synthetic' },
    inputData: { module: 'node:test', importKind: 'default' },
    intermediateGateResults: [{ gate: 'default-import-detection', expected: true, actual: hasExecutableDefaultImport(source, 'node:test'), status: hasExecutableDefaultImport(source, 'node:test') ? 'PASS' : 'FAIL' }],
    expected: { adapter: 'node-preload-default-import-rewrite-and-assertion-adapter' },
    actual: { adapter: classifyJavaScript('quality/default-import.test.mjs', source, [{title:'case'}]).adapter }
  });
  assert.equal(hasExecutableDefaultImport(source, 'node:test'), true);
  assert.equal(classifyJavaScript('quality/default-import.test.mjs', source, [{title:'case'}]).adapter,
    'node-preload-default-import-rewrite-and-assertion-adapter');
});


test('setup-hook audit count ignores non-hook members named callback', t => {
  const source = [
    "beforeEach(() => { fixture = true; });",
    "beforeAll.callback();",
    "beforeEach.callback();",
    "const sandbox = { beforeEach(callback) { hooks.push(callback); } };"
  ].join('\n');
  const count = countDeclaredSetupHookCalls(source);
  const preview = assessSourceTransformPreview(
    'quality/hook-member-count.test.mjs',
    source + '\n' + "test('scenario', () => true);",
    1,
    { adapter: 'node-preload-test-and-assertion-adapter', grade: 'FULL_AUTO' }
  );
  reportTestContext(t, {
    initialState: { audit: 'setup-hook-registration-count', fixture: 'synthetic source' },
    inputData: { realHookRegistrations: 1, unrelatedMemberCalls: 2, mockMethods: 1 },
    intermediateGateResults: [{
      gate: 'hook-registration-count',
      expected: 1,
      actual: count,
      status: count === 1 ? 'PASS' : 'FAIL'
    }],
    expected: { setupHookRegistrations: 1 },
    actual: { setupHookRegistrations: count }
  });
  assert.equal(count, 1);
  assert.equal(preview.setupHookTransformPreviewCases, 1);
  assert.equal(preview.setupHookTransformPreviewDetectedCases, 1);
  assert.equal(preview.setupHookTransformPreviewCapturedCases, 1);
  assert.equal(preview.setupHookTransformPreviewUnresolvedCases, 0);
  assert.equal(preview.sourceTransformPreviewStatus, 'PREVIEW_COMPLETE');
});

test('setup-hook audit preview ignores callback-member invocations', t => {
  const source = [
    "const sandbox = { beforeEach(callback) { return callback; }, beforeAll(callback) { return callback; } };",
    "sandbox.beforeEach.callback();",
    "sandbox.beforeAll.callback();",
    "beforeEach(() => { fixture = true; });",
    "test('reads the prepared fixture', () => fixture);"
  ].join('\n');
  const preview = assessSourceTransformPreview(
    'quality/hook-callback-member.test.mjs',
    source,
    1,
    { adapter: 'node-preload-test-and-assertion-adapter', grade: 'FULL_AUTO' }
  );

  reportTestContext(t, {
    initialState: { audit: 'hook-callback-member-exclusion', fixture: 'synthetic source' },
    inputData: { realRegistrations: 1, callbackMemberInvocations: 2, methodDefinitions: 2 },
    intermediateGateResults: [{
      gate: 'source-hook-preview',
      expected: { registrations: 1, captured: 1, unresolved: 0 },
      actual: {
        registrations: preview.setupHookTransformPreviewCases,
        captured: preview.setupHookTransformPreviewCapturedCases,
        unresolved: preview.setupHookTransformPreviewUnresolvedCases
      },
      status: preview.sourceTransformPreviewStatus === 'PREVIEW_COMPLETE' ? 'PASS' : 'FAIL'
    }],
    expected: { status: 'PREVIEW_COMPLETE', setupHooks: 1, unresolved: 0 },
    actual: {
      status: preview.sourceTransformPreviewStatus,
      setupHooks: preview.setupHookTransformPreviewCases,
      unresolved: preview.setupHookTransformPreviewUnresolvedCases
    }
  });
  assert.equal(preview.setupHookTransformPreviewCases, 1);
  assert.equal(preview.setupHookTransformPreviewDetectedCases, 1);
  assert.equal(preview.setupHookTransformPreviewCapturedCases, 1);
  assert.equal(preview.setupHookTransformPreviewUnresolvedCases, 0);
  assert.equal(preview.sourceTransformPreviewStatus, 'PREVIEW_COMPLETE');
});

test('runtime fixture capture coverage is based on proven callback instrumentation, not source declarations', t => {
  const result = summarize([{
    path: 'quality/runtime-fixture.test.mjs', grade: 'FULL_AUTO', testCaseRegistrations: 4,
    automaticStructuredContextCases: 4, fixtureStateCaptureCases: 4,
    sourceTransformPreviewCases: 4, sourceTransformPreviewCoveredCases: 4,
    sourceTransformPreviewUnresolvedCases: 0, setupHookTransformPreviewCases: 2,
    setupHookTransformPreviewCapturedCases: 2, setupHookTransformPreviewUnresolvedCases: 0,
    sourceContextSupportedCases: 4, sourceContextMatchedCases: 4,
    completeScenarioReportCases: 4, sourceFixtureInventoryCases: 4
  }], 1, 1, {});
  reportTestContext(t, {
    initialState: { audit: 'runtime-fixture-capture-coverage', fixture: 'synthetic' },
    inputData: { registrations: 4, callbackCapturePoints: 4, unresolved: 0 },
    intermediateGateResults: [{ gate: 'runtime-capture-coverage', expected: 100, actual: result.fixtureStateCaptureCoveragePercent, status: result.fixtureStateCaptureCoveragePercent === 100 ? 'PASS' : 'FAIL' }],
    expected: { fixtureStateCaptureCoveragePercent: 100, sourceOnlyFixtureStateCases: 0 },
    actual: { fixtureStateCaptureCoveragePercent: result.fixtureStateCaptureCoveragePercent, sourceOnlyFixtureStateCases: result.sourceOnlyFixtureStateCases }
  });
  assert.equal(result.fixtureStateCaptureCoveragePercent, 100);
  assert.equal(result.sourceOnlyFixtureStateCases, 0);
  assert.equal(result.runtimeFixtureCaptureUnresolvedCases, 0);
});
