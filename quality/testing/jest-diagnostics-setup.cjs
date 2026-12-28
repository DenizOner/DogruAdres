'use strict';

const crypto = require('node:crypto');
const diagnostics = require('./diagnostics.cjs');
const nativeExpect = global.expect;

function instrumentMatcherTree(tree, actual, matcherPath = []) {
  return new Proxy(tree, {
    get(target, property) {
      const member = Reflect.get(target, property, target);
      if (property === 'not' || property === 'resolves' || property === 'rejects' || property === 'soft') {
        return instrumentMatcherTree(member, actual, [...matcherPath, String(property)]);
      }
      if (typeof member !== 'function') return member;
      return (...args) => {
        const method = [...matcherPath, String(property)].join('.');
        const startedAt = Date.now();
        const expected = args.length ? args[0] : null;
        diagnostics.appendRecord('ASSERTION_BEGIN', {
          runner: 'jest',
          method,
          expected,
          actual
        }, { runner: 'jest' });
        const complete = value => {
          diagnostics.appendRecord('ASSERTION_PASS', {
            runner: 'jest', method, durationMs: Date.now() - startedAt
          }, { runner: 'jest' });
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'jest', gate: 'assertion:' + method,
            status: 'PASS', expected, actual
          }, { runner: 'jest' });
          return value;
        };
        const fail = error => {
          const serialized = diagnostics.serializeError(error);
          diagnostics.appendRecord('ASSERTION_FAIL', {
            runner: 'jest', method, durationMs: Date.now() - startedAt,
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized
          }, { runner: 'jest' });
          diagnostics.appendRecord('GATE_RESULT', {
            runner: 'jest', gate: 'assertion:' + method,
            status: 'FAIL',
            expected: serialized.expected ?? expected,
            actual: serialized.actual ?? actual,
            error: serialized
          }, { runner: 'jest' });
          throw error;
        };
        try {
          const result = Reflect.apply(member, target, args);
          return result && typeof result.then === 'function'
            ? result.then(complete, fail)
            : complete(result);
        } catch (error) {
          return fail(error);
        }
      };
    }
  });
}

if (typeof nativeExpect === 'function') {
  global.expect = new Proxy(nativeExpect, {
    apply(target, thisArg, args) {
      const expectation = Reflect.apply(target, thisArg, args);
      return instrumentMatcherTree(expectation, args[0]);
    }
  });
}

const registered = new WeakSet();
function recordCurrentTest() {
  const state = typeof nativeExpect?.getState === 'function' ? nativeExpect.getState() : {};
  const name = state.currentTestName || 'unnamed Jest test';
  const file = state.testPath || null;
  const testId = crypto.randomUUID();
  diagnostics.appendRecord('TEST_CONTEXT_AUTO', {
    runner: 'jest',
    testId,
    testName: name,
    testFile: file,
    initialState: diagnostics.runtimeSnapshot(),
    inputData: { testName: name, testFile: file },
    intermediateGateResults: [],
    expected: { status: 'PASS' },
    actual: { status: 'RUNNING' }
  }, { runner: 'jest' });
}
if (typeof global.beforeEach === 'function') {
  global.beforeEach(recordCurrentTest);
}
