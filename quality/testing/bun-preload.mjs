import { expect } from 'bun:test';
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
