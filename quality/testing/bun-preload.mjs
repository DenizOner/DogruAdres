import { aroundEach, expect } from 'bun:test';
import diagnostics from './diagnostics.cjs';

// Bun's supported expect API is stable across runners; keep this adapter
// independent of lifecycle hooks that may not exist in the pinned Bun version.
const patched = new WeakSet();

function instrumentMatchers(sample, depth = 0) {
  if (!sample || (typeof sample !== 'object' && typeof sample !== 'function') || depth > 5) return;
  const prototype = Object.getPrototypeOf(sample);
  if (!prototype || prototype === Object.prototype || patched.has(prototype)) return;
  patched.add(prototype);

  for (const name of Object.getOwnPropertyNames(prototype)) {
    if (!/^to[A-Z]/.test(name)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    if (!descriptor || typeof descriptor.value !== 'function') continue;
    const original = descriptor.value;

    Object.defineProperty(prototype, name, {
      ...descriptor,
      value: function (...args) {
        const actual = this.actual ?? this.received ?? this.sample ?? null;
        const expected = args.length ? args[0] : null;
        const started = Date.now();
        diagnostics.appendRecord('ASSERTION_BEGIN', {
          runner: 'bun:test', method: name, expected, actual
        }, { runner: 'bun:test' });

        const pass = value => {
          diagnostics.appendRecord('ASSERTION_PASS', {
            runner: 'bun:test', method: name, durationMs: Date.now() - started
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
            runner: 'bun:test', method: name, durationMs: Date.now() - started,
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized
          }, { runner: 'bun:test' });
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'bun:test', gate: 'assertion:' + name, status: 'FAIL',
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

  instrumentMatchers(Object.create(prototype), depth + 1);
}

try {
  instrumentMatchers(expect(Symbol.for('da-test-diagnostics-probe')));
} catch (error) {
  diagnostics.appendRecord('BUN_MATCHER_DIAGNOSTIC_UNAVAILABLE', {
    status: 'WARN',
    error: diagnostics.serializeError(error)
  }, { runner: 'bun:test' });
}


// Record the real per-test lifecycle. JUnit remains a secondary confirmation
// report, but this hook captures initial state before the callback executes.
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
  const startedAt = Date.now();

  return diagnostics.withTestContext(testContext, async () => {
    diagnostics.appendRecord('TEST_CONTEXT_AUTO', {
      initialState, inputData, intermediateGateResults: [],
      expected: { status: 'PASS' }, actual: { status: 'RUNNING' }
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

    try {
      const result = await runTest();
      const taskResult = task.result || {};
      const errors = Array.isArray(taskResult.errors) ? taskResult.errors : [];
      const rawState = String(taskResult.state || 'pass').toLowerCase();
      const status = errors.length || ['fail', 'failed'].includes(rawState)
        ? 'FAIL'
        : ['skip', 'skipped'].includes(rawState) ? 'SKIP'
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
          expected: { status: 'PASS' },
          actual: { status },
          status
        }],
        expected: { status: 'PASS' },
        actual: { status, taskState: rawState, errors: serializedErrors },
        error: serializedErrors
      }, { runner: 'bun:test' });
      return result;
    } catch (error) {
      const serialized = diagnostics.serializeError(error);
      diagnostics.appendRecord('TEST_CASE_FAIL', {
        testId: testContext.id,
        testName: testContext.name,
        testFile: testContext.file,
        status: 'FAIL',
        durationMs: Date.now() - startedAt,
        initialState,
        inputData,
        intermediateGateResults: [{
          gate: 'bun-test-lifecycle',
          expected: { status: 'PASS' },
          actual: { status: 'FAIL' },
          status: 'FAIL'
        }],
        expected: { status: 'PASS' },
        actual: { status: 'FAIL' },
        error: serialized
      }, { runner: 'bun:test' });
      throw error;
    }
  });
});
