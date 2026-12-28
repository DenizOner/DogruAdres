import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const transformer = require('./scenario-context-transform.cjs');
const diagnostics = require('./diagnostics.cjs');

test('captures real outer fixture and test-local inputs from transformed callbacks', async () => {
  const source = [
    "const fixture = { id: 'fixture-955', state: 'ready' };",
    "test('runtime scenario', async () => {",
    "  const request = { method: 'POST', body: { enabled: true } };",
    "  const response = { status: 201 };",
    "  const { payload: requestPayload, actor } = { payload: { accepted: true }, actor: { role: 'seller' } };",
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
    test(_name, run) { callback = run; },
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
  sandbox.globalThis = sandbox;
  vm.runInNewContext(transformed.code, sandbox, { filename: '/repo/runtime.test.mjs' });
  assert.equal(await callback(), 202);

  const entry = captures.find(record => record.metadata.phase === 'CALLBACK_ENTRY');
  const locals = captures.filter(record => record.metadata.phase === 'CALLBACK_LOCAL_DECLARATION');
  assert.ok(entry, 'callback entry must emit an initial-state snapshot');
  assert.deepEqual(entry.bindings.fixture, { id: 'fixture-955', state: 'ready' });
  assert.ok(locals.some(record => record.bindings.request?.body?.enabled === true));
  assert.ok(locals.some(record => record.bindings.response?.status === 201));
  assert.ok(locals.some(record => record.bindings.requestPayload?.accepted === true));
  assert.ok(locals.some(record => record.bindings.actor?.role === 'seller'));
});

test('records real parameterized test data as callback input', async () => {
  const rows = [{ id: 'case-955', expected: true }];
  const source = [
    "test.each(rows)('parameterized scenario', ({ id, expected }) => {",
    "  const requestPayload = { id, enabled: expected };",
    "  return requestPayload.enabled;",
    "});"
  ].join('\\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/parameterized.test.mjs');
  let runCase;
  function fakeTest() {}
  fakeTest.each = values => (_name, callback) => { runCase = () => callback(values[0]); };
  const captures = [];
  const sandbox = {
    test: fakeTest,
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
  assert.deepEqual(entry.metadata.callbackParameterNames, ['id', 'expected']);
  assert.equal(entry.bindings.id, 'case-955');
  assert.equal(entry.bindings.expected, true);
  assert.ok(captures.some(record => record.bindings.requestPayload?.id === 'case-955'));
});

test('does not rewrite expression-bodied callbacks or test-like comments', () => {
  const source = [
    "// test('comment only', () => { const fixture = 1; });",
    "test('expression callback', () => fixture.value);"
  ].join('\n');
  const transformed = transformer.instrumentTestSource(source, '/repo/expression.test.ts');
  assert.equal(transformed.changed, false);
  assert.equal(transformed.callbacks, 0);
});

test('runtime fixture values are propagated into a testcase terminal record', async t => {
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  assert.ok(output, 'the shared runner must configure the JSONL output path');
  const registrations = [];
  const wrapped = diagnostics.createDiagnosticTest(
    (name, callback) => { registrations.push({ name, callback }); },
    { runner: 'scenario-context-capture-regression', testFile: fileURLToPath(import.meta.url) }
  );
  wrapped('runtime fixture capture contract', () => {
    diagnostics.captureScenarioBindings(
      { phase: 'CALLBACK_ENTRY', sourceLine: 1, captureId: 'capture-regression' },
      { fixture: () => ({ id: 'runtime-fixture-955', state: 'ready' }) }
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
});
