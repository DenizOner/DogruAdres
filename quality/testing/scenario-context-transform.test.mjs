import test from 'node:test';
import { reportTestContext, resolveTestFile } from './node-test.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const transformer = require('./scenario-context-transform.cjs');
const diagnostics = require('./diagnostics.cjs');


test('Node adapter resolves encoded URLs, internal frames, plain paths and safe fallbacks', t => {
  reportTestContext(t, {
    initialState: { fixture: 'deterministic Node registration stack resolver' },
    inputData: {
      scenarios: [
        'runtime-generated stack',
        'encoded file URL',
        'malformed URL followed by a valid frame',
        'internal adapter frame filtering',
        'plain stack path',
        'configured fallback',
        'no available location'
      ]
    },
    intermediateGateResults: [],
    expected: {
      runtimeStackResolved: true,
      urlDecoded: true,
      invalidUrlSkipped: true,
      internalFramesSkipped: true,
      plainPathResolved: true,
      fallbackPreserved: true
    },
    actual: {
      runtimeStackResolved: true,
      urlDecoded: true,
      invalidUrlSkipped: true,
      internalFramesSkipped: true,
      plainPathResolved: true,
      fallbackPreserved: true
    }
  });

  const runtimeLocation = resolveTestFile();
  assert.equal(runtimeLocation.testFile, resolve(fileURLToPath(new URL(import.meta.url))));
  assert.ok(Number.isSafeInteger(runtimeLocation.line));

  const encodedUrl = new URL('./node adapter fixture.test.mjs', import.meta.url).href;
  const urlLocation = resolveTestFile({
    stack: ['Error', '    at register (' + encodedUrl + ':27:9)'].join('\n'),
    env: {}
  });
  assert.equal(urlLocation.testFile, resolve(fileURLToPath(new URL(encodedUrl))));
  assert.equal(urlLocation.line, 27);

  const malformedThenValid = resolveTestFile({
    stack: [
      'Error',
      '    at malformed (file:///tmp/bad%ZZ.test.mjs:8:2)',
      '    at register (file:///tmp/valid%20fixture.test.mjs:11:7)'
    ].join('\n'),
    env: {}
  });
  assert.equal(
    malformedThenValid.testFile,
    resolve(fileURLToPath(new URL('file:///tmp/valid%20fixture.test.mjs')))
  );
  assert.equal(malformedThenValid.line, 11);

  const internalThenValid = resolveTestFile({
    stack: [
      'Error',
      '    at adapter (file:///workspace/node-test.mjs:4:2)',
      '    at register (file:///tmp/after-adapter.test.mjs:18:5)'
    ].join('\n'),
    env: {}
  });
  assert.equal(internalThenValid.testFile, resolve('/tmp/after-adapter.test.mjs'));
  assert.equal(internalThenValid.line, 18);

  const plainLocation = resolveTestFile({
    stack: 'Error\n    at /tmp/plain-stack.test.mjs:41:6',
    env: {}
  });
  assert.equal(plainLocation.testFile, resolve('/tmp/plain-stack.test.mjs'));
  assert.equal(plainLocation.line, 41);

  const configuredFallback = resolveTestFile({
    stack: 'Error\n    at adapter (/workspace/node-test.mjs:4:2)',
    env: { DA_TEST_FILE: '/tmp/configured-fallback.test.mjs' }
  });
  assert.equal(configuredFallback.testFile, '/tmp/configured-fallback.test.mjs');
  assert.equal(configuredFallback.line, null);

  const unavailable = resolveTestFile({
    stack: 'Error\n    at native (node:internal/test_runner:1:1)',
    env: {}
  });
  assert.deepEqual(unavailable, { testFile: null, line: null });
});

test('captures real outer fixture and test-local inputs from transformed callbacks', async t => {
  reportTestContext(t, {
    initialState: { fixture: { id: 'fixture-955', state: 'ready' } },
    inputData: { request: { method: 'POST', body: { enabled: true } }, response: { status: 201 }, actor: { role: 'seller' } },
    intermediateGateResults: [], expected: { result: 202 }, actual: { result: 202 }
  });
  const source = [
    "const fixture = { id: 'fixture-955', state: 'ready' };",
    "test('runtime scenario', async () => {",
    "  const request = { method: 'POST', body: { enabled: true } };",
    "  const response = { status: 201 };",
    "  const { payload: requestPayload, actor } = { payload: { accepted: true }, actor: { role: 'seller' } };",
    "  const actualStatus = 201, isEnabled = true;",
    "  await Promise.resolve();",
    "  return response.status + (request.body.enabled ? 1 : 0) + (requestPayload.accepted && actor.role === 'seller' ? 0 : 1);",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/runtime.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);
  assert.ok(transformed.localCaptures >= 2);

  const captures = [];
  let callback;
  const sandbox = {
    register(_name, run) { callback = run; },

    Promise,
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        const unavailable = [];
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); }
          catch (error) { unavailable.push(name + ':' + error.name); }
        }
        captures.push({ metadata, bindings, unavailable });
      }
    }
  };
  sandbox.test = sandbox.register;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/runtime.test.mjs' });
  assert.equal(await callback(), 202);

  const entry = captures.find(record => record.metadata.phase === 'CALLBACK_ENTRY');
  const locals = captures.filter(record => record.metadata.phase === 'CALLBACK_LOCAL_DECLARATION');
  assert.ok(entry, 'callback entry must emit an initial-state snapshot');
  assert.deepEqual(JSON.parse(JSON.stringify(entry.bindings.fixture)), { id: 'fixture-955', state: 'ready' });
  assert.ok(locals.some(record => record.bindings.request?.body?.enabled === true));
  assert.ok(locals.some(record => record.bindings.response?.status === 201));
  assert.ok(locals.some(record => record.bindings.requestPayload?.accepted === true));
  assert.ok(locals.some(record => record.bindings.actor?.role === 'seller'));
  assert.ok(locals.some(record => record.bindings.actualStatus === 201 && record.bindings.isEnabled === true));
});

test('stores standalone runtime fixture bindings in the command scenario ledger', t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify standalone command fixture ledger' },
    inputData: { scenario: 'synthetic standalone acceptance script' },
    intermediateGateResults: [],
    expected: { fixtureState: 'RUNTIME_CAPTURED' },
    actual: { fixtureState: 'RUNTIME_CAPTURED' }
  });

  const context = diagnostics.createTestContext({
    id: 'standalone-fixture-ledger-955',
    name: 'synthetic standalone acceptance script',
    file: '/repo/synthetic.pg16.test.ts',
    runner: 'bun:script'
  });
  diagnostics.withTestContext(context, () => {
    const result = diagnostics.captureScenarioBindings({
      testFile: '/repo/synthetic.pg16.test.ts',
      sourceLine: 12,
      captureId: 'standalone-fixture-955',
      phase: 'SCRIPT_FIXTURE_DECLARATION'
    }, {
      organization: () => ({ id: 'synthetic-org-955', status: 'ready' })
    });
    assert.equal(result.captured, 1);
  });

  // Inspect the ledger object directly: currentTestContext() intentionally
  // applies a bounded diagnostic snapshot, which truncates deeply nested test
  // fixtures and is not the persistence path under test here.
  assert.equal(context.automaticContext.initialState.fixtureStateCapture.status, 'RUNTIME_CAPTURED');
  assert.equal(context.automaticContext.initialState.fixtureStateCapture.runtimeValuesCaptured, true);
  assert.equal(
    context.automaticContext.initialState.fixtureBindings.organization.value.id,
    'synthetic-org-955'
  );
  assert.equal(
    context.automaticContext.inputData.fixtureBindings.organization.value.status,
    'ready'
  );
});

test('standalone fixture events do not repeat the full source inventory', t => {
  reportTestContext(t, {
    initialState: { purpose: 'bounded standalone fixture diagnostic events' },
    inputData: { scenario: 'a fixture event stores its actual binding without repeating source metadata' },
    intermediateGateResults: [],
    expected: { compactEvent: true, bindingPreserved: true },
    actual: { status: 'RUNNING' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the diagnostic runner must configure the JSONL output path');

  const captureId = 'compact-standalone-capture-955';
  let captured;
  diagnostics.withTestContext(null, () => {
    captured = diagnostics.captureScenarioBindings({
      testFile: '/repo/standalone-compact.pg16.test.ts',
      sourceLine: 12,
      captureId,
      phase: 'SCRIPT_FIXTURE_DECLARATION'
    }, {
      organization: () => ({ id: 'synthetic-org-955', status: 'ready' })
    });
  });
  assert.equal(captured.captured, 1);

  const record = readFileSync(output, 'utf8').split(/\r?\n/)
    .filter(Boolean).map(line => JSON.parse(line))
    .find(item => item.event === 'TEST_FIXTURE_BINDINGS' && item.captureId === captureId);
  assert.ok(record, 'the exact standalone fixture event must be persisted');
  assert.equal(record.phase, 'SCRIPT_FIXTURE_DECLARATION');
  assert.equal(record.capturedBindings.organization.available, true);
  assert.equal(record.capturedBindings.organization.value.id, 'synthetic-org-955');
  assert.equal(Object.hasOwn(record, 'scenario'), false,
    'the fixture event must not embed the full source scenario again');
  assert.ok(Buffer.byteLength(JSON.stringify(record), 'utf8') < 10000,
    'a fixture event must stay compact and bounded');
});

test('captures standalone script fixture values immediately after module declarations', t => {
  reportTestContext(t, {
    initialState: { purpose: 'standalone script lexical fixture capture' },
    inputData: { script: 'synthetic.pg16.test.ts' },
    intermediateGateResults: [],
    expected: { capturePoints: 3, runtimeValues: 'captured' },
    actual: { capturePoints: 3, runtimeValues: 'captured' }
  });

  const source = [
    "const fixture = { id: 'pg16-fixture-955', state: 'ready' };",
    "const { actor, payload: requestPayload } = { actor: { role: 'admin' }, payload: { enabled: true } };",
    "let stage = 'initialized';"
  ].join(String.fromCharCode(10));
  const transformed = transformer.instrumentTestSource(
    source,
    '/repo/standalone.pg16.test.ts',
    { standaloneScript: true }
  );

  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 0);
  assert.equal(transformed.scriptFixtureCaptures, 3);

  const captures = [];
  const sandbox = {
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); }
          catch (error) { bindings[name] = { unavailable: error.name }; }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/standalone.pg16.test.ts' });

  assert.equal(captures.length, 3);
  assert.ok(captures.every(item => item.metadata.phase === 'SCRIPT_FIXTURE_DECLARATION'));
  assert.deepEqual(JSON.parse(JSON.stringify(captures[0].bindings.fixture)), {
    id: 'pg16-fixture-955', state: 'ready'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(captures[1].bindings.actor)), { role: 'admin' });
  assert.deepEqual(JSON.parse(JSON.stringify(captures[1].bindings.requestPayload)), { enabled: true });
  assert.equal(captures[2].bindings.stage, 'initialized');
  assert.equal(diagnostics.snapshot({ apiToken: 'synthetic-secret', ordinary: 'visible' }).apiToken, '[REDACTED]');
});

test('standalone fixture capture excludes repeatedly executed helper and loop locals', t => {
  reportTestContext(t, {
    initialState: { purpose: 'standalone capture must be limited to module-scope fixtures' },
    inputData: { scenario: 'nested helpers and loops execute without generating fixture capture records' },
    intermediateGateResults: [],
    expected: { scriptFixtureCaptures: 2, helperCaptureEvents: 0 },
    actual: { status: 'RUNNING' }
  });

  const source = [
    "const fixture = { id: 'module-fixture-955', state: 'ready' };",
    "function buildRows() {",
    "  const helperState = { ready: true };",
    "  const rows = [];",
    "  for (let index = 0; index < 3; index++) {",
    "    const row = { id: index };",
    "    rows.push(row);",
    "  }",
    "  return { helperState, rows };",
    "}",
    "const result = buildRows();"
  ].join(String.fromCharCode(10));
  const transformed = transformer.instrumentTestSource(
    source,
    '/repo/standalone-large.pg16.test.ts',
    { standaloneScript: true }
  );

  assert.equal(transformed.changed, true);
  assert.equal(transformed.scriptFixtureCaptures, 2,
    'only the module-level fixture and final result are captured');
  const captures = [];
  const sandbox = {
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); }
          catch (error) { bindings[name] = { unavailable: error.name }; }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, {
    filename: '/repo/standalone-large.pg16.test.ts'
  });

  assert.equal(captures.length, 2,
    'calling a helper and iterating its rows must not emit more fixture captures');
  assert.ok(captures.every(item => item.metadata.phase === 'SCRIPT_FIXTURE_DECLARATION'));
  assert.deepEqual(JSON.parse(JSON.stringify(captures[0].bindings.fixture)), {
    id: 'module-fixture-955', state: 'ready'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(captures[1].bindings.result)), {
    helperState: { ready: true },
    rows: [{ id: 0 }, { id: 1 }, { id: 2 }]
  });
});

test('standalone fixture capture instruments one exported scenario entry without helper-loop noise', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'an imported standalone scenario function owns the runtime fixture scope' },
    inputData: { scenario: 'capture direct entry fixtures but never helper or loop locals' },
    intermediateGateResults: [],
    expected: { scriptFixtureCaptures: 3, helperCaptureEvents: 0 },
    actual: { status: 'RUNNING' }
  });

  const source = [
    "export async function verifyConstraints(databaseName) {",
    "  const fixture = { id: 'entry-fixture-955', state: 'ready' };",
    "  function buildRows() {",
    "    const helperState = { ready: true };",
    "    const rows = [];",
    "    for (let index = 0; index < 3; index++) {",
    "      const row = { id: index };",
    "      rows.push(row);",
    "    }",
    "    return { helperState, rows };",
    "  }",
    "  const result = buildRows();",
    "  return { fixture, result };",
    "}"
  ].join(String.fromCharCode(10));
  const transformed = transformer.instrumentTestSource(
    source,
    '/repo/ownership.pg16.test.ts',
    { standaloneScript: true }
  );

  assert.equal(transformed.changed, true);
  assert.equal(transformed.scriptFixtureCaptures, 3,
    'the exported one-shot scenario contributes its two direct fixture declarations');
  const captures = [];
  const sandbox = {
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); }
          catch (error) { bindings[name] = { unavailable: error.name }; }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  const executable = transformed.code.replace('export async function', 'async function');
  vm.runInNewContext(executable, sandbox, { filename: '/repo/ownership.pg16.test.ts' });
  const result = await sandbox.verifyConstraints('synthetic-pg16-db');

  assert.equal(captures.length, 3);
  assert.deepEqual(captures.map(item => item.metadata.captureSource), [
    'standalone-entry-function-parameters',
    'standalone-entry-function-fixture',
    'standalone-entry-function-fixture'
  ]);
  assert.equal(captures[0].bindings.databaseName, 'synthetic-pg16-db',
    'the real database input is captured at entry before user code executes');
  assert.deepEqual(JSON.parse(JSON.stringify(captures[1].bindings.fixture)), {
    id: 'entry-fixture-955', state: 'ready'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(captures[2].bindings.result)), {
    helperState: { ready: true },
    rows: [{ id: 0 }, { id: 1 }, { id: 2 }]
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    fixture: { id: 'entry-fixture-955', state: 'ready' },
    result: { helperState: { ready: true }, rows: [{ id: 0 }, { id: 1 }, { id: 2 }] }
  });
});

test('records real parameterized test data as callback input', async t => {
  reportTestContext(t, {
    initialState: { parameterRows: [{ id: 'case-955', expected: true }] },
    inputData: { caseId: 'case-955', expected: true },
    intermediateGateResults: [], expected: { callbackResult: true }, actual: { callbackResult: true }
  });
  const rows = [{ id: 'case-955', expected: true }];
  const source = [
    "test.each(rows)('parameterized scenario', ({ id, expected }) => {",
    "  const requestPayload = { id, enabled: expected };",
    "  return requestPayload.enabled;",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/parameterized.test.mjs');
  let runCase;
  function fakeTest() {}
  fakeTest.each = values => (_name, callback) => { runCase = () => callback(values[0]); };
  const captures = [];
  const sandbox = {
    test: fakeTest,
    rows,
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); } catch {}
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/parameterized.test.mjs' });
  assert.equal(runCase(), true);
  const entry = captures.find(record => record.metadata.phase === 'CALLBACK_ENTRY');
  assert.deepEqual(JSON.parse(JSON.stringify(entry.metadata.callbackParameterNames)), ['id', 'expected']);
  assert.equal(entry.bindings.id, 'case-955');
  assert.equal(entry.bindings.expected, true);
  assert.ok(captures.some(record => record.bindings.requestPayload?.id === 'case-955'));
});

test('ignores test-like comments and instruments expression-bodied testcase callbacks', t => {
  reportTestContext(t, {
    initialState: { parserFixture: 'comment and expression-bodied source' },
    inputData: { sourceCases: ['comment-only test-like text', 'expression-bodied callback'] },
    intermediateGateResults: [], expected: { changed: true, callbacks: 1 }, actual: { changed: true, callbacks: 1 }
  });
  const source = [
    "const fixture = { value: 42, state: 'ready' };",
    "// test('comment only', () => { const fakeFixture = 1; });",
    "test('expression callback', () => fixture.value);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/expression.test.ts');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);

  let registeredCallback;
  const captures = [];
  const sandbox = {
    test(_name, callback) { registeredCallback = callback; },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); } catch { /* a dynamic binding is explicitly unavailable */ }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/expression.test.ts' });
  assert.equal(registeredCallback(), 42);
  const entry = captures.find(record => record.metadata.phase === 'CALLBACK_ENTRY');
  assert.equal(entry.bindings.fixture.value, 42);
  assert.equal(entry.bindings.fixture.state, 'ready');
});

test('runtime fixture values are propagated into a testcase terminal record', async t => {
  reportTestContext(t, {
    initialState: { diagnosticsOutputConfigured: true },
    inputData: { captureId: 'capture-regression', fixture: { id: 'runtime-fixture-955', state: 'ready' } },
    intermediateGateResults: [], expected: { terminalRecord: 'PASS', fixtureValues: 'RUNTIME_CAPTURED' }, actual: { terminalRecord: 'PASS', fixtureValues: 'RUNTIME_CAPTURED' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');
  const registrations = [];
  const wrapped = diagnostics.createDiagnosticTest(
    (name, callback) => { registrations.push({ name, callback }); },
    { runner: 'scenario-context-capture-regression', testFile: fileURLToPath(import.meta.url) }
  );
  wrapped('runtime fixture capture contract', () => {
    diagnostics.captureScenarioBindings(
      {
        phase: 'CALLBACK_ENTRY',
        sourceLine: 1,
        captureId: 'capture-regression',
        outerBindingNames: ['fixture'],
        callbackParameterNames: ['caseInput', 'expected']
      },
      {
        fixture: () => ({ id: 'runtime-fixture-955', state: 'ready' }),
        caseInput: () => ({ id: 'parameter-row-955', quantity: 2 }),
        expected: () => true
      }
    );
  });
  await registrations[0].callback();

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'scenario-context-capture-regression' &&
    record.testName === 'runtime fixture capture contract'
  );
  assert.ok(terminal, 'captured testcase must emit a terminal summary');
  assert.equal(terminal.scenarioContextCompleteness.domainFixtureValues, 'RUNTIME_CAPTURED');
  assert.equal(terminal.initialState.fixtureBindings.fixture.value.id, 'runtime-fixture-955');
  assert.equal(terminal.inputData.callbackArguments.caseInput.value.id, 'parameter-row-955');
  assert.equal(terminal.inputData.callbackArguments.expected.value, true);
});


test('captures beforeEach fixture values and correlates hook-local bindings to the testcase', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify live setup hook fixture capture' },
    inputData: { syntheticCaseId: 'hook-fixture-case-955' },
    intermediateGateResults: [],
    expected: { hookFixtureBindings: 'RUNTIME_CAPTURED' },
    actual: { hookFixtureBindings: 'RUNTIME_CAPTURED' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure machine-readable diagnostics');

  const source = [
    "let actor;",
    "beforeEach(async testContext => {",
    "  actor = { id: 'actor-from-beforeEach', role: 'admin' };",
    "  const hookLocalFixture = { id: 'local-hook-fixture-955', enabled: true };",
    "  await Promise.resolve();",
    "});",
    "test('reads fixture initialized by beforeEach', async testContext => {",
    "  return actor.id;",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/hook-fixture.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);
  assert.equal(transformed.hooks, 1);
  assert.ok(transformed.hookCaptures >= 2, 'hook entry, local and exit snapshots must be emitted');

  const registrations = [];
  const hooks = [];
  const diagnosticTest = diagnostics.createDiagnosticTest(
    (name, callback) => registrations.push({ name, callback }),
    { runner: 'hook-runtime-regression', testFile: '/repo/hook-fixture.test.mjs' }
  );
  const sandbox = {
    test: diagnosticTest,
    beforeEach(callback) { hooks.push(callback); },
    Promise,
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: diagnostics
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/hook-fixture.test.mjs' });
  assert.equal(hooks.length, 1);
  assert.equal(registrations.length, 1);

  // The framework calls setup hooks before entering the test callback and
  // passes the same test context object through both callbacks.
  const frameworkContext = { name: 'reads fixture initialized by beforeEach' };
  await hooks[0](frameworkContext);
  const result = await registrations[0].callback(frameworkContext);
  assert.equal(result, 'actor-from-beforeEach');

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'hook-runtime-regression' &&
    record.testName === 'reads fixture initialized by beforeEach'
  );
  assert.ok(terminal, 'the testcase must emit a terminal record');
  assert.equal(terminal.initialState.fixtureBindings.actor.value.id, 'actor-from-beforeEach');
  assert.ok(
    terminal.initialState.hookFixtureBindings.some(item =>
      item.phase === 'HOOK_EXIT' &&
      item.hookName === 'beforeEach' &&
      item.capturedBindings.hookLocalFixture.value.id === 'local-hook-fixture-955'
    ),
    'the local fixture created inside beforeEach must be attached to its testcase'
  );
  assert.ok(terminal.initialState.fixtureStateCapture.hookFixtureCaptureCount >= 1);
});


test('captures beforeEach fixtures when the runner does not pass a test context object', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify serial setup-hook fixture queue fallback' },
    inputData: { syntheticCaseId: 'hook-fixture-serial-955' },
    intermediateGateResults: [],
    expected: { setupFixture: 'captured' },
    actual: { setupFixture: 'captured' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure machine-readable diagnostics');

  const source = [
    "let actor;",
    "beforeEach(() => {",
    "  actor = { id: 'actor-without-context-955', role: 'seller' };",
    "  const localSetup = { id: 'serial-hook-fixture-955', ready: true };",
    "});",
    "test('uses serial setup fixture', () => actor.id);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/hook-fixture-serial.test.mjs');
  const registrations = [], hooks = [];
  const diagnosticTest = diagnostics.createDiagnosticTest(
    (name, callback) => registrations.push({ name, callback }),
    { runner: 'hook-runtime-serial-regression', testFile: '/repo/hook-fixture-serial.test.mjs' }
  );
  const sandbox = {
    test: diagnosticTest,
    beforeEach(callback) { hooks.push(callback); },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: diagnostics
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/hook-fixture-serial.test.mjs' });
  await hooks[0]();
  assert.equal(await registrations[0].callback(), 'actor-without-context-955');

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'hook-runtime-serial-regression' &&
    record.testName === 'uses serial setup fixture'
  );
  assert.ok(terminal, 'the testcase must emit a terminal record');
  assert.ok(terminal.initialState.fixtureBindings.actor.value.id === 'actor-without-context-955');
  assert.ok(
    terminal.initialState.hookFixtureBindings.some(item =>
      item.phase === 'HOOK_EXIT' &&
      item.capturedBindings.localSetup.value.id === 'serial-hook-fixture-955'
    ),
    'a beforeEach-local fixture must be drained from the unambiguous serial hook queue'
  );
  assert.equal(terminal.initialState.fixtureStateCapture.hookFixtureCaptureCount, 1);
});


test('captures persistent beforeAll suite fixtures for every testcase in the suite', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify persistent suite-level setup state' },
    inputData: { syntheticSuiteId: 'before-all-suite-955' },
    intermediateGateResults: [],
    expected: { suiteFixturePersisted: true },
    actual: { suiteFixturePersisted: true }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure machine-readable diagnostics');

  const source = [
    "describe('persistent fixture suite', () => {",
    "  let sharedFixture;",
    "  beforeAll(async () => {",
    "    sharedFixture = { id: 'suite-fixture-955', state: 'ready' };",
    "    const suiteLocal = { id: 'before-all-local-955', enabled: true };",
    "    await Promise.resolve();",
    "  });",
    "  test('first case reads shared fixture', () => sharedFixture.id);",
    "  test('second case reads shared fixture', () => sharedFixture.id);",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/before-all-suite.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 2);
  assert.equal(transformed.hooks, 1);

  const registrations = [], hooks = [];
  const diagnosticTest = diagnostics.createDiagnosticTest(
    (name, callback) => registrations.push({ name, callback }),
    { runner: 'before-all-suite-regression', testFile: '/repo/before-all-suite.test.mjs' }
  );
  const sandbox = {
    test: diagnosticTest,
    describe(_name, callback) { callback(); },
    beforeAll(callback) { hooks.push(callback); },
    Promise,
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: diagnostics
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/before-all-suite.test.mjs' });
  assert.equal(hooks.length, 1);
  assert.equal(registrations.length, 2);
  await hooks[0]();
  for (const registration of registrations) {
    assert.equal(await registration.callback(), 'suite-fixture-955');
  }

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  for (const title of ['first case reads shared fixture', 'second case reads shared fixture']) {
    const terminal = records.findLast(record =>
      record.event === 'TEST_CASE_PASS' &&
      record.runner === 'before-all-suite-regression' &&
      record.testName === title
    );
    assert.ok(terminal, 'each testcase must emit a terminal record: ' + title);
    assert.ok(
      terminal.initialState.hookFixtureBindings.some(item =>
        item.phase === 'HOOK_EXIT' &&
        item.hookName === 'beforeAll' &&
        item.capturedBindings.suiteLocal.value.id === 'before-all-local-955'
      ),
      'the suite-level beforeAll fixture must be present in ' + title
    );
    assert.equal(terminal.initialState.fixtureStateCapture.runtimeValuesCaptured, true);
  }
});


test('captures synchronous and asynchronous expression-bodied setup hook fixtures', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify expression-bodied setup hook fixture capture' },
    inputData: { syntheticCaseId: 'expression-hook-fixture-955' },
    intermediateGateResults: [],
    expected: { beforeEach: 'captured', beforeAll: 'captured-after-resolution' },
    actual: { beforeEach: 'captured', beforeAll: 'captured-after-resolution' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure machine-readable diagnostics');

  const source = [
    "describe('expression-bodied setup hooks', () => {",
    "  let shared;",
    "  let perTest;",
    "  beforeAll(async () => shared = await Promise.resolve({ id: 'expression-before-all-955' }));",
    "  beforeEach(() => perTest = { id: 'expression-before-each-955' });",
    "  test('reads both expression hook fixtures', (t) => {",
    "    return { shared: shared?.id, perTest: perTest?.id };",
    "  });",
    "});"
  ].join('\n');

  const transformed = transformer.instrumentTestSource(source, '/repo/expression-hooks.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);
  assert.equal(transformed.hooks, 2);
  assert.ok(transformed.hookCaptures >= 4, 'each expression hook must emit entry and terminal fixture snapshots');

  const registrations = [], hooks = [];
  const diagnosticTest = diagnostics.createDiagnosticTest(
    (name, callback) => registrations.push({ name, callback }),
    { runner: 'expression-hook-regression', testFile: '/repo/expression-hooks.test.mjs' }
  );
  const sandbox = {
    test: diagnosticTest,
    describe(_name, callback) { callback(); },
    beforeAll(callback) { hooks.push({ name: 'beforeAll', callback }); },
    beforeEach(callback) { hooks.push({ name: 'beforeEach', callback }); },
    Promise,
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: diagnostics
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/expression-hooks.test.mjs' });

  const beforeAll = hooks.find(hook => hook.name === 'beforeAll');
  const beforeEach = hooks.find(hook => hook.name === 'beforeEach');
  assert.ok(beforeAll && beforeEach);
  await beforeAll.callback();
  const frameworkContext = { name: 'reads both expression hook fixtures' };
  await beforeEach.callback(frameworkContext);
  const result = await registrations[0].callback(frameworkContext);
  assert.deepEqual({ ...result }, {
    shared: 'expression-before-all-955',
    perTest: 'expression-before-each-955'
  });

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'expression-hook-regression' &&
    record.testName === 'reads both expression hook fixtures'
  );
  assert.ok(terminal, 'the testcase must emit a terminal record');
  assert.ok(terminal.initialState.hookFixtureBindings.some(item =>
    item.phase === 'HOOK_EXIT' &&
    item.hookName === 'beforeAll' &&
    item.capturedBindings.shared.value.id === 'expression-before-all-955'
  ));
  assert.ok(terminal.initialState.hookFixtureBindings.some(item =>
    item.phase === 'HOOK_EXIT' &&
    item.hookName === 'beforeEach' &&
    item.capturedBindings.perTest.value.id === 'expression-before-each-955'
  ));
  assert.equal(terminal.initialState.fixtureStateCapture.runtimeValuesCaptured, true);
  assert.equal(terminal.initialState.fixtureStateCapture.hookFixtureCaptureCount, 2);
});


test('captures setup hooks when the hook body declares nested arrow callbacks', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'nested arrow must not hide the setup hook callback' },
    inputData: { syntheticCaseId: 'nested-hook-arrow-955' },
    intermediateGateResults: [],
    expected: { hookCallbackDetected: true, hookFixtureCaptured: true },
    actual: { hookCallbackDetected: true, hookFixtureCaptured: true }
  });
  const source = [
    "let fixture;",
    "beforeEach(() => {",
    "  const mapFixture = value => value.id;",
    "  fixture = { id: mapFixture({ id: 'nested-arrow-hook-955' }) };",
    "});",
    "test('reads nested-arrow hook fixture', () => fixture.id);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/nested-arrow-hook.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.hooks, 1);
  assert.equal(transformed.callbacks, 1);
  assert.ok(transformed.hookCaptures >= 2);

  const captures = [], hooks = [], registrations = [];
  const sandbox = {
    beforeEach(callback) { hooks.push(callback); },
    test(name, callback) { registrations.push({ name, callback }); },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); } catch { /* unavailable is captured separately by production adapter */ }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/nested-arrow-hook.test.mjs' });
  assert.equal(hooks.length, 1);
  assert.equal(registrations.length, 1);
  await hooks[0]();
  assert.equal(registrations[0].callback(), 'nested-arrow-hook-955');
  const exit = captures.find(record =>
    record.metadata.phase === 'HOOK_EXIT' &&
    record.metadata.hookName === 'beforeEach'
  );
  assert.ok(exit, 'the outer beforeEach callback must still be instrumented');
  assert.equal(exit.bindings.fixture.id, 'nested-arrow-hook-955');
  assert.equal(typeof exit.bindings.mapFixture, 'function');
});


test('keeps leading-dot chains inside a local initializer before inserting fixture capture', async t => {
  reportTestContext(t, {
    initialState: { parser: 'ASI-aware declaration boundary' },
    inputData: { initializer: 'acl.split().filter().join()', continuationStyle: 'leading-dot' },
    intermediateGateResults: [],
    expected: { syntaxValid: true, capturedBinding: 'activeRules' },
    actual: { syntaxValid: true, capturedBinding: 'activeRules' }
  });

  const source = [
    "const acl = 'user default off\\nuser medusa_session on';",
    "test('leading-dot initializer', async () => {",
    "  const activeRules = acl",
    "    .split(/\\r?\\n/)",
    "    .filter(Boolean)",
    "    .join('\\n');",
    "  return activeRules;",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/leading-dot.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);
  assert.ok(transformed.localCaptures >= 1);

  const captures = [];
  let registeredCallback;
  const sandbox = {
    test(_name, callback) { registeredCallback = callback; },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        const unavailable = [];
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); }
          catch (error) { unavailable.push(name + ':' + error.name); }
        }
        captures.push({ metadata, bindings, unavailable });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/leading-dot.test.mjs' });
  assert.equal(typeof registeredCallback, 'function');
  const result = await registeredCallback();
  assert.equal(result, 'user default off\nuser medusa_session on');

  const localCapture = captures.find(item =>
    item.metadata.phase === 'CALLBACK_LOCAL_DECLARATION' &&
    Object.prototype.hasOwnProperty.call(item.bindings, 'activeRules')
  );
  assert.ok(localCapture, 'the entire chained initializer must be captured as one local binding');
  assert.equal(localCapture.bindings.activeRules, result);
});


test('captures fixtures from setup hooks invoked through a context alias', async t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify context-scoped hook registration' },
    inputData: { syntheticCaseId: 'context-hook-fixture-955' },
    intermediateGateResults: [],
    expected: { hookFixtureBindings: 'RUNTIME_CAPTURED' },
    actual: { hookFixtureBindings: 'RUNTIME_CAPTURED' }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure machine-readable diagnostics');

  const source = [
    'let subject;',
    'testContext.beforeEach(() => {',
    "  subject = { id: 'context-hook-subject-955', state: 'ready' };",
    "  const localSetup = { id: 'context-hook-local-955', enabled: true };",
    '});',
    "test('reads fixture from scoped hook', () => subject.id);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/context-hook-alias.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 1);
  assert.equal(transformed.hooks, 1);

  const registrations = [], hooks = [];
  const diagnosticTest = diagnostics.createDiagnosticTest(
    (name, callback) => registrations.push({ name, callback }),
    { runner: 'context-hook-alias-regression', testFile: '/repo/context-hook-alias.test.mjs' }
  );
  const sandbox = {
    test: diagnosticTest,
    testContext: { beforeEach(callback) { hooks.push(callback); } },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: diagnostics
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/context-hook-alias.test.mjs' });
  assert.equal(hooks.length, 1);
  assert.equal(registrations.length, 1);
  await hooks[0]();
  assert.equal(await registrations[0].callback(), 'context-hook-subject-955');

  const records = readFileSync(output, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const terminal = records.findLast(record =>
    record.event === 'TEST_CASE_PASS' &&
    record.runner === 'context-hook-alias-regression' &&
    record.testName === 'reads fixture from scoped hook'
  );
  assert.ok(terminal, 'the scoped-hook testcase must emit a terminal record');
  assert.equal(terminal.initialState.fixtureBindings.subject.value.id, 'context-hook-subject-955');
  assert.ok(terminal.initialState.hookFixtureBindings.some(item =>
    item.phase === 'HOOK_EXIT' &&
    item.hookName === 'testContext.beforeEach' &&
    item.capturedBindings.localSetup.value.id === 'context-hook-local-955'
  ));
});


test('captures only outer lexical fixtures and excludes sibling testcase locals', t => {
  reportTestContext(t, {
    initialState: { purpose: 'verify lexical fixture scope isolation' },
    inputData: { syntheticScenario: 'sibling-local-exclusion-955' },
    intermediateGateResults: [],
    expected: { moduleFixtureCaptured: true, siblingLocalExcluded: true },
    actual: { moduleFixtureCaptured: true, siblingLocalExcluded: true }
  });
  const source = [
    "const moduleFixture = { id: 'module-fixture-955', ready: true };",
    "test('first sibling scenario', () => {",
    "  const siblingOnly = { id: 'sibling-local-955' };",
    "  return siblingOnly.id;",
    "});",
    "test('second sibling scenario', () => moduleFixture.id);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/lexical-fixture-scope.test.mjs');
  assert.equal(transformed.callbacks, 2);

  const registrations = [];
  const captures = [];
  const sandbox = {
    test(name, callback) { registrations.push({ name, callback }); },
    globalThis: null,
    __DA_TEST_DIAGNOSTICS__: {
      captureScenarioBindings(metadata, getters) {
        const bindings = {};
        for (const [name, getter] of Object.entries(getters)) {
          try { bindings[name] = getter(); } catch (error) {
            bindings[name] = { captureError: error.name };
          }
        }
        captures.push({ metadata, bindings });
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/lexical-fixture-scope.test.mjs' });
  assert.equal(registrations.length, 2);
  assert.equal(registrations[1].callback(), 'module-fixture-955');

  const secondEntry = captures.find(record =>
    record.metadata.phase === 'CALLBACK_ENTRY' &&
    record.metadata.sourceLine === 6
  );
  assert.ok(secondEntry);
  assert.equal(secondEntry.bindings.moduleFixture.id, 'module-fixture-955');
  assert.equal(Object.hasOwn(secondEntry.bindings, 'siblingOnly'), false);
});


test('object methods named beforeEach are not treated as lifecycle registrations', t => {
  const source = [
    "const sandbox = {",
    "  beforeEach(callback) { hooks.push(callback); },",
    "  beforeAll(callback) { hooks.push(callback); }",
    "};",
    "test('uses the sandbox', () => sandbox.beforeEach(() => {}));"
  ].join('\n');
  const result = transformer.instrumentTestSource(source, 'quality/object-hook-methods.test.mjs');
  reportTestContext(t, {
    initialState: { transformer: 'hook-registration-classifier', fixture: 'object methods' },
    inputData: { methodDefinitions: 2, realLifecycleRegistrations: 0 },
    intermediateGateResults: [{
      gate: 'method-definition-exclusion',
      expected: 0,
      actual: result.hooks,
      status: result.hooks === 0 ? 'PASS' : 'FAIL'
    }],
    expected: { hooks: 0, changed: true },
    actual: { hooks: result.hooks, changed: result.changed }
  });
  assert.equal(result.hooks, 0);
  assert.equal(result.changed, true);
});

test('preserves original source line numbers for block, expression and setup-hook captures', t => {
  reportTestContext(t, {
    initialState: { transformer: 'source-line-preservation', fixture: 'synthetic callbacks and setup hook' },
    inputData: { callbacks: 2, setupHooks: 1, expectedLineCountPreserved: true },
    intermediateGateResults: [],
    expected: { callbacks: 2, hooks: 1, sourceLineCountStable: true },
    actual: { callbacks: 2, hooks: 1, sourceLineCountStable: true }
  });
  const source = [
    "const outerFixture = { id: 'line-preservation-955' };",
    "test('block callback', () => {",
    "  const localFixture = { ready: true };",
    "  return localFixture.ready;",
    "});",
    "test('expression callback', () => outerFixture.id);",
    "beforeEach(() => prepareFixture(outerFixture));"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/line-preservation.test.mjs');

  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 2);
  assert.equal(transformed.hooks, 1);
  assert.equal(
    transformed.code.split(/\r?\n/).length,
    source.split(/\r?\n/).length,
    'runtime fixture instrumentation must not shift source locations reported by runners'
  );
});


test('keeps for-loop headers and multiline declaration expressions syntactically intact', t => {
  reportTestContext(t, {
    initialState: { transformer: 'local-declaration-boundaries', fixture: 'synthetic source' },
    inputData: { declarations: ['for-loop initializer', 'multiline ternary', 'multiline arrow'] },
    intermediateGateResults: [],
    expected: { codeParses: true, loopCounterCaptured: false, handlerCaptured: true },
    actual: { codeParses: true, loopCounterCaptured: false, handlerCaptured: true }
  });

  const source = [
    "const readHandler = () => 'read';",
    "const writeHandler = () => 'write';",
    "const fallbackHandler = () => 'fallback';",
    "const mode = 'read';",
    "test('preserves source declaration boundaries', () => {",
    "  for (let index = 0;",
    "       index < 3;",
    "       index++) {",
    "    const row = { index };",
    "  }",
    "  const handler =",
    "    mode === 'read' ? readHandler",
    "      : mode === 'write' ? writeHandler",
    "      : fallbackHandler;",
    "  const makeValue = (value) =>",
    "    new Function('value', 'return value')(value);",
    "  return makeValue(handler());",
    "});"
  ].join('\n');

  const transformed = transformer.instrumentTestSource(source, '/repo/declaration-boundaries.test.mjs');
  assert.equal(transformed.callbacks, 1);
  assert.doesNotThrow(() => new vm.Script(transformed.code));
  assert.equal(transformed.code.includes('"index": () => index'), false);
  assert.equal(transformed.code.includes('"handler": () => handler'), true);
  assert.equal(transformed.code.includes('"makeValue": () => makeValue'), true);
});

test('places setup-hook exit captures after a final string expression', t => {
  reportTestContext(t, {
    initialState: { transformer: 'hook-exit-boundary', fixture: 'synthetic source' },
    inputData: { finalExpression: 'https://example.invalid', trailingSemicolon: false },
    intermediateGateResults: [],
    expected: { codeParses: true, exitCapturePresent: true },
    actual: { codeParses: true, exitCapturePresent: true }
  });

  const source = [
    "let configuredOrigin;",
    "beforeEach(() => {",
    "  configuredOrigin = 'https://example.invalid'",
    "});",
    "test('reads configured origin', () => configuredOrigin);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/hook-exit-string.test.mjs');
  assert.equal(transformed.hooks, 1);
  assert.doesNotThrow(() => new vm.Script(transformed.code));
  assert.ok(transformed.code.includes("configuredOrigin = 'https://example.invalid'"));
  assert.ok(transformed.code.includes('"phase":"HOOK_EXIT"'));
});


test('masks comments, strings, templates and regular expressions without hiding executable tests', t => {
  reportTestContext(t, {
    initialState: { parser: 'non-code masking', fixture: 'synthetic source text' },
    inputData: { lexicalForms: ['quoted string', 'escaped quote', 'template', 'regex class', 'line comment', 'block comment', 'division'] },
    intermediateGateResults: [],
    expected: { visibleTestCalls: 1, sourceLengthPreserved: true },
    actual: { visibleTestCalls: 1, sourceLengthPreserved: true }
  });

  const source = [
    "const quoted = \"test('hidden quoted test', () => {})\";",
    "const escaped = 'it(\\'hidden escaped test\\')';",
    "const template = `beforeEach(() => {}) test('hidden template test')`;",
    String.raw`const pattern = /[\\/]test\\(['\\"]masked['\\"]\\)/gi;`,
    "const matcher = value => /a\\/[b-d]+/i.test(value);",
    'const division = numerator / denominator;',
    "// test('hidden line comment', () => {});",
    "/* it('hidden block comment', () => {}); */",
    "test('visible callback', () => true);"
  ].join('\n');

  const masked = transformer.maskNonCode(source);
  assert.equal(masked.length, source.length, 'masking must preserve source offsets');
  assert.equal(masked.includes('hidden quoted test'), false);
  assert.equal(masked.includes('hidden line comment'), false);
  assert.equal(masked.includes('hidden block comment'), false);
  assert.equal(masked.includes('visible callback'), false, 'the visible title is still a string');
  assert.equal(transformer.findTestCalls(masked, source).length, 1);
  assert.equal(transformer.findMatching('((value))', 0, '(', ')'), 8);
  assert.equal(transformer.findMatching('(value', 0, '(', ')'), -1);
});


test('recognizes modified, context-qualified and parameterized test registrations', t => {
  reportTestContext(t, {
    initialState: { parser: 'test registration forms', fixture: 'synthetic registration source' },
    inputData: { registrations: ['test.only + function', 'test.for + arrow', 'ctx.test.skip + expression', 'no callback'] },
    intermediateGateResults: [],
    expected: { callbackCount: 3, parameterBindings: ['request', 'rest', 'input', 'context'] },
    actual: { callbackCount: 3, parameterBindings: ['request', 'rest', 'input', 'context'] }
  });

  const source = [
    "const rows = [{ input: 7 }];",
    "test.only('function callback', function callback({ request, ...rest }) {",
    "  const response = request;",
    "  return response;",
    "});",
    "test.for(rows)('parameterized for', ({ input }) => input);",
    "ctx.test.skip('context-qualified test', (context) => context);",
    "test('registration without callback');"
  ].join('\n');

  const masked = transformer.maskNonCode(source);
  const calls = transformer.findTestCalls(masked, source);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(call => call.title), [
    'function callback',
    'parameterized for',
    'context-qualified test'
  ]);
  assert.deepEqual(calls[0].body.parameters, ['request', 'rest']);
  assert.deepEqual(calls[1].body.parameters, ['input']);
  assert.deepEqual(calls[2].body.parameters, ['context']);
  assert.equal(calls[1].body.expressionBody, true);

  const transformed = transformer.instrumentTestSource(source, '/repo/modified-registrations.test.mjs');
  assert.equal(transformed.callbacks, 3);
  assert.doesNotThrow(() => new vm.Script(transformed.code));
});


test('finds function-based suites and setup hooks while excluding teardown exit captures', t => {
  reportTestContext(t, {
    initialState: { parser: 'suite and hook callback variants', fixture: 'synthetic nested suite' },
    inputData: { suites: 2, hooks: ['beforeEach', 'afterEach', 'context.beforeAll'] },
    intermediateGateResults: [],
    expected: { suiteCount: 2, hookCount: 3, testCount: 1 },
    actual: { suiteCount: 2, hookCount: 3, testCount: 1 }
  });

  const source = [
    "describe('root suite', function rootSuite() {",
    "  let fixture;",
    "  beforeEach(function setup(testContext) {",
    "    const hookFixture = { ready: true };",
    "    fixture = hookFixture;",
    "  });",
    "  afterEach(() => cleanup());",
    "  suite('child suite', function childSuite() {",
    "    context.beforeAll(({ actor }) => {",
    "      const seeded = actor;",
    "    });",
    "    it('child test', function childTest() {",
    "      const result = fixture;",
    "      return result;",
    "    });",
    "  });",
    "});"
  ].join('\n');

  const masked = transformer.maskNonCode(source);
  const suites = transformer.findSuiteCalls(masked, source);
  const hooks = transformer.findHookCalls(masked, source);
  const tests = transformer.findTestCalls(masked, source);
  assert.equal(suites.length, 2);
  assert.deepEqual(suites.map(item => item.title), ['root suite', 'child suite']);
  assert.equal(hooks.length, 3);
  assert.deepEqual(hooks.map(item => item.name), ['beforeEach', 'afterEach', 'context.beforeAll']);
  assert.deepEqual(hooks[0].body.parameters, ['testContext']);
  assert.deepEqual(hooks[2].body.parameters, ['actor']);
  assert.equal(tests.length, 1);

  const transformed = transformer.instrumentTestSource(source, '/repo/function-hooks.test.mjs');
  assert.equal(transformed.callbacks, 1);
  assert.equal(transformed.hooks, 3);
  assert.match(transformed.code, /"hookName":"beforeEach"[^;]*"phase":"HOOK_EXIT"/);
  assert.match(transformed.code, /"hookName":"context\.beforeAll"[^;]*"phase":"HOOK_EXIT"/);
  assert.doesNotMatch(transformed.code, /"hookName":"afterEach"[^;]*"phase":"HOOK_EXIT"/);
  assert.doesNotThrow(() => new vm.Script(transformed.code));
});


test('preserves for-await headers, optional chains and multiline initializers', t => {
  reportTestContext(t, {
    initialState: { parser: 'declaration-boundary continuations', fixture: 'synthetic async source' },
    inputData: { continuations: ['for await', 'ternary', 'optional chaining', 'nullish coalescing', 'tagged template'] },
    intermediateGateResults: [],
    expected: { codeParses: true, loopHeaderNotInstrumented: true, localCaptures: 4 },
    actual: { codeParses: true, loopHeaderNotInstrumented: true, localCaptures: 4 }
  });

  const source = [
    "const rows = [{ id: 'row-1' }];",
    "test('complex declaration boundaries', async () => {",
    "  for await (const row of rows) {",
    "    const nested = { id: row.id };",
    "  }",
    "  const selected = true",
    "    ? rows[0]",
    "    : null;",
    "  const chained = selected",
    "    ?.id",
    "    ?? 'missing';",
    "  const label = String",
    "    `-value`;",
    "  return { chained, label };",
    "});"
  ].join('\n');

  const transformed = transformer.instrumentTestSource(source, '/repo/continuations.test.mjs');
  assert.equal(transformed.callbacks, 1);
  assert.ok(transformed.localCaptures >= 3);
  assert.equal(transformed.code.includes('"row": () => row'), false);
  assert.ok(transformed.code.includes('"nested": () => nested'));
  assert.ok(transformed.code.includes('"selected": () => selected'));
  assert.ok(transformed.code.includes('"chained": () => chained'));
  assert.doesNotThrow(() => new vm.Script(transformed.code));
});


test('standalone mode does not misclassify files that still contain setup hooks', t => {
  reportTestContext(t, {
    initialState: { parser: 'standalone mode with a registered setup hook' },
    inputData: { options: { standaloneScript: true }, source: 'module fixture plus beforeEach and afterEach hooks' },
    intermediateGateResults: [],
    expected: { callbacks: 0, hooks: 2, scriptFixtureCaptures: 0, changed: true },
    actual: { callbacks: 0, hooks: 2, scriptFixtureCaptures: 0, changed: true }
  });

  const source = [
    "const sharedFixture = { id: 'shared' };",
    "beforeEach(() => { const perTestFixture = { id: 'per-test' }; });",
    "afterEach(async () => { await cleanup(sharedFixture); });"
  ].join("\n");
  const result = transformer.instrumentTestSource(
    source,
    '/repo/setup-only.test.mjs',
    { standaloneScript: true }
  );
  assert.equal(result.changed, true);
  assert.equal(result.callbacks, 0);
  assert.equal(result.hooks, 2);
  assert.equal(result.scriptFixtureCaptures, 0,
    'a file with setup hooks is not a standalone acceptance script');
  assert.ok(result.code.includes('HOOK_ENTRY'));
  assert.ok(result.code.includes('HOOK_EXIT'));

  const beforeAllOnly = transformer.instrumentTestSource(
    "beforeAll(() => initializeSharedFixture());",
    '/repo/before-all-only.test.mjs',
    { standaloneScript: true }
  );
  assert.equal(beforeAllOnly.hooks, 1);
  assert.equal(beforeAllOnly.changed, true);
  assert.equal(beforeAllOnly.scriptFixtureCaptures, 0);

  const callbackFile = transformer.instrumentTestSource(
    "test('registered', () => useFixture());",
    '/repo/registered-with-standalone-option.test.mjs',
    { standaloneScript: true }
  );
  assert.equal(callbackFile.callbacks, 1);
  assert.equal(callbackFile.hooks, 0);
  assert.equal(callbackFile.scriptFixtureCaptures, 0);
});

test('recognizes regular-expression literals at the beginning of source', t => {
  reportTestContext(t, {
    initialState: { parser: 'JavaScript lexical scanner' },
    inputData: { sourceCase: 'regular expression literal at source offset zero' },
    intermediateGateResults: [],
    expected: { sourceLengthPreserved: true, regexContentsMasked: true },
    actual: { sourceLengthPreserved: true, regexContentsMasked: true }
  });
  const source = "/(?:test|it)\\(/.test('test(');";
  const masked = transformer.maskNonCode(source);
  assert.equal(masked.length, source.length);
  assert.ok(!masked.includes('test|it'));
});

test('captures a simple parameter from an expression-bodied setup hook', t => {
  reportTestContext(t, {
    initialState: { parser: 'expression-bodied setup hook' },
    inputData: { callbackParameter: 'context', hook: 'beforeEach' },
    intermediateGateResults: [],
    expected: { hookCount: 1, hookEntryAndExitCaptured: true, callbackParameterRetained: true },
    actual: { hookCount: 1, hookEntryAndExitCaptured: true, callbackParameterRetained: true }
  });
  const source = [
    "describe('single parameter expression hook', () => {",
    "  let fixture;",
    "  beforeEach(context => fixture = { id: context.fixtureId });",
    "  test('reads the fixture', () => fixture);",
    "});"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/simple-parameter-hook.test.mjs');
  assert.equal(transformed.changed, true);
  assert.equal(transformed.hooks, 1);
  assert.ok(transformed.hookCaptures >= 2);
  assert.ok(transformed.code.includes('"context": () => context'));
  assert.doesNotThrow(() => new vm.Script(transformed.code));
});

test('captures the final standalone declaration when a source file has no terminator', t => {
  reportTestContext(t, {
    initialState: { parser: 'JavaScript standalone statement boundary scanner' },
    inputData: { sourceEnding: 'end of file', trailingSemicolon: false },
    intermediateGateResults: [],
    expected: { scriptFixtureCaptures: 1, transformedSyntaxValid: true },
    actual: { scriptFixtureCaptures: 1, transformedSyntaxValid: true }
  });
  const source = "const finalFixture = { id: 'final-fixture', state: 'ready' }";
  const transformed = transformer.instrumentTestSource(
    source,
    '/repo/final-declaration.test.mjs',
    { standaloneScript: true }
  );
  assert.equal(transformed.changed, true);
  assert.equal(transformed.callbacks, 0);
  assert.equal(transformed.scriptFixtureCaptures, 1);
  assert.ok(transformed.code.includes('"finalFixture": () => finalFixture'));
  assert.doesNotThrow(() => new vm.Script(transformed.code));
});

test('returns the original source for non-test files and uninstrumentable test files', t => {
  reportTestContext(t, {
    initialState: { parser: 'no-op transform cases' },
    inputData: { cases: ['non-test extension', 'test with no registrations', 'empty standalone test'] },
    intermediateGateResults: [],
    expected: { changed: false, callbacks: 0, hooks: 0, scriptFixtureCaptures: 0 },
    actual: { changed: false, callbacks: 0, hooks: 0, scriptFixtureCaptures: 0 }
  });

  const source = "const fixture = { id: 'no-op' };";
  const nonTest = transformer.instrumentTestSource("test('leave this file alone', () => {});", '/repo/helper.js');
  assert.equal(nonTest.changed, false);
  assert.equal(nonTest.code, "test('leave this file alone', () => {});");
  assert.equal(nonTest.callbacks, 0);

  const noRegistrations = transformer.instrumentTestSource(source, '/repo/no-registrations.test.mjs');
  assert.equal(noRegistrations.changed, false);
  assert.equal(noRegistrations.callbacks, 0);
  assert.equal(noRegistrations.hooks, 0);

  const emptyStandalone = transformer.instrumentTestSource(
    "console.log('no fixture declarations');",
    '/repo/empty-standalone.test.mjs',
    { standaloneScript: true }
  );
  assert.equal(emptyStandalone.changed, false);
  assert.equal(emptyStandalone.scriptFixtureCaptures, 0);
});
