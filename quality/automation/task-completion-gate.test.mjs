import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { taskSnapshot, checkTask, reportVersion, extractPriorReportFindings } from './task-completion-gate.mjs'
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

// Section 7.6: Historical v1 reports per-finding reconciliation test matrix
function makeHistoricalFixture() {
  const localBytes = new Map(fileBytes)
  const localDigest = file => sha256(localBytes.get(file))
  const localScope = JSON.parse(JSON.stringify(scope))
  localScope.priorReports = []
  const localHistory = { schema: 'TASK-HISTORY-v1', task: localScope.task, scopes: [], reports: [] }
  const anchor = () => {
    const ser = JSON.stringify(localScope)
    if (localHistory.scopes.length === 0 || localBytes.get(localHistory.scopes.at(-1).file) !== ser) {
      const id = 'scope-' + (localHistory.scopes.length + 1), file = '/private/' + id
      localBytes.set(file, Buffer.from(ser))
      localHistory.scopes.push({ id, file, sha256: localDigest(file) })
    }
    localBytes.set('/private/history', Buffer.from(JSON.stringify(localHistory)))
  }
  anchor()
  const localOpts = () => ({
    read: file => { if (!localBytes.has(file)) throw Error('Missing file: ' + file); return Buffer.from(localBytes.get(file)) },
    target: () => ({ repository: 'DenizOner/DogruAdres', ref: localScope.ref, head, tree }),
    history: { file: '/private/history', sha256: localDigest('/private/history') },
  })
  const savePrior = (rawPrior) => {
    const priorObj = { scopeVersion: reportVersion(localScope), ...rawPrior }
    const file = '/private/prior-' + priorObj.reportId
    localBytes.set(file, Buffer.from(JSON.stringify(priorObj)))
    const entry = { id: priorObj.reportId, file, sha256: localDigest(file) }
    localScope.priorReports.push(entry)
    localHistory.reports.push({ ...entry })
    anchor()
    return entry
  }
  const makeV2 = () => {
    const snap = taskSnapshot(localScope, localOpts())
    const reconciles = localScope.priorReports.map(p => {
      const old = JSON.parse(localBytes.get(p.file).toString('utf8'))
      const inv = extractPriorReportFindings(old, p)
      return {
        priorReportId: p.id,
        priorSchema: old.schema,
        priorReportSha256: p.sha256,
        evidence: ['Reconciled ' + p.id],
        findings: inv.findings.map(f => ({
          findingId: f.findingId,
          fingerprint: f.fingerprint,
          status: 'RESOLVED',
          ...(f.requirementId !== null ? { relatedRequirementId: f.requirementId } : {}),
          ...(f.criterionId !== null ? { relatedCriterionId: f.criterionId } : {}),
          resolutionEvidence: ['Resolved in packages/api/src/index.ts; verified with node --test packages/api/src/index.test.ts (PASS) for ' + f.findingId],
        })),
      }
    })
    const report = {
      ...JSON.parse(JSON.stringify(baseReport)),
      reportId: 'audit-v2-current',
      ...snap,
      reconciles,
    }
    const closure = { ...JSON.parse(JSON.stringify(baseClosure)), ...snap, reportVersion: reportVersion(report) }
    return { report, closure }
  }
  return { localBytes, localScope, localHistory, localOpts, savePrior, makeV2, anchor }
}

function makeV1Prior(overrides = {}) {
  return {
    schema: 'TASK-COMPLETION-PROVENANCE-v1',
    reportId: 'v1-audit-1',
    task: 'parent-1',
    verdict: 'BLOCKED',
    findings: [{ id: 'TOP-1', description: 'Top-level missing authorization check in endpoint' }],
    rows: [
      {
        id: 'R1',
        sources: ['S1', 'S3'],
        status: 'PARTIAL',
        findings: [{ id: 'ROW-1', description: 'Row-level missing negative test for R1' }],
        criteria: [
          { id: 'C1', status: 'VERIFIED', proof: 'executed' },
          { id: 'C2', status: 'UNVERIFIED', proof: 'independent-executed' },
        ],
      },
      { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', criteria: [] },
    ],
    required_proof: 'INCOMPLETE',
    risks: ['Unresolved concurrency risk on state transition'],
    ...overrides,
  }
}

test('historical v1: parses valid v1 report, preserves SHA/schema, and inventories top-level, row-level, criterion, required_proof, and risks', () => {
  const fx = makeHistoricalFixture()
  const v1 = makeV1Prior()
  const entry = fx.savePrior(v1)
  const inv = extractPriorReportFindings(v1, entry)
  assert.equal(inv.status, 'HAS_FINDINGS')
  assert.equal(inv.priorSchema, 'TASK-COMPLETION-PROVENANCE-v1')
  assert.equal(inv.priorReportSha256, entry.sha256)
  // Expect 6 findings: TOP-1, row_status R1, ROW-1, criterion_status R1/C2, required_proof, open_risk
  assert.equal(inv.findings.length, 6)
  assert.ok(inv.findings.some(f => f.findingId === 'TOP-1' && f.sourceType === 'top_level_finding'))
  assert.ok(inv.findings.some(f => f.findingId === 'ROW-1' && f.sourceType === 'row_finding'))
  assert.ok(inv.findings.some(f => f.sourceType === 'criterion_status' && f.criterionId === 'C2'))
  assert.ok(inv.findings.some(f => f.sourceType === 'required_proof'))
  assert.ok(inv.findings.some(f => f.sourceType === 'open_risk'))

  // Deterministic fingerprint
  const inv2 = extractPriorReportFindings(v1, entry)
  assert.deepEqual(inv.findings.map(f => f.fingerprint), inv2.findings.map(f => f.fingerprint))
})

test('historical v1: all findings resolved with substantive evidence + v2 session independence => PASS', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())
  const { report, closure } = fx.makeV2()
  assert.equal(checkTask(fx.localScope, report, closure, fx.localOpts()).result, 'TASK COMPLETION METADATA VERIFIED')
})

test('historical v1: leaving one finding unreconciled blocks PASS', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())
  const { report, closure } = fx.makeV2()
  report.reconciles[0].findings.pop()
  closure.reportVersion = reportVersion(report)
  assert.throws(() => checkTask(fx.localScope, report, closure, fx.localOpts()), /findingId set mismatch/)
})

test('historical v1: generic or unrelated resolution evidence is rejected', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())
  const { report, closure } = fx.makeV2()
  report.reconciles[0].findings[0].resolutionEvidence = ['düzeltildi']
  closure.reportVersion = reportVersion(report)
  assert.throws(() => checkTask(fx.localScope, report, closure, fx.localOpts()), /Generic or missing verifiable resolutionEvidence/)

  const { report: r2, closure: c2 } = fx.makeV2()
  const rowFinding = r2.reconciles[0].findings.find(f => f.findingId === 'ROW-1')
  rowFinding.relatedRequirementId = 'R2' // wrong requirement
  c2.reportVersion = reportVersion(r2)
  assert.throws(() => checkTask(fx.localScope, r2, c2, fx.localOpts()), /Unrelated requirement evidence/)
})

test('historical v1: duplicate findingId and unknown findingId are rejected', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())
  const { report, closure } = fx.makeV2()
  report.reconciles[0].findings[1] = { ...report.reconciles[0].findings[0] }
  closure.reportVersion = reportVersion(report)
  assert.throws(() => checkTask(fx.localScope, report, closure, fx.localOpts()), /Invalid or duplicate findingId/)

  const { report: r2, closure: c2 } = fx.makeV2()
  r2.reconciles[0].findings[0].findingId = 'UNKNOWN-ID'
  c2.reportVersion = reportVersion(r2)
  assert.throws(() => checkTask(fx.localScope, r2, c2, fx.localOpts()), /findingId set mismatch/)
})

test('historical v1: prior SHA change or finding content change (fingerprint mismatch) is rejected', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())
  const { report, closure } = fx.makeV2()
  report.reconciles[0].priorReportSha256 = 'f'.repeat(64)
  closure.reportVersion = reportVersion(report)
  assert.throws(() => checkTask(fx.localScope, report, closure, fx.localOpts()), /Stale or missing reconciliation/)

  const { report: r2, closure: c2 } = fx.makeV2()
  r2.reconciles[0].findings[0].fingerprint = 'f'.repeat(64)
  c2.reportVersion = reportVersion(r2)
  assert.throws(() => checkTask(fx.localScope, r2, c2, fx.localOpts()), /fingerprint mismatch/)
})

test('historical v1: unreadable/corrupt v1 report is never treated as zero-findings (fail-closed)', () => {
  const fx = makeHistoricalFixture()
  const badV1 = makeV1Prior({ verdict: 'BLOCKED', findings: [], rows: [{ id: 'R1', sources: ['S1', 'S3'], status: 'COMPLETE', criteria: [{ id: 'C1', status: 'VERIFIED', proof: 'executed' }] }], required_proof: 'VERIFIED', risks: [] })
  fx.savePrior(badV1)
  assert.throws(() => taskSnapshot(fx.localScope, fx.localOpts()), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  const fx2 = makeHistoricalFixture()
  const nonArrayFindings = makeV1Prior({ findings: 'not-an-array' })
  fx2.savePrior(nonArrayFindings)
  assert.throws(() => taskSnapshot(fx2.localScope, fx2.localOpts()), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)
})

test('historical v1: genuine zero-findings v1 PASS is accepted historically but cannot authorize new v2 PASS', () => {
  const fx = makeHistoricalFixture()
  const v1Pass = {
    schema: 'TASK-COMPLETION-PROVENANCE-v1',
    reportId: 'v1-pass-1',
    task: 'parent-1',
    verdict: 'PASS',
    findings: [],
    rows: [
      { id: 'R1', sources: ['S1', 'S3'], status: 'COMPLETE', criteria: [{ id: 'C1', status: 'VERIFIED', proof: 'executed' }, { id: 'C2', status: 'VERIFIED', proof: 'independent-executed' }] },
      { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', authorizationSource: 'S2', rationale: 'Owner explicitly excluded this requirement', criteria: [] },
    ],
  }
  const entry = fx.savePrior(v1Pass)
  const inv = extractPriorReportFindings(v1Pass, entry)
  assert.equal(inv.status, 'VALID_HISTORICAL_ZERO_FINDINGS')
  assert.equal(inv.findings.length, 0)

  // Cannot use v1 PASS as current report
  const v1AsCurrent = { ...JSON.parse(JSON.stringify(baseReport)), ...taskSnapshot(fx.localScope, fx.localOpts()), schema: 'TASK-COMPLETION-PROVENANCE-v1' }
  assert.throws(() => checkTask(fx.localScope, v1AsCurrent, baseClosure, fx.localOpts()), /Stale or wrong task audit/)

  // Valid v2 report with reconciliation of historical v1 PASS passes
  const { report, closure } = fx.makeV2()
  assert.equal(checkTask(fx.localScope, report, closure, fx.localOpts()).reconciledReports, 1)
})

test('historical v1: multiple prior v1 reports keep separate finding sets and v1 BLOCKED findings never disappear', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior({ reportId: 'v1-r1' }))
  fx.savePrior(makeV1Prior({ reportId: 'v1-r2', verdict: 'CHANGES REQUIRED', findings: [{ id: 'R2-TOP', description: 'Second v1 report finding' }], rows: [{ id: 'R1', sources: ['S1', 'S3'], status: 'COMPLETE', criteria: [{ id: 'C1', status: 'VERIFIED', proof: 'executed' }, { id: 'C2', status: 'VERIFIED', proof: 'independent-executed' }] }, { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', criteria: [] }], required_proof: 'VERIFIED', risks: [] }))
  const { report, closure } = fx.makeV2()
  assert.equal(report.reconciles.length, 2)
  assert.equal(checkTask(fx.localScope, report, closure, fx.localOpts()).reconciledReports, 2)

  // Dropping one finding from v1-r2 blocks
  report.reconciles[1].findings = []
  closure.reportVersion = reportVersion(report)
  assert.throws(() => checkTask(fx.localScope, report, closure, fx.localOpts()), /Per-finding reconciliation required/)

  // Same writer/reviewer session still blocks even when all v1 findings are reconciled
  const { report: r3, closure: c3 } = fx.makeV2()
  r3.reviewerSessionId = r3.writerSessionIds[0]
  c3.reportVersion = reportVersion(r3)
  assert.throws(() => checkTask(fx.localScope, r3, c3, fx.localOpts()), /reviewer provenance/)
})

// F1: Mandatory fingerprint verification (missing, empty, wrong, swapped)
test('F1: missing, empty, invalid, wrong, or another-finding fingerprint is rejected', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())

  // Missing fingerprint
  const { report: rMissing, closure: cMissing } = fx.makeV2()
  delete rMissing.reconciles[0].findings[0].fingerprint
  cMissing.reportVersion = reportVersion(rMissing)
  assert.throws(() => checkTask(fx.localScope, rMissing, cMissing, fx.localOpts()), /Missing or invalid finding fingerprint/)

  // Empty fingerprint
  const { report: rEmpty, closure: cEmpty } = fx.makeV2()
  rEmpty.reconciles[0].findings[0].fingerprint = ''
  cEmpty.reportVersion = reportVersion(rEmpty)
  assert.throws(() => checkTask(fx.localScope, rEmpty, cEmpty, fx.localOpts()), /Missing or invalid finding fingerprint/)

  // Wrong fingerprint
  const { report: rWrong, closure: cWrong } = fx.makeV2()
  rWrong.reconciles[0].findings[0].fingerprint = '0'.repeat(64)
  cWrong.reportVersion = reportVersion(rWrong)
  assert.throws(() => checkTask(fx.localScope, rWrong, cWrong, fx.localOpts()), /Finding fingerprint mismatch/)

  // Another finding's fingerprint
  const { report: rSwap, closure: cSwap } = fx.makeV2()
  rSwap.reconciles[0].findings[0].fingerprint = rSwap.reconciles[0].findings[1].fingerprint
  cSwap.reportVersion = reportVersion(rSwap)
  assert.throws(() => checkTask(fx.localScope, rSwap, cSwap, fx.localOpts()), /Finding fingerprint mismatch/)
})

// F2: Mandatory relatedRequirementId / relatedCriterionId + verifiable resolutionEvidence
test('F2: omitted or empty relatedRequirementId / relatedCriterionId is rejected when expected', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())

  // Omitted relatedRequirementId on ROW-1
  const { report: r1, closure: c1 } = fx.makeV2()
  const rowFinding = r1.reconciles[0].findings.find(f => f.findingId === 'ROW-1')
  delete rowFinding.relatedRequirementId
  c1.reportVersion = reportVersion(r1)
  assert.throws(() => checkTask(fx.localScope, r1, c1, fx.localOpts()), /Missing relatedRequirementId/)

  // Empty relatedRequirementId
  const { report: r1b, closure: c1b } = fx.makeV2()
  r1b.reconciles[0].findings.find(f => f.findingId === 'ROW-1').relatedRequirementId = '   '
  c1b.reportVersion = reportVersion(r1b)
  assert.throws(() => checkTask(fx.localScope, r1b, c1b, fx.localOpts()), /Missing relatedRequirementId/)

  // Omitted relatedCriterionId on criterion_status (C2)
  const { report: r2, closure: c2 } = fx.makeV2()
  const critFinding = r2.reconciles[0].findings.find(f => f.relatedCriterionId === 'C2')
  delete critFinding.relatedCriterionId
  c2.reportVersion = reportVersion(r2)
  assert.throws(() => checkTask(fx.localScope, r2, c2, fx.localOpts()), /Missing relatedCriterionId/)

  // Wrong relatedCriterionId
  const { report: r3, closure: c3 } = fx.makeV2()
  r3.reconciles[0].findings.find(f => f.relatedCriterionId === 'C2').relatedCriterionId = 'C1'
  c3.reportVersion = reportVersion(r3)
  assert.throws(() => checkTask(fx.localScope, r3, c3, fx.localOpts()), /Unrelated criterion evidence/)
})

test('F2: resolutionEvidence rejects long prose without verifiable refs and source-only ref without verification ref', () => {
  const fx = makeHistoricalFixture()
  fx.savePrior(makeV1Prior())

  // Long prose without any verifiable source or test reference
  const { report: rProse, closure: cProse } = fx.makeV2()
  rProse.reconciles[0].findings[0].resolutionEvidence = [
    'This authorization gap was carefully reviewed and completely addressed in the codebase.',
  ]
  cProse.reportVersion = reportVersion(rProse)
  assert.throws(() => checkTask(fx.localScope, rProse, cProse, fx.localOpts()), /Generic or missing verifiable resolutionEvidence/)

  // Source file path only without any verification/test/CI reference
  const { report: rSrcOnly, closure: cSrcOnly } = fx.makeV2()
  rSrcOnly.reconciles[0].findings[0].resolutionEvidence = ['Updated packages/api/src/index.ts']
  cSrcOnly.reportVersion = reportVersion(rSrcOnly)
  assert.throws(() => checkTask(fx.localScope, rSrcOnly, cSrcOnly, fx.localOpts()), /Generic or missing verifiable resolutionEvidence/)

  // Empty or malformed evidence
  const { report: rEmpty, closure: cEmpty } = fx.makeV2()
  rEmpty.reconciles[0].findings[0].resolutionEvidence = []
  cEmpty.reportVersion = reportVersion(rEmpty)
  assert.throws(() => checkTask(fx.localScope, rEmpty, cEmpty, fx.localOpts()), /Generic or missing verifiable resolutionEvidence/)
})

// Section 4.6: Fail-closed adversarial legacy v1 parser matrix
test('Section 4.6: unknown or missing row/criterion status and missing criteria fail closed as UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT', () => {
  const validV1Pass = {
    schema: 'TASK-COMPLETION-PROVENANCE-v1',
    reportId: 'v1-pass-strict',
    task: 'parent-1',
    verdict: 'PASS',
    findings: [],
    rows: [
      { id: 'R1', sources: ['S1', 'S3'], status: 'COMPLETE', criteria: [{ id: 'C1', status: 'VERIFIED', proof: 'executed' }, { id: 'C2', status: 'VERIFIED', proof: 'independent-executed' }] },
      { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', criteria: [] },
    ],
  }

  // Unknown row status
  const unknownRowStatus = structuredClone(validV1Pass)
  unknownRowStatus.rows[0].status = 'DONE_MAYBE'
  assert.throws(() => extractPriorReportFindings(unknownRowStatus, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // Missing row status
  const missingRowStatus = structuredClone(validV1Pass)
  delete missingRowStatus.rows[0].status
  assert.throws(() => extractPriorReportFindings(missingRowStatus, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // Unknown criterion status
  const unknownCritStatus = structuredClone(validV1Pass)
  unknownCritStatus.rows[0].criteria[0].status = 'MAYBE_OK'
  assert.throws(() => extractPriorReportFindings(unknownCritStatus, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // Missing criterion status
  const missingCritStatus = structuredClone(validV1Pass)
  delete missingCritStatus.rows[0].criteria[0].status
  assert.throws(() => extractPriorReportFindings(missingCritStatus, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // Missing criteria array on PASS report
  const missingCriteriaOnPass = structuredClone(validV1Pass)
  delete missingCriteriaOnPass.rows[0].criteria
  assert.throws(() => extractPriorReportFindings(missingCriteriaOnPass, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // PASS verdict with negative row status or negative criterion status MUST extract findings (never zero findings)
  const passWithNegRow = structuredClone(validV1Pass)
  passWithNegRow.rows[0].status = 'PARTIAL'
  const invNegRow = extractPriorReportFindings(passWithNegRow, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) })
  assert.equal(invNegRow.status, 'HAS_FINDINGS')
  assert.equal(invNegRow.findings.length, 1)

  const passWithNegCrit = structuredClone(validV1Pass)
  passWithNegCrit.rows[0].criteria[1].status = 'UNVERIFIED'
  const invNegCrit = extractPriorReportFindings(passWithNegCrit, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) })
  assert.equal(invNegCrit.status, 'HAS_FINDINGS')
  assert.equal(invNegCrit.findings.length, 1)

  // Missing/unknown schema -> fail closed
  const missingSchema = structuredClone(validV1Pass)
  delete missingSchema.schema
  assert.throws(() => extractPriorReportFindings(missingSchema, { id: 'v1-pass-strict', sha256: 'a'.repeat(64) }), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)

  // checkTask() integration: corrupt legacy v1 report in priorReports cannot pass snapshot or checkTask
  const fx = makeHistoricalFixture()
  fx.savePrior(unknownRowStatus)
  assert.throws(() => taskSnapshot(fx.localScope, fx.localOpts()), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)
})

// Section 4.6 (Critical Finding 1): Full historical scope coverage & adversarial v1 PASS checks
test('Critical Finding 1: historical v1 PASS validates full historical scope rows, criteria, exclusions, sources, task, and scopeVersion', () => {
  const fx = makeHistoricalFixture()
  const histScope = JSON.parse(JSON.stringify(fx.localScope))
  const histScopeVersion = reportVersion(histScope)

  const fullV1Pass = {
    schema: 'TASK-COMPLETION-PROVENANCE-v1',
    reportId: 'v1-full-pass',
    task: histScope.task,
    scopeVersion: histScopeVersion,
    verdict: 'PASS',
    findings: [],
    rows: [
      {
        id: 'R1',
        sources: ['S1', 'S3'],
        status: 'COMPLETE',
        criteria: [
          { id: 'C1', status: 'VERIFIED', proof: 'executed' },
          { id: 'C2', status: 'VERIFIED', proof: 'independent-executed' },
        ],
      },
      { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', authorizationSource: 'S2', rationale: 'Owner explicitly excluded this requirement', criteria: [] },
    ],
  }

  // 1. Valid complete v1 PASS with historical scope -> VALID_HISTORICAL_ZERO_FINDINGS
  const okInv = extractPriorReportFindings(fullV1Pass, { id: 'v1-full-pass', sha256: 'a'.repeat(64) }, histScope)
  assert.equal(okInv.status, 'VALID_HISTORICAL_ZERO_FINDINGS')
  assert.equal(okInv.findings.length, 0)

  const expectReject = (mutator, label) => {
    const bad = structuredClone(fullV1Pass)
    mutator(bad)
    assert.throws(
      () => extractPriorReportFindings(bad, { id: bad.reportId ?? 'v1-full-pass', sha256: 'a'.repeat(64) }, histScope),
      /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/,
      label
    )
  }

  // 2. rows: []
  expectReject(r => { r.rows = [] }, 'rows: [] must fail closed')
  // 3. Missing required row R1
  expectReject(r => { r.rows = [r.rows[1]] }, 'omitted row R1 must fail closed')
  // 4. Extra row R99 not in historical scope
  expectReject(r => { r.rows.push({ id: 'R99', sources: ['S1'], status: 'COMPLETE', criteria: [{ id: 'C9', status: 'VERIFIED' }] }) }, 'extra row R99 must fail closed')
  // 5. Duplicate row ID
  expectReject(r => { r.rows.push(structuredClone(r.rows[0])) }, 'duplicate row ID must fail closed')
  // 6. Required row missing criteria field
  expectReject(r => { delete r.rows[0].criteria }, 'missing criteria field must fail closed')
  // 7. Required row with criteria: []
  expectReject(r => { r.rows[0].criteria = [] }, 'empty criteria: [] must fail closed')
  // 8. Missing criterion C2
  expectReject(r => { r.rows[0].criteria.pop() }, 'omitted criterion C2 must fail closed')
  // 9. Extra criterion C99
  expectReject(r => { r.rows[0].criteria.push({ id: 'C99', status: 'VERIFIED' }) }, 'extra criterion C99 must fail closed')
  // 10. Duplicate criterion ID
  expectReject(r => { r.rows[0].criteria.push(structuredClone(r.rows[0].criteria[0])) }, 'duplicate criterion ID must fail closed')
  // 11. Criterion moved to wrong row (R2 is excluded, R1 loses C2)
  expectReject(r => { r.rows[1].criteria.push(r.rows[0].criteria.pop()) }, 'criterion moved to wrong row must fail closed')
  // 12. Unauthorized AUTHORIZED EXCLUSION on required row R1
  expectReject(r => { r.rows[0].status = 'AUTHORIZED EXCLUSION' }, 'unauthorized row exclusion must fail closed')
  // 13. Unauthorized AUTHORIZED EXCLUSION on required criterion C1
  expectReject(r => { r.rows[0].criteria[0].status = 'AUTHORIZED EXCLUSION' }, 'unauthorized criterion exclusion must fail closed')
  // 14. Wrong source IDs on row R1
  expectReject(r => { r.rows[0].sources = ['S1'] }, 'wrong source IDs must fail closed')
  // 15. Wrong task ID
  expectReject(r => { r.task = 'other-task' }, 'wrong task ID must fail closed')
  // 16. Wrong scopeVersion
  expectReject(r => { r.scopeVersion = 'f'.repeat(64) }, 'wrong scopeVersion must fail closed')
  // 17. Proof mismatch in PASS report
  expectReject(r => { r.rows[0].criteria[0].proof = 'source' }, 'proof mismatch must fail closed')

  // 18-20. Missing history / corrupt scope JSON / scope hash mismatch in taskSnapshot()
  const fxBadScope = makeHistoricalFixture()
  fxBadScope.savePrior(fullV1Pass)
  const scopeEntry = fxBadScope.localHistory.scopes[0]
  fxBadScope.localBytes.set(scopeEntry.file, Buffer.from('{corrupt-scope-json'))
  assert.throws(() => taskSnapshot(fxBadScope.localScope, fxBadScope.localOpts()), /Input file changed|Unexpected|SyntaxError/)

  const fxMissingHist = makeHistoricalFixture()
  fxMissingHist.savePrior(fullV1Pass)
  const v1WithBadScopeVer = { ...fullV1Pass, reportId: 'v1-bad-sv', scopeVersion: 'e'.repeat(64) }
  const fileBad = '/private/prior-v1-bad-sv'
  fxMissingHist.localBytes.set(fileBad, Buffer.from(JSON.stringify(v1WithBadScopeVer)))
  const shaBad = sha256(fxMissingHist.localBytes.get(fileBad))
  fxMissingHist.localScope.priorReports.push({ id: 'v1-bad-sv', file: fileBad, sha256: shaBad })
  fxMissingHist.localHistory.reports.push({ id: 'v1-bad-sv', file: fileBad, sha256: shaBad })
  fxMissingHist.anchor()
  assert.throws(() => taskSnapshot(fxMissingHist.localScope, fxMissingHist.localOpts()), /absent from anchored history/)

  // 21. Full valid end-to-end checkTask() with genuine zero-findings v1 PASS anchored in history
  const fxOk = makeHistoricalFixture()
  fxOk.savePrior(fullV1Pass)
  const { report, closure } = fxOk.makeV2()
  assert.equal(checkTask(fxOk.localScope, report, closure, fxOk.localOpts()).reconciledReports, 1)
})

// Section 4.1: Historical scope semantic validation, exclusion transitions, and PASS proof/exclusion provenance
test('Section 4.1: historical scope disposition, exclusion authority chain, and PASS exclusion/proof provenance', () => {
  const fx = makeHistoricalFixture()
  const histScope = JSON.parse(JSON.stringify(fx.localScope))
  const histScopeVersion = reportVersion(histScope)
  const basePass = {
    schema: 'TASK-COMPLETION-PROVENANCE-v1',
    reportId: 'v1-sec41',
    task: histScope.task,
    scopeVersion: histScopeVersion,
    verdict: 'PASS',
    findings: [],
    rows: [
      { id: 'R1', sources: ['S1', 'S3'], status: 'COMPLETE', criteria: [{ id: 'C1', status: 'VERIFIED', proof: 'executed' }, { id: 'C2', status: 'VERIFIED', proof: 'independent-executed' }] },
      { id: 'R2', sources: ['S1', 'S2'], status: 'AUTHORIZED EXCLUSION', authorizationSource: 'S2', rationale: 'Owner explicitly excluded this requirement', criteria: [] },
    ],
  }

  // Historical scope disposition missing / unknown -> UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT
  for (const badDisp of [undefined, null, '', 'optional']) {
    const badScope = structuredClone(histScope)
    badScope.requirements[0].disposition = badDisp
    const rep = { ...structuredClone(basePass), scopeVersion: reportVersion(badScope) }
    assert.throws(() => extractPriorReportFindings(rep, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, badScope), /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/)
  }
  const badCritDispScope = structuredClone(histScope)
  badCritDispScope.requirements[0].criteria[0].disposition = 'optional'
  assert.throws(
    () => extractPriorReportFindings({ ...structuredClone(basePass), scopeVersion: reportVersion(badCritDispScope) }, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, badCritDispScope),
    /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/
  )

  // Historical exclusion source missing / not in sources / wrong kind / missing rationale
  for (const mutateExcl of [
    s => { delete s.requirements[1].exclusion.source },
    s => { s.requirements[1].exclusion.source = 'S999' },
    s => { s.requirements[1].sources.push('S3'); s.requirements[1].exclusion.source = 'S3' }, // kind='issue' not in authorizationKinds
    s => { s.requirements[1].exclusion.reason = '' },
  ]) {
    const badScope = structuredClone(histScope)
    mutateExcl(badScope)
    assert.throws(
      () => extractPriorReportFindings({ ...structuredClone(basePass), scopeVersion: reportVersion(badScope) }, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, badScope),
      /UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT/
    )
  }

  // Historical PASS excluded row missing authorizationSource or rationale -> rejected
  const missingExclSource = structuredClone(basePass)
  delete missingExclSource.rows[1].authorizationSource
  assert.throws(() => extractPriorReportFindings(missingExclSource, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, histScope), /Missing or wrong exclusion authorizationSource/)

  const noRationale = structuredClone(basePass)
  delete noRationale.rows[1].rationale
  assert.throws(() => extractPriorReportFindings(noRationale, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, histScope), /Missing exclusion rationale/)

  // Historical PASS VERIFIED criterion missing proof -> rejected
  const noProof = structuredClone(basePass)
  delete noProof.rows[0].criteria[0].proof
  assert.throws(() => extractPriorReportFindings(noProof, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, histScope), /Missing proof for verified criterion/)

  // proofKinds allow-list match succeeds
  const pkScope = structuredClone(histScope)
  pkScope.requirements[0].criteria[0].proofKinds = ['executed', 'postgres-executed']
  const pkPass = { ...structuredClone(basePass), scopeVersion: reportVersion(pkScope) }
  pkPass.rows[0].criteria[0].proof = 'postgres-executed'
  assert.equal(extractPriorReportFindings(pkPass, { id: 'v1-sec41', sha256: 'a'.repeat(64) }, pkScope).status, 'VALID_HISTORICAL_ZERO_FINDINGS')

  // Excluded -> excluded transition: unchanged source+reason passes without new authority; changed reason without new authority fails
  const fxTrans = makeHistoricalFixture()
  const unchangedPass = checkTask(fxTrans.localScope, fxTrans.makeV2().report, fxTrans.makeV2().closure, fxTrans.localOpts())
  assert.equal(unchangedPass.result, 'TASK COMPLETION METADATA VERIFIED')

  fxTrans.localScope.requirements[1].exclusion.reason = 'Silently changed reason without new authority'
  fxTrans.anchor()
  assert.throws(() => taskSnapshot(fxTrans.localScope, fxTrans.localOpts()), /Requirement exclusion change lacks additional authority/)
})
