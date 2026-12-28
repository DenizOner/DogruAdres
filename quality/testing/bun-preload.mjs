import { aroundEach } from 'bun:test';
import diagnostics from './diagnostics.cjs';

import { expect } from 'bun:test';

// Bun exports expect as a callable function with matcher methods on the
// returned object's prototype. Wrap those matcher methods in place so tests
// importing expect directly from "bun:test" are covered without changing the
// imported live binding.
const patchedMatcherPrototypes = new WeakSet();
function installMatcherDiagnostics(sample, depth = 0) {
  if (!sample || depth > 4) return;
  const prototype = Object.getPrototypeOf(sample);
  if (!prototype || prototype === Object.prototype || patchedMatcherPrototypes.has(prototype)) return;
  patchedMatcherPrototypes.add(prototype);
  for (const name of Object.getOwnPropertyNames(prototype)) {
    if (!/^to[A-Z]/.test(name)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    if (!descriptor || typeof descriptor.value !== 'function') continue;
    const original = descriptor.value;
    Object.defineProperty(prototype, name, {
      ...descriptor,
      value: function (...args) {
        const actual = this.actual ?? this.received ?? this.sample ?? null;
        const expected = args[0] ?? null;
        const startedAt = Date.now();
        diagnostics.appendRecord('ASSERTION_BEGIN', {
          runner: 'bun:test', method: name, expected, actual
        }, { runner: 'bun:test' });
        const pass = value => {
          diagnostics.appendRecord('ASSERTION_PASS', {
            runner: 'bun:test', method: name, durationMs: Date.now() - startedAt
          }, { runner: 'bun:test' });
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'bun:test', gate: 'assertion:' + name,
            status: 'PASS', expected, actual
          }, { runner: 'bun:test' });
          return value;
        };
        const fail = error => {
          const serialized = diagnostics.serializeError(error);
          diagnostics.appendRecord('ASSERTION_FAIL', {
            runner: 'bun:test', method: name, durationMs: Date.now() - startedAt,
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized
          }, { runner: 'bun:test' });
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'bun:test', gate: 'assertion:' + name,
            status: 'FAIL',
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized
          }, { runner: 'bun:test' });
          throw error;
        };
        try {
          const result = Reflect.apply(original, this, args);
          return result && typeof result.then === 'function'
            ? result.then(pass, fail)
            : pass(result);
        } catch (error) {
          return fail(error);
        }
      }
    });
  }
  installMatcherDiagnostics(Object.create(prototype), depth + 1);
}
try {
  installMatcherDiagnostics(expect(Symbol.for('da-diagnostic-probe')));
} catch {
  // Lifecycle and JUnit diagnostics remain active when matcher internals vary.
}

aroundEach(async (runTest, context) => {
  const task = context.task;
  const testContext = diagnostics.createTestContext({
    name: task.fullName || task.name || 'unnamed Bun test',
    file: task.file?.filepath || null,
    runner: 'bun:test'
  });
  const initialState = diagnostics.runtimeSnapshot();
  const inputData = {
    testName: testContext.name,
    testFile: testContext.file,
    taskName: task.name || null,
    suite: task.suite?.name || null
  };

  return diagnostics.withTestContext(testContext, async () => {
    diagnostics.appendRecord('TEST_CONTEXT_AUTO', {
      initialState,
      inputData,
      intermediateGateResults: [],
      expected: { status: 'PASS' },
      actual: { status: 'RUNNING' }
    }, { runner: 'bun:test' });
    diagnostics.appendRecord('TEST_CASE_START', {
      testId: testContext.id,
      testName: testContext.name,
      testFile: testContext.file,
      initialState,
      inputData,
      intermediateGateResults: [],
      expected: { status: 'PASS' },
      actual: { status: 'RUNNING' }
    }, { runner: 'bun:test' });

    const startedAt = Date.now();
    await runTest();
    // Bun's aroundEach lifecycle resolves after the test, and task.result
    // carries the actual state/errors rather than relying on console parsing.
    const result = task.result || {};
    const errors = Array.isArray(result.errors) ? result.errors : [];
    const rawState = String(result.state || 'unknown').toLowerCase();
    const status = errors.length || rawState === 'fail' || rawState === 'failed'
      ? 'FAIL'
      : rawState === 'skip' || rawState === 'skipped' ? 'SKIP'
      : rawState === 'todo' ? 'TODO'
      : 'PASS';
    const serializedErrors = errors.map(error => diagnostics.serializeError(error));
    diagnostics.appendRecord('TEST_CASE_' + status, {
      testId: testContext.id,
      testName: testContext.name,
      testFile: testContext.file,
      status,
      durationMs: Date.now() - startedAt,
      initialState,
      inputData,
      intermediateGateResults: [{
        gate: 'bun-test-lifecycle',
        expected: { state: 'pass' },
        actual: { state: rawState },
        status
      }],
      expected: { state: 'pass' },
      actual: { state: rawState, errors: serializedErrors },
      error: serializedErrors
    }, { runner: 'bun:test' });
  });
});
