import { beforeEach, afterEach, expect } from 'bun:test';
import { createHash } from 'node:crypto';
import diagnostics from './diagnostics.cjs';

// Bun 1.4.2 provides beforeEach/afterEach and expect.getState(). Its
// aroundEach export was introduced later, so this adapter deliberately uses
// the older stable hook API for the pinned CI runtime.
const activeTests = new Map();

function currentTestState() {
  try {
    return typeof expect.getState === 'function' ? expect.getState() : {};
  } catch {
    return {};
  }
}

function currentTestIdentity(state) {
  const testName = state.currentTestName || 'unnamed Bun test';
  const testFile = state.testPath || null;
  const identity = createHash('sha256')
    .update(String(testFile || 'unknown-file'))
    .update('\0')
    .update(String(testName))
    .digest('hex');
  return { identity, testId: identity, testName, testFile };
}

function appendAssertionRecord(event, method, expected, actual, started, error = null) {
  const state = currentTestState();
  const identity = currentTestIdentity(state);
  const fields = {
    runner: 'bun:test',
    testId: identity.testId,
    testName: identity.testName,
    testFile: identity.testFile,
    method,
    expected,
    actual,
    durationMs: Date.now() - started
  };
  if (error) fields.error = diagnostics.serializeError(error);
  diagnostics.appendRecord(event, fields, { runner: 'bun:test' });
}

beforeEach(() => {
  const state = currentTestState();
  const identity = currentTestIdentity(state);
  const initialState = diagnostics.runtimeSnapshot();
  const inputData = {
    testName: identity.testName,
    testFile: identity.testFile,
    assertionCallsAtStart: state.assertionCalls ?? 0,
    expectedAssertionsNumber: state.expectedAssertionsNumber ?? null
  };
  const record = {
    ...identity,
    initialState,
    inputData,
    startedAt: Date.now()
  };
  activeTests.set(identity.identity, record);

  diagnostics.appendRecord('TEST_CONTEXT_AUTO', {
    testId: identity.testId,
    testName: identity.testName,
    testFile: identity.testFile,
    initialState,
    inputData,
    intermediateGateResults: [],
    expected: { status: 'PASS' },
    actual: { status: 'RUNNING' }
  }, { runner: 'bun:test' });

  diagnostics.appendRecord('TEST_CASE_START', {
    testId: identity.testId,
    testName: identity.testName,
    testFile: identity.testFile,
    initialState,
    inputData,
    intermediateGateResults: [],
    expected: { status: 'PASS' },
    actual: { status: 'RUNNING' }
  }, { runner: 'bun:test' });
});

afterEach(() => {
  const state = currentTestState();
  const identity = currentTestIdentity(state);
  const record = activeTests.get(identity.identity);
  const startedAt = record?.startedAt ?? Date.now();
  const actual = {
    lifecycle: 'afterEach-completed',
    assertionCalls: state.assertionCalls ?? null,
    expectedAssertionsNumber: state.expectedAssertionsNumber ?? null,
    isExpectingAssertions: state.isExpectingAssertions ?? null
  };
  diagnostics.appendRecord('TEST_CASE_END', {
    testId: identity.testId,
    testName: identity.testName,
    testFile: identity.testFile,
    status: 'COMPLETED',
    durationMs: Date.now() - startedAt,
    initialState: record?.initialState ?? diagnostics.runtimeSnapshot(),
    inputData: record?.inputData ?? {
      testName: identity.testName,
      testFile: identity.testFile
    },
    intermediateGateResults: [{
      gate: 'bun-afterEach-lifecycle',
      expected: { lifecycle: 'afterEach-completed' },
      actual,
      status: 'PASS'
    }],
    expected: { lifecycle: 'afterEach-completed' },
    actual
  }, { runner: 'bun:test' });
  activeTests.delete(identity.identity);
});

// Bun's expect implementation exposes its matcher methods on the returned
// expectation object's prototype. Patch that prototype once, preserving the
// native assertion semantics and reporting every matcher as a structured gate.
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
        appendAssertionRecord('ASSERTION_BEGIN', name, expected, actual, started);

        const pass = value => {
          appendAssertionRecord('ASSERTION_PASS', name, expected, actual, started);
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'bun:test',
            gate: 'assertion:' + name,
            status: 'PASS',
            expected,
            actual,
            testId: currentTestIdentity(currentTestState()).testId,
            testName: currentTestIdentity(currentTestState()).testName,
            testFile: currentTestIdentity(currentTestState()).testFile
          }, { runner: 'bun:test' });
          return value;
        };

        const fail = error => {
          const serialized = diagnostics.serializeError(error);
          appendAssertionRecord('ASSERTION_FAIL', name, serialized.expected ?? expected, serialized.actual ?? actual, started, error);
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'bun:test',
            gate: 'assertion:' + name,
            status: 'FAIL',
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized,
            testId: currentTestIdentity(currentTestState()).testId,
            testName: currentTestIdentity(currentTestState()).testName,
            testFile: currentTestIdentity(currentTestState()).testFile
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
