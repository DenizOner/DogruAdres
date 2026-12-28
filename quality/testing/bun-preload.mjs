import { expect } from 'bun:test';
import { createRequire } from 'node:module';
import diagnostics from './diagnostics.cjs';

const require = createRequire(import.meta.url);
const strictAssert = require('node:assert/strict');
const assertModule = require('node:assert');

// Bun-run standalone acceptance scripts use node:assert as well as Bun matchers.
// Keep assertion outcomes attached to the runner's synthetic command scenario.
diagnostics.installDiagnosticAssertions(strictAssert, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });
if (assertModule.strict) {
  diagnostics.installDiagnosticAssertions(assertModule.strict, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });
}
diagnostics.appendRecord('BUN_ASSERTION_ADAPTER', {
  status: 'PASS',
  patchedModules: ['node:assert', 'node:assert/strict']
}, { runner: process.env.DA_TEST_RUNNER || 'bun:test' });

// Capture the actual Bun runtime once. Test-level start/finish records are
// emitted by bun-test.mjs; legacy native Bun tests are reconciled from JUnit.
const bunRuntime = diagnostics.runtimeSnapshot();
diagnostics.appendRecord('BUN_RUNTIME_START', {
  runtime: bunRuntime,
  supportedHooks: ['beforeEach', 'afterEach'],
  perTestAdapter: 'createDiagnosticTest'
}, { runner: 'bun:test' });

// Associate assertion records with the AsyncLocalStorage context installed by
// createDiagnosticTest(). Native legacy tests without the shared adapter keep
// null test identity here; their case identity is restored from JUnit later.
function currentContext() {
  try {
    const active = diagnostics.currentTestContext?.();
    if (active) return active;
    if (process.env.DA_TEST_CASE_ID) {
      return {
        id: process.env.DA_TEST_CASE_ID,
        name: process.env.DA_TEST_CASE_NAME || 'script-level acceptance scenario',
        file: process.env.DA_TEST_CASE_FILE || null,
        runner: process.env.DA_TEST_RUNNER || 'bun:script'
      };
    }
    return {};
  } catch {
    return {};
  }
}

function appendAssertionRecord(event, method, expected, actual, started, error = null) {
  const context = currentContext();
  const fields = {
    runner: 'bun:test',
    testId: context.id || null,
    testName: context.name || null,
    testFile: context.file || null,
    method,
    expected,
    actual,
    durationMs: Date.now() - started
  };
  if (error) fields.error = diagnostics.serializeError(error);
  diagnostics.appendRecord(event, fields, { runner: 'bun:test' });
}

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
        const context = currentContext();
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
            testId: context.id || null,
            testName: context.name || null,
            testFile: context.file || null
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
            testId: context.id || null,
            testName: context.name || null,
            testFile: context.file || null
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
