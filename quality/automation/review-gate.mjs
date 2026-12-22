import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = 'DenizOner/DogruAdres'
const START = '<!-- da-learning-checkpoint:v1 -->', END = '<!-- /da-learning-checkpoint:v1 -->'
const CODEX = '<!-- codex-pull-request-review-summary -->', REPORT = 'REVIEW-PROVENANCE-v1', GAP = 'TASK-GAP-AUDIT-v1'
const markedVersioned = (c, prefix) => typeof c.body === 'string' && new RegExp(`^${prefix}-v\\d+\\r?\\n`).test(c.body)
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v)
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v))
const nonempty = v => typeof v === 'string' && v.trim().length > 0
const trusted = c => c.user?.type === 'User' && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)
const bot = c => c.user?.login === 'chatgpt-codex-connector[bot]' && c.user?.type === 'Bot'
const marked = (c, marker) => typeof c.body === 'string' && c.body.startsWith(marker + '\n')
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export const version = c => String(c.id) + ':' + digest([c.updated_at, c.body])
const trigger = c => !bot(c) && /@codex\s+(?:review|security review)\b/i.test(c.body ?? '')
const timestamp = c => c.updated_at ?? c.submitted_at ?? c.created_at
const reportLike = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?REVIEW-PROVENANCE-v\d+\b/.test(c.body)
const discussion = s => [...s.comments, ...s.inline, ...s.submitted]
const triggerEvents = s => s.timeline.filter(e => ['ready_for_review', 'reopened', 'base_ref_changed'].includes(e.event))
const fields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict', 'reviewFingerprint']
export const CHALLENGE_VALUES = ['ACCEPTABLE', 'NON-BLOCKING-RECOMMENDATIONS', 'CONFIRMED-FINDINGS']
// Transition boundary: the authoritative GitHub server timestamp of this mechanism's
// initial implementation Draft PR (#735 created_at, frozen here before independent review
// began). Reviews with updated_at >= boundary (inclusive) must carry exactly one valid
// engineering_challenge line; earlier historical v1 reports remain valid without it.
// Immutable once frozen; the sentinel used before the Draft PR existed must not reappear.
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

export function parseReview(c) {
  if (!trusted(c) || !markedVersioned(c, 'REVIEW-PROVENANCE') || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      !/^[a-f0-9]{64}$/.test(r.reviewFingerprint) ||
      (r.resolves !== 'none' && !/^\d+:[a-f0-9]{64}(,\d+:[a-f0-9]{64})*$/.test(r.resolves))) return null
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
      if (['api-src', 'auth-sec', 'db-migration', 'manifest', 'workflow', 'ci-tooling', 'test-config', 'pg-test', 'api-integration-test', 'unknown'].includes(t)) scope.add(t)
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
function reviewState(s) {
  const reports = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trusted(c) && reportLike(c))
  const target = REPO + ' PR #' + s.pr
  const current = reports.map(c => ({ c, r: parseReview(c) }))
    .filter(x => !x.r || x.r.target !== target || (x.r.HEAD_SHA === s.head && x.r.base_SHA === s.base))
  const validPass = ({ r }) => r?.target === target && r.verdict === 'PASS' &&
    r.required_proof === 'VERIFIED' && r.findings === 'none' &&
    r.reviewFingerprint === reviewDiffFingerprint(s) &&
    !/\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
  const passes = current.filter(validPass)
  if (!passes.length) return null
  // Invalid positive reports are adverse evidence too. Untrusted comments are not review authority.
  if (current.filter(x => !validPass(x)).some(({ c }) => !passes.some(({ c: p, r }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    r.resolves.split(',').includes(version(c))))) return null
  return current.map(({ c }) => version(c)).sort()
}

// Final per-PR GAP audit (TASK-GAP-AUDIT-v1). Codex is optional feedback and
// never a merge gate; GAP PASS from a genuinely separate read-only execution
// is required at the final `check` stage (failure id PR-GAP-01).
const gapFields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport',
  'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'independence',
  'read_only', 'resolves', 'verdict']
export function parseGapReport(c) {
  if (!trusted(c) || !marked(c, GAP) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of gapFields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) ||
      !['GAP PASS', 'GAP FINDINGS', 'GAP BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
      (r.resolves !== 'none' && !/^\d+:[a-f0-9]{64}(,\d+:[a-f0-9]{64})*$/.test(r.resolves))) return null
  return r
}
// TASK-GAP-AUDIT-v2: v1 fields plus recomputed feedbackVersion and
// ciEvidenceFingerprint bindings. Legacy v1 reports cannot authorize a new
// merge under the v2 gate (parseGapReportV2 returns null for them).
const gap2Fields = ['target', 'HEAD_SHA', 'base_SHA', 'feedbackVersion', 'ciEvidenceFingerprint',
  'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings',
  'required_proof', 'independence', 'read_only', 'resolves', 'verdict']
export function parseGapReportV2(c) {
  if (!trusted(c) || !(typeof c.body === 'string' && /^TASK-GAP-AUDIT-v(?:[2-9]|\d{2,})\r?\n/.test(c.body)) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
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
      (r.resolves !== 'none' && !/^\d+:[a-f0-9]{64}(,\d+:[a-f0-9]{64})*$/.test(r.resolves))) return null
  return r
}
const gapLike = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT-v\d+\b/.test(c.body)
const gap2Like = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?TASK-GAP-AUDIT-v(?:[2-9]|\d{2,})\b/.test(c.body)
function gapState(s) {
  const reports = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trusted(c) && gapLike(c))
  const target = REPO + ' PR #' + s.pr
  const expectedFeedback = gapFeedbackVersion(s)
  const expectedCi = ciEvidenceFingerprint(s.ci)
  const mapReport = c => gap2Like(c) ? parseGapReportV2(c) : parseGapReport(c)
  const current = reports.map(c => ({ c, r: mapReport(c) }))
    .filter(x => !x.r || x.r.target !== target || (x.r.HEAD_SHA === s.head && x.r.base_SHA === s.base))
  const validPass = ({ r }) => r?.target === target && r.verdict === 'GAP PASS' &&
    r.required_proof === 'VERIFIED' && r.findings === 'none' &&
    r.independence === 'VERIFIED' && r.read_only === 'true' && ciSettled(s.ci) &&
    r.feedbackVersion === expectedFeedback && r.ciEvidenceFingerprint === expectedCi &&
    !/\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
  const passes = current.filter(validPass)
  if (!passes.length) return null
  // Adverse/invalid GAP reports for this target+HEAD/base must be explicitly
  // reconciled by a later valid GAP PASS (resolves carries their versions).
  if (current.filter(x => !validPass(x)).some(({ c }) => !passes.some(({ c: p, r }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    r.resolves.split(',').includes(version(c))))) return null
  return current.map(({ c }) => version(c)).sort()
}


const statuses = ['no-proposal', 'existing-proposal', 'proposal-pending', 'approved', 'rejected', 'implemented', 'measured']
function validInput(v) {
  return !!v && v.dedupChecked === true && statuses.includes(v.disposition) &&
    nonempty(v.summary) && v.summary.length <= 1000 && nonempty(v.search) && v.search.length <= 500 &&
    (v.disposition === 'no-proposal' || (/^[a-z0-9][a-z0-9-]{2,100}$/.test(v.mechanism ?? '') &&
      nonempty(v.proposal) && v.proposal.length <= 300))
}
export function evidenceVersion(s) {
  return digest({ head: s.head, base: s.base, body: readSlot(s.body).prefix.trimEnd(),
    comments: s.comments.filter(c => trusted(c) || bot(c) || trigger(c)).map(version).sort(),
    threads: s.threads, reviews: s.reviews, inline: s.inline, submitted: s.submitted, reactions: s.reactions,
    timeline: triggerEvents(s), ci: s.ci })
}
// Feedback identity for GAP binding: everything feedbackInventory sees, minus
// the GAP reports themselves and events caused solely by posting them, and
// minus CI progress (already absent from feedbackInventory). Source identity
// (head/base) is bound separately by the target fields, so a main advance
// alone does not change this fingerprint. Semantic main/base identity changes
// still invalidate via HEAD/base equality and final GAP re-evaluation.
export function gapFeedbackVersion(s) {
  const withoutGap = { ...s, comments: s.comments.filter(c => !gapLike(c)),
    inline: (s.inline ?? []).filter(c => !gapLike(c)),
    submitted: (s.submitted ?? []).filter(c => !gapLike(c)) }
  // Strip the learning slot so record() writes do not self-invalidate GAP;
  // any other body change still changes the prefix. A malformed slot throws
  // in feedbackInventory, so gapFeedbackVersion returns null (fail-closed:
  // no GAP PASS can match null).
  try { withoutGap.body = readSlot(s.body).prefix } catch { /* malformed slot: inventory below fails closed to null */ }
  try { return feedbackInventory(withoutGap).feedbackVersion } catch { return null }
}
// Deterministic fingerprint over settled applicable CI evidence only. Pending,
// failed, cancelled or unknown checks never count as verified evidence; when
// CI is unsettled this returns a fingerprint of the unsettled state, which no
// settled GAP report can match because ciSettled() is separately required.
export function ciEvidenceFingerprint(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return null
  const checks = latestBy(ci.checks, x => x.app + ':' + x.name, x => x.started)
    .map(x => ({ app: x.app, name: x.name, status: x.status, conclusion: x.conclusion }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
    .map(x => ({ workflow: x.workflow, attempt: x.attempt, status: x.status, conclusion: x.conclusion }))
    .sort((a, b) => a.workflow - b.workflow)
  const statuses = [...ci.statuses].map(x => ({ context: x.context, state: x.state }))
    .sort((a, b) => (a.context < b.context ? -1 : a.context > b.context ? 1 : 0))
  return digest({ checks, runs, statuses })
}
export function analysisContext(s) {
  return { head: s.head, base: s.base, evidenceVersion: evidenceVersion(s) }
}
function latestBy(items, key, when) {
  const result = new Map()
  for (const item of [...items].sort((a,b) => Date.parse(when(a)) - Date.parse(when(b)) || a.id - b.id)) result.set(key(item), item)
  return [...result.values()]
}
export function ciSettled(ci) {
  if (!ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || !Array.isArray(ci.statuses)) return false
  if (ci.checks.some(x => !Number.isSafeInteger(x.app) || !nonempty(x.name) || !time(x.started)) ||
      ci.runs.some(x => !Number.isSafeInteger(x.workflow) || !Number.isSafeInteger(x.attempt) || !time(x.updated)) ||
      ci.statuses.some(x => !nonempty(x.context) || !time(x.updated))) return false
  // A newer successful run cannot prove that a separate active run is superseded.
  if ([...ci.checks, ...ci.runs].some(x => x.status !== 'completed')) return false
  const checks = latestBy(ci.checks, x => x.app + ':' + x.name, x => x.started)
  const runs = latestBy(ci.runs, x => x.workflow, x => x.updated)
  const statuses = latestBy(ci.statuses, x => x.context, x => x.updated)
  return checks.some(x => x.conclusion === 'success') && runs.some(x => x.conclusion === 'success') &&
    [...checks, ...runs].every(x => x.status === 'completed' && ['success','skipped','neutral'].includes(x.conclusion)) &&
    statuses.every(x => x.state === 'success')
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
export function evaluate(s, { requireLearning = true } = {}) {
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  fail(Array.isArray(s.threads) && s.threads.every(t => t.isResolved === true), 'PR-READY-01')
  fail(Array.isArray(s.reviews) && s.reviews.every(r => ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r.state)), 'PR-READY-02')
  const reports = reviewState(s)
  fail(!!reports, 'PR-READY-03')
  fail(s.draft === false, 'PR-READY-04')
  fail(s.mergeable === 'MERGEABLE', 'PR-READY-05')
  fail(sha(s.head) && sha(s.base) && s.base === s.main && s.baseRef === 'main' && s.behind === 0 && s.state === 'OPEN', 'PR-READY-06')
  // PR-READY-07 (Codex) intentionally removed: Codex is optional feedback.
  // Its comments, when present, are ordinary trusted/untrusted feedback in the
  // inventory below; absence or a usage-limit failure never blocks merge.
  const gap = gapState(s)
  fail(!!gap, 'PR-GAP-01')
  if (requireLearning) {
    let v
    try { v = readSlot(s.body).value } catch { /* malformed slot blocks */ }
    fail(validInput(v) && v.phase === 'final' && v.head === s.head && v.base === s.base &&
      v.evidenceVersion === evidenceVersion(s) && !!reports && ciSettled(s.ci), 'PR-READY-08')
  }
  return { failures, reports, gapReports: gap }
}
// Bind the Lead's semantic assessment to every observable feedback record, not just resolved threads.
// Keep this distinct from the final learning fingerprint: CI progress alone is not new feedback.
export function feedbackInventory(s) {
  if (!Number.isSafeInteger(s.pr) || s.pr < 1 || !sha(s.head) || !sha(s.base) ||
      !sha(s.main) || typeof s.draft !== 'boolean' ||
      ![s.comments, s.inline, s.submitted, s.threads, s.reviews, s.timeline, s.reactions].every(Array.isArray))
    throw Error('Incomplete PR feedback metadata')
  const items = []
  const keys = new Set()
  function add(kind, id, record, state, adverse = false, active = false) {
    const key = kind + ':' + id
    if (keys.has(key)) throw Error('Duplicate feedback identity: ' + key)
    keys.add(key)
    items.push({ key, version: digest([kind, record]), state, adverse, active })
  }
  function isAdverse(c) {
    if (c.state === 'CHANGES_REQUESTED') return true
    if (trusted(c) && reportLike(c)) {
    const r = parseReview({ ...c, updated_at: timestamp(c) })
    return !r || r.target !== REPO + ' PR #' + s.pr || r.verdict !== 'PASS' ||
      r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
      r.reviewFingerprint !== reviewDiffFingerprint(s) ||
      /\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
    }
    if (trusted(c) && gap2Like(c)) {
      const r = parseGapReportV2({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== REPO + ' PR #' + s.pr || r.verdict !== 'GAP PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        r.independence !== 'VERIFIED' || r.read_only !== 'true' ||
        r.feedbackVersion !== gapFeedbackVersion(s) ||
        r.ciEvidenceFingerprint !== ciEvidenceFingerprint(s.ci) ||
        /\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
    }
    if (trusted(c) && gapLike(c)) {
      const r = parseGapReport({ ...c, updated_at: timestamp(c) })
      return !r || r.target !== REPO + ' PR #' + s.pr || r.verdict !== 'GAP PASS' ||
        r.required_proof !== 'VERIFIED' || r.findings !== 'none' ||
        r.independence !== 'VERIFIED' || r.read_only !== 'true' ||
        /\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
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
      if (!Number.isSafeInteger(c?.id) || c.id < 1 || !time(timestamp(c)) ||
          !(typeof c.body === 'string' || (kind === 'submitted' && c.body === null)))
        throw Error('Incomplete ' + kind + ' feedback record')
      add(kind, c.id, c, c.state ?? 'COMMENT', isAdverse(c))
    }
  }
  for (const t of s.threads) {
    if (!nonempty(t?.id) || typeof t.isResolved !== 'boolean') throw Error('Incomplete review thread')
    add('thread', t.id, t, t.isResolved ? 'RESOLVED' : 'UNRESOLVED', !t.isResolved, !t.isResolved)
  }
  for (const r of s.reviews) {
    if (!nonempty(r?.state) || !(nonempty(r.id) || (r.id == null && r.state === 'CHANGES_REQUESTED')))
      throw Error('Incomplete latest review opinion')
    const active = !['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r.state)
    add('opinion', r.id ?? 'aggregate', r, r.state, active, active)
  }
  items.sort((a, b) => a.key.localeCompare(b.key))
  const identity = { pr: s.pr, head: s.head, base: s.base, main: s.main, baseRef: s.baseRef,
    behind: s.behind, state: s.state, draft: s.draft, mergeable: s.mergeable }
  const feedbackVersion = digest({ ...identity, body: readSlot(s.body).prefix.trimEnd(),
    items, timeline: triggerEvents(s), reactions: s.reactions })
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
    a?.feedbackVersion === inventory.feedbackVersion, 'PR-FEEDBACK-IDENTITY')
  fail(mode === 'normal' || (stage === 'pre-review' && mode === 'reconcile'), 'PR-FEEDBACK-MODE')
  const entries = Array.isArray(a?.dispositions) ? a.dispositions : []
  const byKey = new Map()
  for (const entry of entries) {
    if (!entry || !nonempty(entry.key) || byKey.has(entry.key)) failures.push('PR-FEEDBACK-DUPLICATE-OR-INVALID')
    else byKey.set(entry.key, entry)
  }
  fail(Array.isArray(a?.dispositions) && entries.length === inventory.items.length &&
    byKey.size === inventory.items.length, 'PR-FEEDBACK-COVERAGE')
  let awaiting = 0
  const allowed = ['informational', 'fixed', 'not-a-defect', 'tracked-out-of-scope', 'awaiting-independent-confirmation']
  const reconciliation = stage === 'pre-review' && mode === 'reconcile'
  for (const item of inventory.items) {
    const entry = byKey.get(item.key)
    const waiting = entry?.status === 'awaiting-independent-confirmation'
    if (waiting) awaiting++
    fail(entry?.version === item.version && allowed.includes(entry.status) &&
      nonempty(entry.evidence) && entry.evidence.length <= 1200 &&
      (!item.adverse || entry.status !== 'informational') &&
      (entry.status !== 'tracked-out-of-scope' ||
        (Number.isSafeInteger(entry.issue) && entry.issue > 0 && nonempty(entry.owner))) &&
      (!waiting || reconciliation) &&
      (!item.active || (waiting && reconciliation &&
        ['UNRESOLVED', 'CHANGES_REQUESTED'].includes(item.state))),
    'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
  }
  if (reconciliation) fail(awaiting > 0, 'PR-FEEDBACK-RECONCILIATION-EMPTY')
  const required = stage === 'pre-review' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-05', 'PR-READY-06'] :
    stage === 'pre-ready' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-03', 'PR-READY-05', 'PR-READY-06'] : null
  for (const id of evaluate(s, { requireLearning: stage === 'check' }).failures) {
    if (required && !required.includes(id)) continue
    // Final GAP is the last pre-merge step (after CI settles); pre-ci must not demand it yet.
    if (stage === 'pre-ci' && id === 'PR-GAP-01') continue
    // A reviewer may be required to confirm a correction before a native request/thread can close.
    // Only the explicit reconciliation mode may pass this step; the exact active records above
    // must each have correction/challenge evidence. All subsequent delivery gates remain strict.
    if (reconciliation && ['PR-READY-01', 'PR-READY-02'].includes(id)) continue
    failures.push(id)
  }
  if (stage === 'pre-ready') fail(s.draft === true, 'PR-FEEDBACK-READY-REQUIRES-DRAFT')
  return { failures, mode: reconciliation ? 'reconcile' : 'normal', pr: inventory.pr,
    head: inventory.head, base: inventory.base, feedbackVersion: inventory.feedbackVersion }
}

export function makeRecord(s, input, phase) {
  if (!validInput(input) || !['interim', 'final', 'observation'].includes(phase)) throw Error('Invalid learning input')
  const context = analysisContext(s)
  if (input.head !== context.head || input.base !== context.base || input.evidenceVersion !== context.evidenceVersion)
    throw Error('Analyzed evidence changed; refresh snapshot and repeat learning analysis')
  if (phase === 'final' && (evaluate(s, { requireLearning: false }).failures.length || !ciSettled(s.ci)))
    throw Error('Final checkpoint requires completed review gates and settled CI')
  if (phase === 'observation' && s.state !== 'MERGED') throw Error('Post-merge observation requires merged PR')
  if (phase === 'interim' && s.state !== 'OPEN') throw Error('Interim checkpoint requires open PR')
  return { phase, ...context,
    dedupChecked: true, disposition: input.disposition, summary: input.summary, search: input.search,
    ...(input.disposition === 'no-proposal' ? {} : { mechanism: input.mechanism, proposal: input.proposal }) }
}
function gh(args, input) {
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 }))
}
export function client(run = gh) {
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
  function read(pr) {
    const p = run(['pr', 'view', String(pr), '--repo', REPO, '--json',
      'headRefOid,baseRefOid,baseRefName,isDraft,mergeable,state,reviewDecision,body,author,createdAt'])
    if (!sha(p.headRefOid) || !sha(p.baseRefOid)) throw Error('Invalid PR revisions')
    const root = 'repos/' + REPO
    const main = api(root + '/branches/main').commit.sha
    const comparison = api(root + '/compare/' + p.baseRefOid + '...' + p.headRefOid)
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
    const byId = (a,b) => a.id - b.id
    const checks = pages(root + '/commits/' + p.headRefOid + '/check-runs?per_page=100&filter=all', 'check_runs')
      .map(x => ({id:x.id, app:x.app?.id, name:x.name, status:x.status, conclusion:x.conclusion,
        started:x.started_at, completed:x.completed_at})).sort(byId)
    const runs = pages(root + '/actions/runs?head_sha=' + p.headRefOid + '&event=pull_request&per_page=100', 'workflow_runs')
      .map(x => ({id:x.id, workflow:x.workflow_id, attempt:x.run_attempt, status:x.status,
        conclusion:x.conclusion, updated:x.updated_at})).sort(byId)
    const statuses = pages(root + '/commits/' + p.headRefOid + '/statuses?per_page=100')
      .map(x => ({id:x.id,context:x.context,state:x.state,updated:x.updated_at})).sort(byId)
    if ([...checks,...runs,...statuses].some(x => !Number.isSafeInteger(x.id))) throw Error('Invalid CI metadata')
    const ci = { checks, runs, statuses }
    if (p.reviewDecision === 'CHANGES_REQUESTED') reviews.push({ state: 'CHANGES_REQUESTED' })
    return { pr, head: p.headRefOid, base: p.baseRefOid, main, baseRef: p.baseRefName, state: p.state,
      draft: p.isDraft, mergeable: p.mergeable, behind: comparison.behind_by, reviews, threads, comments, timeline,
      inline, submitted, reactions, ci, body: p.body, author: p.author?.login, createdAt: p.createdAt, prFiles }
  }
  function load(pr) {
    const first = read(pr), second = read(pr)
    // CI progress alone is not feedback-evidence drift (same invariant as
    // feedbackVersion): concurrent runs legitimately add/update check entries
    // between the two reads. Compare everything except volatile CI metadata;
    // a settled-vs-running transition is still caught downstream by ciSettled.
    const stable = s => ({ ...s, ci: undefined })
    if (digest(stable(first)) !== digest(stable(second))) throw Error('PR evidence changed during check; retry from a fresh read')
    return second
  }
  function record(pr, input, phase) {
    const s = load(pr)
    if (s.author !== api('user').login) throw Error('Only the accountable PR author may update its learning slot')
    const value = makeRecord(s, input, phase), body = writeSlot(s.body, value)
    if (body === s.body) return 'unchanged'
    if (digest(s) !== digest(load(pr))) throw Error('PR changed before write')
    // One PR-body slot prevents duplicate creation. Single writer remains mandatory; PATCH is not CAS.
    run(['api', 'repos/' + REPO + '/pulls/' + pr, '--method', 'PATCH', '--input', '-'], JSON.stringify({ body }))
    const after = load(pr)
    if (after.body !== body || evidenceVersion(after) !== value.evidenceVersion ||
        (phase === 'final' && evaluate(after).failures.length)) throw Error('Evidence changed during write')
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
  if (!Number.isSafeInteger(pr) || pr < 1 || extra.length ||
      !((['snapshot', 'pre-resume'].includes(command) && !phase && !file) ||
        (stages.includes(command) && phase && !file) ||
        (command === 'record' && ['interim', 'final', 'observation'].includes(phase) && file)))
    throw Error('Usage: review-gate.mjs <snapshot|pre-resume> <PR> | <pre-review|pre-ready|pre-ci|check> <PR> <assessment.json> | record <PR> <interim|final|observation> <JSON file>')
  const c = client()
  if (command === 'record') {
    console.log('Learning checkpoint: ' + withRecordLock(pr, () => c.record(pr, JSON.parse(readFileSync(file, 'utf8')), phase)))
    return
  }
  const s = c.load(pr)
  if (command === 'snapshot') {
    console.log(JSON.stringify({ ...analysisContext(s), gapFeedbackVersion: gapFeedbackVersion(s),
      ciEvidenceFingerprint: ciEvidenceFingerprint(s.ci), reviewFingerprint: reviewDiffFingerprint(s),
      ci: s.ci, reports: reviewState(s), failures: evaluate(s).failures }))
    return
  }
  if (command === 'pre-resume') {
    console.log(JSON.stringify(feedbackInventory(s)))
    return
  }
  const result = evaluateStage(s, command, JSON.parse(readFileSync(phase, 'utf8')))
  if (result.failures.length) throw Error(result.failures.join(', '))
  const { mode, pr: number, head, base, feedbackVersion } = result
  console.log(JSON.stringify({ stage: command, result: mode === 'reconcile' ? 'RECONCILIATION ONLY' : 'GREEN',
    mode, pr: number, head, base, feedbackVersion }))
  if (mode === 'reconcile') console.log('Independent confirmation only; no ready, final CI or merge authorization.')
  else console.log('Stage metadata passed; separately verify applicable source, CI, scope and protections.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
