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
  fail(!!codex, 'PR-READY-07')
  if (requireLearning) {
    let v
    try { v = readSlot(s.body).value } catch { /* malformed slot blocks */ }
    fail(validInput(v) && v.phase === 'final' && v.head === s.head && v.base === s.base &&
      v.evidenceVersion === evidenceVersion(s) && !!reports && !!codex && ciSettled(s.ci), 'PR-READY-08')
  }
  return { failures, reports, codex }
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
  const [command, rawPr, phase, file] = process.argv.slice(2), pr = Number(rawPr)
  if (!['check', 'pre-ci', 'snapshot', 'record'].includes(command) || !Number.isSafeInteger(pr) || pr < 1 ||
      (command === 'record' && !file)) throw Error('Usage: review-gate.mjs <snapshot|pre-ci|check> <PR> | record <PR> <interim|final|observation> <JSON file>')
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
  const result = evaluate(s, { requireLearning: command === 'check' })
  if (result.failures.length) throw Error(result.failures.join(', '))
  console.log((command === 'pre-ci' ? 'Review pre-CI gates' : 'Review record gates') + ' GREEN for ' + s.head + '; independently verify real CI, scope and protections before merge.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
