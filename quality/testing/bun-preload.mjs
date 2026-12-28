import { aroundEach } from 'bun:test';
import diagnostics from './diagnostics.cjs';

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
