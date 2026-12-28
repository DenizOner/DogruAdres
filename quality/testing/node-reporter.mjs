import diagnostics from './diagnostics.cjs';

const EVENT_MAP = {
  'test:start': 'RUNNER_TEST_START',
  'test:pass': 'RUNNER_TEST_PASS',
  'test:fail': 'RUNNER_TEST_FAIL',
  'test:skip': 'RUNNER_TEST_SKIP',
  'test:todo': 'RUNNER_TEST_TODO',
  'test:diagnostic': 'RUNNER_TEST_DIAGNOSTIC',
  'test:plan': 'RUNNER_TEST_PLAN',
  'test:summary': 'RUNNER_TEST_SUMMARY'
};

export function normalizeNodeEvent(event) {
  const data = event.data || {};
  const rawStatus =
    event.type === 'test:pass' || (event.type === 'test:complete' && data.details?.passed === true) ? 'PASS'
    : event.type === 'test:fail' || (event.type === 'test:complete' && data.details?.passed === false) ? 'FAIL'
    : event.type === 'test:skip' ? 'SKIP'
    : event.type === 'test:todo' ? 'TODO'
    : null;
  const isStart = event.type === 'test:start';
  const status = isStart ? 'RUNNING' : rawStatus;
  const isCase = isStart || ['PASS', 'FAIL', 'SKIP', 'TODO'].includes(status);
  const terminal = ['PASS', 'FAIL', 'SKIP', 'TODO'].includes(status);
  const sourceContext = isCase
    ? diagnostics.sourceScenarioContext(data.file, data.name, data.line ?? null)
    : null;
  const failure = data.details?.error || null;
  const expected = status === 'FAIL'
    ? (failure?.expected ?? { status: 'PASS' })
    : (status === 'RUNNING' || terminal ? { status: 'PASS' } : null);
  const actual = status === 'FAIL'
    ? (failure?.actual ?? { status: 'FAIL' })
    : status === 'RUNNING' ? { status: 'RUNNING' }
    : terminal ? { status } : data.details || null;

  return {
    nodeEvent: event.type,
    testId: data.testId || null,
    parentId: data.parentId || null,
    testName: data.name || null,
    testFile: data.file || null,
    line: data.line ?? null,
    column: data.column ?? null,
    nesting: data.nesting ?? null,
    durationMs: data.duration_ms ?? null,
    status,
    scenario: isCase ? { name: data.name || null, source: 'node-test-event-and-source-index', file: data.file || null, line: data.line ?? null, sourceContext } : null,
    initialState: isStart ? { ...diagnostics.runtimeSnapshot(), sourceContext } : null,
    inputData: isCase ? {
      testName: data.name || null,
      testFile: data.file || null,
      line: data.line ?? null,
      column: data.column ?? null,
      nesting: data.nesting ?? null,
      sourceContext
    } : null,
    intermediateGateResults: terminal ? [{
      gate: 'node-test-runner',
      expected: { status: 'PASS' },
      actual: { status },
      status: status === 'PASS' ? 'PASS' : status
    }] : [],
    expected,
    actual,
    error: failure ? diagnostics.serializeError(failure) : null,
    diagnostic: data.message || null
  };
}

export default async function* reporter(source) {
  for await (const event of source) {
    const payload = normalizeNodeEvent(event);
    diagnostics.appendRecord(
      EVENT_MAP[event.type] || 'RUNNER_EVENT',
      payload,
      { runner: 'node:test' }
    );
  }
}
