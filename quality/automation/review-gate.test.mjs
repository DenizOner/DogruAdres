import { test as nodeTest } from 'node:test'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { taskSnapshot, checkTask, reportVersion, readIntegratedTarget, extractPriorReportFindings } from './task-completion-gate.mjs'
import nodeAssert from 'node:assert/strict'
import { createDiagnosticTest, createDiagnosticAssert, traceDiagnosticCall, reportTestContext } from '../testing/diagnostics.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { client, evaluate as rawEvaluate, parseReview, parseReviewV2, parseReviewV3, parseGapReport, parseGapReportV2, parseGapReportV3, parseGapReportV4, parseFindingRegistry, findingFingerprint, parseFeedbackDispositions, feedbackSourceInventory as rawFeedbackSourceInventory, feedbackDispositionCoverage as rawFeedbackDispositionCoverage, trustedAuditAuthor, isTrustedLearningOrchestratorContext, taskBoundAuditReply, qualityRequestKey as rawQualityRequestKey, parseCodecovPatchReport, parseCodecovPatchCheckRun, codecovPatchCoverage, currentReviewReport as rawCurrentReviewReport, currentGapReport as rawCurrentGapReport, currentFinalLearningCheckpoint as rawCurrentFinalLearningCheckpoint, parseQualityRequestComment, hasQualityRequest, CODEX_REVIEW_BOT_ID, QUALITY_STATUS_MARKER, QUALITY_REQUEST_MARKER, qualityControlComment, GITHUB_ACTIONS_BOT_ID, parseQualityStatusComment, buildQualityStatusComment, buildQualityRequestComment, buildQualityLedgerMarker, activeQualityRequest, validateReviewReportBody as rawValidateReviewReportBody, validateGapReportBody as rawValidateGapReportBody, gapStateDiagnostics as rawGapStateDiagnostics, gapFeedbackVersion as rawGapFeedbackVersion, learningCheckpointVersion as rawLearningCheckpointVersion, ciEvidenceFingerprint, ciSettled, unzipEntryText, reviewDiffFingerprint, reviewStateDiagnostics as rawReviewStateDiagnostics, assessReviewApplicability, parseChallengeFrom, CHALLENGE_REQUIRED_FROM, CHALLENGE_FROM_MS, makeRecord as rawMakeRecord, readSlot, writeSlot, version, withRecordLock, analysisContext as rawAnalysisContext, evidenceVersion as rawEvidenceVersion, snapshotTarget, feedbackInventory as rawFeedbackInventory, snapshotPayload, snapshotEvidencePair, stableReadFingerprint, evaluateStage as rawEvaluateStage, isLowRiskDocumentationChange, fetchProofVerifications, createGhRunner, normalizeGhCliError, withGitHubOperationContext, bootstrapQualityRequest, isPR955Bootstrap, REPO } from './review-gate.mjs'
import { deletedStatusCommentRecoverySeed } from './pr-quality-orchestrator.mjs'
import { parseReviewGateDispatchEvent, validateSnapshotPair } from './review-gate-input.mjs'
import { normalizeRequiredStatusChecks, PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'
import { validateDispatchEnvelope, buildCheckRunPayload } from './publish-pr-feedback-check.mjs'
import { REQUIRED_CHECKS, RULESET_REQUIRED_CONTEXTS, RULESET_REQUIRED_CHECKS, ADVISORY_PROVIDER_CHECKS, COVERAGE_EVIDENCE_CHECK, FOUNDATION_WORKFLOW_ID, FOUNDATION_WORKFLOW_PATH, FOUNDATION_WORKFLOW_NAME } from '../ci/ci-impact-plan.mjs'

// ---------------------------------------------------------------------------
// Review/learning test diagnostics.
// Every registered test, assertion and high-level gate call emits one-line
// JSON records. These records are deliberately verbose enough to reconstruct
// the failing decision path from GitHub Actions logs without rerunning locally.
// ---------------------------------------------------------------------------
const test = createDiagnosticTest(nodeTest, {
  runner: 'node:test',
  testFile: 'quality/automation/review-gate.test.mjs'
})
const assert = createDiagnosticAssert(nodeAssert)
const traceGateCall = (name, implementation) => traceDiagnosticCall(name, implementation)
const evaluate = traceGateCall('evaluate', rawEvaluate)
const feedbackSourceInventory = traceGateCall('feedbackSourceInventory', rawFeedbackSourceInventory)
const feedbackDispositionCoverage = traceGateCall('feedbackDispositionCoverage', rawFeedbackDispositionCoverage)
const qualityRequestKey = traceGateCall('qualityRequestKey', rawQualityRequestKey)
const currentReviewReport = traceGateCall('currentReviewReport', rawCurrentReviewReport)
const currentGapReport = traceGateCall('currentGapReport', rawCurrentGapReport)
const currentFinalLearningCheckpoint = traceGateCall('currentFinalLearningCheckpoint', rawCurrentFinalLearningCheckpoint)
const validateReviewReportBody = traceGateCall('validateReviewReportBody', rawValidateReviewReportBody)
const validateGapReportBody = traceGateCall('validateGapReportBody', rawValidateGapReportBody)
const gapStateDiagnostics = traceGateCall('gapStateDiagnostics', rawGapStateDiagnostics)
const gapFeedbackVersion = traceGateCall('gapFeedbackVersion', rawGapFeedbackVersion)
const learningCheckpointVersion = traceGateCall('learningCheckpointVersion', rawLearningCheckpointVersion)
const reviewStateDiagnostics = traceGateCall('reviewStateDiagnostics', rawReviewStateDiagnostics)
const makeRecord = traceGateCall('makeRecord', rawMakeRecord)
const analysisContext = traceGateCall('analysisContext', rawAnalysisContext)
const evidenceVersion = traceGateCall('evidenceVersion', rawEvidenceVersion)
const feedbackInventory = traceGateCall('feedbackInventory', rawFeedbackInventory)
const evaluateStage = traceGateCall('evaluateStage', rawEvaluateStage)

const head = 'a'.repeat(40), base = 'b'.repeat(40)
const user = { login: 'maintainer', type: 'User' }
const early = '2026-01-01T00:00:00Z', done = '2026-01-01T00:01:00Z', late = '2026-01-01T00:02:00Z'
const comment = (body, id = 1, updated_at = early) => ({ id, body, created_at:updated_at, updated_at, user, author_association: 'OWNER' })

// Category B detail is a continuation of engineering_challenge. Keep it
// adjacent to that field so fixtures follow the real machine-readable grammar.
function withEngineeringChallengeDetail(body, detail) {
  if (!detail) return body
  const lines = String(body ?? '').split(/\r?\n/)
  const at = lines.findIndex(line => line.startsWith('engineering_challenge:'))
  if (at < 0) throw Error('Cannot attach challenge detail without engineering_challenge')
  lines.splice(at + 1, 0, '  ' + detail.trim())
  return lines.join('\n')
}

// Every correction receipt must be strictly later than every prior receipt in
// its own ledger. Tests should model GitHub's immutable chronology, not create
// ambiguous equal-timestamp versions.
function nextReceiptTimestamp(s, kind, requested = late) {
  if (!['review', 'gap'].includes(kind)) throw Error('Unknown audit receipt kind')
  // Keep receipts later than every prior event, including the task request.
  const prior = s.comments.map(c => Date.parse(c.updated_at ?? c.created_at ?? 0))
    .filter(Number.isFinite)
  return new Date(Math.max(Date.parse(requested), ...prior.map(value => value + 1000))).toISOString()
}
const reviewFp = reviewDiffFingerprint({ prFiles: [] })
function learningInput() {
  return {
    schema: 'da-learning-checkpoint-v2', outcome: 'no-material-learning', dedupChecked: true,
    disposition: 'no-proposal', summary: 'No material reusable engineering or delivery-process lesson emerged from this PR.',
    rationale: 'The change stayed within an already-covered behavior; source, tests, feedback and CI exposed no repeatable defect or process gap.',
    search: 'Searched current AGENTS.md, relevant skills and existing Issue/PR proposals by changed mechanism; no matching gap or duplicate proposal was found.'
  }
}
const review = (overrides = {}, id = 1, stamp = early) => {
  const fields = { target: 'DenizOner/DogruAdres PR #1', HEAD_SHA: head, base_SHA: base,
    writer_session_ids: 'writer-session', reviewer_session_id: 'reviewer-session', reviewer_provenance: 'Separate actual execution', transport: 'relay', inspected: 'source',
    coverage: 'tested scenarios', evidence: 'checks', findings: 'none', required_proof: 'VERIFIED', resolves: 'none',
    feedbackVersion: feedbackSourceInventory(sourceSnapshot()).feedbackVersion, feedback_dispositions: '[]',
    learning_record: JSON.stringify(learningInput()), request_key: qualityRequestKey(sourceSnapshot(), 'review'),
    engineering_challenge: 'ACCEPTABLE', finding_registry: overrides.finding_registry ?? (overrides.findings && overrides.findings !== 'none' ? JSON.stringify([{ id: 'REV-FIXTURE', fingerprint: findingFingerprint({ id: 'REV-FIXTURE', severity: 'P2', summary: 'Fixture review finding that requires tracked resolution.' }), status: 'OPEN', severity: 'P2', summary: 'Fixture review finding that requires tracked resolution.' }]) : '[]'),
    verdict: 'PASS', reviewFingerprint: reviewFp, ...overrides }
  // Undefined means the field is absent, not the literal string "undefined".
  const reportFields = Object.entries(fields).filter(([, value]) => value !== undefined)
  return comment(['REVIEW-PROVENANCE-v3', ...reportFields.map(([k,v]) => k + ': ' + v)].join('\n'), id, stamp)
}
const reviewV2 = (overrides = {}, id = 1, stamp = early) => {
  const current = review(overrides, id, stamp)
  const body = current.body.split('\n')
    .filter(line => !line.startsWith('finding_registry:'))
    .map((line, index) => index === 0 ? 'REVIEW-PROVENANCE-v2' : line)
    .join('\n')
  return { ...current, body }
}
// v1-format review report: used only by the legacy parseReview() transition tests
// (R1-R12). v1 reports do NOT authorize a new merge under the v2 gate.
const reviewV1 = (overrides = {}, id = 1, stamp = early) => {
  const fields = { target: 'DenizOner/DogruAdres PR #1', HEAD_SHA: head, base_SHA: base,
    writers: 'writer-session', reviewer: 'reviewer-session', transport: 'relay', inspected: 'source',
    coverage: 'tested scenarios', evidence: 'checks', findings: 'none', required_proof: 'VERIFIED', resolves: 'none',
    verdict: 'PASS', reviewFingerprint: reviewFp, ...overrides }
  return comment(['REVIEW-PROVENANCE-v1', ...Object.entries(fields).map(([k,v]) => k + ': ' + v)].join('\n'), id, stamp)
}
const codex = (overrides = {}) => ({
  ...comment('<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' +
    JSON.stringify({ code_review: { commit_sha: head, status: 'completed', has_any_findings: false,
      has_unresolved_findings: false, ...overrides } }) + ' -->\n| Code Review | Completed <relative-time datetime="' + done + '">done</relative-time> |', 2, done),
  user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot', id: CODEX_REVIEW_BOT_ID }
})
const gap = (overrides = {}, id = 2, stamp = done) => {
  const baseSnap = { pr: 1, head, base, main: base, baseRef: 'main', behind: 0, state: 'OPEN',
    draft: false, mergeable: 'MERGEABLE', reviews: [], threads: [], inline: [], submitted: [], reactions: [],
    comments: [review()], timeline: [], ci: ciFixture(), createdAt: early, author: user.login, body: 'Scope' }
  const fields = { target: 'DenizOner/DogruAdres PR #1', HEAD_SHA: head, base_SHA: base,
    feedbackVersion: gapFeedbackVersion(baseSnap), ciEvidenceFingerprint: ciEvidenceFingerprint(baseSnap.ci),
    request_key: qualityRequestKey(baseSnap, 'gap'),
    writer_session_ids: 'writer-session', reviewer_session_id: 'gap-session', reviewer_provenance: 'Separate actual execution', transport: 'relay', inspected: 'complete diff',
    coverage: 'requirements traced end to end', evidence: 'executed tests and CI', feedback_dispositions: '[]',
    finding_registry: overrides.finding_registry ?? (overrides.findings && overrides.findings !== 'none' ? JSON.stringify([{ id: 'GAP-FIXTURE', fingerprint: findingFingerprint({ id: 'GAP-FIXTURE', severity: 'P2', summary: 'Fixture GAP finding that requires tracked resolution.' }), status: 'OPEN', severity: 'P2', summary: 'Fixture GAP finding that requires tracked resolution.' }]) : '[]'),
    learning_checkpoint: 'VERIFIED', learning_checkpoint_version: '0'.repeat(64), findings: 'none',
    required_proof: 'VERIFIED', independence: 'VERIFIED', read_only: 'true', resolves: 'none',
    verdict: 'GAP PASS', ...overrides }
  return comment(['TASK-GAP-AUDIT-v4', ...Object.entries(fields).map(([k, v]) => k + ': ' + v)].join('\n'), id, stamp)
}
const gapV3 = (overrides = {}, id = 2, stamp = done) => {
  const current = gap(overrides, id, stamp)
  const body = current.body.split('\n')
    .filter(line => !line.startsWith('finding_registry:'))
    .map((line, index) => index === 0 ? 'TASK-GAP-AUDIT-v3' : line)
    .join('\n')
  return { ...current, body }
}
const B22_PRODUCER_CONTEXTS = Object.freeze([
  'Chrome Core — Store, Buyer, Seller & Document Scanner',
  'B22 Audit Lease & Native Worker Recovery — isolated PG16',
  'B22 Chrome — Vehicle, Admin SMTP & Verification'
])

function planFixture(decisions = {}) {
  const jobs = {}
  for (const r of REQUIRED_CHECKS) jobs[r.key] = { context: r.context, decision: 'RUN', reason: 'relevant_impact', fingerprint: 'f'.repeat(64) }
  // B22 is intentionally outside REQUIRED_CHECKS because its ruleset context
  // represents the aggregate acceptance job, not the three real producers.
  // Keep this separate planner disposition explicit in fixtures: successful
  // producer check-runs below are valid only when the planner says RUN.
  jobs.b22_browser = {
    context: 'B22 browser acceptance and document scanner — Chrome and ClamAV',
    decision: 'RUN',
    reason: 'relevant_impact',
    fingerprint: 'b'.repeat(64)
  }
  for (const [key, job] of Object.entries(decisions)) jobs[key] = { ...jobs[key], ...job }
  return { schema: 'CI-IMPACT-PLAN-v1', repository: 'DenizOner/DogruAdres', pr: 1, headSha: head,
    baseSha: base, mainSha: base, mergeTreeId: 'e'.repeat(40), mode: 'impact-scoped',
    reason: 'impact_classified', jobs }
}
function requestComment(s, stage, id) {
  const source = feedbackSourceInventory(s)
  const requestKey = qualityRequestKey(s, stage)
  const priorTimes = s.comments.map(c => Date.parse(c.updated_at ?? c.created_at ?? 0))
    .filter(Number.isFinite)
  const issuedAt = new Date(Math.max(Date.parse(early), ...priorTimes.map(value => value + 1000))).toISOString()
  const meta = {
    schema:'DA-PR-QUALITY-REQUEST-v2', stage, pr:s.pr, head:s.head, base:s.base,
    requestKey, feedbackVersion:source.feedbackVersion,
    feedbackItems:source.items.map(({key,version})=>({key,version})),
    ...(stage === 'review' ? { reviewFingerprint:reviewDiffFingerprint(s) } : {
      ciEvidenceFingerprint:ciEvidenceFingerprint(s.ci),
      learningCheckpointVersion:currentFinalLearningCheckpoint(s)?.version ?? 'NONE'
    }),
    attempt:1, issuedAt, requestPublishedAt:issuedAt
  }
  return { id, body: QUALITY_REQUEST_MARKER + JSON.stringify(meta) + ' -->\n\n' +
      'Complete the requested read-only ' + stage + ' audit and post the exact structured receipt as a new PR comment.',
    created_at:issuedAt, updated_at:issuedAt,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID }, author_association:'NONE' }
}
test('quality task publication timestamp is validated and legacy shared-status timestamps fail closed', () => {
  const s = sourceSnapshot()
  const key = ensureRequest(s, 'review', 804)
  const status = s.comments.find(candidate => parseQualityRequestComment(candidate)?.requestKey === key)
  const metadata = parseQualityRequestComment(status)
  assert.equal(metadata.requestPublishedAt, status.created_at)

  const malformed = requestComment(s, 'review', 805)
  malformed.body = malformed.body.replace(
    /"requestPublishedAt":"[^"]+"/,
    '"requestPublishedAt":"not-a-time"'
  )
  assert.equal(parseQualityRequestComment(malformed), null)

  const legacy = requestComment(s, 'review', 806)
  const legacyMarker = JSON.parse(legacy.body.slice(
    QUALITY_REQUEST_MARKER.length, legacy.body.indexOf(' -->')
  ))
  delete legacyMarker.requestPublishedAt
  legacy.body = QUALITY_REQUEST_MARKER + JSON.stringify(legacyMarker) + ' -->'
  assert.ok(parseQualityRequestComment(legacy), 'legacy standalone request markers remain readable')

  const legacyStatus = {
    ...legacy,
    body:buildQualityStatusComment({
      schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head:s.head, base:s.base,
      phase:'WAITING_FOR_REVIEW', updatedAt:legacy.updated_at
    }, legacy.body)
  }
  const reply = review({}, 807, new Date(Date.parse(legacy.created_at) + 1000).toISOString())
  assert.equal(taskBoundAuditReply(reply, { ...s, comments:[legacyStatus] }, 'review'), false,
    'a mutable legacy shared status comment cannot substitute updated_at for its first publication time')

  // If the machine-readable status line is malformed, the intact status
  // envelope/handoff still identifies this as a shared comment. It must not
  // fall back to the older created_at as though it were a standalone request.
  const malformedSharedStatus = {
    ...legacyStatus,
    body:legacyStatus.body.replace('WAITING_FOR_REVIEW', 'UNKNOWN_PHASE')
  }
  assert.equal(parseQualityStatusComment(malformedSharedStatus), null)
  assert.equal(taskBoundAuditReply(reply, {
    ...s, comments:[malformedSharedStatus]
  }, 'review'), false,
  'a malformed shared status envelope remains fail-closed without a persisted publication timestamp')
})

test('exact-HEAD Codecov measurements reconcile against trusted Foundation executable-line evidence', t => {
  reportTestContext(t, {
    initialState:{ purpose:'separate provider telemetry from merge-blocking native coverage evidence' },
    inputData:{ scenarios:[
      'no Codecov report',
      'quota-only provider status',
      'current exact-HEAD check-run below target',
      'current measured comment when older snapshots omit check output',
      'stale comment for an older HEAD',
      'malformed provider report'
    ] },
    intermediateGateResults:[],
    expected:{ codecovNeverBlocks:true, providerCommentsAreNotFeedback:true, exactHeadCheckPreferred:true },
    actual:{ status:'RUNNING' }
  })
  const base = sourceSnapshot()
  // Comment-only fallback fixtures deliberately omit the Codecov Check Run;
  // the production client snapshot captures exact-HEAD check output first.
  base.ci = { ...base.ci, checks:base.ci.checks.filter(check => check.name !== 'codecov/patch') }
  const quota = {
    ...comment('Codecov upload skipped: account has reached its monthly credit limit.', 501, done),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  assert.equal(parseCodecovPatchReport(quota), null)
  const quotaResult = codecovPatchCoverage({ ...base, comments:[quota] })
  assert.equal(quotaResult.present, false)
  assert.equal(quotaResult.required, false)
  assert.equal(quotaResult.advisory, true)
  assert.equal(quotaResult.source, 'provider-status')
  assert.equal(feedbackSourceInventory({ ...base, comments:[quota] }).items.some(x => x.key === 'conversation:501'), false)

  const deficient = {
    ...comment('## [Codecov](https://app.codecov.io/gh/DenizOner/DogruAdres/pull/960) Report\n:x: Patch coverage is 88.88% with 1 line in your changes missing coverage.', 502, done),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  assert.deepEqual(parseCodecovPatchReport(deficient), {
    patchPercent:88.88, missingLines:1, meetsTarget:false, parseable:true
  })
  const commentResult = codecovPatchCoverage({ ...base, comments:[deficient] })
  assert.equal(commentResult.present, true)
  assert.equal(commentResult.required, false)
  assert.equal(commentResult.advisory, true)
  assert.equal(commentResult.passed, false, 'the provider itself still reports below target')
  assert.equal(commentResult.reconciled, true)
  assert.equal(commentResult.status, 'RECONCILED')
  assert.equal(commentResult.source, 'comment')
  assert.equal(commentResult.patchPercent, 88.88)
  assert.equal(commentResult.missingLines, 1)
  assert.equal(commentResult.commentId, 502)
  assert.equal(feedbackSourceInventory({ ...base, comments:[deficient] }).items.some(x => x.key === 'conversation:502'), false,
    'a provider percentage is not maintainer feedback or an independent merge blocker')
  assert.equal(rawFeedbackInventory({ ...base, comments:[deficient] }).items.some(x => x.key === 'conversation:502'), false,
    'provider metrics do not become adverse feedback dispositions')

  // A newer quota/status event does not erase a measured metric, but neither
  // provider event enters the source-feedback digest.
  const latestQuota = {
    ...comment('Codecov upload skipped: account has reached its monthly credit limit.', 505, late),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  const superseded = { ...base, comments:[deficient, latestQuota] }
  assert.equal(codecovPatchCoverage(superseded).commentId, 502)
  assert.equal(feedbackSourceInventory(superseded).items.some(x => x.key.startsWith('conversation:50')), false)

  const olderHeadReport = { ...deficient, created_at:early, updated_at:early }
  const newerHeadWithoutCodecov = {
    ...base, head:'c'.repeat(40), headCommittedAt:done, comments:[olderHeadReport]
  }
  assert.equal(codecovPatchCoverage(newerHeadWithoutCodecov).present, false)
  assert.equal(codecovPatchCoverage(newerHeadWithoutCodecov).staleReportCount, 1)
  assert.equal(feedbackSourceInventory(newerHeadWithoutCodecov).items.some(x => x.key === 'conversation:502'), false)

  const malformed = {
    ...comment('## [Codecov](https://app.codecov.io/gh/DenizOner/DogruAdres/pull/960) Report\nUpload completed, but no patch metrics were supplied.', 504, done),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  assert.equal(parseCodecovPatchReport(malformed).parseable, false)
  const malformedResult = codecovPatchCoverage({ ...base, comments:[malformed] })
  assert.equal(malformedResult.present, true)
  assert.equal(malformedResult.required, false)
  assert.equal(malformedResult.advisory, true)
  assert.equal(malformedResult.status, 'UNPARSEABLE')
  assert.equal(malformedResult.passed, null)
  assert.equal(feedbackSourceInventory({ ...base, comments:[malformed] }).items.some(x => x.key === 'conversation:504'), false)

  const clean = {
    ...comment('## [Codecov] Report\n:white_check_mark: Patch coverage is 100% with 0 lines in your changes missing coverage.', 503, done),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  assert.equal(codecovPatchCoverage({ ...base, comments:[clean] }).passed, true)

  const fullyCovered = {
    ...comment([
      '## [Codecov](https://app.codecov.io/gh/DenizOner/DogruAdres/pull/960) Report',
      ':white_check_mark: All modified and coverable lines are covered by tests.'
    ].join('\n'), 506, done),
    user:{ login:'codecov[bot]', type:'Bot', id:22429695 }
  }
  assert.deepEqual(parseCodecovPatchReport(fullyCovered), {
    patchPercent:100, missingLines:0, meetsTarget:true, parseable:true
  })

  // Exact-HEAD Check Run output is preferred to the mutable PR conversation
  // comment and is pinned to both the Codecov App and the current SHA.
  const exactCheck = {
    id:164533406185, app:254, appSlug:'codecov', name:'codecov/patch',
    status:'completed', conclusion:'success', started:done, completed:done,
    headSha:head,
    outputTitle:'88.88% of diff hit (target 100.00%)',
    outputSummary:'88.88% of diff hit (target 100.00%)'
  }
  assert.deepEqual(parseCodecovPatchCheckRun(exactCheck, head), {
    patchPercent:88.88, targetPercent:100, missingLines:null,
    meetsTarget:false, parseable:true, metricSignal:true
  })
  const exactSnapshot = {
    ...base, ci:{ ...base.ci, checks:[...base.ci.checks, exactCheck] },
    comments:[deficient]
  }
  const exactResult = codecovPatchCoverage(exactSnapshot)
  assert.equal(exactResult.present, true)
  assert.equal(exactResult.required, false)
  assert.equal(exactResult.advisory, true)
  assert.equal(exactResult.source, 'check-run')
  assert.equal(exactResult.checkRunId, exactCheck.id)
  assert.equal(exactResult.patchPercent, 88.88)
  assert.equal(exactResult.targetPercent, 100)
  assert.equal(exactResult.passed, false, 'the provider percentage remains below target')
  assert.equal(exactResult.reconciled, true)
  assert.equal(exactResult.status, 'RECONCILED')
  assert.equal(exactResult.proofCheckId, base.ci.checks.find(x =>
    x.name === COVERAGE_EVIDENCE_CHECK.context).id)
  assert.equal(exactResult.commentId, undefined,
    'the immutable exact-HEAD Check Run takes precedence over a mutable comment')

  const missingProof = structuredClone(exactSnapshot)
  missingProof.ci.checks = missingProof.ci.checks.filter(check =>
    check.name !== COVERAGE_EVIDENCE_CHECK.context)
  assert.equal(codecovPatchCoverage(missingProof).status, 'UNRECONCILED')

  const failedProof = structuredClone(exactSnapshot)
  failedProof.ci.checks.find(check => check.name === COVERAGE_EVIDENCE_CHECK.context).conclusion = 'failure'
  assert.equal(codecovPatchCoverage(failedProof).status, 'UNRECONCILED')

  const pendingProof = structuredClone(exactSnapshot)
  pendingProof.ci.checks.find(check => check.name === COVERAGE_EVIDENCE_CHECK.context).status = 'in_progress'
  assert.equal(codecovPatchCoverage(pendingProof).status, 'WAITING_FOR_NATIVE_PROOF')

  const wrongWorkflowProof = structuredClone(exactSnapshot)
  wrongWorkflowProof.ci.runs.find(run => run.id === 500).workflow = 123456
  assert.equal(codecovPatchCoverage(wrongWorkflowProof).status, 'UNRECONCILED')

  const wrongJobUrlProof = structuredClone(exactSnapshot)
  wrongJobUrlProof.ci.checks.find(check =>
    check.name === COVERAGE_EVIDENCE_CHECK.context).detailsUrl =
      'https://github.com/DenizOner/DogruAdres/actions/runs/500/job/999'
  assert.equal(codecovPatchCoverage(wrongJobUrlProof).status, 'UNRECONCILED',
    'the check details URL must identify the exact same job/check-run ID')

  const wrongCoverageJobId = structuredClone(exactSnapshot)
  wrongCoverageJobId.ci.coverageJob.id++
  assert.equal(codecovPatchCoverage(wrongCoverageJobId).status, 'UNRECONCILED',
    'a job payload with a different ID cannot prove this check')

  const wrongCoverageJobRun = structuredClone(exactSnapshot)
  wrongCoverageJobRun.ci.coverageJob.runId++
  assert.equal(codecovPatchCoverage(wrongCoverageJobRun).status, 'UNRECONCILED',
    'the coverage job must belong to the run in the exact details URL')

  const wrongCoverageJobName = structuredClone(exactSnapshot)
  wrongCoverageJobName.ci.coverageJob.name = 'Foundation planning and diagnostic contracts'
  assert.equal(codecovPatchCoverage(wrongCoverageJobName).status, 'UNRECONCILED',
    'a successful job with another name cannot prove native coverage')

  const failedCoverageJob = structuredClone(exactSnapshot)
  failedCoverageJob.ci.coverageJob.conclusion = 'failure'
  assert.equal(codecovPatchCoverage(failedCoverageJob).status, 'UNRECONCILED')

  const missingProofStep = structuredClone(exactSnapshot)
  missingProofStep.ci.coverageJob.steps = []
  assert.equal(codecovPatchCoverage(missingProofStep).status, 'UNRECONCILED')

  const duplicateProofStep = structuredClone(exactSnapshot)
  duplicateProofStep.ci.coverageJob.steps.push({
    name:'Verify coverage completeness for changed production files',
    status:'completed', conclusion:'success'
  })
  assert.equal(codecovPatchCoverage(duplicateProofStep).status, 'UNRECONCILED',
    'ambiguous duplicate proof-step entries must not be accepted')

  const skippedProofStep = structuredClone(exactSnapshot)
  skippedProofStep.ci.coverageJob.steps[0].conclusion = 'skipped'
  assert.equal(codecovPatchCoverage(skippedProofStep).status, 'UNRECONCILED')

  const pendingProofStep = structuredClone(exactSnapshot)
  pendingProofStep.ci.coverageJob.steps[0].status = 'in_progress'
  pendingProofStep.ci.coverageJob.steps[0].conclusion = null
  assert.equal(codecovPatchCoverage(pendingProofStep).status, 'UNRECONCILED')

  assert.equal(parseCodecovPatchCheckRun({ ...exactCheck, headSha:'d'.repeat(40) }, head), null,
    'a Codecov Check Run from another HEAD is ignored')
  assert.equal(parseCodecovPatchCheckRun({ ...exactCheck, appSlug:'github-actions' }, head), null,
    'a look-alike check name from another App is ignored')
  assert.equal(parseCodecovPatchCheckRun({ ...exactCheck, app:15368 }, head), null,
    'the GitHub Actions App cannot impersonate the registered Codecov App')
  assert.equal(parseCodecovPatchCheckRun({ ...exactCheck, name:'Foundation exact-SHA coverage aggregation' }, head), null,
    'native Foundation coverage and Codecov provider status remain distinct')
  const unparseableCheck = { ...exactCheck, outputTitle:'Codecov finished without a patch metric', outputSummary:null }
  assert.equal(parseCodecovPatchCheckRun(unparseableCheck, head).parseable, false)
  const unparseableResult = codecovPatchCoverage({
    ...base, ci:{ ...base.ci, checks:[unparseableCheck] }, comments:[]
  })
  assert.equal(unparseableResult.required, false)
  assert.equal(unparseableResult.advisory, true)
  assert.equal(unparseableResult.passed, null)
  const pendingCheck = { ...exactCheck, status:'in_progress', conclusion:null, outputTitle:null, outputSummary:null }
  assert.equal(codecovPatchCoverage({
    ...base, ci:{ ...base.ci, checks:[pendingCheck] }, comments:[]
  }).checkStatus, 'in_progress')

  // Guard the actual orchestration boundary too: a future refactor must not
  // re-promote the optional provider percentage into a Ready prerequisite.
  const orchestrator = readFileSync(new URL('./run-pr-quality-orchestrator.mjs', import.meta.url), 'utf8')
  assert.match(orchestrator, /codecovPatchCoverage\(snapshot\)/)
  assert.doesNotMatch(orchestrator, /CODECOV_PATCH_COVERAGE_INCOMPLETE/)
})


test('review dispositions reconcile the exact informational Codex delivery record without adding it to source feedback', t => {
  reportTestContext(t, {
    initialState: {
      sourceFeedbackInventory: 'Codex delivery status is intentionally excluded from the source digest',
      taskFeedbackInventory: 'The same exact Codex summary is retained as INFORMATIONAL'
    },
    inputData: {
      codexStatus: 'failed delivery summary with no technical finding',
      providerTelemetry: 'Codecov measured percentage is excluded from source feedback'
    },
    intermediateGateResults: [],
    expected: {
      exactInformationalCodexDisposition: true,
      staleOrMutatedCodexDisposition: false,
      codecovDispositionAsExtraSource: false
    },
    actual: { status: 'RUNNING' }
  });

  const codexStatus = codex();
  const snapshotWithCodex = { ...sourceSnapshot(), comments: [codexStatus] };
  const sourceInventory = feedbackSourceInventory(snapshotWithCodex);
  const codexKey = 'conversation:' + codexStatus.id;
  assert.equal(sourceInventory.items.some(item => item.key === codexKey), false,
    'the Codex delivery summary must not enter the source-feedback digest');

  const codexVersion = createHash('sha256')
    .update(JSON.stringify(['conversation', codexStatus]))
    .digest('hex');
  const disposition = {
    key: codexKey,
    version: codexVersion,
    status: 'informational',
    evidence: 'Codex delivery-state summary; no source finding or requested code change.'
  };
  const report = {
    schema: 'REVIEW-PROVENANCE-v3',
    feedbackDispositions: [disposition]
  };
  assert.equal(feedbackDispositionCoverage(snapshotWithCodex, report), true,
    'the exact INFORMATIONAL entry in the task inventory must not block PR-READY-03');

  const changedCodex = {
    ...codexStatus,
    body: codexStatus.body + '\n<!-- provider edit -->'
  };
  assert.equal(feedbackDispositionCoverage(
    { ...snapshotWithCodex, comments: [changedCodex] }, report
  ), false, 'a changed status comment cannot reuse the old disposition version');

  const nonInformational = {
    ...report,
    feedbackDispositions: [{ ...disposition, status: 'not-a-defect' }]
  };
  assert.equal(feedbackDispositionCoverage(snapshotWithCodex, nonInformational), false,
    'delivery metadata may only be informational, never fixed/not-a-defect/actionable');

  const codecov = {
    ...comment(
      '## [Codecov] Report\n:x: Patch coverage is 88.88% with 1 line in your changes missing coverage.',
      8267249684, done
    ),
    user: { login: 'codecov[bot]', type: 'Bot', id: 22429695 }
  };
  const providerSnapshot = {
    ...snapshotWithCodex,
    comments: [codexStatus, codecov]
  };
  assert.equal(feedbackSourceInventory(providerSnapshot).items.some(
    item => item.key === 'conversation:' + codecov.id
  ), false, 'Codecov remains excluded from source feedback');
  const withCodecovDisposition = {
    ...report,
    feedbackDispositions: [
      disposition,
      {
        key: 'conversation:' + codecov.id,
        version: createHash('sha256')
          .update(JSON.stringify(['conversation', codecov]))
          .digest('hex'),
        status: 'informational',
        evidence: 'Provider patch measurement is operational telemetry.'
      }
    ]
  };
  assert.equal(feedbackDispositionCoverage(providerSnapshot, withCodecovDisposition), false,
    'only the explicitly classified Codex delivery summary may be reconciled outside source feedback');
});

test('deleted status webhook recovery preserves both exact Review and GAP receipt ledgers', t => {
  reportTestContext(t, {
    initialState:{ suite:'review-gate', fixture:'status comment carries the active Review and GAP receipt histories' },
    inputData:{ scenario:'recover a deleted combined status comment without altering report identities or receipt versions' },
    intermediateGateResults:[],
    expected:{ reviewRequestPreserved:true, gapRequestPreserved:true, activeReceiptVersionsPreserved:true },
    actual:{ status:'RUNNING' }
  });

  const s = snapshot();
  const originalStatus = s.comments.find(comment => parseQualityStatusComment(comment));
  assert.ok(originalStatus, 'the fixture contains the one persistent quality status comment');
  const originalRequest = parseQualityRequestComment(originalStatus);
  assert.ok(originalRequest, 'the status comment contains the compressed cross-stage audit ledger');
  assert.ok(originalRequest.activeReceipts.review);
  assert.ok(originalRequest.activeReceipts.gap);

  const event = {
    action:'deleted',
    issue:{number:s.pr,pull_request:{}},
    comment:originalStatus
  };
  const recoveredSeed = deletedStatusCommentRecoverySeed('issue_comment', event, s.pr);
  assert.ok(recoveredSeed, 'the authentic deleted status comment is recoverable from its webhook payload');

  const recovered = {
    ...s,
    comments:[
      ...s.comments.filter(comment => comment.id !== originalStatus.id),
      recoveredSeed
    ]
  };
  const restoredStatus = recovered.comments.find(comment => parseQualityStatusComment(comment));
  const restoredRequest = parseQualityRequestComment(restoredStatus);
  assert.equal(restoredStatus.deletedRecovery, true);
  assert.deepEqual(restoredRequest.activeReceipts, originalRequest.activeReceipts,
    'both immutable active receipt versions and report comment IDs survive recovery');
  assert.deepEqual(restoredRequest.auditReceipts, originalRequest.auditReceipts,
    'all previously archived receipt bodies and versions survive recovery');
  assert.equal(activeQualityRequest(recovered, 'review')?.requestKey,
    activeQualityRequest(s, 'review')?.requestKey);
  assert.equal(activeQualityRequest(recovered, 'gap')?.requestKey,
    activeQualityRequest(s, 'gap')?.requestKey);
});

test('Independent Review and GAP keep separate report comments and stage-specific immutable histories', t => {
  reportTestContext(t, {
    initialState:{ reviewCommentId:901, gapCommentId:902, statusCommentId:900 },
    inputData:{ stages:['Review first report','GAP first report','Review edit in place','GAP edit in place'] },
    intermediateGateResults:[
      { gate:'review-comment-identity', expected:901, actual:901, status:'PASS' },
      { gate:'gap-comment-identity', expected:902, actual:902, status:'PASS' }
    ],
    expected:{ reportComments:2, statusComments:1, reviewHistory:2, gapHistory:2 },
    actual:{ status:'RUNNING' }
  })

  const s = sourceSnapshot()
  const now = new Date().toISOString()
  const initialState = {
    schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head, base,
    phase:'WAITING_FOR_REVIEW', updatedAt:now
  }
  const statusComment = {
    id:900, body:buildQualityStatusComment(initialState, buildQualityRequestComment(s, 'review', null, now)),
    created_at:now, updated_at:now,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(statusComment)
  const reviewTask = parseQualityRequestComment(statusComment)
  assert.ok(reviewTask)
  assert.equal(reviewTask.stage, 'review')

  // The Independent PR Reviewer creates exactly one report comment.
  const firstReview = reviewFor(s, {
    verdict:'CHANGES REQUIRED', findings:'Review finding requiring a tracked correction.'
  }, 901, afterRequest(s, 'review', reviewTask.requestKey))
  s.comments.push(firstReview)
  const reviewStatus = refreshQualityStatusRequest(s, 'review', reviewTask)
  assert.equal(reviewStatus.reportCommentId, 901)
  assert.equal(reviewStatus.activeReceipts.review.commentId, 901)

  // The Independent GAP Auditor has a separate task and separate report comment.
  const gapTask = refreshQualityStatusRequest(s, 'gap', reviewStatus)
  const firstGap = gapFor(s, {
    verdict:'GAP FINDINGS', findings:'A separate completion gap remains open.'
  }, 902, afterRequest(s, 'gap', gapTask.requestKey))
  s.comments.push(firstGap)
  const gapStatus = refreshQualityStatusRequest(s, 'gap', gapTask)

  assert.notEqual(firstReview.id, firstGap.id,
    'Review and GAP must never share a report comment ID')
  assert.equal(gapStatus.reportCommentId, 902)
  assert.equal(gapStatus.activeReceipts.review.commentId, 901,
    'the GAP handoff retains the independent Review report identity')
  assert.equal(gapStatus.activeReceipts.gap.commentId, 902)
  assert.equal(gapStatus.activeReceipts.review.version, version(firstReview))
  assert.equal(gapStatus.activeReceipts.gap.version, version(firstGap))

  // A report's task binding must survive edits made while the OTHER stage owns
  // the shared status comment. This is a production event-ordering case:
  // report comments are independent, while only one status/task carrier exists.
  const crossStageReviewEdit = structuredClone(s)
  const crossStageReview = reviewFor(crossStageReviewEdit, {
    verdict:'CHANGES REQUIRED',
    findings:'Review was edited while the GAP task owned the shared status comment.'
  }, 901, afterRequest(crossStageReviewEdit, 'review', reviewTask.requestKey))
  replaceConversationCommentInPlace(crossStageReviewEdit, crossStageReview)
  const crossStageReviewStatus = refreshQualityStatusRequest(crossStageReviewEdit, 'gap', gapStatus)
  assert.equal(crossStageReviewStatus.activeReceipts.review.taskRequestKey, reviewTask.requestKey,
    'editing Review during a GAP status phase must preserve the original Review task binding')
  assert.equal(taskBoundAuditReply(crossStageReview, crossStageReviewEdit, 'review'), true,
    'the edited Review report remains bound to its original independent task')
  assert.equal(feedbackSourceInventory(crossStageReviewEdit).items.some(item =>
    item.key === 'conversation:901'), false,
    'a cross-stage Review edit must not leak into source feedback or invalidate its request')

  const crossStageGapEdit = structuredClone(s)
  const crossStageReviewStatusBeforeGapEdit =
    refreshQualityStatusRequest(crossStageGapEdit, 'review', gapStatus)
  const crossStageGap = gapFor(crossStageGapEdit, {
    verdict:'GAP FINDINGS',
    findings:'GAP was edited while the Review task owned the shared status comment.'
  }, 902, afterRequest(crossStageGapEdit, 'gap', gapTask.requestKey))
  replaceConversationCommentInPlace(crossStageGapEdit, crossStageGap)
  const crossStageGapStatus = refreshQualityStatusRequest(
    crossStageGapEdit, 'review', crossStageReviewStatusBeforeGapEdit)
  assert.equal(crossStageGapStatus.activeReceipts.gap.taskRequestKey, gapTask.requestKey,
    'editing GAP during a Review status phase must preserve the original GAP task binding')
  assert.equal(taskBoundAuditReply(crossStageGap, crossStageGapEdit, 'gap'), true,
    'the edited GAP report remains bound to its original independent task')
  assert.equal(feedbackSourceInventory(crossStageGapEdit).items.some(item =>
    item.key === 'conversation:902'), false,
    'a cross-stage GAP edit must not leak into source feedback or invalidate its request')

  const malformedCrossStageReview = structuredClone(s)
  const wrongKeyReview = reviewFor(malformedCrossStageReview, {
    verdict:'CHANGES REQUIRED',
    findings:'The receipt is still the same Review task reply.',
    request_key:'f'.repeat(64)
  }, 901, afterRequest(malformedCrossStageReview, 'review', reviewTask.requestKey))
  replaceConversationCommentInPlace(malformedCrossStageReview, wrongKeyReview)
  const malformedCrossStageStatus = refreshQualityStatusRequest(
    malformedCrossStageReview, 'gap', gapStatus)
  assert.equal(malformedCrossStageStatus.activeReceipts.review.taskRequestKey, reviewTask.requestKey,
    'a malformed same-comment replacement must retain its originating task identity')
  assert.equal(taskBoundAuditReply(wrongKeyReview, malformedCrossStageReview, 'review'), true,
    'a wrong-key in-place edit remains task-bound INVALID evidence, not new source feedback')
  assert.equal(feedbackSourceInventory(malformedCrossStageReview).items.some(item =>
    item.key === 'conversation:901'), false)

  const changedAuthorCrossStageReview = structuredClone(s)
  const changedAuthorReview = reviewFor(changedAuthorCrossStageReview, {
    verdict:'CHANGES REQUIRED',
    findings:'A different trusted actor cannot inherit the original report comment task binding.'
  }, 901, afterRequest(changedAuthorCrossStageReview, 'review', reviewTask.requestKey))
  changedAuthorReview.user = { login:'different-maintainer', type:'User', id:456789 }
  changedAuthorReview.author_association = 'MEMBER'
  replaceConversationCommentInPlace(changedAuthorCrossStageReview, changedAuthorReview)
  const changedAuthorStatus = refreshQualityStatusRequest(
    changedAuthorCrossStageReview, 'gap', gapStatus)
  assert.equal(changedAuthorStatus.activeReceipts.review.taskRequestKey, null,
    'a different author must not inherit the previous auditor identity')
  assert.equal(taskBoundAuditReply(changedAuthorReview, changedAuthorCrossStageReview, 'review'), false)
  assert.equal(feedbackSourceInventory(changedAuthorCrossStageReview).items.some(item =>
    item.key === 'conversation:901'), true,
    'a changed-author report is no longer a task-bound receipt and remains visible as feedback')

  // A new Review request for changed source feedback must not steal the old
  // receipt binding while it is waiting; the edited report moves to the new
  // task key only after an exact new-task response is observed.
  const reissuedReviewSnapshot = structuredClone(s)
  reissuedReviewSnapshot.comments.push(comment(
    'A new review concern arrived after the first Review/GAP cycle.',
    950, nextReceiptTimestamp(reissuedReviewSnapshot, 'review')))
  const reissuedReviewKey = qualityRequestKey(reissuedReviewSnapshot, 'review')
  const waitingReviewStatus = refreshQualityStatusRequest(
    reissuedReviewSnapshot, 'review', gapStatus)
  assert.notEqual(reissuedReviewKey, reviewTask.requestKey)
  assert.equal(waitingReviewStatus.activeReceipts.review.taskRequestKey, reviewTask.requestKey,
    'an unchanged report retains its prior task key while the new Review handoff is waiting')
  const reissuedReview = reviewFor(reissuedReviewSnapshot, {
    verdict:'CHANGES REQUIRED',
    findings:'The new feedback record was inspected under the new Review request.'
  }, 901, afterRequest(reissuedReviewSnapshot, 'review', reissuedReviewKey))
  replaceConversationCommentInPlace(reissuedReviewSnapshot, reissuedReview)
  const reissuedReviewStatus = refreshQualityStatusRequest(
    reissuedReviewSnapshot, 'review', waitingReviewStatus)
  assert.equal(reissuedReviewStatus.activeReceipts.review.taskRequestKey, reissuedReviewKey,
    'a reply to the new Review task must replace the old task binding with the new exact key')
  assert.equal(taskBoundAuditReply(reissuedReview, reissuedReviewSnapshot, 'review'), true)
  assert.equal(feedbackSourceInventory(reissuedReviewSnapshot).items.some(item =>
    item.key === 'conversation:901'), false)

  const reissuedReviewChangedAuthor = structuredClone(s)
  reissuedReviewChangedAuthor.comments.push(comment(
    'Another source feedback record creates a different Review request.',
    952, nextReceiptTimestamp(reissuedReviewChangedAuthor, 'review')))
  const changedAuthorReviewKey = qualityRequestKey(reissuedReviewChangedAuthor, 'review')
  const changedAuthorWaitingStatus = refreshQualityStatusRequest(
    reissuedReviewChangedAuthor, 'review', gapStatus)
  assert.equal(changedAuthorWaitingStatus.activeReceipts.review.taskRequestKey, reviewTask.requestKey)
  const changedAuthorReply = reviewFor(reissuedReviewChangedAuthor, {
    verdict:'CHANGES REQUIRED',
    findings:'The replacement actor cannot inherit the existing report task.'
  }, 901, afterRequest(reissuedReviewChangedAuthor, 'review', changedAuthorReviewKey))
  changedAuthorReply.user = { login:'replacement-maintainer', type:'User', id:456790 }
  changedAuthorReply.author_association = 'MEMBER'
  replaceConversationCommentInPlace(reissuedReviewChangedAuthor, changedAuthorReply)
  const changedAuthorReplyStatus = refreshQualityStatusRequest(
    reissuedReviewChangedAuthor, 'review', changedAuthorWaitingStatus)
  assert.equal(changedAuthorReplyStatus.activeReceipts.review.taskRequestKey, null,
    'a different author cannot inherit either the old receipt key or the newly published task key')
  assert.equal(taskBoundAuditReply(changedAuthorReply, reissuedReviewChangedAuthor, 'review'), false)
  assert.equal(feedbackSourceInventory(reissuedReviewChangedAuthor).items.some(item =>
    item.key === 'conversation:901'), true,
    'a changed-author edit cannot be mislabeled as the original auditor response')

  // Repeat the same new-task/old-receipt transition for GAP independently.
  const reissuedGapSnapshot = structuredClone(s)
  reissuedGapSnapshot.comments.push(comment(
    'A new feedback record also invalidates the previous GAP audit key.',
    951, nextReceiptTimestamp(reissuedGapSnapshot, 'gap')))
  const reissuedGapKey = qualityRequestKey(reissuedGapSnapshot, 'gap')
  const waitingGapStatus = refreshQualityStatusRequest(
    reissuedGapSnapshot, 'gap', gapStatus)
  assert.notEqual(reissuedGapKey, gapTask.requestKey)
  assert.equal(waitingGapStatus.activeReceipts.gap.taskRequestKey, gapTask.requestKey,
    'an unchanged GAP report retains its prior task key while the new GAP handoff is waiting')
  const reissuedGap = gapFor(reissuedGapSnapshot, {
    verdict:'GAP FINDINGS',
    findings:'The new feedback record was inspected under the new GAP request.'
  }, 902, afterRequest(reissuedGapSnapshot, 'gap', reissuedGapKey))
  const reissuedGapIndex = reissuedGapSnapshot.comments.findIndex(comment => comment.id === 902)
  reissuedGapSnapshot.comments[reissuedGapIndex] = reissuedGap
  const reissuedGapStatus = refreshQualityStatusRequest(
    reissuedGapSnapshot, 'gap', waitingGapStatus)
  assert.equal(reissuedGapStatus.activeReceipts.gap.taskRequestKey, reissuedGapKey,
    'a reply to the new GAP task must replace the old task binding with the new exact key')
  assert.equal(taskBoundAuditReply(reissuedGap, reissuedGapSnapshot, 'gap'), true)
  assert.equal(feedbackSourceInventory(reissuedGapSnapshot).items.some(item =>
    item.key === 'conversation:902'), false)

  // Re-run Review: edit #901 only. GAP comment #902 must remain byte-for-byte unchanged.
  const reviewRetry = refreshQualityStatusRequest(s, 'review', gapStatus)
  const editedReview = reviewFor(s, {
    verdict:'CHANGES REQUIRED', findings:'Review finding updated after the correction was inspected.'
  }, 901, afterRequest(s, 'review', reviewRetry.requestKey))
  const reviewIndex = s.comments.findIndex(comment => comment.id === 901)
  assert.ok(reviewIndex >= 0)
  s.comments[reviewIndex] = editedReview
  const afterReviewEdit = refreshQualityStatusRequest(s, 'review', reviewRetry)

  assert.equal(editedReview.id, firstReview.id)
  assert.notEqual(editedReview.updated_at, firstReview.updated_at)
  assert.ok(editedReview.body.includes('resolves: ' + version(firstReview)),
    'a Review edit explicitly resolves its own previous immutable receipt')
  assert.equal(afterReviewEdit.activeReceipts.review.commentId, 901)
  assert.equal(afterReviewEdit.activeReceipts.review.version, version(editedReview))
  const archivedReview = afterReviewEdit.auditReceipts.find(receipt =>
    receipt.stage === 'review' && receipt.commentId === 901 && receipt.version === version(firstReview))
  assert.ok(archivedReview)
  assert.equal(archivedReview.body, firstReview.body)
  assert.equal(archivedReview.updatedAt, firstReview.updated_at)
  assert.deepEqual(archivedReview.author, {
    login:firstReview.user.login, type:firstReview.user.type,
    id:firstReview.user.id ?? null, association:firstReview.author_association
  })
  assert.equal(afterReviewEdit.activeReceipts.gap.commentId, 902)
  assert.equal(afterReviewEdit.activeReceipts.gap.version, version(firstGap),
    'editing Review cannot edit, replace or discard GAP')

  // Re-run GAP separately: edit #902 only. Its own history advances independently.
  const gapRetry = refreshQualityStatusRequest(s, 'gap', afterReviewEdit)
  const editedGap = gapFor(s, {
    verdict:'GAP FINDINGS', findings:'The GAP finding was rechecked and its evidence updated.'
  }, 902, afterRequest(s, 'gap', gapRetry.requestKey))
  const gapIndex = s.comments.findIndex(comment => comment.id === 902)
  assert.ok(gapIndex >= 0)
  s.comments[gapIndex] = editedGap
  const finalStatus = refreshQualityStatusRequest(s, 'gap', gapRetry)

  assert.equal(editedGap.id, firstGap.id)
  assert.notEqual(editedGap.updated_at, firstGap.updated_at)
  assert.ok(editedGap.body.includes('resolves: ' + version(firstGap)),
    'a GAP edit explicitly resolves its own previous immutable receipt')
  assert.equal(finalStatus.reportCommentId, 902)
  assert.equal(finalStatus.activeReceipts.gap.commentId, 902)
  assert.equal(finalStatus.activeReceipts.gap.version, version(editedGap))
  const archivedGap = finalStatus.auditReceipts.find(receipt =>
    receipt.stage === 'gap' && receipt.commentId === 902 && receipt.version === version(firstGap))
  assert.ok(archivedGap)
  assert.equal(archivedGap.body, firstGap.body)
  assert.equal(archivedGap.updatedAt, firstGap.updated_at)
  assert.deepEqual(archivedGap.author, {
    login:firstGap.user.login, type:firstGap.user.type,
    id:firstGap.user.id ?? null, association:firstGap.author_association
  })
  assert.equal(finalStatus.activeReceipts.review.commentId, 901)
  assert.equal(finalStatus.activeReceipts.review.version, version(editedReview))
  assert.ok(finalStatus.auditReceipts.some(receipt =>
    receipt.stage === 'review' && receipt.commentId === 901 && receipt.version === version(firstReview)))

  const reviewReports = s.comments.filter(comment =>
    /^REVIEW-PROVENANCE-v3\b/.test(String(comment.body ?? '')))
  const gapReports = s.comments.filter(comment =>
    /^TASK-GAP-AUDIT-v4\b/.test(String(comment.body ?? '')))
  assert.deepEqual(reviewReports.map(comment => comment.id), [901])
  assert.deepEqual(gapReports.map(comment => comment.id), [902])
  assert.equal(s.comments.filter(comment => comment.id === 900).length, 1,
    'the orchestration status comment is not either auditor report')

  assert.equal(priorAuditReceiptVersions(s, 'review').includes(version(firstReview)), true)
  assert.equal(priorAuditReceiptVersions(s, 'gap').includes(version(firstGap)), true)
  assert.equal(priorAuditReceiptVersions(s, 'review').includes(version(firstGap)), false,
    'Review reconciliation must not consume GAP history')
  assert.equal(priorAuditReceiptVersions(s, 'gap').includes(version(firstReview)), false,
    'GAP reconciliation must not consume Review history')

  // Both task instructions point to their own stable report comment ID.
  const reviewEditTask = buildQualityRequestComment(s, 'review', finalStatus)
  const gapEditTask = buildQualityRequestComment(s, 'gap', finalStatus)
  assert.ok(reviewEditTask.includes('PATCHing PR conversation comment #901'))
  assert.ok(gapEditTask.includes('PATCHing PR conversation comment #902'))
  assert.equal(gapEditTask.startsWith('@codex'), false,
    'refreshing the already-published GAP task does not repeat its agent handoff')

  // The one orchestration status comment is only a durable machine-readable
  // carrier; it stores the two independent report identities and histories.
  const statusIndex = s.comments.findIndex(comment => comment.id === 900)
  const priorStatus = s.comments[statusIndex]
  const priorState = parseQualityStatusComment(priorStatus)
  const statusUpdatedAt = new Date(Date.now() + 1000).toISOString()
  const statusWithLedger = {
    ...priorStatus,
    body:buildQualityStatusComment({
      ...priorState, phase:'CI_BLOCKED', updatedAt:statusUpdatedAt
    }, 'CI is still pending.\n' + buildQualityLedgerMarker(finalStatus)),
    updated_at:statusUpdatedAt
  }
  s.comments[statusIndex] = statusWithLedger
  assert.equal(parseQualityStatusComment(statusWithLedger).phase, 'CI_BLOCKED')
  const persisted = parseQualityRequestComment(statusWithLedger)
  assert.equal(persisted.activeReceipts.review.commentId, 901)
  assert.equal(persisted.activeReceipts.gap.commentId, 902)
  assert.equal(persisted.auditReceipts.length, 2)
  assert.ok(persisted.auditReceipts.some(receipt =>
    receipt.stage === 'review' && receipt.version === version(firstReview)))
  assert.ok(persisted.auditReceipts.some(receipt =>
    receipt.stage === 'gap' && receipt.version === version(firstGap)))
  assert.equal(persisted.auditReceipts.find(receipt => receipt.stage === 'review').body, firstReview.body)
  assert.equal(persisted.auditReceipts.find(receipt => receipt.stage === 'gap').body, firstGap.body)

  // The stored text is checked against comment ID + updated_at + exact body.
  // Tampering with archived text without a matching immutable version rejects
  // the complete status marker instead of silently trusting partial metadata.
  const tampered = {
    ...persisted,
    auditReceipts:persisted.auditReceipts.map((receipt,index) =>
      index === 0 ? { ...receipt, body:receipt.body + '\nTampered' } : receipt)
  }
  const tamperedStatus = {
    ...statusWithLedger,
    body:buildQualityStatusComment({
      ...parseQualityStatusComment(statusWithLedger),
      updatedAt:new Date(Date.now()+2000).toISOString()
    }, 'CI is still pending.\n' + buildQualityLedgerMarker(tampered))
  }
  assert.equal(parseQualityRequestComment(tamperedStatus), null,
    'a report body that no longer matches its archived immutable version must be rejected')
})



function bootstrapSnapshot() {
  const s = sourceSnapshot()
  return {
    ...s,
    pr:955,
    author:'DenizOner',
    baseRef:'main',
    state:'OPEN',
    createdAt:'2026-12-28T07:58:52Z',
    body:'## Bootstrap handoff — PR #955\\n\\n**Bootstrap handoff — PR #955:** The first independent Review and GAP tasks are defined by this PR description for the exact live PR/HEAD/base.',
    comments:[]
  }
}

test('PR #955 bootstrap publishes exact live Review/GAP keys without a synthetic comment or manual dispatch', t => {
  reportTestContext(t, {
    initialState:{ pr:955, baseRef:'main', handoff:'explicit PR-body bootstrap' },
    inputData:{ stages:['review','gap'], workflowDispatch:false, syntheticRequestComment:false },
    intermediateGateResults:[
      { gate:'bootstrap-identity', expected:'PR #955 / DenizOner / main / exact HEAD/base', actual:'matched', status:'PASS' },
      { gate:'Review request publication', expected:'PR body timestamp', actual:'PR body timestamp', status:'PASS' }
    ],
    expected:{ reviewRequest:'available', gapBeforeReviewAndLearning:'blocked', reportKey:'exact-64-hex' },
    actual:{ status:'RUNNING' }
  })

  const s = bootstrapSnapshot()
  assert.equal(isPR955Bootstrap(s), true)
  const reviewRequest = bootstrapQualityRequest(s, 'review')
  assert.ok(reviewRequest)
  assert.equal(reviewRequest.bootstrap, true)
  assert.equal(reviewRequest.stage, 'review')
  assert.equal(reviewRequest.pr, 955)
  assert.equal(reviewRequest.head, s.head)
  assert.equal(reviewRequest.base, s.base)
  assert.equal(reviewRequest.requestKey, qualityRequestKey(s, 'review'))
  assert.equal(reviewRequest.requestPublishedAt, s.createdAt)
  assert.equal(reviewRequest.reportCommentId, null)
  assert.equal(activeQualityRequest(s, 'review')?.requestKey, reviewRequest.requestKey)
  assert.equal(hasQualityRequest(s, 'review', reviewRequest.requestKey), true)
  assert.equal(s.comments.length, 0,
    'bootstrap derives the request from the PR body and must not fabricate an Actions-authored request comment')
  assert.equal(bootstrapQualityRequest(s, 'gap'), null,
    'GAP is not available before a valid Review PASS, final learning checkpoint and settled CI')

  const noMarker = { ...s, body:'ordinary PR description' }
  assert.equal(isPR955Bootstrap(noMarker), false)
  assert.equal(bootstrapQualityRequest(noMarker, 'review'), null)
  assert.equal(bootstrapQualityRequest({ ...s, pr:956 }, 'review'), null)
  assert.equal(bootstrapQualityRequest({ ...s, author:'another-user' }, 'review'), null)
  assert.equal(bootstrapQualityRequest({ ...s, baseRef:'feature' }, 'review'), null)
  assert.equal(bootstrapQualityRequest({ ...s, state:'CLOSED' }, 'review'), null)

  // A first bootstrap Review response is a real independent report comment.
  // Its exact task key keeps it out of the source-feedback digest.
  const reviewAt = new Date(Date.parse(s.createdAt) + 60_000).toISOString()
  const firstReview = reviewFor(s, {
    target:'DenizOner/DogruAdres PR #955',
    verdict:'PASS',
    findings:'none'
  }, 9551, reviewAt)
  s.comments.push(firstReview)
  assert.equal(feedbackSourceInventory(s).feedbackVersion, reviewRequest.feedbackVersion)
  assert.equal(reviewStateDiagnostics(s).valid, true)
  assert.equal(activeQualityRequest(s, 'review')?.reportCommentId, firstReview.id)

  // GAP bootstrap depends on both the Review PASS and final learning.
  assert.equal(bootstrapQualityRequest(s, 'gap'), null)
  const finalLearning = makeRecord(s, analyzed(s), 'final')
  s.body = writeSlot(s.body, finalLearning)
  const gapRequest = bootstrapQualityRequest(s, 'gap')
  assert.ok(gapRequest)
  assert.equal(gapRequest.bootstrap, true)
  assert.equal(gapRequest.stage, 'gap')
  assert.equal(gapRequest.requestKey, qualityRequestKey(s, 'gap'))
  assert.equal(gapRequest.learningCheckpointVersion, learningCheckpointVersion(s.body))
  assert.equal(gapRequest.reportCommentId, null)

  const firstGap = gapFor(s, {
    target:'DenizOner/DogruAdres PR #955',
    verdict:'GAP FINDINGS',
    findings:'A separate completion finding remains open.'
  }, 9552, new Date(Date.parse(s.createdAt) + 120_000).toISOString())
  s.comments.push(firstGap)
  assert.equal(feedbackSourceInventory(s).feedbackVersion, gapRequest.feedbackVersion)
  assert.equal(activeQualityRequest(s, 'gap')?.requestKey, gapRequest.requestKey)
  assert.equal(currentGapReport(s)?.commentId, firstGap.id)
  assert.equal(s.comments.filter(comment => comment.id === firstReview.id).length, 1)
  assert.equal(s.comments.filter(comment => comment.id === firstGap.id).length, 1)

  // The read-only bootstrap command exposes the exact request identity without
  // creating a comment, dispatching a workflow, or accepting a manual assessment.
  const cli = readFileSync(new URL('./review-gate.mjs', import.meta.url), 'utf8')
  assert.ok(cli.includes('bootstrap-request <PR> <review|gap>'))
  assert.ok(cli.includes("command === 'bootstrap-request'"))
  assert.ok(cli.includes('const request = bootstrapQualityRequest(s, phase)'))

  // Once the trusted event-driven status is published, the bootstrap fallback
  // must stop and the canonical status ledger owns future revisions.
  const statusUpdatedAt = new Date(Date.parse(firstGap.updated_at)+1000).toISOString()
  const statusComment = {
    id:9553,
    body:buildQualityStatusComment({
      schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head:s.head, base:s.base,
      phase:'WAITING_FOR_GAP', updatedAt:statusUpdatedAt
    }, buildQualityLedgerMarker(gapRequest)),
    created_at:s.createdAt, updated_at:statusUpdatedAt,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(statusComment)
  assert.equal(bootstrapQualityRequest(s, 'review'), null)
  assert.equal(bootstrapQualityRequest(s, 'gap'), null)
})

test('final Review gate rejects duplicate report comments even when both answer the active task', t => {
  reportTestContext(t, {
    initialState:{ reportStage:'review', activeReportComment:'first' },
    inputData:{ duplicate:{ sameRequestKey:true, differentCommentId:true } },
    intermediateGateResults:[
      { gate:'active-task-reply-count', expected:1, actual:2, status:'FAIL' }
    ],
    expected:{ reviewPass:false, reasonCode:'REVIEW_REPORT_DUPLICATE_COMMENTS' },
    actual:{ status:'RUNNING' }
  })
  const s = good()
  const first = latestReviewComment(s)
  assert.ok(first)
  const feedbackBeforeDuplicate = feedbackSourceInventory(s).feedbackVersion
  const id = Math.max(...s.comments.map(comment => comment.id).filter(Number.isSafeInteger)) + 1
  const updatedAt = new Date(Date.parse(first.updated_at ?? first.created_at) + 1000).toISOString()
  s.comments.push({
    ...first, id, created_at:updatedAt, updated_at:updatedAt
  })
  assert.equal(feedbackSourceInventory(s).feedbackVersion, feedbackBeforeDuplicate,
    'a duplicate carrying the exact completed task key is audit traffic, not new source feedback')

  const diagnostics = reviewStateDiagnostics(s)
  assert.equal(diagnostics.taskReply.valid, false)
  assert.ok(diagnostics.reasonCodes.includes('REVIEW_REPORT_DUPLICATE_COMMENTS'))
  assert.equal(currentReviewReport(s).verdict, 'INVALID')
  assert.ok(evaluate(s).failures.includes('PR-READY-03'),
    'the final Review gate cannot pass on a duplicate comment')

  // Even if only the replacement remains, it cannot take over the first run's ID.
  s.comments = s.comments.filter(comment => comment.id !== first.id)
  const wrongId = reviewStateDiagnostics(s)
  assert.ok(wrongId.reasonCodes.includes('REVIEW_REPORT_COMMENT_ID_MISMATCH'))
  assert.equal(currentReviewReport(s).verdict, 'INVALID')
  assert.ok(evaluate(s).failures.includes('PR-READY-03'))
})

test('final GAP gate rejects duplicate report comments even when both answer the active task', t => {
  reportTestContext(t, {
    initialState:{ reportStage:'gap', activeReportComment:'first' },
    inputData:{ duplicate:{ sameRequestKey:true, differentCommentId:true } },
    intermediateGateResults:[
      { gate:'active-task-reply-count', expected:1, actual:2, status:'FAIL' }
    ],
    expected:{ gapPass:false, reasonCode:'GAP_REPORT_DUPLICATE_COMMENTS' },
    actual:{ status:'RUNNING' }
  })
  const s = good()
  const first = latestGapComment(s)
  assert.ok(first)
  const id = Math.max(...s.comments.map(comment => comment.id).filter(Number.isSafeInteger)) + 1
  const updatedAt = new Date(Date.parse(first.updated_at ?? first.created_at) + 1000).toISOString()
  s.comments.push({
    ...first, id, created_at:updatedAt, updated_at:updatedAt
  })

  const diagnostics = gapStateDiagnostics(s)
  assert.equal(diagnostics.taskReply.valid, false)
  assert.ok(diagnostics.reasonCodes.includes('GAP_REPORT_DUPLICATE_COMMENTS'))
  assert.equal(currentGapReport(s).verdict, 'INVALID')
  assert.ok(evaluate(s).failures.includes('PR-GAP-01'),
    'the final GAP gate cannot pass on a duplicate comment')

  // A sole replacement comment still cannot take over the original GAP ID.
  s.comments = s.comments.filter(comment => comment.id !== first.id)
  const wrongId = gapStateDiagnostics(s)
  assert.ok(wrongId.reasonCodes.includes('GAP_REPORT_COMMENT_ID_MISMATCH'))
  assert.equal(currentGapReport(s).verdict, 'INVALID')
  assert.ok(evaluate(s).failures.includes('PR-GAP-01'))
})


function refreshQualityStatusRequest(s, stage, previousRequest = null) {
  if (!['review','gap'].includes(stage)) throw Error('Unknown quality request stage')
  let statusIndex = s.comments.findIndex(comment => parseQualityStatusComment(comment))
  let legacyPublicationAt = null

  // Older unit fixtures created a request marker directly. Promote that same
  // existing comment into the single status/timeline comment rather than
  // creating a second top-level comment. Production already starts in this form.
  if (statusIndex < 0) {
    const requestIndex = s.comments.findIndex(comment => parseQualityRequestComment(comment))
    if (requestIndex < 0)
      throw Error('Fixture is missing the single PR Quality status/task comment')
    const requestComment = s.comments[requestIndex]
    const requestMeta = previousRequest ?? parseQualityRequestComment(requestComment)
    // Preserve immutable creation time when promoting a legacy standalone task
    // comment into the shared status-comment carrier.
    legacyPublicationAt = requestMeta?.requestPublishedAt ??
      requestComment.created_at ?? requestComment.submitted_at ?? requestComment.updated_at
    const state = {
      schema:'DA-PR-QUALITY-STATE-v1',
      pr:s.pr, head:s.head, base:s.base,
      phase:stage === 'review' ? 'WAITING_FOR_REVIEW' : 'WAITING_FOR_GAP',
      updatedAt:requestComment.updated_at ?? requestComment.created_at
    }
    s.comments[requestIndex] = {
      ...requestComment,
      body:buildQualityStatusComment(state, requestComment.body)
    }
    statusIndex = requestIndex
    previousRequest = requestMeta
  }

  // Model the production behavior: PATCH one status comment in place. The
  // compressed request marker carries both stage-local report IDs and histories.
  const current = s.comments[statusIndex]
  const previous = previousRequest ?? parseQualityRequestComment(current)
  const state = parseQualityStatusComment(current)
  const priorTimes = s.comments.map(comment =>
    Date.parse(comment.updated_at ?? comment.created_at ?? comment.submitted_at ?? 0))
    .filter(Number.isFinite)
  const updatedAt = new Date(Math.max(Date.now(), ...priorTimes.map(value => value + 1000))).toISOString()
  const sameRequest = previous?.stage === stage && previous?.requestKey === qualityRequestKey(s, stage)
  const serverPublishedAt = sameRequest
    ? (previous?.requestPublishedAt ?? legacyPublicationAt ?? updatedAt)
    : updatedAt
  const detail = buildQualityRequestComment(s, stage, previous, serverPublishedAt)
  const nextState = {
    ...state,
    schema:'DA-PR-QUALITY-STATE-v1',
    pr:s.pr, head:s.head, base:s.base,
    phase:stage === 'review' ? 'WAITING_FOR_REVIEW' : 'WAITING_FOR_GAP',
    updatedAt
  }
  const replacement = {
    ...current,
    body:buildQualityStatusComment(nextState, detail),
    updated_at:updatedAt
  }
  s.comments[statusIndex] = replacement
  if (s.comments.filter(comment => parseQualityStatusComment(comment)).length !== 1)
    throw Error('Fixture status upgrade created more than one PR Quality status comment')
  const parsed = parseQualityRequestComment(replacement)
  if (!parsed) throw Error('Updated status comment did not retain a valid stage request and audit ledger')
  return parsed
}

function sourceSnapshot() {
  return { pr:1, head, base, main:base, headCommittedAt:early, baseRef:'main', behind:0, state:'OPEN', reviewDecision:'', draft:false,
    mergeable:'MERGEABLE', reviews:[], threads:[], inline:[], submitted:[], comments:[], timeline:[],
    reactions:[], ci:ciFixture(), createdAt:early, author:user.login, body:'Scope', prFiles:[] }
}
function ensureRequest(s, stage, id = stage === 'review' ? 201 : 202) {
  const key = qualityRequestKey(s, stage)
  const active = activeQualityRequest(s, stage)
  if (active?.requestKey === key) return key

  // Every stage task is published by editing the one status/timeline comment.
  // Existing Review and GAP report comments keep their independent stable IDs.
  let status = s.comments.find(comment => parseQualityStatusComment(comment))
  if (status) {
    const previous = parseQualityRequestComment(status)
    const refreshed = refreshQualityStatusRequest(s, stage, previous)
    if (refreshed.requestKey !== key)
      throw Error('Fixture task key changed while refreshing the persistent status comment')
    return refreshed.requestKey
  }

  // Promote a legacy request-only fixture in place instead of adding a second
  // request comment. This branch exists only for historical test data.
  const legacyRequest = s.comments.map(parseQualityRequestComment).find(Boolean)
  if (legacyRequest) {
    const refreshed = refreshQualityStatusRequest(s, stage, legacyRequest)
    if (refreshed.requestKey !== key)
      throw Error('Fixture task key changed while promoting the legacy request')
    return refreshed.requestKey
  }

  // First task: create the single status comment with its embedded request.
  const commentId = s.comments.some(comment => comment.id === id)
    ? Math.max(0, ...s.comments.map(comment => comment.id).filter(Number.isSafeInteger)) + 1
    : id
  const updatedAt = new Date(Date.now() + 1000).toISOString()
  const state = {
    schema:'DA-PR-QUALITY-STATE-v1',
    pr:s.pr, head:s.head, base:s.base,
    phase:stage === 'review' ? 'WAITING_FOR_REVIEW' : 'WAITING_FOR_GAP',
    updatedAt
  }
  const statusBody = buildQualityStatusComment(state, buildQualityRequestComment(s, stage, null, updatedAt))
  status = {
    id:commentId, body:statusBody,
    created_at:updatedAt, updated_at:updatedAt,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(status)
  const parsed = parseQualityRequestComment(status)
  if (!parsed || parsed.requestKey !== key)
    throw Error('Fixture failed to publish the first task in the single status comment')
  return parsed.requestKey
}
function afterRequest(s, stage, requestKey) {
  const rows = s.comments.map(comment => ({
    comment, meta:parseQualityRequestComment(comment)
  }))
  const task = rows.find(row =>
    row.meta?.stage === stage && row.meta.requestKey === requestKey)
  const persisted = rows.find(row =>
    row.meta?.activeReceipts?.[stage]?.taskRequestKey === requestKey)
  if (!task && !persisted)
    throw Error('Expected task is missing from the status comment and its receipt ledger')

  // A previously completed Review task remains in activeReceipts after the
  // status comment is edited to publish GAP. Both timestamps are server-like
  // lower bounds; the reply must be newer than every existing conversation item.
  const taskAt = task
    ? Date.parse(task.comment.updated_at ?? task.comment.created_at ?? task.meta.issuedAt)
    : Date.parse(persisted.comment.updated_at ?? persisted.comment.created_at ?? persisted.meta.issuedAt)
  const priorTimes = s.comments.map(comment =>
    Date.parse(comment.created_at ?? comment.submitted_at ?? comment.updated_at ?? 0))
    .filter(Number.isFinite)
  return new Date(Math.max(Date.now() + 1000, taskAt + 1000,
    ...priorTimes.map(value => value + 1000))).toISOString()
}
function priorAuditReceiptVersions(s, stage) {
  if (!['review', 'gap'].includes(stage)) throw Error('Unknown audit receipt stage')
  const status = [...(s.comments ?? [])]
    .map(comment => ({ comment, meta:parseQualityRequestComment(comment) }))
    .filter(item => item.meta)
    .sort((a, b) => Date.parse(a.comment.updated_at ?? a.comment.created_at ?? a.comment.submitted_at ?? 0) -
      Date.parse(b.comment.updated_at ?? b.comment.created_at ?? b.comment.submitted_at ?? 0))
    .at(-1)?.meta ?? null
  const live = stage === 'review' ? latestReviewComment(s) : latestGapComment(s)
  const versions = [
    ...(status?.auditReceipts ?? []).filter(receipt => receipt.stage === stage).map(receipt => receipt.version),
    status?.activeReceipts?.[stage]?.version,
    live ? version(live) : null
  ]
  return [...new Set(versions.filter(value =>
    typeof value === 'string' && /^\d+:[a-f0-9]{64}$/.test(value)))]
}
function reviewFor(s, overrides = {}, id = 1, stamp = early) {
  const requestKey = ensureRequest(s, 'review', id + 1000)
  const inventory = feedbackSourceInventory(s)
  // The report is edited in place, so its previous immutable versions are
  // carried by the status ledger rather than by duplicate live comments.
  const priorVersions = priorAuditReceiptVersions(s, 'review')
  const resolves = priorVersions.length ? priorVersions.join(',') : 'none'
  const classified = new Map(feedbackInventory(s).items.map(item => [item.key, item]))
  const feedbackDispositions = inventory.items.map(item => {
    const prior = classified.get(item.key)
    return {
      key:item.key, version:item.version,
      status:prior?.adverse ? 'not-a-defect' : 'informational',
      evidence:'Fixture: exact source feedback was independently inspected and explicitly adjudicated.'
    }
  })
  const responseAt = nextReceiptTimestamp(s, 'review', stamp)
  return review({
    feedbackVersion: inventory.feedbackVersion,
    reviewFingerprint: reviewDiffFingerprint(s),
    request_key: requestKey,
    resolves,
    feedback_dispositions:JSON.stringify(feedbackDispositions),
    ...overrides
  }, id, responseAt)
}

function replaceConversationCommentInPlace(s, replacement) {
  const index = s.comments.findIndex(comment => comment.id === replacement.id)
  if (index < 0) throw Error('Fixture cannot PATCH a missing conversation comment')
  const current = s.comments[index]
  replacement.created_at = current.created_at ?? replacement.created_at
  s.comments[index] = replacement
  return replacement
}

function appendReview(s, overrides = {}, stamp = late, detail = '') {
  const status = s.comments.find(c => parseQualityStatusComment(c))
  const previousRequest = status ? parseQualityRequestComment(status) : null
  const request = refreshQualityStatusRequest(s, 'review', previousRequest)
  const existing = latestReviewComment(s)
  const id = existing?.id ?? Math.max(0, ...s.comments.map(c => c.id).filter(Number.isSafeInteger)) + 1
  const receipt = reviewFor(s, overrides, id, nextReceiptTimestamp(s, 'review', stamp))
  receipt.body = withEngineeringChallengeDetail(receipt.body, detail)
  const existingIndex = s.comments.findIndex(c => c.id === id)
  if (existingIndex >= 0) {
    // GitHub PATCH changes updated_at/body but leaves created_at immutable.
    const existing = s.comments[existingIndex]
    receipt.created_at = existing.created_at ?? receipt.created_at
    s.comments[existingIndex] = receipt
  } else s.comments.push(receipt)
  refreshQualityStatusRequest(s, 'review', request)
  return receipt
}

function latestReviewComment(s) {
  return [...s.comments]
    .filter(c => trustedAuditAuthor(c) && /^(?:#{1,6}\s+)?REVIEW-PROVENANCE(?:-v\d+)?\b/.test(String(c.body ?? '')))
    .sort((a, b) => Date.parse(a.updated_at ?? a.created_at ?? 0) -
      Date.parse(b.updated_at ?? b.created_at ?? 0))
    .at(-1) ?? null
}
function gapFor(s, overrides = {}, id = 2, stamp = done) {
  const requestKey = ensureRequest(s, 'gap', id + 1000)
  const checkpointVersion = learningCheckpointVersion(s.body)
  const priorVersions = priorAuditReceiptVersions(s, 'gap')
  const resolves = priorVersions.length ? priorVersions.join(',') : 'none'
  // Review and GAP reports remain two different live comments. Their versions
  // are archived with an explicit stage tag in the persistent status ledger.
  const classified = new Map(feedbackInventory(s).items.map(item => [item.key, item]))
  const dispositions = feedbackSourceInventory(s).items.map(item => {
    const prior = classified.get(item.key)
    return {
      key:item.key, version:item.version,
      status:prior?.adverse ? 'not-a-defect' : 'informational',
      evidence:'Fixture: exact source feedback was independently inspected and explicitly adjudicated.'
    }
  })
  const responseAt = nextReceiptTimestamp(s, 'gap', stamp)
  return gap({
    feedbackVersion: gapFeedbackVersion(s),
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
    learning_checkpoint: checkpointVersion ? 'VERIFIED' : 'INCOMPLETE',
    learning_checkpoint_version: checkpointVersion ?? 'NONE',
    request_key: requestKey,
    resolves,
    feedback_dispositions:JSON.stringify(dispositions),
    ...overrides
  }, id, responseAt)
}

function latestGapComment(s) {
  return [...(s.comments ?? [])]
    .filter(c => /^(?:#{1,6}\s+)?TASK-GAP-AUDIT(?:-v\d+)?\b/.test(String(c.body ?? '')))
    .sort((a, b) => Date.parse(a.updated_at ?? a.created_at ?? 0) -
      Date.parse(b.updated_at ?? b.created_at ?? 0))
    .at(-1) ?? null
}
function updateLatestGapComment(s, overrides = {}, stamp = undefined) {
  const current = latestGapComment(s)
  if (!current) throw new Error('Fixture has no GAP receipt to update')
  const status = s.comments.find(c => parseQualityStatusComment(c))
  const previousRequest = status ? parseQualityRequestComment(status) : null
  const request = refreshQualityStatusRequest(s, 'gap', previousRequest)
  const updatedAt = nextReceiptTimestamp(s, 'gap',
    stamp ?? new Date(Date.parse(current.updated_at ?? current.created_at) + 1000).toISOString())
  const reports = s.comments.filter(c =>
    trustedAuditAuthor(c) && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT(?:-v\d+)?\b/.test(String(c.body ?? '')))
  const resolves = reports.map(version).join(',')
  const replacement = gapFor(s, { resolves, ...overrides }, current.id, updatedAt)
  replacement.created_at = current.created_at ?? replacement.created_at
  const currentIndex = s.comments.findIndex(c => c.id === current.id)
  s.comments[currentIndex] = replacement
  refreshQualityStatusRequest(s, 'gap', request)
  return replacement
}

function ciFixture() {
  const contexts = [...RULESET_REQUIRED_CONTEXTS]
  const checkNames = [...new Set([
    ...REQUIRED_CHECKS.map(r => r.context),
    ...RULESET_REQUIRED_CONTEXTS,
    ...ADVISORY_PROVIDER_CHECKS.map(r => r.context),
    COVERAGE_EVIDENCE_CHECK.context,
    // Producer checks are separate from the B22 aggregate required context.
    ...B22_PRODUCER_CONTEXTS
  ])]
  const checks = checkNames.map((name, i) => ({ id: 100 + i,
    app: name === 'codecov/patch' ? 254 : 15368,
    appSlug: name === 'codecov/patch' ? 'codecov' : 'github-actions', name,
    status: 'completed', conclusion: 'success', started: early, completed: done, headSha: head,
    externalId: 'external-' + (100 + i), checkSuiteId: 900 + i,
    detailsUrl: 'https://github.com/DenizOner/DogruAdres/actions/runs/' +
      (name === COVERAGE_EVIDENCE_CHECK.context ? 500 : 500 + i) + '/job/' + (100 + i) }))
  const runs = [
    { id: 500, workflow: FOUNDATION_WORKFLOW_ID, workflowPath: FOUNDATION_WORKFLOW_PATH,
      workflowName: FOUNDATION_WORKFLOW_NAME, event: 'pull_request', headSha: head,
      attempt: 1, status: 'completed', conclusion: 'success', updated: done },
    { id: 700, workflow: 12345, workflowPath: '.github/workflows/codeql.yml', workflowName: 'CodeQL',
      event: 'pull_request', headSha: head, attempt: 1, status: 'completed', conclusion: 'success', updated: done }]
  const coverageCheck = checks.find(check => check.name === COVERAGE_EVIDENCE_CHECK.context)
  const coverageJob = {
    id:coverageCheck.id, runId:500, name:'Foundation exact-SHA coverage aggregation',
    status:'completed', conclusion:'success',
    steps:[{ name:'Verify coverage completeness for changed production files',
      status:'completed', conclusion:'success' }]
  }
  return { pr: 1, headSha: head, mergeTreeId: 'e'.repeat(40), requiredContexts: contexts,
    requiredCheckPublishers: RULESET_REQUIRED_CHECKS.map(rule => ({
      context: rule.context, integration_id: rule.integrationId
    })), checks, runs, statuses: [], coverageJob, plan: planFixture(), proofVerifications: {} }
}
const input = learningInput()
const ci = ciFixture
const snapshot = () => {
  const s = { pr: 1, head, base, main: base, baseRef: 'main', behind: 0, state: 'OPEN',
    reviewDecision: '', draft: false, mergeable: 'MERGEABLE', reviews: [], threads: [], inline: [], submitted: [], reactions: [],
    comments: [], timeline: [], ci:ci(), prFiles: [], createdAt: early, author: user.login, body: 'Scope' }

  // The first task is published inside the one authenticated status comment.
  const statusTime = new Date(Date.now() + 1000).toISOString()
  const reviewDetail = buildQualityRequestComment(s, 'review', null, statusTime)
  const statusState = {
    schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head:s.head, base:s.base,
    phase:'WAITING_FOR_REVIEW', updatedAt:statusTime
  }
  const status = {
    id:101, body:buildQualityStatusComment(statusState, reviewDetail),
    created_at:statusTime, updated_at:statusTime,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(status)
  const reviewRequest = parseQualityRequestComment(status)
  if (!reviewRequest) throw Error('Initial Review task fixture did not parse')
  const reviewReceipt = reviewFor(s, {}, 1, afterRequest(s, 'review', reviewRequest.requestKey))
  s.comments.push(reviewReceipt)

  // The GAP handoff advances the same status comment and carries the Review receipt.
  const gapRequest = refreshQualityStatusRequest(s, 'gap', reviewRequest)
  const initialGapReceipt = gapFor(s, {
    learning_checkpoint: 'INCOMPLETE',
    learning_checkpoint_version: 'NONE'
  }, 2, afterRequest(s, 'gap', gapRequest.requestKey))
  s.comments.push(initialGapReceipt)
  refreshQualityStatusRequest(s, 'gap', gapRequest)

  // Keep the historical indexes used by tests; both task markers live in one comment.
  s.comments = [reviewReceipt, initialGapReceipt, s.comments.find(c => parseQualityStatusComment(c))]
  return s
}
test('first quality handoff and id-less audit candidates fail closed with empty receipt slots', (t) => {
  reportTestContext(t, {
    initialState:{ suite:'review-gate', stage:'initial request publication', previousRequest:null, activeReceipts:{review:null,gap:null} },
    inputData:{ scenario:'A first task has no prior report or receipt; an audit-shaped comment without a GitHub ID is not a task answer' },
    intermediateGateResults:[],
    expected:{ firstHandoff:'published', activeReceipts:{review:null,gap:null}, idlessReport:'ignored' },
    actual:{ status:'RUNNING' }
  })

  const s = {
    pr:1, head, base, main:base, draft:false, body:'Scope',
    comments:[], inline:[], submitted:[], threads:[], reviews:[], timeline:[],
    prFiles:[]
  }
  const detail = buildQualityRequestComment(s, 'review', null, late)
  assert.match(detail, /Existing report comment:\*\*\s*none/)

  const statusTime = late
  const statusBody = buildQualityStatusComment({
    schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head:s.head, base:s.base,
    phase:'WAITING_FOR_REVIEW', updatedAt:statusTime
  }, detail)
  const status = {
    id:801, body:statusBody, created_at:statusTime, updated_at:statusTime,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(status)

  const request = parseQualityRequestComment(status)
  assert.ok(request, 'the first Review request must produce a valid persistent status receipt')
  assert.equal(request.reportCommentId, null)
  assert.deepEqual(request.activeReceipts, { review:null, gap:null })

  // Simulate an audit-shaped record from an incomplete snapshot. Its absent ID
  // must not accidentally match the absent active receipt or be dereferenced.
  s.comments.push({
    body:'REVIEW-PROVENANCE-v3\nrequest_key: ' + 'f'.repeat(64),
    created_at:new Date(Date.parse(statusTime) + 1000).toISOString(),
    updated_at:new Date(Date.parse(statusTime) + 1000).toISOString(),
    user, author_association:'OWNER'
  })
  assert.equal(currentReviewReport(s), null,
    'a comment without a GitHub ID and without a post-task timestamp is not a bound Review reply')
  assert.equal(reviewStateDiagnostics(s).valid, false,
    'an id-less audit-shaped record remains visible as invalid evidence and cannot satisfy the Review gate')
})

const analyzed = s => ({ ...input, ...analysisContext(s) })
const restampGap = s => {
  const prior = readSlot(s.body).value
  let refreshed = false
  if (prior && typeof prior === 'object') {
    try { s.body = writeSlot(s.body, makeRecord(s, { ...prior, ...analysisContext(s) }, 'final')); refreshed = true }
    catch { /* unsettled or blocked evidence cannot receive a verified learning attestation */ }
  }
  const checkpointVersion = refreshed ? learningCheckpointVersion(s.body) : null
  const previous = latestGapComment(s)
  if (!previous) throw Error('Full-gate fixture is missing its original GAP report comment')
  const status = s.comments.find(c => parseQualityStatusComment(c))
  const previousRequest = status ? parseQualityRequestComment(status) : null
  // Learning changes the GAP request key. Refresh the same status comment first.
  const request = refreshQualityStatusRequest(s, 'gap', previousRequest)
  const previousRegistry = previous.body.split('\n')
    .find(line => line.startsWith('finding_registry:'))?.slice('finding_registry:'.length).trim() ?? '[]'
  const resolves = version(previous)
  const feedback_dispositions = feedbackSourceInventory(s).items.map(item => ({
    key: item.key, version: item.version,
    status: item.state === 'CHANGES_REQUESTED' ? 'fixed' : 'informational',
    evidence: 'Fixture: exact source feedback was independently inspected and adjudicated.'
  }))
  const laterThanPrevious = nextReceiptTimestamp(s, 'gap', late)
  const gapReport = gapFor(s, {
    feedback_dispositions: JSON.stringify(feedback_dispositions),
    resolves,
    finding_registry: previousRegistry,
    learning_checkpoint: checkpointVersion ? 'VERIFIED' : 'INCOMPLETE',
    learning_checkpoint_version: checkpointVersion ?? 'NONE'
  }, previous.id, laterThanPrevious)
  // Editing the one live GAP comment preserves its original creation time.
  gapReport.created_at = previous.created_at ?? gapReport.created_at
  const reportIndex = s.comments.findIndex(c => c.id === previous.id)
  s.comments[reportIndex] = gapReport
  // Persist the edited report's exact immutable version; retain the prior version in the ledger.
  refreshQualityStatusRequest(s, 'gap', request)
  return s
}

const good = () => { const s = snapshot(); s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final')); return restampGap(s) }

test('Review task binding survives the status transition to GAP and remains exact-version bound', () => {
  const s = good()
  const reviewComment = latestReviewComment(s)
  assert.ok(reviewComment)

  // The single status comment now carries GAP, while the authenticated
  // ledger retains the Review report as the exact active Review receipt.
  const priorStageRequest = activeQualityRequest(s, 'review')
  assert.equal(priorStageRequest?.activeReceipt, true)
  assert.equal(priorStageRequest?.reportCommentId, reviewComment.id)
  assert.equal(priorStageRequest?.activeReceiptVersion, version(reviewComment))
  assert.equal(reviewStateDiagnostics(s).taskReply.valid, true)
  assert.equal(reviewStateDiagnostics(s).valid, true)

  // Same comment ID is not sufficient: an out-of-band body edit changes the
  // immutable version and cannot inherit the archived task binding.
  const tampered = {
    ...s,
    comments:s.comments.map(comment => comment.id === reviewComment.id
      ? {
          ...comment,
          // An in-place PATCH is allowed only while preserving the exact task key.
          // Changing it proves that same comment ID/author/timestamp alone is not enough.
          body:comment.body.split('\n')
            .map(line => line.startsWith('request_key:')
              ? 'request_key: ' + 'f'.repeat(64) : line)
            .join('\n'),
          updated_at:new Date(Date.parse(comment.updated_at) + 1000).toISOString()
        }
      : comment)
  }
  const tamperedDiagnostics = reviewStateDiagnostics(tampered)
  assert.equal(tamperedDiagnostics.taskReply.valid, false,
    'a same-ID edit with a different request key cannot inherit the prior task binding')
  assert.equal(tamperedDiagnostics.taskReply.reasonCode, 'REVIEW_REPORT_REQUEST_KEY_MISMATCH')
  assert.equal(tamperedDiagnostics.valid, false)
})
function blocked(s, id) {
  const evaluation = evaluate(s)
  assert.ok(evaluation.failures.includes(id), id + ': ' + JSON.stringify({
    failures: evaluation.failures,
    review: reviewStateDiagnostics(s),
    gap: gapStateDiagnostics(s)
  }))
}

test('valid structured Review/GAP receipts do not mutate source feedback but remain aggregate audit records', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "valid structured Review/GAP receipts do not mutate source feedback but remain aggregate audit records", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = snapshot()
  const reviewComment = s.comments.find(c => String(c.body ?? '').startsWith('REVIEW-PROVENANCE-v3'))
  const gapComment = s.comments.find(c => String(c.body ?? '').startsWith('TASK-GAP-AUDIT-v4'))
  assert.ok(reviewComment, 'snapshot fixture must contain its original Review receipt')
  assert.ok(gapComment, 'snapshot fixture must contain its original GAP receipt')
  assert.ok(trustedAuditAuthor(reviewComment), 'Review receipt must be authored by a trusted audit actor')
  assert.ok(trustedAuditAuthor(gapComment), 'GAP receipt must be authored by a trusted audit actor')
  assert.ok(parseReviewV3(reviewComment), 'Review receipt must be structurally valid before inventory classification')
  assert.ok(parseGapReportV4(gapComment), 'GAP receipt must be structurally valid before inventory classification')

  const source = feedbackSourceInventory(s)
  const reviewKey = 'conversation:' + reviewComment.id
  const gapKey = 'conversation:' + gapComment.id
  assert.ok(!source.items.some(item => item.key === reviewKey),
    'a valid Review receipt must not become source feedback or invalidate its own request')
  assert.ok(!source.items.some(item => item.key === gapKey),
    'a valid GAP receipt must not become source feedback or invalidate its own request')

  const statusComment = s.comments.find(comment => parseQualityStatusComment(comment))
  const statusTask = statusComment ? parseQualityRequestComment(statusComment) : null
  assert.ok(statusTask, 'the single persistent PR Quality status comment must remain discoverable')
  assert.equal(statusTask.stage, 'gap', 'the current task marker is GAP after the handoff')
  assert.equal(s.comments.filter(comment => parseQualityStatusComment(comment)).length, 1,
    'Review-to-GAP handoff edits one status comment instead of adding a second task comment')
  const reviewTask = statusTask.activeReceipts.review
  const gapTask = statusTask.activeReceipts.gap
  const parsedReview = parseReviewV3(reviewComment)
  const parsedGap = parseGapReportV4(gapComment)
  assert.ok(reviewTask, 'the Review task remains in the stage-specific immutable receipt ledger')
  assert.ok(gapTask, 'the GAP task remains in the stage-specific immutable receipt ledger')
  assert.equal(reviewTask.report.feedbackVersion, source.feedbackVersion,
    'Review task source-feedback fingerprint must equal the post-GAP source inventory')
  assert.equal(parsedReview.feedbackVersion, source.feedbackVersion,
    'Review receipt must remain bound to the unchanged source-feedback fingerprint')
  assert.equal(reviewTask.taskRequestKey, qualityRequestKey(s, 'review'),
    'adding a structured GAP receipt must not stale the persisted Review task')
  assert.equal(parsedReview.request_key, reviewTask.taskRequestKey,
    'Review receipt must answer the exact persisted Review task')
  assert.equal(parsedGap.feedbackVersion, gapFeedbackVersion(s),
    'GAP receipt must bind the source-feedback fingerprint without including its own receipt')
  assert.equal(gapTask.taskRequestKey, qualityRequestKey(s, 'gap'),
    'GAP task key must remain stable after its structured report is posted')
  assert.equal(parsedGap.request_key, gapTask.taskRequestKey,
    'GAP receipt must answer the exact persisted GAP task')

  const aggregate = feedbackInventory(s)
  const reviewAudit = aggregate.items.find(item => item.key === reviewKey)
  const gapAudit = aggregate.items.find(item => item.key === gapKey)
  assert.ok(reviewAudit, 'valid Review receipt must remain visible in aggregate feedback inventory')
  assert.ok(gapAudit, 'valid GAP receipt must remain visible in aggregate feedback inventory')
  assert.equal(reviewAudit.category, 'AUDIT_RECORD',
    'valid Review receipt is audit history, not ordinary actionable feedback')
  assert.equal(gapAudit.category, 'AUDIT_RECORD',
    'valid GAP receipt is audit history, not ordinary actionable feedback')
})

test('feedback dispositions separate source hashes from immutable receipt versions', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "feedback dispositions separate source hashes from immutable receipt versions", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const receiptVersion = '1003:' + 'a'.repeat(64)
  const receiptEntry = {
    key:'conversation:1003', receipt_version:receiptVersion,
    status:'not-a-defect', evidence:'The malformed task-bound receipt was independently inspected and corrected.'
  }
  assert.deepEqual(parseFeedbackDispositions(JSON.stringify([receiptEntry])), [receiptEntry])
  assert.equal(parseFeedbackDispositions(JSON.stringify([{
    ...receiptEntry, key:'conversation:1004'
  }])), null, 'the receipt ID prefix must match its inventory key')
  assert.equal(parseFeedbackDispositions(JSON.stringify([{
    ...receiptEntry, receipt_version:'1003:NOT_A_SHA'
  }])), null, 'receipt version must carry an exact SHA-256 digest')
  assert.equal(parseFeedbackDispositions(JSON.stringify([{
    ...receiptEntry, receipt_version:null
  }])), null, 'a non-string receipt version is rejected without throwing')
  assert.equal(parseFeedbackDispositions(JSON.stringify([{
    ...receiptEntry, version:'b'.repeat(64)
  }])), null, 'a receipt entry cannot mix source version and receipt version')
  assert.equal(parseFeedbackDispositions(JSON.stringify([{
    key:'conversation:1003', version:receiptVersion,
    status:'not-a-defect', evidence:'Invalid source version format.'
  }])), null, 'normal source feedback versions remain 64-hex only')
})

test('orchestration request and single status receipts are authenticated and exact-HEAD bound', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "orchestration request and single status receipts are authenticated and exact-HEAD bound", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = sourceSnapshot()
  const reviewKey = qualityRequestKey(s, 'review')
  const gapKey = qualityRequestKey(s, 'gap')
  assert.notEqual(reviewKey, gapKey)
  const request = requestComment(s, 'review', 90)
  assert.equal(parseQualityRequestComment(request).requestKey, reviewKey)
  assert.equal(hasQualityRequest({ ...s, comments:[request] }, 'review', reviewKey), true)
  assert.equal(parseQualityRequestComment({ ...request, user:{ login:'github-actions[bot]', type:'Bot', id:1 } }), null)
  const stale = { ...s, head:'c'.repeat(40) }
  assert.notEqual(qualityRequestKey(stale, 'review'), reviewKey)

  const status = {
    schema:'DA-PR-QUALITY-STATE-v1', pr:s.pr, head:s.head, base:s.base,
    phase:'WAITING_FOR_REVIEW', updatedAt:late, checkRunId:123
  }
  const body = buildQualityStatusComment(status,
    '## PR Quality Automation\n- Current stage: waiting for independent review.')
  const commentRecord = {
    id:91, body, updated_at:late,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID }
  }
  assert.deepEqual(parseQualityStatusComment(commentRecord), status)
  assert.equal(parseQualityStatusComment({ ...commentRecord, user:{ login:'maintainer', type:'User' } }), null)
  assert.equal(parseQualityStatusComment({ ...commentRecord, body:body.replace(status.head, 'c'.repeat(40)) })?.head, 'c'.repeat(40))
  assert.equal(qualityControlComment(commentRecord), true)
  assert.equal(qualityControlComment(request), true)
  assert.equal(qualityControlComment({ ...request,
    body: request.body.replace(QUALITY_REQUEST_MARKER, '') }), false)
  assert.equal(qualityControlComment({ ...request, user:{ login:'maintainer', type:'User' } }), false)
  assert.equal(qualityControlComment({ ...request, user:{ login:'github-actions[bot]', type:'Bot', id:1 } }), false)
  const source = { ...sourceSnapshot(), draft:true }
  const baseFeedback = feedbackSourceInventory(source).feedbackVersion
  const afterReady = {
    ...source, draft:false, mergeable:'MERGEABLE',
    timeline:[{ event:'ready_for_review', created_at:late, actor:{ login:user.login } }]
  }
  assert.equal(feedbackSourceInventory(afterReady).feedbackVersion, baseFeedback,
    'the orchestrator Ready transition is operational state and must not invalidate successful Review/GAP receipts')
  source.comments.push(request)
  assert.equal(feedbackSourceInventory(source).feedbackVersion, baseFeedback,
    'a valid request marker is control metadata, not source feedback')

  // Exercise the production hand-off builder: unlike the compact fixture,
  // its machine marker is deliberately appended after the human-readable task.
  const builtBody = buildQualityRequestComment(source, 'review', null, late)
  const builtRequest = {
    id:92, body:builtBody, created_at:late, updated_at:late,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  assert.equal(builtBody.split(/\r?\n/).at(-1).startsWith(QUALITY_REQUEST_MARKER), true)
  assert.equal(parseQualityRequestComment(builtRequest)?.stage, 'review')
  assert.equal(qualityControlComment(builtRequest), true)
  assert.equal(builtBody.split(/\r?\n/)[0], '@codex review',
    'the first exact Review task explicitly wakes Codex through its supported PR mention')
  assert.match(builtBody, /Independent PR Review/ ,
    'the task is an independent read-only review, not a coding request')
  const withBuiltRequest = { ...source, comments:[builtRequest] }
  const priorRequest = parseQualityRequestComment(builtRequest)
  const repeatedSameHeadBody = buildQualityRequestComment(withBuiltRequest, 'review', priorRequest)
  assert.equal(repeatedSameHeadBody.split(/\r?\n/).filter(line => line.trim() === '@codex review').length, 0,
    'same-key status refreshes do not repeat the agent handoff')
  const gapBody = buildQualityRequestComment(withBuiltRequest, 'gap', priorRequest)
  assert.equal(gapBody.split(/\r?\n/)[0], '@codex',
    'the first distinct GAP task wakes the auditor through its own one-time mention')
  assert.equal(feedbackSourceInventory(withBuiltRequest).feedbackVersion, baseFeedback,
    'the actual production hand-off comment cannot self-invalidate the feedback digest')
})

test('direct REVIEW PASS to GAP handoff preserves the live Review receipt without an intermediate status edit', t => {
  reportTestContext(t, {
    initialState:{ stage:'WAITING_FOR_REVIEW', reviewLedger:{ review:null, gap:null } },
    inputData:{ event:'Codex posts its first Review PASS; same orchestrator run writes learning and publishes GAP task' },
    intermediateGateResults:['Review report parses for exact request','learning checkpoint is generated'],
    expected:{ activeReviewReceipt:'preserved', gapRequest:'published', secondStatusEditNotRequired:true },
    actual:{ status:'RUNNING' }
  })
  const s = sourceSnapshot()
  const now = new Date().toISOString()
  const state = { schema:'DA-PR-QUALITY-STATE-v1', pr:1, head, base,
    phase:'WAITING_FOR_REVIEW', updatedAt:now }
  const reviewTask = buildQualityRequestComment(s, 'review', null, now)
  const reviewStatus = {
    id:950, body:buildQualityStatusComment(state, reviewTask),
    created_at:now, updated_at:now,
    user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
    author_association:'NONE'
  }
  s.comments.push(reviewStatus)
  const reviewRequest = parseQualityRequestComment(reviewStatus)
  assert.ok(reviewRequest)
  assert.equal(reviewRequest.activeReceipts.review, null)
  const originalFeedbackVersion = feedbackSourceInventory(s).feedbackVersion
  const report = review({}, 951, afterRequest(s, 'review', reviewRequest.requestKey))
  s.comments.push(report)
  // This is the actual fast path: do not call buildQualityRequestComment for
  // Review again after its report arrives; the same run immediately requests GAP.
  // The first PATCH publishes the new GAP marker; GitHub's returned updated_at
  // is persisted in the second PATCH and becomes the immutable task timestamp.
  const candidateTime = new Date(Date.now() + 1000).toISOString()
  const gapTask = buildQualityRequestComment(s, 'gap', reviewRequest, candidateTime)
  assert.ok(gapTask.startsWith('@codex\n'))
  assert.equal(parseQualityRequestComment({
    ...reviewStatus,
    body:buildQualityStatusComment({ ...state, phase:'WAITING_FOR_GAP', updatedAt:candidateTime }, gapTask),
    updated_at:candidateTime
  }).requestPublishedAt, candidateTime)
  const candidateState = { ...state, phase:'WAITING_FOR_GAP', updatedAt:candidateTime }
  const candidateStatus = { ...reviewStatus,
    body:buildQualityStatusComment(candidateState, gapTask), updated_at:candidateTime }
  const gapMeta = parseQualityRequestComment(candidateStatus)
  assert.ok(gapMeta)
  const gapState = { ...candidateState,
    updatedAt:afterRequest({ ...s, comments:[...s.comments, candidateStatus] }, 'gap', gapMeta.requestKey) }
  const gapStatus = { ...candidateStatus,
    body:buildQualityStatusComment(gapState, gapTask), updated_at:gapState.updatedAt }
  const gapRequest = parseQualityRequestComment(gapStatus)
  assert.ok(gapRequest)
  assert.equal(gapRequest.stage, 'gap')
  assert.equal(gapRequest.activeReceipts.review?.commentId, report.id)
  assert.equal(gapRequest.activeReceipts.review?.version, version(report))
  assert.equal(gapRequest.activeReceipts.review?.taskRequestKey, reviewRequest.requestKey)
  // The shared status comment is PATCHed in place to the GAP task.
  const statusIndex = s.comments.findIndex(comment => comment.id === reviewStatus.id)
  assert.ok(statusIndex >= 0)
  s.comments[statusIndex] = gapStatus
  assert.equal(s.comments.filter(comment => comment.id === reviewStatus.id).length, 1)
  assert.equal(feedbackSourceInventory(s).feedbackVersion, originalFeedbackVersion,
    'PATCHing the one status comment must not reclassify its bound Review report as source feedback')
  assert.equal(taskBoundAuditReply(report, s, 'review'), true,
    'the live report remains task-bound after the status comment is edited')
  assert.equal(activeQualityRequest(s, 'review')?.requestKey, reviewRequest.requestKey,
    'Review stays verifiable after the one status comment advances directly to GAP')
  assert.equal(activeQualityRequest(s, 'gap')?.requestKey, gapRequest.requestKey)
})

test('request retries are bounded; audit receipts do not mutate feedback, but provider findings do', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "request retries are bounded per cycle and agent outputs do not mutate feedback identity", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = sourceSnapshot()
  const before = feedbackSourceInventory(s).feedbackVersion
  ensureRequest(s, 'review', 500)
  const receipt = reviewFor(s, {}, 501, late)
  receipt.user = { login:'chatgpt-codex-connector[bot]', type:'Bot', id:CODEX_REVIEW_BOT_ID }
  receipt.author_association = 'NONE'
  s.comments.push(receipt)
  assert.equal(feedbackSourceInventory(s).feedbackVersion, before,
    'a genuine structured audit receipt does not mutate the source-feedback digest')
  const afterReceipt = feedbackSourceInventory(s).feedbackVersion
  s.inline.push({
    id:502, body:'Potential authorization bypass: this path skips the membership check.',
    created_at:late, updated_at:late,
    user:{ login:'chatgpt-codex-connector[bot]', type:'Bot', id:CODEX_REVIEW_BOT_ID },
    author_association:'NONE'
  })
  assert.notEqual(feedbackSourceInventory(s).feedbackVersion, afterReceipt,
    'a substantive provider inline finding is actionable feedback and changes the digest')
  const request = requestComment(sourceSnapshot(), 'review', 90)
  assert.equal(parseQualityRequestComment(request).attempt, 1)
  const maxed = { ...request, body:request.body.replace('"attempt":1','"attempt":4') }
  assert.equal(parseQualityRequestComment(maxed), null)
})

test('stale Review and GAP receipts trigger a fresh exact task instead of freezing orchestration', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "stale Review and GAP receipts trigger a fresh exact task instead of freezing orchestration", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const feedbackChanged = good()
  const priorReview = currentReviewReport(feedbackChanged)
  const priorGap = currentGapReport(feedbackChanged)
  assert.equal(priorReview?.verdict, 'PASS')
  assert.equal(priorGap?.verdict, 'GAP PASS')
  const oldReviewKey = qualityRequestKey(feedbackChanged, 'review')
  const oldGapKey = qualityRequestKey(feedbackChanged, 'gap')

  feedbackChanged.comments.push(comment('A new human review note requires a fresh independent pass.', 700, late))
  const newReviewKey = qualityRequestKey(feedbackChanged, 'review')
  const newGapKey = qualityRequestKey(feedbackChanged, 'gap')
  assert.notEqual(newReviewKey, oldReviewKey)
  assert.notEqual(newGapKey, oldGapKey)
  assert.equal(currentReviewReport(feedbackChanged), null,
    'the old Review is historical evidence, not a malformed current task')
  assert.equal(currentGapReport(feedbackChanged), null,
    'the old GAP receipt is historical evidence, not a malformed current task')
  assert.equal(hasQualityRequest(feedbackChanged, 'review', newReviewKey), false)
  ensureRequest(feedbackChanged, 'review', 701)
  assert.equal(hasQualityRequest(feedbackChanged, 'review', newReviewKey), true)
  assert.equal(currentReviewReport(feedbackChanged), null,
    'the process waits for the new report after publishing exactly one new request')

  const ciChanged = good()
  const oldCiGapKey = qualityRequestKey(ciChanged, 'gap')
  // Mutate a required check's evidence. Supplemental non-required checks are
  // intentionally excluded from the canonical CI fingerprint.
  const requiredCheck = ciChanged.ci.checks.find(x => x.name === RULESET_REQUIRED_CONTEXTS[0])
  assert.ok(requiredCheck, 'the fixture contains the first protected ruleset context')
  requiredCheck.conclusion = 'neutral'
  requiredCheck.completed = late
  const newCiGapKey = qualityRequestKey(ciChanged, 'gap')
  assert.notEqual(newCiGapKey, oldCiGapKey)
  assert.equal(currentGapReport(ciChanged), null,
    'a new settled-CI fingerprint invalidates the old GAP request without leaving an invalid-report deadlock')
  ensureRequest(ciChanged, 'gap', 100001)
  assert.equal(hasQualityRequest(ciChanged, 'gap', newCiGapKey), true)

  const malformedReview = sourceSnapshot()
  const reviewRequestKey = ensureRequest(malformedReview, 'review', 1002)
  const reviewRequestComment = malformedReview.comments.find(c => parseQualityRequestComment(c)?.requestKey === reviewRequestKey)
  assert.ok(reviewRequestComment, 'the fixture must publish the current Review request')
  assert.equal(hasQualityRequest(malformedReview, 'review', reviewRequestKey), true,
    'the active Review request must satisfy the exact PR/HEAD/base/feedback binding: ' +
      JSON.stringify(parseQualityRequestComment(reviewRequestComment)))
  const malformedReviewReply = comment([
    'REVIEW-PROVENANCE-v3', 'target: DenizOner/DogruAdres PR #1',
    'HEAD_SHA: ' + head, 'base_SHA: ' + base,
    'request_key: ' + reviewRequestKey, 'verdict: PASS'
  ].join('\n'), 1003, afterRequest(malformedReview, 'review', reviewRequestKey))
  const reviewFeedbackBeforeReply = feedbackSourceInventory(malformedReview).feedbackVersion
  malformedReview.comments.push(malformedReviewReply)
  assert.equal(feedbackSourceInventory(malformedReview).feedbackVersion, reviewFeedbackBeforeReply,
    'a malformed response bound to an authentic task must not self-invalidate its feedback key')
  assert.equal(currentReviewReport(malformedReview)?.verdict, 'INVALID',
    'a malformed current-schema reply after the active request is surfaced, not silently ignored: ' +
      JSON.stringify({ rows:malformedReview.comments.map(c=>({id:c.id,body:c.body.slice(0,100)})),
        request:currentReviewReport(malformedReview) }))

  // Persist the malformed response before correcting it. The correction must
  // PATCH the same persistent Review comment ID, preserving created_at and
  // archiving the exact prior version in the status ledger.
  let malformedReviewStatusIndex = malformedReview.comments.findIndex(comment =>
    parseQualityStatusComment(comment))
  let malformedReviewTask = parseQualityRequestComment(
    malformedReview.comments[malformedReviewStatusIndex])
  refreshQualityStatusRequest(malformedReview, 'review', malformedReviewTask)

  const correctedReview = reviewFor(malformedReview, {}, malformedReviewReply.id, '2026-01-01T00:04:00Z')
  const correctedReviewData = parseReviewV3(correctedReview)
  const correctedReviewDispositions = [
    ...correctedReviewData.feedbackDispositions,
    { key:'conversation:' + malformedReviewReply.id, receipt_version:version(malformedReviewReply),
      status:'not-a-defect', evidence:'The malformed task-bound receipt was inspected and replaced by this complete v3 report.' }
  ]
  correctedReview.body = correctedReview.body.split('\n')
    .map(line => line.startsWith('feedback_dispositions:')
      ? 'feedback_dispositions: ' + JSON.stringify(correctedReviewDispositions) : line)
    .join('\n')
  correctedReview.created_at = malformedReviewReply.created_at
  const malformedReviewReplyIndex = malformedReview.comments.findIndex(comment =>
    comment.id === malformedReviewReply.id)
  malformedReview.comments[malformedReviewReplyIndex] = correctedReview
  // The old immutable version is still active until the orchestrator writes
  // the next status comment. A valid correction must not wait for that promotion.
  const reviewLedgerBeforePromotion = parseQualityRequestComment(
    malformedReview.comments[malformedReviewStatusIndex])
  assert.equal(reviewLedgerBeforePromotion.activeReceipts.review?.version,
    version(malformedReviewReply))
  assert.equal(reviewLedgerBeforePromotion.auditReceipts.some(receipt =>
    receipt.version === version(malformedReviewReply)), false)
  assert.equal(reviewStateDiagnostics(malformedReview).valid, true,
    'Review accepts an exact receipt_version while the prior version is still in activeReceipts')
  malformedReviewTask = parseQualityRequestComment(
    malformedReview.comments[malformedReviewStatusIndex])
  refreshQualityStatusRequest(malformedReview, 'review', malformedReviewTask)
  assert.equal(malformedReview.comments.filter(comment =>
    /^REVIEW-PROVENANCE-v3\b/.test(String(comment.body ?? ''))).length, 1,
  'the malformed report is corrected in place rather than creating a duplicate Review comment')
  assert.equal(reviewStateDiagnostics(malformedReview).valid, true,
    'a later valid report may reconcile a malformed task-bound receipt by exact version: ' +
      JSON.stringify(reviewStateDiagnostics(malformedReview)))
  const correctedReviewStatus = parseQualityRequestComment(
    malformedReview.comments[malformedReviewStatusIndex])
  assert.ok(correctedReviewStatus.auditReceipts.some(receipt =>
    receipt.stage === 'review' && receipt.version === version(malformedReviewReply)),
  'the exact malformed Review version is preserved as an immutable archived receipt')
  assert.equal(feedbackInventory(malformedReview).items.find(item =>
    item.key === 'conversation:1003')?.automaticDisposition?.status, 'informational',
    'the same live comment ID now holds the current passing Review report; only its archived malformed version is adjudicated separately')


  // A genuine task response may arrive after the branch has advanced. It
  // stays in receipt history and cannot mutate the new HEAD's feedback digest.
  const staleTask = sourceSnapshot()
  const staleRequestKey = ensureRequest(staleTask, 'review', 1100)
  staleTask.head = 'c'.repeat(40)
  const staleFeedbackVersion = feedbackSourceInventory(staleTask).feedbackVersion
  staleTask.comments.push(comment([
    'REVIEW-PROVENANCE-v3', 'target: DenizOner/DogruAdres PR #1',
    'HEAD_SHA: ' + head, 'base_SHA: ' + base,
    'request_key: ' + staleRequestKey, 'verdict: PASS'
  ].join('\n'), 1101, afterRequest(staleTask, 'review', staleRequestKey)))
  assert.equal(feedbackSourceInventory(staleTask).feedbackVersion, staleFeedbackVersion,
    'a response to an authentic older HEAD task remains audit metadata after HEAD advances')
  assert.equal(currentReviewReport(staleTask), null,
    'an older task response cannot satisfy the current HEAD Review request')

  const malformedGap = good()
  const gapRequestKey = ensureRequest(malformedGap, 'gap', 1004)
  assert.equal(hasQualityRequest(malformedGap, 'gap', gapRequestKey), true,
    'the active GAP request must satisfy the exact CI/checkpoint/feedback binding: ' +
      JSON.stringify(gapStateDiagnostics(malformedGap).requestCandidates))
  const originalGap = latestGapComment(malformedGap)
  assert.ok(originalGap, 'the GAP stage must retain its single persistent report comment')
  const malformedGapReply = comment([
    'TASK-GAP-AUDIT-v4', 'target: DenizOner/DogruAdres PR #1',
    'HEAD_SHA: ' + head, 'base_SHA: ' + base,
    'request_key: ' + gapRequestKey, 'verdict: GAP PASS'
  ].join('\\n'), originalGap.id, afterRequest(malformedGap, 'gap', gapRequestKey))
  // GitHub PATCH preserves the report identity/author/creation time. Only its
  // body and updated_at change as the auditor repairs the same comment.
  malformedGapReply.created_at = originalGap.created_at ?? malformedGapReply.created_at
  malformedGapReply.user = originalGap.user
  malformedGapReply.author_association = originalGap.author_association
  const originalGapIndex = malformedGap.comments.findIndex(comment => comment.id === originalGap.id)
  malformedGap.comments[originalGapIndex] = malformedGapReply

  const gapFeedbackBeforeReply = feedbackSourceInventory(malformedGap).feedbackVersion
  assert.equal(feedbackSourceInventory(malformedGap).feedbackVersion, gapFeedbackBeforeReply,
    'a malformed response bound to an authentic GAP task must not self-invalidate its feedback key')
  assert.equal(currentGapReport(malformedGap)?.verdict, 'INVALID',
    'a malformed current-schema GAP reply after the active request cannot wedge the state machine')

  let malformedGapStatusIndex = malformedGap.comments.findIndex(comment =>
    parseQualityStatusComment(comment))
  let malformedGapTaskState = parseQualityRequestComment(
    malformedGap.comments[malformedGapStatusIndex])
  refreshQualityStatusRequest(malformedGap, 'gap', malformedGapTaskState)

  const correctedGap = gapFor(malformedGap, {}, malformedGapReply.id,
    nextReceiptTimestamp(malformedGap, 'gap'))
  const correctedGapData = parseGapReportV4(correctedGap)
  const correctedGapDispositions = [
    ...correctedGapData.feedbackDispositions,
    { key:'conversation:' + malformedGapReply.id, receipt_version:version(malformedGapReply),
      status:'not-a-defect', evidence:'The malformed task-bound receipt was inspected and replaced by this complete v4 report.' }
  ]
  correctedGap.body = correctedGap.body.split('\n')
    .map(line => line.startsWith('feedback_dispositions:')
      ? 'feedback_dispositions: ' + JSON.stringify(correctedGapDispositions) : line)
    .join('\n')
  correctedGap.created_at = malformedGapReply.created_at
  correctedGap.user = malformedGapReply.user
  correctedGap.author_association = malformedGapReply.author_association
  const malformedGapReplyIndex = malformedGap.comments.findIndex(comment =>
    comment.id === malformedGapReply.id)
  malformedGap.comments[malformedGapReplyIndex] = correctedGap
  // The edited GAP version can arrive before the next status PATCH has moved
  // its previous version from activeReceipts into the archived receipts array.
  const gapLedgerBeforePromotion = parseQualityRequestComment(
    malformedGap.comments[malformedGapStatusIndex])
  assert.equal(gapLedgerBeforePromotion.activeReceipts.gap?.version,
    version(malformedGapReply))
  assert.equal(gapLedgerBeforePromotion.auditReceipts.some(receipt =>
    receipt.version === version(malformedGapReply)), false)
  assert.equal(gapStateDiagnostics(malformedGap).valid, true,
    'GAP accepts an exact receipt_version while the prior version is still in activeReceipts')
  malformedGapTaskState = parseQualityRequestComment(
    malformedGap.comments[malformedGapStatusIndex])
  refreshQualityStatusRequest(malformedGap, 'gap', malformedGapTaskState)
  // Re-parse after adding the archived receipt_version disposition. The
  // pre-edit parsed object above intentionally does not contain that entry.
  const correctedGapFinalData = parseGapReportV4(correctedGap)
  assert.ok(correctedGapFinalData, 'the final in-place repaired GAP report remains parseable')
  const archivedDisposition = correctedGapFinalData.feedbackDispositions.find(entry =>
    entry.key === 'conversation:' + malformedGapReply.id &&
    entry.receipt_version === version(malformedGapReply))
  assert.equal(archivedDisposition?.status, 'not-a-defect')
  assert.equal(feedbackDispositionCoverage(malformedGap, correctedGapFinalData), true,
    'the current source-feedback version and archived malformed receipt_version are both covered independently')
  const missingArchivedDisposition = {
    ...correctedGapFinalData,
    feedbackDispositions:correctedGapFinalData.feedbackDispositions.filter(entry =>
      !(entry.key === 'conversation:' + malformedGapReply.id &&
        entry.receipt_version === version(malformedGapReply)))
  }
  // Disposition coverage validates entries that are present; the stage gate
  // owns completeness for every archived receipt. Remove the receipt_version
  // line from a fresh report body and verify the complete GAP state fails closed.
  const reportWithoutArchivedDisposition = {
    ...correctedGap,
    body:correctedGap.body.split('\n')
      .map(line => line.startsWith('feedback_dispositions:')
        ? 'feedback_dispositions: ' + JSON.stringify(missingArchivedDisposition.feedbackDispositions) : line)
      .join('\n')
  }
  const snapshotWithoutArchivedDisposition = {
    ...malformedGap,
    comments:malformedGap.comments.map(comment =>
      comment.id === correctedGap.id ? reportWithoutArchivedDisposition : comment)
  }
  const missingReceiptDiagnostics = gapStateDiagnostics(snapshotWithoutArchivedDisposition)
  assert.equal(missingReceiptDiagnostics.valid, false,
    'the complete GAP gate must reject an omitted archived task receipt disposition')
  assert.ok(missingReceiptDiagnostics.reasonCodes.includes('GAP_ARCHIVED_REPORT_UNRESOLVED'),
    'the omitted immutable version must be reported as an unresolved archived receipt')
  assert.equal(malformedGap.comments.filter(comment =>
    /^TASK-GAP-AUDIT-v4\b/.test(String(comment.body ?? ''))).length, 1,
  'the malformed GAP receipt is repaired in the same persistent report comment')
  assert.equal(correctedGap.id, malformedGapReply.id)
  const repairedGapDiagnostics = gapStateDiagnostics(malformedGap)
  assert.equal(repairedGapDiagnostics.valid, true,
    'a later valid GAP report may reconcile a malformed task-bound receipt by exact version: ' +
      JSON.stringify(repairedGapDiagnostics))
  const sameCommentReceiptVersions = repairedGapDiagnostics.reports.filter(report =>
    report.commentId === malformedGapReply.id)
  assert.equal(sameCommentReceiptVersions.length, 4,
    'the single patched comment retains every immutable version produced by the lifecycle fixture')
  assert.equal(new Set(sameCommentReceiptVersions.map(report => report.receiptVersion)).size, 4,
    'receipt history is deduplicated by immutable version, not comment ID')
  assert.equal(sameCommentReceiptVersions.filter(report => !report.archived).length, 1,
    'exactly one version remains the live GAP report')
  assert.equal(sameCommentReceiptVersions.filter(report =>
    report.archived && report.receiptVersion === version(malformedGapReply)).length, 1,
    'the malformed in-place task reply is retained exactly once as an archived receipt')
  assert.equal(sameCommentReceiptVersions.filter(report => report.archived).length, 3,
    'the two older valid revisions and malformed reply remain independently auditable')
  const currentGapReportDiagnostic = sameCommentReceiptVersions.find(report => !report.archived)
  assert.ok(currentGapReportDiagnostic,
    'the replacement GAP report remains the single live version for this comment ID')
  const archivedMalformedGap = currentGapReportDiagnostic.priorReceiptResolution?.items
    .find(item => item.receiptVersion === version(malformedGapReply))
  assert.deepEqual(
    archivedMalformedGap && {
      taskBoundReceipt:archivedMalformedGap.taskBoundReceipt,
      dispositionStatus:archivedMalformedGap.dispositionStatus,
      registryCovered:archivedMalformedGap.registryCovered
    },
    { taskBoundReceipt:true, dispositionStatus:'not-a-defect', registryCovered:true },
    'the archived malformed task reply is resolved by its immutable receipt_version, not the replacement comment version'
  )
  const currentGapInventory = feedbackInventory(malformedGap).items.filter(item =>
    item.key === 'conversation:' + malformedGapReply.id)
  assert.equal(currentGapInventory.length, 1,
    'the in-place report repair keeps one live feedback identity instead of duplicating the old receipt')
  assert.equal(currentGapInventory[0]?.automaticDisposition?.status, 'informational',
    'the current valid GAP PASS is an audit record; the archived malformed version is independently adjudicated by receipt_version')

})

test('a pre-task audit comment edited afterward cannot answer a new Review task', () => {
  const s = sourceSnapshot()
  const historical = review({}, 800, early)
  historical.created_at = early
  historical.updated_at = late
  s.comments.push(historical)
  const requestKey = ensureRequest(s, 'review', 801)
  const request = s.comments.map(parseQualityRequestComment)
    .find(meta => meta?.stage === 'review' && meta.requestKey === requestKey)
  assert.ok(request)
  assert.ok(Date.parse(historical.updated_at) < Date.parse(request.issuedAt))
  assert.ok(Date.parse(historical.created_at) < Date.parse(request.issuedAt))
  assert.equal(currentReviewReport(s), null,
    'updated_at cannot make a historical report appear to be a newly posted response')
})

test('audit reply ordering uses GitHub server timestamps rather than runner issuedAt', () => {
  const s = sourceSnapshot()
  const requestKey = ensureRequest(s, 'review', 805)
  const task = s.comments.map(parseQualityRequestComment)
    .find(meta => meta?.stage === 'review' && meta.requestKey === requestKey)
  assert.ok(task)
  const requestCommentRecord = s.comments.find(comment =>
    parseQualityRequestComment(comment)?.requestKey === requestKey)
  const originalTask = parseQualityRequestComment(requestCommentRecord)
  const serverCreatedAt = originalTask.requestPublishedAt
  assert.equal(serverCreatedAt, requestCommentRecord.created_at)
  const skewedIssuedAt = new Date(Date.parse(serverCreatedAt) + 60 * 60 * 1000).toISOString()
  const skewedTask = buildQualityRequestComment(s, 'review', {
    ...originalTask,
    issuedAt:skewedIssuedAt
  }, serverCreatedAt)
  const originalState = parseQualityStatusComment(requestCommentRecord)
  requestCommentRecord.body = buildQualityStatusComment(originalState, skewedTask)
  assert.equal(parseQualityRequestComment(requestCommentRecord).issuedAt, skewedIssuedAt)
  const responseAt = new Date(Date.parse(serverCreatedAt) + 1000).toISOString()
  const receipt = reviewFor(s, {
    verdict:'CHANGES REQUIRED',
    findings:'The independent review identified a blocker that must be addressed.'
  }, 806, responseAt)
  receipt.created_at = responseAt
  receipt.updated_at = responseAt
  s.comments.push(receipt)
  assert.equal(Date.parse(receipt.created_at) < Date.parse(skewedIssuedAt), true,
    'the synthetic runner clock is one hour ahead of the GitHub server comment clock')

  // A routine status refresh edits the same comment after the report was posted.
  // Its original GitHub publication timestamp must remain stable.
  const refreshed = refreshQualityStatusRequest(s, 'review',
    parseQualityRequestComment(requestCommentRecord))
  const liveStatus = s.comments.find(candidate => parseQualityStatusComment(candidate))
  assert.ok(Date.parse(liveStatus.updated_at) > Date.parse(receipt.updated_at))
  assert.equal(refreshed.requestPublishedAt, serverCreatedAt)
  assert.equal(parseQualityRequestComment(liveStatus).requestPublishedAt, serverCreatedAt)
  assert.equal(taskBoundAuditReply(receipt, s, 'review'), true)
  assert.equal(currentReviewReport(s)?.verdict, 'CHANGES REQUIRED',
    'the original publication time survives later edits to the shared status comment')
})

test('valid-schema Review and GAP reports with a wrong request key remain INVALID audit receipts without changing feedback identity', () => {
  const reviewSnapshot = sourceSnapshot()
  const activeReviewKey = ensureRequest(reviewSnapshot, 'review', 1901)
  const wrongReview = review({ request_key:'f'.repeat(64) }, 1902,
    afterRequest(reviewSnapshot, 'review', activeReviewKey))
  const reviewFeedbackBeforeReply = feedbackSourceInventory(reviewSnapshot).feedbackVersion
  reviewSnapshot.comments.push(wrongReview)
  assert.equal(feedbackSourceInventory(reviewSnapshot).feedbackVersion, reviewFeedbackBeforeReply,
    'a newly created wrong-key Review reply is an audit receipt, not new source feedback')
  const reviewResult = currentReviewReport(reviewSnapshot)
  assert.equal(reviewResult?.verdict, 'INVALID')
  assert.match(reviewResult.reason, /request_key/)

  // Persist the bad first body in the status ledger, then correct the same ID.
  let reviewStatusIndex = reviewSnapshot.comments.findIndex(comment => parseQualityStatusComment(comment))
  let reviewTaskState = parseQualityRequestComment(reviewSnapshot.comments[reviewStatusIndex])
  refreshQualityStatusRequest(reviewSnapshot, 'review', reviewTaskState)
  const correctedReview = reviewFor(reviewSnapshot, {}, wrongReview.id,
    nextReceiptTimestamp(reviewSnapshot, 'review'))
  const correctedReviewData = parseReviewV3(correctedReview)
  const correctedReviewDispositions = [
    ...correctedReviewData.feedbackDispositions,
    { key:'conversation:1902', receipt_version:version(wrongReview),
      status:'not-a-defect', evidence:'The exact wrong-key task receipt was archived and corrected in place under the same comment ID.' }
  ]
  correctedReview.body = correctedReview.body.split('\n')
    .map(line => line.startsWith('feedback_dispositions:')
      ? 'feedback_dispositions: ' + JSON.stringify(correctedReviewDispositions) : line)
    .join('\n')
  const wrongReviewIndex = reviewSnapshot.comments.findIndex(comment => comment.id === wrongReview.id)
  reviewSnapshot.comments[wrongReviewIndex] = correctedReview
  reviewTaskState = parseQualityRequestComment(reviewSnapshot.comments[reviewStatusIndex])
  refreshQualityStatusRequest(reviewSnapshot, 'review', reviewTaskState)
  assert.equal(reviewSnapshot.comments.filter(comment =>
    /^REVIEW-PROVENANCE-v3\b/.test(String(comment.body ?? ''))).length, 1)
  assert.equal(correctedReview.id, wrongReview.id)
  assert.equal(reviewStateDiagnostics(reviewSnapshot).valid, true,
    'the corrected Review PASS reconciles the wrong-key receipt by exact comment version')

  const gapSnapshot = good()
  // New human feedback invalidates Review, the learning checkpoint and GAP.
  // Re-run the stages in order rather than reusing the old checkpoint.
  const previousGapKey = qualityRequestKey(gapSnapshot, 'gap')
  gapSnapshot.comments.push(comment('A new human review note requires a fresh GAP audit.', 1903, late))
  assert.notEqual(qualityRequestKey(gapSnapshot, 'gap'), previousGapKey)
  appendReview(gapSnapshot, {}, nextReceiptTimestamp(gapSnapshot, 'review'))
  restampGap(gapSnapshot)
  const activeGapKey = ensureRequest(gapSnapshot, 'gap', 1905)
  assert.equal(currentGapReport(gapSnapshot)?.verdict, 'GAP PASS',
    'the fresh Review and learning handoff produces a new valid GAP task before testing its reply')
  const originalGap = latestGapComment(gapSnapshot)
  assert.ok(originalGap, 'the GAP stage must retain its single persistent report comment')
  const wrongGap = gap({ request_key:'e'.repeat(64) }, originalGap.id,
    afterRequest(gapSnapshot, 'gap', activeGapKey))
  // Model GitHub PATCH faithfully: comment identity, author and created_at
  // are immutable; only body/updated_at change when the report is edited.
  wrongGap.created_at = originalGap.created_at ?? wrongGap.created_at
  wrongGap.user = originalGap.user
  wrongGap.author_association = originalGap.author_association
  const originalGapIndex = gapSnapshot.comments.findIndex(comment => comment.id === originalGap.id)
  gapSnapshot.comments[originalGapIndex] = wrongGap
  const gapFeedbackBeforeReply = feedbackSourceInventory(gapSnapshot).feedbackVersion
  assert.equal(feedbackSourceInventory(gapSnapshot).feedbackVersion, gapFeedbackBeforeReply,
    'a newly created wrong-key GAP reply is an audit receipt, not new source feedback')
  const gapResult = currentGapReport(gapSnapshot)
  assert.equal(gapResult?.verdict, 'INVALID')
  assert.match(gapResult.reason, /request_key/)

  let gapStatusIndex = gapSnapshot.comments.findIndex(comment => parseQualityStatusComment(comment))
  let gapTaskState = parseQualityRequestComment(gapSnapshot.comments[gapStatusIndex])
  refreshQualityStatusRequest(gapSnapshot, 'gap', gapTaskState)
  const correctedGap = gapFor(gapSnapshot, {}, wrongGap.id,
    nextReceiptTimestamp(gapSnapshot, 'gap'))
  const correctedGapData = parseGapReportV4(correctedGap)
  const correctedGapDispositions = [
    ...correctedGapData.feedbackDispositions,
    { key:'conversation:' + wrongGap.id, receipt_version:version(wrongGap),
      status:'not-a-defect', evidence:'The exact wrong-key task receipt was archived and corrected in place under the same comment ID.' }
  ]
  correctedGap.body = correctedGap.body.split('\n')
    .map(line => line.startsWith('feedback_dispositions:')
      ? 'feedback_dispositions: ' + JSON.stringify(correctedGapDispositions) : line)
    .join('\n')
  correctedGap.created_at = wrongGap.created_at
  correctedGap.user = wrongGap.user
  correctedGap.author_association = wrongGap.author_association
  const wrongGapIndex = gapSnapshot.comments.findIndex(comment => comment.id === wrongGap.id)
  gapSnapshot.comments[wrongGapIndex] = correctedGap
  gapTaskState = parseQualityRequestComment(gapSnapshot.comments[gapStatusIndex])
  refreshQualityStatusRequest(gapSnapshot, 'gap', gapTaskState)
  assert.equal(gapSnapshot.comments.filter(comment =>
    /^TASK-GAP-AUDIT-v4\b/.test(String(comment.body ?? ''))).length, 1)
  assert.equal(correctedGap.id, wrongGap.id)
  assert.equal(gapStateDiagnostics(gapSnapshot).valid, true,
    'the corrected GAP PASS reconciles the wrong-key receipt by exact comment version: ' +
      JSON.stringify(gapStateDiagnostics(gapSnapshot)))

  const missingKeySnapshot = sourceSnapshot()
  const missingKeyRequest = ensureRequest(missingKeySnapshot, 'review', 1907)
  const missingKeyReply = comment([
    'REVIEW-PROVENANCE-v3', 'target: DenizOner/DogruAdres PR #1',
    'HEAD_SHA: ' + head, 'base_SHA: ' + base, 'verdict: PASS'
  ].join('\n'), 1908, afterRequest(missingKeySnapshot, 'review', missingKeyRequest))
  const missingKeyFeedbackVersion = feedbackSourceInventory(missingKeySnapshot).feedbackVersion
  missingKeySnapshot.comments.push(missingKeyReply)
  assert.equal(feedbackSourceInventory(missingKeySnapshot).feedbackVersion, missingKeyFeedbackVersion,
    'a schema-incomplete task reply remains an audit receipt and does not invalidate the request')
  assert.equal(currentReviewReport(missingKeySnapshot)?.verdict, 'INVALID',
    'a post-task report without request_key is visible as INVALID rather than silently ignored')
  let missingStatusIndex = missingKeySnapshot.comments.findIndex(comment => parseQualityStatusComment(comment))
  let missingTaskState = parseQualityRequestComment(missingKeySnapshot.comments[missingStatusIndex])
  refreshQualityStatusRequest(missingKeySnapshot, 'review', missingTaskState)
  const repairedMissingKey = reviewFor(missingKeySnapshot, {}, missingKeyReply.id,
    nextReceiptTimestamp(missingKeySnapshot, 'review'))
  const repairedData = parseReviewV3(repairedMissingKey)
  const repairedDispositions = [
    ...repairedData.feedbackDispositions,
    { key:'conversation:1908', receipt_version:version(missingKeyReply),
      status:'not-a-defect', evidence:'The exact schema-incomplete task receipt was archived and repaired in place under the same comment ID.' }
  ]
  repairedMissingKey.body = repairedMissingKey.body.split('\n')
    .map(line => line.startsWith('feedback_dispositions:')
      ? 'feedback_dispositions: ' + JSON.stringify(repairedDispositions) : line)
    .join('\n')
  const missingKeyIndex = missingKeySnapshot.comments.findIndex(comment => comment.id === missingKeyReply.id)
  missingKeySnapshot.comments[missingKeyIndex] = repairedMissingKey
  missingTaskState = parseQualityRequestComment(missingKeySnapshot.comments[missingStatusIndex])
  refreshQualityStatusRequest(missingKeySnapshot, 'review', missingTaskState)
  assert.equal(missingKeySnapshot.comments.filter(comment =>
    /^REVIEW-PROVENANCE-v3\b/.test(String(comment.body ?? ''))).length, 1)
  assert.equal(repairedMissingKey.id, missingKeyReply.id)
  assert.equal(reviewStateDiagnostics(missingKeySnapshot).valid, true,
    'a later valid Review PASS reconciles the schema-incomplete receipt by exact comment version')
})

test('Codex inline findings remain actionable feedback while status summaries stay out of the source digest', (t) => {
  reportTestContext(t, {
    initialState: { suite:'review-gate', evaluator:'canonical source-feedback inventory', externalServices:false },
    inputData: { scenario:'distinguish a Codex status summary from a substantive Codex inline review finding' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  const s = sourceSnapshot()
  const status = comment('<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {"code_review":{"has_unresolved_findings":false}} -->', 1801, late)
  status.user = { login:'chatgpt-codex-connector[bot]', type:'Bot', id:CODEX_REVIEW_BOT_ID }
  status.author_association = 'NONE'
  s.comments.push(status)
  const inline = comment('Potential authorization bypass: this path skips the membership check.', 1802, late)
  inline.user = { login:'chatgpt-codex-connector[bot]', type:'Bot', id:CODEX_REVIEW_BOT_ID }
  inline.author_association = 'NONE'
  s.inline.push(inline)
  const source = feedbackSourceInventory(s)
  assert.ok(!source.items.some(item => item.key === 'conversation:1801'))
  assert.ok(source.items.some(item => item.key === 'inline:1802'))
  const item = feedbackInventory(s).items.find(x => x.key === 'inline:1802')
  assert.equal(item.category, 'ACTIONABLE')
  assert.equal(item.automaticDisposition, undefined)
})

test('valid-schema reports with an incorrect request key after the active task are INVALID, not ignored', (t) => {
  reportTestContext(t, {
    initialState: { suite:'review-gate', evaluator:'current task/report identity binding', externalServices:false },
    inputData: { scenario:'a well-formed but stale-request Review/GAP report must not leave WAITING state indefinitely' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  const reviewSnapshot = sourceSnapshot()
  const activeReviewKey = ensureRequest(reviewSnapshot, 'review', 1901)
  assert.ok(activeReviewKey)
  const wrongReview = review({ request_key:'f'.repeat(64) }, 1902,
    afterRequest(reviewSnapshot, 'review', activeReviewKey))
  reviewSnapshot.comments.push(wrongReview)
  const reviewResult = currentReviewReport(reviewSnapshot)
  assert.equal(reviewResult?.verdict, 'INVALID')
  assert.match(reviewResult.reason, /request_key/)

  const gapSnapshot = good()
  const activeGapKey = ensureRequest(gapSnapshot, 'gap', 1903)
  assert.equal(hasQualityRequest(gapSnapshot, 'gap', activeGapKey), true)
  const gapReportId = latestGapComment(gapSnapshot)?.id
  const wrongGap = updateLatestGapComment(gapSnapshot, {
    request_key:'e'.repeat(64)
  }, afterRequest(gapSnapshot, 'gap', activeGapKey))
  assert.equal(wrongGap.id, gapReportId,
    'an incorrect request key is tested by editing the single live GAP report')
  assert.equal(gapSnapshot.comments.filter(c =>
    /^TASK-GAP-AUDIT-v\d+\b/.test(String(c.body ?? ''))).length, 1)
  const gapResult = currentGapReport(gapSnapshot)
  assert.equal(gapResult?.verdict, 'INVALID')
  assert.match(gapResult.reason, /request_key/)
})

test('canonical snapshot exposes the same feedbackVersion as its paired feedback inventory', () => {
  const s = snapshot()
  const payload = snapshotPayload(s)
  const inventory = feedbackInventory(s)
  assert.match(payload.feedbackVersion, /^[a-f0-9]{64}$/)
  assert.equal(payload.feedbackVersion, inventory.feedbackVersion)
  assert.equal(payload.pr, inventory.pr)
  assert.equal(payload.head, inventory.head)
  assert.equal(payload.base, inventory.base)
  assert.equal(payload.baseRef, inventory.baseRef)
  assert.equal(payload.main, inventory.main)
  assert.equal(payload.behind, inventory.behind)
  assert.equal(payload.state, inventory.state)
  assert.equal(payload.mergeable, inventory.mergeable)
  assert.equal(payload.draft, inventory.draft)
  assert.equal(payload.reviewFingerprint, reviewDiffFingerprint(s))
})

test('paired snapshot captures snapshot and feedback inventory from the same state', () => {
  const s = snapshot()
  const pair = snapshotEvidencePair(s)
  assert.equal(pair.snapshot.feedbackVersion, pair.inventory.feedbackVersion)
  assert.equal(pair.snapshot.pr, pair.inventory.pr)
  assert.equal(pair.snapshot.head, pair.inventory.head)
  assert.equal(pair.snapshot.base, pair.inventory.base)
  assert.deepEqual(pair.snapshot.ci, s.ci)
  assert.deepEqual(pair.inventory, feedbackInventory(s))
})
test('stage evaluation defers source-review and final GAP work until those stages', () => {
  const s = good()
  const preReview = evaluate(s, { requireLearning: false, requireReview: false, requireGap: false })
  assert.equal(preReview.reports, null)
  assert.equal(preReview.gapReports, null)
  assert.ok(!preReview.failures.includes('PR-READY-03'))
  assert.ok(!preReview.failures.includes('PR-GAP-01'))

  const preMerge = evaluate(s, { requireLearning: false, requireReview: true, requireGap: false })
  assert.ok(Array.isArray(preMerge.reports), 'the independent source review remains required after pre-review')
  assert.equal(preMerge.gapReports, null, 'final GAP is not evaluated before the final check stage')
  assert.deepEqual(evaluate(s).failures, [], 'the full merge evaluation still requires every gate')
})
test('all gates pass; no material learning and no proposal is legitimate', () => assert.deepEqual(evaluate(good()).failures, []))

test('material learning requires an observation-to-prevention chain', () => {
  const s = snapshot()
  const material = { ...analyzed(s), outcome: 'new-lesson', disposition: 'existing-proposal',
    summary: 'Migration fixtures must reproduce the historical production migration order.',
    observation: 'The fixture inserted target rows only after the backfill migration had already run.',
    causeStatus: 'verified',
    cause: 'The test setup skipped earlier schema and data states that production migrations encounter.',
    controlGap: 'The migration test did not exercise ordered legacy transformations before applying the repair.',
    action: 'Rebuilt the PG16 fixture to execute legacy schema, writes, migrations and repair in sequence.',
    prevention: 'Keep historical-order PG16 regression cases in the required migration acceptance suite.',
    verificationStatus: 'verified',
    verification: 'All historical-order PG16 cases passed in the exact PR CI run.',
    search: 'Searched migration testing rules and prior migration PRs; linked the existing historical-order proposal.',
    mechanism: 'historical-migration-order', proposal: 'Use the existing migration historical-order test requirement.' }
  const record = makeRecord(s, material, 'interim')
  assert.equal(record.outcome, 'new-lesson')
  assert.equal(record.causeStatus, 'verified')
  assert.equal(record.verificationStatus, 'verified')
  for (const field of ['observation', 'cause', 'controlGap', 'action', 'prevention', 'verification'])
    assert.throws(() => makeRecord(s, { ...material, [field]: 'N/A' }, 'interim'), /Invalid learning input/)
  assert.throws(() => makeRecord(s, { ...material, causeStatus: 'unverified' }, 'interim'), /Invalid learning input/)
  assert.throws(() => makeRecord(s, { ...material, verificationStatus: 'unknown' }, 'interim'), /Invalid learning input/)
  assert.throws(() => makeRecord(s, { ...material, outcome: 'prevention-verified', verificationStatus: 'partially-verified' }, 'interim'), /Invalid learning input/)
})

test('no-material-learning requires a reason and no proposal disposition', () => {
  const s = snapshot(), payload = analyzed(s)
  assert.throws(() => makeRecord(s, { ...payload, rationale: 'No reason.' }, 'interim'), /Invalid learning input/)
  assert.throws(() => makeRecord(s, { ...payload, disposition: 'existing-proposal', mechanism: 'existing-mechanism', proposal: 'Existing proposal reference.' }, 'interim'), /Invalid learning input/)
  assert.doesNotThrow(() => makeRecord(s, { ...payload, schema: 'da-learning-checkpoint-v1' }, 'interim'))
  assert.doesNotThrow(() => makeRecord(s, { ...payload, schema: 'da-learning-checkpoint' }, 'interim'))
  assert.throws(() => makeRecord(s, { ...payload, schema: 'other-schema' }, 'interim'), /Invalid learning input/)
})

test('final learning precedes GAP and GAP binds the exact checkpoint digest', () => {
  const s = snapshot()
  s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final'))
  const boundEvidence = analysisContext(s).evidenceVersion
  const checkpointVersion = learningCheckpointVersion(s.body)
  assert.ok(checkpointVersion)
  restampGap(s)
  assert.equal(analysisContext(s).evidenceVersion, boundEvidence)
  const report = parseGapReportV4(latestGapComment(s))
  assert.equal(report.learning_checkpoint, 'VERIFIED')
  assert.equal(report.learning_checkpoint_version, checkpointVersion)
  assert.deepEqual(evaluate(s).failures, [])
  const changed = readSlot(s.body).value
  s.body = writeSlot(s.body, { ...changed, summary: changed.summary + ' Updated after audit.' })
  blocked(s, 'PR-GAP-01')
})
test('absence of Codex never blocks; unresolved Codex findings stay adverse inventory feedback', () => {
  const s = good() // snapshot carries review()+gap() and no Codex comment at all
  assert.deepEqual(evaluate(s).failures, [])
  const withFindings = good()
  withFindings.comments.push({ ...codex({ has_any_findings: true, has_unresolved_findings: true }), id: 7 })
  restampGap(withFindings)
  // evaluate() no longer has a Codex gate; the finding must be dispositioned as feedback.
  assert.deepEqual(evaluate(withFindings, { requireLearning: false }).failures, [])
  const inv = feedbackInventory(withFindings)
  const codexItem = inv.items.find(i => i.key === 'conversation:7')
  assert.equal(codexItem.adverse, false)
  assert.equal(codexItem.category, 'INFORMATIONAL')
  assert.equal(codexItem.automaticDisposition.status, 'informational')
  assert.deepEqual(evaluateStage(withFindings, 'pre-review', assessmentFor(withFindings)).failures, [])
})

test('final GAP: valid GAP PASS is required on exact HEAD/base', () => {
  assert.notEqual(parseGapReportV4(gap()), null)
  const legacyGap = gapV3()
  legacyGap.body = legacyGap.body.split('\n').filter(line => !line.startsWith('learning_checkpoint:') && !line.startsWith('learning_checkpoint_version:')).join('\n')
  const legacyParsed = parseGapReportV3(legacyGap)
  assert.equal(legacyParsed.learning_checkpoint, 'INCOMPLETE')
  assert.equal(legacyParsed.learning_checkpoint_version, 'NONE')
  assert.equal(parseGapReport(gap()), null)
  assert.equal(parseGapReportV2({ ...gap(), author_association: 'NONE' }), null)
  assert.deepEqual(evaluate(good()).failures, [])
  for (const bad of [
    gap({ verdict: 'GAP FINDINGS', findings: 'Missing journey' }),
    gap({ verdict: 'GAP BLOCKED', required_proof: 'INCOMPLETE' }),
    gap({ HEAD_SHA: base }), gap({ base_SHA: head }), gap({ target: 'DenizOner/DogruAdres PR #2' }),
    gap({ required_proof: 'INCOMPLETE' }), gap({ findings: 'Open defect' }),
    gap({ independence: 'UNVERIFIED' }), gap({ read_only: 'false' }),
    gap({ writer_session_ids: 'UNVERIFIED' }), gap({ reviewer_session_id: 'UNKNOWN' }),
    gap({ feedbackVersion: '0'.repeat(64) }), gap({ ciEvidenceFingerprint: '0'.repeat(64) }),
    { ...gap(), author_association: 'NONE' },
    comment('TASK-GAP-AUDIT-v2\ntarget: malformed', 2, done)
  ]) {
    const s = good(); s.comments = [review(), bad, requestComment(sourceSnapshot(), 'review', 101)]
    blocked(s, 'PR-GAP-01')
  }
  const noGap = good(); noGap.comments = []
  noGap.comments.push(reviewFor(noGap))
  blocked(noGap, 'PR-GAP-01')
})

test('feedback and GAP fingerprints evaluate without recursive inventory calls', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "feedback and GAP fingerprints evaluate without recursive inventory calls", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = good()
  const gapVersion = gapFeedbackVersion(s)
  assert.match(gapVersion, /^[a-f0-9]{64}$/)
  const inventory = feedbackInventory(s)
  assert.match(inventory.feedbackVersion, /^[a-f0-9]{64}$/)
  assert.equal(gapFeedbackVersion(s), gapVersion,
    'GAP receipts and learning-slot changes must not self-invalidate the feedback fingerprint')
  const gapReceipt = inventory.items.find(item => item.key === 'conversation:' + latestGapComment(s).id)
  assert.equal(gapReceipt.category, 'AUDIT_RECORD')
  assert.equal(gapReceipt.automaticDisposition.status, 'informational')
})

test('GAP v2 bindings: feedback or CI change invalidates, posting GAP does not', () => {
  const s0 = snapshot()
  const fv0 = gapFeedbackVersion(s0), ci0 = ciEvidenceFingerprint(s0.ci)
  // A report-shaped comment without a published GAP task is ordinary source
  // feedback. It cannot authenticate itself by merely resembling an audit report.
  assert.notEqual(gapFeedbackVersion({ ...s0, comments: [...s0.comments, gap()] }), fv0)
  // New ordinary feedback changes feedbackVersion.
  const withComment = { ...s0, comments: [...s0.comments, comment('New finding', 31, late)] }
  assert.notEqual(gapFeedbackVersion(withComment), fv0)
  // CI progress alone (new pending check) changes CI fingerprint but not feedback.
  assert.equal(gapFeedbackVersion({ ...s0, ci: { ...s0.ci, checks: [...s0.ci.checks, { id: 99, app: 1, name: 'extra', status: 'in_progress', conclusion: null, started: late, completed: null }] } }), fv0)
  assert.notEqual(ciEvidenceFingerprint({ ...s0.ci, checks: [...s0.ci.checks, { id: 99, app: 1, name: 'extra', status: 'in_progress', conclusion: null, started: late, completed: null }] }), ci0)
  // Settled-CI requirement: pending check blocks GAP acceptance even with matching fingerprints.
  const pending = good()
  pending.ci = { ...pending.ci, checks: [...pending.ci.checks, { id: 99, app: 1, name: 'extra', status: 'in_progress', conclusion: null, started: late, completed: null }] }
  pending.comments.push(gapFor(pending, {}, 108, late))
  blocked(pending, 'PR-GAP-01')
  // Feedback change after GAP invalidates it.
  const drifted = good()
  drifted.comments.push(comment('Late feedback', 32, late))
  blocked(drifted, 'PR-GAP-01')
})

test('freshness App status is excluded from CI fingerprint but required from the configured publisher', () => {
  const ci = structuredClone(snapshot().ci)
  const context = 'PR Feedback Gate — Live Freshness'
  const appId = 7654321
  const appSlug = 'dogruadres-pr-gate'
  ci.requiredContexts.push(context)
  ci.requiredCheckPublishers.push({ context, integration_id: appId })
  ci.statuses.push({
    id: 98765, context, state: 'pending', updated: late,
    creatorType: 'Bot', creatorLogin: appSlug + '[bot]'
  })
  const previousId = process.env.PR_GATE_APP_ID
  const previousSlug = process.env.PR_GATE_APP_SLUG
  try {
    process.env.PR_GATE_APP_ID = String(appId)
    process.env.PR_GATE_APP_SLUG = appSlug
    assert.equal(ciSettled(ci), true, 'the App pending status is the expected in-progress preflight state')
    const fingerprint = ciEvidenceFingerprint(ci)

    const completed = structuredClone(ci)
    const freshness = completed.statuses.find(x => x.context === context)
    freshness.state = 'success'
    freshness.updated = new Date(Date.parse(late) + 1000).toISOString()
    assert.equal(ciEvidenceFingerprint(completed), fingerprint,
      'pending-to-success freshness transition must not change the CI fingerprint it gates')

    process.env.PR_GATE_APP_ID = String(appId + 1)
    assert.equal(ciSettled(ci), false, 'ruleset expected publisher ID must match the configured App')

    process.env.PR_GATE_APP_ID = String(appId)
    process.env.PR_GATE_APP_SLUG = 'another-app'
    assert.equal(ciSettled(ci), false, 'same context from a different bot cannot satisfy freshness')

    process.env.PR_GATE_APP_SLUG = appSlug
    const missing = structuredClone(ci)
    missing.statuses = missing.statuses.filter(x => x.context !== context)
    assert.equal(ciSettled(missing), false, 'required freshness status must exist')
  } finally {
    if (previousId === undefined) delete process.env.PR_GATE_APP_ID
    else process.env.PR_GATE_APP_ID = previousId
    if (previousSlug === undefined) delete process.env.PR_GATE_APP_SLUG
    else process.env.PR_GATE_APP_SLUG = previousSlug
  }
})

test('Review requires exact-HEAD success from every browser and document-validation producer', (t) => {
  reportTestContext(t, {
    initialState:{ suite:'review-gate', evaluator:'exact-HEAD CI evidence contract', externalServices:false },
    inputData:{ scenario:'Draft B22 aggregate success cannot replace the three post-Ready producer checks', fixture:'ciFixture() with missing, pending, failed, stale and invalid planner variants' },
    intermediateGateResults:[],
    expected:{ draftAggregateOnly:'pre-Ready only', fullProducerEvidence:'required for independent Review' },
    actual:{ status:'RUNNING' }
  })
  const complete = ciFixture()
  assert.equal(ciSettled(complete), true)

  const producerNames = [
    'Chrome Core — Store, Buyer, Seller & Document Scanner',
    'B22 Audit Lease & Native Worker Recovery — isolated PG16',
    'B22 Chrome — Vehicle, Admin SMTP & Verification'
  ]
  const draftAggregateOnly = structuredClone(complete)
  draftAggregateOnly.checks = draftAggregateOnly.checks.filter(x => !producerNames.includes(x.name))
  assert.equal(ciSettled(draftAggregateOnly), false,
    'the aggregate success cannot stand in for Draft-skipped browser/scanner producers')
  assert.equal(ciSettled(draftAggregateOnly, { requireB22Producers:false }), true,
    'only the pre-Ready transition may use the separately evaluated source-ready CI set')

  const pendingProducer = structuredClone(complete)
  pendingProducer.checks.find(x => x.name === producerNames[0]).status = 'in_progress'
  assert.equal(ciSettled(pendingProducer), false, 'an active B22 producer is not settled evidence')

  const failedProducer = structuredClone(complete)
  failedProducer.checks.find(x => x.name === producerNames[1]).conclusion = 'failure'
  assert.equal(ciSettled(failedProducer), false, 'a failed B22 producer blocks the independent-review handoff')

  const staleProducer = structuredClone(complete)
  staleProducer.checks.find(x => x.name === producerNames[2]).headSha = 'f'.repeat(40)
  assert.equal(ciSettled(staleProducer), false, 'producer evidence from another HEAD cannot be reused')

  const notApplicable = structuredClone(draftAggregateOnly)
  notApplicable.plan.jobs.b22_browser.decision = 'NOT_APPLICABLE'
  assert.equal(ciSettled(notApplicable), true, 'a trusted planner NOT_APPLICABLE result does not require B22 producers')

  const reused = structuredClone(complete)
  reused.plan.jobs.b22_browser.decision = 'REUSED'
  assert.equal(ciSettled(reused), false, 'B22 aggregate success cannot be reused as producer proof')
  assert.equal(ciSettled(reused, { requireB22Producers:false }), false,
    'the pre-Ready path must also reject the disabled B22 reuse disposition')

  const unknownDecision = structuredClone(draftAggregateOnly)
  unknownDecision.plan.jobs.b22_browser.decision = 'UNKNOWN'
  assert.equal(ciSettled(unknownDecision, { requireB22Producers:false }), false,
    'an unknown B22 planner disposition must not authorize the Ready transition')
})

test('GAP v2 CI evidence fingerprint binds check/run/job identities and planner dispositions', () => {
  const s0 = snapshot(), ci0 = ciEvidenceFingerprint(s0.ci)
  assert.equal(ciSettled(s0.ci), true)
  assert.equal(ciEvidenceFingerprint(structuredClone(s0.ci)), ci0, 'settled unchanged evidence stays reusable')
  const apiContext = 'API backend build — test configuration'
  const variants = {
    checkId: ci => { ci.checks[0].id = 999 },
    runId: ci => { ci.runs[0].id = 999 },
    runAttempt: ci => { ci.runs[0].attempt = 2 },
    headSha: ci => { ci.headSha = 'c'.repeat(40); ci.plan.headSha = 'c'.repeat(40) },
    targetJob: ci => { ci.checks.find(x => x.name === apiContext).detailsUrl = 'https://github.com/DenizOner/DogruAdres/actions/runs/500/job/999' },
    workflowPath: ci => { ci.runs[0].workflowPath = '.github/workflows/other.yml' },
    disposition: ci => { ci.plan.jobs.api_build.decision = 'NOT_APPLICABLE' },
    requiredPublisher: ci => { ci.checks.find(x => x.name === RULESET_REQUIRED_CHECKS[0].context).app = 255 }
  }
  for (const [label, mutate] of Object.entries(variants)) {
    const ci = structuredClone(s0.ci); mutate(ci)
    assert.notEqual(ciEvidenceFingerprint(ci), ci0, label)
  }
  // RUN / REUSED / NOT_APPLICABLE dispositions are pairwise distinguishable.
  const reusedCi = structuredClone(s0.ci)
  reusedCi.plan.jobs.api_build = { ...reusedCi.plan.jobs.api_build, decision: 'REUSED',
    proofRunId: '555', proofAttempt: 2, proofWorkflowId: FOUNDATION_WORKFLOW_ID,
    proofWorkflowPath: FOUNDATION_WORKFLOW_PATH, proofHeadSha: head, proofJobId: 4242,
    proofJobName: apiContext, proofCheckRunId: 4242 }
  const naCi = structuredClone(s0.ci)
  naCi.plan.jobs.api_build.decision = 'NOT_APPLICABLE'
  const fingerprints = new Set([ci0, ciEvidenceFingerprint(reusedCi), ciEvidenceFingerprint(naCi)])
  assert.equal(fingerprints.size, 3)
  // A skipped required check settles only with matching planner evidence.
  const skipped = structuredClone(s0.ci)
  skipped.checks.find(x => x.name === apiContext).conclusion = 'skipped'
  assert.equal(ciSettled(skipped), false)
  const skippedNa = structuredClone(skipped)
  skippedNa.plan.jobs.api_build.decision = 'NOT_APPLICABLE'
  assert.equal(ciSettled(skippedNa), true)
  const skippedReused = structuredClone(skipped)
  skippedReused.plan.jobs.api_build = { ...skippedReused.plan.jobs.api_build, decision: 'REUSED',
    proofRunId: '555', proofAttempt: 2, proofWorkflowId: FOUNDATION_WORKFLOW_ID,
    proofWorkflowPath: FOUNDATION_WORKFLOW_PATH, proofHeadSha: head, proofJobId: 4242,
    proofJobName: apiContext, proofCheckRunId: 4242 }
  assert.equal(ciSettled(skippedReused), false, 'REUSED without independent re-verification blocks')
  skippedReused.proofVerifications[apiContext] = { verified: true, runId: 555, attempt: 2,
    workflowId: FOUNDATION_WORKFLOW_ID, workflowPath: FOUNDATION_WORKFLOW_PATH, headSha: head, jobId: 4242,
    jobName: apiContext, checkRunId: 4242, status: 'completed', conclusion: 'success' }
  assert.equal(ciSettled(skippedReused), true)
  const tamperedProof = structuredClone(skippedReused)
  tamperedProof.proofVerifications[apiContext].jobId = 9999
  assert.equal(ciSettled(tamperedProof), false)
  const malformedProof = structuredClone(skippedReused)
  delete malformedProof.plan.jobs.api_build.proofJobId
  malformedProof.proofVerifications[apiContext].jobId = null
  assert.equal(ciSettled(malformedProof), false)
  // Missing required check, duplicate identity, missing plan artifact block.
  const missing = structuredClone(s0.ci)
  missing.checks = missing.checks.filter(x => x.name !== apiContext)
  assert.equal(ciSettled(missing), false)
  const duplicate = structuredClone(s0.ci)
  duplicate.checks.push({ ...duplicate.checks[0] })
  assert.equal(ciSettled(duplicate), false)
  const noPlan = structuredClone(s0.ci); noPlan.plan = null
  assert.equal(ciSettled(noPlan), false)
  const noContexts = structuredClone(s0.ci); noContexts.requiredContexts = null
  assert.equal(ciSettled(noContexts), false)
  const noPublisherMetadata = structuredClone(s0.ci); noPublisherMetadata.requiredCheckPublishers = null
  assert.equal(ciSettled(noPublisherMetadata), false)
  const wrongPublisher = structuredClone(s0.ci)
  const pinnedPublisher = wrongPublisher.requiredCheckPublishers.find(x => x.context === apiContext)
  assert.ok(pinnedPublisher)
  pinnedPublisher.integration_id = 255
  assert.equal(ciSettled(wrongPublisher), false,
    'the observed check-run App must match the publisher pinned in the ruleset evidence')
  const wrongContextPublisher = structuredClone(s0.ci)
  wrongContextPublisher.requiredCheckPublishers.push({ context: 'codecov/patch', integration_id: 15368 })
  assert.equal(ciSettled(wrongContextPublisher), false, 'an extra non-ruleset publisher cannot masquerade as a protected context')
  // Skipped required check without planner justification blocks the GAP gate itself.
  const s = good()
  s.ci.checks.find(x => x.name === apiContext).conclusion = 'skipped'
  restampGap(s)
  blocked(s, 'PR-GAP-01')
  s.ci.plan.jobs.api_build.decision = 'NOT_APPLICABLE'
  restampGap(s)
  assert.deepEqual(evaluate(s, { requireLearning: false }).failures, [],
    JSON.stringify(gapStateDiagnostics(s), null, 2))
})

function publisherFixture() {
  const workflowRef = 'DenizOner/DogruAdres/.github/workflows/pr-feedback-preflight.yml@refs/heads/main'
  return {
    manifest: {
      schema: 'PR-FEEDBACK-PREFLIGHT-v1', pr: 861, stage: 'check',
      repository: 'DenizOner/DogruAdres', actor: 'DenizOner',
      triggeringActor: 'DenizOner', eventName: 'workflow_dispatch',
      ref: 'refs/heads/main', workflow: 'PR Feedback Preflight', workflowRef,
      workflowSha: 'c'.repeat(40), checkoutSha: 'c'.repeat(40), runId: 1234, runAttempt: 2
    },
    assessment: { pr: 861, head, base, feedbackVersion: 'd'.repeat(64), mode: 'normal', dispositions: [] },
    repository: 'DenizOner/DogruAdres', owner: 'DenizOner', actor: 'DenizOner',
    triggeringActor: 'DenizOner', eventName: 'workflow_dispatch',
    ref: 'refs/heads/main', workflow: 'PR Feedback Preflight', workflowRef,
    workflowSha: 'c'.repeat(40), checkoutSha: 'c'.repeat(40), runId: 1234, runAttempt: 2, defaultBranch: 'main'
  }
}

test('accepts only complete final owner dispatch from protected main', () => {
  const result = validateDispatchEnvelope(publisherFixture())
  assert.equal(result.pr, 861)
  assert.equal(result.head, head)
  assert.equal(result.base, base)
})

test('rejects untrusted actor, source ref, workflow, run identity and malformed assessment', () => {
  const mutations = [
    x => { x.actor = 'contributor' },
    x => { x.triggeringActor = 'contributor' },
    x => { x.ref = 'refs/heads/contributor' },
    x => { x.workflowRef = 'DenizOner/DogruAdres/.github/workflows/evil.yml@refs/heads/main' },
    x => { x.manifest.workflowSha = 'not-a-sha' },
    x => { x.checkoutSha = 'e'.repeat(40) },
    x => { x.manifest.checkoutSha = 'f'.repeat(40) },
    x => { x.runId = 999 },
    x => { x.repository = 'attacker/repo' },
    x => { x.assessment.feedbackVersion = 'not-a-hash' },
    x => { x.assessment.mode = 'reconcile' }
  ]
  for (const mutate of mutations) {
    const input = publisherFixture()
    mutate(input)
    assert.throws(() => validateDispatchEnvelope(input))
  }
})

test('does not publish intermediate stages', () => {
  const input = publisherFixture()
  input.manifest.stage = 'pre-review'
  assert.throws(() => validateDispatchEnvelope(input))
})

test('builds a completed source-HEAD check with pinned Actions publisher identity', () => {
  const payload = buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head, conclusion: 'success',
    runId: 1234, runAttempt: 2, summary: 'verified'
  })
  assert.equal(payload.name, PR_FEEDBACK_GATE_CONTEXT)
  assert.equal(payload.head_sha, head)
  assert.equal(payload.status, 'completed')
  assert.equal(payload.conclusion, 'success')
  assert.equal(payload.external_id, '1234:2:pr-861:' + head)
  assert.ok(payload.output.summary.includes('verified'))
  assert.equal(PR_FEEDBACK_GATE_APP_ID, 15368)
  assert.throws(() => buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head,
    conclusion: 'neutral', runId: 1234, runAttempt: 2, summary: ''
  }))
})


test('aggregate PR feedback gate is publisher-pinned but excluded from its own CI fingerprint', () => {
  const ci = structuredClone(snapshot().ci)
  const fingerprint = ciEvidenceFingerprint(ci)
  assert.ok(ci.requiredContexts.includes(PR_FEEDBACK_GATE_CONTEXT),
    'the self gate is part of the exact active branch-ruleset context set')
  assert.ok(ci.requiredCheckPublishers.some(x =>
    x.context === PR_FEEDBACK_GATE_CONTEXT && x.integration_id === PR_FEEDBACK_GATE_APP_ID),
    'the self gate publisher is pinned to the expected GitHub App')
  assert.equal(ciSettled(ci), true, 'the derived check-run is not required as an input to itself')

  const failedSelfCheck = structuredClone(ci)
  failedSelfCheck.checks.push({
    id: 9999, app: PR_FEEDBACK_GATE_APP_ID, appSlug: 'github-actions',
    name: PR_FEEDBACK_GATE_CONTEXT, status: 'completed', conclusion: 'failure',
    started: late, completed: late, headSha: head, externalId: 'derived-gate-failure',
    checkSuiteId: 9999, detailsUrl: 'https://github.com/DenizOner/DogruAdres/actions/runs/999/job/999'
  })
  assert.equal(ciEvidenceFingerprint(failedSelfCheck), fingerprint, 'derived result must not invalidate its own evidence binding')
  assert.equal(ciSettled(failedSelfCheck), true, 'a failed prior derived result must be replaceable by a newly evaluated gate')

  const wrongPublisher = structuredClone(ci)
  wrongPublisher.requiredCheckPublishers.find(x => x.context === PR_FEEDBACK_GATE_CONTEXT).integration_id = 254
  assert.equal(ciSettled(wrongPublisher), false, 'a different publisher cannot own the aggregate required context')
  const unknownPublisher = structuredClone(ci)
  unknownPublisher.requiredCheckPublishers.find(x => x.context === PR_FEEDBACK_GATE_CONTEXT).integration_id = null
  assert.equal(ciSettled(unknownPublisher), false, 'the aggregate gate requires a pinned Actions publisher')
})

test('planner artifact zip reader handles stored and deflate entries, fails closed on garbage', () => {
  const text = JSON.stringify(planFixture())
  assert.equal(unzipEntryText(makeZip('ci-impact-plan.json', text, 0), 'ci-impact-plan.json'), text)
  assert.equal(unzipEntryText(makeZip('ci-impact-plan.json', text, 8), 'ci-impact-plan.json'), text)
  assert.equal(unzipEntryText(Buffer.from('not a zip'), 'ci-impact-plan.json'), null)
  assert.equal(unzipEntryText(makeZip('other.json', text), 'ci-impact-plan.json'), null)
})

test('review applicability: unrelated main delta reuses, relevant delta requires targeted review', () => {
  const prior = { head, author: 'maintainer', prFilesFingerprint: reviewDiffFingerprint({ prFiles: [] }) }
  const cur = (mainDeltaFiles, extra = {}) => ({ head, author: 'maintainer',
    prFilesFingerprint: prior.prFilesFingerprint, prFiles: [], mainDeltaFiles, ...extra })
  assert.equal(assessReviewApplicability(prior, cur([])).reuse, true)
  assert.equal(assessReviewApplicability(prior, cur([{ filename: 'docs/notes.md' }])).reuse, true)
  const api = assessReviewApplicability(prior, cur([{ filename: 'packages/api/src/modules/dogruadres-access/service.ts' }]))
  assert.equal(api.reuse, false); assert.ok(api.scope.includes('api-src'))
  assert.equal(assessReviewApplicability(prior, cur([{ filename: 'bun.lock' }])).reuse, false)
  assert.equal(assessReviewApplicability(prior, cur([{ filename: 'mystery/file.bin' }])).reuse, false)
  assert.equal(assessReviewApplicability(prior, { ...cur([]), head: base }).reuse, false)
  assert.equal(assessReviewApplicability(prior, { ...cur([]), prFilesFingerprint: '0'.repeat(64) }).reuse, false)
  assert.equal(assessReviewApplicability(prior, cur(undefined)).reuse, false)
  assert.equal(assessReviewApplicability(prior, { ...cur([]), prFiles: [{ filename: 'packages/api/src/a.ts' }],
    mainDeltaFiles: [{ filename: 'packages/api/src/a.ts' }] }).reuse, false)
})

test('review fingerprint is canonical across REST file ordering and binds path, status, blob SHA and rename identity', () => {
  const files = [
    { filename: 'src/b.ts', status: 'modified', sha: 'b'.repeat(40) },
    { filename: 'src/a.ts', status: 'renamed', sha: 'a'.repeat(40), previous_filename: 'src/old-a.ts' }
  ]
  const expected = 'c76e791b18b311a92388a0e17a990f7f6c74e0bc5ad0ff339dbf3d8255b9905b'
  assert.equal(reviewDiffFingerprint({ prFiles: files }), expected)
  assert.equal(reviewDiffFingerprint({ prFiles: [...files].reverse() }), expected)
  assert.notEqual(reviewDiffFingerprint({ prFiles: files.map(f => f.filename === 'src/a.ts' ? { ...f, sha: 'c'.repeat(40) } : f) }), expected)
  assert.notEqual(reviewDiffFingerprint({ prFiles: files.map(f => f.filename === 'src/a.ts' ? { ...f, previous_filename: 'src/other-a.ts' } : f) }), expected)
  assert.notEqual(reviewDiffFingerprint({ prFiles: files.map(f => f.filename === 'src/a.ts' ? { ...f, status: 'modified' } : f) }), expected)
})

test('REST user.type is the trusted review-author contract; author.login-only CLI projection fails closed', () => {
  const restComment = reviewV2()
  assert.equal(parseReviewV2(restComment).verdict, 'PASS')
  const authorOnlyProjection = { ...restComment, user: undefined, author: { login: 'maintainer' } }
  assert.equal(parseReviewV2(authorOnlyProjection), null)
  const botComment = { ...restComment, user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } }
  assert.equal(parseReviewV2(botComment), null)
})

test('PR-READY-03 explains fingerprint mismatch and accepts a later exact-version reconciliation', () => {
  const s = good()
  s.prFiles = [{ filename: 'src/example.ts', status: 'modified', sha: 'd'.repeat(40) }]
  const expected = reviewDiffFingerprint(s)
  // The stale and corrected reports are two immutable versions of one live
  // Review comment; the previous version is carried by the status ledger.
  const stale = appendReview(s, { reviewFingerprint: '0'.repeat(64) }, done)

  const blockedState = reviewStateDiagnostics(s)
  assert.equal(blockedState.valid, false)
  assert.ok(blockedState.reasonCodes.includes('REVIEW_FINGERPRINT_MISMATCH'))
  assert.equal(blockedState.expectedFingerprint, expected)
  assert.equal(blockedState.reports.find(r => r.commentId === stale.id).reportedFingerprint, '0'.repeat(64))
  assert.equal(blockedState.reports.find(r => r.commentId === stale.id).fingerprintMatches, false)
  blocked(s, 'PR-READY-03')

  const corrected = appendReview(s, { reviewFingerprint: expected }, late)
  assert.equal(corrected.id, stale.id)
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v\d+\b/.test(String(c.body ?? ''))).length, 1)
  const acceptedState = reviewStateDiagnostics(s)
  assert.equal(acceptedState.valid, true)
  assert.deepEqual(acceptedState.reasonCodes, [])
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-READY-03'))
  const ledger = parseQualityRequestComment(s.comments.find(parseQualityStatusComment))
  assert.ok(ledger.auditReceipts.some(receipt =>
    receipt.stage === 'review' && receipt.report?.reviewFingerprint === '0'.repeat(64)),
    'the stale immutable report version remains in the status ledger after correction')
})

test('adverse GAP reports require later resolving GAP PASS; losing the exact resolution invalidates it', () => {
  const s = good()
  const adverse = updateLatestGapComment(s, {
    verdict:'GAP FINDINGS', findings:'Missing journey'
  }, '2026-01-01T00:02:00Z')
  blocked(s, 'PR-GAP-01')

  const resolver = updateLatestGapComment(s, {
    finding_registry: JSON.stringify([{ id:'GAP-FIXTURE',
      fingerprint:findingFingerprint({ id:'GAP-FIXTURE', severity:'P2', summary:'Fixture GAP finding that requires tracked resolution.' }),
      status:'RESOLVED', severity:'P2',
      summary:'Fixture GAP finding that requires tracked resolution.',
      resolutionEvidence:['B22 browser acceptance: journey now succeeds',
        'packages/api/src/example.test.ts: regression test passes'] }])
  }, '2026-01-01T00:03:00Z')
  assert.equal(resolver.id, adverse.id,
    'GAP corrections edit the existing GAP report; they do not create another live report comment')
  assert.equal(s.comments.filter(c => /^TASK-GAP-AUDIT-v\d+\b/.test(String(c.body ?? ''))).length, 1)
  assert.ok(!evaluate(s).failures.includes('PR-GAP-01'))

  // An unrelated annotation does not revoke a valid resolution. Removing the
  // exact adverse receipt version from "resolves" does: the current PASS may no
  // longer silently close that historical GAP finding.
  const tampered = {
    ...resolver,
    body:resolver.body.replace(/^resolves:.*$/m, 'resolves: none'),
    updated_at:new Date(Date.parse(resolver.updated_at) + 1000).toISOString()
  }
  s.comments[s.comments.findIndex(c => c.id === resolver.id)] = tampered
  blocked(s, 'PR-GAP-01')
})

test('GAP is required only at final check stage, not pre-ci/pre-ready', () => {
  const s = snapshot(); s.comments = [s.comments[0], s.comments[2]]
  stagePass(s, 'pre-ci')
  stageBlocked(s, 'check')
})

test('independent proof must be current and explicit', () => {
  const invalidReports = [
    s => reviewFor(s, { verdict:'BLOCKED' }),
    s => reviewFor(s, { verdict:'CHANGES REQUIRED' }),
    s => reviewFor(s, { HEAD_SHA:head.slice(0,7) }),
    s => reviewFor(s, { HEAD_SHA:base }),
    s => reviewFor(s, { base_SHA:head }),
    s => reviewFor(s, { required_proof:'INCOMPLETE' }),
    s => reviewFor(s, { findings:'Open defect' }),
    s => {
      const report = reviewFor(s)
      report.body = report.body.replace('coverage: tested scenarios\n', '')
      return report
    },
    s => {
      const report = reviewFor(s)
      report.author_association = 'NONE'
      return report
    }
  ]
  for (const build of invalidReports) {
    const s = good()
    const report = build(s)
    report.id = Math.max(0, ...s.comments.map(c => c.id).filter(Number.isSafeInteger)) + 1
    report.updated_at = late
    s.comments.push(report)
    blocked(s, 'PR-READY-03')
  }
  const unverifiedIdentity = good()
  appendReview(unverifiedIdentity, { writer_session_ids:'UNVERIFIED' })
  assert.ok(!evaluate(unverifiedIdentity).failures.includes('PR-READY-03'))
  assert.equal(reviewStateDiagnostics(unverifiedIdentity).reports.at(-1).independence, 'UNVERIFIED')
})
test('adverse reports require explicit exact-version reconciliation; edits invalidate it', () => {
  const s = good()
  const negative = appendReview(s, {
    verdict:'CHANGES REQUIRED', findings:'Defect'
  }, '2026-01-01T00:01:00Z')
  blocked(s, 'PR-READY-03')

  // A report-level PASS without the stable finding ID is not a resolution.
  const reportOnlyResolution = appendReview(s, {
    findings:'none', finding_registry:'[]'
  }, '2026-01-01T00:02:00Z')
  blocked(s, 'PR-READY-03')

  const stableResolution = appendReview(s, {
    findings:'none',
    finding_registry: JSON.stringify([{ id:'REV-FIXTURE',
      fingerprint:findingFingerprint({ id:'REV-FIXTURE', severity:'P2', summary:'Fixture review finding that requires tracked resolution.' }),
      status:'RESOLVED', severity:'P2',
      summary:'Fixture review finding that requires tracked resolution.',
      resolutionEvidence:['packages/api/src/example.ts: repaired invariant',
        'quality/automation/review-gate.test.mjs: regression test passes'] }])
  }, '2026-01-01T00:03:00Z')
  assert.equal(stableResolution.id, negative.id,
    'each Review revision edits the same report comment')
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v\d+\b/.test(String(c.body ?? ''))).length, 1)
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
  blocked(s, 'PR-READY-08')

  // Removing the exact immutable versions from "resolves" invalidates the
  // reconciliation. Merely adding an unrelated annotation would not.
  const tampered = {
    ...stableResolution,
    body:stableResolution.body.replace(/^resolves:.*$/m, 'resolves: none'),
    updated_at:new Date(Date.parse(stableResolution.updated_at) + 1000).toISOString()
  }
  s.comments[s.comments.findIndex(c => c.id === stableResolution.id)] = tampered
  blocked(s, 'PR-READY-03')
  assert.ok(reportOnlyResolution.id === stableResolution.id)
})
test('versioned report parsers reject a different schema header', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "versioned report parsers reject a different schema header", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  assert.equal(parseReviewV3(reviewV2()), null)
  assert.equal(parseReviewV2(review()), null)
  assert.equal(parseGapReportV4(gapV3()), null)
  assert.equal(parseGapReportV3(gap()), null)
  assert.equal(parseReviewV3(comment('# REVIEW-PROVENANCE-v3\n' + review().body.split('\n').slice(1).join('\n'), 90, late)), null)
})

test('stable finding IDs must survive report-level reconciliation', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "stable finding IDs must survive report-level reconciliation", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const badRegistry = JSON.stringify([{ id:'REV-FIXTURE', fingerprint:findingFingerprint({ id:'REV-FIXTURE', severity:'P2', summary:'Fixture review finding missing its evidence references.' }), status:'RESOLVED',
    severity:'P2', summary:'Fixture review finding missing its evidence references.' }])
  assert.equal(parseFindingRegistry('[]', 'REV')?.length, 0)
  assert.equal(parseFindingRegistry(badRegistry, 'REV'), null,
    'RESOLVED requires source/change and regression/acceptance references')
  const validFingerprint = { id:'REV-HASH', severity:'P2', summary:'A stable finding whose fingerprint binds its content.',
    status:'OPEN' }
  validFingerprint.fingerprint = findingFingerprint(validFingerprint)
  assert.deepEqual(parseFindingRegistry(JSON.stringify([validFingerprint]), 'REV'), [validFingerprint])
  assert.equal(parseFindingRegistry(JSON.stringify([{ ...validFingerprint, summary:'Changed meaning without changing fingerprint.' }]), 'REV'), null,
    'fingerprint must bind the stable ID, severity and canonical summary')

  // Keep exactly one live Review comment. Its adverse, incomplete and corrected
  // versions are separately retained in the status ledger as immutable receipts.
  const s = good()
  const negative = appendReview(s, {
    verdict:'CHANGES REQUIRED', findings:'Defect'
  }, '2026-01-01T00:01:00Z')
  const reportOnlyResolution = appendReview(s, {
    findings:'none', finding_registry:'[]'
  }, '2026-01-01T00:02:00Z')
  blocked(s, 'PR-READY-03')
  const stableResolution = appendReview(s, {
    findings:'none',
    finding_registry: JSON.stringify([{ id:'REV-FIXTURE',
      fingerprint:findingFingerprint({ id:'REV-FIXTURE', severity:'P2', summary:'Fixture review finding that requires tracked resolution.' }),
      status:'RESOLVED', severity:'P2',
      summary:'Fixture review finding that requires tracked resolution.',
      resolutionEvidence:['packages/api/src/example.ts: repaired invariant',
        'quality/automation/review-gate.test.mjs: regression test passes'] }])
  }, '2026-01-01T00:03:00Z')
  assert.equal(stableResolution.id, negative.id)
  assert.equal(reportOnlyResolution.id, negative.id)
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v\d+\b/.test(String(c.body ?? ''))).length, 1,
    'historical versions live in the status ledger, not duplicate Review comments')
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
  // New receipts change the exact checkpoint receipt-set binding; re-analyze
  // only after the complete immutable audit history is reconciled.
  s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final'))
  const inventory = feedbackInventory(s)
  const liveReceipt = inventory.items.find(item => item.key === 'conversation:' + stableResolution.id)
  const liveFinding = inventory.items.find(item =>
    item.key === 'finding:conversation:' + stableResolution.id + ':REV-FIXTURE')
  assert.equal(liveReceipt.category, 'AUDIT_RECORD')
  assert.equal(liveReceipt.automaticDisposition.status, 'informational',
    'the current exact PASS is an informational audit receipt')
  assert.equal(liveFinding.category, 'AUDIT_RECORD')
  assert.equal(liveFinding.automaticDisposition.status, 'fixed',
    'the stable finding ID retains its independently evidenced resolution')
  const ledger = parseQualityRequestComment(s.comments.find(parseQualityStatusComment))
  assert.ok(ledger.auditReceipts.some(receipt =>
    receipt.stage === 'review' && receipt.report?.verdict === 'CHANGES REQUIRED'),
    'the adverse immutable report version remains in the audit ledger after the comment is edited')
  assert.ok(inventory.items.every(item => ['ACTIONABLE','INFORMATIONAL','AUDIT_RECORD'].includes(item.category)))

  // A previously closed finding must remain in the registry on every later
  // edit. Each revision updates the one live Review report comment; immutable
  // versions are retained separately by the authenticated status ledger.
  const olderFinding = {
    id:'REV-OLDER',
    fingerprint:findingFingerprint({ id:'REV-OLDER', severity:'P3', summary:'Earlier closed review finding remains in the audit ledger.' }),
    status:'RESOLVED',
    severity:'P3',
    summary:'Earlier closed review finding remains in the audit ledger.',
    resolutionEvidence:['src/older.ts: previous change', 'src/older.test.ts: prior regression proof']
  }
  const fixtureFinding = {
    id:'REV-FIXTURE',
    fingerprint:findingFingerprint({ id:'REV-FIXTURE', severity:'P2', summary:'Fixture review finding that requires tracked resolution.' }),
    status:'RESOLVED',
    severity:'P2',
    summary:'Fixture review finding that requires tracked resolution.',
    resolutionEvidence:['packages/api/src/example.ts: repaired invariant',
      'quality/automation/review-gate.test.mjs: regression test passes']
  }
  const closedPrior = appendReview(s, {
    findings:'none',
    finding_registry:JSON.stringify([fixtureFinding, olderFinding])
  }, '2026-01-01T00:05:00Z')
  assert.equal(closedPrior.id, stableResolution.id)
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v\d+\b/.test(String(c.body ?? ''))).length, 1)

  // Omitting a previously closed stable ID is a ledger discontinuity, even
  // when the current report still says PASS and its own finding is resolved.
  appendReview(s, {
    findings:'none',
    finding_registry:JSON.stringify([fixtureFinding])
  }, '2026-01-01T00:06:00Z')
  blocked(s, 'PR-READY-03')

  // Restoring the same stable ID and fingerprint makes the ledger continuous.
  const preserved = appendReview(s, {
    findings:'none',
    finding_registry:JSON.stringify([fixtureFinding, olderFinding])
  }, '2026-01-01T00:07:00Z')
  assert.equal(preserved.id, stableResolution.id)
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v\d+\b/.test(String(c.body ?? ''))).length, 1,
    'the status ledger preserves immutable report versions without duplicate live Review comments')
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
})

test('legacy prose findings remain manually assessed after exact report reconciliation', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "legacy prose findings remain manually assessed after exact report reconciliation", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const legacy = reviewV2({ verdict:'CHANGES REQUIRED', findings:'Legacy P2 finding without a structured registry.' }, 46, early)
  const resolved = review({ resolves:version(legacy), findings:'none',
    finding_registry: JSON.stringify([{ id:'REV-LEGACY', fingerprint:findingFingerprint({
      id:'REV-LEGACY', severity:'P2', summary:'Legacy P2 finding without a structured registry.'
    }), status:'RESOLVED', severity:'P2', summary:'Legacy P2 finding without a structured registry.',
      resolutionEvidence:['packages/api/src/legacy.ts: repair reference', 'packages/api/src/legacy.test.ts: regression proof'] }]) },
    47, '2026-01-01T00:03:00Z')
  const s = snapshot()
  s.comments.push(legacy, resolved)
  const old = feedbackInventory(s).items.find(item => item.key === 'conversation:46')
  assert.equal(old.category, 'AUDIT_RECORD')
  assert.equal(old.adverse, true)
  assert.equal(old.automaticDisposition, undefined,
    'an old prose-only finding cannot be auto-disposed without a machine-readable finding registry')
})

test('GAP diagnostics explain each report binding and failure reason', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "GAP diagnostics explain each report binding and failure reason", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = good()
  const passed = gapStateDiagnostics(s)
  assert.equal(passed.valid, true)
  assert.equal(passed.reportCount, 2, 'both the original and checkpoint-bound reports are retained')
  const current = passed.reports.at(-1)
  assert.equal(current.schema, 'TASK-GAP-AUDIT-v4')
  assert.equal(current.feedbackMatches, true)
  assert.equal(current.ciFingerprintMatches, true)
  assert.equal(current.learningCheckpointMatches, true)
  assert.equal(current.resolvedByCommentId, null)
  const corruptedGap = latestGapComment(s)
  const originalBody = corruptedGap.body
  const originalVersion = version(corruptedGap)
  corruptedGap.body = corruptedGap.body.replace(/feedbackVersion: [a-f0-9]{64}/,
    'feedbackVersion: ' + '0'.repeat(64))
  assert.notEqual(corruptedGap.body, originalBody,
    'the tamper fixture must actually change the structured feedback binding')
  // A real GitHub comment edit retains its ID but advances updated_at.
  corruptedGap.updated_at = nextReceiptTimestamp(s, 'gap',
    new Date(Date.parse(corruptedGap.updated_at ?? corruptedGap.created_at) + 1000).toISOString())
  assert.notEqual(version(corruptedGap), originalVersion,
    'the edited comment must have a new immutable receipt version')
  const failed = gapStateDiagnostics(s)
  assert.equal(failed.valid, false)
  assert.ok(failed.reasonCodes.includes('GAP_FEEDBACK_VERSION_MISMATCH'))
  assert.equal(failed.reports.at(-1).feedbackMatches, false)
  assert.ok(failed.reports.at(-1).commentId)
  assert.ok(failed.reports.at(-1).version)
})

test('an unavailable optional Codecov status does not affect settled CI or final audit', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "an unavailable optional Codecov status does not affect settled CI or final audit", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = good()
  s.ci.checks.push({ id:9999, app:254, appSlug:'codecov', name:'codecov/patch',
    status:'completed', conclusion:'failure', started:late, completed:late, headSha:head,
    externalId:'optional-codecov', checkSuiteId:9999,
    detailsUrl:'https://app.codecov.io/gh/DenizOner/DogruAdres/pull/955' })
  assert.deepEqual(evaluate(s).failures, [])
})

test('all readiness constraints remain fail closed', () => {
  for (const [patch, id] of [
    [{ threads:[{ isResolved:false }] },'PR-READY-01'], [{ threads:[{}] },'PR-READY-01'],
    [{ reviews:[{ state:'CHANGES_REQUESTED' }] },'PR-READY-02'], [{ draft:true },'PR-READY-04'],
    [{ mergeable:'UNKNOWN' },'PR-READY-05'], [{ main:head },'PR-READY-06'],
    [{ behind:1 },'PR-READY-06'], [{ state:'MERGED' },'PR-READY-06']]) blocked({ ...good(), ...patch }, id)
})
test('learning follows review feedback; GAP separately binds the checkpoint digest', () => {
  for (const change of [s => s.comments.push(reviewFor(s, {}, 3, late)), s => s.comments[0].updated_at = late,
    s => s.inline.push({id:5, body:'New material finding', updated_at:late}), s => s.threads.push({id:'x', isResolved:true}),
    s => s.submitted.push({id:6, body:'New review', submitted_at:late})]) {
    const s = good(); change(s); blocked(s, 'PR-READY-08')
  }
  const changedGap = good()
  latestGapComment(changedGap).body = latestGapComment(changedGap).body.replace('learning_checkpoint: VERIFIED', 'learning_checkpoint: FINDINGS')
  blocked(changedGap, 'PR-GAP-01')
  const s = snapshot(); blocked(s, 'PR-READY-08')
  assert.deepEqual(evaluate(s, { requireLearning:false }).failures, ['PR-GAP-01'])
  assert.throws(() => makeRecord(s, { ...analyzed(s), search:'' }, 'final'))
})
test('one slot is idempotent and lifecycle independent of merge gate', () => {
  const draft = { ...snapshot(), draft:true, comments:[] }
  const interim = makeRecord(draft,analyzed(draft),'interim')
  const body = writeSlot(draft.body,interim)
  assert.equal(writeSlot(body,interim),body)
  assert.deepEqual(readSlot(body).value,interim)
  assert.throws(() => readSlot(body + body))
  assert.throws(() => makeRecord(draft,analyzed(draft),'final'))
  const readyEvidenceOnDraft = good()
  readyEvidenceOnDraft.draft = true
  const draftFailures = evaluate(readyEvidenceOnDraft, { requireLearning:false, requireGap:false }).failures
  assert.deepEqual(draftFailures, ['PR-READY-04'])
  assert.throws(
    () => makeRecord(readyEvidenceOnDraft, analyzed(readyEvidenceOnDraft), 'final'),
    /PR-READY-04/
  )
  const merged = { ...good(), state:'MERGED' }
  assert.equal(makeRecord(merged,analyzed(merged),'observation').phase,'observation')
  assert.throws(() => makeRecord(merged,analyzed(merged),'final'))
})

function makeZip(name, text, method = 0) {
  const raw = Buffer.from(text, 'utf8')
  const body = method === 8 ? deflateRawSync(raw) : raw
  const nameBuf = Buffer.from(name, 'utf8')
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8)
  local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22)
  local.writeUInt16LE(nameBuf.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10)
  central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24)
  central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(0, 42)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(46 + nameBuf.length, 12); eocd.writeUInt32LE(30 + nameBuf.length + body.length, 16)
  return Buffer.concat([local, nameBuf, body, central, nameBuf, eocd])
}
function fixture(options = {}) {
  let s = snapshot(), writes = 0, reads = 0
  if (options.noGap) {
    // Keep the original immutable review receipt; simply remove GAP evidence.
    s.comments = [s.comments[0], s.comments[2]]
  }
  const calls = []
  const run = (args, payload) => {
    calls.push(args)
    if (args[0] === 'pr') {
      reads++
      if (options.drift && reads > 1) s.body = 'Changed'
      return { headRefOid:head, baseRefOid:base, baseRefName:'main', isDraft:s.draft,
        mergeable:'MERGEABLE', state:s.state, reviewDecision:s.reviewDecision ?? '', body:s.body, author:user, createdAt:early }
    }
    if (args[1] === 'user') return user
    if (args[1]?.includes('/branches/main')) return {commit:{sha:base}}
    if (/\/commits\/[a-f0-9]{40}$/.test(String(args.at(-1)))) return {
      commit:{ committer:{date:early}, author:{date:early} }
    }
    if (args[1]?.includes('/compare/')) return {behind_by:0}
    if (args.includes('PATCH')) {
      writes++; if (options.writeError) throw Error('API error')
      s.body = JSON.parse(payload).body
      if (options.lostResponse && writes === 1) throw Error('Response lost after write')
      return {}
    }
    if (args[1] === 'graphql') {
      const name = args.find(a => a.startsWith('query=')).includes('reviewThreads') ? 'reviewThreads' : 'latestOpinionatedReviews'
      const page = (more, nodes, cursor) => ({data:{repository:{pullRequest:{[name]:{nodes,pageInfo:{hasNextPage:more,endCursor:cursor}}}}}})
      const defaults = [
        {id:name+'1',isResolved:true,state:'APPROVED',submittedAt:early},
        {id:name+'2',isResolved:true,state:'APPROVED',submittedAt:done}
      ]
      const actual = name === 'reviewThreads' ? s.threads : s.reviews
      // Empty live collections stay empty. Only pagination-negative fixtures
      // receive synthetic rows so the client detects repeated pages/cursors.
      const nodes = actual.length ? actual :
        (options.incomplete || options.duplicateNode || options.duplicateCursor) ? defaults : []
      if (options.incomplete) return [page(true,nodes.slice(0,1),'cursor1')]
      if (nodes.length <= 1) return [page(false,nodes,null)]
      return [page(true,[nodes[0]],'cursor1'),
        page(false,[options.duplicateNode ? nodes[0] : nodes[1]],options.duplicateCursor ? 'cursor1' : 'cursor2')]
    }
    const path = args.at(-1)
    if (path.endsWith('/rulesets')) return [{id:1,name:'main rules',target:'branch',enforcement:'active'}]
    if (path.includes('/rulesets/')) return {rules:[{type:'required_status_checks',parameters:{required_status_checks:RULESET_REQUIRED_CHECKS.map(r=>({context:r.context,integration_id:r.integrationId}))}}]}
    if (path.endsWith('/pulls/1')) return {merge_commit_sha:'e'.repeat(40),head:{repo:{full_name:'DenizOner/DogruAdres'}}}
    if (path.includes('/actions/artifacts?name=')) return {artifacts:[{id:77,name:'ci-impact-plan-'+'e'.repeat(40),expired:false}]}
    if (path.includes('/actions/jobs/')) {
      if (options.coverageJobUnavailable)
        throw Error('Resource not accessible by integration (HTTP 403)')
      const id = Number(path.split('/').at(-1))
      return {
        id, run_id:500, name:'Foundation exact-SHA coverage aggregation',
        status:'completed', conclusion:'success',
        steps:[{name:'Verify coverage completeness for changed production files',
          status:'completed', conclusion:'success'}]
      }
    }
    if (path.includes('/check-runs?')) {
      // Generate the same exact check-run inventory used by ciFixture().
      // Keeping this as a single source of truth preserves check identity,
      // provider, ordering and coverage/advisory entries in CLI snapshots.
      const expectedChecks = ciFixture().checks.map(check => ({
        context:check.name,
        integrationId:check.app
      }))
      return [{total_count:options.badTotal?expectedChecks.length+1:expectedChecks.length,
        check_runs:expectedChecks.map((r,i)=>({id:100+i,
          app:{id:r.context==='codecov/patch'?254:15368,slug:r.context==='codecov/patch'?'codecov':'github-actions'},
          name:r.context,status:'completed',conclusion:'success',started_at:early,completed_at:done,head_sha:head,
          external_id:'external-'+(100+i),check_suite:{id:900+i},
          output:r.context==='codecov/patch'
            ? {title:Object.hasOwn(options, 'codecovOutputTitle')
                 ? options.codecovOutputTitle
                 : '88.88% of diff hit (target 100.00%)',
                summary:Object.hasOwn(options, 'codecovOutputSummary')
                   ? options.codecovOutputSummary
                   : '88.88% of diff hit (target 100.00%)'}
            : null,
          details_url:'https://github.com/DenizOner/DogruAdres/actions/runs/'+
            (r.context===COVERAGE_EVIDENCE_CHECK.context?500:500+i)+'/job/'+(100+i)}))}]
    }
    if (path.includes('/actions/runs?')) return [{total_count:2,workflow_runs:[{id:500,workflow_id:FOUNDATION_WORKFLOW_ID,path:FOUNDATION_WORKFLOW_PATH,name:FOUNDATION_WORKFLOW_NAME,event:'pull_request',head_sha:head,run_attempt:1,status:'completed',conclusion:'success',updated_at:done},{id:700,workflow_id:12345,path:'.github/workflows/codeql.yml',name:'CodeQL',event:'pull_request',head_sha:head,run_attempt:1,status:'completed',conclusion:'success',updated_at:done}]}]
    if (path.includes('/statuses?')) return [[]]
    if (path.includes('/issues/') && path.includes('/comments')) return [s.comments.slice(0,1),s.comments.slice(1)]
    if (path.includes('/pulls/') && path.includes('/files')) return [[]]
    if (path.includes('/timeline') || path.includes('/reactions') || path.includes('/pulls/')) return [[]]
    throw Error('Unexpected call: ' + args.join(' '))
  }
  const binaryRun = args => {
    const p = args.at(-1)
    if (p.includes('/actions/artifacts/') && p.endsWith('/zip'))
      return makeZip('ci-impact-plan.json', JSON.stringify(planFixture()))
    throw Error('Unexpected binary call: ' + args.join(' '))
  }
  // Keep the one live GAP report and its status-comment ledger in place.
  // Historical versions are archived by restampGap; never create a second
  // request or report comment from a retry fixture.
  return { c:client(run, binaryRun), writes:() => writes, calls, restamp:() => {
    // The CLI adapter fixture starts from the initial Review/GAP handoff,
    // before a learning checkpoint exists. Seed the same final checkpoint
    // that the production lifecycle writes before refreshing GAP.
    if (!readSlot(s.body).value) {
      s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final'))
    }
    return restampGap(s)
  } }
}

test('GitHub client preserves exact-HEAD Codecov Check Run output and fetches matching native coverage job proof', t => {
  reportTestContext(t, {
    initialState:{ snapshot:'exact-head PR CI snapshot', nativeProof:'Foundation exact-SHA coverage aggregation job' },
    inputData:{ providerMetric:'88.88% of diff hit (target 100.00%)' },
    intermediateGateResults:[],
    expected:{ exactCoverageJobBound:true, namedChangedProductionCompletenessStepSuccessful:true },
    actual:{ status:'RUNNING' }
  })
  const f = fixture()
  const loaded = f.c.load(1, { includeCi:true })
  const codecov = loaded.ci.checks.find(check =>
    check.name === 'codecov/patch' && check.appSlug === 'codecov')
  assert.ok(codecov)
  assert.equal(codecov.headSha, head)
  assert.equal(codecov.outputTitle, '88.88% of diff hit (target 100.00%)')
  assert.equal(codecov.outputSummary, '88.88% of diff hit (target 100.00%)')
  const measurement = codecovPatchCoverage(loaded)
  assert.equal(measurement.source, 'check-run')
  assert.equal(measurement.required, false)
  assert.equal(measurement.patchPercent, 88.88)
  assert.equal(measurement.reconciled, true)
  assert.equal(measurement.status, 'RECONCILED')
  assert.deepEqual(loaded.ci.coverageJob, ciFixture().coverageJob)
  assert.ok(f.calls.some(args => args.at(-1) === 'repos/' + REPO + '/actions/jobs/' + loaded.ci.coverageJob.id),
    'the client must fetch the exact Foundation job only when a measured Codecov report needs reconciliation')

  const noMetric = fixture({
    codecovOutputTitle:'Codecov completed without a patch metric',
    codecovOutputSummary:null
  })
  const noMetricSnapshot = noMetric.c.load(1, { includeCi:true })
  assert.equal(noMetricSnapshot.ci.checks.find(check => check.name === 'codecov/patch')?.outputSummary, null,
    'an explicit null provider metric must remain absent in the fixture')
  assert.equal(noMetricSnapshot.ci.coverageJob, null)
  assert.ok(!noMetric.calls.some(args => String(args.at(-1)).includes('/actions/jobs/')),
    'provider status without a measured metric must not add an Actions job API call')

  const inaccessibleJob = fixture({ coverageJobUnavailable:true })
  const inaccessibleSnapshot = inaccessibleJob.c.load(1, { includeCi:true })
  assert.equal(inaccessibleSnapshot.ci.coverageJob, null)
  assert.ok(inaccessibleSnapshot.ci.coverageJobError.includes('/actions/jobs/'))
  const unavailableMeasurement = codecovPatchCoverage(inaccessibleSnapshot)
  assert.equal(unavailableMeasurement.status, 'UNRECONCILED')
  assert.ok(unavailableMeasurement.proofDiagnostic.includes('Resource not accessible by integration'),
    'a permission denial must remain visible while the provider metric remains advisory')
})

test('source-only preflight skips CI reads when no trusted GAP receipt needs CI freshness', () => {
  const f = fixture({ noGap: true })
  const loaded = f.c.load(1, { includeCi: false })
  assert.equal(loaded.headRepositoryFullName, 'DenizOner/DogruAdres',
    'the source-only snapshot must retain the repository resolved from the live PR API')
  assert.equal(loaded.ci, null)
  const inventory = feedbackInventory(loaded)
  const assessment = {
    pr: inventory.pr, head: inventory.head, base: inventory.base, main: inventory.main,
    feedbackVersion: inventory.feedbackVersion, mode: 'normal',
    dispositions: inventory.items.filter(item => !item.automaticDisposition).map(item => ({
      key: item.key, version: item.version, status: 'informational',
      evidence: 'No actionable review finding exists in this item.'
    }))
  }
  assert.deepEqual(evaluateStage(loaded, 'pre-review', assessment).failures, [],
    'the source-only pre-review gate must still evaluate its complete feedback inventory')
  assert.deepEqual(evaluateStage(loaded, 'pre-ci', assessment).failures, [],
    'pre-ci must verify source review and PR readiness without fetching CI results that it does not yet accept: ' +
      JSON.stringify(reviewStateDiagnostics(loaded)))
  const readyState = { ...loaded, draft: true }
  const readyInventory = feedbackInventory(readyState)
  const readyAssessment = {
    pr: readyInventory.pr, head: readyInventory.head, base: readyInventory.base, main: readyInventory.main,
    feedbackVersion: readyInventory.feedbackVersion, mode: 'normal',
    dispositions: readyInventory.items.filter(item => !item.automaticDisposition).map(item => ({
      key: item.key, version: item.version, status: 'informational',
      evidence: 'No actionable review finding exists in this item.'
    }))
  }
  assert.deepEqual(evaluateStage(readyState, 'pre-ready', readyAssessment).failures, [],
    'pre-ready must accept the exact current source review without fetching CI evidence')
  const paths = f.calls.map(args => String(args.at(-1)))
  for (const path of ['/check-runs?', '/actions/runs?', '/statuses?', '/rulesets', '/actions/artifacts?name=']) {
    assert.equal(paths.some(value => value.includes(path)), false, path + ' must not be fetched for a source-only stage')
  }
  assert.equal(f.calls.filter(args => args[0] === 'pr').length, 2,
    'the source/feedback drift check remains a two-read fail-closed comparison')
})

test('source-only preflight still loads CI when a trusted GAP receipt needs its current CI fingerprint', () => {
  const f = fixture()
  const loaded = f.c.load(1, { includeCi: false })
  assert.ok(loaded.ci, 'trusted GAP freshness classification requires full CI evidence')
  const paths = f.calls.map(args => String(args.at(-1)))
  for (const path of ['/check-runs?', '/actions/runs?', '/statuses?', '/rulesets', '/actions/artifacts?name=']) {
    const matches = paths.filter(value => path === '/rulesets' ? value.endsWith(path) : value.includes(path))
    assert.equal(matches.length, 1, path + ' must be fetched once when trusted GAP evidence is present')
  }
})
test('CLI adapter fetches full CI evidence only on the returned stable read', () => {
  const f = fixture()
  const loaded = f.c.load(1)
  assert.equal(loaded.headRepositoryFullName, 'DenizOner/DogruAdres',
    'the CI snapshot must retain the same live source repository identity')
  assert.ok(loaded.ci, 'the returned snapshot must retain full CI evidence')
  assert.equal(f.calls.filter(args => args[0] === 'pr').length, 2,
    'source evidence is still read twice to detect concurrent feedback drift')
  const paths = f.calls.map(args => String(args.at(-1)))
  for (const path of ['/check-runs?', '/actions/runs?', '/statuses?', '/rulesets', '/actions/artifacts?name=']) {
    const matches = paths.filter(value => path === '/rulesets' ? value.endsWith(path) : value.includes(path))
    assert.equal(matches.length, 1,
      path + ' must be fetched only once, after source drift verification begins')
  }
})
test('learning write source-only recheck does not re-fetch CI evidence', () => {
  const f = fixture()
  const initial = f.c.load(1)
  const payload = analyzed(initial)
  f.calls.length = 0
  assert.equal(f.c.record(1, payload, 'final'), 'updated')
  assert.equal(f.calls.filter(args => String(args.at(-1)).includes('/check-runs?')).length, 2,
    'full CI evidence is fetched for initial and post-write snapshots only')
  assert.equal(f.calls.filter(args => String(args.at(-1)).includes('/actions/runs?')).length, 2)
  assert.equal(f.calls.filter(args => String(args.at(-1)).includes('/statuses?')).length, 2)
  assert.equal(f.calls.filter(args => String(args.at(-1)).endsWith('/rulesets')).length, 2)
  assert.equal(f.calls.filter(args => String(args.at(-1)).includes('/actions/artifacts?name=')).length, 2)
})
test('CLI adapter paginates, writes one slot, rereads, and retries without mutation', () => {
  const f = fixture(); f.restamp()
  const initial = f.c.load(1)
  // The mock API must return each producer separately; the aggregate
  // ruleset check is not a substitute for these exact-HEAD CI receipts.
  for (const name of B22_PRODUCER_CONTEXTS) {
    assert.ok(initial.ci.checks.some(check => check.name === name &&
      check.app === 15368 && check.headSha === initial.head &&
      check.status === 'completed' && check.conclusion === 'success'),
    'the stable CLI snapshot must retain producer evidence: ' + name)
  }
  const liveReports = initial.comments.filter(c =>
    /^(?:REVIEW-PROVENANCE|TASK-GAP-AUDIT)/.test(String(c.body ?? '')))
  assert.equal(liveReports.length, 2,
    'one live Review report and one live GAP report are retained; prior versions belong in the status ledger')
  const liveGap = liveReports.find(c => /^TASK-GAP-AUDIT/.test(String(c.body ?? '')))
  const status = initial.comments.find(parseQualityStatusComment)
  const ledger = parseQualityRequestComment(status)
  assert.equal(ledger.activeReceipts.gap?.commentId, liveGap.id)
  assert.ok(ledger.auditReceipts.some(receipt => receipt.stage === 'gap'),
    'the prior GAP report version is retained immutably in the single status-comment ledger')
  const payload = {...analyzed(f.c.load(1)),
    summary:'A separately validated learning summary used to exercise the adapter write path.'}
  assert.equal(f.c.record(1,payload,'final'),'updated')
  assert.equal(f.c.record(1,payload,'final'),'unchanged')
  assert.equal(f.writes(),1)
  f.restamp()
  const afterWrite = f.c.load(1)
  assert.deepEqual(evaluate(afterWrite).failures,[], JSON.stringify({ review:reviewStateDiagnostics(afterWrite), gap:gapStateDiagnostics(afterWrite) }))
  assert.ok(f.calls.some(a => a.includes('--paginate') && a.includes('--slurp')))
})
test('CLI adapter fails closed on partial pagination, drift or API failure', () => {
  assert.throws(() => fixture({incomplete:true}).c.load(1),/pagination/)
  assert.throws(() => fixture({drift:true}).c.load(1),/changed/)
  const f = fixture({writeError:true}); f.restamp()
  const before = f.c.load(1)
  const payload = {...analyzed(before),
    summary:'A separately validated learning summary whose write is intentionally rejected.'}
  assert.throws(() => f.c.record(1,payload,'final'),/API error/)
  // The existing checkpoint is still valid because this failed write changed no
  // GitHub state; the API error must not be mistaken for a source/gate mutation.
  const afterRejectedWrite = f.c.load(1)
  assert.deepEqual(evaluate(afterRejectedWrite).failures,[], JSON.stringify({ review:reviewStateDiagnostics(afterRejectedWrite), gap:gapStateDiagnostics(afterRejectedWrite) }))
})

test('Codex activity alone never blocks the gate; only evidence gaps do', () => {
  const s = good()
  s.reactions.push({ user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' }, content: 'eyes', created_at: late })
  s.comments.push(comment('@codex review', 12, late))
  // New feedback requires a fresh GAP bound to it; Codex itself adds no gate failure.
  restampGap(s)
  assert.deepEqual(evaluate(s, { requireLearning: false }).failures, [])
  assert.ok(!evaluate(s).failures.includes('PR-READY-07'))
})
test('legacy or native adverse reports must be reconciled instead of ignored', () => {
  const s = good()
  // Use a complete, parseable v1 receipt here: malformed report-shaped
  // comments are covered by separate tests and follow the source-feedback path.
  const legacy = reviewV1({verdict:'BLOCKED'},7,early)
  s.comments.push(legacy)
  blocked(s,'PR-READY-03')
  // Adding the legacy report changes the feedback identity and therefore
  // creates a new exact Review task. The corrective receipt must be posted
  // after that task, not merely after the original good() fixture timestamp.
  const originalReviewId = latestReviewComment(s)?.id
  const activeReviewKey = ensureRequest(s, 'review', 800)
  const corrected = appendReview(s, { resolves:version(legacy) }, afterRequest(s, 'review', activeReviewKey))
  assert.equal(corrected.id, originalReviewId,
    'a corrective Review must edit the one original report comment')
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v3\b/.test(String(c.body ?? ''))).length, 1,
    'the live conversation must contain exactly one Review report')
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
  const legacyReceipt = feedbackInventory(s).items.find(item => item.key === 'conversation:7')
  assert.equal(legacyReceipt?.automaticDisposition?.status, 'not-a-defect',
    'a historical v1 receipt predating task markers is source feedback and is automatically adjudicated by the independent v3 report')
  assert.ok(!evaluateStage(s, 'pre-review', {
    ...assessmentFor(s), mode:'normal'
  }).failures.includes('PR-FEEDBACK-COVERAGE'),
  'the legacy report does not create a separate manual-disposition gate after its versioned source disposition')
  const native = good()
  native.submitted.push({...review({verdict:'BLOCKED'},9,late),submitted_at:late})
  blocked(native,'PR-READY-03')
})
test('local writer lock prevents concurrent mutation and releases after failure', () => {
  const root = mkdtempSync(join(tmpdir(),'da-learning-lock-'))
  try {
    assert.throws(() => withRecordLock(1,() => withRecordLock(1,() => {},root),root),/lock unavailable/)
    assert.throws(() => withRecordLock(1,() => {throw Error('interrupted')},root),/interrupted/)
    assert.equal(withRecordLock(1,() => 'ok',root),'ok')
  } finally { rmSync(root,{recursive:true,force:true}) }
})

test('invalid PASS can be reconciled; unauthorized report-shaped comments have no authority', () => {
  // Publish one exact Review task, then model the auditor correcting its
  // existing report comment. The first response is deliberately invalid.
  const s = sourceSnapshot()
  const requestKey = ensureRequest(s, 'review', 101)
  s.comments.push(codex())
  const bad = reviewFor(s, {required_proof:'INCOMPLETE'}, 7,
    afterRequest(s, 'review', requestKey))
  s.comments.push(bad)
  blocked(s,'PR-READY-03')

  const corrected = appendReview(s, {resolves:version(bad)},
    afterRequest(s, 'review', requestKey))
  assert.equal(corrected.id, bad.id,
    'the invalid PASS is corrected in the same persistent Review comment')
  assert.equal(s.comments.filter(c => /^REVIEW-PROVENANCE-v3\b/.test(String(c.body ?? ''))).length, 1)
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))

  // Corrupt a required proof field on the live report. A matching ID and
  // request key cannot preserve PASS authority after its evidence is changed.
  corrected.body = corrected.body.replace('required_proof: VERIFIED', 'required_proof: INCOMPLETE')
  blocked(s,'PR-READY-03')
  const t = good()
  const previousReviewId = latestReviewComment(t)?.id
  const forged = {...review({verdict:'BLOCKED'},9,late),author_association:'NONE'}
  t.comments.push(forged)
  const forgedItem = feedbackSourceInventory(t).items.find(item => item.key === 'conversation:9')
  const nextReviewId = Math.max(...t.comments.map(c => c.id).filter(Number.isSafeInteger)) + 1
  const forgedFeedbackRequest = ensureRequest(t, 'review', nextReviewId)
  const correctedReview = appendReview(t, {
    feedback_dispositions:JSON.stringify([{key:forgedItem.key,version:forgedItem.version,
      status:'informational',evidence:'Untrusted report-shaped content has no audit authority and was independently assessed.'}])
  }, afterRequest(t, 'review', forgedFeedbackRequest))
  assert.equal(correctedReview.id, previousReviewId,
    'the trusted correction edits the one existing Review report; forged text never creates another audit stream')
  restampGap(t)
  t.body = writeSlot(t.body,makeRecord(t,analyzed(t),'final'))
  assert.deepEqual(evaluate(t).failures,[])
  t.comments = t.comments.filter(c => c.id !== 1)
  blocked(t,'PR-READY-03')
})
test('submitted GAP PASS counts only when trusted and current', () => {
  const s = snapshot()
  s.comments = [s.comments[0], s.comments[2]]
  const final = makeRecord(s, analyzed(s), 'final')
  s.body = writeSlot(s.body, final)
  // Publish the downstream GAP request only after the learning checkpoint is exact.
  const latestId = Math.max(...s.comments.map(c => c.id).filter(Number.isSafeInteger)) + 1
  s.comments.push(requestComment(s, 'gap', latestId))
  const submittedGap = gapFor(s, {}, latestId + 1, late)
  s.submitted.push({ ...submittedGap, submitted_at: late })
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-GAP-01'))
  s.submitted[0] = { ...gap({ HEAD_SHA: base }, 9, late), submitted_at: late }
  blocked(s, 'PR-GAP-01')
})
test('record input cannot be relabeled with new review or CI evidence', () => {
  const s = snapshot(), old = analyzed(s)
  s.comments.push(reviewFor(s, {}, 8, late))
  assert.throws(() => makeRecord(s,old,'interim'),/Analyzed evidence changed/)
  assert.throws(() => makeRecord(s,{...analyzed(s),head:base},'interim'),/Analyzed evidence changed/)
  const t = good(), oldInput = analyzed(t)
  t.ci.runs[0] = {...t.ci.runs[0],attempt:2,status:'in_progress',conclusion:null}
  blocked(t,'PR-READY-08')
  assert.throws(() => makeRecord(t,oldInput,'final'),/Analyzed evidence changed/)
  assert.throws(() => makeRecord(t,analyzed(t),'final'),/settled CI/)
  assert.deepEqual(evaluate(t,{requireLearning:false}).failures,['PR-GAP-01'])
  t.ci.runs[0] = {...t.ci.runs[0],status:'completed',conclusion:'success'}
  t.ci.checks.push({...t.ci.checks[0],id:12,completed:late})
  blocked(t,'PR-READY-08')
  restampGap(t)
  t.body = writeSlot(t.body,makeRecord(t,analyzed(t),'final'))
  assert.deepEqual(evaluate(t).failures,[])
})
test('pagination rejects repeated cursors, repeated nodes and incomplete totals', () => {
  assert.throws(() => fixture({duplicateCursor:true}).c.load(1),/Duplicate paginated/)
  assert.throws(() => fixture({duplicateNode:true}).c.load(1),/Duplicate paginated/)
  assert.throws(() => fixture({badTotal:true}).c.load(1),/Incomplete check_runs/)
})
test('response lost after successful write: fresh retry leaves one unchanged slot', () => {
  const f = fixture({lostResponse:true}); f.restamp()
  const before = f.c.load(1)
  const payload = {...analyzed(before),
    summary:'A separately validated learning summary whose first write response is lost.'}
  assert.throws(() => f.c.record(1,payload,'final'),/Response lost/)
  assert.equal(f.c.record(1,payload,'final'),'unchanged')
  assert.equal(f.writes(),1)
  f.restamp()
  const afterRetry = f.c.load(1)
  assert.deepEqual(evaluate(afterRetry).failures,[], JSON.stringify({ review:reviewStateDiagnostics(afterRetry), gap:gapStateDiagnostics(afterRetry) }))
})

test('trusted ordinary feedback invalidates final learning until reanalysis', () => {
  const s = good(), old = analyzed(s)
  const feedback = comment('Material finding requires reconsideration', 31, late)
  s.comments.push(feedback)
  blocked(s,'PR-READY-08')
  assert.throws(() => makeRecord(s,old,'final'),/Analyzed evidence changed/)
  const item = feedbackSourceInventory(s).items.find(x => x.key === 'conversation:31')
  appendReview(s, {
    feedback_dispositions: JSON.stringify([{ key:item.key, version:item.version, status:'fixed',
      evidence:'The new feedback was checked against the current source and regression proof.' }])
  }, late)
  restampGap(s)
  s.body = writeSlot(s.body,makeRecord(s,analyzed(s),'final'))
  assert.deepEqual(evaluate(s).failures,[])
  feedback.body = 'Updated finding disposition'
  blocked(s,'PR-READY-08')
  const fresh = good()
  fresh.comments.push({...feedback,author_association:'NONE'})
  const externalItem = feedbackSourceInventory(fresh).items.find(x => x.key === 'conversation:31')
  appendReview(fresh, {
    feedback_dispositions: JSON.stringify([{ key:externalItem.key, version:externalItem.version, status:'informational',
      evidence:'External feedback was reviewed and does not establish an actionable defect.' }])
  }, late)
  restampGap(fresh)
  fresh.body = writeSlot(fresh.body,makeRecord(fresh,analyzed(fresh),'final'))
  assert.deepEqual(evaluate(fresh).failures,[])
})
test('separate pending CI work blocks final learning despite a newer successful run', () => {
  for (const kind of ['checks','runs']) {
    const s = snapshot()
    const previous = s.ci[kind][0]
    const clock = kind === 'checks' ? 'started' : 'updated'
    s.ci[kind] = [
      {...previous,[clock]:early,status:'in_progress',conclusion:null},
      {...previous,[clock]:late,id:previous.id+100,status:'completed',conclusion:'success'},
      ...s.ci[kind].slice(1)
    ]
    assert.throws(() => makeRecord(s,analyzed(s),'final'),/settled CI/)
    assert.deepEqual(evaluate(s,{requireLearning:false}).failures,['PR-GAP-01'])
    s.ci[kind][0] = {...s.ci[kind][0],status:'completed',conclusion:'failure'}
    s.body = writeSlot(s.body,makeRecord(s,analyzed(s),'final'))
    restampGap(s)
    assert.deepEqual(evaluate(s).failures,[])
  }
})

test('material PR body changes invalidate learning without hashing the slot itself', () => {
  const s = good(), old = analyzed(s)
  const { prefix, value } = readSlot(s.body)
  s.body = writeSlot(s.body, {...value, summary:'Revised disposition with verified evidence and no new defect.'})
  assert.equal(analysisContext(s).evidenceVersion, old.evidenceVersion)
  blocked(s,'PR-GAP-01')
  restampGap(s)
  assert.deepEqual(evaluate(s).failures,[])
  s.body = writeSlot(prefix + '\n\nChanged acceptance evidence', value)
  blocked(s,'PR-READY-08')
  assert.throws(() => makeRecord(s,old,'final'),/Analyzed evidence changed/)
  // Material scope text is feedback: establish a new Review receipt for it
  // before refreshing learning and the dependent GAP evidence.
  const priorReview = latestReviewComment(s)
  assert.ok(priorReview, 'the existing Review comment must remain available for in-place reconciliation')
  appendReview(s, {resolves:version(priorReview)}, late)
  restampGap(s)
  const fresh = analyzed(s)
  s.body = writeSlot(s.body,makeRecord(s,fresh,'final'))
  restampGap(s)
  assert.deepEqual(evaluate(s).failures,[])
  assert.equal(writeSlot(s.body,makeRecord(s,fresh,'final')),s.body)
})

test('trusted CI classification and validation precede PR-authored review code', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/identity-organization-foundation.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const names = [
    'Checkout protected PR base for trusted classifier',
    'Classify files with protected-base-only script',
    'Run trusted classifier contract tests on real Actions Node',
    'Verify Markdown diff (document-only)',
    'Review lifecycle, learning and PR quality orchestration tests',
    'Live read-only review metadata contract'
  ]
  let previous = -1
  for (const name of names) {
    const marker = '      - name: ' + name + '\n'
    const occurrences = workflow.split(marker).length - 1
    // Both static-plan and static-quality-contracts independently check out
    // the protected base in their own jobs. This is intentional duplication,
    // not a repeated step in one job or an ordering defect.
    const expectedOccurrences = name === 'Checkout protected PR base for trusted classifier' ? 2 : 1
    assert.equal(occurrences, expectedOccurrences, name)
    const index = workflow.indexOf(marker)
    assert.ok(index > previous, name)
    previous = index
  }
})

// Proactive preflight tests use the existing gate predicates and exact feedback inventory.
const assessmentFor = (s, statuses = {}, mode = 'normal') => {
  const { pr, head, base, main, feedbackVersion, items } = feedbackInventory(s)
  return { pr, head, base, main, feedbackVersion, mode, dispositions: items.filter(x => !x.automaticDisposition).map(x => ({
    key: x.key, version: x.version, status: x.adverse ? 'fixed' : 'informational',
    evidence: 'Fixture: reviewed source and applicable regression proof', ...statuses[x.key]
  })) }
}
const stagePass = (s, stage, a = assessmentFor(s)) => assert.deepEqual(evaluateStage(s, stage, a).failures, [])
const stageBlocked = (s, stage, a = assessmentFor(s)) => assert.ok(evaluateStage(s, stage, a).failures.length > 0, stage)

test('draft pre-review does not require downstream independent PASS, GAP or Codex', () => {
  const s = { ...snapshot(), draft: true, comments: [] }
  stagePass(s, 'pre-review')
  stageBlocked(s, 'pre-ready')
  stageBlocked(s, 'pre-ci')
  stageBlocked(s, 'check')
  const task = requestComment(sourceSnapshot(), 'review', 101)
  const taskMeta = parseQualityRequestComment(task)
  assert.ok(taskMeta?.requestKey, 'the draft must publish an exact Review task before its report')
  s.comments.push(task)
  // Model a GitHub comment created strictly after task publication.
  s.comments.push(review({request_key:taskMeta.requestKey}, 1,
    afterRequest(s, 'review', taskMeta.requestKey)))
  stagePass(s, 'pre-ready')
  stageBlocked(s, 'pre-ci')
})

test('normal pre-review blocks open threads and changes requests; correction-only reconciliation is restricted', () => {
  const s = { ...snapshot(), draft: true, comments: [],
    threads: [{ id: 'thread1', isResolved: false }],
    reviews: [{ id: 'request1', state: 'CHANGES_REQUESTED', submittedAt:early },
      { id: 'request2', state: 'CHANGES_REQUESTED', submittedAt:late }] }
  stageBlocked(s, 'pre-review')
  const dispositions = Object.fromEntries(feedbackInventory(s).items.map(x => [x.key, { status: 'awaiting-independent-confirmation' }]))
  const a = assessmentFor(s, dispositions, 'reconcile')
  stagePass(s, 'pre-review', a)
  assert.equal(evaluateStage(s, 'pre-review', a).mode, 'reconcile')
  for (const stage of ['pre-ready', 'pre-ci', 'check']) stageBlocked(s, stage, a)
  stageBlocked(s, 'pre-review', assessmentFor(s, { ...dispositions, 'thread:thread1': { status: 'open' } }, 'reconcile'))
  stageBlocked(s, 'pre-review', assessmentFor(s, { ...dispositions, 'opinion:request2': { evidence: '' } }, 'reconcile'))
  const unknown = { ...s, reviews: [{ id: 'unknown', state: 'PENDING', submittedAt:late }] }
  stageBlocked(unknown, 'pre-review', assessmentFor(unknown, {
    'thread:thread1': { status: 'awaiting-independent-confirmation' },
    'opinion:unknown': { status: 'awaiting-independent-confirmation' }
  }, 'reconcile'))
  stageBlocked({ ...s, mergeable: 'CONFLICTING' }, 'pre-review',
    assessmentFor({ ...s, mergeable: 'CONFLICTING' }, dispositions, 'reconcile'))
})

test('every feedback surface including ordinary and untrusted comments requires an exact disposition', () => {
  const s = { ...snapshot(), draft: true,
    comments: [comment('Ordinary finding', 4), { ...comment('External report', 5), author_association: 'NONE' }],
    inline: [comment('Inline finding', 6)], submitted: [{ ...comment('Review body finding', 7), state: 'COMMENTED' }],
    threads: [{ id: 'closed', isResolved: true }],
    reviews: [{ id: 'approval', state: 'APPROVED', submittedAt:late }] }
  const a = assessmentFor(s)
  assert.equal(a.dispositions.length, 4)
  stagePass(s, 'pre-review', a)
  for (let i = 0; i < a.dispositions.length; i++) {
    stageBlocked(s, 'pre-review', { ...a, dispositions: a.dispositions.filter((_, j) => j !== i) })
  }
  stageBlocked(s, 'pre-review', { ...a, dispositions: [...a.dispositions.slice(1), a.dispositions[1]] })
  stageBlocked(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'open' } }))
  stageBlocked(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'tracked-out-of-scope' } }))
  stagePass(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'tracked-out-of-scope', issue: 12, owner: 'owner' } }))
})

test('new, edited or deleted feedback, source drift and PR identity invalidate the assessment', (testContext) => {
  reportTestContext(testContext, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "new, edited or deleted feedback, source drift and PR identity invalidate the assessment", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = { ...snapshot(), draft: true, threads: [{ id: 'closed', isResolved: true }] }
  const a = assessmentFor(s)
  for (const change of [
    t => t.comments.push(comment('New defect', 10, late)),
    t => { t.comments[0].body += '\nNew concern' },
    t => t.threads.pop(), // Removing an actual feedback thread changes the source inventory; an orchestration request is metadata.
    t => t.inline.push(comment('New inline', 11, late)),
    t => t.submitted.push({ ...comment('New review', 12, late), state: 'COMMENTED', submitted_at:late }),
    t => { t.threads[0].isResolved = false },
    t => t.reviews.push({ id:'review-new', state: 'CHANGES_REQUESTED', submittedAt:late }),
    t => t.reactions.push({ id: 13, content: 'eyes', created_at: late }),
    t => { t.head = 'c'.repeat(40) },
    t => { t.base = 'c'.repeat(40); t.main = t.base },
    t => { t.main = 'c'.repeat(40) },
    t => { t.pr = 2 },
    t => { t.body += '\nScope changed' }
  ]) {
    const t = structuredClone(s)
    change(t)
    stageBlocked(t, 'pre-review', a)
  }
  const t = structuredClone(s); t.ci.runs[0].updated = late
  assert.equal(feedbackInventory(t).feedbackVersion, a.feedbackVersion)
  stagePass(t, 'pre-review', a)

  // Reopen/Ready are operational lifecycle events, not new feedback.
  const reopened = structuredClone(s)
  reopened.timeline.push({ event:'reopened', created_at:late })
  assert.equal(feedbackInventory(reopened).feedbackVersion, a.feedbackVersion)
  stagePass(reopened, 'pre-review', a)
})

test('adverse independent reports cannot be informational; Codex remains optional', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "adverse independent reports cannot be informational; Codex remains optional", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = { ...snapshot(), draft: true, comments: [
    review({ verdict: 'CHANGES REQUIRED', findings: 'Known defect' }),
    codex({ has_any_findings: true, has_unresolved_findings: true })
  ] }
  stageBlocked(s, 'pre-review', assessmentFor(s, { 'conversation:1': { status: 'informational' } }))
  const codexItem = feedbackInventory(s).items.find(item => item.key === 'conversation:2')
  assert.equal(codexItem.category, 'INFORMATIONAL')
  assert.equal(codexItem.automaticDisposition.status, 'informational')
  stagePass(s, 'pre-review')
  stageBlocked(s, 'pre-ready')
})

test('final preflight preserves every original readiness condition and requires a normal current assessment', () => {
  const s = good()
  for (const stage of ['pre-ci', 'check']) {
    stagePass(s, stage)
    stageBlocked(s, stage, {})
    stageBlocked(s, stage, null)
    stageBlocked(s, stage, assessmentFor(s, {}, 'reconcile'))
    const t = { ...s, threads: [{ id: 'open', isResolved: false }] }
    stageBlocked(t, stage)
  }
  const t = { ...s, body: 'Scope' }
  stagePass(t, 'pre-ci')
  stageBlocked(t, 'check')
  for (const patch of [
    { draft: true }, { mergeable: 'UNKNOWN' }, { main: 'c'.repeat(40) },
    { behind: 1 }, { state: 'CLOSED' },
    { comments: [codex()] }, { reviews: [{ state: 'CHANGES_REQUESTED' }] }
  ]) {
    stageBlocked({ ...s, ...patch }, 'pre-ci')
    stageBlocked({ ...s, ...patch }, 'check')
  }
  // Missing GAP blocks only the final check, never pre-ci (GAP runs after CI settles).
  const sourceOnly = { ...s, comments: [] }
  sourceOnly.comments.push(reviewFor(sourceOnly))
  stagePass(sourceOnly, 'pre-ci')
  stageBlocked(sourceOnly, 'check')
})

test('presentation-only status comments do not churn feedback/evidence; substantive bot comments remain inventoried', () => {
  const s = snapshot()
  s.headRepositoryFullName = 'DenizOner/DogruAdres'
  const before = feedbackInventory(s)
  const beforeEvidence = evidenceVersion(s)
  const beforeGapFeedback = gapFeedbackVersion(s)
  const beforeStableRead = stableReadFingerprint(s)
  const statusComment = {
    ...comment('Codecov upload skipped: monthly credit limit reached; no measured patch report was published.', 91, early),
    user: { login: 'codecov[bot]', type: 'Bot' },
    author_association: 'NONE'
  }
  const quotaBody = 'You have reached your Codex usage limits for code reviews. You can see your limits in the [Codex usage dashboard](https://chatgpt.com/codex/cloud/settings/usage).'
  const quotaComment = {
    ...comment(quotaBody, 93, early),
    user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' },
    author_association: 'NONE'
  }
  s.comments.push(statusComment, quotaComment)

  const withStatus = feedbackInventory(s)
  assert.deepEqual(withStatus.items, before.items)
  assert.equal(withStatus.feedbackVersion, before.feedbackVersion)
  assert.equal(withStatus.items.some(item => ['conversation:91', 'conversation:93'].includes(item.key)), false)
  assert.equal(evidenceVersion(s), beforeEvidence)
  assert.equal(gapFeedbackVersion(s), beforeGapFeedback)
  assert.equal(stableReadFingerprint(s), beforeStableRead)

  const updated = structuredClone(s)
  const updatedStatus = updated.comments.find(c => c.id === 91)
  updatedStatus.updated_at = late
  updatedStatus.body = 'Codecov upload completed without publishing measured patch data.'
  const updatedQuota = updated.comments.find(c => c.id === 93)
  updatedQuota.updated_at = late
  assert.equal(feedbackInventory(updated).feedbackVersion, before.feedbackVersion)
  assert.equal(evidenceVersion(updated), beforeEvidence)
  assert.equal(gapFeedbackVersion(updated), beforeGapFeedback)
  assert.equal(stableReadFingerprint(updated), beforeStableRead)

  const humanFeedback = structuredClone(s)
  humanFeedback.comments.push(comment('New human reviewer finding', 92, late))
  assert.notEqual(stableReadFingerprint(humanFeedback), stableReadFingerprint(s))
  const forkOrigin = structuredClone(s)
  forkOrigin.headRepositoryFullName = 'contributor/DogruAdres'
  assert.notEqual(stableReadFingerprint(forkOrigin), beforeStableRead,
    'the live source repository is part of the stable read identity')
  assert.notEqual(evidenceVersion(humanFeedback), evidenceVersion(s))

  // A real Codex review receipt is still inventoried; only the quota notice is ignored.
  const codexReview = structuredClone(s)
  codexReview.comments.push({
    ...comment('Codex review receipt with a concrete finding.', 94, late),
    user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' },
    author_association: 'NONE'
  })
  assert.ok(feedbackInventory(codexReview).items.some(item => item.key === 'conversation:94'))
  assert.notEqual(feedbackInventory(codexReview).feedbackVersion, feedbackInventory(s).feedbackVersion)
  assert.notEqual(evidenceVersion(codexReview), evidenceVersion(s))

  // Codecov is advisory; its status does not enter the required CI fingerprint.
  const changedCheck = structuredClone(s)
  changedCheck.ci.checks.find(c => c.name === 'codecov/patch').conclusion = 'failure'
  assert.equal(ciEvidenceFingerprint(changedCheck.ci), ciEvidenceFingerprint(s.ci))
})

test('GAP PASS with UNVERIFIED identity is non-adverse feedback', () => {
  const s = good()
  const gapComment = latestGapComment(s)
  gapComment.body = gapComment.body.split('\n')
    .filter(line => !['writer_session_ids:', 'reviewer_session_id:', 'reviewer_provenance:']
      .some(prefix => line.startsWith(prefix)))
    .join('\n')

  const parsed = parseGapReportV4(gapComment)
  assert.equal(parsed.independence, 'UNVERIFIED')
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-GAP-01'))

  const inventory = feedbackInventory(s)
  const item = inventory.items.find(entry => entry.key === 'conversation:' + gapComment.id)
  assert.ok(item, 'the GAP receipt remains visible in the feedback inventory')
  assert.equal(item.adverse, false, 'UNVERIFIED alone must not turn a valid GAP PASS into an adverse finding')

  const assessment = {
    pr: inventory.pr,
    head: inventory.head,
    base: inventory.base,
    main: inventory.main,
    feedbackVersion: inventory.feedbackVersion,
    mode: 'normal',
    dispositions: inventory.items.filter(entry => !entry.automaticDisposition).map(entry => ({
      key: entry.key,
      version: entry.version,
      status: entry.adverse ? 'fixed' : 'informational',
      evidence: entry.adverse
        ? 'The adverse item is reconciled with current source and test evidence.'
        : 'No adverse finding is present; the current report or status is informational.'
    }))
  }
  assert.deepEqual(evaluateStage(s, 'pre-review', assessment).failures, [])
})

test('untrusted report-shaped comments remain actionable feedback', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "untrusted report-shaped comments remain actionable feedback", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const forged = comment('REVIEW-PROVENANCE-v3\\nverdict: PASS\\nfindings: none', 78, late)
  forged.author_association = 'NONE'
  const s = { ...snapshot(), comments: [forged] }
  const item = feedbackInventory(s).items.find(entry => entry.key === 'conversation:78')
  assert.ok(item, 'an untrusted report-looking comment must not disappear from the feedback ledger')
  assert.equal(item.category, 'ACTIONABLE')
  assert.equal(item.automaticDisposition, undefined)
})

test('reviewDecision changes are bound and cannot bypass a changes-requested block', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "reviewDecision changes are bound and cannot bypass a changes-requested block", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = good()
  const before = feedbackInventory(s).feedbackVersion
  s.reviewDecision = 'CHANGES_REQUESTED'
  assert.notEqual(feedbackInventory(s).feedbackVersion, before)
  blocked(s, 'PR-READY-02')
})

test('feedback inventory fails closed on incomplete source surfaces and preserves malformed gate records', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "feedback inventory fails closed on incomplete source surfaces and preserves malformed gate records", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  for (const patch of [
    { inline: null },
    { comments: [comment('duplicate', 7), comment('duplicate', 7)] },
    { comments: [{ id: 5, body: 'missing timestamp' }] },
    { submitted: [{ id: 4, body: 'missing timestamp' }] }
  ]) assert.throws(() => feedbackInventory({ ...snapshot(), ...patch }))
  const invalidThread = { ...snapshot(), threads: [{ id: 'x' }] }
  feedbackInventory(invalidThread)
  assert.ok(evaluate(invalidThread).failures.includes('PR-READY-01'))
  const invalidReview = { ...snapshot(), reviews: [{ state: 'APPROVED' }] }
  feedbackInventory(invalidReview)
  assert.ok(evaluate(invalidReview).failures.includes('PR-READY-02'))
})

// Parent-task completion remains separate from per-PR gates and uses the same CI test entry point.
function taskFixture(writers=['author-1','worker-2']) {
  const bytes = new Map([['/private/request','Original assignment'],['/private/amendment','Owner approved amendment'],
    ['/private/issue','Canonical issue'],['/private/artifact','Actual analysis artifact']])
  const digestFile = file => createHash('sha256').update(bytes.get(file)).digest('hex')
  const src = (id,kind,file) => ({id,kind,file,reference:id,revision:'v1',sha256:digestFile(file)})
  const scope = {schema:'TASK-SCOPE-v1',task:'parent-1',outcome:'Integrated outcome',ref:'refs/heads/main',
    writers:[...writers],
    sources:[src('S1','assignment','/private/request'),src('S2','amendment','/private/amendment'),src('S3','issue','/private/issue')],
    requirements:[
      {id:'R1',description:'Whole journey',sources:['S1','S3'],disposition:'required',
        criteria:[{id:'C1',description:'Real execution',proof:'executed'},{id:'C2',description:'Independent journey',proof:'independent-executed'}]},
      {id:'R2',description:'Authorized exclusion',sources:['S1','S2'],disposition:'excluded',criteria:[],
        exclusion:{source:'S2',reason:'Owner explicitly excluded this requirement'}}
    ],
    deliveries:[{id:'D1',description:'Slice 1 acceptance'},{id:'D2',description:'Slice 2 and combined acceptance'}],
    scenarioDeclaration:{status:'none-applicable',reason:'Synthetic fixture task declares no named end-to-end scenarios',sourceIds:['S1']},
    decisionLedger:[{id:'DL1',decision:'Owner-approved integrated outcome',sourceId:'S2',date:'2026-12-01',status:'APPROVED',governing:true,affectedRequirements:['R1']}],
    artifacts:[{id:'A1',file:'/private/artifact',sha256:digestFile('/private/artifact')}],priorReports:[]}
  let integrated = {repository:'DenizOner/DogruAdres',ref:scope.ref,head,tree:base}
  const options = {read:file=>{if(!bytes.has(file))throw Error('Missing file');return Buffer.from(bytes.get(file))},
    target:()=>({...integrated})}
  const history = {schema:'TASK-HISTORY-v1',task:scope.task,scopes:[],reports:[]}
  const anchorScope = () => {
    const serialized = JSON.stringify(scope)
    if (history.scopes.length === 0 || bytes.get(history.scopes.at(-1).file) !== serialized) {
      const id = 'scope-'+(history.scopes.length+1), file='/private/'+id
      bytes.set(file,serialized)
      history.scopes.push({id,file,sha256:digestFile(file)})
    }
    bytes.set('/private/history',JSON.stringify(history))
    options.history={file:'/private/history',sha256:digestFile('/private/history')}
  }
  anchorScope()
  const make = () => {
    const identity = taskSnapshot(scope,options)
    const report = {schema:'TASK-COMPLETION-PROVENANCE-v2',kind:'parent-task',reportId:'audit-1',...identity,
      reviewerSessionId:'independent-3',writerSessionIds:[...scope.writers],independence:'VERIFIED',readOnly:true,reviewerProvenance:'Separate actual execution',
      sources:scope.sources.map(x=>x.id),rows:scope.requirements.map(r=>r.disposition==='excluded'?
        {id:r.id,sources:r.sources,status:'AUTHORIZED EXCLUSION',authorizationSource:r.exclusion.source,rationale:'Explicit owner decision',criteria:[]}:
        {id:r.id,sources:r.sources,status:'COMPLETE',implementation:['exact source'],
          criteria:r.criteria.map(c=>c.disposition==='excluded'?
            {id:c.id,status:'AUTHORIZED EXCLUSION',authorizationSource:c.exclusion.source,rationale:'Explicit owner decision'}:
            {id:c.id,status:'VERIFIED',proof:c.proof,evidence:['actual proof']})}),
      reconciles:scope.priorReports.map(x=>{
        const old=JSON.parse(bytes.get(x.file))
        const inv=extractPriorReportFindings(old,x)
        return {id:x.id,priorSchema:old.schema,sha256:x.sha256,evidence:['Verified correction and retention'],
          findings:inv.findings.map(f=>({findingId:f.findingId,fingerprint:f.fingerprint,status:'RESOLVED',
            ...(f.requirementId!==null?{relatedRequirementId:f.requirementId}:{}),
            ...(f.criterionId!==null?{relatedCriterionId:f.criterionId}:{}),
            resolutionEvidence:['Fixed in quality/automation/task-completion-gate.mjs; verified with node --test quality/automation/task-completion-gate.test.mjs (PASS) for '+f.findingId]}))}
      }),
      findings:[],verdict:'PASS'}
    const closure = {...identity,reportVersion:reportVersion(report),learning:{status:'COMPLETE',evidence:['Existing learning checkpoint']},
      deliveries:scope.deliveries.map(x=>({id:x.id,status:'VERIFIED',evidence:['Exact accepted delivery']}))}
    return {report,closure}
  }
  const savePrior = report => {
    const file='/private/prior-'+report.reportId
    bytes.set(file,JSON.stringify(report))
    const entry={id:report.reportId,file,sha256:digestFile(file)}
    scope.priorReports.push(entry)
    history.reports.push({...entry})
    anchorScope()
  }
  return {scope,options,bytes,make,savePrior,digestFile,history,anchorScope,setTarget:v=>{integrated=v}}
}
const taskPass = (f,r=f.make()) => assert.equal(checkTask(f.scope,r.report,r.closure,f.options).result,'TASK COMPLETION METADATA VERIFIED')
const taskBlock = (f,r=f.make(),pattern) => assert.throws(()=>checkTask(f.scope,r.report,r.closure,f.options),pattern)
test('task completion validates the complete independent matrix and separate learning/delivery evidence',()=>{
  const f=taskFixture()
  taskPass(f)
  for(const change of [
    r=>r.report.rows.pop(), r=>r.report.rows[0].criteria.pop(), r=>r.report.rows[0].implementation=[],
    r=>r.report.rows[0].criteria[0].evidence=[], r=>r.report.rows[0].criteria[1].proof='source',
    r=>r.report.rows[0].status='PARTIAL', r=>r.report.sources.pop(),
    r=>r.report.rows.push(r.report.rows[0]), r=>r.report.rows[0].sources=['S1'],
    r=>r.report.findings.push('Open defect'), r=>r.report.verdict='CHANGES REQUIRED',
    r=>r.report.verdict='BLOCKED', r=>r.report.rows[1].authorizationSource='S3'
  ]){
    const r=f.make();change(r);r.closure.reportVersion=reportVersion(r.report);taskBlock(f,r)
  }
})
test('task completion: known self-review and non-read-only audit block; unverifiable identity is informational',()=>{
  const f=taskFixture()
  const same=f.make()
  same.report.reviewerSessionId='author-1'
  same.closure.reportVersion=reportVersion(same.report)
  taskBlock(f,same,/known to match a writer execution/)

  const writable=f.make()
  writable.report.readOnly=false
  writable.closure.reportVersion=reportVersion(writable.report)
  taskBlock(f,writable,/Parent auditor must remain strictly read-only/)

  for(const change of [
    r=>r.report.writerSessionIds=['worker-2'],
    r=>r.report.writerSessionIds.push('worker-2'),
    r=>r.report.independence='UNVERIFIED',
    r=>r.report.reviewerProvenance='UNKNOWN',
    r=>r.report.reviewerSessionId='UNVERIFIED'
  ]){
    const r=f.make()
    change(r)
    r.closure.reportVersion=reportVersion(r.report)
    const result=checkTask(f.scope,r.report,r.closure,f.options)
    assert.equal(result.result,'TASK COMPLETION METADATA VERIFIED')
    assert.equal(result.independence,'UNVERIFIED')
    assert.match(result.independenceNote,/informational annotation only/)
  }

  const sameSessionScope=taskFixture(['session-A'])
  const sameSession=sameSessionScope.make()
  sameSession.report.reviewerSessionId='session-A'
  sameSession.closure.reportVersion=reportVersion(sameSession.report)
  taskBlock(sameSessionScope,sameSession,/known to match a writer execution/)

  const placeholderScope=taskFixture(['UNVERIFIED'])
  const placeholder=placeholderScope.make()
  placeholder.report.reviewerSessionId='UNVERIFIED'
  placeholder.report.independence='UNVERIFIED'
  placeholder.closure.reportVersion=reportVersion(placeholder.report)
  const placeholderResult=checkTask(placeholderScope.scope,placeholder.report,placeholder.closure,placeholderScope.options)
  assert.equal(placeholderResult.result,'TASK COMPLETION METADATA VERIFIED')
  assert.equal(placeholderResult.independence,'UNVERIFIED')
})
test('new amendments, changed captured bytes, dirty or moved integration and artifacts invalidate task acceptance',()=>{
  const f=taskFixture(), r=f.make()
  f.scope.outcome='Updated user-authorized scope';taskBlock(f,r,/latest anchored scope/)
  f.scope.outcome='Integrated outcome';taskPass(f,r)
  f.bytes.set('/private/request','New original source version');taskBlock(f,r,/Input file changed/)
  f.bytes.set('/private/request','Original assignment')
  f.bytes.set('/private/artifact','Changed report');taskBlock(f,r,/Input file changed/)
  f.bytes.set('/private/artifact','Actual analysis artifact')
  f.setTarget({...r.report.target,head:'c'.repeat(40)});taskBlock(f,r,/Stale/)
  f.setTarget({...r.report.target,tree:'d'.repeat(40)});taskBlock(f,r,/Stale/)
  f.options.target=()=>{throw Error('Git inaccessible')};taskBlock(f,r,/Git inaccessible/)
})
test('scope cannot omit assignment, acceptance criteria or explicit exclusion authorization',()=>{
  for(const change of [
    s=>s.sources.shift(),s=>s.writers=[],s=>s.requirements=[],s=>s.requirements[0].criteria=[],
    s=>s.requirements[1].exclusion.source='S3',s=>s.requirements[1].exclusion.reason='',
    s=>s.requirements[0].criteria[0].proof='mock',
    s=>s.requirements.push(s.requirements[0]),s=>delete s.priorReports
  ]){
    const f=taskFixture();change(f.scope);assert.throws(()=>taskSnapshot(f.scope,f.options))
  }
  const f=taskFixture();f.scope.requirements[0].sources.push('S2')
  f.scope.requirements[0].criteria[1]={id:'C2',description:'Independent journey',disposition:'excluded',
    exclusion:{source:'S2',reason:'Owner supersession'}}
  f.anchorScope();taskPass(f)
  const r=f.make();r.report.rows[0].criteria[1].authorizationSource='S3'
  r.closure.reportVersion=reportVersion(r.report);taskBlock(f,r,/criterion exclusion/)
})
test('prior GAP receipts require exact reconciliation and retention of discovered obligations',()=>{
  const f=taskFixture(), old=f.make().report
  old.verdict='CHANGES REQUIRED';old.findings=['Missing journey'];old.rows[0].status='MISSING'
  old.rows.push({id:'R3',sources:['S1'],status:'MISSING',criteria:[{id:'C3',status:'UNVERIFIED'}]})
  f.savePrior(old)
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Prior requirement omitted/)
  f.scope.requirements.push({id:'R3',description:'Discovered omitted journey',sources:['S1'],disposition:'required',
    criteria:[{id:'C3',description:'Actual journey',proof:'executed'}]})
  f.anchorScope()
  let r=f.make();r.report.reportId='audit-2';r.closure.reportVersion=reportVersion(r.report);taskPass(f,r)
  const valid=structuredClone(r)
  r.report.reconciles=[];r.closure.reportVersion=reportVersion(r.report);taskBlock(f,r,/prior-report/)
  r=structuredClone(valid);r.report.reconciles[0].sha256='0'.repeat(64);r.closure.reportVersion=reportVersion(r.report);taskBlock(f,r,/reconciliation/)
  f.scope.requirements[0].criteria.pop();assert.throws(()=>taskSnapshot(f.scope,f.options),/Prior criterion omitted/)
  f.scope.requirements[0].criteria.push({id:'C2',description:'Independent journey',proof:'independent-executed'})
  f.bytes.set(f.scope.priorReports[0].file,'Rewritten negative receipt');assert.throws(()=>taskSnapshot(f.scope,f.options),/Input file changed/)
})
test('final learning and every slice delivery must refer to the current report and scope',()=>{
  const f=taskFixture()
  for(const change of [
    r=>r.closure.learning.status='PENDING',r=>r.closure.learning.evidence=[],
    r=>r.closure.deliveries.pop(),r=>r.closure.deliveries[1].status='PENDING',
    r=>r.closure.deliveries[0].evidence=[],r=>r.closure.reportVersion='0'.repeat(64),
    r=>r.closure.target.head='c'.repeat(40),r=>r.closure.scopeVersion='0'.repeat(64)
  ]){const r=f.make();change(r);taskBlock(f,r)}
})
test('task gate detects live target drift during validation',()=>{
  const f=taskFixture(),r=f.make();let reads=0
  f.options.target=()=>({...r.report.target,head:++reads===1?head:'c'.repeat(40)})
  taskBlock(f,r,/changed during check/)
})
test('integrated Git target adapter is read-only and rejects wrong, dirty, stale or inaccessible checkouts',()=>{
  const ref='refs/heads/main',origin='https://github.com/DenizOner/DogruAdres.git'
  function adapter(overrides={}){
    const calls=[]
    return {calls,run:args=>{
      calls.push(args)
      assert.equal(args[0],'--no-optional-locks')
      const op=args[1]
      if(op==='check-ref-format')return ''
      if(op==='remote')return overrides.origin??origin
      if(op==='status')return overrides.dirty??''
      if(op==='rev-parse')return args.at(-1)==='HEAD^{commit}'?head:base
      if(op==='ls-remote'){
        if(overrides.offline)throw Error('Git unavailable')
        return (overrides.remote??head)+'\t'+ref+'\n'
      }
      throw Error('Unexpected or mutating command '+op)
    }}
  }
  const f=adapter()
  assert.deepEqual(readIntegratedTarget(ref,f.run),{repository:'DenizOner/DogruAdres',ref,head,tree:base})
  assert.deepEqual(f.calls.map(a=>a[1]),['check-ref-format','remote','status','rev-parse','rev-parse','ls-remote'])
  for(const patch of [{origin:'https://github.com/other/repo'},{dirty:' M AGENTS.md'},{remote:'c'.repeat(40)},{offline:true}])
    assert.throws(()=>readIntegratedTarget(ref,adapter(patch).run))
  assert.throws(()=>readIntegratedTarget('main',f.run))
})

test('anchored history rejects weakened or redefined stable criteria and lost source or delivery records',()=>{
  for(const change of [
    s=>s.requirements[0].criteria[1].proof='source',
    s=>s.requirements[0].criteria[1].description='Button exists',
    s=>s.requirements[0].description='Narrower journey',
    s=>s.requirements[0].sources.pop(),
    s=>s.sources[0].revision='v2',
    s=>s.deliveries.pop(),
    s=>s.writers.pop()
  ]){
    const f=taskFixture();change(f.scope);f.anchorScope()
    assert.throws(()=>taskSnapshot(f.scope,f.options),/Historical/)
  }
})
test('history anchor prevents dropping receipts or replacing prior scope snapshots',()=>{
  const f=taskFixture(), old=f.make().report
  f.savePrior(old)
  f.scope.priorReports=[]
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Prior report inventory/)
  f.scope.priorReports=[...f.history.reports]
  const original=f.options.history.sha256
  f.history.reports=[]
  f.bytes.set('/private/history',JSON.stringify(f.history))
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Input file changed: task history/)
  f.options.history.sha256=original
  const g=taskFixture()
  delete g.options.history
  assert.throws(()=>taskSnapshot(g.scope,g.options),/versioned input file/)
  const j=taskFixture()
  j.bytes.set(j.history.scopes[0].file,'{"rewritten":true}')
  assert.throws(()=>taskSnapshot(j.scope,j.options),/Input file changed: scope-1/)
})
test('authorized supersession retains old criterion definition and uses a new ID for changed proof',()=>{
  const f=taskFixture()
  const r=f.scope.requirements[0]
  r.sources.push('S2')
  r.criteria[1]={id:'C2',description:'Independent journey',disposition:'excluded',
    exclusion:{source:'S2',reason:'Explicit owner-approved changed acceptance'}}
  r.criteria.push({id:'C3',description:'New authorized acceptance',proof:'source'})
  f.anchorScope();taskPass(f)
  const g=taskFixture()
  g.scope.requirements[0].criteria[1]={id:'C2',description:'Independent journey',disposition:'excluded',
    exclusion:{source:'S1',reason:'Not a new authorization'}}
  g.anchorScope()
  assert.throws(()=>taskSnapshot(g.scope,g.options),/Criterion exclusion lacks additional authority/)
})
test('completion receipt binds history, report and counts; stale anchor or missing closure version blocks',()=>{
  const f=taskFixture(), r=f.make()
  const receipt=checkTask(f.scope,r.report,r.closure,f.options)
  assert.equal(receipt.reportId,r.report.reportId)
  assert.equal(receipt.historyVersion,f.options.history.sha256)
  assert.equal(receipt.reportVersion,reportVersion(r.report))
  assert.deepEqual([receipt.required,receipt.verified,receipt.excluded,receipt.requiredCriteria,receipt.verifiedCriteria,receipt.excludedCriteria,receipt.verifiedDeliveries],[1,1,1,2,2,0,2])
  r.closure.historyVersion='0'.repeat(64);taskBlock(f,r,/closure evidence/)
  const g=taskFixture(), before=g.make()
  g.scope.outcome='Updated approved outcome';g.anchorScope()
  taskBlock(g,before,/Stale/)
})
test('G01: legacy pre-history non-PASS prior report without row.criteria requires reconciliation, while PASS or post-history missing criteria blocks',()=>{
  const f=taskFixture()
  const legacyAdverse={...f.make().report,reportId:'legacy-r1',verdict:'CHANGES REQUIRED',findings:['GAP-1']}
  delete legacyAdverse.historyVersion
  delete legacyAdverse.rows[0].criteria
  f.savePrior(legacyAdverse)
  const receipt=checkTask(f.scope,f.make().report,f.make().closure,f.options)
  assert.equal(receipt.reconciledReports,1)
  const badReconcile=f.make();badReconcile.report.reconciles=[];badReconcile.closure.reportVersion=reportVersion(badReconcile.report)
  taskBlock(f,badReconcile,/Missing prior-report reconciliation/)

  const g=taskFixture()
  const postHistoryMissingCriteria={...g.make().report,reportId:'post-r1',verdict:'CHANGES REQUIRED',findings:['GAP-1']}
  delete postHistoryMissingCriteria.rows[0].criteria
  assert.throws(()=>{g.savePrior(postHistoryMissingCriteria);taskSnapshot(g.scope,g.options)},/Missing prior criterion/)

  const h=taskFixture()
  const legacyPassMissingCriteria={...h.make().report,reportId:'legacy-pass',verdict:'PASS'}
  delete legacyPassMissingCriteria.historyVersion
  delete legacyPassMissingCriteria.rows[0].criteria
  assert.throws(()=>{h.savePrior(legacyPassMissingCriteria);taskSnapshot(h.scope,h.options)},/Missing prior criterion/)
})

// Engineering Challenge transition tests (R1-R12). Boundary stamps derive from the
// exported constant so the sentinel bootstrap and the frozen boundary behave identically.
const beforeBoundary = new Date(CHALLENGE_FROM_MS - 1).toISOString()
const atBoundary = new Date(CHALLENGE_FROM_MS).toISOString()
const afterBoundary = new Date(CHALLENGE_FROM_MS + 1000).toISOString()
const challenged = (overrides = {}, stamp = afterBoundary, detail) => {
  const c = review(overrides, 9, stamp)
  c.body = withEngineeringChallengeDetail(c.body, detail)
  return c
}
test('R1 historical report before the boundary without engineering_challenge remains valid', () => {
  const historical = review({engineering_challenge:undefined}, 9, beforeBoundary)
  assert.ok(parseReviewV3(historical), 'a report created before the boundary remains valid')
})
test('R2 report exactly at the transition boundary requires engineering_challenge', () => {
  const missing = good()
  appendReview(missing, {engineering_challenge:undefined}, atBoundary)
  blocked(missing, 'PR-READY-03')
  const present = good()
  appendReview(present, {engineering_challenge:'ACCEPTABLE'}, atBoundary)
  restampGap(present)
  assert.ok(!evaluate(present).failures.includes('PR-READY-03'))
})
test('R3 post-transition report without engineering_challenge is rejected', () => {
  const s = good()
  appendReview(s, {engineering_challenge:undefined}, afterBoundary)
  blocked(s, 'PR-READY-03')
  assert.equal(parseReviewV3(review({engineering_challenge:undefined}, 1, afterBoundary)), null)
})
test('R4 historical compatibility and edited-report boundary', () => {
  const historical = review({engineering_challenge:undefined}, 9, beforeBoundary)
  assert.ok(parseReviewV3(historical), 'pre-transition v3 evidence is accepted as historical')
  const edited = { ...historical, updated_at:afterBoundary }
  assert.equal(parseReviewV3(edited), null, 'editing after the boundary requires the field')
  const requestKey = qualityRequestKey(sourceSnapshot(), 'review')
  const fixed = { ...edited, body:edited.body.replace(
    'request_key: ' + requestKey,
    'engineering_challenge: ACCEPTABLE\nrequest_key: ' + requestKey) }
  assert.ok(parseReviewV3(fixed), 'the edited report is valid once the required field is present')

  const original = reviewV1({}, 7, beforeBoundary)
  assert.notEqual(parseReview(original), null)
  const legacyEdited = { ...original, updated_at:afterBoundary, body:original.body + '\n  Edited after the boundary' }
  assert.equal(parseReview(legacyEdited), null)
  const legacyFixed = { ...legacyEdited, body:legacyEdited.body + '\nengineering_challenge: ACCEPTABLE' }
  assert.notEqual(parseReview(legacyFixed), null)
  assert.notEqual(version(legacyFixed), version(original))
})
test('R5 Category B-only report with detail passes without a blocking finding', () => {
  const s = good()
  appendReview(s, {engineering_challenge:'NON-BLOCKING-RECOMMENDATIONS'}, afterBoundary,
    'Optional benefit: simpler future change; current approach remains acceptable.')
  // The Review version changed, so refresh the final learning binding and GAP receipt.
  restampGap(s)
  const result = evaluate(s)
  assert.ok(!result.failures.includes('PR-READY-03'), JSON.stringify({
    failures:result.failures,
    review:reviewStateDiagnostics(s),
    activeReviewRequest:activeQualityRequest(s, 'review')
  }))
})
test('R6 NON-BLOCKING-RECOMMENDATIONS without an indented detail line is rejected', () => {
  const c = challenged({ engineering_challenge: 'NON-BLOCKING-RECOMMENDATIONS' }, afterBoundary)
  assert.equal(parseReview(c), null)
  const s = good(); s.comments.push({...c,id:Math.max(...s.comments.map(x => x.id)) + 1}); blocked(s, 'PR-READY-03')
})
test('R7 duplicate, malformed or inconsistent engineering_challenge values are rejected', () => {
  assert.equal(parseReview(challenged({ engineering_challenge: 'CONFIRMED-FINDINGS' }, afterBoundary)), null)
  const dup = challenged({ engineering_challenge: 'ACCEPTABLE' }, afterBoundary); dup.body += '\nengineering_challenge: ACCEPTABLE'
  assert.equal(parseReview(dup), null)
  assert.equal(parseReview(challenged({ engineering_challenge: 'PREFERENCE' }, afterBoundary)), null)
})
test('R8 Category A and B coexist with A in findings and B detail preserved', () => {
  const c = reviewV1({ verdict: 'CHANGES REQUIRED', findings: 'Category A: unjustified duplication creates maintenance risk', engineering_challenge: 'CONFIRMED-FINDINGS' }, 8, afterBoundary)
  c.body += '\n  Category B: optional extraction could simplify a future change; current structure remains acceptable.'
  const parsed = parseReview(c)
  assert.notEqual(parsed, null)
  assert.equal(parsed.engineering_challenge, 'CONFIRMED-FINDINGS')
  assert.ok(parsed.findings.includes('Category A'))
  assert.ok(c.body.includes('Category B: optional extraction'))
  const s = good(); s.comments[0] = c; blocked(s, 'PR-READY-03')
})
test('R9 both canonical UTC timestamp formats are accepted', () => {
  assert.ok(Number.isFinite(parseChallengeFrom('2026-01-02T03:04:05Z')))
  assert.ok(Number.isFinite(parseChallengeFrom('2026-01-02T03:04:05.123Z')))
  assert.equal(parseChallengeFrom(CHALLENGE_REQUIRED_FROM), CHALLENGE_FROM_MS)
})
test('R10 invalid and noncanonical timestamp formats are rejected', () => {
  for (const bad of ['', undefined, null, 42, '2026-01-02', '2026-01-02T03:04:05', '2026-01-02T03:04:05+03:00',
    '2026-01-02 03:04:05Z', '2026-01-02T03:04:05z', '2026-01-02T03:04Z', '2026-01-02T03:04:05.1234Z',
    '2026-02-30T03:04:05Z', 'not-a-date'])
    assert.throws(() => parseChallengeFrom(bad), /canonical UTC/, String(bad))
})
test('R11 invalid transition configuration fails closed at module initialization', () => {
  assert.equal(parseChallengeFrom(CHALLENGE_REQUIRED_FROM), CHALLENGE_FROM_MS)
  const dir = mkdtempSync(join(tmpdir(), 'challenge-gate-'))
  try {
    const source = readFileSync(new URL('./review-gate.mjs', import.meta.url), 'utf8')
      // Resolve every relative ESM dependency against this test module, not the
      // temporary directory receiving the intentionally invalid copy.
      .replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
        (_match, prefix, specifier, suffix) =>
          prefix + new URL(specifier, import.meta.url).href + suffix)
      .replace(/CHALLENGE_REQUIRED_FROM = '[^']*'/, "CHALLENGE_REQUIRED_FROM = 'not-canonical'")
    assert.ok(source.includes("'not-canonical'"))
    assert.doesNotMatch(source, /from\s+['"]\.{1,2}\//,
      'the isolated copy must not retain unresolved relative ESM imports')
    writeFileSync(join(dir, 'gate.mjs'), source)
    writeFileSync(join(dir, 'run.mjs'), "import './gate.mjs'\nconsole.log('IMPORTED_OK')\n")
    let status = 0, stdout = ''
    try {
      stdout = execFileSync(process.execPath, [join(dir, 'run.mjs')], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (e) {
      status = e.status
      stdout = String(e.stdout ?? '') + String(e.stderr ?? '')
    }
    assert.notEqual(status, 0)
    assert.ok(stdout.includes('Invalid CHALLENGE_REQUIRED_FROM transition boundary'),
      'the child must fail at the intended canonical-boundary guard, not at dependency resolution')
    assert.ok(!stdout.includes('ERR_MODULE_NOT_FOUND'), 'all copied module dependencies must resolve')
    assert.ok(!stdout.includes('IMPORTED_OK'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('R12 engineeringRecommendations are shape-validated, version-bound and never blocking findings', () => {
  const f = taskFixture()
  const rec = { decision: 'Separated helper', evidence: 'exact source lines', optionalBenefit: 'Simpler future change', scenario: 'Next feature touches the helper', whyCurrentAcceptable: 'Current structure is correct and tested', alternative: 'Defer extraction', tradeOffs: ['Later refactor cost'], status: 'UNVERIFIED' }
  const r = f.make(); r.report.engineeringRecommendations = [rec]; r.closure.reportVersion = reportVersion(r.report)
  taskPass(f, r)
  assert.deepEqual(r.report.findings, [])
  assert.notEqual(reportVersion(r.report), reportVersion(f.make().report))
  const bad = f.make(); bad.report.engineeringRecommendations = [{ ...rec, optionalBenefit: '' }]; bad.closure.reportVersion = reportVersion(bad.report)
  taskBlock(f, bad, /Invalid engineering recommendations/)
  const withFinding = f.make(); withFinding.report.engineeringRecommendations = [rec]; withFinding.report.findings = ['Open defect']; withFinding.closure.reportVersion = reportVersion(withFinding.report)
  taskBlock(f, withFinding)
})

// Parent-receipt hardening (Phase 1): PR/parent separation, decision ledger,
// scenario individuation, evidence-type matching, explicit non-PASS states.
test('PH1-1 PR GAP report shape cannot substitute for parent receipt',()=>{
  const f=taskFixture()
  const r=f.make(); delete r.report.kind; r.closure.reportVersion=reportVersion(r.report)
  taskBlock(f,r,/Parent Task Completion Receipt/)
  const g=f.make(); g.report.kind='pr-gap'; g.report.schema='TASK-GAP-AUDIT-v2'; g.closure.reportVersion=reportVersion(g.report)
  taskBlock(f,g)
  const h=f.make(); h.report.kind='parent-task'; h.closure.reportVersion=reportVersion(h.report); taskPass(f,h)
})
test('PH1-2 wrong parent identity and missing independent audit block',()=>{
  const f=taskFixture()
  const r=f.make(); r.report.task='other-parent'; r.closure.reportVersion=reportVersion(r.report); taskBlock(f,r,/Stale or wrong/)
  const g=f.make(); g.report.verdict='BLOCKED'; g.closure.reportVersion=reportVersion(g.report); taskBlock(f,g)
  const h=f.make(); h.report.verdict='CHANGES REQUIRED'; h.closure.reportVersion=reportVersion(h.report); taskBlock(f,h)
})
test('PH1-3 UNVERIFIED, BLOCKED and FAILED row or criterion states never PASS',()=>{
  const f=taskFixture()
  for(const change of [
    r=>r.report.rows[0].status='UNVERIFIED',
    r=>r.report.rows[0].status='BLOCKED',
    r=>r.report.rows[0].criteria[0].status='FAILED',
    r=>r.report.rows[0].criteria[0].status='BLOCKED',
    r=>r.report.rows[0].criteria[0].status='UNVERIFIED',
    r=>r.report.rows[0].criteria[0].status='MISSING',
  ]){ const r=f.make(); change(r); r.closure.reportVersion=reportVersion(r.report); taskBlock(f,r) }
})
test('PH1-4 Decision and Source Ledger is required and unresolved conflicts block',()=>{
  const f=taskFixture(); f.scope.decisionLedger=[]
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Decision and Source Ledger/)
  const g=taskFixture()
  g.scope.decisionLedger[0].governing=false
  g.scope.decisionLedger.push({id:'DL2',decision:'Conflicting older scope',sourceId:'S3',date:'2026-11-01',status:'APPROVED',conflictsWith:['DL1'],affectedRequirements:['R1']})
  g.scope.decisionLedger[0].conflictsWith=['DL2']
  g.anchorScope()
  assert.throws(()=>taskSnapshot(g.scope,g.options),/Unresolved decision conflict/)
  const h=taskFixture()
  h.scope.decisionLedger[0].governing=false
  h.scope.decisionLedger.push({id:'DL2',decision:'Conflicting older scope',sourceId:'S3',date:'2026-11-01',status:'SUPERSEDED',conflictsWith:['DL1'],affectedRequirements:['R1']})
  h.scope.decisionLedger[0].conflictsWith=['DL2']; h.scope.decisionLedger[0].governing=true
  h.anchorScope(); taskPass(h)
  const bad=taskFixture()
  bad.scope.decisionLedger[0].sourceId='S3'; bad.anchorScope()
  assert.throws(()=>taskSnapshot(bad.scope,bad.options),/authorization-kind|REJECTED|Governing/)
})
test('PH1-5 each declared scenario needs its own VERIFIED row; grouped summary cannot PASS',()=>{
  const f=taskFixture()
  delete f.scope.scenarioDeclaration
  f.scope.scenarios=[{id:'E2E-01',requirementId:'R1',criterionId:'C1'},{id:'E2E-02',requirementId:'R1',criterionId:'C2'},{id:'E2E-03',requirementId:'R1'}]
  f.anchorScope()
  const missing=f.make(); missing.closure.reportVersion=reportVersion(missing.report); taskBlock(f,missing,/scenario/)
  const full=f.make(); full.report.scenarioRows=f.scope.scenarios.map(s=>({id:s.id,status:'VERIFIED',evidence:['actual journey evidence']}));
  full.closure.reportVersion=reportVersion(full.report); taskPass(f,full)
  const unverified=f.make(); unverified.report.scenarioRows=f.scope.scenarios.map(s=>({id:s.id,status:'UNVERIFIED',evidence:['x']}));
  unverified.closure.reportVersion=reportVersion(unverified.report); taskBlock(f,unverified,/Unverified scenario/)
})
test('PH1-6 browser-required criterion rejects API-only evidence',()=>{
  const freshBrowserTask=()=>{
    const f=taskFixture()
    // Simulate a task whose criterion was browser-typed from intake: reset
    // the fixture custody so the anchored history starts from this scope.
    f.scope.requirements[0].criteria[1]={id:'C2',description:'Independent journey',proof:'browser-executed',proofKinds:['browser-executed']}
    f.history.scopes=[]; f.history.reports=[]; f.anchorScope()
    return f
  }
  const f=freshBrowserTask()
  const apiOnly=f.make(); apiOnly.report.rows[0].criteria[1].proof='executed'; apiOnly.closure.reportVersion=reportVersion(apiOnly.report); taskBlock(f,apiOnly)
  const browser=f.make(); browser.report.rows[0].criteria[1].proof='browser-executed'; browser.closure.reportVersion=reportVersion(browser.report); taskPass(f,browser)
  const badScope=taskFixture()
  badScope.scope.requirements[0].criteria[1]={id:'C2',description:'Independent journey',proof:'executed',proofKinds:['browser-executed']}
  badScope.history.scopes=[]; badScope.history.reports=[]; badScope.anchorScope()
  assert.throws(()=>taskSnapshot(badScope.scope,badScope.options),/proofKinds/)
})
test('PH1-7 receipt explicitly declares metadata-only scope',()=>{
  const f=taskFixture(), receipt=checkTask(f.scope,f.make().report,f.make().closure,f.options)
  assert.equal(receipt.receiptKind,'parent-task')
  assert.equal(receipt.metadataOnly,true)
  assert.equal(receipt.semanticGuarantee,false)
})
test('PH1-8 historical scope without ledger anchors to current ledger scope (migration)',()=>{
  const f=taskFixture()
  const ledger=f.scope.decisionLedger
  delete f.scope.decisionLedger; f.anchorScope()
  f.scope.decisionLedger=ledger; f.anchorScope()
  taskPass(f)
})
test('PH1-9 circular supersedes chain blocks snapshot',()=>{
  const f=taskFixture()
  f.scope.decisionLedger.push({id:'DL2',decision:'Older text',sourceId:'S3',date:'2026-11-01',status:'APPROVED',supersedes:['DL1'],affectedRequirements:['R1']})
  f.scope.decisionLedger[0].supersedes=['DL2']
  f.anchorScope()
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Circular decision supersedes/)
})
test('PH1-10 dropping anchored ledger entry or scenario blocks snapshot',()=>{
  const f=taskFixture()
  f.scope.decisionLedger.push({id:'DL2',decision:'Later superseded text',sourceId:'S3',date:'2026-11-15',status:'SUPERSEDED',affectedRequirements:['R1']})
  delete f.scope.scenarioDeclaration
  f.scope.scenarios=[{id:'E2E-01',requirementId:'R1',criterionId:'C1'}]
  f.anchorScope()
  f.scope.decisionLedger=f.scope.decisionLedger.filter(e=>e.id!=='DL2')
  f.anchorScope()
  assert.throws(()=>taskSnapshot(f.scope,f.options),/Historical decision ledger entry omitted/)
  const g=taskFixture()
  delete g.scope.scenarioDeclaration
  g.scope.scenarios=[{id:'E2E-01',requirementId:'R1',criterionId:'C1'}]
  g.anchorScope()
  delete g.scope.scenarios
  g.scope.scenarioDeclaration={status:'none-applicable',reason:'Attempted switch must not drop anchored scenarios',sourceIds:['S1']}
  g.anchorScope()
  assert.throws(()=>taskSnapshot(g.scope,g.options),/Historical scenario omitted/)
})
test('PH1-12 allow-list PASS receipt is retainable as prior report (A3 regression)',()=>{
  const f=taskFixture()
  f.scope.requirements[0].criteria[0]={id:'C1',description:'Real execution',proof:'executed',proofKinds:['executed','browser-executed']}
  f.history.scopes=[]; f.history.reports=[]; f.anchorScope()
  const first=f.make()
  first.report.rows[0].criteria[0].proof='browser-executed'
  first.closure.reportVersion=reportVersion(first.report)
  taskPass(f,first)
  f.savePrior(first.report)
  const second=f.make(); second.report.reportId='audit-2'
  second.report.rows[0].criteria[0].proof='browser-executed'
  second.closure.reportVersion=reportVersion(second.report)
  taskPass(f,second)
})
test('PH1-13 invalid ledger calendar dates fail closed with gate message',()=>{
  for(const bad of ['2026-02-30','2026-13-01','2026-02-29','2026/01/01']){
    const f=taskFixture(); f.scope.decisionLedger[0].date=bad; f.history.scopes=[]; f.history.reports=[]; f.anchorScope()
    assert.throws(()=>taskSnapshot(f.scope,f.options),/Invalid decision ledger entry/)
  }
  const ok=taskFixture(); ok.scope.decisionLedger[0].date='2024-02-29'; ok.history.scopes=[]; ok.history.reports=[]; ok.anchorScope()
  taskPass(ok)
})
test('PH1-11 proofKinds allow-list governs acceptable evidence types',()=>{
  const f=taskFixture()
  f.scope.requirements[0].criteria[1]={id:'C2',description:'Independent journey',proof:'executed',proofKinds:['executed','browser-executed']}
  f.history.scopes=[]; f.history.reports=[]; f.anchorScope()
  const browser=f.make(); browser.report.rows[0].criteria[1].proof='browser-executed'; browser.closure.reportVersion=reportVersion(browser.report); taskPass(f,browser)
  const sourceOnly=f.make(); sourceOnly.report.rows[0].criteria[1].proof='source'; sourceOnly.closure.reportVersion=reportVersion(sourceOnly.report); taskBlock(f,sourceOnly,/Missing required proof/)
})
test('PH1-14 scenario declaration is mandatory: absent or empty inventory without reasoned declaration fails closed',()=>{
  const missing=taskFixture(); delete missing.scope.scenarioDeclaration; missing.history.scopes=[]; missing.anchorScope()
  assert.throws(()=>taskSnapshot(missing.scope,missing.options),/Missing scenario declaration/)
  const empty=taskFixture(); delete empty.scope.scenarioDeclaration; empty.scope.scenarios=[]; empty.history.scopes=[]; empty.anchorScope()
  assert.throws(()=>taskSnapshot(empty.scope,empty.options),/Missing scenario declaration/)
  const noReason=taskFixture(); noReason.scope.scenarioDeclaration={status:'none-applicable',reason:'',sourceIds:['S1']}; noReason.history.scopes=[]; noReason.anchorScope()
  assert.throws(()=>taskSnapshot(noReason.scope,noReason.options),/Invalid scenario none-applicable declaration/)
  const unknownSource=taskFixture(); unknownSource.scope.scenarioDeclaration={status:'none-applicable',reason:'No named scenarios in sources',sourceIds:['S-UNKNOWN']}; unknownSource.history.scopes=[]; unknownSource.anchorScope()
  assert.throws(()=>taskSnapshot(unknownSource.scope,unknownSource.options),/Invalid scenario none-applicable declaration/)
  const both=taskFixture(); both.scope.scenarios=[{id:'E2E-01',requirementId:'R1',criterionId:'C1'}]; both.history.scopes=[]; both.anchorScope()
  assert.throws(()=>taskSnapshot(both.scope,both.options),/Ambiguous scenario declaration/)
  const ok=taskFixture(); taskPass(ok)
  const strayRows=ok.make(); strayRows.report.scenarioRows=[{id:'E2E-99',status:'VERIFIED',evidence:['fabricated']}]; strayRows.closure.reportVersion=reportVersion(strayRows.report); taskBlock(ok,strayRows,/Unexpected scenario evidence/)
  const emptyRows=ok.make(); emptyRows.report.scenarioRows=[]; emptyRows.closure.reportVersion=reportVersion(emptyRows.report); taskPass(ok,emptyRows)
})

test('review gate: confirmed same execution blocks; missing or invalid identity is informational', () => {
  const same = good()
  appendReview(same, { writer_session_ids: 'shared-session', reviewer_session_id: 'shared-session' })
  blocked(same, 'PR-READY-03')
  for (const fields of [
    { writer_session_ids: 'writer-session,writer-session', reviewer_session_id: 'reviewer-session' },
    { writer_session_ids: '', reviewer_session_id: 'reviewer-session' },
    { writer_session_ids: 'UNVERIFIED', reviewer_session_id: 'reviewer-session' },
    { writer_session_ids: 'writer-session', reviewer_session_id: '' },
    { writer_session_ids: 'writer-session', reviewer_session_id: 'reviewer-session,other-session' },
    { writer_session_ids: 'writer-session', reviewer_session_id: 'reviewer-session', reviewer_provenance: 'UNKNOWN' }
  ]) {
    const s = good()
    appendReview(s, fields)
    assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
    assert.equal(reviewStateDiagnostics(s).reports.at(-1).independence, 'UNVERIFIED')
  }
  const missing = good()
  appendReview(missing, {
    writer_session_ids:'', reviewer_session_id:'', reviewer_provenance:'', independence:'UNVERIFIED'
  })
  assert.ok(!evaluate(missing).failures.includes('PR-READY-03'))
  assert.equal(reviewStateDiagnostics(missing).reports.at(-1).independence, 'UNVERIFIED')
})
test('review gate: distinct IDs without reviewer provenance remain UNVERIFIED', () => {
  const s = good()
  appendReview(s, {
    writer_session_ids:'writer-session-A', reviewer_session_id:'reviewer-session-B',
    reviewer_provenance:'', independence:'UNVERIFIED'
  })
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
  assert.equal(reviewStateDiagnostics(s).reports.at(-1).independence, 'UNVERIFIED')
})
test('review gate: same denizoner account with distinct sessions still passes PR-READY-03', () => {
  const s = good(); appendReview(s, { writer_session_ids: 'writer-session-A', reviewer_session_id: 'reviewer-session-B' })
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
})
test('final check accepts UNVERIFIED review and GAP identity; confirmed same-execution review still blocks', () => {
  const s = good()

  // No usable execution IDs: both reports remain transparent about uncertainty.
  appendReview(s, {
    writer_session_ids: 'UNVERIFIED',
    reviewer_session_id: '',
    reviewer_provenance: 'UNKNOWN',
    independence: 'UNVERIFIED'
  })
  restampGap(s)
  const currentGap = latestGapComment(s)
  updateLatestGapComment(s, {
    writer_session_ids: 'UNVERIFIED',
    reviewer_session_id: '',
    reviewer_provenance: 'UNKNOWN',
    independence: 'UNVERIFIED',
    feedbackVersion: gapFeedbackVersion(s),
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
    learning_checkpoint_version: learningCheckpointVersion(s.body)
  })

  const inventory = feedbackInventory(s)
  const assessment = {
    pr: inventory.pr,
    head: inventory.head,
    base: inventory.base,
    main: inventory.main,
    feedbackVersion: inventory.feedbackVersion,
    mode: 'normal',
    dispositions: inventory.items.filter(item => !item.automaticDisposition).map(item => ({
      key: item.key,
      version: item.version,
      status: item.adverse ? 'fixed' : 'informational',
      evidence: 'Current exact-target record reviewed; no unresolved adverse finding.'
    }))
  }
  assert.deepEqual(evaluateStage(s, 'check', assessment).failures, [])

  // A positively identified writer/reviewer execution collision is different:
  // the parser upgrades even a claimed UNVERIFIED value to NOT_INDEPENDENT.
  const collision = good()
  appendReview(collision, {
    writer_session_ids: 'same-execution',
    reviewer_session_id: 'same-execution',
    reviewer_provenance: 'same execution',
    independence: 'UNVERIFIED'
  })
  assert.equal(reviewStateDiagnostics(collision).reports.at(-1).independence, 'NOT_INDEPENDENT')
  blocked(collision, 'PR-READY-03')
})

test('a GAP report answering the active request with the wrong HEAD/base is explicitly blocked', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "a GAP report answering the active request with the wrong HEAD/base is explicitly blocked", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = good()
  const requestKey = qualityRequestKey(s, 'gap')
  const report = gapFor(s, { HEAD_SHA:base }, 900, late)
  assert.equal(parseGapReportV4(report)?.request_key, requestKey)
  s.comments.push(report)
  assert.equal(currentGapReport(s)?.verdict, 'INVALID')
  blocked(s, 'PR-GAP-01')
})

test('GAP gate: only a positively identified same execution blocks; UNVERIFIED identity is informational', () => {
  const same = good()
  updateLatestGapComment(same, { writer_session_ids: 'shared-session', reviewer_session_id: 'shared-session' })
  blocked(same, 'PR-GAP-01')
  const distinct = good()
  updateLatestGapComment(distinct, { writer_session_ids: 'writer-session-A', reviewer_session_id: 'reviewer-session-B' })
  assert.ok(!evaluate(distinct, { requireLearning: false }).failures.includes('PR-GAP-01'))
  for (const fields of [
    { writer_session_ids: '', reviewer_session_id: '', independence: 'UNVERIFIED' },
    { writer_session_ids: 'UNVERIFIED', reviewer_session_id: 'reviewer-session', independence: 'UNVERIFIED' },
    { writer_session_ids: 'writer-session', reviewer_session_id: 'writer-session — execution URL', independence: 'UNVERIFIED' },
    { writer_session_ids: 'writer-session', reviewer_session_id: 'reviewer-session',
      reviewer_provenance: 'UNKNOWN', independence: 'VERIFIED' }
  ]) {
    const unverified = good()
    updateLatestGapComment(unverified, fields)
    assert.ok(!evaluate(unverified, { requireLearning: false }).failures.includes('PR-GAP-01'))
    assert.equal(parseGapReportV4(latestGapComment(unverified)).independence, 'UNVERIFIED')
  }
  const omitted = good()
  updateLatestGapComment(omitted, {
    writer_session_ids:'', reviewer_session_id:'', reviewer_provenance:'', independence:'UNVERIFIED'
  })
  assert.ok(!evaluate(omitted, { requireLearning: false }).failures.includes('PR-GAP-01'))
  const parsedOmitted = parseGapReportV4(latestGapComment(omitted))
  assert.equal(parsedOmitted.independence, 'UNVERIFIED')
})
test('GAP gate: distinct IDs without reviewer provenance remain UNVERIFIED', () => {
  const s = good()
  updateLatestGapComment(s, {
    writer_session_ids:'writer-session-A', reviewer_session_id:'reviewer-session-B',
    reviewer_provenance:'', independence:'UNVERIFIED'
  })
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-GAP-01'))
  assert.equal(parseGapReportV4(latestGapComment(s)).independence, 'UNVERIFIED')
})

test('review gate: malformed reviewer identity is UNVERIFIED and non-blocking', () => {
  for (const reviewer_session_id of ['writer-session — 16.12.2026','writer-session | execution-reference','reviewer-session,other-session']) {
    const s = good()
    appendReview(s, { writer_session_ids: 'writer-session', reviewer_session_id })
    assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
    assert.equal(reviewStateDiagnostics(s).reports.at(-1).independence, 'UNVERIFIED')
  }
})
test('review gate: reviewer description in separate provenance field with clean ID passes PR-READY-03', () => {
  const s = good()
  appendReview(s, { writer_session_ids: 'writer-session', reviewer_session_id: 'reviewer-session', transport: 'relay' })
  // provenance/execution reference is carried outside the identity field; identity stays opaque.
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
})
test('GAP gate: malformed reviewer identity is UNVERIFIED and non-blocking', () => {
  const s = good()
  updateLatestGapComment(s, { writer_session_ids: 'writer-session',
    reviewer_session_id: 'writer-session https://ci.example.com/exec/123',
    independence: 'UNVERIFIED' })
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-GAP-01'))
})
test('gap gate: distinct opaque sessions pass PR-GAP-01', () => {
  const s = good(); updateLatestGapComment(s, { writer_session_ids: 'writer-session-A', reviewer_session_id: 'reviewer-session-B' })
  assert.ok(!evaluate(s, { requireLearning: false }).failures.includes('PR-GAP-01'))
})

// F5: Review Gate retry mechanism exercised in the real fetchProofVerifications decision flow.
// Production's `api` is sync (gh execFileSync), so the injected apiImpl is sync here to mirror it.
function reusedPlan(overrides = {}) {
  const job = {
    context: 'b22-browser-core',
    decision: 'REUSED',
    proofRunId: '777',
    proofAttempt: 1,
    proofJobName: 'B22 browser acceptance and document scanner — Chrome and ClamAV',
    proofHeadSha: head,
    proofJobId: 555,
    proofCheckRunId: 666,
    ...overrides,
  }
  return { schema: 'CI-IMPACT-PLAN-v1', repository: 'DenizOner/DogruAdres', pr: 1, headSha: head,
    baseSha: base, mainSha: base, mergeTreeId: 'e'.repeat(40), mode: 'impact-scoped',
    reason: 'impact_classified', jobs: { 'b22-browser-core': job } }
}
const runDoc = { id: 777, workflow_id: FOUNDATION_WORKFLOW_ID, path: FOUNDATION_WORKFLOW_PATH,
  name: FOUNDATION_WORKFLOW_NAME, event: 'pull_request', run_attempt: 1, status: 'completed',
  conclusion: 'success', repository: { full_name: 'DenizOner/DogruAdres' }, head_sha: head }
const jobDoc = { id: 555, name: 'B22 browser acceptance and document scanner — Chrome and ClamAV',
  check_run_url: 'https://api.github.com/repos/DenizOner/DogruAdres/check-runs/666',
  run_id: 777, run_attempt: 1, status: 'completed', conclusion: 'success', head_sha: head,
  workflow_name: FOUNDATION_WORKFLOW_NAME }
test('review gate: retry 502 → 200 verifies producer (real fetchProofVerifications flow)', () => {
  let runCalls = 0, jobsCalls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) {
        runCalls++
        if (runCalls === 1) throw Object.assign(new Error('GitHub Actions API HTTP 502'), { status: 502 })
        return runDoc
      }
      if (path.includes('/attempts/1/jobs')) {
        jobsCalls++
        if (jobsCalls === 1) throw Object.assign(new Error('GitHub Actions API HTTP 502'), { status: 502 })
        return { jobs: [jobDoc], total_count: 1 }
      }
      throw new Error('unexpected path: ' + path)
    },
  })
  assert.equal(runCalls, 2)
  assert.equal(jobsCalls, 2)
  assert.equal(out['b22-browser-core'].verified, true)
})
test('review gate: continuous 502 exhausts retry → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('GitHub Actions API HTTP 502'), { status: 502 }) },
  })
  assert.equal(calls, 3) // maxAttempts = 3
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: HTTP 403 is not retried → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('forbidden'), { status: 403 }) },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: wrong run identity is not retried → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return { ...runDoc, id: 999 }
      return { jobs: [jobDoc], total_count: 1 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: duplicate job → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return runDoc
      return { jobs: [jobDoc, { ...jobDoc, id: 556 }], total_count: 2 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: malformed JSON / bad batch → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return runDoc
      throw new SyntaxError('Unexpected token')
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: 503 → 200 verifies producer (retry)', () => {
  let runCalls = 0, jobsCalls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) {
        runCalls++
        if (runCalls === 1) throw Object.assign(new Error('GitHub Actions API HTTP 503'), { status: 503 })
        return runDoc
      }
      if (path.includes('/attempts/1/jobs')) {
        jobsCalls++
        if (jobsCalls === 1) throw Object.assign(new Error('GitHub Actions API HTTP 503'), { status: 503 })
        return { jobs: [jobDoc], total_count: 1 }
      }
      throw new Error('unexpected path: ' + path)
    },
  })
  assert.equal(runCalls, 2)
  assert.equal(jobsCalls, 2)
  assert.equal(out['b22-browser-core'].verified, true)
})
test('review gate: network reset → retried and verified', () => {
  let runCalls = 0, jobsCalls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) {
        runCalls++
        if (runCalls === 1) throw Object.assign(new Error('connect ECONNRESET 127.0.0.1:443'), { code: 'ECONNRESET' })
        return runDoc
      }
      if (path.includes('/attempts/1/jobs')) {
        jobsCalls++
        return { jobs: [jobDoc], total_count: 1 }
      }
      throw new Error('unexpected path: ' + path)
    },
  })
  assert.equal(runCalls, 2)
  assert.equal(jobsCalls, 1)
  assert.equal(out['b22-browser-core'].verified, true)
})
test('review gate: continuous 503 exhausts retry → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('GitHub Actions API HTTP 503'), { status: 503 }) },
  })
  assert.equal(calls, 3)
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: HTTP 400 is not retried → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('GitHub Actions API HTTP 400'), { status: 400 }) },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: HTTP 401 is not retried → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('GitHub Actions API HTTP 401'), { status: 401 }) },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: HTTP 404 is not retried → verified:false', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { calls++; throw Object.assign(new Error('GitHub Actions API HTTP 404'), { status: 404 }) },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: wrong workflow ID/path → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return runDoc
      return { jobs: [{ ...jobDoc, name: 'other-workflow-name' }], total_count: 1 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: wrong attempt → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return { ...runDoc, run_attempt: 2 }
      return { jobs: [jobDoc], total_count: 1 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: wrong job ID/name → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return runDoc
      return { jobs: [{ ...jobDoc, id: 999, head_sha: 'z'.repeat(40) }], total_count: 1 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: missing pagination → verified:false', () => {
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) return runDoc
      if (path.includes('page=1')) return { jobs: [jobDoc], total_count: 2 }
      return { jobs: [], total_count: 2 }
    },
  })
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: sleepImpl called bounded times (no unbounded sleep)', () => {
  let sleeps = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => { throw Object.assign(new Error('GitHub Actions API HTTP 502'), { status: 502 }) },
    sleepImpl: () => { sleeps++ },
  })
  assert.equal(sleeps, 2, 'sleep called exactly maxAttempts-1 times')
  assert.equal(out['b22-browser-core'].verified, false)
})
test('review gate: invalid maxAttempts / backoffMs throw', () => {
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), maxAttempts: 0 }), /Invalid maxAttempts/)
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), maxAttempts: 5 }), /Invalid maxAttempts/)
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), maxAttempts: NaN }), /Invalid maxAttempts/)
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), backoffMs: 0 }), /Invalid backoffMs/)
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), backoffMs: 30001 }), /Invalid backoffMs/)
  assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), backoffMs: NaN }), /Invalid backoffMs/)
})

test('review gate: outer 403 + nested ECONNRESET is NOT retried (outer status takes precedence)', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => {
      calls++
      const cause = Object.assign(new Error('connect ECONNRESET 127.0.0.1:443'), { code: 'ECONNRESET' })
      throw Object.assign(new Error('GitHub Actions API HTTP 403'), { status: 403, cause })
    },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})

test('review gate: outer 503 + nested generic cause IS retried (outer transient status takes precedence)', () => {
  let runCalls = 0, jobsCalls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (path) => {
      if (path.endsWith('/actions/runs/777')) {
        runCalls++
        if (runCalls === 1) {
          const cause = new Error('some generic failure')
          throw Object.assign(new Error('GitHub Actions API HTTP 503'), { status: 503, cause })
        }
        return runDoc
      }
      if (path.includes('/attempts/1/jobs')) {
        jobsCalls++
        return { jobs: [jobDoc], total_count: 1 }
      }
      throw new Error('unexpected path: ' + path)
    },
  })
  assert.equal(runCalls, 2)
  assert.equal(jobsCalls, 1)
  assert.equal(out['b22-browser-core'].verified, true)
})

test('review gate: outer 403 with nested transient network cause does NOT retry', () => {
  let calls = 0
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => {
      calls++
      const cause = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' })
      throw Object.assign(new Error('forbidden'), { status: 403, cause })
    },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})

test('review gate: circular nested cause chain terminates safely', () => {
  let calls = 0
  const a = new Error('a')
  const b = Object.assign(new Error('b'), { cause: a })
  a.cause = b // circular
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: () => {
      calls++
      throw a
    },
  })
  assert.equal(calls, 1)
  assert.equal(out['b22-browser-core'].verified, false)
})

// F4: Production GitHub CLI adapter normalization + retry path via createGhRunner
test('F4: real execFileSync HTTP 502 (exit status=1, stderr HTTP 502) retries and succeeds via createGhRunner', () => {
  let runCalls = 0
  const sleeps = []
  const ghRun = createGhRunner((cmd, args) => {
    assert.equal(cmd, 'gh')
    const apiPath = args[1]
    if (apiPath.endsWith('/actions/runs/777')) {
      runCalls++
      if (runCalls === 1) {
        throw Object.assign(new Error('Command failed: gh api ...'), {
          status: 1,
          stderr: 'gh: Bad Gateway (HTTP 502)\n',
          stdout: '',
        })
      }
      return JSON.stringify(runDoc)
    }
    if (apiPath.includes('/attempts/1/jobs')) {
      return JSON.stringify({ jobs: [jobDoc], total_count: 1 })
    }
    throw new Error('unexpected path: ' + apiPath)
  })
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => ghRun(['api', p]),
    sleepImpl: (ms) => sleeps.push(ms),
    backoffMs: 250,
  })
  assert.equal(runCalls, 2)
  assert.deepEqual(sleeps, [250])
  assert.equal(out['b22-browser-core'].verified, true)
})

test('F4: real execFileSync Buffer stderr HTTP 503 retries and succeeds via createGhRunner', () => {
  let runCalls = 0
  const sleeps = []
  const ghRun = createGhRunner((cmd, args) => {
    const apiPath = args[1]
    if (apiPath.endsWith('/actions/runs/777')) {
      runCalls++
      if (runCalls === 1) {
        throw Object.assign(new Error('Command failed'), {
          status: 1,
          stderr: Buffer.from('gh: Service Unavailable (HTTP 503)\n'),
          stdout: Buffer.alloc(0),
        })
      }
      return JSON.stringify(runDoc)
    }
    return JSON.stringify({ jobs: [jobDoc], total_count: 1 })
  })
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => ghRun(['api', p]),
    sleepImpl: (ms) => sleeps.push(ms),
    backoffMs: 100,
  })
  assert.equal(runCalls, 2)
  assert.deepEqual(sleeps, [100])
  assert.equal(out['b22-browser-core'].verified, true)
})

test('F4: real execFileSync HTTP 403 (exit status=1, stderr HTTP 403) does NOT retry', () => {
  let calls = 0
  const sleeps = []
  const ghRun = createGhRunner(() => {
    calls++
    throw Object.assign(new Error('Command failed'), {
      status: 1,
      stderr: 'gh: Resource not accessible by integration (HTTP 403)\n',
      cause: Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' }),
    })
  })
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => ghRun(['api', p]),
    sleepImpl: (ms) => sleeps.push(ms),
  })
  assert.equal(calls, 1)
  assert.deepEqual(sleeps, [])
  assert.equal(out['b22-browser-core'].verified, false)
})

test('F4: ENOENT, SIGTERM, malformed JSON, and empty stdout do NOT retry', () => {
  for (const fixtureErr of [
    Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' }),
    Object.assign(new Error('killed'), { status: null, signal: 'SIGTERM', stderr: '' }),
  ]) {
    let calls = 0
    const ghRun = createGhRunner(() => { calls++; throw fixtureErr })
    const out = fetchProofVerifications({
      planDoc: reusedPlan(),
      apiImpl: (p) => ghRun(['api', p]),
      sleepImpl: () => { throw new Error('must not sleep') },
    })
    assert.equal(calls, 1)
    assert.equal(out['b22-browser-core'].verified, false)
  }
  for (const badStdout of ['{not-json', '']) {
    let calls = 0
    const ghRun = createGhRunner(() => { calls++; return badStdout })
    const out = fetchProofVerifications({
      planDoc: reusedPlan(),
      apiImpl: (p) => ghRun(['api', p]),
      sleepImpl: () => { throw new Error('must not sleep') },
    })
    assert.equal(calls, 1)
    assert.equal(out['b22-browser-core'].verified, false)
  }
})

test('F4: normalizeGhCliError separates processExitCode from httpStatus and redacts tokens in stderr', () => {
  const fakeTok = 'ghp_' + '1234567890abcdef'
  const norm = normalizeGhCliError(Object.assign(new Error('failed'), {
    status: 1,
    stderr: `gh: Bad Gateway (HTTP 502) token=${fakeTok} Authorization: Bearer secret123`,
  }))
  assert.equal(norm.processExitCode, 1)
  assert.equal(norm.httpStatus, 502)
  assert.ok(!norm.stderr.includes(fakeTok))
  assert.ok(!norm.stderr.includes('secret123'))
  assert.ok(norm.stderr.includes('[REDACTED]'))
})

test('client.load identifies the exact paginated GitHub read that returns HTTP 403', t => {
  reportTestContext(t, {
    initialState:{ pr:956, readStage:'live source-feedback pagination' },
    inputData:{ endpoint:'GET /issues/956/comments?per_page=100', httpStatus:403 },
    intermediateGateResults:[],
    expected:{ failingEndpointIdentified:true, authorizationFailureNotRetried:true, sourceReadFailsClosed:true },
    actual:{ status:'RUNNING' }
  });
  const headSha = 'a'.repeat(40)
  const baseSha = 'b'.repeat(40)
  const failedPath = 'repos/DenizOner/DogruAdres/issues/956/comments?per_page=100'
  const permissionError = Object.assign(
    new Error('gh: Resource not accessible by integration (HTTP 403)'),
    { httpStatus:403, processExitCode:1 },
  )
  const calls = []

  const run = args => {
    calls.push(args)
    if (args[0] === 'pr' && args[1] === 'view') return {
      headRefOid:headSha, baseRefOid:baseSha, baseRefName:'main',
      isDraft:true, mergeable:'MERGEABLE', state:'OPEN',
      reviewDecision:null, body:'', author:'maintainer', createdAt:early,
    }
    if (args[0] === 'api' && args[1] === 'repos/DenizOner/DogruAdres/pulls/956')
      return { head:{ repo:{ full_name:'DenizOner/DogruAdres' } } }
    if (args[0] === 'api' && args[1] === 'repos/DenizOner/DogruAdres/commits/' + headSha)
      return { commit:{ committer:{ date:done } } }
    if (args[0] === 'api' && args[1] === 'repos/DenizOner/DogruAdres/branches/main')
      return { commit:{ sha:baseSha } }
    if (args[0] === 'api' && args[1] === 'repos/DenizOner/DogruAdres/compare/' + baseSha + '...' + headSha)
      return { behind_by:0 }
    if (args[0] === 'api' && args[1] === '--paginate' && args[2] === '--slurp' && args[3] === failedPath)
      throw permissionError
    throw Error('Unexpected GitHub operation: ' + JSON.stringify(args))
  }

  assert.throws(
    () => client(run).load(956, { includeCi:false }),
    error => {
      assert.equal(error.name, 'GitHubOperationError')
      assert.match(error.message, /GET \(paginated\) repos\/DenizOner\/DogruAdres\/issues\/956\/comments\?per_page=100/)
      assert.match(error.message, /Resource not accessible by integration/)
      assert.equal(error.httpStatus, 403)
      assert.equal(error.processExitCode, 1)
      assert.equal(error.cause, permissionError)
      return true
    },
  )
  assert.ok(calls.some(args => args[0] === 'api' && args[1] === '--paginate' && args[3] === failedPath))
})

test('GitHub read failures retain a sanitized operation path and original HTTP classification', t => {
  reportTestContext(t, {
    initialState:{ operation:'GitHub API read wrapper', failure:'HTTP 403 permission response' },
    inputData:{ operationPath:'GET /issues/956/comments', sensitiveCredential:'synthetic token fixture' },
    intermediateGateResults:[],
    expected:{ operationPathPreserved:true, originalStatusPreserved:true, credentialsRedacted:true },
    actual:{ status:'RUNNING' }
  });
  const fakeToken = 'ghp_' + '0123456789abcdef'
  const source = normalizeGhCliError(Object.assign(new Error('gh request failed'), {
    status: 1,
    stderr: 'gh: Resource not accessible by integration (HTTP 403) token=' + fakeToken + ' Authorization: Bearer hidden-value\n',
  }))

  assert.throws(
    () => withGitHubOperationContext(
      'GET repos/DenizOner/DogruAdres/issues/956/comments?per_page=100',
      () => { throw source },
    ),
    error => {
      assert.equal(error.name, 'GitHubOperationError')
      assert.match(error.message, /GET repos\/DenizOner\/DogruAdres\/issues\/956\/comments/)
      assert.match(error.message, /Resource not accessible by integration/)
      assert.equal(error.httpStatus, 403)
      assert.equal(error.processExitCode, 1)
      assert.ok(!error.message.includes(fakeToken))
      assert.ok(!error.message.includes('hidden-value'))
      assert.equal(error.cause, source)
      return true
    },
  )
})

test('F4: maxTotalWaitMs validation and total wait budget exhaustion fail closed', () => {
  for (const mtw of [0, -1, NaN, Infinity, 120001, '120000', true]) {
    assert.throws(() => fetchProofVerifications({ planDoc: reusedPlan(), maxTotalWaitMs: mtw }), /Invalid maxTotalWaitMs/)
  }
  let calls = 0
  const sleeps = []
  const out = fetchProofVerifications({
    planDoc: reusedPlan(),
    maxAttempts: 4,
    backoffMs: 500,
    maxTotalWaitMs: 600,
    sleepImpl: (ms) => sleeps.push(ms),
    apiImpl: () => {
      calls++
      throw Object.assign(new Error('HTTP 502'), { status: 502 })
    },
  })
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [500])
  assert.equal(out['b22-browser-core'].verified, false)
})

test('F4: pagination completeness and duplicate job across pages', () => {
  const page1 = { jobs: [{ id: 1, name: 'other-job' }], total_count: 2 }
  const page2 = { jobs: [jobDoc], total_count: 2 }
  const okOut = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => {
      if (p.endsWith('/actions/runs/777')) return runDoc
      if (p.endsWith('page=1')) return page1
      if (p.endsWith('page=2')) return page2
      throw new Error('unexpected')
    },
  })
  assert.equal(okOut['b22-browser-core'].verified, true)

  const incompleteOut = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => {
      if (p.endsWith('/actions/runs/777')) return runDoc
      if (p.endsWith('page=1')) return page1
      if (p.endsWith('page=2')) return { jobs: [], total_count: 2 }
      throw new Error('unexpected')
    },
  })
  assert.equal(incompleteOut['b22-browser-core'].verified, false)

  const dupOut = fetchProofVerifications({
    planDoc: reusedPlan(),
    apiImpl: (p) => {
      if (p.endsWith('/actions/runs/777')) return runDoc
      if (p.endsWith('page=1')) return { jobs: [jobDoc], total_count: 2 }
      if (p.endsWith('page=2')) return { jobs: [jobDoc], total_count: 2 }
      throw new Error('unexpected')
    },
  })
  assert.equal(dupOut['b22-browser-core'].verified, false)
})



test('learning checkpoint writes accept only exact protected workflow events and PR refs', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', evaluator: 'pure workflow trust policy', externalServices: false },
    inputData: { scenario: 'learning writer event provenance and native PR merge refs', fixture: 'synthetic GitHub workflow events' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })
  const orchestratorRef = 'DenizOner/DogruAdres/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
  const preflightRef = 'DenizOner/DogruAdres/.github/workflows/pr-feedback-preflight.yml@refs/heads/main'
  const common = {
    orchestrated:true, actions:'true', repository:'DenizOner/DogruAdres',
    ref:'refs/heads/main', workflowRef:orchestratorRef, pullRequestNumber:955,
    baseRef:'main', head
  }
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'issue_comment',
    event:{ issue:{ number:955, pull_request:{} } }
  }), true)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_target',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:head} } }
  }), true)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/pull/955/merge',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:head} } }
  }), true, 'native review events use refs/pull/<number>/merge')
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review_comment', ref:'refs/pull/955/merge',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:head} } }
  }), true)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'check_run',
    event:{ check_run:{ head_sha:head, pull_requests:[{number:955}] } }
  }), true)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, workflowRef:preflightRef, eventName:'workflow_dispatch',
    event:{ inputs:{ pr_number:'955' } }
  }), true)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, workflowRef:preflightRef, eventName:'workflow_dispatch',
    event:{ inputs:{ pr_number:'956' } }
  }), false)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/pull/956/merge',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:head} } }
  }), false, 'a different PR merge ref is not authorized')
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/pull/955/merge',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:'f'.repeat(40)} } }
  }), false, 'a stale HEAD cannot authorize a write')
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/heads/main',
    event:{ pull_request:{ number:955, base:{ref:'main'}, head:{sha:head} } }
  }), false, 'native review events must use the exact synthetic merge ref')
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'pull_request_review', baseRef:'release',
    ref:'refs/pull/955/merge',
    event:{ pull_request:{ number:955, base:{ref:'release'}, head:{sha:head} } }
  }), false)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'issue_comment', actions:'false',
    event:{ issue:{ number:955, pull_request:{} } }
  }), false)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'issue_comment',
    workflowRef:orchestratorRef.replace('@refs/heads/main','@refs/heads/feature'),
    event:{ issue:{ number:955, pull_request:{} } }
  }), false)
  assert.equal(isTrustedLearningOrchestratorContext({
    ...common, eventName:'workflow_dispatch', event:{}
  }), false, 'the PR orchestrator cannot be manually dispatched')
})

test('remote review-gate workflow accepts only owner-dispatched, default-branch, exact-PR assessment inputs', () => {
  const assessment = { pr: 839, head, base, feedbackVersion: 'c'.repeat(64), mode: 'reconcile', dispositions: [] }
  const event = {
    repository: { full_name: 'DenizOner/DogruAdres', default_branch: 'main' },
    inputs: { stage: 'pre-review', pr_number: '839', assessment_json: JSON.stringify(assessment) }
  }
  const context = { repository: 'DenizOner/DogruAdres', actor: 'DenizOner',
    triggeringActor: 'DenizOner', ref: 'refs/heads/main', workflowSha: head, checkoutSha: head }
  assert.deepEqual(parseReviewGateDispatchEvent(event, context), { stage: 'pre-review', pr: 839, assessment })
  assert.deepEqual(parseReviewGateDispatchEvent(event, { ...context, actor: 'DenizOner', triggeringActor: 'denizoner' }),
    { stage: 'pre-review', pr: 839, assessment }, 'owner may rerun their own workflow')
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, actor: 'contributor', triggeringActor: 'contributor' }), /repository owner/)
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, triggeringActor: 'contributor' }), /trigger or rerun/)
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, triggeringActor: undefined }), /trigger or rerun/)
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, ref: 'refs/heads/feature' }), /default branch/)
  assert.throws(() => parseReviewGateDispatchEvent({ ...event, repository: { ...event.repository, full_name: 'other/repo' } }, context), /repository mismatch/)
  assert.throws(() => parseReviewGateDispatchEvent({ ...event, inputs: { ...event.inputs, pr_number: '840' } }, context), /identity or shape/)
  const snapshotEvent = { ...event, inputs: { stage: 'snapshot', pr_number: '839', assessment_json: '{}' } }
  assert.deepEqual(parseReviewGateDispatchEvent(snapshotEvent, context),
    { stage: 'snapshot', pr: 839, assessment: null }, 'snapshot accepts the default empty JSON object')
  assert.deepEqual(parseReviewGateDispatchEvent({ ...snapshotEvent,
    inputs: { ...snapshotEvent.inputs, assessment_json: '' } }, context),
    { stage: 'snapshot', pr: 839, assessment: null }, 'snapshot accepts an empty assessment field')
  assert.throws(() => parseReviewGateDispatchEvent({ ...snapshotEvent,
    inputs: { ...snapshotEvent.inputs, assessment_json: '{"unexpected":true}' } }, context), /empty object/)
  assert.throws(() => parseReviewGateDispatchEvent({ ...event, inputs: { ...event.inputs, stage: 'snapshot' } }, context), /stage/)
  assert.throws(() => parseReviewGateDispatchEvent({ ...event, inputs: { ...event.inputs, assessment_json: '{broken' } }, context), /valid JSON/)
  assert.throws(() => parseReviewGateDispatchEvent({ ...event, inputs: { ...event.inputs, stage: 'check' } }, context), /only for pre-review/)
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, checkoutSha: base }), /checkout.*workflow source SHA/)
  assert.throws(() => parseReviewGateDispatchEvent(event, { ...context, workflowSha: undefined, checkoutSha: undefined }), /checkout.*workflow source SHA/)
})


test('live ruleset metadata preserves required check publisher IDs', () => {
  const normalized = normalizeRequiredStatusChecks([
    { rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [
      { context: 'codecov/patch', integration_id: 254 },
      { context: 'Foundation static checks' },
      { context: 'codecov/patch', integration_id: 254 }
    ] } }] }
  ])
  assert.deepEqual(normalized, {
    contexts: ['Foundation static checks', 'codecov/patch'],
    requiredCheckPublishers: [
      { context: 'Foundation static checks', integration_id: null },
      { context: 'codecov/patch', integration_id: 254 }
    ]
  })
  assert.equal(normalizeRequiredStatusChecks([{ rules: [{ type: 'required_status_checks',
    parameters: { required_status_checks: [{ context: 'broken', integration_id: -1 }] } }] }]), null)
  assert.equal(normalizeRequiredStatusChecks([{ rules: [] }]), null)
})


// Pre-publication report/assessment validation: catch formatting and schema errors
// before immutable comments or workflow dispatches are created.
test('review applicability fails closed for every non-document control-plane delta', () => {
  const prior = { head, author: 'maintainer',
    prFilesFingerprint: reviewDiffFingerprint({ prFiles: [] }) }
  const current = mainDeltaFiles => ({ head, author: 'maintainer',
    prFilesFingerprint: prior.prFilesFingerprint, prFiles: [], mainDeltaFiles })
  assert.equal(assessReviewApplicability(prior, current([{ filename: 'README.md' }])).reuse, true,
    'a documentation-only main delta does not change product review scope')

  for (const filename of [
    '.github/workflows/pr-feedback-preflight.yml',
    '.github/workflows/governance-automation.yml',
    'quality/automation/review-gate.mjs',
    'quality/governance/example.test.mjs',
    'quality/e2e/test_seller_heading.py',
    'quality/security/semgrep-rules.yml',
    'apps/storefront/src/components/shared/navigation.tsx',
    'packages/api/src/modules/example/migrations/20261224_add.ts',
  ]) {
    const result = assessReviewApplicability(prior, current([{ filename }]))
    assert.equal(result.reuse, false, filename)
    assert.ok(result.scope.length > 0, filename)
  }

  const governanceFiles = [{ filename: 'quality/automation/review-gate.mjs',
    status: 'modified', sha: 'a'.repeat(40) }]
  const governancePrior = { head, author: 'maintainer',
    prFilesFingerprint: reviewDiffFingerprint({ prFiles: governanceFiles }) }
  const governanceCurrent = {
    ...current([{ filename: 'quality/automation/repo-pulse.test.mjs' }]),
    prFiles: governanceFiles, prFilesFingerprint: governancePrior.prFilesFingerprint,
  }
  const affected = assessReviewApplicability(governancePrior, governanceCurrent)
  assert.equal(affected.reuse, false)
  assert.ok(affected.scope.includes('ci-tooling'))
})
test('final preflight result does not invalidate its own learning evidence', () => {
  const s = good()
  // The branch ruleset requires this derived App check. Its own published result
  // must not alter the evidence fingerprint that the check is validating.
  assert.ok(s.ci.requiredContexts.includes(PR_FEEDBACK_GATE_CONTEXT))
  assert.ok(s.ci.requiredCheckPublishers.some(x =>
    x.context === PR_FEEDBACK_GATE_CONTEXT && x.integration_id === PR_FEEDBACK_GATE_APP_ID))
  s.ci.checks.push({
    id: 9999, app: PR_FEEDBACK_GATE_APP_ID, appSlug: 'github-actions',
    name: PR_FEEDBACK_GATE_CONTEXT, status: 'completed', conclusion: 'failure',
    started: late, completed: late, headSha: head, externalId: 'derived-gate-failure',
    checkSuiteId: 9999, detailsUrl: 'https://github.com/DenizOner/DogruAdres/runs/9999'
  })
  const expected = evidenceVersion(s)

  // A subsequent success/retry for the same derived context is also excluded.
  const retry = structuredClone(s)
  retry.ci.checks.push({
    id: 10000, app: PR_FEEDBACK_GATE_APP_ID, appSlug: 'github-actions',
    name: PR_FEEDBACK_GATE_CONTEXT, status: 'completed', conclusion: 'success',
    started: new Date(Date.parse(late) + 1000).toISOString(),
    completed: new Date(Date.parse(late) + 2000).toISOString(), headSha: head,
    externalId: 'derived-gate-success', checkSuiteId: 10000,
    detailsUrl: 'https://github.com/DenizOner/DogruAdres/runs/10000'
  })
  assert.equal(evidenceVersion(retry), expected)

  // Freshness status transitions are derived from the same preflight operation.
  const freshness = structuredClone(s)
  freshness.ci.statuses.push({
    id: 10001, context: 'PR Feedback Gate — Live Freshness', state: 'success',
    updated: new Date(Date.parse(late) + 3000).toISOString(),
    creatorType: 'Bot', creatorLogin: 'dogruadres-pr-gate[bot]'
  })
  assert.equal(evidenceVersion(freshness), expected)

  // Independent CI evidence must still invalidate the checkpoint.
  const changedCi = structuredClone(s)
  changedCi.ci.checks.find(x => x.name === 'codecov/patch').conclusion = 'failure'
  assert.equal(evidenceVersion(changedCi), expected)
})

test('snapshot artifact pairs bind the exact PR and validate every canonical evidence field', () => {
  const fingerprint = 'f'.repeat(64)
  const snapshot = {
    pr: 839, head, base, baseRef: 'main', main: base,
    behind: 0, state: 'OPEN', mergeable: 'MERGEABLE', draft: false,
    evidenceVersion: 'e'.repeat(64),
    gapFeedbackVersion: 'c'.repeat(64),
    feedbackVersion: 'b'.repeat(64),
    ciEvidenceFingerprint: 'd'.repeat(64),
    learningCheckpointVersion: 'NONE',
    reviewFingerprint: fingerprint,
    reviewDiffFileCount: 2,
    reviewDiagnostics: { expectedFingerprint: fingerprint },
    ci: { checks: [], runs: [{}], statuses: [] },
    failures: [],
  }
  const inventory = { pr: 839, head, base, baseRef: 'main', main: base,
    behind: 0, state: 'OPEN', mergeable: 'MERGEABLE', draft: false,
    feedbackVersion: 'b'.repeat(64), items: [] }
  assert.equal(snapshot.pr, 839, 'the canonical snapshot producer must expose its PR number')
  const workflow = readFileSync(new URL('../../.github/workflows/identity-organization-foundation.yml', import.meta.url), 'utf8')
  assert.ok(workflow.includes('validateSnapshotPair(pair.snapshot, pair.inventory, Number(process.env.PR_NUMBER)'))
  assert.ok(workflow.includes('head: process.env.EXPECTED_HEAD'))
  assert.ok(workflow.includes('base: process.env.EXPECTED_BASE'))
  assert.ok(workflow.includes("draft: process.env.IS_DRAFT === 'true'"))
  assert.equal(validateSnapshotPair(snapshot, inventory, 839), true)
  assert.equal(validateSnapshotPair(snapshot, inventory, 839, { head, base, draft: false }), true)
  assert.throws(() => validateSnapshotPair(
    { ...snapshot, failures: ['PR-READY-04'] }, inventory, 839, { head, base, draft: false }
  ), /Ready snapshot contains a stale PR-READY-04/)
  assert.throws(() => validateSnapshotPair(snapshot, inventory, 839, { head: '0'.repeat(40) }))
  assert.throws(() => validateSnapshotPair(snapshot, inventory, 839, { base: '0'.repeat(40) }))
  assert.throws(() => validateSnapshotPair(snapshot, inventory, 839, { draft: true }))

  // Low-risk documentation drafts legitimately omit the per-PR GAP; their
  // readiness snapshot must still expose the draft-not-ready failure.
  const draftSnapshot = { ...snapshot, draft: true, failures: ['PR-READY-04'] }
  const draftInventory = { ...inventory, draft: true }
  assert.equal(validateSnapshotPair(draftSnapshot, draftInventory, 839, { head, base, draft: true }), true)
  assert.throws(() => validateSnapshotPair({ ...draftSnapshot, failures: [] }, draftInventory, 839,
    { head, base, draft: true }), /PR-READY-04/)

  for (const invalid of [
    { snapshot: { ...snapshot, pr: 840 } },
    { snapshot: { ...snapshot, pr: undefined } },
    { inventory: { ...inventory, pr: 840 } },
    { snapshot: { ...snapshot, main: 'e'.repeat(40) } },
    { snapshot: { ...snapshot, draft: true } },
    { snapshot: { ...snapshot, baseRef: 'release' } },
    { snapshot: { ...snapshot, behind: 1 } },
    { snapshot: { ...snapshot, state: 'CLOSED' } },
    { snapshot: { ...snapshot, mergeable: 'CONFLICTING' } },
    { inventory: { ...inventory, main: 'e'.repeat(40) } },
    { inventory: { ...inventory, draft: true } },
    { inventory: { ...inventory, baseRef: 'release' } },
    { inventory: { ...inventory, behind: 1 } },
    { inventory: { ...inventory, state: 'CLOSED' } },
    { inventory: { ...inventory, mergeable: 'CONFLICTING' } },
    { inventory: { ...inventory, head: 'd'.repeat(40) } },
    { inventory: { ...inventory, base: 'e'.repeat(40) } },
    { snapshot: { ...snapshot, feedbackVersion: 'f'.repeat(64) } },
    { snapshot: { ...snapshot, feedbackVersion: undefined } },
    { inventory: { ...inventory, feedbackVersion: 'f'.repeat(64) } },
  ]) {
    assert.throws(() => validateSnapshotPair(invalid.snapshot ?? snapshot,
      invalid.inventory ?? inventory, 839), /same PR\/HEAD\/base\/feedback/)
  }
  assert.throws(() => validateSnapshotPair(snapshot, inventory, 0), /same PR\/HEAD\/base\/feedback/)

  for (const invalid of [
    { evidenceVersion: 'bad' },
    { ciEvidenceFingerprint: null },
    { reviewFingerprint: 'bad' },
    { reviewDiagnostics: { expectedFingerprint: '0'.repeat(64) } },
    { reviewDiffFileCount: 0 },
    { ci: { checks: [], runs: [], statuses: [] } },
    { ci: { checks: [], runs: [{}], statuses: null } },
    { failures: null },
    { learningCheckpointVersion: 'bad' },
  ]) {
    assert.throws(() => validateSnapshotPair({ ...snapshot, ...invalid }, inventory, 839),
      /evidence metadata is incomplete/)
  }
  assert.throws(() => validateSnapshotPair(snapshot, { ...inventory, items: null }, 839),
    /evidence metadata is incomplete/)
})

test('snapshot command payload preserves the complete pair contract', () => {
  const s = snapshot()
  // The production snapshot requires at least one changed file so reviewers
  // can bind the metadata to a real PR diff.
  s.prFiles = [{
    filename: 'quality/automation/review-gate.mjs',
    status: 'modified',
    sha: 'c'.repeat(40),
  }]

  s.headRepositoryFullName = 'DenizOner/DogruAdres'
  const payload = snapshotPayload(s)
  const inventory = feedbackInventory(s)

  assert.deepEqual(snapshotTarget(s), {
    pr: s.pr,
    head: s.head,
    base: s.base,
    headRepositoryFullName: 'DenizOner/DogruAdres',
    baseRef: s.baseRef,
    main: s.main,
    behind: s.behind,
    state: s.state,
    mergeable: s.mergeable,
    draft: s.draft,
  })
  assert.equal(payload.pr, s.pr)
  assert.equal(payload.head, s.head)
  assert.equal(payload.base, s.base)
  assert.equal(payload.headRepositoryFullName, 'DenizOner/DogruAdres')
  assert.equal(payload.main, s.main)
  assert.equal(payload.baseRef, s.baseRef)
  assert.equal(payload.behind, s.behind)
  assert.equal(payload.state, s.state)
  assert.equal(payload.mergeable, s.mergeable)
  assert.equal(payload.draft, s.draft)
  assert.equal(payload.feedbackVersion, inventory.feedbackVersion)
  assert.equal(validateSnapshotPair(payload, inventory, s.pr, {
    head: s.head,
    base: s.base,
    draft: s.draft,
    headRepositoryFullName: 'DenizOner/DogruAdres'
  }), true)
  assert.throws(() => validateSnapshotPair(payload, inventory, s.pr, {
    headRepositoryFullName: 'contributor/DogruAdres'
  }), /expected PR event HEAD\/base\/draft/)
  assert.throws(() => validateSnapshotPair({
    ...payload, headRepositoryFullName: null
  }, inventory, s.pr, {
    headRepositoryFullName: 'DenizOner/DogruAdres'
  }), /expected PR event HEAD\/base\/draft/)
})

test('snapshot workflow publishes only a validated pair and never exposes raw mismatched input', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/pr-feedback-preflight.yml', import.meta.url), 'utf8')
  assert.match(workflow, /^run-name: "PR Feedback Preflight #\$\{\{ inputs\.pr_number \}\} stage=\$\{\{ inputs\.stage \}\}"$/m)
  assert.ok(workflow.includes('    name: "PR feedback gate — ${{ inputs.stage }} — #${{ inputs.pr_number }}"'))
  assert.doesNotMatch(workflow, /fromJSON\(inputs\.assessment_json\)/,
    'malformed assessment JSON must reach the explicit input validator')

  const at = workflow.indexOf('name: Upload exact live snapshot and feedback inventory')
  assert.ok(at >= 0, 'validated snapshot artifact upload must exist')
  const start = workflow.lastIndexOf('      - name:', at)
  const end = workflow.indexOf('\n      - name:', at + 1)
  const block = workflow.slice(start, end < 0 ? workflow.length : end)
  assert.match(block, /exit_code == '0'/,
    'only a successful pair validation may publish snapshot files')
  assert.match(block, /if-no-files-found: error/,
    'a successful snapshot must contain every canonical artifact file')
  assert.doesNotMatch(workflow, /cat "\$SNAPSHOT_PATH" "\$INVENTORY_PATH"/,
    'a rejected pair must never be printed into the workflow summary')
  assert.match(workflow, /no snapshot pair was published/)
  assert.match(workflow, /review-gate\.mjs snapshot-pair/)
  assert.match(workflow, /validateSnapshotPair\(pair\.snapshot, pair\.inventory/)
  assert.match(workflow, /PAIR_ERROR_PATH/)
  assert.doesNotMatch(workflow, /review-gate\.mjs pre-resume/,
    'the snapshot stage must not repeat the complete live inventory')

  const summaryAt = workflow.indexOf('name: Publish run summary and enforce gate result')
  assert.ok(summaryAt >= 0, 'final workflow status must be enforced')
  const summary = workflow.slice(summaryAt)
  assert.match(summary, /test "\$INPUT_OUTCOME" = "success"/)
  assert.match(summary, /test -n "\$GATE_EXIT_CODE"/)
  assert.match(summary, /\[ "\$GATE_EXIT_CODE" != "0" \]/)
  assert.match(summary, /exit 1/)
})


test('review report validator rejects empty first-line fields and field aliases', () => {
  const s = snapshot()
  const currentStatus = s.comments.find(comment => parseQualityStatusComment(comment))
  const previousRequest = parseQualityRequestComment(currentStatus)
  const reviewRequest = refreshQualityStatusRequest(s, 'review', previousRequest)
  const candidate = reviewFor(s, {}, 99, afterRequest(s, 'review', reviewRequest.requestKey))
  const validationAt = candidate.updated_at
  const body = candidate.body
  const valid = validateReviewReportBody(s, body, validationAt)
  assert.equal(valid.valid, true, JSON.stringify(valid.errors))
  assert.equal(valid.gateReady, true)

  const emptyCoverage = body.replace('coverage: tested scenarios', 'coverage:\n  acceptance: tested scenarios')
  const emptyResult = validateReviewReportBody(s, emptyCoverage, late)
  assert.equal(emptyResult.valid, false)
  assert.ok(emptyResult.errors.includes('FIELD_VALUE_MUST_BE_ON_FIRST_LINE:coverage'))

  const wrongAlias = body.replace('reviewFingerprint:', 'fingerprint:')
  const aliasResult = validateReviewReportBody(s, wrongAlias, late)
  assert.equal(aliasResult.valid, false)
  assert.ok(aliasResult.errors.includes('FIELD_MUST_APPEAR_EXACTLY_ONCE:reviewFingerprint'))

  // Windows editors commonly save CRLF; the parser must not reject a valid receipt.
  const windowsBody = body.replace(/\n/g, '\r\n')
  const windowsResult = validateReviewReportBody(s, windowsBody, validationAt)
  assert.equal(windowsResult.valid, true, JSON.stringify(windowsResult.errors))
})

test('prevalidation helpers remain optional for the documented GitHub-only operator path', () => {
  const reviewSkill = readFileSync(new URL('../../.agents/skills/independent-pr-review/SKILL.md', import.meta.url), 'utf8')
  const gapSkill = readFileSync(new URL('../../.agents/skills/task-completion-audit/SKILL.md', import.meta.url), 'utf8')
  const handoffSkill = readFileSync(new URL('../../.agents/skills/github-task-handoff/SKILL.md', import.meta.url), 'utf8')
  for (const body of [reviewSkill, gapSkill, handoffSkill]) {
    assert.match(body, /local repository shell is available/)
  }
  assert.match(reviewSkill, /not be blocked for lacking a local shell/)
  assert.match(gapSkill, /not required to create a local temporary file/)
  assert.match(handoffSkill, /Do not make a local shell.*prerequisite/)
  assert.match(handoffSkill, /trusted event-driven orchestrator performs the authoritative live evaluation/)
})
test('review validator accepts current adverse findings but never treats them as merge clearance', () => {
  const s = snapshot()
  const body = review({
    verdict: 'CHANGES REQUIRED',
    findings: 'P1 authorization regression remains open',
    required_proof: 'INCOMPLETE'
  }, 99, late).body
  const result = validateReviewReportBody(s, body, late)
  assert.equal(result.valid, true, JSON.stringify(result.errors))
  assert.equal(result.gateReady, false)
  assert.equal(result.parsed.verdict, 'CHANGES REQUIRED')
})

test('GAP validator accepts truthful findings about a missing checkpoint but keeps GAP PASS closed', () => {
  const s = snapshot()
  const body = gap({
    feedbackVersion: gapFeedbackVersion(s),
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
    learning_checkpoint: 'INCOMPLETE',
    learning_checkpoint_version: 'NONE',
    findings: 'The final learning checkpoint has not been recorded.',
    required_proof: 'INCOMPLETE',
    verdict: 'GAP BLOCKED'
  }, 99, late).body
  const result = validateGapReportBody(s, body, late)
  assert.equal(result.valid, true, JSON.stringify(result.errors))
  assert.equal(result.gateReady, false)
  assert.equal(result.parsed.verdict, 'GAP BLOCKED')
})
test('report validator output separates publishable evidence from merge readiness', () => {
  const source = readFileSync(new URL('./review-gate.mjs', import.meta.url), 'utf8')
  const reviewStart = source.indexOf("if (command === 'validate-review-report')")
  const gapStart = source.indexOf("if (command === 'validate-gap-report')")
  const learningStart = source.indexOf("if (command === 'validate-learning')")
  assert.ok(reviewStart >= 0 && gapStart > reviewStart && learningStart > gapStart)
  const reviewCommand = source.slice(reviewStart, gapStart)
  const gapCommand = source.slice(gapStart, learningStart)
  assert.match(reviewCommand, /publishable: true/)
  assert.match(reviewCommand, /mergeGateReady: result\.gateReady/)
  assert.match(reviewCommand, /verdict: result\.parsed\.verdict/)
  assert.match(gapCommand, /publishable: true/)
  assert.match(gapCommand, /mergeGateReady: result\.gateReady/)
  assert.match(gapCommand, /gapPassAccepted: result\.gateReady/)
})
test('review and GAP report parsers accept comma-space separated immutable versions', () => {
  const resolves = '101:' + 'a'.repeat(64) + ', 102:' + 'b'.repeat(64)
  const reviewBody = review({ resolves }, 101, late).body
  assert.notEqual(parseReviewV3(comment(reviewBody, 101, late)), null)

  const gapBody = gap({ resolves }, 102, late).body
  assert.notEqual(parseGapReportV4(comment(gapBody, 102, late)), null)
})

test('strict low-risk documentation PRs reuse the scoped review instead of requiring duplicate GAP and learning records', () => {
  const s = snapshot()
  s.prFiles = [{ filename: 'docs/user-guides/account-setup.md', status: 'modified', sha: 'c'.repeat(40) }]
  s.ci.plan = {
    ...s.ci.plan,
    docsOnly: true,
    mode: 'impact-scoped',
    reason: 'strict_docs_only',
    changedFiles: ['docs/user-guides/account-setup.md']
  }
  s.comments = []
  s.comments.push(reviewFor(s))
  assert.equal(isLowRiskDocumentationChange(s), true)
  assert.deepEqual(evaluate(s).failures, [],
    'the scoped independent document review, normal readiness and applicable CI are still required')
  assert.deepEqual(evaluate(s, { requireGap: false }).failures, [],
    'deferring the GAP calculation must not remove the strict docs-only learning exception')

  for (const filename of [
    'AGENTS.md',
    '.agents/skills/independent-pr-review/SKILL.md',
    'docs/ci/b22-chrome-core-baseline.md',
    'docs/engineering/technical-debt.md',
    'docs/operations/redis-host-hardening.md',
    '.github/workflows/example.yml',
    'quality/automation/review-gate.mjs',
    'packages/api/src/example.ts'
  ]) {
    const full = structuredClone(s)
    full.prFiles = [{ filename, status: 'modified', sha: 'd'.repeat(40) }]
    full.ci.plan = { ...s.ci.plan, changedFiles: [filename] }
    assert.equal(isLowRiskDocumentationChange(full), false, filename)
    assert.ok(evaluate(full).failures.includes('PR-GAP-01'), filename)
    assert.ok(evaluate(full).failures.includes('PR-READY-08'), filename)
  }

  const stale = structuredClone(s)
  stale.ci.plan = { ...s.ci.plan, headSha: 'f'.repeat(40) }
  assert.equal(isLowRiskDocumentationChange(stale), false)
  const incomplete = structuredClone(s)
  incomplete.ci.plan = { ...s.ci.plan, changedFiles: [] }
  assert.equal(isLowRiskDocumentationChange(incomplete), false)
})

test('feedback dispositions require exact item versions and aggregate identity remains authoritative', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'review-gate', fixture: 'synthetic repository and GitHub API fixtures' },
    inputData: { scenario: "feedback dispositions require exact item versions and aggregate identity remains authoritative", repositoryMutations: 'test-local synthetic fixtures only' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  });
  const s = snapshot()
  s.comments.push(comment('A reviewer note to adjudicate', 30, late))
  const inventory = feedbackInventory(s)
  const compact = {
    pr: inventory.pr,
    head: inventory.head,
    base: inventory.base,
    main: inventory.main,
    feedbackVersion: inventory.feedbackVersion,
    mode: 'normal',
    dispositions: inventory.items.filter(item => !item.automaticDisposition).map(item => ({
      key: item.key,
      version: item.version,
      status: 'not-a-defect',
      evidence: 'Current source and feedback were inspected; no open finding remains.'
    }))
  }
  assert.deepEqual(evaluateStage(s, 'pre-review', compact).failures, [])

  const staleAggregate = { ...compact, feedbackVersion: '0'.repeat(64) }
  assert.ok(evaluateStage(s, 'pre-review', staleAggregate).failures.includes('PR-FEEDBACK-IDENTITY'))

  const changed = structuredClone(s)
  changed.comments.find(c => c.id === 30).body += '\\nA newly added reviewer detail.'
  assert.ok(evaluateStage(changed, 'pre-review', compact).failures.includes('PR-FEEDBACK-IDENTITY'))

  const missingItemVersion = structuredClone(compact)
  delete missingItemVersion.dispositions[0].version
  assert.ok(evaluateStage(s, 'pre-review', missingItemVersion).failures.some(id =>
    id.startsWith('PR-FEEDBACK-OPEN-OR-UNVERIFIED:')))

  const wrongItemVersion = structuredClone(compact)
  wrongItemVersion.dispositions[0] = { ...wrongItemVersion.dispositions[0], version: '0'.repeat(64) }
  assert.ok(evaluateStage(s, 'pre-review', wrongItemVersion).failures.some(id =>
    id.startsWith('PR-FEEDBACK-OPEN-OR-UNVERIFIED:')))

  const missingEntry = structuredClone(compact)
  missingEntry.dispositions.pop()
  assert.ok(evaluateStage(s, 'pre-review', missingEntry).failures.includes('PR-FEEDBACK-COVERAGE'))
  assert.ok(evaluateStage(s, 'pre-review', missingEntry).failures.some(id =>
    id.startsWith('PR-FEEDBACK-OPEN-OR-UNVERIFIED:')))
})

test('assessment validation contract uses status, not learning disposition', () => {
  const s = snapshot()
  const inventory = feedbackInventory(s)
  const assessment = {
    pr: s.pr, head: s.head, base: s.base, main: s.main, feedbackVersion: inventory.feedbackVersion,
    mode: 'normal',
    dispositions: inventory.items.filter(item => !item.automaticDisposition).map(item => ({
      key: item.key, version: item.version, status: 'not-a-defect',
      evidence: 'Current source and feedback were inspected; no open finding remains.'
    }))
  }
  assert.deepEqual(evaluateStage(s, 'pre-review', assessment).failures, [])

  const wrongField = {
    ...assessment,
    dispositions: assessment.dispositions.map(({ status, ...item }) => ({
      ...item, disposition: status
    }))
  }
  assert.ok(evaluateStage(s, 'pre-review', wrongField).failures.some(x =>
    x.startsWith('PR-FEEDBACK-OPEN-OR-UNVERIFIED:')))
})

test('GAP report validator rejects empty first-line evidence before publication', () => {
  const s = snapshot()
  const body = gap({}, 102, late).body
  const malformed = body.replace('evidence: executed tests and CI', 'evidence:\n  tests: executed')
  const result = validateGapReportBody(s, malformed, late)
  assert.equal(result.valid, false)
  assert.ok(result.errors.includes('FIELD_VALUE_MUST_BE_ON_FIRST_LINE:evidence'))
})


test('GAP report validator accepts a fully bound current GAP PASS', () => {
  const s = snapshot()
  const finalRecord = makeRecord(s, analyzed(s), 'final')
  s.body = writeSlot(s.body, finalRecord)
  const currentStatus = s.comments.find(comment => parseQualityStatusComment(comment))
  const previousRequest = parseQualityRequestComment(currentStatus)
  const gapRequest = refreshQualityStatusRequest(s, 'gap', previousRequest)
  const priorGapVersion = version(latestGapComment(s))
  const candidate = gapFor(s, { resolves:priorGapVersion }, 10,
    afterRequest(s, 'gap', gapRequest.requestKey))
  const result = validateGapReportBody(s, candidate.body, candidate.updated_at)
  assert.equal(result.valid, true, JSON.stringify(result.errors))
  assert.equal(result.parsed.verdict, 'GAP PASS')
  assert.equal(result.gateReady, true)
})

test('PR-READY-06 immutable overlap-aware policy allows non-overlapping main delta and fails closed on overlap or sensitive files', () => {
  const s = {
    head,
    base,
    baseRef: 'main',
    main: 'e'.repeat(40),
    behind: 1,
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    prFiles: [{ filename: 'apps/storefront/src/app/layout.tsx' }],
    mainDeltaFiles: ['packages/api/integration-tests/postgres/store-ui.exec.ts']
  }
  assert.equal(evaluate({ ...good(), ...s }).failures.includes('PR-READY-06'), false)
  // Overlapping file blocks
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: ['apps/storefront/src/app/layout.tsx'] }).failures.includes('PR-READY-06'), true)
  // Shared sensitive file blocks
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: ['package.json'] }).failures.includes('PR-READY-06'), true)
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: ['.github/workflows/identity-organization-foundation.yml'] }).failures.includes('PR-READY-06'), true)
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: ['quality/automation/review-gate.mjs'] }).failures.includes('PR-READY-06'), true)
  // Missing delta file list fails closed
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: null }).failures.includes('PR-READY-06'), true)
  // Non-mergeable, non-main baseRef, closed state fail closed
  assert.equal(evaluate({ ...good(), ...s, mergeable: 'CONFLICTING' }).failures.includes('PR-READY-06'), true)
  assert.equal(evaluate({ ...good(), ...s, baseRef: 'release' }).failures.includes('PR-READY-06'), true)
  assert.equal(evaluate({ ...good(), ...s, state: 'CLOSED' }).failures.includes('PR-READY-06'), true)
  // Malformed entries fail closed
  assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: [''] }).failures.includes('PR-READY-06'), true)
  assert.equal(evaluate({ ...good(), ...s, prFiles: [{}] }).failures.includes('PR-READY-06'), true)
  // All remaining sensitive patterns fail closed
  for (const sensitive of ['bun.lock', 'bun.lockb', 'tsconfig.json', 'quality/ci/ci-impact-plan.mjs', 'AGENTS.md']) {
    assert.equal(evaluate({ ...good(), ...s, mainDeltaFiles: [sensitive] }).failures.includes('PR-READY-06'), true, sensitive)
  }
  // Rename overlap (previous_filename) fails closed
  assert.equal(evaluate({
    ...good(),
    ...s,
    prFiles: [{ filename: 'apps/storefront/src/app/new-layout.tsx', previous_filename: 'apps/storefront/src/app/layout.tsx' }],
    mainDeltaFiles: ['apps/storefront/src/app/layout.tsx']
  }).failures.includes('PR-READY-06'), true)
})
