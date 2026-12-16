import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { taskSnapshot, checkTask, reportVersion } from './task-completion-gate.mjs'
import { validateSessionIndependence } from './session-contract.mjs'

const head = 'a'.repeat(40), base = 'b'.repeat(40), tree = 'c'.repeat(40)
const sha256 = v => createHash('sha256').update(v).digest('hex')
const fileBytes = new Map([['/private/request', 'Original assignment'],
  ['/private/amendment', 'Owner approved amendment'], ['/private/issue', 'Canonical issue'],
  ['/private/artifact', 'Actual analysis artifact']])
const digestFile = file => sha256(fileBytes.get(file))
const src = (id, kind, file) => ({ id, kind, file, reference: id, revision: 'v1', sha256: digestFile(file) })
const scope = { schema: 'TASK-SCOPE-v1', task: 'parent-1', outcome: 'Integrated outcome', ref: 'refs/heads/main',
  writers: ['author-1', 'worker-2'],
  sources: [src('S1', 'assignment', '/private/request'), src('S2', 'amendment', '/private/amendment'), src('S3', 'issue', '/private/issue')],
  requirements: [
    { id: 'R1', description: 'Whole journey', sources: ['S1', 'S3'], disposition: 'required',
      criteria: [{ id: 'C1', description: 'Real execution', proof: 'executed' }, { id: 'C2', description: 'Independent journey', proof: 'independent-executed' }] },
    { id: 'R2', description: 'Authorized exclusion', sources: ['S1', 'S2'], disposition: 'excluded', criteria: [],
      exclusion: { source: 'S2', reason: 'Owner explicitly excluded this requirement' } }
  ],
  deliveries: [{ id: 'D1', description: 'Slice 1 acceptance' }],
  scenarioDeclaration: { status: 'none-applicable', reason: 'No named scenarios', sourceIds: ['S1'] },
  decisionLedger: [{ id: 'DL1', decision: 'Owner-approved integrated outcome', sourceId: 'S2', date: '2026-12-01', status: 'APPROVED', governing: true, affectedRequirements: ['R1'] }], artifacts: [{ id: 'A1', file: '/private/artifact', sha256: digestFile('/private/artifact') }],
  priorReports: [] }
const history = { schema: 'TASK-HISTORY-v1', task: scope.task, scopes: [], reports: [] }
const historyBytes = Buffer.from(JSON.stringify(history))
fileBytes.set('/private/history', historyBytes)
const serializedScope = JSON.stringify(scope)
const scopeFile = '/private/scope-1'
fileBytes.set(scopeFile, Buffer.from(serializedScope))
history.scopes.push({ id: 'scope-1', file: scopeFile, sha256: sha256(serializedScope) })
const historyBytes2 = Buffer.from(JSON.stringify(history))
fileBytes.set('/private/history', historyBytes2)
const options = {
  read: file => { if (!fileBytes.has(file)) throw Error('Missing file'); return Buffer.from(fileBytes.get(file)) },
  target: () => ({ repository: 'DenizOner/DogruAdres', ref: scope.ref, head, tree }),
  history: { file: '/private/history', sha256: sha256(historyBytes2) }
}
const snapshot = taskSnapshot(scope, options)
const baseReport = { schema: 'TASK-COMPLETION-PROVENANCE-v2', kind: 'parent-task', reportId: 'audit-1', ...snapshot,
  reviewerSessionId: 'independent-3', writerSessionIds: [...scope.writers], independence: 'VERIFIED', readOnly: true,
  reviewerProvenance: 'Separate actual execution on a distinct session',
  sources: scope.sources.map(x => x.id),
  rows: scope.requirements.map(r => r.disposition === 'excluded' ?
    { id: r.id, sources: r.sources, status: 'AUTHORIZED EXCLUSION', authorizationSource: r.exclusion.source, rationale: 'Explicit owner decision', criteria: [] } :
    { id: r.id, sources: r.sources, status: 'COMPLETE', implementation: ['exact source'],
      criteria: r.criteria.map(c => c.disposition === 'excluded' ?
        { id: c.id, status: 'AUTHORIZED EXCLUSION', authorizationSource: c.exclusion.source, rationale: 'Explicit owner decision' } :
        { id: c.id, status: 'VERIFIED', proof: c.proof, evidence: ['actual proof'] }) }),
  reconciles: [], findings: [], verdict: 'PASS' }
const baseClosure = { ...snapshot, reportVersion: reportVersion(baseReport),
  learning: { status: 'COMPLETE', evidence: ['Existing learning checkpoint'] },
  deliveries: scope.deliveries.map(x => ({ id: x.id, status: 'VERIFIED', evidence: ['Exact accepted delivery'] })) }

function make() {
  const report = JSON.parse(JSON.stringify(baseReport))
  const closure = JSON.parse(JSON.stringify(baseClosure))
  return { scope, options, report, closure, fileBytes }
}

function taskPass(f) {
  assert.equal(checkTask(f.scope, f.report, f.closure, f.options).result, 'TASK COMPLETION METADATA VERIFIED')
}
function taskBlock(f, pattern) {
  assert.throws(() => checkTask(f.scope, f.report, f.closure, f.options), pattern)
}

test('session contract unit: same denizoner + different real sessions => PASS', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-B').valid, true)
  assert.equal(validateSessionIndependence('session-A,session-C', 'session-B').valid, true)
})
test('session contract unit: same session writer/reviewer => BLOCKED', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-A').valid, false)
  assert.ok(validateSessionIndependence('session-A', 'session-A').reasons.includes('REVIEWER_IS_WRITER'))
})
test('session contract unit: blank element in writer list => BLOCKED', () => {
  assert.equal(validateSessionIndependence('session-A,,session-B', 'session-C').valid, false)
  assert.ok(validateSessionIndependence('session-A,,session-B', 'session-C').reasons.includes('MALFORMED_WRITER_SESSION'))
})
test('session contract unit: placeholder ID => BLOCKED', () => {
  assert.equal(validateSessionIndependence('UNVERIFIED', 'session-B').valid, false)
  assert.equal(validateSessionIndependence('session-A', 'UNKNOWN').valid, false)
  assert.equal(validateSessionIndependence('session-A', 'BLOCKED').valid, false)
})
test('session contract unit: reviewer ID with date suffix => BLOCKED (opaque identity)', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-A — 16.12.2026').valid, false)
})
test('session contract unit: reviewer ID with execution URL => BLOCKED', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-A https://ci.example.com/exec/123').valid, false)
})
test('session contract unit: reviewer with two IDs => BLOCKED', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-B,session-C').valid, false)
})
test('session contract unit: reviewer description in separate provenance field is valid', () => {
  assert.equal(validateSessionIndependence('session-A', 'session-B').valid, true)
})
test('task completion v2: different session IDs and valid provenance => PASS', () => {
  const f = make()
  taskPass(f)
})
test('task completion v2: same writer/reviewer session => BLOCKED', () => {
  const f = make(); f.report.reviewerSessionId = f.report.writerSessionIds[0]; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: reviewer session ID with date suffix => BLOCKED', () => {
  const f = make(); f.report.reviewerSessionId = 'independent-3 — 16.12.2026'; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: reviewer session ID with execution URL => BLOCKED', () => {
  const f = make(); f.report.reviewerSessionId = 'independent-3 https://ci.example.com/exec/123'; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: reviewer field holds two IDs => BLOCKED', () => {
  const f = make(); f.report.reviewerSessionId = 'independent-3,other-session'; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: writer list with blank element => BLOCKED', () => {
  const f = make(); f.report.writerSessionIds = ['author-1', '', 'worker-2']; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: duplicate writer session ID => BLOCKED', () => {
  const f = make(); f.report.writerSessionIds = ['author-1', 'author-1']; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: missing writerSessionIds => BLOCKED', () => {
  const f = make(); delete f.report.writerSessionIds; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: missing reviewerSessionId => BLOCKED', () => {
  const f = make(); delete f.report.reviewerSessionId; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: placeholder identity => BLOCKED', () => {
  const f = make(); f.report.writerSessionIds = ['UNVERIFIED']; taskBlock(f, /reviewer provenance/)
  const g = make(); g.report.reviewerSessionId = 'UNKNOWN'; taskBlock(g, /reviewer provenance/)
})
test('task completion v2: writerSessionIds must be an array (string rejected) => BLOCKED', () => {
  const f = make(); f.report.writerSessionIds = 'author-1,worker-2'; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: reviewerProvenance separate from session ID => PASS when ID clean', () => {
  const f = make(); f.report.reviewerProvenance = 'Different person, 2026-12-16, https://ci.example.com/exec/999'; f.closure.reportVersion = reportVersion(f.report); taskPass(f)
})
test('task completion v2: scope.writers vs report writerSessionIds mismatch => BLOCKED', () => {
  const f = make(); f.report.writerSessionIds = ['author-1']; taskBlock(f, /reviewer provenance/)
})
test('task completion v2: v1 schema rejected by v2 gate => BLOCKED', () => {
  const f = make(); f.report.schema = 'TASK-COMPLETION-PROVENANCE-v1'; taskBlock(f, /Stale or wrong task audit/)
})
test('task completion v2: stale or mismatched prior report blocks reconciliation', () => {
  const f = make()
  f.scope.priorReports = [{ id: 'prior-1', file: '/private/prior-1', sha256: '0'.repeat(64) }]
  taskBlock(f, /Wrong prior report|Missing file|Input file changed/)
})
