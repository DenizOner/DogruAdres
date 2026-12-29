import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateRawSync, deflateRawSync } from 'node:zlib'
import { REQUIRED_CHECKS, TARGET_JOB_NAME_BY_KEY, FOUNDATION_WORKFLOW_ID, FOUNDATION_WORKFLOW_PATH, FOUNDATION_WORKFLOW_NAME, RULESET_REQUIRED_CONTEXTS, RULESET_REQUIRED_CHECKS, COVERAGE_REQUIRED_CHECKS, ADVISORY_PROVIDER_CHECKS } from '../ci/ci-impact-plan.mjs'
import { validateSessionIndependence } from './session-contract.mjs'
import { GITHUB_ACTIONS_BOT_ID, QUALITY_STATUS_MARKER, QUALITY_REQUEST_MARKER, QUALITY_REQUEST_SCHEMA } from '../pr-gate-app/constants.mjs'
export { GITHUB_ACTIONS_BOT_ID, QUALITY_STATUS_MARKER, QUALITY_REQUEST_MARKER, QUALITY_REQUEST_SCHEMA }

export const REPO = 'DenizOner/DogruAdres'
export const PR_GATE_FRESHNESS_CONTEXT = 'PR Feedback Gate — Live Freshness'
export const PR_FEEDBACK_GATE_CONTEXT = 'PR Feedback Preflight — exact HEAD review, GAP & learning'
export const PR_FEEDBACK_GATE_APP_ID = 15368
export const PR_QUALITY_ORCHESTRATOR_CONTEXT = 'PR Quality Orchestrator'
// Pinned identity observed on this repository's Codex review summaries.
export const CODEX_REVIEW_BOT_ID = 199175422
export function isTrustedLearningOrchestratorContext({
  orchestrated, actions, repository, ref, workflowRef, eventName,
  pullRequestNumber, baseRef, head, event
}) {
  if (orchestrated !== true || actions !== 'true' || repository !== REPO ||
      !Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 ||
      baseRef !== 'main' || !sha(head)) return false

  const preflightRef = REPO + '/.github/workflows/pr-feedback-preflight.yml@refs/heads/main'
  const orchestratorRef = REPO + '/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'

  if (workflowRef === preflightRef) {
    const requestedPr = event?.inputs?.pr_number ?? event?.inputs?.pr
    return eventName === 'workflow_dispatch' && ref === 'refs/heads/main' &&
      (requestedPr == null || Number(requestedPr) === pullRequestNumber)
  }
  if (workflowRef !== orchestratorRef) return false

  const exactPullRequest = pull =>
    pull?.number === pullRequestNumber && pull?.base?.ref === 'main' && pull?.head?.sha === head

  if (eventName === 'pull_request_target')
    return ref === 'refs/heads/main' && exactPullRequest(event?.pull_request)

  if (eventName === 'issue_comment')
    return ref === 'refs/heads/main' && event?.issue?.number === pullRequestNumber &&
      Boolean(event?.issue?.pull_request)

  if (eventName === 'check_run') {
    const run = event?.check_run
    const linked = Array.isArray(run?.pull_requests) ? run.pull_requests : []
    return ref === 'refs/heads/main' && run?.head_sha === head &&
      (linked.length === 0 || linked.some(pull => pull?.number === pullRequestNumber))
  }

  if (eventName === 'pull_request_review' || eventName === 'pull_request_review_comment')
    return ref === 'refs/pull/' + pullRequestNumber + '/merge' &&
      exactPullRequest(event?.pull_request)

  return false
}

const QUALITY_STATUS_STATE_MARKER = '<!-- da-pr-quality-state:v1 '
const START = '<!-- da-learning-checkpoint:v1 -->', END = '<!-- /da-learning-checkpoint:v1 -->'
const CODEX = '<!-- codex-pull-request-review-summary -->', REPORT = 'REVIEW-PROVENANCE', GAP = 'TASK-GAP-AUDIT'
const marked = (c, marker) => typeof c?.body === 'string' && (
  marker.startsWith('<!--')
    ? c.body.startsWith(marker + '\n')
    : new RegExp('^(?:#{1,6}\\s+)?' + marker + '(?:-v\\d+)?\\b').test(c.body)
)
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v)
const validResolves = v => v === 'none' || (typeof v === 'string' && /^\d+:[a-f0-9]{64}(?:\s*,\s*\d+:[a-f0-9]{64})*$/.test(v))
const resolveVersions = v => v === 'none' ? [] : String(v).split(/\s*,\s*/).map(x => x.trim())
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v))
const nonempty = v => typeof v === 'string' && v.trim().length > 0
// Conversation comments are fetched in client.read() from GitHub REST
// /issues/{pr}/comments. That canonical REST shape supplies user.type and
// author_association. gh pr view is metadata-only here; its author.login-only
// projection is not a trusted-author substitute.
const trusted = c => c.user?.type === 'User' && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)
const bot = c => c.user?.login === 'chatgpt-codex-connector[bot]' &&
  c.user?.type === 'Bot' && c.user?.id === CODEX_REVIEW_BOT_ID
// Only this exact Codex App identity may author structured audit receipts.
export const trustedAuditAuthor = c => trusted(c) || bot(c)
// Only an actual Codecov patch report creates a conditional coverage
// obligation. Quota, credits, missing-upload and service-status comments
// without a measured PR patch result are presentation-only.
export function parseCodecovPatchReport(comment) {
  if (comment?.user?.type !== 'Bot' || comment?.user?.login !== 'codecov[bot]') return null
  const body = String(comment.body ?? '')
  if (!/##\s*(?:\[Codecov\](?:\([^)]+\))?|\[?Codecov\]?)\s+Report/i.test(body)) return null
  const match = body.match(/Patch coverage is\s+(?:\x60)?([0-9]+(?:\.[0-9]+)?)%(?:\x60)?\s+with\s+(?:\x60)?([0-9,]+)\s+lines?(?:\x60)?\s+in your changes missing coverage/i)
  if (!match) return { patchPercent:null, missingLines:null, meetsTarget:false, parseable:false }
  const patchPercent = Number(match[1])
  const missingLines = Number(match[2].replace(/,/g, ''))
  if (!Number.isFinite(patchPercent) || patchPercent < 0 || patchPercent > 100 ||
      !Number.isSafeInteger(missingLines) || missingLines < 0)
    return { patchPercent:null, missingLines:null, meetsTarget:false, parseable:false }
  return { patchPercent, missingLines, meetsTarget: patchPercent >= 100 && missingLines === 0, parseable:true }
}
const codecovStatusComment = c => c?.user?.type === 'Bot' &&
  c?.user?.login === 'codecov[bot]' && !parseCodecovPatchReport(c)
export function codecovPatchCoverage(s) {
  const reports = (s.comments ?? []).map(comment => ({
    comment, report: parseCodecovPatchReport(comment)
  })).filter(item => item.report)
    .sort((a, b) => Date.parse(timestamp(b.comment)) - Date.parse(timestamp(a.comment)))
  if (!reports.length) return { present:false, required:false, passed:true, reportCount:0, report:null }
  const latest = reports[0]
  return {
    present:true, required:true, passed:latest.report.meetsTarget,
    reportCount:reports.length, commentId:latest.comment.id,
    updatedAt:timestamp(latest.comment), patchPercent:latest.report.patchPercent,
    missingLines:latest.report.missingLines, parseable:latest.report.parseable === true
  }
}
// Codex quota notices are delivery status only; they contain no review finding.
// Match the known connector-generated message exactly so all substantive Codex
// comments and review receipts remain part of the feedback/evidence inventory.
const codexUsageLimitComment = c => c?.user?.type === 'Bot' &&
  c?.user?.login === 'chatgpt-codex-connector[bot]' &&
  /^You have reached your Codex usage limits for code reviews\. You can see your limits in the \[Codex usage dashboard\]\(https:\/\/chatgpt\.com\/codex\/cloud\/settings\/usage\)\.$/.test(String(c.body ?? '').trim())
const codexReviewStatusComment = c => bot(c) && marked(c, CODEX)
export const qualityControlComment = c => {
  // Only comments authored by the genuine GitHub Actions App may be treated as
  // orchestration metadata. A maintainer must never lose a comment merely by
  // copying a hidden marker into ordinary feedback.
  if (c?.user?.type !== 'Bot' || c?.user?.login !== 'github-actions[bot]' ||
      c?.user?.id !== GITHUB_ACTIONS_BOT_ID || typeof c.body !== 'string') return false
  const lines = c.body.split(/\r?\n/)
  const requestMarkers = lines.filter(line =>
    line.startsWith(QUALITY_REQUEST_MARKER) && line.endsWith(' -->'))
  return lines[0] === QUALITY_STATUS_MARKER || requestMarkers.length === 1
}
const presentationOnlyStatusComment = c =>
  codecovStatusComment(c) || codexUsageLimitComment(c) ||
  codexReviewStatusComment(c) || qualityControlComment(c)

const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export const version = c => String(c.id) + ':' + digest([c.updated_at, c.body])
// Stable comparison of two live reads: CI is independently settled later,
// while Codecov's mutable status comment is duplicated by its required check.
export function stableReadFingerprint(s) {
  return digest({ ...s, ci: undefined, comments: s.comments.filter(c => !presentationOnlyStatusComment(c)) })
}
const trigger = c => !bot(c) && /@codex\s+(?:review|security review)\b/i.test(c.body ?? '')
const timestamp = c => c.updated_at ?? c.submitted_at ?? c.created_at
const createdTimestamp = c => c.created_at ?? c.submitted_at ?? timestamp(c)
const reportLike = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?REVIEW-PROVENANCE(?:-v\d+)?\b/.test(c.body)
const report3Like = c => typeof c.body === 'string' && /^REVIEW-PROVENANCE-v3(?:\r?\n|$)/.test(c.body)
const report2Like = c => typeof c.body === 'string' && /^REVIEW-PROVENANCE-v2(?:\r?\n|$)/.test(c.body)
const gapLike = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT(?:-v\d+)?\b/.test(c.body)
const gap4Like = c => typeof c.body === 'string' && /^TASK-GAP-AUDIT-v4(?:\r?\n|$)/.test(c.body)

// A malformed answer to a genuine task is still a task response, not new
// source feedback. Keep it out of the digest so it cannot invalidate the very
// request it is supposed to answer; the active-report selector below still
// surfaces it as INVALID and keeps the state machine fail-closed.
function taskBoundAuditReply(c, s, expectedStage = null) {
  if (!trustedAuditAuthor(c) || !Number.isSafeInteger(c?.id) ||
      !time(timestamp(c)) || !(reportLike(c) || gapLike(c))) return false
  const stage = reportLike(c) ? 'review' : 'gap'
  if (expectedStage && stage !== expectedStage) return false
  // Any newly created, trusted report-shaped reply after a genuine task is
  // audit traffic, even when request_key is missing or wrong. The report
  // selector validates schema and exact request identity independently and
  // exposes the response as INVALID; this classifier only prevents it from
  // changing the feedback digest that authenticates that same task. Its exact
  // immutable comment version is reconciled separately.
  const responseAt = Date.parse(timestamp(c))
  return (s.comments ?? []).some(request => {
    const meta = parseQualityRequestComment(request)
    // GitHub server timestamps are the authoritative ordering signal. The
    // runner clock inside issuedAt is informational only; comparing it to
    // comment.created_at could reject a valid reply under small clock skew.
    const publishedAt = Date.parse(timestamp(request))
    return meta?.stage === stage && meta.pr === s.pr &&
      sha(meta.head) && sha(meta.base) && Number.isFinite(publishedAt) &&
      Number.isFinite(responseAt) && publishedAt <= responseAt
  })
}
const gap3Like = c => typeof c.body === 'string' && /^TASK-GAP-AUDIT-v3(?:\r?\n|$)/.test(c.body)
const discussion = s => [...s.comments, ...s.inline, ...s.submitted]

const triggerEvents = s => s.timeline.filter(e => ['ready_for_review', 'reopened', 'base_ref_changed'].includes(e.event))

// Canonical human-feedback ledger shared by REVIEW and GAP. Agent receipts,
// status/request comments, Codecov summaries and @codex command comments are
// not inputs to their own feedback digest; their immutable identities are
// handled by the receipt/retry ledgers instead.
export function feedbackSourceInventory(s) {
  if (!Number.isSafeInteger(s.pr) || s.pr < 1 || !sha(s.head) || !sha(s.base) ||
      !sha(s.main) || typeof s.draft !== 'boolean' ||
      ![s.comments, s.inline, s.submitted, s.threads, s.reviews, s.timeline].every(Array.isArray))
    throw Error('Incomplete PR feedback metadata')
  const items = []
  const keys = new Set()
  const add = (kind, id, record, state = 'COMMENT') => {
    const key = kind + ':' + id
    if (keys.has(key)) throw Error('Duplicate feedback identity: ' + key)
    keys.add(key)
    items.push({ key, version: digest([kind, record]), state })
  }
  for (const [kind, records] of [['conversation', s.comments], ['inline', s.inline], ['submitted', s.submitted]]) {
    for (const c of records) {
      const body = String(c?.body ?? '')
      const commandOnly = /^\s*@codex\s+(?:review|security review)\s*$/i.test(body)
      // A structured reply tied to a real published task is audit traffic,
      // even when malformed. Its parser result remains INVALID; it must not
      // mutate the source-feedback digest and invalidate its own request.
      const taskBoundReceipt = taskBoundAuditReply(c, s)
      // Only receipts tied to a genuine published task are excluded from the
      // source digest. Historical legacy receipts that predate this protocol
      // remain source feedback and get an ordinary versioned disposition.
      const codecovReport = parseCodecovPatchReport(c)
      if (presentationOnlyStatusComment(c) || qualityControlComment(c) ||
          taskBoundReceipt || commandOnly) continue
      if (!Number.isSafeInteger(c?.id) || c.id < 1 || !time(timestamp(c)) ||
          !(typeof c.body === 'string' || (kind === 'submitted' && c.body === null)))
        throw Error('Incomplete ' + kind + ' feedback record')
      add(kind, c.id, c, codecovReport
        ? (codecovReport.meetsTarget ? 'CODECOV_PATCH_COVERAGE_MET' : 'CODECOV_PATCH_COVERAGE_INCOMPLETE')
        : (c.state ?? 'COMMENT'))
    }
  }
  for (const [index, t] of s.threads.entries()) {
    // Preserve malformed GitHub thread data as an actionable identity instead
    // of crashing the whole gate. PR-READY-01 remains the authoritative block.
    const id = nonempty(t?.id) ? t.id : 'invalid-' + index + '-' + digest(t).slice(0, 12)
    const state = typeof t?.isResolved === 'boolean'
      ? (t.isResolved ? 'RESOLVED' : 'UNRESOLVED') : 'INVALID'
    add('thread', id, t, state)
  }
  for (const [index, r] of s.reviews.entries()) {
    // Incomplete opinionated review data is similarly retained; readiness
    // fails closed through PR-READY-02 rather than an uncaught inventory error.
    const id = nonempty(r?.id) ? r.id :
      (r?.state === 'CHANGES_REQUESTED' ? 'aggregate' : 'invalid-' + index + '-' + digest(r).slice(0, 12))
    add('opinion', id, r, r?.state ?? 'INVALID')
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  // Feedback identity deliberately excludes operational PR state (draft/ready,
  // mergeability, behind count, reopen and workflow transition events). The
  // exact HEAD/base, PR description and actual feedback records remain bound.
  // This prevents the orchestrator's own Ready transition from invalidating
  // the independent review it is required to precede.
  const identity = {
    pr: s.pr, head: s.head, base: s.base, baseRef: s.baseRef,
    reviewDecision: s.reviewDecision ?? null
  }
  const feedbackReactions = (s.reactions ?? []).filter(reaction =>
    reaction?.user?.type !== 'Bot')
  const feedbackVersion = digest({
    ...identity,
    body: readSlot(s.body).prefix.trimEnd(),
    items: items.map(({ key, version }) => ({ key, version })),
    // Reactions by bots are engagement/automation metadata, not actionable
    // feedback. Human reactions remain versioned as an observable signal.
    reactions: feedbackReactions
  })
  return { ...identity, feedbackVersion, items }
}

const FEEDBACK_DISPOSITION_STATUSES = [
  'informational', 'fixed', 'not-a-defect', 'tracked-out-of-scope',
  'awaiting-independent-confirmation'
]
export function parseFeedbackDispositions(value) {
  let entries
  try { entries = JSON.parse(value) } catch { return null }
  if (!Array.isArray(entries) || entries.length > 500) return null
  const keys = new Set()
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).some(k => !['key','version','receipt_version','status','evidence','issue','owner'].includes(k)) ||
        !nonempty(entry.key) || !FEEDBACK_DISPOSITION_STATUSES.includes(entry.status) ||
        !nonempty(entry.evidence) || entry.evidence.length > 1200 || keys.has(entry.key)) return null

    // Source feedback uses the canonical 64-hex inventory version. A malformed
    // task-bound audit reply is not source feedback, so its immutable
    // comment-version is represented separately as receipt_version.
    if (Object.hasOwn(entry, 'receipt_version')) {
      const receiptMatch = typeof entry.receipt_version === 'string'
        ? entry.receipt_version.match(/^([1-9][0-9]*):([a-f0-9]{64})$/) : null
      const keyMatch = entry.key.match(/^(?:conversation|inline|submitted):([1-9][0-9]*)$/)
      if (!receiptMatch || !keyMatch || receiptMatch[1] !== keyMatch[1] ||
          Object.hasOwn(entry, 'version')) return null
    } else if (!/^[a-f0-9]{64}$/.test(entry.version)) return null

    keys.add(entry.key)
    if (entry.status === 'tracked-out-of-scope' &&
        (!Number.isSafeInteger(entry.issue) || entry.issue < 1 || !nonempty(entry.owner))) return null
    if (entry.status !== 'tracked-out-of-scope' &&
        (Object.hasOwn(entry, 'issue') || Object.hasOwn(entry, 'owner'))) return null
  }
  return entries
}
export function feedbackDispositionCoverage(s, report) {
  if (!Array.isArray(report?.feedbackDispositions)) return false
  const source = feedbackSourceInventory(s).items
  const received = new Map(report.feedbackDispositions.map(x => [x.key, x]))
  const sourceKeys = new Set(source.map(item => item.key))
  if (!source.every(item => {
    const disposition = received.get(item.key)
    return !!disposition && disposition.version === item.version
  })) return false

  // A malformed response bound to a genuine task is excluded from source
  // feedback to keep the request digest stable, but remains an immutable audit
  // receipt. A later report may carry its exact comment ID/version as an extra
  // disposition, but only for the same audit stage.
  const stage = String(report.schema ?? '').startsWith('REVIEW-PROVENANCE') ? 'review' :
    String(report.schema ?? '').startsWith('TASK-GAP-AUDIT') ? 'gap' : null
  const records = [
    ...(s.comments ?? []).map(c => ({ key:'conversation:' + c.id, c })),
    ...(s.inline ?? []).map(c => ({ key:'inline:' + c.id, c })),
    ...(s.submitted ?? []).map(c => ({ key:'submitted:' + c.id, c:{ ...c, updated_at:timestamp(c) } }))
  ]
  return [...received.values()].filter(item => !sourceKeys.has(item.key)).every(item => {
    const record = records.find(x => x.key === item.key)
    return !!stage && !!record && version(record.c) === item.receipt_version &&
      taskBoundAuditReply(record.c, s, stage)
  })
}
export function qualityRequestKey(s, stage) {
  if (!['review', 'gap'].includes(stage)) throw Error('Unknown quality request stage')
  const identity = {
    schema: QUALITY_REQUEST_SCHEMA, stage, pr: s.pr, head: s.head, base: s.base,
    feedbackVersion: feedbackSourceInventory(s).feedbackVersion
  }
  if (stage === 'review') identity.reviewFingerprint = reviewDiffFingerprint(s)
  else {
    identity.ciEvidenceFingerprint = ciEvidenceFingerprint(s.ci)
    identity.learningCheckpointVersion = currentFinalLearningCheckpoint(s)?.version ?? 'NONE'
  }
  return digest(identity)
}
function compactAuditReceipt(comment, stage) {
  const parsed = stage === 'review'
    ? (report3Like(comment) ? parseReviewV3(comment) :
      report2Like(comment) ? parseReviewV2(comment) : parseReview(comment))
    : (gap4Like(comment) ? parseGapReportV4(comment) :
      gap3Like(comment) ? parseGapReportV3(comment) :
      gap2Like(comment) ? parseGapReportV2(comment) : parseGapReport(comment))
  const requestLine = String(comment.body ?? '').split(/\r?\n/)
    .find(line => line.startsWith('request_key:'))
  const fields = parsed ? {
    schema:parsed.schema, target:parsed.target, HEAD_SHA:parsed.HEAD_SHA, base_SHA:parsed.base_SHA,
    verdict:parsed.verdict, findings:parsed.findings, required_proof:parsed.required_proof,
    resolves:parsed.resolves, feedbackVersion:parsed.feedbackVersion ?? null,
    ciEvidenceFingerprint:parsed.ciEvidenceFingerprint ?? null,
    reviewFingerprint:parsed.reviewFingerprint ?? null,
    request_key:parsed.request_key ?? null,
    learning_checkpoint:parsed.learning_checkpoint ?? null,
    learning_checkpoint_version:parsed.learning_checkpoint_version ?? null,
    independence:parsed.independence ?? null, read_only:parsed.read_only ?? null,
    findingRegistry:(parsed.findingRegistry ?? []).map(item => ({
      id:item.id, fingerprint:item.fingerprint, status:item.status,
      severity:item.severity, summary:item.summary
    }))
  } : null
  return {
    stage, commentId:comment.id, version:version(comment), updatedAt:timestamp(comment),
    requestKey:parsed?.request_key ?? (requestLine ? requestLine.slice('request_key:'.length).trim() : null),
    verdict:parsed?.verdict ?? 'INVALID', report:fields
  }
}
function encodeAuditLedger(receipts, activeReceipts) {
  const payload = JSON.stringify({ receipts, activeReceipts })
  const encoded = deflateRawSync(Buffer.from(payload, 'utf8')).toString('base64')
  if (encoded.length > 24000) throw Error('PR audit history exceeds the safe status-comment limit; do not overwrite report history')
  return encoded
}
function decodeAuditLedger(encoded) {
  if (typeof encoded !== 'string' || encoded.length > 24000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null
  try {
    const value = JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf8'))
    if (!value || !Array.isArray(value.receipts) || value.receipts.length > 512 ||
        !value.activeReceipts || typeof value.activeReceipts !== 'object' ||
        Array.isArray(value.activeReceipts) ||
        Object.keys(value.activeReceipts).some(key => !['review', 'gap'].includes(key))) return null

    const validReceipt = (receipt, expectedStage = null) => {
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
          Object.keys(receipt).some(key => ![
            'stage', 'commentId', 'version', 'updatedAt', 'requestKey', 'verdict', 'report'
          ].includes(key)) ||
          !['review', 'gap'].includes(receipt.stage) ||
          (expectedStage && receipt.stage !== expectedStage) ||
          !Number.isSafeInteger(receipt.commentId) || receipt.commentId < 1 ||
          typeof receipt.version !== 'string' ||
          !new RegExp('^' + receipt.commentId + ':[a-f0-9]{64}$').test(receipt.version) ||
          !time(receipt.updatedAt) ||
          !(receipt.requestKey === null || /^[a-f0-9]{64}$/.test(receipt.requestKey)) ||
          !['PASS', 'CHANGES REQUIRED', 'BLOCKED', 'GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED', 'INVALID'].includes(receipt.verdict) ||
          !(receipt.report === null || (receipt.report && typeof receipt.report === 'object' && !Array.isArray(receipt.report))))
        return false
      if (receipt.report) {
        // The audit ledger may retain pre-v3/v4 PASS receipts as historical
        // evidence. Only the current schemas must carry the matching request key;
        // legacy schema versions are never promoted to current gate evidence.
        const expectedPrefix = receipt.stage === 'review'
          ? 'REVIEW-PROVENANCE-' : 'TASK-GAP-AUDIT-'
        if (receipt.report.schema != null &&
            (typeof receipt.report.schema !== 'string' || !receipt.report.schema.startsWith(expectedPrefix)))
          return false
        const currentSchema = receipt.stage === 'review'
          ? receipt.report.schema === 'REVIEW-PROVENANCE-v3'
          : receipt.report.schema === 'TASK-GAP-AUDIT-v4'
        if (currentSchema && receipt.report.request_key !== receipt.requestKey) return false
        if ((receipt.verdict === 'PASS' || receipt.verdict === 'GAP PASS') &&
            (receipt.report.HEAD_SHA == null || receipt.report.base_SHA == null)) return false
      }
      return true
    }

    const versions = new Set()
    for (const receipt of value.receipts) {
      if (!validReceipt(receipt) || versions.has(receipt.version)) return null
      versions.add(receipt.version)
    }

    for (const stage of ['review', 'gap']) {
      const active = value.activeReceipts[stage] ?? null
      if (active !== null && (!validReceipt(active, stage) ||
          versions.has(active.version) ||
          (stage === 'review' && active.verdict.startsWith('GAP ')) ||
          (stage === 'gap' && ['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(active.verdict))))
        return null
    }
    if (Object.keys(value.activeReceipts).length !== 2 ||
        !Object.hasOwn(value.activeReceipts, 'review') ||
        !Object.hasOwn(value.activeReceipts, 'gap')) return null

    return { receipts: value.receipts, activeReceipts: {
      review: value.activeReceipts.review ?? null,
      gap: value.activeReceipts.gap ?? null
    } }
  } catch {
    return null
  }
}

export function parseQualityRequestComment(comment) {
  if (comment?.user?.type !== 'Bot' || comment?.user?.login !== 'github-actions[bot]' ||
      comment?.user?.id !== GITHUB_ACTIONS_BOT_ID ||
      !Number.isSafeInteger(comment.id) || !time(timestamp(comment)) ||
      typeof comment.body !== 'string') return null
  const markerLines = comment.body.split(/\r?\n/).filter(line =>
    line.startsWith(QUALITY_REQUEST_MARKER) && line.endsWith(' -->'))
  if (markerLines.length !== 1) return null
  try {
    const encoded = markerLines[0].slice(QUALITY_REQUEST_MARKER.length, -4)
    let meta
    try {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 46000) throw Error('invalid compressed request metadata')
      meta = JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf8'))
    } catch {
      // Transitional support for existing raw-JSON request markers.
      meta = JSON.parse(encoded)
    }
    if (meta?.schema !== QUALITY_REQUEST_SCHEMA || !['review','gap'].includes(meta.stage) ||
        !Number.isSafeInteger(meta.pr) || meta.pr < 1 || !sha(meta.head) || !sha(meta.base) ||
        !/^[a-f0-9]{64}$/.test(meta.requestKey) ||
        !/^[a-f0-9]{64}$/.test(meta.feedbackVersion) ||
        !Array.isArray(meta.feedbackItems) || meta.feedbackItems.length > 500 ||
        !Number.isSafeInteger(meta.attempt) || meta.attempt < 1 || meta.attempt > 3 ||
        (meta.reportCommentId != null && (!Number.isSafeInteger(meta.reportCommentId) || meta.reportCommentId < 1)) ||
        !time(meta.issuedAt)) return null
    const keys = new Set()
    for (const item of meta.feedbackItems) {
      if (!item || !nonempty(item.key) || !/^[a-f0-9]{64}$/.test(item.version) || keys.has(item.key)) return null
      keys.add(item.key)
    }
    if (meta.stage === 'review' && !/^[a-f0-9]{64}$/.test(meta.reviewFingerprint)) return null
    if (meta.stage === 'gap' && (!/^[a-f0-9]{64}$/.test(meta.ciEvidenceFingerprint) ||
        !(meta.learningCheckpointVersion === 'NONE' || /^[a-f0-9]{64}$/.test(meta.learningCheckpointVersion))))
      return null
    const ledger = decodeAuditLedger(meta.auditLedger ?? encodeAuditLedger([], { review:null, gap:null }))
    if (!ledger) return null
    meta.auditReceipts = ledger.receipts
    meta.activeReceipts = ledger.activeReceipts
    return meta
  } catch { return null }
}
export function activeQualityRequest(s, stage) {
  if (!['review','gap'].includes(stage)) throw Error('Unknown quality request stage')
  const requestKey = qualityRequestKey(s, stage)
  const sourceVersion = feedbackSourceInventory(s).feedbackVersion
  const ledger = auditLedgerForSnapshot(s)
  const meta = ledger.request
  const expectedItems = feedbackSourceInventory(s).items
    .map(({key,version})=>({key,version}))
  const metaItemsMatch = meta && JSON.stringify(meta.feedbackItems) === JSON.stringify(expectedItems)
  const metaBindingsMatch = stage === 'review'
    ? meta?.reviewFingerprint === reviewDiffFingerprint(s)
    : meta?.ciEvidenceFingerprint === ciEvidenceFingerprint(s.ci) &&
      meta?.learningCheckpointVersion === (currentFinalLearningCheckpoint(s)?.version ?? 'NONE')
  if (meta?.stage === stage && meta.pr === s.pr &&
      meta.head === s.head && meta.base === s.base &&
      meta.requestKey === requestKey && meta.feedbackVersion === sourceVersion &&
      metaItemsMatch && metaBindingsMatch) return meta
  // After the status comment advances to GAP, retain the independently passed
  // Review identity through its active receipt. A later status edit must not
  // invalidate the earlier Review just because the single comment was updated.
  const active = ledger.activeReceipts?.[stage]
  const report = active?.report
  if (!active || !report || active.requestKey !== requestKey ||
      report.request_key !== requestKey ||
      report.HEAD_SHA !== s.head || report.base_SHA !== s.base ||
      report.feedbackVersion !== sourceVersion) return null
  if (stage === 'review' && report.reviewFingerprint !== reviewDiffFingerprint(s)) return null
  if (stage === 'gap' && (report.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci) ||
      report.learning_checkpoint_version !== (currentFinalLearningCheckpoint(s)?.version ?? 'NONE'))) return null
  return {
    schema:QUALITY_REQUEST_SCHEMA, stage, pr:s.pr, head:s.head, base:s.base,
    requestKey:active.requestKey, reportCommentId:active.commentId,
    feedbackVersion:report.feedbackVersion, issuedAt:active.updatedAt,
    activeReceipt:true
  }
}
export function hasQualityRequest(s, stage, requestKey) {
  return requestKey === qualityRequestKey(s, stage) &&
    activeQualityRequest(s, stage)?.requestKey === requestKey
}

export function parseQualityStatusComment(comment) {
  if (comment?.user?.type !== 'Bot' || comment?.user?.login !== 'github-actions[bot]' ||
      comment?.user?.id !== GITHUB_ACTIONS_BOT_ID ||
      !Number.isSafeInteger(comment.id) || !time(timestamp(comment)) ||
      typeof comment.body !== 'string') return null
  const lines = comment.body.split('\n')
  if (lines[0] !== QUALITY_STATUS_MARKER) return null
  const stateLines = lines.filter(line =>
    line.startsWith(QUALITY_STATUS_STATE_MARKER) && line.endsWith(' -->'))
  if (stateLines.length !== 1) return null
  try {
    const state = JSON.parse(stateLines[0].slice(QUALITY_STATUS_STATE_MARKER.length, -4))
    if (state?.schema !== 'DA-PR-QUALITY-STATE-v1' ||
        !Number.isSafeInteger(state.pr) || state.pr < 1 ||
        !sha(state.head) || !sha(state.base) ||
        !['DRAFT','WAITING_FOR_CI','REVIEW_REQUESTED','WAITING_FOR_REVIEW',
          'REVIEW_CHANGES_REQUIRED','REVIEW_REPORT_INVALID','LEARNING_CHECKPOINT','GAP_REQUESTED','WAITING_FOR_GAP',
          'GAP_CHANGES_REQUIRED','GAP_REPORT_INVALID','CI_BLOCKED','READY_FOR_REVIEW','READY','COMPLETE','BLOCKED','CLOSED','AUTOMATION_ERROR'].includes(state.phase) ||
        !time(state.updatedAt) ||
        (state.checkRunId != null && (!Number.isSafeInteger(state.checkRunId) || state.checkRunId < 1)))
      return null
    return state
  } catch { return null }
}
export function buildQualityStatusComment(state, detail) {
  if (state?.schema !== 'DA-PR-QUALITY-STATE-v1' ||
      !Number.isSafeInteger(state.pr) || state.pr < 1 ||
      !sha(state.head) || !sha(state.base) || typeof state.phase !== 'string' ||
      !time(state.updatedAt) || typeof detail !== 'string')
    throw Error('Invalid PR quality status payload')
  if (detail.length > 60000)
    throw Error('PR quality status comment exceeds the safe GitHub comment size; preserve the request/audit ledger and do not truncate it')
  const machine = QUALITY_STATUS_STATE_MARKER + JSON.stringify(state) + ' -->'
  return [QUALITY_STATUS_MARKER, machine, detail].join('\n')
}
const fields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict', 'reviewFingerprint']
const fields2 = ['target', 'HEAD_SHA', 'base_SHA', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict', 'reviewFingerprint']
const fields3 = [...fields2, 'finding_registry', 'feedbackVersion', 'feedback_dispositions', 'learning_record', 'request_key']
const gap2Fields = ['target', 'HEAD_SHA', 'base_SHA', 'feedbackVersion', 'ciEvidenceFingerprint',
  'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings',
  'required_proof', 'independence', 'read_only', 'resolves', 'verdict']
const gap3Fields = ['target', 'HEAD_SHA', 'base_SHA', 'feedbackVersion', 'ciEvidenceFingerprint',
  'transport', 'inspected', 'coverage', 'evidence', 'learning_checkpoint', 'learning_checkpoint_version', 'findings',
  'required_proof', 'independence', 'read_only', 'resolves', 'verdict']
const gap4Fields = [...gap3Fields, 'finding_registry', 'feedback_dispositions', 'request_key']
export { fields2, fields3, gap2Fields, gap3Fields, gap4Fields }
export const CHALLENGE_VALUES = ['ACCEPTABLE', 'NON-BLOCKING-RECOMMENDATIONS', 'CONFIRMED-FINDINGS']
// Compatibility contract: reviews with updated_at >= CHALLENGE_REQUIRED_FROM
// (inclusive) must carry exactly one valid engineering_challenge line; earlier
// v1 reports remain valid without it. The boundary is immutable.
export const CHALLENGE_REQUIRED_FROM = '2026-12-09T14:52:54Z'
export function parseChallengeFrom(value) {
  const s = typeof value === 'string' ? value : ''
  const canonical = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s)
  const ms = canonical ? Date.parse(s) : NaN
  const roundTrip = Number.isFinite(ms) &&
    (new Date(ms).toISOString() === s || new Date(ms).toISOString().replace('.000Z', 'Z') === s)
  if (!canonical || !roundTrip) throw new Error('Invalid CHALLENGE_REQUIRED_FROM transition boundary: canonical UTC ISO-8601 required')
  return ms
}
export const CHALLENGE_FROM_MS = parseChallengeFrom(CHALLENGE_REQUIRED_FROM)

// Missing or malformed session identity is a non-blocking UNVERIFIED annotation.
// Only a positively identified writer/reviewer execution collision is NOT_INDEPENDENT.
function optionalReportField(lines, name) {
  const matches = lines.filter(line => line.startsWith(name + ':'))
  if (matches.length !== 1) return ''
  return matches[0].slice(name.length + 1).trim()
}
function sessionIndependenceAnnotation(lines) {
  const writerSessionIds = optionalReportField(lines, 'writer_session_ids')
  const reviewerSessionId = optionalReportField(lines, 'reviewer_session_id')
  const reviewerProvenance = optionalReportField(lines, 'reviewer_provenance')
  const declared = optionalReportField(lines, 'independence')
  const check = validateSessionIndependence(writerSessionIds, reviewerSessionId)
  const collision = check.reasons.includes('REVIEWER_IS_WRITER')
  // Distinct opaque strings alone do not establish where execution IDs came from.
  // Without a source/provenance note, keep the relationship UNVERIFIED.
  const provenanceComplete = !!reviewerProvenance &&
    !/\b(?:UNVERIFIED|UNKNOWN|BLOCKED)\b/i.test(reviewerProvenance)
  const declaredValid = ['', 'VERIFIED', 'UNVERIFIED', 'NOT_INDEPENDENT'].includes(declared)
  const independence = collision || declared === 'NOT_INDEPENDENT'
    ? 'NOT_INDEPENDENT'
    : declared === 'UNVERIFIED' || !check.valid || !provenanceComplete || !declaredValid
      ? 'UNVERIFIED' : 'VERIFIED'
  const independenceNote = optionalReportField(lines, 'independence_note') ||
    (independence === 'UNVERIFIED'
      ? 'Writer/reviewer session separation could not be verified from available identity data.'
      : independence === 'NOT_INDEPENDENT'
        ? 'The reviewer execution matches a known writer execution.' : '')
  return { writerSessionIds:writerSessionIds, reviewerSessionId, reviewerProvenance,
    independence, independenceNote, independenceReasons:check.reasons }
}

export function parseReview(c) {
  if (!trustedAuditAuthor(c) || !marked(c, REPORT) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) || !validResolves(r.resolves)) return null
  const lines = c.body.split('\n')
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  return r
}

// REVIEW-PROVENANCE-v2: replaces the flat `writers`/`reviewer` text fields with
// explicit, opaque session-ID fields. `writer_session_ids` is a comma-separated
// list; `reviewer_session_id` is a single opaque token. Dates, URLs and
// execution descriptions belong in `reviewer_provenance`, never in an ID field.
// v1/v2 receipts remain historical evidence; only v3 authorizes a new review PASS.
export function parseReviewV2(c) {
  if (!trustedAuditAuthor(c) || !report2Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'REVIEW-PROVENANCE-v2' }
  const lines = c.body.split('\n')
  for (const name of fields2) {
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) ||
      !validResolves(r.resolves)) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  r.independenceReasons = identity.independenceReasons
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  return r

}

// Stable finding IDs are reviewer-owned; fingerprints make accidental ID
// reuse detectable. Structural validation does not replace semantic review.
// A finding fingerprint binds its stable ID, severity and canonical summary.
// Changing the finding's identity or meaning requires an explicitly new record.
export function findingFingerprint({ id, severity, summary }) {
  return digest(['DA-AUDIT-FINDING-v1', id, severity, String(summary ?? '').trim()])
}
export function parseFindingRegistry(value, expectedPrefix) {
  let entries
  try { entries = JSON.parse(value) } catch { return null }
  if (!Array.isArray(entries) || entries.length > 100) return null
  const ids = new Set()
  const statuses = ['OPEN', 'RESOLVED', 'NOT_A_FINDING', 'ACCEPTED']
  const severities = ['P0', 'P1', 'P2', 'P3']
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).some(key => !['id','fingerprint','status','severity','summary','resolutionEvidence','adjudicationEvidence','trackingIssue','owner','authorizationReference','acceptanceEvidence'].includes(key)) ||
        typeof entry.id !== 'string' || !new RegExp('^' + expectedPrefix + '-[A-Z0-9][A-Z0-9._-]{2,63}$').test(entry.id) ||
        ids.has(entry.id) || typeof entry.summary !== 'string' ||
        entry.summary.trim().length < 10 || entry.summary.length > 500 ||
        !severities.includes(entry.severity) ||
        entry.fingerprint !== findingFingerprint(entry) ||
        !statuses.includes(entry.status)) return null
    ids.add(entry.id)
    if (entry.status === 'RESOLVED' &&
        (!Array.isArray(entry.resolutionEvidence) || entry.resolutionEvidence.length < 2 ||
         entry.resolutionEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status === 'NOT_A_FINDING' &&
        (!Array.isArray(entry.adjudicationEvidence) || entry.adjudicationEvidence.length < 1 ||
         entry.adjudicationEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status === 'ACCEPTED' &&
        (!Number.isSafeInteger(entry.trackingIssue) || entry.trackingIssue < 1 ||
         typeof entry.owner !== 'string' || !entry.owner.trim() ||
         typeof entry.authorizationReference !== 'string' || !entry.authorizationReference.trim() ||
         !Array.isArray(entry.acceptanceEvidence) || entry.acceptanceEvidence.length < 1 ||
         entry.acceptanceEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status !== 'RESOLVED' && Object.hasOwn(entry, 'resolutionEvidence')) return null
    if (entry.status !== 'NOT_A_FINDING' && Object.hasOwn(entry, 'adjudicationEvidence')) return null
    if (entry.status !== 'ACCEPTED' &&
        ['trackingIssue','owner','authorizationReference','acceptanceEvidence'].some(key => Object.hasOwn(entry,key))) return null
  }
  return entries
}
function findingRegistryCovers(prior, passing) {
  if (!Array.isArray(prior?.findingRegistry)) return true
  const next = new Map((passing?.findingRegistry ?? []).map(f => [f.id, f]))
  return prior.findingRegistry.every(old => {
    const replacement = next.get(old.id)
    if (!replacement) return false
    if (replacement.fingerprint !== old.fingerprint) return false
    if (old.status !== 'OPEN') return replacement.status !== 'OPEN'
    return ['RESOLVED','NOT_A_FINDING','ACCEPTED'].includes(replacement.status)
  })
}
function trustedStructuredAuditReceipt(c) {
  if (!trustedAuditAuthor(c)) return false
  if (report3Like(c)) return !!parseReviewV3(c)
  if (report2Like(c)) return !!parseReviewV2(c)
  if (reportLike(c)) return !!parseReview(c)
  if (gap4Like(c)) return !!parseGapReportV4(c)
  if (gap3Like(c)) return !!parseGapReportV3(c)
  if (gap2Like(c)) return !!parseGapReportV2(c)
  if (gapLike(c)) return !!parseGapReport(c)
  return false
}
export function priorReceiptResolutionDiagnostics(candidate, reports, s) {
  const { c, r } = candidate ?? {}
  if (!c || !r) return { valid:false, requested:[], items:[] }
  const requested = resolveVersions(r.resolves)
  if (requested.length === 0) return { valid:true, requested, items:[] }

  // Every requested immutable receipt must exist earlier than this report.
  // Keep each comparison visible so CI diagnostics identify the exact failure.
  const reportAt = timestamp(c)
  const allReceipts = new Map(reports.map(entry =>
    [receiptVersionOf(entry), entry]))
  const sourceItems = s ? feedbackSourceInventory(s).items : []
  const items = requested.map(receiptVersion => {
    const prior = allReceipts.get(receiptVersion)
    if (!prior) return {
      receiptVersion, foundEarlier: false, registryCovered:false,
      candidateUpdatedAt: reportAt,
      availablePriorReceipts: reports.map(({ c: item }) => ({
        commentId:item.c.id, updatedAt:timestamp(item.c), version:receiptVersionOf(item),
        earlierThanCandidate:time(timestamp(item)) && time(reportAt) &&
          Date.parse(reportAt) > Date.parse(timestamp(item))
      }))
    }
    const priorVersion = receiptVersionOf(prior)
    if (!time(timestamp(prior.c)) || !time(reportAt) ||
        Date.parse(reportAt) <= Date.parse(timestamp(prior.c))) return {
      receiptVersion, foundEarlier:false, registryCovered:false,
      priorCommentId:prior.c.id, priorUpdatedAt:timestamp(prior.c),
      candidateUpdatedAt:reportAt, reason:'PRIOR_RECEIPT_NOT_STRICTLY_EARLIER'
    }
    if (prior.r) {
      const priorHasRegistry = Array.isArray(prior.r.findingRegistry)
      let registryCovered
      if (priorHasRegistry) {
        registryCovered = findingRegistryCovers(prior.r, r)
      } else {
        // Legacy schemas have no stable finding registry. Historical reports
        // predate the task protocol and must be adjudicated as source feedback;
        // task-bound legacy reports require the immutable receipt_version form.
        const stage = String(r.schema ?? '').startsWith('REVIEW-PROVENANCE') ? 'review' :
          String(r.schema ?? '').startsWith('TASK-GAP-AUDIT') ? 'gap' : null
        const key = (s.comments ?? []).some(x => x.id === prior.c.id)
          ? 'conversation:' + prior.c.id : 'submitted:' + prior.c.id
        const isTaskBound = prior.archived === true ||
          (!!s && !!stage && taskBoundAuditReply(prior.c, s, stage))
        const sourceItem = sourceItems.find(item => item.key === key)
        const disposition = isTaskBound
          ? r.feedbackDispositions?.find(entry =>
              entry.key === key && entry.receipt_version === receiptVersion)
          : sourceItem && r.feedbackDispositions?.find(entry =>
              entry.key === sourceItem.key && entry.version === sourceItem.version)
        registryCovered = !!disposition && disposition.status !== 'awaiting-independent-confirmation'
      }
      return {
        receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
        priorSchema:prior.r.schema ?? null,
        priorUpdatedAt:prior.c.updated_at,
        currentUpdatedAt:c.updated_at,
        priorFindingCount:prior.r.findingRegistry?.length ?? null,
        legacyRegistryAdjudicated:!priorHasRegistry ? registryCovered : null,
        registryCovered
      }
    }
    const source = sourceItems.find(item =>
      item.key === 'conversation:' + prior.c.id || item.key === 'submitted:' + prior.c.id)
    if (source) {
      const disposition = r.feedbackDispositions?.find(entry =>
        entry.key === source.key && entry.version === source.version)
      return {
        receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
        priorSchema:null, sourceFeedbackKey:source.key,
        sourceFeedbackVersion:source.version,
        dispositionStatus:disposition?.status ?? null,
        registryCovered:!!disposition && disposition.status !== 'awaiting-independent-confirmation'
      }
    }
    const stage = String(r.schema ?? '').startsWith('REVIEW-PROVENANCE') ? 'review' :
      String(r.schema ?? '').startsWith('TASK-GAP-AUDIT') ? 'gap' : null
    const key = (s.comments ?? []).some(x => x.id === prior.c.id)
      ? 'conversation:' + prior.c.id
      : 'submitted:' + prior.c.id
    const disposition = (prior.archived === true || taskBoundAuditReply(prior.c, s, stage)) &&
      r.feedbackDispositions?.find(entry => entry.key === key && entry.receipt_version === receiptVersion)
    return {
      receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
      priorSchema:null, sourceFeedbackKey:key,
      dispositionStatus:disposition?.status ?? null,
      registryCovered:!!disposition && disposition.status !== 'awaiting-independent-confirmation'
    }
  })
  return { valid:items.every(item => item.registryCovered), requested, items }
}
function priorReceiptResolutionsAreComplete(candidate, reports, s) {
  return priorReceiptResolutionDiagnostics(candidate, reports, s).valid
}
function resolvedFindingLedgersAreContinuous(passes, reports) {
  return passes.every(pass => {
    const resolvedVersions = new Set(resolveVersions(pass.r.resolves))
    return reports.filter(prior => time(timestamp(prior.c)) &&
      Date.parse(timestamp(pass.c)) > Date.parse(timestamp(prior.c)) &&
      resolvedVersions.has(receiptVersionOf(prior)))
      .every(prior => findingRegistryCovers(prior.r, pass.r))
  })
}
export function parseReviewV3(c) {
  if (!trustedAuditAuthor(c) || !report3Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'REVIEW-PROVENANCE-v3' }
  const lines = c.body.split('\n')
  for (const name of fields3) {
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) ||
      !/^[a-f0-9]{64}$/.test(r.request_key) || !validResolves(r.resolves)) return null
  const registry = parseFindingRegistry(r.finding_registry, 'REV')
  if (!registry) return null
  r.findingRegistry = registry
  r.feedbackDispositions = parseFeedbackDispositions(r.feedback_dispositions)
  if (!r.feedbackDispositions || !/^[a-f0-9]{64}$/.test(r.feedbackVersion)) return null
  if (r.learning_record === 'none') r.learningRecord = null
  else {
    try { r.learningRecord = JSON.parse(r.learning_record) } catch { return null }
    if (!validInput(r.learningRecord)) return null
  }
  if (r.verdict === 'PASS' && !r.learningRecord) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  r.independenceReasons = identity.independenceReasons
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  if (r.verdict === 'PASS' && (r.findings !== 'none' || r.findingRegistry.some(x => x.status === 'OPEN') ||
      r.feedbackDispositions.some(x => x.status === 'awaiting-independent-confirmation'))) return null
  if (r.findings !== 'none' && !r.findingRegistry.some(x => x.status === 'OPEN')) return null
  return r
}

// Effective PR-diff identity for review applicability: the PR's own changed
// files with their blob SHAs, independent of the (possibly advanced) main.
// A prior independent PASS stays reusable across a main advance only when
// this fingerprint is unchanged AND the main delta is proven unrelated by
// assessReviewApplicability(); filename overlap alone never proves that.
export function reviewDiffFingerprint(s) {
  const files = [...(s.prFiles ?? [])]
    .map(f => ({ p: f.filename, s: f.status, sha: f.sha ?? null, prev: f.previous_filename ?? null }))
    .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0))
  return digest({ prFiles: files })
}
// Conservative applicability assessment for reusing a prior PASS after main
// moved. Returns {reuse:boolean, reason, scope[]} where scope lists the
// targeted re-review areas when reuse is not permitted. Any ambiguity,
// missing delta evidence, PR-diff change, author change, conflicts/adverse
// feedback or unknown delta category fails closed (reuse=false).
export function assessReviewApplicability(prior, current) {
  const deny = (reason, scope = []) => ({ reuse: false, reason, scope })
  if (!prior || !current) return deny('missing_applicability_input')
  if (prior.head !== current.head) return deny('pr_head_changed', ['full'])
  if (prior.prFilesFingerprint !== current.prFilesFingerprint) return deny('pr_diff_changed', ['full'])
  if (prior.author !== current.author) return deny('author_changed', ['full'])
  if (!Array.isArray(current.mainDeltaFiles)) return deny('missing_main_delta')
  if (current.conflicts || current.adverseFeedback) return deny('conflict_or_adverse_feedback', ['full'])
  const prPaths = new Set((current.prFiles ?? []).map(f => f.filename))
  const deltaPaths = (current.mainDeltaFiles ?? []).map(f => f.filename)
  if (deltaPaths.some(p => prPaths.has(p))) return deny('main_delta_overlaps_pr_files', ['overlap'])
  const tagOf = p => classifyTagsLocal(p)
  const scope = new Set()
  for (const p of deltaPaths) {
    for (const t of tagOf(p)) {
      if (t === 'unknown') return deny('unknown_main_delta_path', ['full'])
      if (['api-src', 'auth-sec', 'db-migration', 'manifest', 'workflow', 'ci-tooling', 'test-config', 'pg-test', 'api-integration-test', 'ui', 'unknown'].includes(t)) scope.add(t)
    }
  }
  if (scope.size) return deny('main_delta_relevant', [...scope].sort())
  return { reuse: true, reason: 'main_delta_proven_unrelated', scope: [] }
}
function classifyTagsLocal(filename) {
  const tags = []
  const add = t => { if (!tags.includes(t)) tags.push(t) }
  if (filename.startsWith('packages/api/integration-tests/postgres/')) add('pg-test')
  else if (filename.startsWith('packages/api/integration-tests/')) add('api-integration-test')
  else if (filename.startsWith('packages/api/')) add('api-src')
  else if (filename.startsWith('.github/workflows/') || filename.startsWith('.github/actions/')) add('workflow')
  else if (filename.startsWith('quality/')) add('ci-tooling')
  else if (filename.includes('/migrations/')) add('db-migration')
  else if (filename === 'bun.lock' || filename.endsWith('package.json') || filename === 'turbo.json') add('manifest')
  else if (filename.startsWith('apps/')) add('ui')
  else if (filename.startsWith('docs/') || filename === 'AGENTS.md' || filename === 'README.md') add('docs')
  else add('unknown')
  if (/(dogruadres-access|authorization|session|mfa|permission|tenant|ingress|authentication|secret)/i.test(filename) &&
      (filename.startsWith('packages/api/src/') || filename.startsWith('quality/security/'))) add('auth-sec')
  if (filename.startsWith('quality/security/')) add('auth-sec')
  return tags
}
function reviewStateResult(s) {
  const source = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
  const reportShaped = source.filter(reportLike)
  const reports = reportShaped.filter(c => trustedAuditAuthor(c))
  const target = REPO + ' PR #' + s.pr
  const liveParsed = reports.map(c => ({ c, r: report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c) }))
  const parsed = mergeAuditReceipts(liveParsed, archivedAuditReceipts(s, 'review'))
  const activeRequestKey = qualityRequestKey(s, 'review')
  // Preserve the exact-request reply even when it falsely reports another
  // HEAD/base. Otherwise a wrong-revision answer would be discarded as stale
  // while an older PASS remained active and the orchestrator could advance.
  const current = parsed.filter(({ c, r, archived }) => !archived &&
    (!r || r.target !== target || (r.HEAD_SHA === s.head && r.base_SHA === s.base) ||
      (r.schema === 'REVIEW-PROVENANCE-v3' && r.request_key === activeRequestKey)))
  const expectedFingerprint = reviewDiffFingerprint(s)
  const expectedFeedbackVersion = feedbackSourceInventory(s).feedbackVersion
  const validPass = candidate => {
    const { r } = candidate
    return r?.schema === 'REVIEW-PROVENANCE-v3' && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base && r.verdict === 'PASS' &&
      r.required_proof === 'VERIFIED' && r.findings === 'none' &&
      r.findingRegistry?.every(f => f.status !== 'OPEN') &&
      r.feedbackVersion === expectedFeedbackVersion && feedbackDispositionCoverage(s, r) &&
      r.request_key === qualityRequestKey(s, 'review') && hasQualityRequest(s, 'review', r.request_key) &&
      r.learningRecord && r.reviewFingerprint === expectedFingerprint && r.independence !== 'NOT_INDEPENDENT' &&
      priorReceiptResolutionsAreComplete(candidate, parsed, s)
  }
  const passes = current.filter(validPass)
  const unresolved = current.filter(x => !validPass(x)).filter(({ c, r }) => !passes.some(({ c: p, r: pr }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr)))
  const ledgerContinuous = resolvedFindingLedgersAreContinuous(passes, parsed)
  const archivedUnresolved = parsed.filter(archivedReceiptBlocks).filter(prior =>
    !passes.some(pass => time(timestamp(pass.c)) &&
      Date.parse(timestamp(pass.c)) > Date.parse(timestamp(prior.c)) &&
      resolveVersions(pass.r.resolves).includes(receiptVersionOf(prior)) &&
      findingRegistryCovers(prior.r, pass.r) &&
      priorReceiptResolutionsAreComplete(pass, parsed, s)))
  const valid = passes.length > 0 && unresolved.length === 0 &&
    archivedUnresolved.length === 0 && ledgerContinuous
  const exactTarget = parsed.filter(({ r }) => r?.target === target)
  const exactSource = exactTarget.filter(({ r }) => r.HEAD_SHA === s.head && r.base_SHA === s.base)
  const reasonCodes = new Set()
  if (!valid) {
    if (reportShaped.length === 0) reasonCodes.add('REVIEW_REPORT_MISSING')
    else if (reports.length === 0) reasonCodes.add('REVIEW_REPORT_UNTRUSTED_AUTHOR')
    if (reports.length > 0 && exactSource.length === 0) {
      if (exactTarget.length > 0) reasonCodes.add('REVIEW_REPORT_STALE_HEAD_BASE')
      else if (parsed.some(({ r }) => r === null)) reasonCodes.add('REVIEW_REPORT_SCHEMA_INVALID')
      else reasonCodes.add('REVIEW_REPORT_WRONG_TARGET')
    }
    for (const { r } of exactSource) {
      if (!r) { reasonCodes.add('REVIEW_REPORT_SCHEMA_INVALID'); continue }
      if (r.schema !== 'REVIEW-PROVENANCE-v3') reasonCodes.add('REVIEW_REPORT_V3_REQUIRED')
      if (r.reviewFingerprint !== expectedFingerprint) reasonCodes.add('REVIEW_FINGERPRINT_MISMATCH')
      if (r.verdict !== 'PASS') reasonCodes.add('REVIEW_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reasonCodes.add('REVIEW_PROOF_INCOMPLETE')
      if (r.findings !== 'none') reasonCodes.add('REVIEW_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reasonCodes.add('REVIEW_SESSION_NOT_INDEPENDENT')
    }
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' && r.feedbackVersion !== expectedFeedbackVersion))
      reasonCodes.add('REVIEW_FEEDBACK_VERSION_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' &&
      (r.request_key !== qualityRequestKey(s, 'review') || !hasQualityRequest(s, 'review', r.request_key))))
      reasonCodes.add('REVIEW_TASK_REQUEST_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' && !feedbackDispositionCoverage(s, r)))
      reasonCodes.add('REVIEW_FEEDBACK_DISPOSITION_INCOMPLETE')
    if (passes.length > 0 && unresolved.length > 0) reasonCodes.add('REVIEW_PRIOR_REPORT_UNRESOLVED')
    if (archivedUnresolved.length) reasonCodes.add('REVIEW_ARCHIVED_REPORT_UNRESOLVED')
    if (!ledgerContinuous) reasonCodes.add('REVIEW_FINDING_LEDGER_DISCONTINUITY')
  }
  const diagnosticReports = reportShaped.map(c => {
    const isTrusted = trustedAuditAuthor(c)
    const r = isTrusted ? (report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c)) : null
    const resolver = passes.find(({ c: p, r: pr }) => time(c.updated_at) &&
      Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
      resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr))
    return {
      commentId: Number.isSafeInteger(c.id) ? c.id : null, trusted: isTrusted,
      schema: report3Like(c) ? 'REVIEW-PROVENANCE-v3' : report2Like(c) ? 'REVIEW-PROVENANCE-v2' : 'REVIEW-PROVENANCE-v1',
      target: r?.target ?? null, headSha: r?.HEAD_SHA ?? null, baseSha: r?.base_SHA ?? null,
      verdict: r?.verdict ?? null, requiredProof: r?.required_proof ?? null,
      reportedFingerprint: r?.reviewFingerprint ?? null, fingerprintMatches: r?.reviewFingerprint === expectedFingerprint,
      independence: r?.independence ?? 'UNVERIFIED',
      independenceNote: r?.independenceNote ?? 'Session separation was not verifiable.',
      findingCount: r?.findingRegistry?.length ?? null,
      openFindingIds: r?.findingRegistry?.filter(x => x.status === 'OPEN').map(x => x.id) ?? [],
      resolvedByCommentId: resolver?.c.id ?? null,
      version: isTrusted && Number.isSafeInteger(c.id) ? version(c) : null
    }
  })
  const diagnostics = { valid, reasonCodes: [...reasonCodes], target, head: s.head, base: s.base,
    expectedFingerprint, expectedFeedbackVersion, reportCount: reportShaped.length,
    trustedReportCount: reports.length, reports: diagnosticReports }
  return { versions: valid ? current.map(({ c }) => version(c)).sort() : null, diagnostics, parsed, passes }
}

export function reviewStateDiagnostics(s) {
  return reviewStateResult(s).diagnostics
}

function reviewState(s) {
  return reviewStateResult(s).versions
}

// Final per-PR GAP audit (TASK-GAP-AUDIT-v4). Codex is optional feedback and
// never a merge gate; GAP PASS from a genuinely separate read-only execution
// is required at the final `check` stage (failure id PR-GAP-01).
const gapFields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport',
  'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'independence',
  'read_only', 'resolves', 'verdict']
export function parseGapReport(c) {
  if (!trustedAuditAuthor(c) || !marked(c, GAP) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of gapFields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  return r
}
export function parseGapReportV2(c) {
  if (!trustedAuditAuthor(c) || !marked(c, GAP) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of gap2Fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  return r
}
// TASK-GAP-AUDIT-v3: v2 fields plus explicit session-ID fields
// (writer_session_ids / reviewer_session_id / reviewer_provenance). v1/v2
// reports do not authorize a new merge under the v4 gate.
export function parseGapReportV3(c) {
  if (!trustedAuditAuthor(c) || !gap3Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'TASK-GAP-AUDIT-v3' }
  const lines = c.body.split('\n')
  const hasLearningCheckpoint = lines.some(line => line.startsWith('learning_checkpoint:'))
  const hasLearningVersion = lines.some(line => line.startsWith('learning_checkpoint_version:'))
  const legacyV3 = !hasLearningCheckpoint && !hasLearningVersion
  for (const name of gap3Fields) {
    if (legacyV3 && name === 'learning_checkpoint') { r[name] = 'INCOMPLETE'; continue }
    if (legacyV3 && name === 'learning_checkpoint_version') { r[name] = 'NONE'; continue }
    if (name === 'independence') { r[name] = optionalReportField(lines, name); continue }
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'FINDINGS', 'INCOMPLETE'].includes(r.learning_checkpoint) ||
      (r.learning_checkpoint_version !== 'NONE' && !/^[a-f0-9]{64}$/.test(r.learning_checkpoint_version)) ||
      (r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === 'NONE') ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.reviewerProvenance = identity.reviewerProvenance
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  return r
}

export function parseGapReportV4(c) {
  if (!trustedAuditAuthor(c) || !gap4Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'TASK-GAP-AUDIT-v4' }
  const lines = c.body.split('\n')
  for (const name of gap4Fields) {
    if (name === 'independence') { r[name] = optionalReportField(lines, name); continue }
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'FINDINGS', 'INCOMPLETE'].includes(r.learning_checkpoint) ||
      (r.learning_checkpoint_version !== 'NONE' && !/^[a-f0-9]{64}$/.test(r.learning_checkpoint_version)) ||
      (r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === 'NONE') ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.request_key) || !validResolves(r.resolves)) return null
  const registry = parseFindingRegistry(r.finding_registry, 'GAP')
  if (!registry) return null
  r.findingRegistry = registry
  r.feedbackDispositions = parseFeedbackDispositions(r.feedback_dispositions)
  if (!r.feedbackDispositions) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.reviewerProvenance = identity.reviewerProvenance
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  if (r.verdict === 'GAP PASS' && (r.findings !== 'none' || r.findingRegistry.some(x => x.status === 'OPEN') ||
      r.feedbackDispositions.some(x => x.status === 'awaiting-independent-confirmation'))) return null
  if (r.findings !== 'none' && !r.findingRegistry.some(x => x.status === 'OPEN')) return null
  return r
}
const gap2Like = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT-v2\b/.test(c.body)
function gapStateResult(s) {
  const liveReports = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && gapLike(c))
  const target = REPO + ' PR #' + s.pr
  const expectedFeedback = feedbackSourceInventory(s).feedbackVersion
  const expectedCi = ciEvidenceFingerprint(s.ci)
  const mapReport = c => gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
    gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  const parsed = mergeAuditReceipts(
    liveReports.map(c => ({ c, r:mapReport(c) })),
    archivedAuditReceipts(s, 'gap')
  )
  const reports = parsed
  if (!reports.length) return { versions: null, diagnostics: {
    valid: false, reasonCodes: ['GAP_REPORT_MISSING'], target, head: s.head, base: s.base,
    expectedFeedbackVersion: expectedFeedback, expectedCiEvidenceFingerprint: expectedCi,
    reportCount: 0, reports: []
  }, parsed:[], passes:[] }
  const activeRequestKey = qualityRequestKey(s, 'gap')
  // An answer to the current GAP task must be validated even if it reports a
  // stale or substituted HEAD/base; only reports from older request keys may
  // be ignored as historical receipts.
  const current = parsed.filter(({ c, r, archived }) => !archived &&
    (!r || r.target !== target || (r.HEAD_SHA === s.head && r.base_SHA === s.base) ||
      (r.schema === 'TASK-GAP-AUDIT-v4' && r.request_key === activeRequestKey)))
  const validLearningVersion = currentLearningCheckpointVersion(s)
  const ciIsSettled = ciSettled(s.ci)
  const validPass = candidate => {
    const { r } = candidate
    return r?.schema === 'TASK-GAP-AUDIT-v4' && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base && r.verdict === 'GAP PASS' &&
      r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === validLearningVersion &&
      r.required_proof === 'VERIFIED' && r.findings === 'none' && r.findingRegistry?.every(f => f.status !== 'OPEN') &&
      r.feedbackDispositions?.every(x => x.status !== 'awaiting-independent-confirmation') &&
      feedbackDispositionCoverage(s, r) &&
      r.request_key === qualityRequestKey(s, 'gap') && hasQualityRequest(s, 'gap', r.request_key) &&
      r.independence !== 'NOT_INDEPENDENT' && r.read_only === 'true' && ciIsSettled &&
      r.feedbackVersion === expectedFeedback && r.ciEvidenceFingerprint === expectedCi &&
      priorReceiptResolutionsAreComplete(candidate, parsed, s)
  }
  const passes = current.filter(validPass)
  const unresolved = current.filter(x => !validPass(x)).filter(({ c, r }) => !passes.some(pass =>
    time(timestamp(c)) && Date.parse(timestamp(pass.c)) > Date.parse(timestamp(c)) &&
    resolveVersions(pass.r.resolves).includes(version(c)) && findingRegistryCovers(r, pass.r)))
  const ledgerContinuous = resolvedFindingLedgersAreContinuous(passes, parsed)
  const archivedUnresolved = parsed.filter(archivedReceiptBlocks).filter(prior =>
    !passes.some(pass => time(timestamp(pass.c)) &&
      Date.parse(timestamp(pass.c)) > Date.parse(timestamp(prior.c)) &&
      resolveVersions(pass.r.resolves).includes(receiptVersionOf(prior)) &&
      findingRegistryCovers(prior.r, pass.r) &&
      priorReceiptResolutionsAreComplete(pass, parsed, s)))
  const valid = passes.length > 0 && unresolved.length === 0 &&
    archivedUnresolved.length === 0 && ledgerContinuous
  const exactTarget = parsed.filter(({ r }) => r?.target === target)
  const exactSource = exactTarget.filter(({ r }) => r.HEAD_SHA === s.head && r.base_SHA === s.base)
  const reasonCodes = new Set()
  if (!valid) {
    if (!reports.some(trusted)) reasonCodes.add('GAP_REPORT_UNTRUSTED_AUTHOR')
    if (reports.length > 0 && exactSource.length === 0) {
      if (exactTarget.length > 0) reasonCodes.add('GAP_REPORT_STALE_HEAD_BASE')
      else if (parsed.some(({ r }) => r === null)) reasonCodes.add('GAP_REPORT_SCHEMA_INVALID')
      else reasonCodes.add('GAP_REPORT_WRONG_TARGET')
    }
    for (const { r } of exactSource) {
      if (!r) { reasonCodes.add('GAP_REPORT_SCHEMA_INVALID'); continue }
      if (r.schema !== 'TASK-GAP-AUDIT-v4') reasonCodes.add('GAP_REPORT_V4_REQUIRED')
      if (r.feedbackVersion !== expectedFeedback) reasonCodes.add('GAP_FEEDBACK_VERSION_MISMATCH')
      if (r.ciEvidenceFingerprint !== expectedCi) reasonCodes.add('GAP_CI_FINGERPRINT_MISMATCH')
      if (r.learning_checkpoint !== 'VERIFIED' || r.learning_checkpoint_version !== validLearningVersion) reasonCodes.add('GAP_LEARNING_CHECKPOINT_MISMATCH')
      if (r.verdict !== 'GAP PASS') reasonCodes.add('GAP_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reasonCodes.add('GAP_PROOF_INCOMPLETE')
      if (r.findings !== 'none') reasonCodes.add('GAP_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reasonCodes.add('GAP_SESSION_NOT_INDEPENDENT')
      if (r.read_only !== 'true') reasonCodes.add('GAP_NOT_READ_ONLY')
    }
    if (!ciIsSettled) reasonCodes.add('GAP_CI_NOT_SETTLED')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' && r.feedbackVersion !== expectedFeedback))
      reasonCodes.add('GAP_FEEDBACK_VERSION_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' &&
      (r.request_key !== qualityRequestKey(s, 'gap') || !hasQualityRequest(s, 'gap', r.request_key))))
      reasonCodes.add('GAP_TASK_REQUEST_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' && !feedbackDispositionCoverage(s, r)))
      reasonCodes.add('GAP_FEEDBACK_DISPOSITION_INCOMPLETE')
    if (passes.length > 0 && unresolved.length > 0) reasonCodes.add('GAP_PRIOR_REPORT_UNRESOLVED')
    if (archivedUnresolved.length) reasonCodes.add('GAP_ARCHIVED_REPORT_UNRESOLVED')
    if (!ledgerContinuous) reasonCodes.add('GAP_FINDING_LEDGER_DISCONTINUITY')
  }
  const diagnosticReports = reports.map(({ c, r, archived, receiptVersion }) => {
    const resolver = passes.find(pass => time(timestamp(c)) &&
      Date.parse(timestamp(pass.c)) > Date.parse(timestamp(c)) &&
      resolveVersions(pass.r.resolves).includes(receiptVersion ?? version(c)) &&
      findingRegistryCovers(r, pass.r))
    const reportReasons = new Set()
    if (!r) reportReasons.add('GAP_REPORT_SCHEMA_INVALID')
    else {
      if (r.target !== target) reportReasons.add('GAP_REPORT_WRONG_TARGET')
      if (r.HEAD_SHA !== s.head || r.base_SHA !== s.base) reportReasons.add('GAP_REPORT_STALE_HEAD_BASE')
      if (r.schema !== 'TASK-GAP-AUDIT-v4') reportReasons.add('GAP_REPORT_V4_REQUIRED')
      if (r.feedbackVersion !== expectedFeedback) reportReasons.add('GAP_FEEDBACK_VERSION_MISMATCH')
      if (r.ciEvidenceFingerprint !== expectedCi) reportReasons.add('GAP_CI_FINGERPRINT_MISMATCH')
      if (r.learning_checkpoint !== 'VERIFIED' || r.learning_checkpoint_version !== validLearningVersion)
        reportReasons.add('GAP_LEARNING_CHECKPOINT_MISMATCH')
      if (r.verdict !== 'GAP PASS') reportReasons.add('GAP_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reportReasons.add('GAP_PROOF_INCOMPLETE')
      if (r.findings !== 'none' || r.findingRegistry?.some(x => x.status === 'OPEN')) reportReasons.add('GAP_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reportReasons.add('GAP_SESSION_NOT_INDEPENDENT')
      if (r.read_only !== 'true') reportReasons.add('GAP_NOT_READ_ONLY')
      if (!ciIsSettled) reportReasons.add('GAP_CI_NOT_SETTLED')
      if (!validPass({ c, r }) && !resolver) reportReasons.add('GAP_PRIOR_REPORT_UNRESOLVED')
    }
    return {
      commentId: Number.isSafeInteger(c.id) ? c.id : null, trusted: trusted(c),
      schema: r?.schema ?? (gap4Like(c) ? 'TASK-GAP-AUDIT-v4' : gap3Like(c) ? 'TASK-GAP-AUDIT-v3' :
        gap2Like(c) ? 'TASK-GAP-AUDIT-v2' : 'TASK-GAP-AUDIT-v1'),
      archived:!!archived, receiptVersion:receiptVersion ?? version(c),
      target: r?.target ?? null, headSha: r?.HEAD_SHA ?? null, baseSha: r?.base_SHA ?? null,
      verdict: r?.verdict ?? null, requiredProof: r?.required_proof ?? null,
      reportedFeedbackVersion: r?.feedbackVersion ?? null, feedbackMatches: r?.feedbackVersion === expectedFeedback,
      reportedCiEvidenceFingerprint: r?.ciEvidenceFingerprint ?? null, ciFingerprintMatches: r?.ciEvidenceFingerprint === expectedCi,
      learningCheckpoint: r?.learning_checkpoint ?? null, learningCheckpointVersion: r?.learning_checkpoint_version ?? null,
      learningCheckpointMatches: r?.learning_checkpoint === 'VERIFIED' && r?.learning_checkpoint_version === validLearningVersion,
      independence: r?.independence ?? 'UNVERIFIED', independenceNote: r?.independenceNote ?? 'Session separation was not verifiable.',
      readOnly: r?.read_only ?? null, findingCount: r?.findingRegistry?.length ?? null,
      openFindingIds: r?.findingRegistry?.filter(x => x.status === 'OPEN').map(x => x.id) ?? [],
      resolves: r?.resolves ?? null, resolvedByCommentId: resolver?.c.id ?? null,
      priorReceiptResolution: r ? priorReceiptResolutionDiagnostics({ c, r, receiptVersion }, parsed, s) : null,
      exactRequestKey: r?.request_key ?? null,
      requestMatchesCurrent: r?.request_key === qualityRequestKey(s, 'gap'),
      reasonCodes: [...reportReasons],
      version: Number.isSafeInteger(c.id) ? version(c) : null
    }
  })
  const expectedRequestKey = qualityRequestKey(s, 'gap')
  const expectedFeedbackItems = feedbackSourceInventory(s).items
    .map(({ key, version }) => ({ key, version }))
  const requestCandidates = (s.comments ?? []).filter(c =>
    typeof c.body === 'string' && c.body.includes(QUALITY_REQUEST_MARKER)
  ).map(c => {
    const meta = parseQualityRequestComment(c)
    return {
      commentId: c.id ?? null, parsed: !!meta,
      stage: meta?.stage ?? null, requestKey: meta?.requestKey ?? null,
      requestKeyMatches: meta?.requestKey === expectedRequestKey,
      identityMatches: meta?.pr === s.pr && meta?.head === s.head && meta?.base === s.base,
      feedbackVersionMatches: meta?.feedbackVersion === expectedFeedback,
      feedbackItemsMatch: !!meta && JSON.stringify(meta.feedbackItems) === JSON.stringify(expectedFeedbackItems),
      ciFingerprintMatches: meta?.ciEvidenceFingerprint === expectedCi,
      learningCheckpointMatches: meta?.learningCheckpointVersion === (validLearningVersion ?? 'NONE'),
      issuedAt: meta?.issuedAt ?? null
    }
  })
  const diagnostics = { valid, reasonCodes: [...reasonCodes], target, head: s.head, base: s.base,
    expectedFeedbackVersion: expectedFeedback, expectedCiEvidenceFingerprint: expectedCi,
    expectedRequestKey, requestCandidates,
    learningCheckpointVersion: validLearningVersion, ciSettled: ciIsSettled,
    reportCount: reports.length, reports: diagnosticReports }
  return { versions: valid ? current.map(({ c }) => version(c)).sort() : null, diagnostics, parsed, passes }
}
function gapState(s) { return gapStateResult(s).versions }
export function gapStateDiagnostics(s) { return gapStateResult(s).diagnostics }

// Build a synthetic trusted comment only for local validation. It is never
// published; the live source, PR metadata and existing comments remain read-only.
function validationComment(s, body, updatedAt) {
  const all = [...(s.comments ?? []), ...(s.submitted ?? [])]
  const ids = all.map(x => x.id).filter(Number.isSafeInteger)
  const latest = all.map(x => Date.parse(timestamp(x))).filter(Number.isFinite)
  const id = Math.max(0, ...ids) + 1
  const at = updatedAt ?? new Date(Math.max(Date.now(), ...latest.map(x => x + 1))).toISOString()
  return {
    id, body, updated_at: at,
    user: { login: 'local-report-validator', type: 'User' },
    author_association: 'OWNER'
  }
}

function firstLineFieldErrors(body, header, fields, optional = []) {
  // Treat CRLF and lone-CR text files the same as GitHub's LF-normalized comments.
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n')
  const errors = []
  if (lines[0] !== header) errors.push('HEADER_MUST_BE_EXACT:' + header)
  for (const name of fields) {
    if (optional.includes(name)) continue
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1) errors.push('FIELD_MUST_APPEAR_EXACTLY_ONCE:' + name)
    else if (!matches[0].slice(name.length + 1).trim())
      errors.push('FIELD_VALUE_MUST_BE_ON_FIRST_LINE:' + name)
  }
  return errors
}

// Validate a proposed review receipt against the actual parser and current PR.
// Run before publishing; this catches empty first-line values, aliases, stale
// target/fingerprint and unreconciled adverse or malformed prior reports.
export function validateReviewReportBody(s, body, updatedAt) {
  const errors = firstLineFieldErrors(body, 'REVIEW-PROVENANCE-v3', fields3)
  const candidate = validationComment(s, body, updatedAt)
  const parsed = parseReviewV3(candidate)
  if (!parsed) errors.push('REVIEW_REPORT_PARSER_REJECTED')
  if (parsed) {
    if (parsed.target !== REPO + ' PR #' + s.pr) errors.push('REVIEW_TARGET_MISMATCH')
    if (parsed.HEAD_SHA !== s.head) errors.push('REVIEW_HEAD_MISMATCH')
    if (parsed.base_SHA !== s.base) errors.push('REVIEW_BASE_MISMATCH')
    if (parsed.reviewFingerprint !== reviewDiffFingerprint(s)) errors.push('REVIEW_FINGERPRINT_MISMATCH')
  }
  const state = reviewStateResult({ ...s, comments: [...(s.comments ?? []), candidate] })
  // A correctly bound adverse report is valid evidence to publish even though
  // it must leave the merge gate closed. Only a proposed PASS must also clear
  // every earlier adverse/malformed report through the live review-state gate.
  const candidateDiagnostic = state.diagnostics.reports.find(x => x.commentId === candidate.id)
  if (!candidateDiagnostic || !candidateDiagnostic.trusted ||
      candidateDiagnostic.verdict !== parsed?.verdict ||
      candidateDiagnostic.headSha !== s.head ||
      candidateDiagnostic.baseSha !== s.base ||
      !candidateDiagnostic.fingerprintMatches) {
    errors.push('REVIEW_REPORT_NOT_RECOGNIZED_AS_CURRENT_EVIDENCE')
  }
  if (parsed?.verdict === 'PASS' && !state.diagnostics.valid) {
    errors.push(...state.diagnostics.reasonCodes)
  }
  return {
    valid: errors.length === 0,
    gateReady: state.diagnostics.valid,
    errors: [...new Set(errors)],
    parsed,
    diagnostics: state.diagnostics
  }
}

// Validate a proposed final GAP receipt against the exact current learning,
// feedback and settled-CI bindings before publishing it.
export function validateGapReportBody(s, body, updatedAt) {
  const errors = firstLineFieldErrors(body, 'TASK-GAP-AUDIT-v4', gap4Fields)
  const candidate = validationComment(s, body, updatedAt)
  const parsed = parseGapReportV4(candidate)
  if (!parsed) errors.push('GAP_REPORT_PARSER_REJECTED')
  if (parsed) {
    if (parsed.target !== REPO + ' PR #' + s.pr) errors.push('GAP_TARGET_MISMATCH')
    if (parsed.HEAD_SHA !== s.head) errors.push('GAP_HEAD_MISMATCH')
    if (parsed.base_SHA !== s.base) errors.push('GAP_BASE_MISMATCH')
    if (parsed.feedbackVersion !== gapFeedbackVersion(s)) errors.push('GAP_FEEDBACK_VERSION_MISMATCH')
    if (parsed.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci)) errors.push('GAP_CI_FINGERPRINT_MISMATCH')
    const currentCheckpoint = currentLearningCheckpointVersion(s)
    const reportedCheckpointVersion = learningCheckpointVersion(s.body) ?? 'NONE'
    const checkpointMatches = parsed.learning_checkpoint === 'VERIFIED'
      ? currentCheckpoint !== null && parsed.learning_checkpoint_version === currentCheckpoint
      : currentCheckpoint === null && parsed.learning_checkpoint_version === reportedCheckpointVersion
    if (!checkpointMatches) errors.push('GAP_LEARNING_CHECKPOINT_MISMATCH')
  }
  // Evaluate the complete report set once and expose the same diagnostics the
  // final gate uses. This replaces the old opaque GAP_PASS_NOT_ACCEPTED error.
  const evaluated = gapStateResult({ ...s, comments: [...(s.comments ?? []), candidate] })
  // Findings/blocked receipts remain publishable evidence even before CI and
  // checkpoint settlement; only a proposed PASS must clear the complete gate.
  if (parsed?.verdict === 'GAP PASS' && !evaluated.versions)
    errors.push(...(evaluated.diagnostics.reasonCodes.length
      ? evaluated.diagnostics.reasonCodes : ['GAP_PASS_NOT_ACCEPTED_BY_GATE']))
  const gateReady = parsed?.verdict === 'GAP PASS' && errors.length === 0 && !!evaluated.versions
  return { valid: errors.length === 0, gateReady, errors: [...new Set(errors)], parsed,
    diagnostics: evaluated.diagnostics }
}


const statuses = ['no-proposal', 'existing-proposal', 'proposal-pending', 'approved', 'rejected', 'implemented', 'measured']
const LEARNING_SCHEMA = 'da-learning-checkpoint'
const isLearningSchema = s => typeof s === 'string' && /^da-learning-checkpoint(?:-v\d+)?$/.test(s)
const learningOutcomes = ['new-lesson', 'existing-lesson', 'process-gap', 'prevention-verified', 'no-material-learning']
const causeStatuses = ['verified', 'probable', 'unknown']
const verificationStatuses = ['verified', 'partially-verified', 'not-yet-verified']
function learningText(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max &&
    !/^(?:n\/?a|na|none|tbd|unknown|not applicable)$/i.test(value.trim())
}
// Structural guard only: source truth and semantic adequacy remain the independent GAP auditor's duty.
function validInput(v) {
  if (!v || !isLearningSchema(v.schema) || v.dedupChecked !== true ||
      !learningOutcomes.includes(v.outcome) || !statuses.includes(v.disposition) ||
      !learningText(v.summary, 20, 1000) || !learningText(v.search, 30, 500)) return false
  if (v.outcome === 'no-material-learning')
    return v.disposition === 'no-proposal' && learningText(v.rationale, 40, 800)
  const proposalValid = v.disposition === 'no-proposal' ||
    (/^[a-z0-9][a-z0-9-]{2,100}$/.test(v.mechanism ?? '') && learningText(v.proposal, 10, 300))
  return proposalValid && causeStatuses.includes(v.causeStatus) &&
    learningText(v.observation, 30, 1000) && learningText(v.cause, 20, 800) &&
    learningText(v.controlGap, 20, 800) && learningText(v.action, 20, 800) &&
    learningText(v.prevention, 20, 800) && verificationStatuses.includes(v.verificationStatus) &&
    learningText(v.verification, 20, 1000) &&
    (v.outcome !== 'prevention-verified' || v.verificationStatus === 'verified')
}
export function learningCheckpointVersion(body) {
  try {
    const value = readSlot(body).value
    return value && typeof value === 'object' && !Array.isArray(value) ? digest(value) : null
  } catch { return null }
}
function currentLearningCheckpointVersion(s) {
  try {
    const value = readSlot(s.body).value
    const currentReviews = reviewState(s)
    return validInput(value) && value.phase === 'final' && value.head === s.head && value.base === s.base &&
      value.evidenceVersion === evidenceVersion(s) && Array.isArray(currentReviews) &&
      Array.isArray(value.reviewReceiptVersions) &&
      JSON.stringify(value.reviewReceiptVersions) === JSON.stringify(currentReviews)
      ? learningCheckpointVersion(s.body) : null
  } catch { return null }
}
export function currentFinalLearningCheckpoint(s) {
  try {
    const version = currentLearningCheckpointVersion(s)
    return version ? { version, value: readSlot(s.body).value } : null
  } catch { return null }
}
export function reviewStateReceiptVersions(s) { return reviewState(s) }
export function currentReviewReport(s) {
  const target = REPO + ' PR #' + s.pr
  const request = activeQualityRequest(s, 'review')
  if (!request) return null
  const rows = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && reportLike(c))
    .sort((a, b) => Date.parse(timestamp(b)) - Date.parse(timestamp(a)))
  const matching = rows.filter(c => {
    const line = String(c.body ?? '').split(/\r?\n/).find(x => x.startsWith('request_key:'))
    return line?.slice('request_key:'.length).trim() === request.requestKey
  })
  if (!matching.length) return null
  if (matching.length > 1) return {
    verdict:'INVALID', commentId:matching[0].id, updatedAt:timestamp(matching[0]),
    validSchema:false, reason:'More than one Review report comment answered the same request. Keep one report comment and edit it in place.'
  }
  const c = matching[0]
  if (request.reportCommentId != null && c.id !== request.reportCommentId) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:false,
    reason:'The Review report must edit the existing report comment #' + request.reportCommentId + '; duplicate report comments are not accepted.'
  }
  const r = report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c)
  if (!r) return { verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:false,
    reason:'A report for the current Review request exists but does not satisfy the required schema.' }
  if (r.target !== target || r.HEAD_SHA !== s.head || r.base_SHA !== s.base) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The report answered the current Review request but its target, HEAD or base does not match the live PR revision.'
  }
  if (r.request_key !== request.requestKey) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The report request_key does not match the active Review task.'
  }
  if (r.verdict === 'PASS' && !reviewStateResult(s).diagnostics.valid) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The Review PASS does not currently satisfy all report, feedback, finding-ledger and exact-revision checks.'
  }
  return { ...r, commentId:c.id, updatedAt:timestamp(c), validSchema:true }
}

export function currentGapReport(s) {
  const target = REPO + ' PR #' + s.pr
  const request = activeQualityRequest(s, 'gap')
  if (!request) return null
  const rows = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && gapLike(c))
    .sort((a, b) => Date.parse(timestamp(b)) - Date.parse(timestamp(a)))
  const matching = rows.filter(c => {
    const line = String(c.body ?? '').split(/\r?\n/).find(x => x.startsWith('request_key:'))
    return line?.slice('request_key:'.length).trim() === request.requestKey
  })
  if (!matching.length) return null
  if (matching.length > 1) return {
    verdict:'INVALID', commentId:matching[0].id, updatedAt:timestamp(matching[0]),
    validSchema:false, reason:'More than one GAP report comment answered the same request. Keep one report comment and edit it in place.'
  }
  const c = matching[0]
  if (request.reportCommentId != null && c.id !== request.reportCommentId) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:false,
    reason:'The GAP report must edit the existing report comment #' + request.reportCommentId + '; duplicate report comments are not accepted.'
  }
  const r = gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
    gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  if (!r) return { verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:false,
    reason:'A report for the current GAP request exists but does not satisfy the required schema.' }
  if (r.target !== target || r.HEAD_SHA !== s.head || r.base_SHA !== s.base) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The report answered the current GAP request but its target, HEAD or base does not match the live PR revision.'
  }
  if (r.request_key !== request.requestKey) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The report request_key does not match the active GAP task.'
  }
  if (r.verdict === 'GAP PASS' && !gapStateResult(s).diagnostics.valid) return {
    verdict:'INVALID', commentId:c.id, updatedAt:timestamp(c), validSchema:true,
    reason:'The GAP PASS does not currently satisfy all report, feedback, learning, CI, finding-ledger and exact-revision checks.'
  }
  return { ...r, commentId:c.id, updatedAt:timestamp(c), validSchema:true }
}

export function qualityAssessmentFromAuditReports(s) {
  const inventory = feedbackInventory(s)
  const review = reviewStateResult(s)
  const gap = gapStateResult(s)
  const candidates = [
    ...(review.diagnostics.valid ? review.passes : []),
    ...(gap.diagnostics.valid ? gap.passes : [])
  ].sort((a, b) => Date.parse(createdTimestamp(b.c)) - Date.parse(createdTimestamp(a.c)))
  const sourceItems = new Map(feedbackSourceInventory(s).items.map(x => [x.key, x]))
  const dispositions = []
  for (const item of inventory.items) {
    if (item.automaticDisposition) continue
    const source = sourceItems.get(item.key)
    if (!source) return null
    const matches = candidates.map(({ r }) =>
      r.feedbackDispositions.find(x => x.key === source.key && x.version === source.version)
    ).filter(Boolean)
    if (!matches.length) return null
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.issue ?? null, x.owner ?? null
    ])))
    if (signatures.size !== 1) return null
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') return null
    dispositions.push({ key: item.key, version: item.version, status: chosen.status, evidence: chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue: chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner: chosen.owner }) })
  }
  return { pr: inventory.pr, head: inventory.head, base: inventory.base, main: inventory.main,
    feedbackVersion: inventory.feedbackVersion, mode: 'normal', dispositions }
}
export function buildQualityRequestComment(s, stage, previousRequest = null) {
  if (!['review', 'gap'].includes(stage)) throw Error('Unknown quality request stage')
  const source = feedbackSourceInventory(s)
  const requestKey = qualityRequestKey(s, stage)
  const sameRequest = previousRequest?.stage === stage && previousRequest?.requestKey === requestKey
  const existingReport = (s.comments ?? [])
    .filter(c => trustedAuditAuthor(c) && (stage === 'review' ? reportLike(c) : gapLike(c)))
    .sort((a, b) => Date.parse(timestamp(b)) - Date.parse(timestamp(a)))[0] ?? null
  const auditReceipts = [...(previousRequest?.auditReceipts ?? [])]
  const activeReceipts = {
    review:previousRequest?.activeReceipts?.review ?? null,
    gap:previousRequest?.activeReceipts?.gap ?? null
  }
  const previousActive = activeReceipts[stage]
  const currentActive = existingReport ? compactAuditReceipt(existingReport, stage) : null
  if (previousActive && (!currentActive || previousActive.version !== currentActive.version)) {
    if (!auditReceipts.some(receipt => receipt.version === previousActive.version))
      auditReceipts.push(previousActive)
  }
  activeReceipts[stage] = currentActive
  const uniqueReceipts = [...new Map(auditReceipts.map(receipt => [receipt.version, receipt])).values()]
  if (uniqueReceipts.length > 512) throw Error('PR audit history reached the safe 512-receipt limit; preserving history and refusing to overwrite it')
  const reportCommentId = existingReport?.id ?? null
  const auditLedger = encodeAuditLedger(uniqueReceipts, activeReceipts)
  const meta = {
    schema: QUALITY_REQUEST_SCHEMA, stage, pr: s.pr, head: s.head, base: s.base,
    requestKey, feedbackVersion: source.feedbackVersion,
    feedbackItems: source.items.map(({ key, version }) => ({ key, version })),
    reportCommentId, auditLedger,
    ...(stage === 'review' ? { reviewFingerprint: reviewDiffFingerprint(s) } : {
      ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
      learningCheckpointVersion: currentFinalLearningCheckpoint(s)?.version ?? 'NONE' }),
    attempt: sameRequest ? previousRequest.attempt : 1,
    // Emit a real Codex mention once per exact request identity. Later status
    // updates retain the task instructions but not the trigger token, avoiding
    // repeated Codex invocations when check_run/reconciliation events arrive.
    agentHandoffSent:true,
    issuedAt: sameRequest ? previousRequest.issuedAt : new Date().toISOString()
  }
  const reviewTask = stage === 'review'
  const title = reviewTask ? 'Independent PR Review' : 'Independent GAP Audit'
  const skill = reviewTask ? '.agents/skills/independent-pr-review/SKILL.md' : '.agents/skills/task-completion-audit/SKILL.md'
  const schema = reviewTask ? 'REVIEW-PROVENANCE-v3' : 'TASK-GAP-AUDIT-v4'
  const instructions = reviewTask
    ? 'Inspect the exact PR diff, relevant consumers, tests, security boundaries and all feedback records.'
    : 'Independently verify that the work and every applicable requirement are actually complete.'
  const reportAuthor = existingReport?.user?.login ?? null
  const reportInstruction = reportCommentId
    ? 'Update your previous report in place by PATCHing PR conversation comment #' + reportCommentId +
      (reportAuthor ? ' (current author: ' + reportAuthor + ')' : '') +
      '. The same GitHub identity that authored it must edit it. Preserve the same comment ID; replace its complete body with the new exact-request report. Do not create another report comment. If you cannot edit it, stop and report the permission/identity blocker; never create a duplicate.'
    : 'No prior report comment exists for this stage. Create exactly one PR conversation report comment. Every later run must edit that same comment rather than creating another.'
  const invocation = meta.agentHandoffSent && previousRequest?.stage === stage &&
    previousRequest?.requestKey === requestKey
    ? null
    : (reviewTask ? '@codex review' : '@codex')
  return [
    ...(invocation ? [invocation, ''] : []),
    '## Automated quality handoff — ' + title,
    '',
    'This task is carried by the single persistent PR Quality status comment. It is not a separate request comment and does not invoke an agent API.',
    'No workflow dispatch or manual gate command is required. When the report comment is created/edited, GitHub events automatically re-evaluate the exact live PR and move the state machine forward.',
    '',
    '**Read the required skill:** `' + skill + '`',
    '**Required report schema:** `' + schema + '`',
    '**PR:** #' + s.pr,
    '**HEAD:** `' + s.head + '`',
    '**Base:** `' + s.base + '`',
    '**Feedback version:** `' + source.feedbackVersion + '`',
    ...(reviewTask ? ['**Review fingerprint:** `' + meta.reviewFingerprint + '`'] : [
      '**CI evidence fingerprint:** `' + meta.ciEvidenceFingerprint + '`',
      '**Learning checkpoint version:** `' + meta.learningCheckpointVersion + '`' ]),
    '**Request key (copy exactly into `request_key`):** `' + requestKey + '`',
    '**Existing report comment:** ' + (reportCommentId ? '#' + reportCommentId : 'none — create the first report comment'),
    '', instructions,
    '', reportInstruction,
    '',
    'The report must bind this exact request key, PR HEAD/base and feedback version. Include a complete `feedback_dispositions` list for every item in the request inventory, with matching `key` and `version`. Preserve all required finding-registry and evidence fields from the skill.',
    '',
    '**Feedback inventory:** ' + meta.feedbackItems.length + ' source records are bound to this request key. Fetch all conversation comments, inline review comments and review threads from this PR, then disposition every current record by exact key/version in the report. The complete machine-readable inventory is carried in the compressed request marker above.',
    '',
    'The report is the only reviewer/auditor action required at this stage. Do not dispatch workflows, alter check-runs, edit the status comment, or perform code changes.',
    '',
    QUALITY_REQUEST_MARKER + deflateRawSync(Buffer.from(JSON.stringify(meta), 'utf8')).toString('base64') + ' -->'
  ].join('\n')
}


export function buildQualityLedgerMarker(previousRequest) {
  if (!previousRequest || !['review','gap'].includes(previousRequest.stage)) return ''
  const { auditReceipts = [], activeReceipts = { review:null, gap:null } } = previousRequest
  const meta = {
    ...previousRequest,
    auditLedger:encodeAuditLedger(auditReceipts, activeReceipts)
  }
  delete meta.auditReceipts
  delete meta.activeReceipts
  return QUALITY_REQUEST_MARKER +
    deflateRawSync(Buffer.from(JSON.stringify(meta), 'utf8')).toString('base64') + ' -->'
}

export function evidenceVersion(s) {
  // Audit receipts and orchestration comments are validated by their own
  // immutable ledgers. Excluding them avoids a self-referential learning hash.
  // The exact successful REVIEW receipt versions are stored separately in the
  // learning record and checked again when the record is consumed by GAP.
  return digest({ head: s.head, base: s.base, body: readSlot(s.body).prefix.trimEnd(),
    comments: s.comments.filter(c => !reportLike(c) && !gapLike(c) &&
      !presentationOnlyStatusComment(c) && !trigger(c)).map(version).sort(),
    threads: s.threads, reviews: s.reviews, inline: s.inline,
    submitted: s.submitted.filter(c => !reportLike(c) && !gapLike(c)),
    // Ready-for-review is an operational transition, not new engineering evidence.
    timeline: triggerEvents(s).filter(event => event.event !== 'ready_for_review'),
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci) })
}
// Feedback identity for GAP binding: everything feedbackInventory sees, minus
// the GAP reports themselves and events caused solely by posting them, and
// minus CI progress (already absent from feedbackInventory). Source identity
// (head/base) is bound separately by the target fields, so a main advance
// alone does not change this fingerprint. Semantic main/base identity changes
// still invalidate via HEAD/base equality and final GAP re-evaluation.
export function gapFeedbackVersion(s) {
  try { return feedbackSourceInventory(s).feedbackVersion } catch { return null }
}
export function reviewFeedbackVersion(s) {
  try { return feedbackSourceInventory(s).feedbackVersion } catch { return null }
}
// Deterministic fingerprint over the actual settled CI evidence identities:
// exact HEAD, the live ruleset required contexts, check-run IDs/apps/head
// SHAs, workflow run IDs/paths/events/attempts, target job identity parsed
// from each Actions check's details URL, the planner artifact's schema and
// per-check dispositions (including REUSED proof identity), and the GAP
// gate's independent REUSED re-verification. Pending, failed, cancelled or
// unknown checks never count as verified evidence; when CI is unsettled this
// returns a fingerprint of the unsettled state, which no settled GAP report
// can match because ciSettled() is separately required.
const CONTEXT_TO_KEY = new Map(REQUIRED_CHECKS.map(r => [r.context, r.key]))
const ADVISORY_PROVIDER_CONTEXTS = new Set(ADVISORY_PROVIDER_CHECKS.map(r => r.context))
export function parseActionsJob(detailsUrl) {
  const m = typeof detailsUrl === 'string'
    ? detailsUrl.match(/\/actions\/runs\/(\d+)\/job\/(\d+)\/?(?:[?#].*)?$/) : null
  return m ? { runId: Number(m[1]), jobId: Number(m[2]) } : { runId: null, jobId: null }
}
function planEvidence(ci) {
  if (!ci?.plan || typeof ci.plan !== 'object') return null
  const jobs = Object.entries(ci.plan.jobs ?? {}).map(([key, j]) => ({
    key, context: j?.context ?? null, decision: j?.decision ?? null, reason: j?.reason ?? null,
    fingerprint: j?.fingerprint ?? null, proofRunId: j?.proofRunId ?? null,
    proofAttempt: j?.proofAttempt ?? null, proofWorkflowId: j?.proofWorkflowId ?? null,
    proofWorkflowPath: j?.proofWorkflowPath ?? null, proofHeadSha: j?.proofHeadSha ?? null,
    proofJobId: j?.proofJobId ?? null,
    proofJobName: j?.proofJobName ?? null, proofCheckRunId: j?.proofCheckRunId ?? null
  })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { schema: ci.plan.schema ?? null, pr: ci.plan.pr ?? null, headSha: ci.plan.headSha ?? null,
    baseSha: ci.plan.baseSha ?? null, mainSha: ci.plan.mainSha ?? null,
    mergeTreeId: ci.plan.mergeTreeId ?? null, mode: ci.plan.mode ?? null,
    reason: ci.plan.reason ?? null, jobs }
}
function proofVerificationsFingerprint(ci) {
  if (!ci?.proofVerifications || typeof ci.proofVerifications !== 'object') return null
  return Object.entries(ci.proofVerifications).map(([context, v]) => ({
    context, verified: v?.verified === true, runId: v?.runId ?? null,
    attempt: v?.attempt ?? null, workflowId: v?.workflowId ?? null,
    workflowPath: v?.workflowPath ?? null, headSha: v?.headSha ?? null, jobId: v?.jobId ?? null,
    jobName: v?.jobName ?? null, checkRunId: v?.checkRunId ?? null,
    status: v?.status ?? null, conclusion: v?.conclusion ?? null
  })).sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 : 0))
}
export function ciEvidenceFingerprint(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return null
  const checks = latestBy(ci.checks.filter(x => x.name !== PR_FEEDBACK_GATE_CONTEXT &&
    x.name !== PR_QUALITY_ORCHESTRATOR_CONTEXT && !ADVISORY_PROVIDER_CONTEXTS.has(x.name)),
    x => x.app + ':' + x.name, x => x.started)
    .map(x => ({ id: x.id ?? null, app: x.app ?? null, appSlug: x.appSlug ?? null, name: x.name,
      externalId: x.externalId ?? null, checkSuiteId: x.checkSuiteId ?? null,
      headSha: x.headSha ?? null, status: x.status, conclusion: x.conclusion ?? null,
      job: parseActionsJob(x.detailsUrl) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id))
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
    .map(x => ({ id: x.id ?? null, workflow: x.workflow, workflowPath: x.workflowPath ?? null,
      workflowName: x.workflowName ?? null, event: x.event ?? null, headSha: x.headSha ?? null,
      attempt: x.attempt, status: x.status, conclusion: x.conclusion ?? null }))
    .sort((a, b) => a.workflow - b.workflow || a.id - b.id)
  // The App's freshness status is a derived gate result, not independent CI evidence.
  // Excluding it prevents pending -> success from changing the fingerprint it gates.
  const statuses = [...ci.statuses].filter(x => x.context !== PR_GATE_FRESHNESS_CONTEXT &&
    !ADVISORY_PROVIDER_CONTEXTS.has(x.context))
    .map(x => ({ id: x.id ?? null, context: x.context, state: x.state }))
    .sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 : a.id - b.id))
  const requiredContexts = Array.isArray(ci.requiredContexts) ? [...ci.requiredContexts].sort() : null
  const requiredCheckPublishers = Array.isArray(ci.requiredCheckPublishers)
    ? [...ci.requiredCheckPublishers].map(x => ({ context: x.context, integration_id: x.integration_id ?? null }))
      .sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 :
        (a.integration_id ?? 0) - (b.integration_id ?? 0)))
    : null
  return digest({ pr: ci.pr ?? null, headSha: ci.headSha ?? null, mergeTreeId: ci.mergeTreeId ?? null,
    requiredContexts, requiredCheckPublishers, checks, runs, statuses, plan: planEvidence(ci),
    proofVerifications: proofVerificationsFingerprint(ci) })
}
export function normalizeRequiredStatusChecks(ruleSets) {
  if (!Array.isArray(ruleSets)) return null
  const required = []
  for (const set of ruleSets) {
    for (const rule of set?.rules ?? []) {
      if (rule.type !== 'required_status_checks') continue
      for (const check of rule.parameters?.required_status_checks ?? []) {
        if (!nonempty(check.context)) continue
        const integration_id = check.integration_id ?? null
        if (integration_id !== null && (!Number.isSafeInteger(integration_id) || integration_id < 1)) return null
        required.push({ context: check.context, integration_id })
      }
    }
  }
  if (!required.length) return null
  const unique = new Map()
  for (const item of required) unique.set(JSON.stringify([item.context, item.integration_id]), item)
  const requiredCheckPublishers = [...unique.values()].sort((a, b) =>
    (a.context < b.context ? -1 : a.context > b.context ? 1 :
      (a.integration_id ?? 0) - (b.integration_id ?? 0)))
  return {
    contexts: [...new Set(requiredCheckPublishers.map(x => x.context))].sort(),
    requiredCheckPublishers
  }
}

function validPlan(ci) {
  const p = ci.plan
  return !!p && typeof p === 'object' && p.schema === 'CI-IMPACT-PLAN-v1' &&
    p.repository === REPO && p.pr === ci.pr && p.headSha === ci.headSha &&
    sha(p.baseSha) && sha(p.mergeTreeId) &&
    (!ci.mergeTreeId || p.mergeTreeId === ci.mergeTreeId) &&
    !!p.jobs && typeof p.jobs === 'object' && !Array.isArray(p.jobs)
}
function proofIdentityComplete(job, context) {
  return !!job && Number.isSafeInteger(Number(job.proofRunId)) && Number(job.proofRunId) >= 1 &&
    Number.isSafeInteger(job.proofAttempt) && job.proofAttempt >= 1 &&
    job.proofWorkflowId === FOUNDATION_WORKFLOW_ID &&
    job.proofWorkflowPath === FOUNDATION_WORKFLOW_PATH &&
    sha(job.proofHeadSha) &&
    job.proofJobName === TARGET_JOB_NAME_BY_KEY[CONTEXT_TO_KEY.get(context)] &&
    Number.isSafeInteger(job.proofJobId) && job.proofJobId >= 1 &&
    Number.isSafeInteger(job.proofCheckRunId) && job.proofCheckRunId >= 1 &&
    typeof job.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(job.fingerprint)
}
function proofVerified(ci, context, job) {
  const v = ci.proofVerifications?.[context]
  return !!v && v.verified === true && String(v.runId) === String(job.proofRunId) &&
    v.attempt === job.proofAttempt && v.workflowId === job.proofWorkflowId &&
    v.workflowPath === job.proofWorkflowPath && v.headSha === job.proofHeadSha &&
    v.jobId === job.proofJobId &&
    v.jobName === job.proofJobName && v.checkRunId === job.proofCheckRunId &&
    v.status === 'completed' && v.conclusion === 'success'
}
export function analysisContext(s) {
  return {
    head: s.head,
    base: s.base,
    evidenceVersion: evidenceVersion(s),
    // Review receipts stay out of evidenceVersion to avoid a self-referential
    // hash; bind their exact immutable versions separately.
    reviewReceiptVersions: reviewState(s) ?? []
  }
}
export function snapshotTarget(s) {
  return {
    pr: s.pr,
    head: s.head,
    base: s.base,
    baseRef: s.baseRef,
    main: s.main,
    behind: s.behind,
    state: s.state,
    mergeable: s.mergeable,
    draft: s.draft
  }
}
export function snapshotPayload(s, inventory = feedbackInventory(s)) {
  // Keep one canonical live feedback version beside the evidence snapshot.
  // Foundation and owner-dispatched consumers pair this with pre-resume.json;
  // both must describe the same PR/HEAD/base and feedback inventory.
  // Parse review reports once and reuse the exact result for gate status and
  // diagnostics; a second parse over the same immutable snapshot adds no proof.
  const reviewEvidence = reviewStateResult(s)
  const evaluation = evaluateWithReviewEvidence(s, {}, reviewEvidence)
  return {
    pr: s.pr, head: s.head, base: s.base, baseRef: s.baseRef,
    main: s.main, behind: s.behind, state: s.state, mergeable: s.mergeable, draft: s.draft,
    evidenceVersion: evidenceVersion(s),
    feedbackVersion: inventory.feedbackVersion,
    gapFeedbackVersion: gapFeedbackVersion(s),
    learningCheckpointVersion: learningCheckpointVersion(s.body) ?? 'NONE',
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
    reviewFingerprint: reviewDiffFingerprint(s),
    reviewDiffFileCount: s.prFiles.length,
    reviewDiagnostics: reviewEvidence.diagnostics,
    gapDiagnostics: gapStateDiagnostics(s),
    ci: s.ci, reports: evaluation.reports, failures: evaluation.failures
  }
}

// Capture snapshot and feedback inventory from one immutable in-memory read.
// Prefer this paired command over separate snapshot/pre-resume invocations.
export function snapshotEvidencePair(s) {
  const inventory = feedbackInventory(s)
  const snapshot = snapshotPayload(s, inventory)
  if (snapshot.feedbackVersion !== inventory.feedbackVersion)
    throw Error('Snapshot and feedback inventory diverged')
  return { snapshot, inventory }
}
function latestBy(items, key, when) {
  const result = new Map()
  for (const item of [...items].sort((a,b) => Date.parse(when(a)) - Date.parse(when(b)) || a.id - b.id)) result.set(key(item), item)
  return [...result.values()]
}
export function ciSettled(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return false
  const evidenceChecks = ci.checks.filter(x => x.name !== PR_FEEDBACK_GATE_CONTEXT &&
    x.name !== PR_QUALITY_ORCHESTRATOR_CONTEXT && !ADVISORY_PROVIDER_CONTEXTS.has(x.name))
  const evidenceStatuses = ci.statuses.filter(x => !ADVISORY_PROVIDER_CONTEXTS.has(x.context))
  if (evidenceChecks.some(x => !Number.isSafeInteger(x.app) || !nonempty(x.name) || !time(x.started)) ||
      ci.runs.some(x => !Number.isSafeInteger(x.workflow) || !Number.isSafeInteger(x.attempt) || !time(x.updated)) ||
      evidenceStatuses.some(x => !nonempty(x.context) || !time(x.updated))) return false
  // GAP evidence must be reconstructable for this exact PR/HEAD: live ruleset
  // required contexts and the trusted planner artifact are mandatory. Missing
  // or malformed planner/proof evidence fails closed.
  if (!Number.isSafeInteger(ci.pr) || ci.pr < 1 || !sha(ci.headSha)) return false
  if (!Array.isArray(ci.requiredContexts) || !ci.requiredContexts.length ||
      ci.requiredContexts.some(c => !nonempty(c)) ||
      new Set(ci.requiredContexts).size !== ci.requiredContexts.length) return false
  // The observed live ruleset must match the repository-owned catalog exactly;
  // the planner catalog and Codecov evidence are deliberately separate lists.
  const observedRulesetContexts = ci.requiredContexts.filter(context => context !== PR_GATE_FRESHNESS_CONTEXT)
  if (JSON.stringify([...observedRulesetContexts].sort()) !== JSON.stringify([...RULESET_REQUIRED_CONTEXTS].sort())) return false
  const freshnessRequired = ci.requiredContexts.includes(PR_GATE_FRESHNESS_CONTEXT)
  if (!Array.isArray(ci.requiredCheckPublishers) || !ci.requiredCheckPublishers.length) return false
  const publisherPairs = new Set()
  for (const requirement of ci.requiredCheckPublishers) {
    if (!requirement || !nonempty(requirement.context) || !ci.requiredContexts.includes(requirement.context) ||
        !(requirement.integration_id === null ||
          (Number.isSafeInteger(requirement.integration_id) && requirement.integration_id > 0))) return false
    const pair = JSON.stringify([requirement.context, requirement.integration_id])
    if (publisherPairs.has(pair)) return false
    publisherPairs.add(pair)
  }
  if (ci.requiredCheckPublishers.length !== RULESET_REQUIRED_CHECKS.length + (freshnessRequired ? 1 : 0)) return false
  for (const expected of RULESET_REQUIRED_CHECKS) {
    if (!ci.requiredCheckPublishers.some(x => x.context === expected.context &&
        x.integration_id === expected.integrationId)) return false
  }
  if (freshnessRequired && !ci.requiredCheckPublishers.some(x =>
      x.context === PR_GATE_FRESHNESS_CONTEXT && x.integration_id === Number(process.env.PR_GATE_APP_ID))) return false
  if (!validPlan(ci)) return false
  const duplicateIds = items => {
    const ids = items.map(x => x.id).filter(Number.isSafeInteger)
    return new Set(ids).size !== ids.length
  }
  if (duplicateIds(evidenceChecks) || duplicateIds(ci.runs) || duplicateIds(evidenceStatuses)) return false
  // A newer successful run cannot prove that a separate active run is superseded.
  if ([...evidenceChecks, ...ci.runs].some(x => x.status !== 'completed')) return false
  const checks = latestBy(evidenceChecks, x => x.app + ':' + x.name, x => x.started)
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
  const statuses = latestBy(evidenceStatuses.filter(x => x.context !== PR_GATE_FRESHNESS_CONTEXT), x => x.context, x => x.updated)
  if (!statuses.every(x => x.state === 'success')) return false
  if (runs.some(x => x.headSha !== ci.headSha)) return false
  if (!checks.some(x => x.conclusion === 'success') || !runs.some(x => x.conclusion === 'success')) return false
  // Global guard (preserved): no latest check/run may have failed, cancelled
  // or otherwise concluded non-successfully, required or not. Skipped/neutral
  // conclusions additionally need the per-required-context justification below.
  if (![...checks, ...runs].every(x => ['success', 'skipped', 'neutral'].includes(x.conclusion))) return false
  // Every live-ruleset required context needs latest check evidence on this
  // exact head SHA. Success is executed evidence. Skipped/neutral settles
  // only with a matching planner NOT_APPLICABLE decision or a REUSED proof
  // whose identity the gate independently re-verified against the Actions
  // run/job API; any other skipped required check blocks GAP.
  for (const requirement of ci.requiredCheckPublishers) {
    const context = requirement.context
    if (context === PR_GATE_FRESHNESS_CONTEXT) {
      const expectedAppId = Number(process.env.PR_GATE_APP_ID)
      const expectedAppSlug = process.env.PR_GATE_APP_SLUG
      const latestFreshness = latestBy(
        ci.statuses.filter(x => x.context === PR_GATE_FRESHNESS_CONTEXT),
        x => x.context, x => x.updated
      )[0]
      if (!Number.isSafeInteger(expectedAppId) || expectedAppId < 1 ||
          requirement.integration_id !== expectedAppId ||
          typeof expectedAppSlug !== 'string' || !expectedAppSlug ||
          latestFreshness?.state !== 'pending' ||
          latestFreshness.creatorType !== 'Bot' ||
          latestFreshness.creatorLogin !== expectedAppSlug + '[bot]') return false
      continue
    }
    if (context === PR_FEEDBACK_GATE_CONTEXT) {
      if (requirement.integration_id !== PR_FEEDBACK_GATE_APP_ID) return false
      continue
    }
    const key = CONTEXT_TO_KEY.get(context)
    if (!key) return false
    const job = ci.plan.jobs[key]
    if (!job || job.context !== context) return false
    const check = checks.find(x => x.name === context && x.headSha === ci.headSha &&
      (requirement.integration_id === null || x.app === requirement.integration_id))
    if (!check || check.headSha !== ci.headSha) return false
    if (check.conclusion === 'success') continue
    if (check.conclusion === 'skipped' || check.conclusion === 'neutral') {
      if (job.decision === 'NOT_APPLICABLE') continue
      if (job.decision === 'REUSED' && proofIdentityComplete(job, context) && proofVerified(ci, context, job)) continue
      return false
    }
    return false
  }
  // Native acceptance checks remain blocking. Optional providers such as
  // Codecov are excluded from this required catalogue and CI fingerprint.
  for (const required of COVERAGE_REQUIRED_CHECKS) {
    const check = checks.find(x => x.name === required.context && x.headSha === ci.headSha &&
      (required.integrationId === null || x.app === required.integrationId))
    if (!check || check.status !== 'completed') return false
    if (check.conclusion === 'success') continue
    // Non-Codecov checks may be safely skipped only with the same planner
    // justification and independently verified REUSED proof as other jobs.
    if (check.conclusion !== 'skipped' && check.conclusion !== 'neutral') return false
    if (required.context === 'codecov/patch') return false
    const key = CONTEXT_TO_KEY.get(required.context)
    const job = key ? ci.plan.jobs[key] : null
    if (!job || job.context !== required.context) return false
    if (job.decision === 'NOT_APPLICABLE') continue
    if (job.decision === 'REUSED' && proofIdentityComplete(job, required.context) &&
        proofVerified(ci, required.context, job)) continue
    return false
  }
  return true
}
export function readSlot(body) {
  if (typeof body !== 'string') throw Error('Missing PR body')
  const count = marker => body.split(marker).length - 1
  if (!count(START) && !count(END)) return { prefix: body, value: null }
  if (count(START) !== 1 || count(END) !== 1 || !body.trimEnd().endsWith(END)) throw Error('Ambiguous learning slot')
  const start = body.indexOf(START), finish = body.indexOf(END)
  if (finish <= start) throw Error('Malformed learning slot')
  return { prefix: body.slice(0, start).trimEnd(), value: JSON.parse(body.slice(start + START.length, finish)) }
}
export function writeSlot(body, value) {
  const { prefix } = readSlot(body)
  const result = prefix.trimEnd() + '\n\n' + START + '\n' + JSON.stringify(value, null, 2) + '\n' + END
  readSlot(result)
  return result
}
// A narrow low-risk exception for explanatory, user-facing Markdown only.
// The planner's complete docs-only decision and exact PR/HEAD/base binding are
// required, then paths are independently constrained to approved content areas.
// AGENTS.md, skills, ADR/policy, CI, engineering, operations and unknown docs
// are deliberately excluded from the lightweight path.
export function isLowRiskDocumentationChange(s) {
  const plan = s?.ci?.plan
  const files = s?.prFiles
  if (!plan || plan.docsOnly !== true || plan.mode !== 'impact-scoped' || plan.reason !== 'strict_docs_only' ||
      plan.pr !== s.pr || plan.headSha !== s.head || plan.baseSha !== s.base ||
      plan.mainSha !== s.main || !Array.isArray(files) || files.length === 0 ||
      !Array.isArray(plan.changedFiles) || plan.changedFiles.length !== files.length) return false

  const names = []
  for (const file of files) {
    if (!file || !['added', 'modified'].includes(file.status) ||
        file.previous_filename != null || typeof file.filename !== 'string') return false
    const path = file.filename
    const approved = path === 'README.md' ||
      ['docs/help/', 'docs/product/', 'docs/user-guides/', 'docs/tutorials/']
        .some(prefix => path.startsWith(prefix) && path.endsWith('.md'))
    if (!approved) return false
    names.push(path)
  }
  if (new Set(names).size !== names.length) return false
  const actual = [...names].sort()
  const planned = [...plan.changedFiles].sort()
  return actual.every((name, index) => name === planned[index])
}

const SHARED_SENSITIVE_MAIN_DELTA_RE = /^(package\.json|bun\.lock|bun\.lockb|tsconfig.*\.json|\.github\/workflows\/|quality\/automation\/|quality\/ci\/|AGENTS\.md$)/

/**
 * IMMUTABLE POLICY (Product Owner decision — 2026-12-26):
 * PR-READY-06 MUST allow a PR that is behind `main` to pass without forcing
 * a rebase/update-branch + full CI re-run WHEN:
 *   1. PR state is OPEN, baseRef is 'main', mergeable is 'MERGEABLE',
 *   2. Exact file list of `main` delta (base...main) is known and complete,
 *   3. Zero overlap between PR files and `main` delta files, AND
 *   4. No shared root/config/lockfile/workflow/governance file was modified on `main`.
 * Do NOT revert this back to strict `s.base === s.main && s.behind === 0`.
 */
export function prReady06Ok(s) {
  if (!sha(s.head) || !sha(s.base) || s.baseRef !== 'main' || s.state !== 'OPEN') return false
  if (s.base === s.main && s.behind === 0) return true
  if (s.mergeable !== 'MERGEABLE') return false
  if (!Array.isArray(s.prFiles) || !Array.isArray(s.mainDeltaFiles)) return false
  const prPaths = new Set()
  for (const f of s.prFiles) {
    if (typeof f === 'string' && f) prPaths.add(f)
    else if (f && typeof f === 'object') {
      if (typeof f.filename === 'string' && f.filename) prPaths.add(f.filename)
      if (typeof f.previous_filename === 'string' && f.previous_filename) prPaths.add(f.previous_filename)
    }
  }
  if (prPaths.size === 0 && s.prFiles.length > 0) return false
  for (const raw of s.mainDeltaFiles) {
    const file = typeof raw === 'string' ? raw : raw?.filename
    if (!file || typeof file !== 'string') return false
    if (SHARED_SENSITIVE_MAIN_DELTA_RE.test(file)) return false
    if (prPaths.has(file)) return false
    if (raw && typeof raw === 'object' && typeof raw.previous_filename === 'string' && raw.previous_filename) {
      if (SHARED_SENSITIVE_MAIN_DELTA_RE.test(raw.previous_filename)) return false
      if (prPaths.has(raw.previous_filename)) return false
    }
  }
  return true
}

function evaluateWithReviewEvidence(s, { requireLearning = true, requireReview = true, requireGap = true } = {}, reviewEvidence = null) {
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  fail(Array.isArray(s.threads) && s.threads.every(t => t.isResolved === true), 'PR-READY-01')
  fail(s.reviewDecision !== 'CHANGES_REQUESTED' &&
    Array.isArray(s.reviews) && s.reviews.every(r =>
      nonempty(r?.id) && time(r?.submittedAt) &&
      ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r.state)), 'PR-READY-02')
  const reports = requireReview ? (reviewEvidence ?? reviewStateResult(s)).versions : null
  fail(!requireReview || !!reports, 'PR-READY-03')
  fail(s.draft === false, 'PR-READY-04')
  fail(s.mergeable === 'MERGEABLE', 'PR-READY-05')
  fail(prReady06Ok(s), 'PR-READY-06')
  // PR-READY-07 (Codex) intentionally removed: Codex is optional feedback.
  // Its comments, when present, are ordinary trusted/untrusted feedback in the
  // inventory below; absence or a usage-limit failure never blocks merge.
  const lightweightDocs = isLowRiskDocumentationChange(s)
  const gap = !requireGap || lightweightDocs ? null : gapState(s)
  fail(!requireGap || lightweightDocs || !!gap, 'PR-GAP-01')
  if (requireLearning && !lightweightDocs) {
    let v
    try { v = readSlot(s.body).value } catch { /* malformed slot blocks */ }
    const currentReviewReceipts = reviewState(s)
    fail(validInput(v) && v.phase === 'final' && v.head === s.head && v.base === s.base &&
      v.evidenceVersion === evidenceVersion(s) && !!reports &&
      Array.isArray(currentReviewReceipts) && Array.isArray(v.reviewReceiptVersions) &&
      JSON.stringify(v.reviewReceiptVersions) === JSON.stringify(currentReviewReceipts) &&
      ciSettled(s.ci), 'PR-READY-08')
  }
  return { failures, reports, gapReports: gap }
}
export function evaluate(s, options = {}) {
  return evaluateWithReviewEvidence(s, options)
}
// Bind the Lead's semantic assessment to every observable feedback record, not just resolved threads.
// Keep this distinct from the final learning fingerprint: CI progress alone is not new feedback.
export function feedbackInventory(s, options = {}) {
  if (!Number.isSafeInteger(s.pr) || s.pr < 1 || !sha(s.head) || !sha(s.base) ||
      !sha(s.main) || typeof s.draft !== 'boolean' ||
      ![s.comments, s.inline, s.submitted, s.threads, s.reviews, s.timeline, s.reactions].every(Array.isArray))
    throw Error('Incomplete PR feedback metadata')
  const items = []
  const keys = new Set()
  const sourceInventory = feedbackSourceInventory(s)
  // Valid receipt state allows the gate to derive a disposition for the audit
  // record itself. Its underlying open findings remain individual actionable
  // feedback items until an exact later PASS reconciles their stable IDs.
  const reviewEvidence = reviewStateResult(s)
  // gapFeedbackVersion() calls this function after removing GAP receipts.
  // Skip only the GAP-derived feedback pass in that nested calculation to
  // avoid recursive feedbackInventory -> gapStateResult -> gapFeedbackVersion.
  const gapEvidence = options.skipGapEvidence === true ? null : gapStateResult(s)
  const target = REPO + ' PR #' + s.pr
  const reportParser = c => report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c)
  const gapParser = c => gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
    gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  function matchingResolver(c, report, state) {
    if (!state?.diagnostics?.valid) return null
    const normalized = { ...c, updated_at: timestamp(c) }
    return state.passes.find(({ c: pass, r }) => time(timestamp(c)) &&
      Date.parse(pass.updated_at) > Date.parse(timestamp(c)) &&
      resolveVersions(r.resolves).includes(version(normalized)) && findingRegistryCovers(report, r)) ?? null
  }
  function currentPassingReceipt(c, report, state, schema) {
    return !!state?.diagnostics?.valid && state.passes.some(({ c: pass, r }) =>
      pass.id === c.id && r.schema === schema && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base)
  }
  // Older receipt schemas have prose findings but no finding registry. Their
  // report version may be explicitly resolved, but the receipt itself must
  // remain manually assessed because the old finding inventory cannot be
  // reconstructed safely from free-form prose.
  const canAutoReconcileReceipt = report =>
    !!report && (Array.isArray(report.findingRegistry) || report.findings === 'none')
  function dispositionForFinding(finding, c, report, state, schema) {
    const resolver = matchingResolver(c, report, state)
    const isCurrentPass = currentPassingReceipt(c, report, state, schema)
    const replacement = resolver?.r.findingRegistry?.find(x =>
      x.id === finding.id && x.fingerprint === finding.fingerprint) ??
      (isCurrentPass ? finding : null)
    if (!replacement || replacement.status === 'OPEN') return null
    if (replacement.status === 'RESOLVED') return {
      status: 'fixed', evidence: replacement.resolutionEvidence.join(' | ')
    }
    if (replacement.status === 'NOT_A_FINDING') return {
      status: 'not-a-defect', evidence: replacement.adjudicationEvidence.join(' | ')
    }
    if (replacement.status === 'ACCEPTED') return {
      status: 'tracked-out-of-scope', issue: replacement.trackingIssue,
      owner: replacement.owner, evidence: replacement.acceptanceEvidence.join(' | ')
    }
    return null
  }
  function add(kind, id, record, state, adverse = false, active = false,
    category = 'ACTIONABLE', automaticDisposition = null) {
    const key = kind + ':' + id
    if (keys.has(key)) throw Error('Duplicate feedback identity: ' + key)
    keys.add(key)
    items.push({ key, version: digest([kind, record]), state, adverse, active, category,
      ...(automaticDisposition ? { automaticDisposition } : {}) })
  }
  function isAdverse(c) {
    const codecovReport = parseCodecovPatchReport(c)
    if (codecovReport) return !codecovReport.meetsTarget
    // Codex is an optional advisory source, never a required quality actor.
    if (bot(c) && marked(c, CODEX)) return false
    if (c.state === 'CHANGES_REQUESTED') return true
    if (trustedAuditAuthor(c) && reportLike(c)) {
      const r = reportParser({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== target || r.verdict !== 'PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        (Array.isArray(r.findingRegistry) && r.findingRegistry.some(x => x.status === 'OPEN')) ||
        r.reviewFingerprint !== reviewDiffFingerprint(s) || r.independence === 'NOT_INDEPENDENT'
    }
    if (trustedAuditAuthor(c) && gapLike(c)) {
      const r = gapParser({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== target || r.verdict !== 'GAP PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        (Array.isArray(r.findingRegistry) && r.findingRegistry.some(x => x.status === 'OPEN')) ||
        r.independence === 'NOT_INDEPENDENT' || r.read_only !== 'true' ||
        r.feedbackVersion !== gapFeedbackVersion(s) ||
        r.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci)
    }
    if (bot(c) && marked(c, CODEX)) {
      const lines = c.body.split('\n').filter(line => line.startsWith('<!-- codex-review-state:v1 '))
      if (lines.length !== 1 || !lines[0].endsWith(' -->')) return true
      try {
        const states = JSON.parse(lines[0].slice('<!-- codex-review-state:v1 '.length, -4))
        if (!states || typeof states !== 'object' || !states.code_review) return true
        return [states.code_review, states.security_review].some(x => x?.has_unresolved_findings === true)
      } catch { return true }
    }
    return false
  }
  for (const [kind, records] of [['conversation', s.comments], ['inline', s.inline], ['submitted', s.submitted]]) {
    for (const c of records) {
      // Provider status comments have authoritative check-run sources; the
      // exact Codex quota notice is delivery metadata, not review evidence.
      const commandOnly = /^\s*@codex\s+(?:review|security review)\s*$/i.test(String(c?.body ?? ''))
      // Every report-shaped receipt, valid or malformed, remains in the
      // aggregate ledger so edits invalidate the aggregate assessment fingerprint.
      // The source-feedback digest separately excludes trusted receipts and
      // malformed replies bound to genuine tasks; exact receipt_version handles
      // the latter in the prior-receipt resolver.
      if ((presentationOnlyStatusComment(c) && !codexReviewStatusComment(c)) ||
          qualityControlComment(c) || commandOnly) continue
      if (!Number.isSafeInteger(c?.id) || c.id < 1 || !time(timestamp(c)) ||
          !(typeof c.body === 'string' || (kind === 'submitted' && c.body === null)))
        throw Error('Incomplete ' + kind + ' feedback record')
      const adverse = isAdverse(c)
      if (trustedAuditAuthor(c) && reportLike(c)) {
        const r = reportParser({ ...c, updated_at: timestamp(c) })
        const resolver = r ? matchingResolver(c, r, reviewEvidence) : null
        const currentPass = r && currentPassingReceipt(c, r, reviewEvidence, 'REVIEW-PROVENANCE-v3')
        const auto = canAutoReconcileReceipt(r) ? (currentPass
          ? { status: 'informational', evidence: 'Current exact-target independent REVIEW-PROVENANCE-v3 PASS receipt.' }
          : resolver ? { status: 'fixed', evidence: 'A later valid PASS reconciles immutable report version ' + version(c) + ' and its stable finding IDs.' } : null) : null
        add(kind, c.id, c, c.state ?? 'AUDIT_RECORD', adverse, false, 'AUDIT_RECORD', auto)
        for (const finding of r?.findingRegistry ?? []) {
          const findingAuto = dispositionForFinding(finding, c, r, reviewEvidence, 'REVIEW-PROVENANCE-v3')
          add('finding', kind + ':' + c.id + ':' + finding.id, { reportVersion: version(c), finding }, finding.status,
            finding.status === 'OPEN', false, finding.status === 'OPEN' ? 'ACTIONABLE' : 'AUDIT_RECORD', findingAuto)
        }
        continue
      }
      if (trustedAuditAuthor(c) && gapLike(c)) {
        const r = gapParser({ ...c, updated_at: timestamp(c) })
        const resolver = r ? matchingResolver(c, r, gapEvidence) : null
        const currentPass = r && currentPassingReceipt(c, r, gapEvidence, 'TASK-GAP-AUDIT-v4')
        const auto = canAutoReconcileReceipt(r) ? (currentPass
          ? { status: 'informational', evidence: 'Current exact-target independent TASK-GAP-AUDIT-v4 PASS receipt.' }
          : resolver ? { status: 'fixed', evidence: 'A later valid GAP PASS reconciles immutable report version ' + version(c) + ' and its stable finding IDs.' } : null) : null
        add(kind, c.id, c, c.state ?? 'AUDIT_RECORD', adverse, false, 'AUDIT_RECORD', auto)
        for (const finding of r?.findingRegistry ?? []) {
          const findingAuto = dispositionForFinding(finding, c, r, gapEvidence, 'TASK-GAP-AUDIT-v4')
          add('finding', c.id + ':' + finding.id, { reportVersion: version(c), finding }, finding.status,
            finding.status === 'OPEN', false, finding.status === 'OPEN' ? 'ACTIONABLE' : 'AUDIT_RECORD', findingAuto)
        }
        continue
      }
      // Only the well-known Codex review-state summary is informational.
      // Codex inline findings, CodeQL comments and other provider feedback
      // remain actionable and must be covered by the independent audit.
      const category = bot(c) && codexReviewStatusComment(c) ? 'INFORMATIONAL' : 'ACTIONABLE'
      const automatic = category === 'INFORMATIONAL'
        ? { status: 'informational', evidence: 'Codex review-state summary is delivery metadata; substantive findings are recorded separately.' }
        : null
      add(kind, c.id, c, c.state ?? 'COMMENT', adverse, false, category, automatic)
    }
  }
  for (const [index, t] of s.threads.entries()) {
    const id = nonempty(t?.id) ? t.id : 'invalid-' + index + '-' + digest(t).slice(0, 12)
    const valid = typeof t?.isResolved === 'boolean'
    const resolved = valid && t.isResolved
    add('thread', id, t, valid ? (resolved ? 'RESOLVED' : 'UNRESOLVED') : 'INVALID',
      !resolved, !resolved, resolved ? 'AUDIT_RECORD' : 'ACTIONABLE',
      resolved ? { status: 'informational', evidence: 'GitHub review thread is explicitly resolved.' } : null)
  }
  for (const [index, r] of s.reviews.entries()) {
    const id = nonempty(r?.id) ? r.id :
      (r?.state === 'CHANGES_REQUESTED' ? 'aggregate' : 'invalid-' + index + '-' + digest(r).slice(0, 12))
    const active = !['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r?.state)
    const recorded = ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r?.state)
    add('opinion', id, r, r?.state ?? 'INVALID', active, active,
      recorded ? 'AUDIT_RECORD' : 'ACTIONABLE',
      recorded ? { status: 'informational', evidence: 'GitHub submitted review state is recorded as ' + r.state + '.' } : null)
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  const identity = { pr: s.pr, head: s.head, base: s.base, main: s.main, baseRef: s.baseRef,
    behind: s.behind, state: s.state, draft: s.draft, mergeable: s.mergeable }
  const feedbackVersion = sourceInventory.feedbackVersion
  const sourceByKey = new Map(sourceInventory.items.map(item => [item.key, item]))
  const receiptCandidates = [
    ...(gapEvidence?.passes ?? []),
    ...(reviewEvidence?.passes ?? [])
  ].sort((a, b) => Date.parse(b.c.updated_at) - Date.parse(a.c.updated_at))
  for (const item of items) {
    const sourceItem = sourceByKey.get(item.key)
    if (!sourceItem || item.automaticDisposition) continue
    const matches = receiptCandidates.map(({ r }) =>
      r.feedbackDispositions?.find(x => x.key === sourceItem.key && x.version === sourceItem.version)
    ).filter(Boolean)
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    // Conflicting independent dispositions require human reconciliation; never
    // choose one merely because its report happened to arrive last.
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status: chosen.status, evidence: chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue: chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner: chosen.owner })
    }
  }

  // Task-bound malformed/legacy receipts are excluded from source feedback to
  // keep their originating task key stable. They remain immutable audit records
  // and can only be closed by a later exact-stage PASS with the exact comment
  // version in both resolves and receipt_version.
  const receiptRecords = [
    ...(s.comments ?? []).map(c => ({ key:'conversation:' + c.id, c })),
    ...(s.submitted ?? []).map(c => ({ key:'submitted:' + c.id, c:{ ...c, updated_at:timestamp(c) } }))
  ]
  const receiptStates = [
    { stage:'review', state:reviewEvidence },
    { stage:'gap', state:gapEvidence }
  ]
  for (const item of items) {
    if (item.automaticDisposition || sourceByKey.has(item.key)) continue
    const record = receiptRecords.find(x => x.key === item.key)
    if (!record) continue
    const stage = reportLike(record.c) ? 'review' : gapLike(record.c) ? 'gap' : null
    if (!stage || !taskBoundAuditReply(record.c, s, stage)) continue
    const receiptVersion = version(record.c)
    const state = receiptStates.find(x => x.stage === stage)?.state
    if (!state?.diagnostics?.valid) continue
    const matches = state.passes.filter(({ c:pass, r }) =>
      time(timestamp(record.c)) && Date.parse(pass.updated_at) > Date.parse(timestamp(record.c)) &&
      resolveVersions(r.resolves).includes(receiptVersion))
      .map(({ r }) => r.feedbackDispositions?.find(entry =>
        entry.key === item.key && entry.receipt_version === receiptVersion))
      .filter(entry => entry && entry.status !== 'awaiting-independent-confirmation')
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    // Independent Review and GAP opinions must agree before automatic closure.
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status:chosen.status, evidence:chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue:chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner:chosen.owner })
    }
  }

  return { ...identity, feedbackVersion, items }
}

export function evaluateStage(s, stage, assessment) {
  if (!['pre-review', 'pre-ready', 'pre-ci', 'check'].includes(stage)) throw Error('Unknown delivery stage')
  const inventory = feedbackInventory(s)
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  const a = assessment
  const mode = a?.mode
  fail(a?.pr === inventory.pr && a?.head === inventory.head && a?.base === inventory.base &&
    a?.main === inventory.main && a?.feedbackVersion === inventory.feedbackVersion, 'PR-FEEDBACK-IDENTITY')
  fail(mode === 'normal' || (stage === 'pre-review' && mode === 'reconcile'), 'PR-FEEDBACK-MODE')
  const entries = Array.isArray(a?.dispositions) ? a.dispositions : []
  const byKey = new Map()
  for (const entry of entries) {
    if (!entry || !nonempty(entry.key) || byKey.has(entry.key)) failures.push('PR-FEEDBACK-DUPLICATE-OR-INVALID')
    else byKey.set(entry.key, entry)
  }
  const itemKeys = new Set(inventory.items.map(item => item.key))
  fail(entries.every(entry => itemKeys.has(entry.key)), 'PR-FEEDBACK-UNKNOWN-ITEM')
  const requiredItems = inventory.items.filter(item => !item.automaticDisposition)
  // Automatically reconciled audit receipts remain in the inventory and its
  // fingerprint, but do not require a second human disposition entry.
  fail(requiredItems.every(item => byKey.has(item.key)), 'PR-FEEDBACK-COVERAGE')
  let awaiting = 0
  const allowed = ['informational', 'fixed', 'not-a-defect', 'tracked-out-of-scope', 'awaiting-independent-confirmation']
  const reconciliation = stage === 'pre-review' && mode === 'reconcile'
  for (const item of inventory.items) {
    const entry = byKey.get(item.key)
    if (item.automaticDisposition) {
      // Explicitly supplied entries for auto-derived receipts are optional,
      // but cannot override the derived status, evidence, or item version.
      if (entry) {
        fail(entry.version === item.version,
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
        fail(entry.status === item.automaticDisposition.status &&
          entry.evidence === item.automaticDisposition.evidence &&
          (item.automaticDisposition.issue === undefined || entry.issue === item.automaticDisposition.issue) &&
          (item.automaticDisposition.owner === undefined || entry.owner === item.automaticDisposition.owner),
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
      }
      continue
    }
    const waiting = entry?.status === 'awaiting-independent-confirmation'
    if (waiting) awaiting++
    fail(!!entry && entry.version === item.version && allowed.includes(entry.status) &&
      nonempty(entry.evidence) && entry.evidence.length <= 1200 &&
      (!item.adverse || entry.status !== 'informational') &&
      (entry.status !== 'tracked-out-of-scope' ||
        (Number.isSafeInteger(entry.issue) && entry.issue > 0 && nonempty(entry.owner))) &&
      (!waiting || reconciliation) &&
      (!item.active || (waiting && reconciliation && ['UNRESOLVED', 'CHANGES_REQUESTED'].includes(item.state))),
    'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
  }
  if (reconciliation) fail(awaiting > 0, 'PR-FEEDBACK-RECONCILIATION-EMPTY')
  const required = stage === 'pre-review' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-05', 'PR-READY-06'] :
    stage === 'pre-ready' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-03', 'PR-READY-05', 'PR-READY-06'] : null
  const stageEvidence = evaluate(s, {
    requireLearning: stage === 'check',
    requireReview: stage !== 'pre-review',
    requireGap: stage === 'check'
  })
  for (const id of stageEvidence.failures) {
    if (required && !required.includes(id)) continue
    if (stage === 'pre-ci' && id === 'PR-GAP-01') continue
    if (reconciliation && ['PR-READY-01', 'PR-READY-02'].includes(id)) continue
    failures.push(id)
  }
  if (stage === 'pre-ready') fail(s.draft === true, 'PR-FEEDBACK-READY-REQUIRES-DRAFT')
  return { failures, mode: reconciliation ? 'reconcile' : 'normal', pr: inventory.pr,
    head: inventory.head, base: inventory.base, main: inventory.main, feedbackVersion: inventory.feedbackVersion }
}

export function makeRecord(s, input, phase) {
  if (!validInput(input) || !['interim', 'final', 'observation'].includes(phase)) throw Error('Invalid learning input')
  const context = analysisContext(s)
  if (input.head !== context.head || input.base !== context.base || input.evidenceVersion !== context.evidenceVersion)
    throw Error('Analyzed evidence changed; refresh snapshot and repeat learning analysis')
  if (!Array.isArray(input.reviewReceiptVersions) ||
      JSON.stringify(input.reviewReceiptVersions) !== JSON.stringify(context.reviewReceiptVersions))
    throw Error('Analyzed evidence changed (review receipt versions differ); refresh snapshot and repeat learning analysis')
  if (phase === 'final') {
    // Final learning precedes GAP; the independent GAP report binds the exact checkpoint digest.
    const failures = evaluate(s, { requireLearning: false, requireGap: false }).failures
    // Draft is an operational visibility state, not an audit prerequisite.
    // The orchestrator only marks the PR ready after the final GAP PASS.
    const blockingFailures = failures.filter(id => id !== 'PR-READY-04')
    const settled = ciSettled(s.ci)
    if (blockingFailures.length || !settled) {
      const diagnostics = {
        blockingFailures,
        review: reviewStateResult(s).diagnostics,
        ciSettled: settled
      }
      throw Error('Final checkpoint requires completed review gates (except final GAP) and settled CI: ' +
        JSON.stringify(diagnostics))
    }
  }
  if (phase === 'observation' && s.state !== 'MERGED') throw Error('Post-merge observation requires merged PR')
  if (phase === 'interim' && s.state !== 'OPEN') throw Error('Interim checkpoint requires open PR')
  return { schema: input.schema, phase, ...context,
    reviewReceiptVersions: phase === 'final' ? reviewState(s) : [],
    outcome: input.outcome, dedupChecked: true, disposition: input.disposition,
    summary: input.summary, search: input.search,
    ...(input.outcome === 'no-material-learning' ? { rationale: input.rationale } : {
      observation: input.observation, causeStatus: input.causeStatus, cause: input.cause,
      controlGap: input.controlGap, action: input.action, prevention: input.prevention,
      verificationStatus: input.verificationStatus, verification: input.verification
    }),
    ...(input.disposition === 'no-proposal' ? {} : { mechanism: input.mechanism, proposal: input.proposal }) }
}
const GH_NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ENETUNREACH',
  'EHOSTUNREACH', 'EPIPE', 'ECONNRESET', 'EAI_AGAIN',
])

function sanitizeGhStderr(text) {
  return String(text ?? '')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(token=)[^\s&]+/gi, '$1[REDACTED]')
    .slice(0, 500)
}

export function normalizeGhCliError(err) {
  const processExitCode = Number.isInteger(err?.status) ? err.status : null
  const signal = typeof err?.signal === 'string' ? err.signal : null
  const rawCode = typeof err?.code === 'string' ? err.code : null
  const stderrText = Buffer.isBuffer(err?.stderr)
    ? err.stderr.toString('utf8')
    : (typeof err?.stderr === 'string' ? err.stderr : '')
  const stdoutText = Buffer.isBuffer(err?.stdout)
    ? err.stdout.toString('utf8')
    : (typeof err?.stdout === 'string' ? err.stdout : '')

  let httpStatus = Number.isInteger(err?.httpStatus) && err.httpStatus >= 100 && err.httpStatus <= 599
    ? err.httpStatus : null
  if (httpStatus === null && stdoutText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(stdoutText)
      const s = Number(parsed?.status)
      if (Number.isInteger(s) && s >= 100 && s <= 599) httpStatus = s
    } catch { /* ignore non-JSON stdout */ }
  }
  if (httpStatus === null) {
    const src = stderrText + '\n' + String(err?.message ?? '')
    const m = src.match(/\(HTTP\s+([1-5]\d{2})\)|\bHTTP\s+([1-5]\d{2})\b|\bhttp\s+status\s*[:=]?\s*([1-5]\d{2})\b/i)
    if (m) httpStatus = Number(m[1] ?? m[2] ?? m[3])
  }

  const upperCode = rawCode ? rawCode.toUpperCase() : null
  const networkCode = upperCode && GH_NETWORK_CODES.has(upperCode) ? upperCode : null
  const sanitizedStderr = sanitizeGhStderr(stderrText)
  const summary = sanitizedStderr.trim() || String(err?.message ?? 'gh CLI failed')
  const normErr = new Error(summary)
  normErr.name = 'GhCliError'
  normErr.processExitCode = processExitCode
  normErr.httpStatus = httpStatus
  normErr.networkCode = networkCode
  normErr.code = networkCode ?? (upperCode === 'ENOENT' ? 'ENOENT' : null)
  normErr.signal = signal
  normErr.stderr = sanitizedStderr
  normErr.cause = err
  return normErr
}

export function createGhRunner(execFileSyncImpl = execFileSync) {
  return function runGh(args, input) {
    let raw
    try {
      raw = execFileSyncImpl('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
    } catch (err) {
      throw normalizeGhCliError(err)
    }
    try {
      return JSON.parse(raw)
    } catch (err) {
      return (() => { throw Object.assign(new SyntaxError('Malformed JSON from gh CLI'), { cause: err, isMalformedJson: true }) })()
    }
  }
}

const gh = createGhRunner(execFileSync)
function ghBuffer(args) {
  try {
    return execFileSync('gh', args, { maxBuffer: 32 * 1024 * 1024 })
  } catch (err) {
    throw normalizeGhCliError(err)
  }
}
// Minimal read-only ZIP reader for a single-entry planner artifact download.
// Supports stored and deflate entries; anything else fails closed (null).
export function unzipEntryText(buf, entryName) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) return null
  const total = buf.readUInt16LE(eocd + 10), dirOffset = buf.readUInt32LE(eocd + 16)
  let off = dirOffset
  for (let n = 0; n < total; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) return null
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20), _uncomp = buf.readUInt32LE(off + 24)
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32), localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    if (name === entryName || name.endsWith('/' + entryName)) {
      if (compSize > 1024 * 1024 || localOff + 30 > buf.length ||
          buf.readUInt32LE(localOff) !== 0x04034b50) return null
      const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28)
      if (dataStart + compSize > buf.length) return null
      const data = buf.subarray(dataStart, dataStart + compSize)
      const out = method === 8 ? inflateRawSync(data) : method === 0 ? Buffer.from(data) : null
      return out ? out.toString('utf8') : null
    }
    off += 46 + nameLen + extraLen + commentLen
  }
  return null
}
// Independent REUSED re-verification: every plan REUSED entry is checked
// against the real Actions run + attempt job list before GAP can settle.
// `apiImpl`/`sleepImpl` are injectable so the bounded, fail-closed retry can be
// exercised directly in tests without hitting GitHub; production passes the
// real `api`/`sleepSync` from `client()`.
export function fetchProofVerifications({ planDoc, apiImpl, sleepImpl, maxAttempts = 3, backoffMs = 400, maxTotalWaitMs = 120000 } = {}) {
  const out = {}
  const root = 'repos/' + REPO
  // Absolute caps: no configuration may exceed four attempts, 30 s per sleep, or 120 s total wait.
  const ma = maxAttempts
  if (typeof ma !== 'number' || !Number.isFinite(ma) || !Number.isInteger(ma) || ma < 1 || ma > 4) throw Error('Invalid maxAttempts')
  const bb = backoffMs
  if (typeof bb !== 'number' || !Number.isFinite(bb) || bb <= 0 || bb > 30000) throw Error('Invalid backoffMs')
  const mtw = maxTotalWaitMs
  if (typeof mtw !== 'number' || !Number.isFinite(mtw) || mtw <= 0 || mtw > 120000) throw Error('Invalid maxTotalWaitMs')
  const sleepSync = typeof sleepImpl === 'function' ? sleepImpl : (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
  const isTransientApiError = (err, depth = 0, seen = new Set()) => {
    if (!err || typeof err !== 'object' || depth > 6 || seen.has(err)) return false
    seen.add(err)
    const msg = String(err?.message ?? err ?? '').toLowerCase()
    const code = String(err?.networkCode ?? err?.code ?? '').toUpperCase()
    // 1. The outer error's decisive HTTP status takes precedence over any nested
    //    cause. Never mistake a child process exit code (e.g. status=1) for an
    //    HTTP status.
    const status = err?.httpStatus ?? err?.statusCode ?? (err?.response && err.response?.status) ??
      (err?.processExitCode === undefined && Number.isInteger(err?.status) && err.status >= 100 && err.status <= 599 ? err.status : undefined)
    if (Number.isFinite(status)) {
      if (/^(?:408|425|429|500|502|503|504)$/.test(String(status))) return true
      return false
    }
    // 2. Outer real network/timeout code (ENOENT / malformed JSON are never transient).
    if (code === 'ENOENT' || err?.isMalformedJson || err instanceof SyntaxError) return false
    if (GH_NETWORK_CODES.has(code)) return true
    // 3. Outer narrow message fallback: only genuine transport/timeout wording.
    if (/econnrefused|etimedout|enotfound|enetunreach|ehostunreach|epipe|econnreset|socket hang up|connection (refused|reset|timed out)|timed out/.test(msg)) return true
    // 4. Outer has no decisive info: consult nested cause (bounded depth,
    //    cycle-safe so circular references terminate).
    if (err.cause && typeof err.cause === 'object') {
      return isTransientApiError(err.cause, depth + 1, seen)
    }
    return false
  }
  let totalWaited = 0
  const apiWithRetry = (path) => {
    let lastErr
    for (let i = 0; i < ma; i++) {
      try { return apiImpl(path) } catch (err) {
        lastErr = err
        if (!isTransientApiError(err)) throw err
        if (i < ma - 1) {
          if (totalWaited + bb > mtw) throw Object.assign(new Error('Retry wait budget exhausted'), { code: 'RETRY_BUDGET_EXHAUSTED' })
          totalWaited += bb
          sleepSync(bb)
        }
      }
    }
    throw lastErr
  }
  for (const job of Object.values(planDoc?.jobs ?? {})) {
    if (job?.decision !== 'REUSED' || !nonempty(job.context)) continue
    const context = job.context
    try {
      const runId = Number(job.proofRunId)
      const run = apiWithRetry(root + '/actions/runs/' + runId)
      const found = [], seenIds = new Set()
      let complete = false, duplicate = false
      for (let page = 1; page <= 10; page++) {
        const batch = apiWithRetry(root + '/actions/runs/' + runId + '/attempts/' + job.proofAttempt +
          '/jobs?per_page=100&page=' + page)
        if (!Array.isArray(batch?.jobs) || !Number.isSafeInteger(batch.total_count)) break
        for (const j of batch.jobs) {
          if (seenIds.has(j.id)) duplicate = true
          seenIds.add(j.id); found.push(j)
        }
        if (found.length >= batch.total_count) { complete = found.length === batch.total_count && !duplicate; break }
        if (!batch.jobs.length) break
      }
      const matches = found.filter(j => j.name === job.proofJobName)
      const target = matches.length === 1 ? matches[0] : null
      const checkMatch = target && typeof target.check_run_url === 'string'
        ? target.check_run_url.match(/\/check-runs\/(\d+)$/) : null
      const verified = complete && !!target && run?.id === runId &&
        run.workflow_id === FOUNDATION_WORKFLOW_ID && run.path === FOUNDATION_WORKFLOW_PATH &&
        run.name === FOUNDATION_WORKFLOW_NAME && run.event === 'pull_request' &&
        run.run_attempt === job.proofAttempt && run.status === 'completed' &&
        run.conclusion === 'success' && run.repository?.full_name === REPO &&
        run.head_sha === job.proofHeadSha &&
        target.id === job.proofJobId && target.run_id === runId &&
        target.run_attempt === job.proofAttempt && target.status === 'completed' &&
        target.conclusion === 'success' && target.head_sha === job.proofHeadSha &&
        target.workflow_name === FOUNDATION_WORKFLOW_NAME &&
        !!checkMatch && Number(checkMatch[1]) === job.proofCheckRunId
      out[context] = { verified, runId: run?.id ?? null, attempt: run?.run_attempt ?? null,
        workflowId: run?.workflow_id ?? null, workflowPath: run?.path ?? null,
        headSha: run?.head_sha ?? null,
        jobId: target?.id ?? null, jobName: target?.name ?? null,
        checkRunId: checkMatch ? Number(checkMatch[1]) : null,
        status: target?.status ?? null, conclusion: target?.conclusion ?? null }
    } catch { out[context] = { verified: false } }
  }
  return out
}
export function client(run = gh, runBuffer = ghBuffer) {
  const api = path => run(['api', path])
  function unique(items, key, label) {
    const keys = items.map(key)
    if (new Set(keys).size !== keys.length) throw Error('Duplicate paginated ' + label)
    return items
  }
  const pages = (path, field) => {
    const result = run(['api', '--paginate', '--slurp', path])
    if (!Array.isArray(result) || !result.length) throw Error('Invalid paginated response')
    const arrays = field ? result.map(page => page[field]) : result
    if (!arrays.every(Array.isArray)) throw Error('Invalid paginated response')
    const items = arrays.flat()
    if (field && result.some(page => page.total_count !== items.length)) throw Error('Incomplete ' + field)
    return unique(items, x => x.id == null ? digest(x) : (x.event ?? '') + ':' + x.id, path)
  }
  function connection(pr, name, fields) {
    const query = 'query($owner:String!,$repo:String!,$pr:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$pr){' +
      name + '(first:100,after:$endCursor){nodes{' + fields + '} pageInfo{hasNextPage endCursor}}}}}'
    const result = run(['api', 'graphql', '--paginate', '--slurp', '-f', 'query=' + query, '-f', 'owner=DenizOner', '-f', 'repo=DogruAdres', '-F', 'pr=' + pr])
    if (!Array.isArray(result) || !result.length || result.some(x => x.errors)) throw Error('Incomplete ' + name)
    const data = result.map(x => x.data.repository.pullRequest[name])
    if (data.some((x, i) => !Array.isArray(x.nodes) || x.pageInfo.hasNextPage !== (i < data.length - 1) ||
        (i < data.length - 1 && (!x.nodes.length || !nonempty(x.pageInfo.endCursor))))) throw Error('Incomplete pagination: ' + name)
    unique(data.map(x => x.pageInfo.endCursor).filter(nonempty), x => x, name + ' cursor')
    const nodes = data.flatMap(x => x.nodes)
    if (nodes.some(x => !nonempty(x.id))) throw Error('Missing node ID: ' + name)
    return unique(nodes, x => x.id, name + ' node')
  }
  function read(pr, { includeCi = true } = {}) {
    const p = run(['pr', 'view', String(pr), '--repo', REPO, '--json',
      'headRefOid,baseRefOid,baseRefName,isDraft,mergeable,state,reviewDecision,body,author,createdAt'])
    if (!sha(p.headRefOid) || !sha(p.baseRefOid)) throw Error('Invalid PR revisions')
    const root = 'repos/' + REPO
    const main = api(root + '/branches/main').commit.sha
    const comparison = api(root + '/compare/' + p.baseRefOid + '...' + p.headRefOid)
    let mainDeltaFiles = []
    if (p.baseRefOid !== main || comparison.behind_by > 0) {
      const deltaBase = comparison.behind_by > 0 ? comparison.merge_base_commit?.sha : p.baseRefOid
      if (!sha(deltaBase)) {
        mainDeltaFiles = null
      } else {
        const mainComparison = api(root + '/compare/' + deltaBase + '...' + main)
        if (mainComparison.merge_base_commit?.sha === deltaBase &&
            Array.isArray(mainComparison.files) &&
            mainComparison.files.length < 300) {
          mainDeltaFiles = mainComparison.files.flatMap(f =>
            [f?.filename, f?.previous_filename].filter(x => typeof x === 'string' && x.length > 0))
        } else {
          mainDeltaFiles = null
        }
      }
    }
    // Use REST issue comments for the stable user.type + author_association
    // trust contract; gh pr view above is intentionally limited to PR metadata.
    const comments = pages(root + '/issues/' + pr + '/comments?per_page=100')
    const timeline = pages(root + '/issues/' + pr + '/timeline?per_page=100')
    const inline = pages(root + '/pulls/' + pr + '/comments?per_page=100')
    const submitted = pages(root + '/pulls/' + pr + '/reviews?per_page=100')
    const reactions = pages(root + '/issues/' + pr + '/reactions?per_page=100')
    for (const comment of comments.filter(trigger))
      reactions.push(...pages(root + '/issues/comments/' + comment.id + '/reactions?per_page=100'))
    for (const comment of inline.filter(trigger))
      reactions.push(...pages(root + '/pulls/comments/' + comment.id + '/reactions?per_page=100'))
    const threads = connection(pr, 'reviewThreads', 'id isResolved')
    const reviews = connection(pr, 'latestOpinionatedReviews', 'id state submittedAt')
    const prFiles = pages(root + '/pulls/' + pr + '/files?per_page=100')
    let ci = null
    if (includeCi) {
      const byId = (a,b) => a.id - b.id
      const checks = pages(root + '/commits/' + p.headRefOid + '/check-runs?per_page=100&filter=all', 'check_runs')
        .map(x => ({id:x.id, app:x.app?.id, appSlug:x.app?.slug ?? null, name:x.name, status:x.status, conclusion:x.conclusion,
          started:x.started_at, completed:x.completed_at, headSha:x.head_sha ?? null,
          externalId:x.external_id ?? null, checkSuiteId:x.check_suite?.id ?? null,
          detailsUrl:x.details_url ?? null})).sort(byId)
      const runs = pages(root + '/actions/runs?head_sha=' + p.headRefOid + '&event=pull_request&per_page=100', 'workflow_runs')
        .map(x => ({id:x.id, workflow:x.workflow_id, workflowPath:x.path ?? null, workflowName:x.name ?? null,
          event:x.event ?? null, headSha:x.head_sha ?? null, attempt:x.run_attempt, status:x.status,
          conclusion:x.conclusion, updated:x.updated_at})).sort(byId)
      const statuses = pages(root + '/commits/' + p.headRefOid + '/statuses?per_page=100')
        .map(x => ({id:x.id,context:x.context,state:x.state,updated:x.updated_at,
          creatorType:x.creator?.type ?? null, creatorLogin:x.creator?.login ?? null})).sort(byId)
      if ([...checks,...runs,...statuses].some(x => !Number.isSafeInteger(x.id))) throw Error('Invalid CI metadata')
      // Live required contexts from the active branch rulesets (never hardcoded).
      function fetchRequiredContexts() {
        try {
          const sets = api(root + '/rulesets')
          if (!Array.isArray(sets)) return null
          const details = []
          for (const set of sets) {
            if (set.target !== 'branch') continue
            details.push(api(root + '/rulesets/' + set.id))
          }
          return normalizeRequiredStatusChecks(details)
        } catch { return null }
      }
      // Trusted planner artifact for this exact PR (ci-impact-plan-<merge sha>;
      // the workflow names it by github.sha, i.e. the PR merge-tree commit).
      function fetchMergeSha() {
        try {
          const detail = api(root + '/pulls/' + pr)
          return sha(detail?.merge_commit_sha) ? detail.merge_commit_sha : null
        } catch { return null }
      }
      function fetchPlan(mergeSha) {
        if (!mergeSha) return null
        try {
          const name = 'ci-impact-plan-' + mergeSha
          const list = api(root + '/actions/artifacts?name=' + name + '&per_page=100')
          const artifacts = (Array.isArray(list?.artifacts) ? list.artifacts : [])
            .filter(a => a.name === name && a.expired !== true && Number.isSafeInteger(a.id))
            .sort((a, b) => b.id - a.id)
          if (!artifacts.length) return null
          const text = unzipEntryText(runBuffer(['api', root + '/actions/artifacts/' + artifacts[0].id + '/zip']), 'ci-impact-plan.json')
          return text ? JSON.parse(text) : null
        } catch { return null }
      }
      // Independent REUSED re-verification: every plan REUSED entry is checked
      // against the real Actions run + attempt job list before GAP can settle.
      const mergeSha = fetchMergeSha()
      const planDoc = fetchPlan(mergeSha)
      const requiredStatusChecks = fetchRequiredContexts()
      ci = { pr, headSha: p.headRefOid, mergeTreeId: mergeSha,
        requiredContexts: requiredStatusChecks?.contexts ?? null,
        requiredCheckPublishers: requiredStatusChecks?.requiredCheckPublishers ?? null,
        checks, runs, statuses, plan: planDoc, proofVerifications: fetchProofVerifications({ planDoc, apiImpl: api,
          sleepImpl: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } }) }
  
    }
    return { pr, head: p.headRefOid, base: p.baseRefOid, main, baseRef: p.baseRefName, state: p.state,
      reviewDecision: p.reviewDecision ?? null,
      draft: p.isDraft, mergeable: p.mergeable, behind: comparison.behind_by, reviews, threads, comments, timeline,
      inline, submitted, reactions, ci, body: p.body, author: p.author?.login, createdAt: p.createdAt, prFiles, mainDeltaFiles }
  }
  function load(pr, { includeCi = true } = {}) {
    // CI is intentionally excluded from stableReadFingerprint(): it can settle
    // while feedback is captured. Read source/feedback first, then fetch CI
    // only when this stage consumes it or a trusted GAP receipt needs its live
    // CI fingerprint to be classified as adverse/current evidence.
    const first = read(pr, { includeCi: false })
    const hasTrustedGapReceipt = [first.comments, first.inline, first.submitted]
      .some(records => records.some(comment => trusted(comment) && gapLike(comment)))
    const second = read(pr, { includeCi: includeCi || hasTrustedGapReceipt })
    if (stableReadFingerprint(first) !== stableReadFingerprint(second))
      throw Error('PR evidence changed during check; retry from a fresh read')
    return second
  }
  function record(pr, input, phase, { orchestrated = false } = {}) {
    const s = load(pr)
    const trustedWorkflowRefs = new Set([
      REPO + '/.github/workflows/pr-feedback-preflight.yml@refs/heads/main',
      REPO + '/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
    ])
    let workflowEvent = null
    if (orchestrated && process.env.GITHUB_EVENT_PATH) {
      try { workflowEvent = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) }
      catch { workflowEvent = null }
    }
    const trustedOrchestrator = trustedWorkflowRefs.has(process.env.GITHUB_WORKFLOW_REF) &&
      isTrustedLearningOrchestratorContext({
        orchestrated, actions:process.env.GITHUB_ACTIONS,
        repository:process.env.GITHUB_REPOSITORY, ref:process.env.GITHUB_REF,
        workflowRef:process.env.GITHUB_WORKFLOW_REF, eventName:process.env.GITHUB_EVENT_NAME,
        pullRequestNumber:pr, baseRef:s.baseRef, head:s.head, event:workflowEvent
      })
    if (!trustedOrchestrator && s.author !== api('user').login)
      throw Error('Only the accountable PR author or trusted main-branch PR orchestrator may update its learning slot')
    const value = makeRecord(s, input, phase), body = writeSlot(s.body, value)
    if (body === s.body) return 'unchanged'
    // The pre-write comparison uses the same source-only fingerprint as load();
    // fetching CI/artifacts again cannot affect this decision because CI is
    // deliberately excluded from stableReadFingerprint(). The post-write load
    // still rechecks the full evidence and exact checkpoint binding.
    const beforeWrite = read(pr, { includeCi: false })
    if (stableReadFingerprint(s) !== stableReadFingerprint(beforeWrite)) throw Error('PR changed before write')
    // One PR-body slot prevents duplicate creation. Single writer remains mandatory; PATCH is not CAS.
    run(['api', 'repos/' + REPO + '/pulls/' + pr, '--method', 'PATCH', '--input', '-'], JSON.stringify({ body }))
    const after = load(pr)
    if (after.body !== body || evidenceVersion(after) !== value.evidenceVersion ||
        (phase === 'final' && evaluate(after, { requireGap: false }).failures
          .some(id => id !== 'PR-READY-04'))) throw Error('Evidence changed during write')
    return 'updated'
  }
  return { load, record }
}
export function withRecordLock(pr, action, root = tmpdir()) {
  const lock = join(root, 'dogruadres-learning-pr-' + pr + '.lock')
  try { mkdirSync(lock) } catch { throw Error('Learning writer lock unavailable; verify no active writer before removing a stale lock') }
  try { return action() } finally { rmdirSync(lock) }
}
function main() {
  const [command, rawPr, phase, file, ...extra] = process.argv.slice(2), pr = Number(rawPr)
  const stages = ['pre-review', 'pre-ready', 'pre-ci', 'check']
  const reportValidators = ['validate-review-report', 'validate-gap-report', 'validate-learning']
  const validArgs = Number.isSafeInteger(pr) && pr > 0 && extra.length === 0 && (
    (['snapshot', 'snapshot-pair', 'pre-resume'].includes(command) && !phase && !file) ||
    (stages.includes(command) && phase && !file) ||
    (command === 'validate-assessment' && stages.includes(phase) && file) ||
    (reportValidators.includes(command) && phase && !file) ||
    (command === 'record' && ['interim', 'final', 'observation'].includes(phase) && file)
  )
  if (!validArgs)
    throw Error('Usage: review-gate.mjs snapshot <PR> | snapshot-pair <PR> | pre-resume <PR> | <pre-review|pre-ready|pre-ci|check> <PR> <assessment.json> | validate-assessment <PR> <stage> <assessment.json> | validate-review-report <PR> <report.txt> | validate-gap-report <PR> <report.txt> | validate-learning <PR> <learning.json> | record <PR> <interim|final|observation> <JSON file>')
  const c = client()
  if (command === 'record') {
    console.log('Learning checkpoint: ' + withRecordLock(pr, () => c.record(pr, JSON.parse(readFileSync(file, 'utf8')), phase)))
    return
  }
  const needsFullCi = ['snapshot', 'snapshot-pair', 'check', 'validate-gap-report', 'validate-learning'].includes(command) ||
    (command === 'validate-assessment' && phase === 'check')
  const s = c.load(pr, { includeCi: needsFullCi })
  if (command === 'validate-review-report') {
    const result = validateReviewReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'REVIEW-PROVENANCE-v3',
      verdict: result.parsed.verdict, pr, head: s.head, base: s.base,
      reviewFingerprint: result.parsed.reviewFingerprint }))
    return
  }
  if (command === 'validate-gap-report') {
    const result = validateGapReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'TASK-GAP-AUDIT-v4',
      pr, head: s.head, base: s.base, verdict: result.parsed.verdict,
      gapPassAccepted: result.gateReady }))
    return
  }
  if (command === 'validate-learning') {
    const record = makeRecord(s, JSON.parse(readFileSync(phase, 'utf8')), 'final')
    console.log(JSON.stringify({ validation: 'PASS', type: 'da-learning-checkpoint',
      pr, head: record.head, base: record.base, evidenceVersion: record.evidenceVersion }))
    return
  }
  if (command === 'validate-assessment') {
    const result = evaluateStage(s, phase, JSON.parse(readFileSync(file, 'utf8')))
    if (result.failures.length) throw Error(result.failures.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', stage: phase, pr,
      head: result.head, base: result.base, feedbackVersion: result.feedbackVersion }))
    return
  }
  if (command === 'snapshot') {
    console.log(JSON.stringify(snapshotPayload(s)))
    return
  }
  if (command === 'snapshot-pair') {
    console.log(JSON.stringify(snapshotEvidencePair(s)))
    return
  }
  if (command === 'pre-resume') {
    console.log(JSON.stringify(feedbackInventory(s)))
    return
  }
  const result = evaluateStage(s, command, JSON.parse(readFileSync(phase, 'utf8')))
  if (result.failures.length) {
    const details = []
    if (result.failures.includes('PR-READY-03')) {
      details.push('reviewDiagnostics=' + JSON.stringify(reviewStateDiagnostics(s)))
    }
    if (result.failures.includes('PR-GAP-01')) {
      details.push('gapDiagnostics=' + JSON.stringify({
        expectedGapFeedbackVersion: gapFeedbackVersion(s),
        expectedCiEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
        expectedLearningCheckpointVersion: learningCheckpointVersion(s.body) ?? 'NONE',
        gapReportCount: (s.comments || []).filter(c => gapLike(c)).length
      }))
    }
    if (result.failures.includes('PR-READY-08')) {
      let slot = null, slotError = null, expectedEvidenceVersion = null
      try { slot = readSlot(s.body).value } catch (e) { slotError = e.message }
      if (!slotError) {
        try { expectedEvidenceVersion = evidenceVersion(s) } catch (e) { slotError = e.message }
      }
      details.push('learningDiagnostics=' + JSON.stringify({
        expectedEvidenceVersion,
        actualEvidenceVersion: slot?.evidenceVersion ?? null,
        phase: slot?.phase ?? null,
        headMatch: slot?.head === s.head,
        baseMatch: slot?.base === s.base,
        validInput: validInput(slot),
        ciSettled: ciSettled(s.ci),
        hasReports: !!reviewState(s),
        slotError
      }))
    }
    throw Error(result.failures.join(', ') + (details.length ? '; ' + details.join('; ') : ''))
  }
  const { mode, pr: number, head, base, feedbackVersion } = result
  console.log(JSON.stringify({ stage: command, result: mode === 'reconcile' ? 'RECONCILIATION ONLY' : 'GREEN',
    mode, pr: number, head, base, feedbackVersion }))
  if (mode === 'reconcile') console.log('Independent confirmation only; no ready, final CI or merge authorization.')
  else console.log('Stage metadata passed; separately verify applicable source, CI, scope and protections.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
).test(receipt.version) &&
      time(receipt.updatedAt) && ['PASS','GAP PASS','CHANGES REQUIRED','BLOCKED',
        'GAP FINDINGS','GAP BLOCKED','INVALID'].includes(receipt.verdict) &&
      (receipt.report === null || (receipt.report && typeof receipt.report === 'object' &&
        sha(receipt.report.HEAD_SHA) && sha(receipt.report.base_SHA) &&
        Array.isArray(receipt.report.findingRegistry)))
    if (!value.receipts.every(validReceipt) ||
        !Object.values(value.activeReceipts).every(receipt => receipt === null || validReceipt(receipt)))
      return null
    return value
  } catch { return null }
}
const receiptVersionOf = entry => entry.receiptVersion ?? version(entry.c)
export function auditLedgerForSnapshot(s) {
  // The status comment is the single cross-commit ledger. Keep its history
  // even when the PR advances to a new HEAD/base and the active request changes.
  const latestRequest = (s.comments ?? []).map(comment => ({
    comment, status:parseQualityStatusComment(comment), meta:parseQualityRequestComment(comment)
  })).filter(item => item.meta?.pr === s.pr)
    .sort((a, b) => Number(!!b.status) - Number(!!a.status) ||
      Date.parse(timestamp(b.comment)) - Date.parse(timestamp(a.comment)))
    .map(item => item.meta)[0] ?? null
  const receipts = latestRequest?.auditReceipts ?? []
  const activeReceipts = latestRequest?.activeReceipts ?? { review:null, gap:null }
  return { request:latestRequest, receipts, activeReceipts }
}
function archivedAuditReceipts(s, stage) {
  const ledger = auditLedgerForSnapshot(s)
  const entries = [
    ...ledger.receipts,
    ledger.activeReceipts?.[stage]
  ].filter(receipt => receipt?.stage === stage)
  const seen = new Set()
  return entries.filter(receipt => {
    if (seen.has(receipt.version)) return false
    seen.add(receipt.version)
    return true
  }).map(receipt => ({
    c: {
      id:receipt.commentId, created_at:receipt.updatedAt, updated_at:receipt.updatedAt,
      body:'', user:{ login:'github-actions[bot]', type:'Bot', id:GITHUB_ACTIONS_BOT_ID },
      author_association:'NONE'
    },
    r:receipt.report, receiptVersion:receipt.version, archived:true,
    stage:receipt.stage, requestKey:receipt.requestKey
  }))
}
function mergeAuditReceipts(live, archived) {
  const byVersion = new Map()
  for (const item of [...live, ...archived]) {
    const key = receiptVersionOf(item)
    const prior = byVersion.get(key)
    if (!prior || (prior.archived && !item.archived)) byVersion.set(key, item)
  }
  return [...byVersion.values()].sort((a,b) =>
    Date.parse(timestamp(a.c)) - Date.parse(timestamp(b.c)))
}
function archivedReceiptBlocks(receipt) {
  if (!receipt.archived) return false
  const report = receipt.r
  return !report || !['PASS','GAP PASS'].includes(report.verdict) ||
    report.findings !== 'none' || report.findingRegistry?.some(f => f.status === 'OPEN')
}

export function parseQualityRequestComment(comment) {
  if (comment?.user?.type !== 'Bot' || comment?.user?.login !== 'github-actions[bot]' ||
      comment?.user?.id !== GITHUB_ACTIONS_BOT_ID ||
      !Number.isSafeInteger(comment.id) || !time(timestamp(comment)) ||
      typeof comment.body !== 'string') return null
  const markerLines = comment.body.split(/\r?\n/).filter(line =>
    line.startsWith(QUALITY_REQUEST_MARKER) && line.endsWith(' -->'))
  if (markerLines.length !== 1) return null
  try {
    const meta = JSON.parse(markerLines[0].slice(QUALITY_REQUEST_MARKER.length, -4))
    if (meta?.schema !== QUALITY_REQUEST_SCHEMA || !['review','gap'].includes(meta.stage) ||
        !Number.isSafeInteger(meta.pr) || meta.pr < 1 || !sha(meta.head) || !sha(meta.base) ||
        !/^[a-f0-9]{64}$/.test(meta.requestKey) ||
        !/^[a-f0-9]{64}$/.test(meta.feedbackVersion) ||
        !Array.isArray(meta.feedbackItems) || meta.feedbackItems.length > 500 ||
        !Number.isSafeInteger(meta.attempt) || meta.attempt < 1 || meta.attempt > 3 ||
        (meta.reportCommentId != null && (!Number.isSafeInteger(meta.reportCommentId) || meta.reportCommentId < 1)) ||
        !time(meta.issuedAt)) return null
    const keys = new Set()
    for (const item of meta.feedbackItems) {
      if (!item || !nonempty(item.key) || !/^[a-f0-9]{64}$/.test(item.version) || keys.has(item.key)) return null
      keys.add(item.key)
    }
    if (meta.stage === 'review' && !/^[a-f0-9]{64}$/.test(meta.reviewFingerprint)) return null
    if (meta.stage === 'gap' && (!/^[a-f0-9]{64}$/.test(meta.ciEvidenceFingerprint) ||
        !(meta.learningCheckpointVersion === 'NONE' || /^[a-f0-9]{64}$/.test(meta.learningCheckpointVersion))))
      return null
    const ledger = decodeAuditLedger(meta.auditLedger ?? encodeAuditLedger([], { review:null, gap:null }))
    if (!ledger) return null
    meta.auditReceipts = ledger.receipts
    meta.activeReceipts = ledger.activeReceipts
    return meta
  } catch { return null }
}
export function hasQualityRequest(s, stage, requestKey) {
  const source = feedbackSourceInventory(s)
  if (requestKey !== qualityRequestKey(s, stage)) return false
  const expectedItems = source.items.map(({ key, version }) => ({ key, version }))
  return (s.comments ?? []).some(comment => {
    const meta = parseQualityRequestComment(comment)
    if (meta?.stage !== stage || meta.pr !== s.pr || meta.head !== s.head ||
        meta.base !== s.base || meta.requestKey !== requestKey ||
        meta.feedbackVersion !== source.feedbackVersion ||
        JSON.stringify(meta.feedbackItems) !== JSON.stringify(expectedItems)) return false
    if (stage === 'review') return meta.reviewFingerprint === reviewDiffFingerprint(s)
    return meta.ciEvidenceFingerprint === ciEvidenceFingerprint(s.ci) &&
      meta.learningCheckpointVersion === (currentFinalLearningCheckpoint(s)?.version ?? 'NONE')
  })
}

export function parseQualityStatusComment(comment) {
  if (comment?.user?.type !== 'Bot' || comment?.user?.login !== 'github-actions[bot]' ||
      comment?.user?.id !== GITHUB_ACTIONS_BOT_ID ||
      !Number.isSafeInteger(comment.id) || !time(timestamp(comment)) ||
      typeof comment.body !== 'string') return null
  const lines = comment.body.split('\n')
  if (lines[0] !== QUALITY_STATUS_MARKER) return null
  const stateLines = lines.filter(line =>
    line.startsWith(QUALITY_STATUS_STATE_MARKER) && line.endsWith(' -->'))
  if (stateLines.length !== 1) return null
  try {
    const state = JSON.parse(stateLines[0].slice(QUALITY_STATUS_STATE_MARKER.length, -4))
    if (state?.schema !== 'DA-PR-QUALITY-STATE-v1' ||
        !Number.isSafeInteger(state.pr) || state.pr < 1 ||
        !sha(state.head) || !sha(state.base) ||
        !['DRAFT','WAITING_FOR_CI','REVIEW_REQUESTED','WAITING_FOR_REVIEW',
          'REVIEW_CHANGES_REQUIRED','REVIEW_REPORT_INVALID','LEARNING_CHECKPOINT','GAP_REQUESTED','WAITING_FOR_GAP',
          'GAP_CHANGES_REQUIRED','GAP_REPORT_INVALID','CI_BLOCKED','READY_FOR_REVIEW','READY','COMPLETE','BLOCKED','CLOSED','AUTOMATION_ERROR'].includes(state.phase) ||
        !time(state.updatedAt) ||
        (state.checkRunId != null && (!Number.isSafeInteger(state.checkRunId) || state.checkRunId < 1)))
      return null
    return state
  } catch { return null }
}
export function buildQualityStatusComment(state, detail) {
  if (state?.schema !== 'DA-PR-QUALITY-STATE-v1' ||
      !Number.isSafeInteger(state.pr) || state.pr < 1 ||
      !sha(state.head) || !sha(state.base) || typeof state.phase !== 'string' ||
      !time(state.updatedAt) || typeof detail !== 'string')
    throw Error('Invalid PR quality status payload')
  const machine = QUALITY_STATUS_STATE_MARKER + JSON.stringify(state) + ' -->'
  return [QUALITY_STATUS_MARKER, machine, detail.slice(0, 12000)].join('\n')
}
const fields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict', 'reviewFingerprint']
const fields2 = ['target', 'HEAD_SHA', 'base_SHA', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict', 'reviewFingerprint']
const fields3 = [...fields2, 'finding_registry', 'feedbackVersion', 'feedback_dispositions', 'learning_record', 'request_key']
const gap2Fields = ['target', 'HEAD_SHA', 'base_SHA', 'feedbackVersion', 'ciEvidenceFingerprint',
  'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings',
  'required_proof', 'independence', 'read_only', 'resolves', 'verdict']
const gap3Fields = ['target', 'HEAD_SHA', 'base_SHA', 'feedbackVersion', 'ciEvidenceFingerprint',
  'transport', 'inspected', 'coverage', 'evidence', 'learning_checkpoint', 'learning_checkpoint_version', 'findings',
  'required_proof', 'independence', 'read_only', 'resolves', 'verdict']
const gap4Fields = [...gap3Fields, 'finding_registry', 'feedback_dispositions', 'request_key']
export { fields2, fields3, gap2Fields, gap3Fields, gap4Fields }
export const CHALLENGE_VALUES = ['ACCEPTABLE', 'NON-BLOCKING-RECOMMENDATIONS', 'CONFIRMED-FINDINGS']
// Compatibility contract: reviews with updated_at >= CHALLENGE_REQUIRED_FROM
// (inclusive) must carry exactly one valid engineering_challenge line; earlier
// v1 reports remain valid without it. The boundary is immutable.
export const CHALLENGE_REQUIRED_FROM = '2026-12-09T14:52:54Z'
export function parseChallengeFrom(value) {
  const s = typeof value === 'string' ? value : ''
  const canonical = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s)
  const ms = canonical ? Date.parse(s) : NaN
  const roundTrip = Number.isFinite(ms) &&
    (new Date(ms).toISOString() === s || new Date(ms).toISOString().replace('.000Z', 'Z') === s)
  if (!canonical || !roundTrip) throw new Error('Invalid CHALLENGE_REQUIRED_FROM transition boundary: canonical UTC ISO-8601 required')
  return ms
}
export const CHALLENGE_FROM_MS = parseChallengeFrom(CHALLENGE_REQUIRED_FROM)

// Missing or malformed session identity is a non-blocking UNVERIFIED annotation.
// Only a positively identified writer/reviewer execution collision is NOT_INDEPENDENT.
function optionalReportField(lines, name) {
  const matches = lines.filter(line => line.startsWith(name + ':'))
  if (matches.length !== 1) return ''
  return matches[0].slice(name.length + 1).trim()
}
function sessionIndependenceAnnotation(lines) {
  const writerSessionIds = optionalReportField(lines, 'writer_session_ids')
  const reviewerSessionId = optionalReportField(lines, 'reviewer_session_id')
  const reviewerProvenance = optionalReportField(lines, 'reviewer_provenance')
  const declared = optionalReportField(lines, 'independence')
  const check = validateSessionIndependence(writerSessionIds, reviewerSessionId)
  const collision = check.reasons.includes('REVIEWER_IS_WRITER')
  // Distinct opaque strings alone do not establish where execution IDs came from.
  // Without a source/provenance note, keep the relationship UNVERIFIED.
  const provenanceComplete = !!reviewerProvenance &&
    !/\b(?:UNVERIFIED|UNKNOWN|BLOCKED)\b/i.test(reviewerProvenance)
  const declaredValid = ['', 'VERIFIED', 'UNVERIFIED', 'NOT_INDEPENDENT'].includes(declared)
  const independence = collision || declared === 'NOT_INDEPENDENT'
    ? 'NOT_INDEPENDENT'
    : declared === 'UNVERIFIED' || !check.valid || !provenanceComplete || !declaredValid
      ? 'UNVERIFIED' : 'VERIFIED'
  const independenceNote = optionalReportField(lines, 'independence_note') ||
    (independence === 'UNVERIFIED'
      ? 'Writer/reviewer session separation could not be verified from available identity data.'
      : independence === 'NOT_INDEPENDENT'
        ? 'The reviewer execution matches a known writer execution.' : '')
  return { writerSessionIds:writerSessionIds, reviewerSessionId, reviewerProvenance,
    independence, independenceNote, independenceReasons:check.reasons }
}

export function parseReview(c) {
  if (!trustedAuditAuthor(c) || !marked(c, REPORT) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) || !validResolves(r.resolves)) return null
  const lines = c.body.split('\n')
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  return r
}

// REVIEW-PROVENANCE-v2: replaces the flat `writers`/`reviewer` text fields with
// explicit, opaque session-ID fields. `writer_session_ids` is a comma-separated
// list; `reviewer_session_id` is a single opaque token. Dates, URLs and
// execution descriptions belong in `reviewer_provenance`, never in an ID field.
// v1/v2 receipts remain historical evidence; only v3 authorizes a new review PASS.
export function parseReviewV2(c) {
  if (!trustedAuditAuthor(c) || !report2Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'REVIEW-PROVENANCE-v2' }
  const lines = c.body.split('\n')
  for (const name of fields2) {
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) ||
      !validResolves(r.resolves)) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  r.independenceReasons = identity.independenceReasons
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  return r

}

// Stable finding IDs are reviewer-owned; fingerprints make accidental ID
// reuse detectable. Structural validation does not replace semantic review.
// A finding fingerprint binds its stable ID, severity and canonical summary.
// Changing the finding's identity or meaning requires an explicitly new record.
export function findingFingerprint({ id, severity, summary }) {
  return digest(['DA-AUDIT-FINDING-v1', id, severity, String(summary ?? '').trim()])
}
export function parseFindingRegistry(value, expectedPrefix) {
  let entries
  try { entries = JSON.parse(value) } catch { return null }
  if (!Array.isArray(entries) || entries.length > 100) return null
  const ids = new Set()
  const statuses = ['OPEN', 'RESOLVED', 'NOT_A_FINDING', 'ACCEPTED']
  const severities = ['P0', 'P1', 'P2', 'P3']
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).some(key => !['id','fingerprint','status','severity','summary','resolutionEvidence','adjudicationEvidence','trackingIssue','owner','authorizationReference','acceptanceEvidence'].includes(key)) ||
        typeof entry.id !== 'string' || !new RegExp('^' + expectedPrefix + '-[A-Z0-9][A-Z0-9._-]{2,63}$').test(entry.id) ||
        ids.has(entry.id) || typeof entry.summary !== 'string' ||
        entry.summary.trim().length < 10 || entry.summary.length > 500 ||
        !severities.includes(entry.severity) ||
        entry.fingerprint !== findingFingerprint(entry) ||
        !statuses.includes(entry.status)) return null
    ids.add(entry.id)
    if (entry.status === 'RESOLVED' &&
        (!Array.isArray(entry.resolutionEvidence) || entry.resolutionEvidence.length < 2 ||
         entry.resolutionEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status === 'NOT_A_FINDING' &&
        (!Array.isArray(entry.adjudicationEvidence) || entry.adjudicationEvidence.length < 1 ||
         entry.adjudicationEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status === 'ACCEPTED' &&
        (!Number.isSafeInteger(entry.trackingIssue) || entry.trackingIssue < 1 ||
         typeof entry.owner !== 'string' || !entry.owner.trim() ||
         typeof entry.authorizationReference !== 'string' || !entry.authorizationReference.trim() ||
         !Array.isArray(entry.acceptanceEvidence) || entry.acceptanceEvidence.length < 1 ||
         entry.acceptanceEvidence.some(x => typeof x !== 'string' || !x.trim()))) return null
    if (entry.status !== 'RESOLVED' && Object.hasOwn(entry, 'resolutionEvidence')) return null
    if (entry.status !== 'NOT_A_FINDING' && Object.hasOwn(entry, 'adjudicationEvidence')) return null
    if (entry.status !== 'ACCEPTED' &&
        ['trackingIssue','owner','authorizationReference','acceptanceEvidence'].some(key => Object.hasOwn(entry,key))) return null
  }
  return entries
}
function findingRegistryCovers(prior, passing) {
  if (!Array.isArray(prior?.findingRegistry)) return true
  const next = new Map((passing?.findingRegistry ?? []).map(f => [f.id, f]))
  return prior.findingRegistry.every(old => {
    const replacement = next.get(old.id)
    if (!replacement) return false
    if (replacement.fingerprint !== old.fingerprint) return false
    if (old.status !== 'OPEN') return replacement.status !== 'OPEN'
    return ['RESOLVED','NOT_A_FINDING','ACCEPTED'].includes(replacement.status)
  })
}
function trustedStructuredAuditReceipt(c) {
  if (!trustedAuditAuthor(c)) return false
  if (report3Like(c)) return !!parseReviewV3(c)
  if (report2Like(c)) return !!parseReviewV2(c)
  if (reportLike(c)) return !!parseReview(c)
  if (gap4Like(c)) return !!parseGapReportV4(c)
  if (gap3Like(c)) return !!parseGapReportV3(c)
  if (gap2Like(c)) return !!parseGapReportV2(c)
  if (gapLike(c)) return !!parseGapReport(c)
  return false
}
export function priorReceiptResolutionDiagnostics(candidate, reports, s) {
  const { c, r } = candidate ?? {}
  if (!c || !r) return { valid:false, requested:[], items:[] }
  const requested = resolveVersions(r.resolves)
  if (requested.length === 0) return { valid:true, requested, items:[] }

  // Every requested immutable receipt must exist earlier than this report.
  // Keep each comparison visible so CI diagnostics identify the exact failure.
  const reportAt = timestamp(c)
  const allReceipts = new Map(reports.map(({ c: prior, r: priorReport }) =>
    [version(prior), { c: prior, r: priorReport }]))
  const sourceItems = s ? feedbackSourceInventory(s).items : []
  const items = requested.map(receiptVersion => {
    const prior = allReceipts.get(receiptVersion)
    if (!prior) return {
      receiptVersion, foundEarlier: false, registryCovered:false,
      candidateUpdatedAt: reportAt,
      availablePriorReceipts: reports.map(({ c: item }) => ({
        commentId:item.id, updatedAt:timestamp(item), version:version(item),
        earlierThanCandidate:time(timestamp(item)) && time(reportAt) &&
          Date.parse(reportAt) > Date.parse(timestamp(item))
      }))
    }
    if (!time(timestamp(prior.c)) || !time(reportAt) ||
        Date.parse(reportAt) <= Date.parse(timestamp(prior.c))) return {
      receiptVersion, foundEarlier:false, registryCovered:false,
      priorCommentId:prior.c.id, priorUpdatedAt:timestamp(prior.c),
      candidateUpdatedAt:reportAt, reason:'PRIOR_RECEIPT_NOT_STRICTLY_EARLIER'
    }
    if (prior.r) {
      const priorHasRegistry = Array.isArray(prior.r.findingRegistry)
      let registryCovered
      if (priorHasRegistry) {
        registryCovered = findingRegistryCovers(prior.r, r)
      } else {
        // Legacy schemas have no stable finding registry. Historical reports
        // predate the task protocol and must be adjudicated as source feedback;
        // task-bound legacy reports require the immutable receipt_version form.
        const stage = String(r.schema ?? '').startsWith('REVIEW-PROVENANCE') ? 'review' :
          String(r.schema ?? '').startsWith('TASK-GAP-AUDIT') ? 'gap' : null
        const key = (s.comments ?? []).some(x => x.id === prior.c.id)
          ? 'conversation:' + prior.c.id : 'submitted:' + prior.c.id
        const isTaskBound = !!s && !!stage && taskBoundAuditReply(prior.c, s, stage)
        const sourceItem = sourceItems.find(item => item.key === key)
        const disposition = isTaskBound
          ? r.feedbackDispositions?.find(entry =>
              entry.key === key && entry.receipt_version === receiptVersion)
          : sourceItem && r.feedbackDispositions?.find(entry =>
              entry.key === sourceItem.key && entry.version === sourceItem.version)
        registryCovered = !!disposition && disposition.status !== 'awaiting-independent-confirmation'
      }
      return {
        receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
        priorSchema:prior.r.schema ?? null,
        priorUpdatedAt:prior.c.updated_at,
        currentUpdatedAt:c.updated_at,
        priorFindingCount:prior.r.findingRegistry?.length ?? null,
        legacyRegistryAdjudicated:!priorHasRegistry ? registryCovered : null,
        registryCovered
      }
    }
    const source = sourceItems.find(item =>
      item.key === 'conversation:' + prior.c.id || item.key === 'submitted:' + prior.c.id)
    if (source) {
      const disposition = r.feedbackDispositions?.find(entry =>
        entry.key === source.key && entry.version === source.version)
      return {
        receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
        priorSchema:null, sourceFeedbackKey:source.key,
        sourceFeedbackVersion:source.version,
        dispositionStatus:disposition?.status ?? null,
        registryCovered:!!disposition && disposition.status !== 'awaiting-independent-confirmation'
      }
    }
    const stage = String(r.schema ?? '').startsWith('REVIEW-PROVENANCE') ? 'review' :
      String(r.schema ?? '').startsWith('TASK-GAP-AUDIT') ? 'gap' : null
    const key = (s.comments ?? []).some(x => x.id === prior.c.id)
      ? 'conversation:' + prior.c.id
      : 'submitted:' + prior.c.id
    const disposition = taskBoundAuditReply(prior.c, s, stage) &&
      r.feedbackDispositions?.find(entry => entry.key === key && entry.receipt_version === receiptVersion)
    return {
      receiptVersion, foundEarlier:true, priorCommentId:prior.c.id,
      priorSchema:null, sourceFeedbackKey:key,
      dispositionStatus:disposition?.status ?? null,
      registryCovered:!!disposition && disposition.status !== 'awaiting-independent-confirmation'
    }
  })
  return { valid:items.every(item => item.registryCovered), requested, items }
}
function priorReceiptResolutionsAreComplete(candidate, reports, s) {
  return priorReceiptResolutionDiagnostics(candidate, reports, s).valid
}
function resolvedFindingLedgersAreContinuous(passes, reports) {
  return passes.every(({ c: pass, r }) => {
    const resolvedVersions = new Set(resolveVersions(r.resolves))
    return reports.filter(({ c: prior }) => time(prior.updated_at) &&
      Date.parse(pass.updated_at) > Date.parse(prior.updated_at) &&
      resolvedVersions.has(version(prior)))
      .every(({ r: prior }) => findingRegistryCovers(prior, r))
  })
}
export function parseReviewV3(c) {
  if (!trustedAuditAuthor(c) || !report3Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'REVIEW-PROVENANCE-v3' }
  const lines = c.body.split('\n')
  for (const name of fields3) {
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) ||
      !/^[a-f0-9]{64}$/.test(r.request_key) || !validResolves(r.resolves)) return null
  const registry = parseFindingRegistry(r.finding_registry, 'REV')
  if (!registry) return null
  r.findingRegistry = registry
  r.feedbackDispositions = parseFeedbackDispositions(r.feedback_dispositions)
  if (!r.feedbackDispositions || !/^[a-f0-9]{64}$/.test(r.feedbackVersion)) return null
  if (r.learning_record === 'none') r.learningRecord = null
  else {
    try { r.learningRecord = JSON.parse(r.learning_record) } catch { return null }
    if (!validInput(r.learningRecord)) return null
  }
  if (r.verdict === 'PASS' && !r.learningRecord) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  r.independenceReasons = identity.independenceReasons
  const challengeLines = lines.filter(line => line.startsWith('engineering_challenge:'))
  const required = Date.parse(c.updated_at) >= CHALLENGE_FROM_MS
  if (challengeLines.length > 1 || (required && challengeLines.length !== 1)) return null
  if (challengeLines.length === 1) {
    const value = challengeLines[0].slice('engineering_challenge:'.length).trim()
    if (!CHALLENGE_VALUES.includes(value)) return null
    if (value === 'CONFIRMED-FINDINGS' && r.findings === 'none') return null
    if (value === 'NON-BLOCKING-RECOMMENDATIONS') {
      const at = lines.indexOf(challengeLines[0])
      let detail = 0
      for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim()) detail++
      if (detail === 0) return null
    }
    r.engineering_challenge = value
  }
  if (r.verdict === 'PASS' && (r.findings !== 'none' || r.findingRegistry.some(x => x.status === 'OPEN') ||
      r.feedbackDispositions.some(x => x.status === 'awaiting-independent-confirmation'))) return null
  if (r.findings !== 'none' && !r.findingRegistry.some(x => x.status === 'OPEN')) return null
  return r
}

// Effective PR-diff identity for review applicability: the PR's own changed
// files with their blob SHAs, independent of the (possibly advanced) main.
// A prior independent PASS stays reusable across a main advance only when
// this fingerprint is unchanged AND the main delta is proven unrelated by
// assessReviewApplicability(); filename overlap alone never proves that.
export function reviewDiffFingerprint(s) {
  const files = [...(s.prFiles ?? [])]
    .map(f => ({ p: f.filename, s: f.status, sha: f.sha ?? null, prev: f.previous_filename ?? null }))
    .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0))
  return digest({ prFiles: files })
}
// Conservative applicability assessment for reusing a prior PASS after main
// moved. Returns {reuse:boolean, reason, scope[]} where scope lists the
// targeted re-review areas when reuse is not permitted. Any ambiguity,
// missing delta evidence, PR-diff change, author change, conflicts/adverse
// feedback or unknown delta category fails closed (reuse=false).
export function assessReviewApplicability(prior, current) {
  const deny = (reason, scope = []) => ({ reuse: false, reason, scope })
  if (!prior || !current) return deny('missing_applicability_input')
  if (prior.head !== current.head) return deny('pr_head_changed', ['full'])
  if (prior.prFilesFingerprint !== current.prFilesFingerprint) return deny('pr_diff_changed', ['full'])
  if (prior.author !== current.author) return deny('author_changed', ['full'])
  if (!Array.isArray(current.mainDeltaFiles)) return deny('missing_main_delta')
  if (current.conflicts || current.adverseFeedback) return deny('conflict_or_adverse_feedback', ['full'])
  const prPaths = new Set((current.prFiles ?? []).map(f => f.filename))
  const deltaPaths = (current.mainDeltaFiles ?? []).map(f => f.filename)
  if (deltaPaths.some(p => prPaths.has(p))) return deny('main_delta_overlaps_pr_files', ['overlap'])
  const tagOf = p => classifyTagsLocal(p)
  const scope = new Set()
  for (const p of deltaPaths) {
    for (const t of tagOf(p)) {
      if (t === 'unknown') return deny('unknown_main_delta_path', ['full'])
      if (['api-src', 'auth-sec', 'db-migration', 'manifest', 'workflow', 'ci-tooling', 'test-config', 'pg-test', 'api-integration-test', 'ui', 'unknown'].includes(t)) scope.add(t)
    }
  }
  if (scope.size) return deny('main_delta_relevant', [...scope].sort())
  return { reuse: true, reason: 'main_delta_proven_unrelated', scope: [] }
}
function classifyTagsLocal(filename) {
  const tags = []
  const add = t => { if (!tags.includes(t)) tags.push(t) }
  if (filename.startsWith('packages/api/integration-tests/postgres/')) add('pg-test')
  else if (filename.startsWith('packages/api/integration-tests/')) add('api-integration-test')
  else if (filename.startsWith('packages/api/')) add('api-src')
  else if (filename.startsWith('.github/workflows/') || filename.startsWith('.github/actions/')) add('workflow')
  else if (filename.startsWith('quality/')) add('ci-tooling')
  else if (filename.includes('/migrations/')) add('db-migration')
  else if (filename === 'bun.lock' || filename.endsWith('package.json') || filename === 'turbo.json') add('manifest')
  else if (filename.startsWith('apps/')) add('ui')
  else if (filename.startsWith('docs/') || filename === 'AGENTS.md' || filename === 'README.md') add('docs')
  else add('unknown')
  if (/(dogruadres-access|authorization|session|mfa|permission|tenant|ingress|authentication|secret)/i.test(filename) &&
      (filename.startsWith('packages/api/src/') || filename.startsWith('quality/security/'))) add('auth-sec')
  if (filename.startsWith('quality/security/')) add('auth-sec')
  return tags
}
function reviewStateResult(s) {
  const source = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
  const reportShaped = source.filter(reportLike)
  const reports = reportShaped.filter(c => trustedAuditAuthor(c))
  const target = REPO + ' PR #' + s.pr
  const parsed = reports.map(c => ({ c, r: report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c) }))
  const activeRequestKey = qualityRequestKey(s, 'review')
  // Preserve the exact-request reply even when it falsely reports another
  // HEAD/base. Otherwise a wrong-revision answer would be discarded as stale
  // while an older PASS remained active and the orchestrator could advance.
  const current = parsed.filter(({ c, r }) => !r || r.target !== target ||
    (r.HEAD_SHA === s.head && r.base_SHA === s.base) ||
    (r.schema === 'REVIEW-PROVENANCE-v3' && r.request_key === activeRequestKey))
  const expectedFingerprint = reviewDiffFingerprint(s)
  const expectedFeedbackVersion = feedbackSourceInventory(s).feedbackVersion
  const validPass = candidate => {
    const { r } = candidate
    return r?.schema === 'REVIEW-PROVENANCE-v3' && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base && r.verdict === 'PASS' &&
      r.required_proof === 'VERIFIED' && r.findings === 'none' &&
      r.findingRegistry?.every(f => f.status !== 'OPEN') &&
      r.feedbackVersion === expectedFeedbackVersion && feedbackDispositionCoverage(s, r) &&
      r.request_key === qualityRequestKey(s, 'review') && hasQualityRequest(s, 'review', r.request_key) &&
      r.learningRecord && r.reviewFingerprint === expectedFingerprint && r.independence !== 'NOT_INDEPENDENT' &&
      priorReceiptResolutionsAreComplete(candidate, parsed, s)
  }
  const passes = current.filter(validPass)
  const unresolved = current.filter(x => !validPass(x)).filter(({ c, r }) => !passes.some(({ c: p, r: pr }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr)))
  const ledgerContinuous = resolvedFindingLedgersAreContinuous(passes, parsed)
  const valid = passes.length > 0 && unresolved.length === 0 && ledgerContinuous
  const exactTarget = parsed.filter(({ r }) => r?.target === target)
  const exactSource = exactTarget.filter(({ r }) => r.HEAD_SHA === s.head && r.base_SHA === s.base)
  const reasonCodes = new Set()
  if (!valid) {
    if (reportShaped.length === 0) reasonCodes.add('REVIEW_REPORT_MISSING')
    else if (reports.length === 0) reasonCodes.add('REVIEW_REPORT_UNTRUSTED_AUTHOR')
    if (reports.length > 0 && exactSource.length === 0) {
      if (exactTarget.length > 0) reasonCodes.add('REVIEW_REPORT_STALE_HEAD_BASE')
      else if (parsed.some(({ r }) => r === null)) reasonCodes.add('REVIEW_REPORT_SCHEMA_INVALID')
      else reasonCodes.add('REVIEW_REPORT_WRONG_TARGET')
    }
    for (const { r } of exactSource) {
      if (!r) { reasonCodes.add('REVIEW_REPORT_SCHEMA_INVALID'); continue }
      if (r.schema !== 'REVIEW-PROVENANCE-v3') reasonCodes.add('REVIEW_REPORT_V3_REQUIRED')
      if (r.reviewFingerprint !== expectedFingerprint) reasonCodes.add('REVIEW_FINGERPRINT_MISMATCH')
      if (r.verdict !== 'PASS') reasonCodes.add('REVIEW_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reasonCodes.add('REVIEW_PROOF_INCOMPLETE')
      if (r.findings !== 'none') reasonCodes.add('REVIEW_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reasonCodes.add('REVIEW_SESSION_NOT_INDEPENDENT')
    }
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' && r.feedbackVersion !== expectedFeedbackVersion))
      reasonCodes.add('REVIEW_FEEDBACK_VERSION_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' &&
      (r.request_key !== qualityRequestKey(s, 'review') || !hasQualityRequest(s, 'review', r.request_key))))
      reasonCodes.add('REVIEW_TASK_REQUEST_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'REVIEW-PROVENANCE-v3' && !feedbackDispositionCoverage(s, r)))
      reasonCodes.add('REVIEW_FEEDBACK_DISPOSITION_INCOMPLETE')
    if (passes.length > 0 && unresolved.length > 0) reasonCodes.add('REVIEW_PRIOR_REPORT_UNRESOLVED')
    if (!ledgerContinuous) reasonCodes.add('REVIEW_FINDING_LEDGER_DISCONTINUITY')
  }
  const diagnosticReports = reportShaped.map(c => {
    const isTrusted = trustedAuditAuthor(c)
    const r = isTrusted ? (report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c)) : null
    const resolver = passes.find(({ c: p, r: pr }) => time(c.updated_at) &&
      Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
      resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr))
    return {
      commentId: Number.isSafeInteger(c.id) ? c.id : null, trusted: isTrusted,
      schema: report3Like(c) ? 'REVIEW-PROVENANCE-v3' : report2Like(c) ? 'REVIEW-PROVENANCE-v2' : 'REVIEW-PROVENANCE-v1',
      target: r?.target ?? null, headSha: r?.HEAD_SHA ?? null, baseSha: r?.base_SHA ?? null,
      verdict: r?.verdict ?? null, requiredProof: r?.required_proof ?? null,
      reportedFingerprint: r?.reviewFingerprint ?? null, fingerprintMatches: r?.reviewFingerprint === expectedFingerprint,
      independence: r?.independence ?? 'UNVERIFIED',
      independenceNote: r?.independenceNote ?? 'Session separation was not verifiable.',
      findingCount: r?.findingRegistry?.length ?? null,
      openFindingIds: r?.findingRegistry?.filter(x => x.status === 'OPEN').map(x => x.id) ?? [],
      resolvedByCommentId: resolver?.c.id ?? null,
      version: isTrusted && Number.isSafeInteger(c.id) ? version(c) : null
    }
  })
  const diagnostics = { valid, reasonCodes: [...reasonCodes], target, head: s.head, base: s.base,
    expectedFingerprint, expectedFeedbackVersion, reportCount: reportShaped.length,
    trustedReportCount: reports.length, reports: diagnosticReports }
  return { versions: valid ? current.map(({ c }) => version(c)).sort() : null, diagnostics, parsed, passes }
}

export function reviewStateDiagnostics(s) {
  return reviewStateResult(s).diagnostics
}

function reviewState(s) {
  return reviewStateResult(s).versions
}

// Final per-PR GAP audit (TASK-GAP-AUDIT-v4). Codex is optional feedback and
// never a merge gate; GAP PASS from a genuinely separate read-only execution
// is required at the final `check` stage (failure id PR-GAP-01).
const gapFields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport',
  'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'independence',
  'read_only', 'resolves', 'verdict']
export function parseGapReport(c) {
  if (!trustedAuditAuthor(c) || !marked(c, GAP) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of gapFields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  return r
}
export function parseGapReportV2(c) {
  if (!trustedAuditAuthor(c) || !marked(c, GAP) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of gap2Fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  return r
}
// TASK-GAP-AUDIT-v3: v2 fields plus explicit session-ID fields
// (writer_session_ids / reviewer_session_id / reviewer_provenance). v1/v2
// reports do not authorize a new merge under the v4 gate.
export function parseGapReportV3(c) {
  if (!trustedAuditAuthor(c) || !gap3Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'TASK-GAP-AUDIT-v3' }
  const lines = c.body.split('\n')
  const hasLearningCheckpoint = lines.some(line => line.startsWith('learning_checkpoint:'))
  const hasLearningVersion = lines.some(line => line.startsWith('learning_checkpoint_version:'))
  const legacyV3 = !hasLearningCheckpoint && !hasLearningVersion
  for (const name of gap3Fields) {
    if (legacyV3 && name === 'learning_checkpoint') { r[name] = 'INCOMPLETE'; continue }
    if (legacyV3 && name === 'learning_checkpoint_version') { r[name] = 'NONE'; continue }
    if (name === 'independence') { r[name] = optionalReportField(lines, name); continue }
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'FINDINGS', 'INCOMPLETE'].includes(r.learning_checkpoint) ||
      (r.learning_checkpoint_version !== 'NONE' && !/^[a-f0-9]{64}$/.test(r.learning_checkpoint_version)) ||
      (r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === 'NONE') ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !validResolves(r.resolves)) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.reviewerProvenance = identity.reviewerProvenance
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  return r
}

export function parseGapReportV4(c) {
  if (!trustedAuditAuthor(c) || !gap4Like(c) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = { schema: 'TASK-GAP-AUDIT-v4' }
  const lines = c.body.split('\n')
  for (const name of gap4Fields) {
    if (name === 'independence') { r[name] = optionalReportField(lines, name); continue }
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !/^[a-f0-9]{64}$/.test(r.feedbackVersion) || !/^[a-f0-9]{64}$/.test(r.ciEvidenceFingerprint) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'FINDINGS', 'INCOMPLETE'].includes(r.learning_checkpoint) ||
      (r.learning_checkpoint_version !== 'NONE' && !/^[a-f0-9]{64}$/.test(r.learning_checkpoint_version)) ||
      (r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === 'NONE') ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.request_key) || !validResolves(r.resolves)) return null
  const registry = parseFindingRegistry(r.finding_registry, 'GAP')
  if (!registry) return null
  r.findingRegistry = registry
  r.feedbackDispositions = parseFeedbackDispositions(r.feedback_dispositions)
  if (!r.feedbackDispositions) return null
  const identity = sessionIndependenceAnnotation(lines)
  r.writer_session_ids = identity.writerSessionIds
  r.reviewer_session_id = identity.reviewerSessionId
  r.reviewer_provenance = identity.reviewerProvenance
  r.writerSessionIds = identity.writerSessionIds ? identity.writerSessionIds.split(',').map(x => x.trim()) : []
  r.reviewerSessionId = identity.reviewerSessionId || null
  r.reviewerProvenance = identity.reviewerProvenance
  r.independence = identity.independence
  r.independenceNote = identity.independenceNote
  if (r.verdict === 'GAP PASS' && (r.findings !== 'none' || r.findingRegistry.some(x => x.status === 'OPEN') ||
      r.feedbackDispositions.some(x => x.status === 'awaiting-independent-confirmation'))) return null
  if (r.findings !== 'none' && !r.findingRegistry.some(x => x.status === 'OPEN')) return null
  return r
}
const gap2Like = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT-v2\b/.test(c.body)
function gapStateResult(s) {
  const reports = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && gapLike(c))
  const target = REPO + ' PR #' + s.pr
  if (!reports.length) return { versions: null, diagnostics: {
    valid: false, reasonCodes: ['GAP_REPORT_MISSING'], target, head: s.head, base: s.base,
    expectedFeedbackVersion: null, expectedCiEvidenceFingerprint: null, reportCount: 0, reports: []
  }, parsed: [], passes: [] }
  const expectedFeedback = feedbackSourceInventory(s).feedbackVersion
  const expectedCi = ciEvidenceFingerprint(s.ci)
  const mapReport = c => gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
    gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  const parsed = reports.map(c => ({ c, r: mapReport(c) }))
  const activeRequestKey = qualityRequestKey(s, 'gap')
  // An answer to the current GAP task must be validated even if it reports a
  // stale or substituted HEAD/base; only reports from older request keys may
  // be ignored as historical receipts.
  const current = parsed.filter(({ c, r }) => !r || r.target !== target ||
    (r.HEAD_SHA === s.head && r.base_SHA === s.base) ||
    (r.schema === 'TASK-GAP-AUDIT-v4' && r.request_key === activeRequestKey))
  const validLearningVersion = currentLearningCheckpointVersion(s)
  const ciIsSettled = ciSettled(s.ci)
  const validPass = candidate => {
    const { r } = candidate
    return r?.schema === 'TASK-GAP-AUDIT-v4' && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base && r.verdict === 'GAP PASS' &&
      r.learning_checkpoint === 'VERIFIED' && r.learning_checkpoint_version === validLearningVersion &&
      r.required_proof === 'VERIFIED' && r.findings === 'none' && r.findingRegistry?.every(f => f.status !== 'OPEN') &&
      r.feedbackDispositions?.every(x => x.status !== 'awaiting-independent-confirmation') &&
      feedbackDispositionCoverage(s, r) &&
      r.request_key === qualityRequestKey(s, 'gap') && hasQualityRequest(s, 'gap', r.request_key) &&
      r.independence !== 'NOT_INDEPENDENT' && r.read_only === 'true' && ciIsSettled &&
      r.feedbackVersion === expectedFeedback && r.ciEvidenceFingerprint === expectedCi &&
      priorReceiptResolutionsAreComplete(candidate, parsed, s)
  }
  const passes = current.filter(validPass)
  const unresolved = current.filter(x => !validPass(x)).filter(({ c, r }) => !passes.some(({ c: p, r: pr }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr)))
  const ledgerContinuous = resolvedFindingLedgersAreContinuous(passes, parsed)
  const valid = passes.length > 0 && unresolved.length === 0 && ledgerContinuous
  const exactTarget = parsed.filter(({ r }) => r?.target === target)
  const exactSource = exactTarget.filter(({ r }) => r.HEAD_SHA === s.head && r.base_SHA === s.base)
  const reasonCodes = new Set()
  if (!valid) {
    if (!reports.some(trusted)) reasonCodes.add('GAP_REPORT_UNTRUSTED_AUTHOR')
    if (reports.length > 0 && exactSource.length === 0) {
      if (exactTarget.length > 0) reasonCodes.add('GAP_REPORT_STALE_HEAD_BASE')
      else if (parsed.some(({ r }) => r === null)) reasonCodes.add('GAP_REPORT_SCHEMA_INVALID')
      else reasonCodes.add('GAP_REPORT_WRONG_TARGET')
    }
    for (const { r } of exactSource) {
      if (!r) { reasonCodes.add('GAP_REPORT_SCHEMA_INVALID'); continue }
      if (r.schema !== 'TASK-GAP-AUDIT-v4') reasonCodes.add('GAP_REPORT_V4_REQUIRED')
      if (r.feedbackVersion !== expectedFeedback) reasonCodes.add('GAP_FEEDBACK_VERSION_MISMATCH')
      if (r.ciEvidenceFingerprint !== expectedCi) reasonCodes.add('GAP_CI_FINGERPRINT_MISMATCH')
      if (r.learning_checkpoint !== 'VERIFIED' || r.learning_checkpoint_version !== validLearningVersion) reasonCodes.add('GAP_LEARNING_CHECKPOINT_MISMATCH')
      if (r.verdict !== 'GAP PASS') reasonCodes.add('GAP_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reasonCodes.add('GAP_PROOF_INCOMPLETE')
      if (r.findings !== 'none') reasonCodes.add('GAP_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reasonCodes.add('GAP_SESSION_NOT_INDEPENDENT')
      if (r.read_only !== 'true') reasonCodes.add('GAP_NOT_READ_ONLY')
    }
    if (!ciIsSettled) reasonCodes.add('GAP_CI_NOT_SETTLED')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' && r.feedbackVersion !== expectedFeedback))
      reasonCodes.add('GAP_FEEDBACK_VERSION_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' &&
      (r.request_key !== qualityRequestKey(s, 'gap') || !hasQualityRequest(s, 'gap', r.request_key))))
      reasonCodes.add('GAP_TASK_REQUEST_MISMATCH')
    if (exactSource.some(({ r }) => r?.schema === 'TASK-GAP-AUDIT-v4' && !feedbackDispositionCoverage(s, r)))
      reasonCodes.add('GAP_FEEDBACK_DISPOSITION_INCOMPLETE')
    if (passes.length > 0 && unresolved.length > 0) reasonCodes.add('GAP_PRIOR_REPORT_UNRESOLVED')
    if (!ledgerContinuous) reasonCodes.add('GAP_FINDING_LEDGER_DISCONTINUITY')
  }
  const diagnosticReports = reports.map(c => {
    const r = trustedAuditAuthor(c) ? mapReport(c) : null
    const resolver = passes.find(({ c: p, r: pr }) => time(c.updated_at) &&
      Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
      resolveVersions(pr.resolves).includes(version(c)) && findingRegistryCovers(r, pr))
    const reportReasons = new Set()
    if (!r) reportReasons.add('GAP_REPORT_SCHEMA_INVALID')
    else {
      if (r.target !== target) reportReasons.add('GAP_REPORT_WRONG_TARGET')
      if (r.HEAD_SHA !== s.head || r.base_SHA !== s.base) reportReasons.add('GAP_REPORT_STALE_HEAD_BASE')
      if (r.schema !== 'TASK-GAP-AUDIT-v4') reportReasons.add('GAP_REPORT_V4_REQUIRED')
      if (r.feedbackVersion !== expectedFeedback) reportReasons.add('GAP_FEEDBACK_VERSION_MISMATCH')
      if (r.ciEvidenceFingerprint !== expectedCi) reportReasons.add('GAP_CI_FINGERPRINT_MISMATCH')
      if (r.learning_checkpoint !== 'VERIFIED' || r.learning_checkpoint_version !== validLearningVersion)
        reportReasons.add('GAP_LEARNING_CHECKPOINT_MISMATCH')
      if (r.verdict !== 'GAP PASS') reportReasons.add('GAP_VERDICT_NOT_PASS')
      if (r.required_proof !== 'VERIFIED') reportReasons.add('GAP_PROOF_INCOMPLETE')
      if (r.findings !== 'none' || r.findingRegistry?.some(x => x.status === 'OPEN')) reportReasons.add('GAP_FINDINGS_OPEN')
      if (r.independence === 'NOT_INDEPENDENT') reportReasons.add('GAP_SESSION_NOT_INDEPENDENT')
      if (r.read_only !== 'true') reportReasons.add('GAP_NOT_READ_ONLY')
      if (!ciIsSettled) reportReasons.add('GAP_CI_NOT_SETTLED')
      if (!validPass({ c, r }) && !resolver) reportReasons.add('GAP_PRIOR_REPORT_UNRESOLVED')
    }
    return {
      commentId: Number.isSafeInteger(c.id) ? c.id : null, trusted: trusted(c),
      schema: gap4Like(c) ? 'TASK-GAP-AUDIT-v4' : gap3Like(c) ? 'TASK-GAP-AUDIT-v3' :
        gap2Like(c) ? 'TASK-GAP-AUDIT-v2' : 'TASK-GAP-AUDIT-v1',
      target: r?.target ?? null, headSha: r?.HEAD_SHA ?? null, baseSha: r?.base_SHA ?? null,
      verdict: r?.verdict ?? null, requiredProof: r?.required_proof ?? null,
      reportedFeedbackVersion: r?.feedbackVersion ?? null, feedbackMatches: r?.feedbackVersion === expectedFeedback,
      reportedCiEvidenceFingerprint: r?.ciEvidenceFingerprint ?? null, ciFingerprintMatches: r?.ciEvidenceFingerprint === expectedCi,
      learningCheckpoint: r?.learning_checkpoint ?? null, learningCheckpointVersion: r?.learning_checkpoint_version ?? null,
      learningCheckpointMatches: r?.learning_checkpoint === 'VERIFIED' && r?.learning_checkpoint_version === validLearningVersion,
      independence: r?.independence ?? 'UNVERIFIED', independenceNote: r?.independenceNote ?? 'Session separation was not verifiable.',
      readOnly: r?.read_only ?? null, findingCount: r?.findingRegistry?.length ?? null,
      openFindingIds: r?.findingRegistry?.filter(x => x.status === 'OPEN').map(x => x.id) ?? [],
      resolves: r?.resolves ?? null, resolvedByCommentId: resolver?.c.id ?? null,
      priorReceiptResolution: r ? priorReceiptResolutionDiagnostics({ c, r }, parsed, s) : null,
      exactRequestKey: r?.request_key ?? null,
      requestMatchesCurrent: r?.request_key === qualityRequestKey(s, 'gap'),
      reasonCodes: [...reportReasons],
      version: Number.isSafeInteger(c.id) ? version(c) : null
    }
  })
  const expectedRequestKey = qualityRequestKey(s, 'gap')
  const expectedFeedbackItems = feedbackSourceInventory(s).items
    .map(({ key, version }) => ({ key, version }))
  const requestCandidates = (s.comments ?? []).filter(c =>
    typeof c.body === 'string' && c.body.includes(QUALITY_REQUEST_MARKER)
  ).map(c => {
    const meta = parseQualityRequestComment(c)
    return {
      commentId: c.id ?? null, parsed: !!meta,
      stage: meta?.stage ?? null, requestKey: meta?.requestKey ?? null,
      requestKeyMatches: meta?.requestKey === expectedRequestKey,
      identityMatches: meta?.pr === s.pr && meta?.head === s.head && meta?.base === s.base,
      feedbackVersionMatches: meta?.feedbackVersion === expectedFeedback,
      feedbackItemsMatch: !!meta && JSON.stringify(meta.feedbackItems) === JSON.stringify(expectedFeedbackItems),
      ciFingerprintMatches: meta?.ciEvidenceFingerprint === expectedCi,
      learningCheckpointMatches: meta?.learningCheckpointVersion === (validLearningVersion ?? 'NONE'),
      issuedAt: meta?.issuedAt ?? null
    }
  })
  const diagnostics = { valid, reasonCodes: [...reasonCodes], target, head: s.head, base: s.base,
    expectedFeedbackVersion: expectedFeedback, expectedCiEvidenceFingerprint: expectedCi,
    expectedRequestKey, requestCandidates,
    learningCheckpointVersion: validLearningVersion, ciSettled: ciIsSettled,
    reportCount: reports.length, reports: diagnosticReports }
  return { versions: valid ? current.map(({ c }) => version(c)).sort() : null, diagnostics, parsed, passes }
}
function gapState(s) { return gapStateResult(s).versions }
export function gapStateDiagnostics(s) { return gapStateResult(s).diagnostics }

// Build a synthetic trusted comment only for local validation. It is never
// published; the live source, PR metadata and existing comments remain read-only.
function validationComment(s, body, updatedAt) {
  const all = [...(s.comments ?? []), ...(s.submitted ?? [])]
  const ids = all.map(x => x.id).filter(Number.isSafeInteger)
  const latest = all.map(x => Date.parse(timestamp(x))).filter(Number.isFinite)
  const id = Math.max(0, ...ids) + 1
  const at = updatedAt ?? new Date(Math.max(Date.now(), ...latest.map(x => x + 1))).toISOString()
  return {
    id, body, updated_at: at,
    user: { login: 'local-report-validator', type: 'User' },
    author_association: 'OWNER'
  }
}

function firstLineFieldErrors(body, header, fields, optional = []) {
  // Treat CRLF and lone-CR text files the same as GitHub's LF-normalized comments.
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n')
  const errors = []
  if (lines[0] !== header) errors.push('HEADER_MUST_BE_EXACT:' + header)
  for (const name of fields) {
    if (optional.includes(name)) continue
    const matches = lines.filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1) errors.push('FIELD_MUST_APPEAR_EXACTLY_ONCE:' + name)
    else if (!matches[0].slice(name.length + 1).trim())
      errors.push('FIELD_VALUE_MUST_BE_ON_FIRST_LINE:' + name)
  }
  return errors
}

// Validate a proposed review receipt against the actual parser and current PR.
// Run before publishing; this catches empty first-line values, aliases, stale
// target/fingerprint and unreconciled adverse or malformed prior reports.
export function validateReviewReportBody(s, body, updatedAt) {
  const errors = firstLineFieldErrors(body, 'REVIEW-PROVENANCE-v3', fields3)
  const candidate = validationComment(s, body, updatedAt)
  const parsed = parseReviewV3(candidate)
  if (!parsed) errors.push('REVIEW_REPORT_PARSER_REJECTED')
  if (parsed) {
    if (parsed.target !== REPO + ' PR #' + s.pr) errors.push('REVIEW_TARGET_MISMATCH')
    if (parsed.HEAD_SHA !== s.head) errors.push('REVIEW_HEAD_MISMATCH')
    if (parsed.base_SHA !== s.base) errors.push('REVIEW_BASE_MISMATCH')
    if (parsed.reviewFingerprint !== reviewDiffFingerprint(s)) errors.push('REVIEW_FINGERPRINT_MISMATCH')
  }
  const state = reviewStateResult({ ...s, comments: [...(s.comments ?? []), candidate] })
  // A correctly bound adverse report is valid evidence to publish even though
  // it must leave the merge gate closed. Only a proposed PASS must also clear
  // every earlier adverse/malformed report through the live review-state gate.
  const candidateDiagnostic = state.diagnostics.reports.find(x => x.commentId === candidate.id)
  if (!candidateDiagnostic || !candidateDiagnostic.trusted ||
      candidateDiagnostic.verdict !== parsed?.verdict ||
      candidateDiagnostic.headSha !== s.head ||
      candidateDiagnostic.baseSha !== s.base ||
      !candidateDiagnostic.fingerprintMatches) {
    errors.push('REVIEW_REPORT_NOT_RECOGNIZED_AS_CURRENT_EVIDENCE')
  }
  if (parsed?.verdict === 'PASS' && !state.diagnostics.valid) {
    errors.push(...state.diagnostics.reasonCodes)
  }
  return {
    valid: errors.length === 0,
    gateReady: state.diagnostics.valid,
    errors: [...new Set(errors)],
    parsed,
    diagnostics: state.diagnostics
  }
}

// Validate a proposed final GAP receipt against the exact current learning,
// feedback and settled-CI bindings before publishing it.
export function validateGapReportBody(s, body, updatedAt) {
  const errors = firstLineFieldErrors(body, 'TASK-GAP-AUDIT-v4', gap4Fields)
  const candidate = validationComment(s, body, updatedAt)
  const parsed = parseGapReportV4(candidate)
  if (!parsed) errors.push('GAP_REPORT_PARSER_REJECTED')
  if (parsed) {
    if (parsed.target !== REPO + ' PR #' + s.pr) errors.push('GAP_TARGET_MISMATCH')
    if (parsed.HEAD_SHA !== s.head) errors.push('GAP_HEAD_MISMATCH')
    if (parsed.base_SHA !== s.base) errors.push('GAP_BASE_MISMATCH')
    if (parsed.feedbackVersion !== gapFeedbackVersion(s)) errors.push('GAP_FEEDBACK_VERSION_MISMATCH')
    if (parsed.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci)) errors.push('GAP_CI_FINGERPRINT_MISMATCH')
    const currentCheckpoint = currentLearningCheckpointVersion(s)
    const reportedCheckpointVersion = learningCheckpointVersion(s.body) ?? 'NONE'
    const checkpointMatches = parsed.learning_checkpoint === 'VERIFIED'
      ? currentCheckpoint !== null && parsed.learning_checkpoint_version === currentCheckpoint
      : currentCheckpoint === null && parsed.learning_checkpoint_version === reportedCheckpointVersion
    if (!checkpointMatches) errors.push('GAP_LEARNING_CHECKPOINT_MISMATCH')
  }
  // Evaluate the complete report set once and expose the same diagnostics the
  // final gate uses. This replaces the old opaque GAP_PASS_NOT_ACCEPTED error.
  const evaluated = gapStateResult({ ...s, comments: [...(s.comments ?? []), candidate] })
  // Findings/blocked receipts remain publishable evidence even before CI and
  // checkpoint settlement; only a proposed PASS must clear the complete gate.
  if (parsed?.verdict === 'GAP PASS' && !evaluated.versions)
    errors.push(...(evaluated.diagnostics.reasonCodes.length
      ? evaluated.diagnostics.reasonCodes : ['GAP_PASS_NOT_ACCEPTED_BY_GATE']))
  const gateReady = parsed?.verdict === 'GAP PASS' && errors.length === 0 && !!evaluated.versions
  return { valid: errors.length === 0, gateReady, errors: [...new Set(errors)], parsed,
    diagnostics: evaluated.diagnostics }
}


const statuses = ['no-proposal', 'existing-proposal', 'proposal-pending', 'approved', 'rejected', 'implemented', 'measured']
const LEARNING_SCHEMA = 'da-learning-checkpoint'
const isLearningSchema = s => typeof s === 'string' && /^da-learning-checkpoint(?:-v\d+)?$/.test(s)
const learningOutcomes = ['new-lesson', 'existing-lesson', 'process-gap', 'prevention-verified', 'no-material-learning']
const causeStatuses = ['verified', 'probable', 'unknown']
const verificationStatuses = ['verified', 'partially-verified', 'not-yet-verified']
function learningText(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max &&
    !/^(?:n\/?a|na|none|tbd|unknown|not applicable)$/i.test(value.trim())
}
// Structural guard only: source truth and semantic adequacy remain the independent GAP auditor's duty.
function validInput(v) {
  if (!v || !isLearningSchema(v.schema) || v.dedupChecked !== true ||
      !learningOutcomes.includes(v.outcome) || !statuses.includes(v.disposition) ||
      !learningText(v.summary, 20, 1000) || !learningText(v.search, 30, 500)) return false
  if (v.outcome === 'no-material-learning')
    return v.disposition === 'no-proposal' && learningText(v.rationale, 40, 800)
  const proposalValid = v.disposition === 'no-proposal' ||
    (/^[a-z0-9][a-z0-9-]{2,100}$/.test(v.mechanism ?? '') && learningText(v.proposal, 10, 300))
  return proposalValid && causeStatuses.includes(v.causeStatus) &&
    learningText(v.observation, 30, 1000) && learningText(v.cause, 20, 800) &&
    learningText(v.controlGap, 20, 800) && learningText(v.action, 20, 800) &&
    learningText(v.prevention, 20, 800) && verificationStatuses.includes(v.verificationStatus) &&
    learningText(v.verification, 20, 1000) &&
    (v.outcome !== 'prevention-verified' || v.verificationStatus === 'verified')
}
export function learningCheckpointVersion(body) {
  try {
    const value = readSlot(body).value
    return value && typeof value === 'object' && !Array.isArray(value) ? digest(value) : null
  } catch { return null }
}
function currentLearningCheckpointVersion(s) {
  try {
    const value = readSlot(s.body).value
    const currentReviews = reviewState(s)
    return validInput(value) && value.phase === 'final' && value.head === s.head && value.base === s.base &&
      value.evidenceVersion === evidenceVersion(s) && Array.isArray(currentReviews) &&
      Array.isArray(value.reviewReceiptVersions) &&
      JSON.stringify(value.reviewReceiptVersions) === JSON.stringify(currentReviews)
      ? learningCheckpointVersion(s.body) : null
  } catch { return null }
}
export function currentFinalLearningCheckpoint(s) {
  try {
    const version = currentLearningCheckpointVersion(s)
    return version ? { version, value: readSlot(s.body).value } : null
  } catch { return null }
}
export function reviewStateReceiptVersions(s) { return reviewState(s) }
export function currentReviewReport(s) {
  const target = REPO + ' PR #' + s.pr
  // Keep all trusted Review-shaped comments until their request identity is
  // compared. Filtering on HEAD first used to silently ignore an agent reply
  // that answered the active task but reported the wrong HEAD/base.
  const rows = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && reportLike(c))
    .map(c => ({ c, r: report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c) }))
    .sort((a, b) => Date.parse(timestamp(b.c)) - Date.parse(timestamp(a.c)))

  // A different request key is historical evidence. It cannot freeze a new
  // feedback/HEAD cycle. A report carrying the active key must, however,
  // match the exact PR/HEAD/base or it is explicitly INVALID.
  const requestKey = qualityRequestKey(s, 'review')
  if (!hasQualityRequest(s, 'review', requestKey)) return null
  const requestPublishedAt = (s.comments ?? [])
    .filter(comment => {
      const meta = parseQualityRequestComment(comment)
      return meta?.stage === 'review' && meta.requestKey === requestKey
    })
    .map(comment => Date.parse(timestamp(comment))).filter(Number.isFinite)
    .sort((a, b) => b - a)[0] ?? null
  const matchingRows = rows.filter(({ c }) => {
    // Use GitHub's server-assigned chronology for both comments. The task
    // marker's issuedAt is retained as provenance but is not a cross-clock
    // ordering primitive.
    const postedAt = Date.parse(timestamp(c))
    return requestPublishedAt !== null && Number.isFinite(postedAt) && postedAt >= requestPublishedAt
  })
  if (!matchingRows.length) return null
  const { c, r } = matchingRows[0]
  if (!r) return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: false,
    reason: 'A report for the current Review request exists but does not satisfy the required schema.' }
  if (r.target !== target || r.HEAD_SHA !== s.head || r.base_SHA !== s.base)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The report answered the current Review request but its target, HEAD or base does not match the live PR revision.' }
  if (r.request_key !== requestKey)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The report request_key does not match the active Review task.' }
  if (r.verdict === 'PASS' && !reviewStateResult(s).diagnostics.valid)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The Review PASS does not currently satisfy all report, feedback, finding-ledger and exact-revision checks.' }
  return { ...r, commentId: c.id, updatedAt: timestamp(c), validSchema: true }
}
export function currentGapReport(s) {
  const target = REPO + ' PR #' + s.pr
  const rows = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trustedAuditAuthor(c) && gapLike(c))
    .map(c => ({ c, r: gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
      gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c) }))
    .sort((a, b) => Date.parse(timestamp(b.c)) - Date.parse(timestamp(a.c)))

  // A new CI/checkpoint or feedback identity gets a new request. Old receipts
  // remain immutable history, while an answer to the active request must match
  // the exact PR/HEAD/base or be reported as INVALID (not silently ignored).
  const requestKey = qualityRequestKey(s, 'gap')
  if (!hasQualityRequest(s, 'gap', requestKey)) return null
  const requestPublishedAt = (s.comments ?? [])
    .filter(comment => {
      const meta = parseQualityRequestComment(comment)
      return meta?.stage === 'gap' && meta.requestKey === requestKey
    })
    .map(comment => Date.parse(timestamp(comment))).filter(Number.isFinite)
    .sort((a, b) => b - a)[0] ?? null
  const matchingRows = rows.filter(({ c }) => {
    // Editing a report created before the active task does not answer it.
    // Compare GitHub server timestamps, not the runner clock embedded in meta.
    const postedAt = Date.parse(timestamp(c))
    return requestPublishedAt !== null && Number.isFinite(postedAt) && postedAt >= requestPublishedAt
  })
  if (!matchingRows.length) return null
  const { c, r } = matchingRows[0]
  if (!r) return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: false,
    reason: 'A report for the current GAP request exists but does not satisfy the required schema.' }
  if (r.target !== target || r.HEAD_SHA !== s.head || r.base_SHA !== s.base)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The report answered the current GAP request but its target, HEAD or base does not match the live PR revision.' }
  if (r.request_key !== requestKey)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The report request_key does not match the active GAP task.' }
  if (r.verdict === 'GAP PASS' && !gapStateResult(s).diagnostics.valid)
    return { verdict: 'INVALID', commentId: c.id, updatedAt: timestamp(c), validSchema: true,
      reason: 'The GAP PASS does not currently satisfy all report, feedback, learning, CI, finding-ledger and exact-revision checks.' }
  return { ...r, commentId: c.id, updatedAt: timestamp(c), validSchema: true }
}
export function qualityAssessmentFromAuditReports(s) {
  const inventory = feedbackInventory(s)
  const review = reviewStateResult(s)
  const gap = gapStateResult(s)
  const candidates = [
    ...(review.diagnostics.valid ? review.passes : []),
    ...(gap.diagnostics.valid ? gap.passes : [])
  ].sort((a, b) => Date.parse(createdTimestamp(b.c)) - Date.parse(createdTimestamp(a.c)))
  const sourceItems = new Map(feedbackSourceInventory(s).items.map(x => [x.key, x]))
  const dispositions = []
  for (const item of inventory.items) {
    if (item.automaticDisposition) continue
    const source = sourceItems.get(item.key)
    if (!source) return null
    const matches = candidates.map(({ r }) =>
      r.feedbackDispositions.find(x => x.key === source.key && x.version === source.version)
    ).filter(Boolean)
    if (!matches.length) return null
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.issue ?? null, x.owner ?? null
    ])))
    if (signatures.size !== 1) return null
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') return null
    dispositions.push({ key: item.key, version: item.version, status: chosen.status, evidence: chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue: chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner: chosen.owner }) })
  }
  return { pr: inventory.pr, head: inventory.head, base: inventory.base, main: inventory.main,
    feedbackVersion: inventory.feedbackVersion, mode: 'normal', dispositions }
}
export function buildQualityRequestComment(s, stage, previousRequest = null) {
  if (!['review', 'gap'].includes(stage)) throw Error('Unknown quality request stage')
  const source = feedbackSourceInventory(s)
  const requestKey = qualityRequestKey(s, stage)
  const sameRequest = previousRequest?.stage === stage && previousRequest?.requestKey === requestKey
  const existingReport = (s.comments ?? [])
    .filter(c => trustedAuditAuthor(c) && (stage === 'review' ? reportLike(c) : gapLike(c)))
    .sort((a, b) => Date.parse(timestamp(b)) - Date.parse(timestamp(a)))[0] ?? null
  const auditReceipts = [...(previousRequest?.auditReceipts ?? [])]
  const activeReceipts = {
    review:previousRequest?.activeReceipts?.review ?? null,
    gap:previousRequest?.activeReceipts?.gap ?? null
  }
  const previousActive = activeReceipts[stage]
  const currentActive = existingReport ? compactAuditReceipt(existingReport, stage) : null
  if (previousActive && (!currentActive || previousActive.version !== currentActive.version)) {
    if (!auditReceipts.some(receipt => receipt.version === previousActive.version))
      auditReceipts.push(previousActive)
  }
  activeReceipts[stage] = currentActive
  const uniqueReceipts = [...new Map(auditReceipts.map(receipt => [receipt.version, receipt])).values()]
  if (uniqueReceipts.length > 512) throw Error('PR audit history reached the safe 512-receipt limit; preserving history and refusing to overwrite it')
  const reportCommentId = existingReport?.id ?? null
  const auditLedger = encodeAuditLedger(uniqueReceipts, activeReceipts)
  const meta = {
    schema: QUALITY_REQUEST_SCHEMA, stage, pr: s.pr, head: s.head, base: s.base,
    requestKey, feedbackVersion: source.feedbackVersion,
    feedbackItems: source.items.map(({ key, version }) => ({ key, version })),
    reportCommentId, auditLedger,
    ...(stage === 'review' ? { reviewFingerprint: reviewDiffFingerprint(s) } : {
      ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
      learningCheckpointVersion: currentFinalLearningCheckpoint(s)?.version ?? 'NONE' }),
    attempt: sameRequest ? previousRequest.attempt : 1,
    issuedAt: sameRequest ? previousRequest.issuedAt : new Date().toISOString()
  }
  const reviewTask = stage === 'review'
  const title = reviewTask ? 'Independent PR Review' : 'Independent GAP Audit'
  const skill = reviewTask ? '.agents/skills/independent-pr-review/SKILL.md' : '.agents/skills/task-completion-audit/SKILL.md'
  const schema = reviewTask ? 'REVIEW-PROVENANCE-v3' : 'TASK-GAP-AUDIT-v4'
  const instructions = reviewTask
    ? 'Inspect the exact PR diff, relevant consumers, tests, security boundaries and all feedback records.'
    : 'Independently verify that the work and every applicable requirement are actually complete.'
  const reportAuthor = existingReport?.user?.login ?? null
  const reportInstruction = reportCommentId
    ? 'Update your previous report in place by PATCHing PR conversation comment #' + reportCommentId +
      (reportAuthor ? ' (current author: ' + reportAuthor + ')' : '') +
      '. The same GitHub identity that authored it must edit it. Preserve the same comment ID; replace its complete body with the new exact-request report. Do not create another report comment. If you cannot edit it, stop and report the permission/identity blocker; never create a duplicate.'
    : 'No prior report comment exists for this stage. Create exactly one PR conversation report comment. Every later run must edit that same comment rather than creating another.'
  return [
    '## Automated quality handoff — ' + title,
    '',
    'This task is carried by the single persistent PR Quality status comment. It is not a separate request comment and does not invoke an agent API.',
    'No workflow dispatch or manual gate command is required. When the report comment is created/edited, GitHub events automatically re-evaluate the exact live PR and move the state machine forward.',
    '',
    '**Read the required skill:** `' + skill + '`',
    '**Required report schema:** `' + schema + '`',
    '**PR:** #' + s.pr,
    '**HEAD:** `' + s.head + '`',
    '**Base:** `' + s.base + '`',
    '**Feedback version:** `' + source.feedbackVersion + '`',
    ...(reviewTask ? ['**Review fingerprint:** `' + meta.reviewFingerprint + '`'] : [
      '**CI evidence fingerprint:** `' + meta.ciEvidenceFingerprint + '`',
      '**Learning checkpoint version:** `' + meta.learningCheckpointVersion + '`' ]),
    '**Request key (copy exactly into `request_key`):** `' + requestKey + '`',
    '**Existing report comment:** ' + (reportCommentId ? '#' + reportCommentId : 'none — create the first report comment'),
    '', instructions,
    '', reportInstruction,
    '',
    'The report must bind this exact request key, PR HEAD/base and feedback version. Include a complete `feedback_dispositions` list for every item in the request inventory, with matching `key` and `version`. Preserve all required finding-registry and evidence fields from the skill.',
    '',
    '**Feedback inventory for this request:**',
    '```json', JSON.stringify(meta.feedbackItems, null, 2), '```',
    '',
    'The report is the only reviewer/auditor action required at this stage. Do not dispatch workflows, alter check-runs, edit the status comment, or perform code changes.',
    '',
    QUALITY_REQUEST_MARKER + JSON.stringify(meta) + ' -->'
  ].join('\n')
}

export function evidenceVersion(s) {
  // Audit receipts and orchestration comments are validated by their own
  // immutable ledgers. Excluding them avoids a self-referential learning hash.
  // The exact successful REVIEW receipt versions are stored separately in the
  // learning record and checked again when the record is consumed by GAP.
  return digest({ head: s.head, base: s.base, body: readSlot(s.body).prefix.trimEnd(),
    comments: s.comments.filter(c => !reportLike(c) && !gapLike(c) &&
      !presentationOnlyStatusComment(c) && !trigger(c)).map(version).sort(),
    threads: s.threads, reviews: s.reviews, inline: s.inline,
    submitted: s.submitted.filter(c => !reportLike(c) && !gapLike(c)),
    // Ready-for-review is an operational transition, not new engineering evidence.
    timeline: triggerEvents(s).filter(event => event.event !== 'ready_for_review'),
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci) })
}
// Feedback identity for GAP binding: everything feedbackInventory sees, minus
// the GAP reports themselves and events caused solely by posting them, and
// minus CI progress (already absent from feedbackInventory). Source identity
// (head/base) is bound separately by the target fields, so a main advance
// alone does not change this fingerprint. Semantic main/base identity changes
// still invalidate via HEAD/base equality and final GAP re-evaluation.
export function gapFeedbackVersion(s) {
  try { return feedbackSourceInventory(s).feedbackVersion } catch { return null }
}
export function reviewFeedbackVersion(s) {
  try { return feedbackSourceInventory(s).feedbackVersion } catch { return null }
}
// Deterministic fingerprint over the actual settled CI evidence identities:
// exact HEAD, the live ruleset required contexts, check-run IDs/apps/head
// SHAs, workflow run IDs/paths/events/attempts, target job identity parsed
// from each Actions check's details URL, the planner artifact's schema and
// per-check dispositions (including REUSED proof identity), and the GAP
// gate's independent REUSED re-verification. Pending, failed, cancelled or
// unknown checks never count as verified evidence; when CI is unsettled this
// returns a fingerprint of the unsettled state, which no settled GAP report
// can match because ciSettled() is separately required.
const CONTEXT_TO_KEY = new Map(REQUIRED_CHECKS.map(r => [r.context, r.key]))
const ADVISORY_PROVIDER_CONTEXTS = new Set(ADVISORY_PROVIDER_CHECKS.map(r => r.context))
export function parseActionsJob(detailsUrl) {
  const m = typeof detailsUrl === 'string'
    ? detailsUrl.match(/\/actions\/runs\/(\d+)\/job\/(\d+)\/?(?:[?#].*)?$/) : null
  return m ? { runId: Number(m[1]), jobId: Number(m[2]) } : { runId: null, jobId: null }
}
function planEvidence(ci) {
  if (!ci?.plan || typeof ci.plan !== 'object') return null
  const jobs = Object.entries(ci.plan.jobs ?? {}).map(([key, j]) => ({
    key, context: j?.context ?? null, decision: j?.decision ?? null, reason: j?.reason ?? null,
    fingerprint: j?.fingerprint ?? null, proofRunId: j?.proofRunId ?? null,
    proofAttempt: j?.proofAttempt ?? null, proofWorkflowId: j?.proofWorkflowId ?? null,
    proofWorkflowPath: j?.proofWorkflowPath ?? null, proofHeadSha: j?.proofHeadSha ?? null,
    proofJobId: j?.proofJobId ?? null,
    proofJobName: j?.proofJobName ?? null, proofCheckRunId: j?.proofCheckRunId ?? null
  })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { schema: ci.plan.schema ?? null, pr: ci.plan.pr ?? null, headSha: ci.plan.headSha ?? null,
    baseSha: ci.plan.baseSha ?? null, mainSha: ci.plan.mainSha ?? null,
    mergeTreeId: ci.plan.mergeTreeId ?? null, mode: ci.plan.mode ?? null,
    reason: ci.plan.reason ?? null, jobs }
}
function proofVerificationsFingerprint(ci) {
  if (!ci?.proofVerifications || typeof ci.proofVerifications !== 'object') return null
  return Object.entries(ci.proofVerifications).map(([context, v]) => ({
    context, verified: v?.verified === true, runId: v?.runId ?? null,
    attempt: v?.attempt ?? null, workflowId: v?.workflowId ?? null,
    workflowPath: v?.workflowPath ?? null, headSha: v?.headSha ?? null, jobId: v?.jobId ?? null,
    jobName: v?.jobName ?? null, checkRunId: v?.checkRunId ?? null,
    status: v?.status ?? null, conclusion: v?.conclusion ?? null
  })).sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 : 0))
}
export function ciEvidenceFingerprint(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return null
  const checks = latestBy(ci.checks.filter(x => x.name !== PR_FEEDBACK_GATE_CONTEXT &&
    x.name !== PR_QUALITY_ORCHESTRATOR_CONTEXT && !ADVISORY_PROVIDER_CONTEXTS.has(x.name)),
    x => x.app + ':' + x.name, x => x.started)
    .map(x => ({ id: x.id ?? null, app: x.app ?? null, appSlug: x.appSlug ?? null, name: x.name,
      externalId: x.externalId ?? null, checkSuiteId: x.checkSuiteId ?? null,
      headSha: x.headSha ?? null, status: x.status, conclusion: x.conclusion ?? null,
      job: parseActionsJob(x.detailsUrl) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id))
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
    .map(x => ({ id: x.id ?? null, workflow: x.workflow, workflowPath: x.workflowPath ?? null,
      workflowName: x.workflowName ?? null, event: x.event ?? null, headSha: x.headSha ?? null,
      attempt: x.attempt, status: x.status, conclusion: x.conclusion ?? null }))
    .sort((a, b) => a.workflow - b.workflow || a.id - b.id)
  // The App's freshness status is a derived gate result, not independent CI evidence.
  // Excluding it prevents pending -> success from changing the fingerprint it gates.
  const statuses = [...ci.statuses].filter(x => x.context !== PR_GATE_FRESHNESS_CONTEXT &&
    !ADVISORY_PROVIDER_CONTEXTS.has(x.context))
    .map(x => ({ id: x.id ?? null, context: x.context, state: x.state }))
    .sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 : a.id - b.id))
  const requiredContexts = Array.isArray(ci.requiredContexts) ? [...ci.requiredContexts].sort() : null
  const requiredCheckPublishers = Array.isArray(ci.requiredCheckPublishers)
    ? [...ci.requiredCheckPublishers].map(x => ({ context: x.context, integration_id: x.integration_id ?? null }))
      .sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 :
        (a.integration_id ?? 0) - (b.integration_id ?? 0)))
    : null
  return digest({ pr: ci.pr ?? null, headSha: ci.headSha ?? null, mergeTreeId: ci.mergeTreeId ?? null,
    requiredContexts, requiredCheckPublishers, checks, runs, statuses, plan: planEvidence(ci),
    proofVerifications: proofVerificationsFingerprint(ci) })
}
export function normalizeRequiredStatusChecks(ruleSets) {
  if (!Array.isArray(ruleSets)) return null
  const required = []
  for (const set of ruleSets) {
    for (const rule of set?.rules ?? []) {
      if (rule.type !== 'required_status_checks') continue
      for (const check of rule.parameters?.required_status_checks ?? []) {
        if (!nonempty(check.context)) continue
        const integration_id = check.integration_id ?? null
        if (integration_id !== null && (!Number.isSafeInteger(integration_id) || integration_id < 1)) return null
        required.push({ context: check.context, integration_id })
      }
    }
  }
  if (!required.length) return null
  const unique = new Map()
  for (const item of required) unique.set(JSON.stringify([item.context, item.integration_id]), item)
  const requiredCheckPublishers = [...unique.values()].sort((a, b) =>
    (a.context < b.context ? -1 : a.context > b.context ? 1 :
      (a.integration_id ?? 0) - (b.integration_id ?? 0)))
  return {
    contexts: [...new Set(requiredCheckPublishers.map(x => x.context))].sort(),
    requiredCheckPublishers
  }
}

function validPlan(ci) {
  const p = ci.plan
  return !!p && typeof p === 'object' && p.schema === 'CI-IMPACT-PLAN-v1' &&
    p.repository === REPO && p.pr === ci.pr && p.headSha === ci.headSha &&
    sha(p.baseSha) && sha(p.mergeTreeId) &&
    (!ci.mergeTreeId || p.mergeTreeId === ci.mergeTreeId) &&
    !!p.jobs && typeof p.jobs === 'object' && !Array.isArray(p.jobs)
}
function proofIdentityComplete(job, context) {
  return !!job && Number.isSafeInteger(Number(job.proofRunId)) && Number(job.proofRunId) >= 1 &&
    Number.isSafeInteger(job.proofAttempt) && job.proofAttempt >= 1 &&
    job.proofWorkflowId === FOUNDATION_WORKFLOW_ID &&
    job.proofWorkflowPath === FOUNDATION_WORKFLOW_PATH &&
    sha(job.proofHeadSha) &&
    job.proofJobName === TARGET_JOB_NAME_BY_KEY[CONTEXT_TO_KEY.get(context)] &&
    Number.isSafeInteger(job.proofJobId) && job.proofJobId >= 1 &&
    Number.isSafeInteger(job.proofCheckRunId) && job.proofCheckRunId >= 1 &&
    typeof job.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(job.fingerprint)
}
function proofVerified(ci, context, job) {
  const v = ci.proofVerifications?.[context]
  return !!v && v.verified === true && String(v.runId) === String(job.proofRunId) &&
    v.attempt === job.proofAttempt && v.workflowId === job.proofWorkflowId &&
    v.workflowPath === job.proofWorkflowPath && v.headSha === job.proofHeadSha &&
    v.jobId === job.proofJobId &&
    v.jobName === job.proofJobName && v.checkRunId === job.proofCheckRunId &&
    v.status === 'completed' && v.conclusion === 'success'
}
export function analysisContext(s) {
  return {
    head: s.head,
    base: s.base,
    evidenceVersion: evidenceVersion(s),
    // Review receipts stay out of evidenceVersion to avoid a self-referential
    // hash; bind their exact immutable versions separately.
    reviewReceiptVersions: reviewState(s) ?? []
  }
}
export function snapshotTarget(s) {
  return {
    pr: s.pr,
    head: s.head,
    base: s.base,
    baseRef: s.baseRef,
    main: s.main,
    behind: s.behind,
    state: s.state,
    mergeable: s.mergeable,
    draft: s.draft
  }
}
export function snapshotPayload(s, inventory = feedbackInventory(s)) {
  // Keep one canonical live feedback version beside the evidence snapshot.
  // Foundation and owner-dispatched consumers pair this with pre-resume.json;
  // both must describe the same PR/HEAD/base and feedback inventory.
  // Parse review reports once and reuse the exact result for gate status and
  // diagnostics; a second parse over the same immutable snapshot adds no proof.
  const reviewEvidence = reviewStateResult(s)
  const evaluation = evaluateWithReviewEvidence(s, {}, reviewEvidence)
  return {
    pr: s.pr, head: s.head, base: s.base, baseRef: s.baseRef,
    main: s.main, behind: s.behind, state: s.state, mergeable: s.mergeable, draft: s.draft,
    evidenceVersion: evidenceVersion(s),
    feedbackVersion: inventory.feedbackVersion,
    gapFeedbackVersion: gapFeedbackVersion(s),
    learningCheckpointVersion: learningCheckpointVersion(s.body) ?? 'NONE',
    ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
    reviewFingerprint: reviewDiffFingerprint(s),
    reviewDiffFileCount: s.prFiles.length,
    reviewDiagnostics: reviewEvidence.diagnostics,
    gapDiagnostics: gapStateDiagnostics(s),
    ci: s.ci, reports: evaluation.reports, failures: evaluation.failures
  }
}

// Capture snapshot and feedback inventory from one immutable in-memory read.
// Prefer this paired command over separate snapshot/pre-resume invocations.
export function snapshotEvidencePair(s) {
  const inventory = feedbackInventory(s)
  const snapshot = snapshotPayload(s, inventory)
  if (snapshot.feedbackVersion !== inventory.feedbackVersion)
    throw Error('Snapshot and feedback inventory diverged')
  return { snapshot, inventory }
}
function latestBy(items, key, when) {
  const result = new Map()
  for (const item of [...items].sort((a,b) => Date.parse(when(a)) - Date.parse(when(b)) || a.id - b.id)) result.set(key(item), item)
  return [...result.values()]
}
export function ciSettled(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return false
  const evidenceChecks = ci.checks.filter(x => x.name !== PR_FEEDBACK_GATE_CONTEXT &&
    x.name !== PR_QUALITY_ORCHESTRATOR_CONTEXT && !ADVISORY_PROVIDER_CONTEXTS.has(x.name))
  const evidenceStatuses = ci.statuses.filter(x => !ADVISORY_PROVIDER_CONTEXTS.has(x.context))
  if (evidenceChecks.some(x => !Number.isSafeInteger(x.app) || !nonempty(x.name) || !time(x.started)) ||
      ci.runs.some(x => !Number.isSafeInteger(x.workflow) || !Number.isSafeInteger(x.attempt) || !time(x.updated)) ||
      evidenceStatuses.some(x => !nonempty(x.context) || !time(x.updated))) return false
  // GAP evidence must be reconstructable for this exact PR/HEAD: live ruleset
  // required contexts and the trusted planner artifact are mandatory. Missing
  // or malformed planner/proof evidence fails closed.
  if (!Number.isSafeInteger(ci.pr) || ci.pr < 1 || !sha(ci.headSha)) return false
  if (!Array.isArray(ci.requiredContexts) || !ci.requiredContexts.length ||
      ci.requiredContexts.some(c => !nonempty(c)) ||
      new Set(ci.requiredContexts).size !== ci.requiredContexts.length) return false
  // The observed live ruleset must match the repository-owned catalog exactly;
  // the planner catalog and Codecov evidence are deliberately separate lists.
  const observedRulesetContexts = ci.requiredContexts.filter(context => context !== PR_GATE_FRESHNESS_CONTEXT)
  if (JSON.stringify([...observedRulesetContexts].sort()) !== JSON.stringify([...RULESET_REQUIRED_CONTEXTS].sort())) return false
  const freshnessRequired = ci.requiredContexts.includes(PR_GATE_FRESHNESS_CONTEXT)
  if (!Array.isArray(ci.requiredCheckPublishers) || !ci.requiredCheckPublishers.length) return false
  const publisherPairs = new Set()
  for (const requirement of ci.requiredCheckPublishers) {
    if (!requirement || !nonempty(requirement.context) || !ci.requiredContexts.includes(requirement.context) ||
        !(requirement.integration_id === null ||
          (Number.isSafeInteger(requirement.integration_id) && requirement.integration_id > 0))) return false
    const pair = JSON.stringify([requirement.context, requirement.integration_id])
    if (publisherPairs.has(pair)) return false
    publisherPairs.add(pair)
  }
  if (ci.requiredCheckPublishers.length !== RULESET_REQUIRED_CHECKS.length + (freshnessRequired ? 1 : 0)) return false
  for (const expected of RULESET_REQUIRED_CHECKS) {
    if (!ci.requiredCheckPublishers.some(x => x.context === expected.context &&
        x.integration_id === expected.integrationId)) return false
  }
  if (freshnessRequired && !ci.requiredCheckPublishers.some(x =>
      x.context === PR_GATE_FRESHNESS_CONTEXT && x.integration_id === Number(process.env.PR_GATE_APP_ID))) return false
  if (!validPlan(ci)) return false
  const duplicateIds = items => {
    const ids = items.map(x => x.id).filter(Number.isSafeInteger)
    return new Set(ids).size !== ids.length
  }
  if (duplicateIds(evidenceChecks) || duplicateIds(ci.runs) || duplicateIds(evidenceStatuses)) return false
  // A newer successful run cannot prove that a separate active run is superseded.
  if ([...evidenceChecks, ...ci.runs].some(x => x.status !== 'completed')) return false
  const checks = latestBy(evidenceChecks, x => x.app + ':' + x.name, x => x.started)
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
  const statuses = latestBy(evidenceStatuses.filter(x => x.context !== PR_GATE_FRESHNESS_CONTEXT), x => x.context, x => x.updated)
  if (!statuses.every(x => x.state === 'success')) return false
  if (runs.some(x => x.headSha !== ci.headSha)) return false
  if (!checks.some(x => x.conclusion === 'success') || !runs.some(x => x.conclusion === 'success')) return false
  // Global guard (preserved): no latest check/run may have failed, cancelled
  // or otherwise concluded non-successfully, required or not. Skipped/neutral
  // conclusions additionally need the per-required-context justification below.
  if (![...checks, ...runs].every(x => ['success', 'skipped', 'neutral'].includes(x.conclusion))) return false
  // Every live-ruleset required context needs latest check evidence on this
  // exact head SHA. Success is executed evidence. Skipped/neutral settles
  // only with a matching planner NOT_APPLICABLE decision or a REUSED proof
  // whose identity the gate independently re-verified against the Actions
  // run/job API; any other skipped required check blocks GAP.
  for (const requirement of ci.requiredCheckPublishers) {
    const context = requirement.context
    if (context === PR_GATE_FRESHNESS_CONTEXT) {
      const expectedAppId = Number(process.env.PR_GATE_APP_ID)
      const expectedAppSlug = process.env.PR_GATE_APP_SLUG
      const latestFreshness = latestBy(
        ci.statuses.filter(x => x.context === PR_GATE_FRESHNESS_CONTEXT),
        x => x.context, x => x.updated
      )[0]
      if (!Number.isSafeInteger(expectedAppId) || expectedAppId < 1 ||
          requirement.integration_id !== expectedAppId ||
          typeof expectedAppSlug !== 'string' || !expectedAppSlug ||
          latestFreshness?.state !== 'pending' ||
          latestFreshness.creatorType !== 'Bot' ||
          latestFreshness.creatorLogin !== expectedAppSlug + '[bot]') return false
      continue
    }
    if (context === PR_FEEDBACK_GATE_CONTEXT) {
      if (requirement.integration_id !== PR_FEEDBACK_GATE_APP_ID) return false
      continue
    }
    const key = CONTEXT_TO_KEY.get(context)
    if (!key) return false
    const job = ci.plan.jobs[key]
    if (!job || job.context !== context) return false
    const check = checks.find(x => x.name === context && x.headSha === ci.headSha &&
      (requirement.integration_id === null || x.app === requirement.integration_id))
    if (!check || check.headSha !== ci.headSha) return false
    if (check.conclusion === 'success') continue
    if (check.conclusion === 'skipped' || check.conclusion === 'neutral') {
      if (job.decision === 'NOT_APPLICABLE') continue
      if (job.decision === 'REUSED' && proofIdentityComplete(job, context) && proofVerified(ci, context, job)) continue
      return false
    }
    return false
  }
  // Native acceptance checks remain blocking. Optional providers such as
  // Codecov are excluded from this required catalogue and CI fingerprint.
  for (const required of COVERAGE_REQUIRED_CHECKS) {
    const check = checks.find(x => x.name === required.context && x.headSha === ci.headSha &&
      (required.integrationId === null || x.app === required.integrationId))
    if (!check || check.status !== 'completed') return false
    if (check.conclusion === 'success') continue
    // Non-Codecov checks may be safely skipped only with the same planner
    // justification and independently verified REUSED proof as other jobs.
    if (check.conclusion !== 'skipped' && check.conclusion !== 'neutral') return false
    if (required.context === 'codecov/patch') return false
    const key = CONTEXT_TO_KEY.get(required.context)
    const job = key ? ci.plan.jobs[key] : null
    if (!job || job.context !== required.context) return false
    if (job.decision === 'NOT_APPLICABLE') continue
    if (job.decision === 'REUSED' && proofIdentityComplete(job, required.context) &&
        proofVerified(ci, required.context, job)) continue
    return false
  }
  return true
}
export function readSlot(body) {
  if (typeof body !== 'string') throw Error('Missing PR body')
  const count = marker => body.split(marker).length - 1
  if (!count(START) && !count(END)) return { prefix: body, value: null }
  if (count(START) !== 1 || count(END) !== 1 || !body.trimEnd().endsWith(END)) throw Error('Ambiguous learning slot')
  const start = body.indexOf(START), finish = body.indexOf(END)
  if (finish <= start) throw Error('Malformed learning slot')
  return { prefix: body.slice(0, start).trimEnd(), value: JSON.parse(body.slice(start + START.length, finish)) }
}
export function writeSlot(body, value) {
  const { prefix } = readSlot(body)
  const result = prefix.trimEnd() + '\n\n' + START + '\n' + JSON.stringify(value, null, 2) + '\n' + END
  readSlot(result)
  return result
}
// A narrow low-risk exception for explanatory, user-facing Markdown only.
// The planner's complete docs-only decision and exact PR/HEAD/base binding are
// required, then paths are independently constrained to approved content areas.
// AGENTS.md, skills, ADR/policy, CI, engineering, operations and unknown docs
// are deliberately excluded from the lightweight path.
export function isLowRiskDocumentationChange(s) {
  const plan = s?.ci?.plan
  const files = s?.prFiles
  if (!plan || plan.docsOnly !== true || plan.mode !== 'impact-scoped' || plan.reason !== 'strict_docs_only' ||
      plan.pr !== s.pr || plan.headSha !== s.head || plan.baseSha !== s.base ||
      plan.mainSha !== s.main || !Array.isArray(files) || files.length === 0 ||
      !Array.isArray(plan.changedFiles) || plan.changedFiles.length !== files.length) return false

  const names = []
  for (const file of files) {
    if (!file || !['added', 'modified'].includes(file.status) ||
        file.previous_filename != null || typeof file.filename !== 'string') return false
    const path = file.filename
    const approved = path === 'README.md' ||
      ['docs/help/', 'docs/product/', 'docs/user-guides/', 'docs/tutorials/']
        .some(prefix => path.startsWith(prefix) && path.endsWith('.md'))
    if (!approved) return false
    names.push(path)
  }
  if (new Set(names).size !== names.length) return false
  const actual = [...names].sort()
  const planned = [...plan.changedFiles].sort()
  return actual.every((name, index) => name === planned[index])
}

const SHARED_SENSITIVE_MAIN_DELTA_RE = /^(package\.json|bun\.lock|bun\.lockb|tsconfig.*\.json|\.github\/workflows\/|quality\/automation\/|quality\/ci\/|AGENTS\.md$)/

/**
 * IMMUTABLE POLICY (Product Owner decision — 2026-12-26):
 * PR-READY-06 MUST allow a PR that is behind `main` to pass without forcing
 * a rebase/update-branch + full CI re-run WHEN:
 *   1. PR state is OPEN, baseRef is 'main', mergeable is 'MERGEABLE',
 *   2. Exact file list of `main` delta (base...main) is known and complete,
 *   3. Zero overlap between PR files and `main` delta files, AND
 *   4. No shared root/config/lockfile/workflow/governance file was modified on `main`.
 * Do NOT revert this back to strict `s.base === s.main && s.behind === 0`.
 */
export function prReady06Ok(s) {
  if (!sha(s.head) || !sha(s.base) || s.baseRef !== 'main' || s.state !== 'OPEN') return false
  if (s.base === s.main && s.behind === 0) return true
  if (s.mergeable !== 'MERGEABLE') return false
  if (!Array.isArray(s.prFiles) || !Array.isArray(s.mainDeltaFiles)) return false
  const prPaths = new Set()
  for (const f of s.prFiles) {
    if (typeof f === 'string' && f) prPaths.add(f)
    else if (f && typeof f === 'object') {
      if (typeof f.filename === 'string' && f.filename) prPaths.add(f.filename)
      if (typeof f.previous_filename === 'string' && f.previous_filename) prPaths.add(f.previous_filename)
    }
  }
  if (prPaths.size === 0 && s.prFiles.length > 0) return false
  for (const raw of s.mainDeltaFiles) {
    const file = typeof raw === 'string' ? raw : raw?.filename
    if (!file || typeof file !== 'string') return false
    if (SHARED_SENSITIVE_MAIN_DELTA_RE.test(file)) return false
    if (prPaths.has(file)) return false
    if (raw && typeof raw === 'object' && typeof raw.previous_filename === 'string' && raw.previous_filename) {
      if (SHARED_SENSITIVE_MAIN_DELTA_RE.test(raw.previous_filename)) return false
      if (prPaths.has(raw.previous_filename)) return false
    }
  }
  return true
}

function evaluateWithReviewEvidence(s, { requireLearning = true, requireReview = true, requireGap = true } = {}, reviewEvidence = null) {
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  fail(Array.isArray(s.threads) && s.threads.every(t => t.isResolved === true), 'PR-READY-01')
  fail(s.reviewDecision !== 'CHANGES_REQUESTED' &&
    Array.isArray(s.reviews) && s.reviews.every(r =>
      nonempty(r?.id) && time(r?.submittedAt) &&
      ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r.state)), 'PR-READY-02')
  const reports = requireReview ? (reviewEvidence ?? reviewStateResult(s)).versions : null
  fail(!requireReview || !!reports, 'PR-READY-03')
  fail(s.draft === false, 'PR-READY-04')
  fail(s.mergeable === 'MERGEABLE', 'PR-READY-05')
  fail(prReady06Ok(s), 'PR-READY-06')
  // PR-READY-07 (Codex) intentionally removed: Codex is optional feedback.
  // Its comments, when present, are ordinary trusted/untrusted feedback in the
  // inventory below; absence or a usage-limit failure never blocks merge.
  const lightweightDocs = isLowRiskDocumentationChange(s)
  const gap = !requireGap || lightweightDocs ? null : gapState(s)
  fail(!requireGap || lightweightDocs || !!gap, 'PR-GAP-01')
  if (requireLearning && !lightweightDocs) {
    let v
    try { v = readSlot(s.body).value } catch { /* malformed slot blocks */ }
    const currentReviewReceipts = reviewState(s)
    fail(validInput(v) && v.phase === 'final' && v.head === s.head && v.base === s.base &&
      v.evidenceVersion === evidenceVersion(s) && !!reports &&
      Array.isArray(currentReviewReceipts) && Array.isArray(v.reviewReceiptVersions) &&
      JSON.stringify(v.reviewReceiptVersions) === JSON.stringify(currentReviewReceipts) &&
      ciSettled(s.ci), 'PR-READY-08')
  }
  return { failures, reports, gapReports: gap }
}
export function evaluate(s, options = {}) {
  return evaluateWithReviewEvidence(s, options)
}
// Bind the Lead's semantic assessment to every observable feedback record, not just resolved threads.
// Keep this distinct from the final learning fingerprint: CI progress alone is not new feedback.
export function feedbackInventory(s, options = {}) {
  if (!Number.isSafeInteger(s.pr) || s.pr < 1 || !sha(s.head) || !sha(s.base) ||
      !sha(s.main) || typeof s.draft !== 'boolean' ||
      ![s.comments, s.inline, s.submitted, s.threads, s.reviews, s.timeline, s.reactions].every(Array.isArray))
    throw Error('Incomplete PR feedback metadata')
  const items = []
  const keys = new Set()
  const sourceInventory = feedbackSourceInventory(s)
  // Valid receipt state allows the gate to derive a disposition for the audit
  // record itself. Its underlying open findings remain individual actionable
  // feedback items until an exact later PASS reconciles their stable IDs.
  const reviewEvidence = reviewStateResult(s)
  // gapFeedbackVersion() calls this function after removing GAP receipts.
  // Skip only the GAP-derived feedback pass in that nested calculation to
  // avoid recursive feedbackInventory -> gapStateResult -> gapFeedbackVersion.
  const gapEvidence = options.skipGapEvidence === true ? null : gapStateResult(s)
  const target = REPO + ' PR #' + s.pr
  const reportParser = c => report3Like(c) ? parseReviewV3(c) : report2Like(c) ? parseReviewV2(c) : parseReview(c)
  const gapParser = c => gap4Like(c) ? parseGapReportV4(c) : gap3Like(c) ? parseGapReportV3(c) :
    gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  function matchingResolver(c, report, state) {
    if (!state?.diagnostics?.valid) return null
    const normalized = { ...c, updated_at: timestamp(c) }
    return state.passes.find(({ c: pass, r }) => time(timestamp(c)) &&
      Date.parse(pass.updated_at) > Date.parse(timestamp(c)) &&
      resolveVersions(r.resolves).includes(version(normalized)) && findingRegistryCovers(report, r)) ?? null
  }
  function currentPassingReceipt(c, report, state, schema) {
    return !!state?.diagnostics?.valid && state.passes.some(({ c: pass, r }) =>
      pass.id === c.id && r.schema === schema && r.target === target &&
      r.HEAD_SHA === s.head && r.base_SHA === s.base)
  }
  // Older receipt schemas have prose findings but no finding registry. Their
  // report version may be explicitly resolved, but the receipt itself must
  // remain manually assessed because the old finding inventory cannot be
  // reconstructed safely from free-form prose.
  const canAutoReconcileReceipt = report =>
    !!report && (Array.isArray(report.findingRegistry) || report.findings === 'none')
  function dispositionForFinding(finding, c, report, state, schema) {
    const resolver = matchingResolver(c, report, state)
    const isCurrentPass = currentPassingReceipt(c, report, state, schema)
    const replacement = resolver?.r.findingRegistry?.find(x =>
      x.id === finding.id && x.fingerprint === finding.fingerprint) ??
      (isCurrentPass ? finding : null)
    if (!replacement || replacement.status === 'OPEN') return null
    if (replacement.status === 'RESOLVED') return {
      status: 'fixed', evidence: replacement.resolutionEvidence.join(' | ')
    }
    if (replacement.status === 'NOT_A_FINDING') return {
      status: 'not-a-defect', evidence: replacement.adjudicationEvidence.join(' | ')
    }
    if (replacement.status === 'ACCEPTED') return {
      status: 'tracked-out-of-scope', issue: replacement.trackingIssue,
      owner: replacement.owner, evidence: replacement.acceptanceEvidence.join(' | ')
    }
    return null
  }
  function add(kind, id, record, state, adverse = false, active = false,
    category = 'ACTIONABLE', automaticDisposition = null) {
    const key = kind + ':' + id
    if (keys.has(key)) throw Error('Duplicate feedback identity: ' + key)
    keys.add(key)
    items.push({ key, version: digest([kind, record]), state, adverse, active, category,
      ...(automaticDisposition ? { automaticDisposition } : {}) })
  }
  function isAdverse(c) {
    const codecovReport = parseCodecovPatchReport(c)
    if (codecovReport) return !codecovReport.meetsTarget
    // Codex is an optional advisory source, never a required quality actor.
    if (bot(c) && marked(c, CODEX)) return false
    if (c.state === 'CHANGES_REQUESTED') return true
    if (trustedAuditAuthor(c) && reportLike(c)) {
      const r = reportParser({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== target || r.verdict !== 'PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        (Array.isArray(r.findingRegistry) && r.findingRegistry.some(x => x.status === 'OPEN')) ||
        r.reviewFingerprint !== reviewDiffFingerprint(s) || r.independence === 'NOT_INDEPENDENT'
    }
    if (trustedAuditAuthor(c) && gapLike(c)) {
      const r = gapParser({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== target || r.verdict !== 'GAP PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        (Array.isArray(r.findingRegistry) && r.findingRegistry.some(x => x.status === 'OPEN')) ||
        r.independence === 'NOT_INDEPENDENT' || r.read_only !== 'true' ||
        r.feedbackVersion !== gapFeedbackVersion(s) ||
        r.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci)
    }
    if (bot(c) && marked(c, CODEX)) {
      const lines = c.body.split('\n').filter(line => line.startsWith('<!-- codex-review-state:v1 '))
      if (lines.length !== 1 || !lines[0].endsWith(' -->')) return true
      try {
        const states = JSON.parse(lines[0].slice('<!-- codex-review-state:v1 '.length, -4))
        if (!states || typeof states !== 'object' || !states.code_review) return true
        return [states.code_review, states.security_review].some(x => x?.has_unresolved_findings === true)
      } catch { return true }
    }
    return false
  }
  for (const [kind, records] of [['conversation', s.comments], ['inline', s.inline], ['submitted', s.submitted]]) {
    for (const c of records) {
      // Provider status comments have authoritative check-run sources; the
      // exact Codex quota notice is delivery metadata, not review evidence.
      const commandOnly = /^\s*@codex\s+(?:review|security review)\s*$/i.test(String(c?.body ?? ''))
      // Every report-shaped receipt, valid or malformed, remains in the
      // aggregate ledger so edits invalidate the aggregate assessment fingerprint.
      // The source-feedback digest separately excludes trusted receipts and
      // malformed replies bound to genuine tasks; exact receipt_version handles
      // the latter in the prior-receipt resolver.
      if ((presentationOnlyStatusComment(c) && !codexReviewStatusComment(c)) ||
          qualityControlComment(c) || commandOnly) continue
      if (!Number.isSafeInteger(c?.id) || c.id < 1 || !time(timestamp(c)) ||
          !(typeof c.body === 'string' || (kind === 'submitted' && c.body === null)))
        throw Error('Incomplete ' + kind + ' feedback record')
      const adverse = isAdverse(c)
      if (trustedAuditAuthor(c) && reportLike(c)) {
        const r = reportParser({ ...c, updated_at: timestamp(c) })
        const resolver = r ? matchingResolver(c, r, reviewEvidence) : null
        const currentPass = r && currentPassingReceipt(c, r, reviewEvidence, 'REVIEW-PROVENANCE-v3')
        const auto = canAutoReconcileReceipt(r) ? (currentPass
          ? { status: 'informational', evidence: 'Current exact-target independent REVIEW-PROVENANCE-v3 PASS receipt.' }
          : resolver ? { status: 'fixed', evidence: 'A later valid PASS reconciles immutable report version ' + version(c) + ' and its stable finding IDs.' } : null) : null
        add(kind, c.id, c, c.state ?? 'AUDIT_RECORD', adverse, false, 'AUDIT_RECORD', auto)
        for (const finding of r?.findingRegistry ?? []) {
          const findingAuto = dispositionForFinding(finding, c, r, reviewEvidence, 'REVIEW-PROVENANCE-v3')
          add('finding', kind + ':' + c.id + ':' + finding.id, { reportVersion: version(c), finding }, finding.status,
            finding.status === 'OPEN', false, finding.status === 'OPEN' ? 'ACTIONABLE' : 'AUDIT_RECORD', findingAuto)
        }
        continue
      }
      if (trustedAuditAuthor(c) && gapLike(c)) {
        const r = gapParser({ ...c, updated_at: timestamp(c) })
        const resolver = r ? matchingResolver(c, r, gapEvidence) : null
        const currentPass = r && currentPassingReceipt(c, r, gapEvidence, 'TASK-GAP-AUDIT-v4')
        const auto = canAutoReconcileReceipt(r) ? (currentPass
          ? { status: 'informational', evidence: 'Current exact-target independent TASK-GAP-AUDIT-v4 PASS receipt.' }
          : resolver ? { status: 'fixed', evidence: 'A later valid GAP PASS reconciles immutable report version ' + version(c) + ' and its stable finding IDs.' } : null) : null
        add(kind, c.id, c, c.state ?? 'AUDIT_RECORD', adverse, false, 'AUDIT_RECORD', auto)
        for (const finding of r?.findingRegistry ?? []) {
          const findingAuto = dispositionForFinding(finding, c, r, gapEvidence, 'TASK-GAP-AUDIT-v4')
          add('finding', c.id + ':' + finding.id, { reportVersion: version(c), finding }, finding.status,
            finding.status === 'OPEN', false, finding.status === 'OPEN' ? 'ACTIONABLE' : 'AUDIT_RECORD', findingAuto)
        }
        continue
      }
      // Only the well-known Codex review-state summary is informational.
      // Codex inline findings, CodeQL comments and other provider feedback
      // remain actionable and must be covered by the independent audit.
      const category = bot(c) && codexReviewStatusComment(c) ? 'INFORMATIONAL' : 'ACTIONABLE'
      const automatic = category === 'INFORMATIONAL'
        ? { status: 'informational', evidence: 'Codex review-state summary is delivery metadata; substantive findings are recorded separately.' }
        : null
      add(kind, c.id, c, c.state ?? 'COMMENT', adverse, false, category, automatic)
    }
  }
  for (const [index, t] of s.threads.entries()) {
    const id = nonempty(t?.id) ? t.id : 'invalid-' + index + '-' + digest(t).slice(0, 12)
    const valid = typeof t?.isResolved === 'boolean'
    const resolved = valid && t.isResolved
    add('thread', id, t, valid ? (resolved ? 'RESOLVED' : 'UNRESOLVED') : 'INVALID',
      !resolved, !resolved, resolved ? 'AUDIT_RECORD' : 'ACTIONABLE',
      resolved ? { status: 'informational', evidence: 'GitHub review thread is explicitly resolved.' } : null)
  }
  for (const [index, r] of s.reviews.entries()) {
    const id = nonempty(r?.id) ? r.id :
      (r?.state === 'CHANGES_REQUESTED' ? 'aggregate' : 'invalid-' + index + '-' + digest(r).slice(0, 12))
    const active = !['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r?.state)
    const recorded = ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r?.state)
    add('opinion', id, r, r?.state ?? 'INVALID', active, active,
      recorded ? 'AUDIT_RECORD' : 'ACTIONABLE',
      recorded ? { status: 'informational', evidence: 'GitHub submitted review state is recorded as ' + r.state + '.' } : null)
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  const identity = { pr: s.pr, head: s.head, base: s.base, main: s.main, baseRef: s.baseRef,
    behind: s.behind, state: s.state, draft: s.draft, mergeable: s.mergeable }
  const feedbackVersion = sourceInventory.feedbackVersion
  const sourceByKey = new Map(sourceInventory.items.map(item => [item.key, item]))
  const receiptCandidates = [
    ...(gapEvidence?.passes ?? []),
    ...(reviewEvidence?.passes ?? [])
  ].sort((a, b) => Date.parse(b.c.updated_at) - Date.parse(a.c.updated_at))
  for (const item of items) {
    const sourceItem = sourceByKey.get(item.key)
    if (!sourceItem || item.automaticDisposition) continue
    const matches = receiptCandidates.map(({ r }) =>
      r.feedbackDispositions?.find(x => x.key === sourceItem.key && x.version === sourceItem.version)
    ).filter(Boolean)
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    // Conflicting independent dispositions require human reconciliation; never
    // choose one merely because its report happened to arrive last.
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status: chosen.status, evidence: chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue: chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner: chosen.owner })
    }
  }

  // Task-bound malformed/legacy receipts are excluded from source feedback to
  // keep their originating task key stable. They remain immutable audit records
  // and can only be closed by a later exact-stage PASS with the exact comment
  // version in both resolves and receipt_version.
  const receiptRecords = [
    ...(s.comments ?? []).map(c => ({ key:'conversation:' + c.id, c })),
    ...(s.submitted ?? []).map(c => ({ key:'submitted:' + c.id, c:{ ...c, updated_at:timestamp(c) } }))
  ]
  const receiptStates = [
    { stage:'review', state:reviewEvidence },
    { stage:'gap', state:gapEvidence }
  ]
  for (const item of items) {
    if (item.automaticDisposition || sourceByKey.has(item.key)) continue
    const record = receiptRecords.find(x => x.key === item.key)
    if (!record) continue
    const stage = reportLike(record.c) ? 'review' : gapLike(record.c) ? 'gap' : null
    if (!stage || !taskBoundAuditReply(record.c, s, stage)) continue
    const receiptVersion = version(record.c)
    const state = receiptStates.find(x => x.stage === stage)?.state
    if (!state?.diagnostics?.valid) continue
    const matches = state.passes.filter(({ c:pass, r }) =>
      time(timestamp(record.c)) && Date.parse(pass.updated_at) > Date.parse(timestamp(record.c)) &&
      resolveVersions(r.resolves).includes(receiptVersion))
      .map(({ r }) => r.feedbackDispositions?.find(entry =>
        entry.key === item.key && entry.receipt_version === receiptVersion))
      .filter(entry => entry && entry.status !== 'awaiting-independent-confirmation')
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    // Independent Review and GAP opinions must agree before automatic closure.
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status:chosen.status, evidence:chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue:chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner:chosen.owner })
    }
  }

  return { ...identity, feedbackVersion, items }
}

export function evaluateStage(s, stage, assessment) {
  if (!['pre-review', 'pre-ready', 'pre-ci', 'check'].includes(stage)) throw Error('Unknown delivery stage')
  const inventory = feedbackInventory(s)
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  const a = assessment
  const mode = a?.mode
  fail(a?.pr === inventory.pr && a?.head === inventory.head && a?.base === inventory.base &&
    a?.main === inventory.main && a?.feedbackVersion === inventory.feedbackVersion, 'PR-FEEDBACK-IDENTITY')
  fail(mode === 'normal' || (stage === 'pre-review' && mode === 'reconcile'), 'PR-FEEDBACK-MODE')
  const entries = Array.isArray(a?.dispositions) ? a.dispositions : []
  const byKey = new Map()
  for (const entry of entries) {
    if (!entry || !nonempty(entry.key) || byKey.has(entry.key)) failures.push('PR-FEEDBACK-DUPLICATE-OR-INVALID')
    else byKey.set(entry.key, entry)
  }
  const itemKeys = new Set(inventory.items.map(item => item.key))
  fail(entries.every(entry => itemKeys.has(entry.key)), 'PR-FEEDBACK-UNKNOWN-ITEM')
  const requiredItems = inventory.items.filter(item => !item.automaticDisposition)
  // Automatically reconciled audit receipts remain in the inventory and its
  // fingerprint, but do not require a second human disposition entry.
  fail(requiredItems.every(item => byKey.has(item.key)), 'PR-FEEDBACK-COVERAGE')
  let awaiting = 0
  const allowed = ['informational', 'fixed', 'not-a-defect', 'tracked-out-of-scope', 'awaiting-independent-confirmation']
  const reconciliation = stage === 'pre-review' && mode === 'reconcile'
  for (const item of inventory.items) {
    const entry = byKey.get(item.key)
    if (item.automaticDisposition) {
      // Explicitly supplied entries for auto-derived receipts are optional,
      // but cannot override the derived status, evidence, or item version.
      if (entry) {
        fail(entry.version === item.version,
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
        fail(entry.status === item.automaticDisposition.status &&
          entry.evidence === item.automaticDisposition.evidence &&
          (item.automaticDisposition.issue === undefined || entry.issue === item.automaticDisposition.issue) &&
          (item.automaticDisposition.owner === undefined || entry.owner === item.automaticDisposition.owner),
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
      }
      continue
    }
    const waiting = entry?.status === 'awaiting-independent-confirmation'
    if (waiting) awaiting++
    fail(!!entry && entry.version === item.version && allowed.includes(entry.status) &&
      nonempty(entry.evidence) && entry.evidence.length <= 1200 &&
      (!item.adverse || entry.status !== 'informational') &&
      (entry.status !== 'tracked-out-of-scope' ||
        (Number.isSafeInteger(entry.issue) && entry.issue > 0 && nonempty(entry.owner))) &&
      (!waiting || reconciliation) &&
      (!item.active || (waiting && reconciliation && ['UNRESOLVED', 'CHANGES_REQUESTED'].includes(item.state))),
    'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
  }
  if (reconciliation) fail(awaiting > 0, 'PR-FEEDBACK-RECONCILIATION-EMPTY')
  const required = stage === 'pre-review' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-05', 'PR-READY-06'] :
    stage === 'pre-ready' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-03', 'PR-READY-05', 'PR-READY-06'] : null
  const stageEvidence = evaluate(s, {
    requireLearning: stage === 'check',
    requireReview: stage !== 'pre-review',
    requireGap: stage === 'check'
  })
  for (const id of stageEvidence.failures) {
    if (required && !required.includes(id)) continue
    if (stage === 'pre-ci' && id === 'PR-GAP-01') continue
    if (reconciliation && ['PR-READY-01', 'PR-READY-02'].includes(id)) continue
    failures.push(id)
  }
  if (stage === 'pre-ready') fail(s.draft === true, 'PR-FEEDBACK-READY-REQUIRES-DRAFT')
  return { failures, mode: reconciliation ? 'reconcile' : 'normal', pr: inventory.pr,
    head: inventory.head, base: inventory.base, main: inventory.main, feedbackVersion: inventory.feedbackVersion }
}

export function makeRecord(s, input, phase) {
  if (!validInput(input) || !['interim', 'final', 'observation'].includes(phase)) throw Error('Invalid learning input')
  const context = analysisContext(s)
  if (input.head !== context.head || input.base !== context.base || input.evidenceVersion !== context.evidenceVersion)
    throw Error('Analyzed evidence changed; refresh snapshot and repeat learning analysis')
  if (!Array.isArray(input.reviewReceiptVersions) ||
      JSON.stringify(input.reviewReceiptVersions) !== JSON.stringify(context.reviewReceiptVersions))
    throw Error('Analyzed evidence changed (review receipt versions differ); refresh snapshot and repeat learning analysis')
  if (phase === 'final') {
    // Final learning precedes GAP; the independent GAP report binds the exact checkpoint digest.
    const failures = evaluate(s, { requireLearning: false, requireGap: false }).failures
    // Draft is an operational visibility state, not an audit prerequisite.
    // The orchestrator only marks the PR ready after the final GAP PASS.
    const blockingFailures = failures.filter(id => id !== 'PR-READY-04')
    const settled = ciSettled(s.ci)
    if (blockingFailures.length || !settled) {
      const diagnostics = {
        blockingFailures,
        review: reviewStateResult(s).diagnostics,
        ciSettled: settled
      }
      throw Error('Final checkpoint requires completed review gates (except final GAP) and settled CI: ' +
        JSON.stringify(diagnostics))
    }
  }
  if (phase === 'observation' && s.state !== 'MERGED') throw Error('Post-merge observation requires merged PR')
  if (phase === 'interim' && s.state !== 'OPEN') throw Error('Interim checkpoint requires open PR')
  return { schema: input.schema, phase, ...context,
    reviewReceiptVersions: phase === 'final' ? reviewState(s) : [],
    outcome: input.outcome, dedupChecked: true, disposition: input.disposition,
    summary: input.summary, search: input.search,
    ...(input.outcome === 'no-material-learning' ? { rationale: input.rationale } : {
      observation: input.observation, causeStatus: input.causeStatus, cause: input.cause,
      controlGap: input.controlGap, action: input.action, prevention: input.prevention,
      verificationStatus: input.verificationStatus, verification: input.verification
    }),
    ...(input.disposition === 'no-proposal' ? {} : { mechanism: input.mechanism, proposal: input.proposal }) }
}
const GH_NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ENETUNREACH',
  'EHOSTUNREACH', 'EPIPE', 'ECONNRESET', 'EAI_AGAIN',
])

function sanitizeGhStderr(text) {
  return String(text ?? '')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(token=)[^\s&]+/gi, '$1[REDACTED]')
    .slice(0, 500)
}

export function normalizeGhCliError(err) {
  const processExitCode = Number.isInteger(err?.status) ? err.status : null
  const signal = typeof err?.signal === 'string' ? err.signal : null
  const rawCode = typeof err?.code === 'string' ? err.code : null
  const stderrText = Buffer.isBuffer(err?.stderr)
    ? err.stderr.toString('utf8')
    : (typeof err?.stderr === 'string' ? err.stderr : '')
  const stdoutText = Buffer.isBuffer(err?.stdout)
    ? err.stdout.toString('utf8')
    : (typeof err?.stdout === 'string' ? err.stdout : '')

  let httpStatus = Number.isInteger(err?.httpStatus) && err.httpStatus >= 100 && err.httpStatus <= 599
    ? err.httpStatus : null
  if (httpStatus === null && stdoutText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(stdoutText)
      const s = Number(parsed?.status)
      if (Number.isInteger(s) && s >= 100 && s <= 599) httpStatus = s
    } catch { /* ignore non-JSON stdout */ }
  }
  if (httpStatus === null) {
    const src = stderrText + '\n' + String(err?.message ?? '')
    const m = src.match(/\(HTTP\s+([1-5]\d{2})\)|\bHTTP\s+([1-5]\d{2})\b|\bhttp\s+status\s*[:=]?\s*([1-5]\d{2})\b/i)
    if (m) httpStatus = Number(m[1] ?? m[2] ?? m[3])
  }

  const upperCode = rawCode ? rawCode.toUpperCase() : null
  const networkCode = upperCode && GH_NETWORK_CODES.has(upperCode) ? upperCode : null
  const sanitizedStderr = sanitizeGhStderr(stderrText)
  const summary = sanitizedStderr.trim() || String(err?.message ?? 'gh CLI failed')
  const normErr = new Error(summary)
  normErr.name = 'GhCliError'
  normErr.processExitCode = processExitCode
  normErr.httpStatus = httpStatus
  normErr.networkCode = networkCode
  normErr.code = networkCode ?? (upperCode === 'ENOENT' ? 'ENOENT' : null)
  normErr.signal = signal
  normErr.stderr = sanitizedStderr
  normErr.cause = err
  return normErr
}

export function createGhRunner(execFileSyncImpl = execFileSync) {
  return function runGh(args, input) {
    let raw
    try {
      raw = execFileSyncImpl('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
    } catch (err) {
      throw normalizeGhCliError(err)
    }
    try {
      return JSON.parse(raw)
    } catch (err) {
      return (() => { throw Object.assign(new SyntaxError('Malformed JSON from gh CLI'), { cause: err, isMalformedJson: true }) })()
    }
  }
}

const gh = createGhRunner(execFileSync)
function ghBuffer(args) {
  try {
    return execFileSync('gh', args, { maxBuffer: 32 * 1024 * 1024 })
  } catch (err) {
    throw normalizeGhCliError(err)
  }
}
// Minimal read-only ZIP reader for a single-entry planner artifact download.
// Supports stored and deflate entries; anything else fails closed (null).
export function unzipEntryText(buf, entryName) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) return null
  const total = buf.readUInt16LE(eocd + 10), dirOffset = buf.readUInt32LE(eocd + 16)
  let off = dirOffset
  for (let n = 0; n < total; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) return null
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20), _uncomp = buf.readUInt32LE(off + 24)
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32), localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    if (name === entryName || name.endsWith('/' + entryName)) {
      if (compSize > 1024 * 1024 || localOff + 30 > buf.length ||
          buf.readUInt32LE(localOff) !== 0x04034b50) return null
      const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28)
      if (dataStart + compSize > buf.length) return null
      const data = buf.subarray(dataStart, dataStart + compSize)
      const out = method === 8 ? inflateRawSync(data) : method === 0 ? Buffer.from(data) : null
      return out ? out.toString('utf8') : null
    }
    off += 46 + nameLen + extraLen + commentLen
  }
  return null
}
// Independent REUSED re-verification: every plan REUSED entry is checked
// against the real Actions run + attempt job list before GAP can settle.
// `apiImpl`/`sleepImpl` are injectable so the bounded, fail-closed retry can be
// exercised directly in tests without hitting GitHub; production passes the
// real `api`/`sleepSync` from `client()`.
export function fetchProofVerifications({ planDoc, apiImpl, sleepImpl, maxAttempts = 3, backoffMs = 400, maxTotalWaitMs = 120000 } = {}) {
  const out = {}
  const root = 'repos/' + REPO
  // Absolute caps: no configuration may exceed four attempts, 30 s per sleep, or 120 s total wait.
  const ma = maxAttempts
  if (typeof ma !== 'number' || !Number.isFinite(ma) || !Number.isInteger(ma) || ma < 1 || ma > 4) throw Error('Invalid maxAttempts')
  const bb = backoffMs
  if (typeof bb !== 'number' || !Number.isFinite(bb) || bb <= 0 || bb > 30000) throw Error('Invalid backoffMs')
  const mtw = maxTotalWaitMs
  if (typeof mtw !== 'number' || !Number.isFinite(mtw) || mtw <= 0 || mtw > 120000) throw Error('Invalid maxTotalWaitMs')
  const sleepSync = typeof sleepImpl === 'function' ? sleepImpl : (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
  const isTransientApiError = (err, depth = 0, seen = new Set()) => {
    if (!err || typeof err !== 'object' || depth > 6 || seen.has(err)) return false
    seen.add(err)
    const msg = String(err?.message ?? err ?? '').toLowerCase()
    const code = String(err?.networkCode ?? err?.code ?? '').toUpperCase()
    // 1. The outer error's decisive HTTP status takes precedence over any nested
    //    cause. Never mistake a child process exit code (e.g. status=1) for an
    //    HTTP status.
    const status = err?.httpStatus ?? err?.statusCode ?? (err?.response && err.response?.status) ??
      (err?.processExitCode === undefined && Number.isInteger(err?.status) && err.status >= 100 && err.status <= 599 ? err.status : undefined)
    if (Number.isFinite(status)) {
      if (/^(?:408|425|429|500|502|503|504)$/.test(String(status))) return true
      return false
    }
    // 2. Outer real network/timeout code (ENOENT / malformed JSON are never transient).
    if (code === 'ENOENT' || err?.isMalformedJson || err instanceof SyntaxError) return false
    if (GH_NETWORK_CODES.has(code)) return true
    // 3. Outer narrow message fallback: only genuine transport/timeout wording.
    if (/econnrefused|etimedout|enotfound|enetunreach|ehostunreach|epipe|econnreset|socket hang up|connection (refused|reset|timed out)|timed out/.test(msg)) return true
    // 4. Outer has no decisive info: consult nested cause (bounded depth,
    //    cycle-safe so circular references terminate).
    if (err.cause && typeof err.cause === 'object') {
      return isTransientApiError(err.cause, depth + 1, seen)
    }
    return false
  }
  let totalWaited = 0
  const apiWithRetry = (path) => {
    let lastErr
    for (let i = 0; i < ma; i++) {
      try { return apiImpl(path) } catch (err) {
        lastErr = err
        if (!isTransientApiError(err)) throw err
        if (i < ma - 1) {
          if (totalWaited + bb > mtw) throw Object.assign(new Error('Retry wait budget exhausted'), { code: 'RETRY_BUDGET_EXHAUSTED' })
          totalWaited += bb
          sleepSync(bb)
        }
      }
    }
    throw lastErr
  }
  for (const job of Object.values(planDoc?.jobs ?? {})) {
    if (job?.decision !== 'REUSED' || !nonempty(job.context)) continue
    const context = job.context
    try {
      const runId = Number(job.proofRunId)
      const run = apiWithRetry(root + '/actions/runs/' + runId)
      const found = [], seenIds = new Set()
      let complete = false, duplicate = false
      for (let page = 1; page <= 10; page++) {
        const batch = apiWithRetry(root + '/actions/runs/' + runId + '/attempts/' + job.proofAttempt +
          '/jobs?per_page=100&page=' + page)
        if (!Array.isArray(batch?.jobs) || !Number.isSafeInteger(batch.total_count)) break
        for (const j of batch.jobs) {
          if (seenIds.has(j.id)) duplicate = true
          seenIds.add(j.id); found.push(j)
        }
        if (found.length >= batch.total_count) { complete = found.length === batch.total_count && !duplicate; break }
        if (!batch.jobs.length) break
      }
      const matches = found.filter(j => j.name === job.proofJobName)
      const target = matches.length === 1 ? matches[0] : null
      const checkMatch = target && typeof target.check_run_url === 'string'
        ? target.check_run_url.match(/\/check-runs\/(\d+)$/) : null
      const verified = complete && !!target && run?.id === runId &&
        run.workflow_id === FOUNDATION_WORKFLOW_ID && run.path === FOUNDATION_WORKFLOW_PATH &&
        run.name === FOUNDATION_WORKFLOW_NAME && run.event === 'pull_request' &&
        run.run_attempt === job.proofAttempt && run.status === 'completed' &&
        run.conclusion === 'success' && run.repository?.full_name === REPO &&
        run.head_sha === job.proofHeadSha &&
        target.id === job.proofJobId && target.run_id === runId &&
        target.run_attempt === job.proofAttempt && target.status === 'completed' &&
        target.conclusion === 'success' && target.head_sha === job.proofHeadSha &&
        target.workflow_name === FOUNDATION_WORKFLOW_NAME &&
        !!checkMatch && Number(checkMatch[1]) === job.proofCheckRunId
      out[context] = { verified, runId: run?.id ?? null, attempt: run?.run_attempt ?? null,
        workflowId: run?.workflow_id ?? null, workflowPath: run?.path ?? null,
        headSha: run?.head_sha ?? null,
        jobId: target?.id ?? null, jobName: target?.name ?? null,
        checkRunId: checkMatch ? Number(checkMatch[1]) : null,
        status: target?.status ?? null, conclusion: target?.conclusion ?? null }
    } catch { out[context] = { verified: false } }
  }
  return out
}
export function client(run = gh, runBuffer = ghBuffer) {
  const api = path => run(['api', path])
  function unique(items, key, label) {
    const keys = items.map(key)
    if (new Set(keys).size !== keys.length) throw Error('Duplicate paginated ' + label)
    return items
  }
  const pages = (path, field) => {
    const result = run(['api', '--paginate', '--slurp', path])
    if (!Array.isArray(result) || !result.length) throw Error('Invalid paginated response')
    const arrays = field ? result.map(page => page[field]) : result
    if (!arrays.every(Array.isArray)) throw Error('Invalid paginated response')
    const items = arrays.flat()
    if (field && result.some(page => page.total_count !== items.length)) throw Error('Incomplete ' + field)
    return unique(items, x => x.id == null ? digest(x) : (x.event ?? '') + ':' + x.id, path)
  }
  function connection(pr, name, fields) {
    const query = 'query($owner:String!,$repo:String!,$pr:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$pr){' +
      name + '(first:100,after:$endCursor){nodes{' + fields + '} pageInfo{hasNextPage endCursor}}}}}'
    const result = run(['api', 'graphql', '--paginate', '--slurp', '-f', 'query=' + query, '-f', 'owner=DenizOner', '-f', 'repo=DogruAdres', '-F', 'pr=' + pr])
    if (!Array.isArray(result) || !result.length || result.some(x => x.errors)) throw Error('Incomplete ' + name)
    const data = result.map(x => x.data.repository.pullRequest[name])
    if (data.some((x, i) => !Array.isArray(x.nodes) || x.pageInfo.hasNextPage !== (i < data.length - 1) ||
        (i < data.length - 1 && (!x.nodes.length || !nonempty(x.pageInfo.endCursor))))) throw Error('Incomplete pagination: ' + name)
    unique(data.map(x => x.pageInfo.endCursor).filter(nonempty), x => x, name + ' cursor')
    const nodes = data.flatMap(x => x.nodes)
    if (nodes.some(x => !nonempty(x.id))) throw Error('Missing node ID: ' + name)
    return unique(nodes, x => x.id, name + ' node')
  }
  function read(pr, { includeCi = true } = {}) {
    const p = run(['pr', 'view', String(pr), '--repo', REPO, '--json',
      'headRefOid,baseRefOid,baseRefName,isDraft,mergeable,state,reviewDecision,body,author,createdAt'])
    if (!sha(p.headRefOid) || !sha(p.baseRefOid)) throw Error('Invalid PR revisions')
    const root = 'repos/' + REPO
    const main = api(root + '/branches/main').commit.sha
    const comparison = api(root + '/compare/' + p.baseRefOid + '...' + p.headRefOid)
    let mainDeltaFiles = []
    if (p.baseRefOid !== main || comparison.behind_by > 0) {
      const deltaBase = comparison.behind_by > 0 ? comparison.merge_base_commit?.sha : p.baseRefOid
      if (!sha(deltaBase)) {
        mainDeltaFiles = null
      } else {
        const mainComparison = api(root + '/compare/' + deltaBase + '...' + main)
        if (mainComparison.merge_base_commit?.sha === deltaBase &&
            Array.isArray(mainComparison.files) &&
            mainComparison.files.length < 300) {
          mainDeltaFiles = mainComparison.files.flatMap(f =>
            [f?.filename, f?.previous_filename].filter(x => typeof x === 'string' && x.length > 0))
        } else {
          mainDeltaFiles = null
        }
      }
    }
    // Use REST issue comments for the stable user.type + author_association
    // trust contract; gh pr view above is intentionally limited to PR metadata.
    const comments = pages(root + '/issues/' + pr + '/comments?per_page=100')
    const timeline = pages(root + '/issues/' + pr + '/timeline?per_page=100')
    const inline = pages(root + '/pulls/' + pr + '/comments?per_page=100')
    const submitted = pages(root + '/pulls/' + pr + '/reviews?per_page=100')
    const reactions = pages(root + '/issues/' + pr + '/reactions?per_page=100')
    for (const comment of comments.filter(trigger))
      reactions.push(...pages(root + '/issues/comments/' + comment.id + '/reactions?per_page=100'))
    for (const comment of inline.filter(trigger))
      reactions.push(...pages(root + '/pulls/comments/' + comment.id + '/reactions?per_page=100'))
    const threads = connection(pr, 'reviewThreads', 'id isResolved')
    const reviews = connection(pr, 'latestOpinionatedReviews', 'id state submittedAt')
    const prFiles = pages(root + '/pulls/' + pr + '/files?per_page=100')
    let ci = null
    if (includeCi) {
      const byId = (a,b) => a.id - b.id
      const checks = pages(root + '/commits/' + p.headRefOid + '/check-runs?per_page=100&filter=all', 'check_runs')
        .map(x => ({id:x.id, app:x.app?.id, appSlug:x.app?.slug ?? null, name:x.name, status:x.status, conclusion:x.conclusion,
          started:x.started_at, completed:x.completed_at, headSha:x.head_sha ?? null,
          externalId:x.external_id ?? null, checkSuiteId:x.check_suite?.id ?? null,
          detailsUrl:x.details_url ?? null})).sort(byId)
      const runs = pages(root + '/actions/runs?head_sha=' + p.headRefOid + '&event=pull_request&per_page=100', 'workflow_runs')
        .map(x => ({id:x.id, workflow:x.workflow_id, workflowPath:x.path ?? null, workflowName:x.name ?? null,
          event:x.event ?? null, headSha:x.head_sha ?? null, attempt:x.run_attempt, status:x.status,
          conclusion:x.conclusion, updated:x.updated_at})).sort(byId)
      const statuses = pages(root + '/commits/' + p.headRefOid + '/statuses?per_page=100')
        .map(x => ({id:x.id,context:x.context,state:x.state,updated:x.updated_at,
          creatorType:x.creator?.type ?? null, creatorLogin:x.creator?.login ?? null})).sort(byId)
      if ([...checks,...runs,...statuses].some(x => !Number.isSafeInteger(x.id))) throw Error('Invalid CI metadata')
      // Live required contexts from the active branch rulesets (never hardcoded).
      function fetchRequiredContexts() {
        try {
          const sets = api(root + '/rulesets')
          if (!Array.isArray(sets)) return null
          const details = []
          for (const set of sets) {
            if (set.target !== 'branch') continue
            details.push(api(root + '/rulesets/' + set.id))
          }
          return normalizeRequiredStatusChecks(details)
        } catch { return null }
      }
      // Trusted planner artifact for this exact PR (ci-impact-plan-<merge sha>;
      // the workflow names it by github.sha, i.e. the PR merge-tree commit).
      function fetchMergeSha() {
        try {
          const detail = api(root + '/pulls/' + pr)
          return sha(detail?.merge_commit_sha) ? detail.merge_commit_sha : null
        } catch { return null }
      }
      function fetchPlan(mergeSha) {
        if (!mergeSha) return null
        try {
          const name = 'ci-impact-plan-' + mergeSha
          const list = api(root + '/actions/artifacts?name=' + name + '&per_page=100')
          const artifacts = (Array.isArray(list?.artifacts) ? list.artifacts : [])
            .filter(a => a.name === name && a.expired !== true && Number.isSafeInteger(a.id))
            .sort((a, b) => b.id - a.id)
          if (!artifacts.length) return null
          const text = unzipEntryText(runBuffer(['api', root + '/actions/artifacts/' + artifacts[0].id + '/zip']), 'ci-impact-plan.json')
          return text ? JSON.parse(text) : null
        } catch { return null }
      }
      // Independent REUSED re-verification: every plan REUSED entry is checked
      // against the real Actions run + attempt job list before GAP can settle.
      const mergeSha = fetchMergeSha()
      const planDoc = fetchPlan(mergeSha)
      const requiredStatusChecks = fetchRequiredContexts()
      ci = { pr, headSha: p.headRefOid, mergeTreeId: mergeSha,
        requiredContexts: requiredStatusChecks?.contexts ?? null,
        requiredCheckPublishers: requiredStatusChecks?.requiredCheckPublishers ?? null,
        checks, runs, statuses, plan: planDoc, proofVerifications: fetchProofVerifications({ planDoc, apiImpl: api,
          sleepImpl: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } }) }
  
    }
    return { pr, head: p.headRefOid, base: p.baseRefOid, main, baseRef: p.baseRefName, state: p.state,
      reviewDecision: p.reviewDecision ?? null,
      draft: p.isDraft, mergeable: p.mergeable, behind: comparison.behind_by, reviews, threads, comments, timeline,
      inline, submitted, reactions, ci, body: p.body, author: p.author?.login, createdAt: p.createdAt, prFiles, mainDeltaFiles }
  }
  function load(pr, { includeCi = true } = {}) {
    // CI is intentionally excluded from stableReadFingerprint(): it can settle
    // while feedback is captured. Read source/feedback first, then fetch CI
    // only when this stage consumes it or a trusted GAP receipt needs its live
    // CI fingerprint to be classified as adverse/current evidence.
    const first = read(pr, { includeCi: false })
    const hasTrustedGapReceipt = [first.comments, first.inline, first.submitted]
      .some(records => records.some(comment => trusted(comment) && gapLike(comment)))
    const second = read(pr, { includeCi: includeCi || hasTrustedGapReceipt })
    if (stableReadFingerprint(first) !== stableReadFingerprint(second))
      throw Error('PR evidence changed during check; retry from a fresh read')
    return second
  }
  function record(pr, input, phase, { orchestrated = false } = {}) {
    const s = load(pr)
    const trustedWorkflowRefs = new Set([
      REPO + '/.github/workflows/pr-feedback-preflight.yml@refs/heads/main',
      REPO + '/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
    ])
    let workflowEvent = null
    if (orchestrated && process.env.GITHUB_EVENT_PATH) {
      try { workflowEvent = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) }
      catch { workflowEvent = null }
    }
    const trustedOrchestrator = trustedWorkflowRefs.has(process.env.GITHUB_WORKFLOW_REF) &&
      isTrustedLearningOrchestratorContext({
        orchestrated, actions:process.env.GITHUB_ACTIONS,
        repository:process.env.GITHUB_REPOSITORY, ref:process.env.GITHUB_REF,
        workflowRef:process.env.GITHUB_WORKFLOW_REF, eventName:process.env.GITHUB_EVENT_NAME,
        pullRequestNumber:pr, baseRef:s.baseRef, head:s.head, event:workflowEvent
      })
    if (!trustedOrchestrator && s.author !== api('user').login)
      throw Error('Only the accountable PR author or trusted main-branch PR orchestrator may update its learning slot')
    const value = makeRecord(s, input, phase), body = writeSlot(s.body, value)
    if (body === s.body) return 'unchanged'
    // The pre-write comparison uses the same source-only fingerprint as load();
    // fetching CI/artifacts again cannot affect this decision because CI is
    // deliberately excluded from stableReadFingerprint(). The post-write load
    // still rechecks the full evidence and exact checkpoint binding.
    const beforeWrite = read(pr, { includeCi: false })
    if (stableReadFingerprint(s) !== stableReadFingerprint(beforeWrite)) throw Error('PR changed before write')
    // One PR-body slot prevents duplicate creation. Single writer remains mandatory; PATCH is not CAS.
    run(['api', 'repos/' + REPO + '/pulls/' + pr, '--method', 'PATCH', '--input', '-'], JSON.stringify({ body }))
    const after = load(pr)
    if (after.body !== body || evidenceVersion(after) !== value.evidenceVersion ||
        (phase === 'final' && evaluate(after, { requireGap: false }).failures
          .some(id => id !== 'PR-READY-04'))) throw Error('Evidence changed during write')
    return 'updated'
  }
  return { load, record }
}
export function withRecordLock(pr, action, root = tmpdir()) {
  const lock = join(root, 'dogruadres-learning-pr-' + pr + '.lock')
  try { mkdirSync(lock) } catch { throw Error('Learning writer lock unavailable; verify no active writer before removing a stale lock') }
  try { return action() } finally { rmdirSync(lock) }
}
function main() {
  const [command, rawPr, phase, file, ...extra] = process.argv.slice(2), pr = Number(rawPr)
  const stages = ['pre-review', 'pre-ready', 'pre-ci', 'check']
  const reportValidators = ['validate-review-report', 'validate-gap-report', 'validate-learning']
  const validArgs = Number.isSafeInteger(pr) && pr > 0 && extra.length === 0 && (
    (['snapshot', 'snapshot-pair', 'pre-resume'].includes(command) && !phase && !file) ||
    (stages.includes(command) && phase && !file) ||
    (command === 'validate-assessment' && stages.includes(phase) && file) ||
    (reportValidators.includes(command) && phase && !file) ||
    (command === 'record' && ['interim', 'final', 'observation'].includes(phase) && file)
  )
  if (!validArgs)
    throw Error('Usage: review-gate.mjs snapshot <PR> | snapshot-pair <PR> | pre-resume <PR> | <pre-review|pre-ready|pre-ci|check> <PR> <assessment.json> | validate-assessment <PR> <stage> <assessment.json> | validate-review-report <PR> <report.txt> | validate-gap-report <PR> <report.txt> | validate-learning <PR> <learning.json> | record <PR> <interim|final|observation> <JSON file>')
  const c = client()
  if (command === 'record') {
    console.log('Learning checkpoint: ' + withRecordLock(pr, () => c.record(pr, JSON.parse(readFileSync(file, 'utf8')), phase)))
    return
  }
  const needsFullCi = ['snapshot', 'snapshot-pair', 'check', 'validate-gap-report', 'validate-learning'].includes(command) ||
    (command === 'validate-assessment' && phase === 'check')
  const s = c.load(pr, { includeCi: needsFullCi })
  if (command === 'validate-review-report') {
    const result = validateReviewReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'REVIEW-PROVENANCE-v3',
      verdict: result.parsed.verdict, pr, head: s.head, base: s.base,
      reviewFingerprint: result.parsed.reviewFingerprint }))
    return
  }
  if (command === 'validate-gap-report') {
    const result = validateGapReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'TASK-GAP-AUDIT-v4',
      pr, head: s.head, base: s.base, verdict: result.parsed.verdict,
      gapPassAccepted: result.gateReady }))
    return
  }
  if (command === 'validate-learning') {
    const record = makeRecord(s, JSON.parse(readFileSync(phase, 'utf8')), 'final')
    console.log(JSON.stringify({ validation: 'PASS', type: 'da-learning-checkpoint',
      pr, head: record.head, base: record.base, evidenceVersion: record.evidenceVersion }))
    return
  }
  if (command === 'validate-assessment') {
    const result = evaluateStage(s, phase, JSON.parse(readFileSync(file, 'utf8')))
    if (result.failures.length) throw Error(result.failures.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', stage: phase, pr,
      head: result.head, base: result.base, feedbackVersion: result.feedbackVersion }))
    return
  }
  if (command === 'snapshot') {
    console.log(JSON.stringify(snapshotPayload(s)))
    return
  }
  if (command === 'snapshot-pair') {
    console.log(JSON.stringify(snapshotEvidencePair(s)))
    return
  }
  if (command === 'pre-resume') {
    console.log(JSON.stringify(feedbackInventory(s)))
    return
  }
  const result = evaluateStage(s, command, JSON.parse(readFileSync(phase, 'utf8')))
  if (result.failures.length) {
    const details = []
    if (result.failures.includes('PR-READY-03')) {
      details.push('reviewDiagnostics=' + JSON.stringify(reviewStateDiagnostics(s)))
    }
    if (result.failures.includes('PR-GAP-01')) {
      details.push('gapDiagnostics=' + JSON.stringify({
        expectedGapFeedbackVersion: gapFeedbackVersion(s),
        expectedCiEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
        expectedLearningCheckpointVersion: learningCheckpointVersion(s.body) ?? 'NONE',
        gapReportCount: (s.comments || []).filter(c => gapLike(c)).length
      }))
    }
    if (result.failures.includes('PR-READY-08')) {
      let slot = null, slotError = null, expectedEvidenceVersion = null
      try { slot = readSlot(s.body).value } catch (e) { slotError = e.message }
      if (!slotError) {
        try { expectedEvidenceVersion = evidenceVersion(s) } catch (e) { slotError = e.message }
      }
      details.push('learningDiagnostics=' + JSON.stringify({
        expectedEvidenceVersion,
        actualEvidenceVersion: slot?.evidenceVersion ?? null,
        phase: slot?.phase ?? null,
        headMatch: slot?.head === s.head,
        baseMatch: slot?.base === s.base,
        validInput: validInput(slot),
        ciSettled: ciSettled(s.ci),
        hasReports: !!reviewState(s),
        slotError
      }))
    }
    throw Error(result.failures.join(', ') + (details.length ? '; ' + details.join('; ') : ''))
  }
  const { mode, pr: number, head, base, feedbackVersion } = result
  console.log(JSON.stringify({ stage: command, result: mode === 'reconcile' ? 'RECONCILIATION ONLY' : 'GREEN',
    mode, pr: number, head, base, feedbackVersion }))
  if (mode === 'reconcile') console.log('Independent confirmation only; no ready, final CI or merge authorization.')
  else console.log('Stage metadata passed; separately verify applicable source, CI, scope and protections.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
