import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = 'DenizOner/DogruAdres'
const START = '<!-- da-learning-checkpoint:v1 -->', END = '<!-- /da-learning-checkpoint:v1 -->'
const CODEX = '<!-- codex-pull-request-review-summary -->', REPORT = 'REVIEW-PROVENANCE-v1'
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v)
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v))
const nonempty = v => typeof v === 'string' && v.trim().length > 0
const trusted = c => c.user?.type === 'User' && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)
const bot = c => c.user?.login === 'chatgpt-codex-connector[bot]' && c.user?.type === 'Bot'
const marked = (c, marker) => typeof c.body === 'string' && c.body.startsWith(marker + '\n')
const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export const version = c => String(c.id) + ':' + digest([c.updated_at, c.body])
const trigger = c => !bot(c) && /@codex\s+(?:review|security review)\b/i.test(c.body ?? '')
const codeTrigger = c => !bot(c) && /@codex\s+review\b/i.test(c.body ?? '')
const securityTrigger = c => !bot(c) && /@codex\s+security review\b/i.test(c.body ?? '')
const timestamp = c => c.updated_at ?? c.submitted_at ?? c.created_at
const reportLike = c => typeof c.body === 'string' && /^(?:#{1,6}\s+)?REVIEW-PROVENANCE-v1\b/.test(c.body)
const discussion = s => [...s.comments, ...s.inline, ...s.submitted]
const triggerEvents = s => s.timeline.filter(e => ['ready_for_review', 'reopened', 'base_ref_changed'].includes(e.event))
const fields = ['target', 'HEAD_SHA', 'base_SHA', 'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'required_proof', 'resolves', 'verdict']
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
  if (!trusted(c) || !marked(c, REPORT) || !Number.isSafeInteger(c.id) || !time(c.updated_at)) return null
  const r = {}
  for (const name of fields) {
    const matches = c.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1 || !matches[0].slice(name.length + 1).trim()) return null
    r[name] = matches[0].slice(name.length + 1).trim()
  }
  if (!sha(r.HEAD_SHA) || !sha(r.base_SHA) || !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(r.verdict) ||
      !['VERIFIED', 'INCOMPLETE'].includes(r.required_proof) ||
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

function reviewState(s) {
  const reports = [...s.comments, ...s.submitted.map(c => ({ ...c, updated_at: timestamp(c) }))]
    .filter(c => trusted(c) && reportLike(c))
  const target = REPO + ' PR #' + s.pr
  const current = reports.map(c => ({ c, r: parseReview(c) }))
    .filter(x => !x.r || x.r.target !== target || (x.r.HEAD_SHA === s.head && x.r.base_SHA === s.base))
  const validPass = ({ r }) => r?.target === target && r.verdict === 'PASS' &&
    r.required_proof === 'VERIFIED' && r.findings === 'none' &&
    !/\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer)
  const passes = current.filter(validPass)
  if (!passes.length) return null
  // Invalid positive reports are adverse evidence too. Untrusted comments are not review authority.
  if (current.filter(x => !validPass(x)).some(({ c }) => !passes.some(({ c: p, r }) =>
    time(c.updated_at) && Date.parse(p.updated_at) > Date.parse(c.updated_at) &&
    r.resolves.split(',').includes(version(c))))) return null
  return current.map(({ c }) => version(c)).sort()
}

export function codexReview(s) {
  const summaries = s.comments.filter(c => bot(c) && marked(c, CODEX))
  if (summaries.length !== 1) return null
  const c = summaries[0]
  const lines = c.body.split('\n').filter(line => line.startsWith('<!-- codex-review-state:v1 '))
  if (lines.length !== 1 || !lines[0].endsWith(' -->')) return null
  try {
    const states = JSON.parse(lines[0].slice('<!-- codex-review-state:v1 '.length, -4))
    const code = states.code_review, security = states.security_review
    const complete = state => state?.commit_sha === s.head && state.status === 'completed' &&
      typeof state.has_any_findings === 'boolean' && state.has_unresolved_findings === false
    if (!complete(code) || !time(c.updated_at) || !Number.isSafeInteger(c.id) ||
        !Array.isArray(s.timeline) || !Array.isArray(s.reactions)) return null
    function completedAt(label) {
      const rows = c.body.split('\n').filter(line => line.startsWith('|') && line.includes(label))
      const stamps = rows.length === 1 ? [...rows[0].matchAll(/<relative-time datetime="([^"]+)"/g)] : []
      return stamps.length === 1 && time(stamps[0][1]) ? stamps[0][1] : null
    }
    const completed = completedAt('Code Review')
    if (!completed) return null
    const requests = discussion(s)
    const triggers = [s.createdAt, ...triggerEvents(s).map(e => e.created_at), ...requests.filter(codeTrigger).map(timestamp)]
    if (triggers.some(t => !time(t) || Date.parse(t) >= Date.parse(completed))) return null
    const securityRequests = requests.filter(securityTrigger).map(timestamp)
    const securityActive = securityRequests.length || (security?.status != null)
    const codeDone = Date.parse(completed)
    let securityDone = null
    if (securityActive) {
      const finished = completedAt('Security Review')
      if (!complete(security) || !finished ||
          securityRequests.some(t => !time(t) || Date.parse(t) >= Date.parse(finished))) return null
      securityDone = Date.parse(finished)
    }
    // Activity without a reliable review-type association must be newer than neither completion.
    const earliest = Math.min(codeDone, securityDone ?? codeDone)
    if (s.reactions.some(x => bot(x) && x.content === 'eyes' &&
      (!time(x.created_at) || Date.parse(x.created_at) >= earliest))) return null
    if (s.comments.some(x => bot(x) && x.id !== c.id &&
      /usage limit|review failed|review.*(?:queued|in progress)/i.test(x.body ?? '') &&
      (!time(x.updated_at) || Date.parse(x.updated_at) >= earliest))) return null
    return { version: version(c), completed }

  } catch { return null }
}

// One-off PO-approved alternative when the Codex service itself is unavailable
// (verified usage-limit evidence). Fail-closed: an exact PR/HEAD/base marker
// comment, Codex limit evidence, and at least two distinct-reviewer valid
// PASS reports on the exact HEAD/base are all required. This never counts as
// a Codex PASS and grants no merge/deploy/cleanup authority by itself.
export function codexFallback(s) {
  if (!Array.isArray(s.comments) || !Array.isArray(s.timeline) || !Array.isArray(s.inline) ||
      !Array.isArray(s.submitted) || !Array.isArray(s.reactions) || !time(s.createdAt)) return false
  const marker = `CODEX-FALLBACK-EXCEPTION-v1 PR=${s.pr} HEAD=${s.head} BASE=${s.base}`
  const markers = s.comments.filter(c => trusted(c) && typeof c.body === 'string' &&
    c.body.split('\n')[0] === marker)
  if (markers.length !== 1 || !time(markers[0].updated_at)) return false
  // Attempt floor: latest Codex attempt signal (both trigger kinds, timeline
  // attempt events, exception marker, PR creation). Unparseable fails closed.
  const attemptTimes = [
    ...discussion(s).filter(codeTrigger).map(timestamp),
    ...discussion(s).filter(securityTrigger).map(timestamp),
    ...triggerEvents(s).map(e => e.created_at),
  ]
  if (attemptTimes.some(t => !time(t))) return false
  const floor = Math.max(Date.parse(markers[0].updated_at),
    ...attemptTimes.map(Date.parse), Date.parse(s.createdAt))
  if (!Number.isFinite(floor)) return false
  // Mirror codexReview strictness for summaries: at most one marked summary,
  // exactly one prefix state line, terminated, plain-object state, required
  // string commit_sha/status on code_review, present keys on security_review.
  // Any completed exact-HEAD code/security review blocks; a running or queued
  // exact-HEAD review at/after the floor is a pending attempt and also blocks.
  const summaries = s.comments.filter(c => bot(c) && marked(c, CODEX))
  if (summaries.length > 1) return false
  for (const c of summaries) {
    const lines = c.body.split('\n').filter(l => l.startsWith('<!-- codex-review-state:v1 '))
    if (lines.length !== 1 || !lines[0].endsWith(' -->')) return false
    let st
    try { st = JSON.parse(lines[0].slice('<!-- codex-review-state:v1 '.length, -4)) } catch { return false }
    if (!st || typeof st !== 'object' || Array.isArray(st)) return false
    if (!st.code_review || typeof st.code_review !== 'object' || Array.isArray(st.code_review) ||
        typeof st.code_review.commit_sha !== 'string' || typeof st.code_review.status !== 'string') return false
    if (st.security_review !== undefined &&
        (!st.security_review || typeof st.security_review !== 'object' || Array.isArray(st.security_review) ||
         !('commit_sha' in st.security_review) || !('status' in st.security_review))) return false
    for (const review of [st.code_review, st.security_review]) {
      if (review?.commit_sha === s.head && review?.status === 'completed') return false
      if (review?.commit_sha === s.head && ['running', 'queued', 'in_progress'].includes(review?.status) &&
          (!time(c.updated_at) || Date.parse(c.updated_at) >= floor)) return false
    }
  }
  // A bot "eyes" reaction at/after the floor signals a newer pending attempt.
  if (s.reactions.some(x => bot(x) && x.content === 'eyes' &&
      (!time(x.created_at) || Date.parse(x.created_at) >= floor))) return false
  // Queued/in-progress bot activity at/after the floor is a pending attempt.
  if (s.comments.some(c => bot(c) && !marked(c, CODEX) && time(c.updated_at) &&
      Date.parse(c.updated_at) >= floor && /\bqueued\b|\bin progress\b/i.test(c.body ?? ''))) return false
  if (!s.comments.some(c => bot(c) && /usage limits?/i.test(c.body ?? '') &&
      time(c.updated_at) && Date.parse(c.updated_at) >= floor)) return false
  const target = REPO + ' PR #' + s.pr
  const reviewers = new Set()
  for (const c of s.comments) {
    const r = parseReview(c)
    if (r && r.target === target && r.HEAD_SHA === s.head && r.base_SHA === s.base &&
        r.verdict === 'PASS' && r.required_proof === 'VERIFIED' && r.findings === 'none' &&
        !/\b(?:UNVERIFIED|UNKNOWN|INCOMPLETE|BLOCKED)\b/i.test(r.writers + ' ' + r.reviewer))
      reviewers.add(r.reviewer.trim().replace(/\s+/gu, ' ').toLowerCase())
  }
  return reviewers.size >= 2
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
  const codex = codexReview(s)
  const fallback = !codex && codexFallback(s)
  fail(!!codex || fallback, 'PR-READY-07')
  if (requireLearning) {
    let v
    try { v = readSlot(s.body).value } catch { /* malformed slot blocks */ }
    fail(validInput(v) && v.phase === 'final' && v.head === s.head && v.base === s.base &&
      v.evidenceVersion === evidenceVersion(s) && !!reports && (!!codex || fallback) && ciSettled(s.ci), 'PR-READY-08')
  }
  return { failures, reports, codex, codexFallback: fallback }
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
      inline, submitted, reactions, ci, body: p.body, author: p.author?.login, createdAt: p.createdAt }
  }
  function load(pr) {
    const first = read(pr), second = read(pr)
    if (digest(first) !== digest(second)) throw Error('PR evidence changed during check; retry from a fresh read')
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
    console.log(JSON.stringify({ ...analysisContext(s), ci: s.ci, reports: reviewState(s), failures: evaluate(s).failures }))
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
