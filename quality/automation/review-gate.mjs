import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const REPO = 'DenizOner/DogruAdres'
const LEARNING = '<!-- da-learning-checkpoint:v1 -->'
const CODEX = '<!-- codex-pull-request-review-summary -->'
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const trusted = c => c.user?.type === 'User' &&
  ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)
const marked = (c, marker) => typeof c.body === 'string' && c.body.startsWith(marker + '\n')
const nonempty = s => typeof s === 'string' && s.trim().length > 0
const sameTarget = (a, b) => a.head === b.head && a.base === b.base

export function parseReview(comment) {
  if (!trusted(comment) || !marked(comment, 'REVIEW-PROVENANCE-v1')) return null
  const fields = {}
  for (const name of ['HEAD_SHA', 'base_SHA', 'target', 'writers', 'reviewer', 'transport', 'inspected', 'coverage', 'evidence', 'findings', 'verdict']) {
    const matches = comment.body.split('\n').filter(line => line.startsWith(name + ':'))
    if (matches.length !== 1) return null
    fields[name] = matches[0].slice(name.length + 1).trim()
    if (!fields[name]) return null
  }
  if (!sha(fields.HEAD_SHA) || !sha(fields.base_SHA) ||
      !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(fields.verdict)) return null
  return fields
}

export function codexReview(comments, head) {
  const summaries = comments.filter(c => c.user?.login === 'chatgpt-codex-connector[bot]' &&
    c.user?.type === 'Bot' && marked(c, CODEX))
  if (summaries.length !== 1) return null
  const c = summaries[0]
  const matches = c.body.split('\n').filter(line => line.startsWith('<!-- codex-review-state:v1 '))
  if (matches.length !== 1 || !matches[0].endsWith(' -->')) return null
  try {
    const state = JSON.parse(matches[0].slice('<!-- codex-review-state:v1 '.length, -4)).code_review
    if (state?.commit_sha !== head || state.status !== 'completed' ||
        typeof state.has_any_findings !== 'boolean' || state.has_unresolved_findings !== false ||
        !nonempty(c.updated_at) || !Number.isSafeInteger(c.id)) return null
    return { id: c.id, updatedAt: c.updated_at }
  } catch { return null }
}

const statuses = ['no-proposal', 'existing-proposal', 'proposal-pending', 'approved', 'rejected', 'implemented', 'measured']
export function validLearning(value, snapshot, codex) {
  return !!value && sha(value.head) && sha(value.base) && sameTarget(value, snapshot) &&
    !!codex && value.codexId === codex.id && value.codexUpdatedAt === codex.updatedAt &&
    value.dedupChecked === true && statuses.includes(value.disposition) &&
    nonempty(value.summary) && value.summary.length <= 1000 &&
    (value.disposition === 'no-proposal' ||
      (typeof value.mechanism === 'string' && /^[a-z0-9][a-z0-9-]{2,100}$/.test(value.mechanism) &&
       nonempty(value.proposal) && value.proposal.length <= 300))
}
export function learningBody(value) {
  return LEARNING + '\n' + JSON.stringify(value, null, 2)
}
function parseLearning(comment) {
  if (!trusted(comment) || !marked(comment, LEARNING)) return null
  try { return JSON.parse(comment.body.slice(LEARNING.length + 1)) } catch { return null }
}

export function evaluate(snapshot, { requireLearning = true } = {}) {
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  fail(Array.isArray(snapshot.threads) && snapshot.threads.every(t => t.isResolved === true), 'PR-READY-01')
  fail(Array.isArray(snapshot.reviews) && snapshot.reviews.every(r =>
    ['APPROVED', 'DISMISSED', 'COMMENTED'].includes(r.state)), 'PR-READY-02')
  const comments = Array.isArray(snapshot.comments) ? snapshot.comments : []
  const reports = comments.filter(c => trusted(c) && marked(c, 'REVIEW-PROVENANCE-v1'))
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')) || b.id - a.id)
  const latest = reports.length ? parseReview(reports[0]) : null
  fail(latest?.verdict === 'PASS' && latest.HEAD_SHA === snapshot.head &&
    latest.base_SHA === snapshot.base && latest.target === REPO + ' PR #' + snapshot.pr, 'PR-READY-03')
  fail(snapshot.draft === false, 'PR-READY-04')
  fail(snapshot.mergeable === 'MERGEABLE', 'PR-READY-05')
  fail(sha(snapshot.head) && sha(snapshot.base) && snapshot.base === snapshot.main &&
    snapshot.baseRef === 'main' && snapshot.behind === 0 && snapshot.state === 'OPEN', 'PR-READY-06')
  const codex = codexReview(comments, snapshot.head)
  fail(!!codex, 'PR-READY-07')
  const records = comments.filter(c => marked(c, LEARNING))
  if (requireLearning) fail(records.length === 1 &&
    validLearning(parseLearning(records[0]), snapshot, codex), 'PR-READY-08')
  return { failures, codex, records }
}

export function recordAction(records, login, body) {
  if (records.length > 1) throw Error('Duplicate learning records: reconcile manually without losing evidence')
  if (!records.length) return { action: 'create' }
  const c = records[0]
  if (!trusted(c) || c.user.login !== login || !Number.isSafeInteger(c.id))
    throw Error('Existing learning record must be updated by its authorized author')
  return c.body === body ? { action: 'unchanged', id: c.id } : { action: 'update', id: c.id }
}

function gh(args, input) {
  const stdout = execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
  return JSON.parse(stdout)
}
function api(path) { return gh(['api', path]) }
function pages(path) {
  const result = gh(['api', '--paginate', '--slurp', path])
  if (!Array.isArray(result) || !result.every(Array.isArray)) throw Error('Invalid paginated response')
  return result.flat()
}
function prState(pr) {
  return gh(['pr', 'view', String(pr), '--repo', REPO, '--json',
    'headRefOid,baseRefOid,baseRefName,isDraft,mergeable,state,reviewDecision'])
}
function load(pr) {
  const p = prState(pr)
  if (!sha(p.headRefOid) || !sha(p.baseRefOid)) throw Error('Invalid PR revisions')
  const main = api('repos/' + REPO + '/branches/main').commit.sha
  const comparison = api('repos/' + REPO + '/compare/' + p.baseRefOid + '...' + p.headRefOid)
  const comments = pages('repos/' + REPO + '/issues/' + pr + '/comments?per_page=100')
  const readConnection = (name, fields) => {
    const query = 'query($owner:String!,$repo:String!,$pr:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$pr){' +
      name + '(first:100,after:$endCursor){nodes{' + fields + '} pageInfo{hasNextPage endCursor}}}}}'
    const result = gh(['api', 'graphql', '--paginate', '--slurp', '-f', 'query=' + query,
      '-f', 'owner=DenizOner', '-f', 'repo=DogruAdres', '-F', 'pr=' + pr])
    if (!Array.isArray(result) || !result.length || result.some(x => x.errors))
      throw Error('Incomplete ' + name)
    const connections = result.map(x => x.data.repository.pullRequest[name])
    if (connections.at(-1).pageInfo.hasNextPage !== false ||
        connections.some(x => !Array.isArray(x.nodes))) throw Error('Incomplete pagination: ' + name)
    return connections.flatMap(x => x.nodes)
  }
  const threads = readConnection('reviewThreads', 'isResolved')
  const reviews = readConnection('latestOpinionatedReviews', 'state')
  if (p.reviewDecision === 'CHANGES_REQUESTED') reviews.push({ state: 'CHANGES_REQUESTED' })
  const after = prState(pr)
  if (JSON.stringify(p) !== JSON.stringify(after) ||
      main !== api('repos/' + REPO + '/branches/main').commit.sha) throw Error('PR/base changed during check')
  return { pr, head: p.headRefOid, base: p.baseRefOid, main, baseRef: p.baseRefName, state: p.state,
    draft: p.isDraft, mergeable: p.mergeable, behind: comparison.behind_by, reviews,
    comments, threads }
}

function main() {
  const [command, rawPr, file] = process.argv.slice(2)
  const pr = Number(rawPr)
  if (!['check', 'record'].includes(command) || !Number.isSafeInteger(pr) || pr < 1 ||
      (command === 'record' && !file)) throw Error('Usage: review-gate.mjs check <PR> | record <PR> <JSON file>')
  const snapshot = load(pr)
  const result = evaluate(snapshot, { requireLearning: command === 'check' })
  if (result.failures.length) throw Error(result.failures.join(', '))
  if (command === 'record') {
    const input = JSON.parse(readFileSync(file, 'utf8'))
    // Bind the actual current revisions and completed external review; never accept caller-supplied ones.
    const value = { head: snapshot.head, base: snapshot.base, codexId: result.codex.id,
      codexUpdatedAt: result.codex.updatedAt, dedupChecked: input.dedupChecked,
      disposition: input.disposition, summary: input.summary,
      ...(input.disposition === 'no-proposal' ? {} : { mechanism: input.mechanism, proposal: input.proposal }) }
    if (!validLearning(value, snapshot, result.codex)) throw Error('Invalid learning checkpoint')
    const body = learningBody(value)
    const plan = recordAction(result.records, api('user').login, body)
    if (plan.action !== 'unchanged') {
      const path = plan.action === 'create' ? 'repos/' + REPO + '/issues/' + pr + '/comments' :
        'repos/' + REPO + '/issues/comments/' + plan.id
      gh(['api', path, '--method', plan.action === 'create' ? 'POST' : 'PATCH', '--input', '-'], JSON.stringify({ body }))
    }
    const verified = evaluate(load(pr))
    if (verified.failures.length) throw Error(verified.failures.join(', '))
    if (verified.records[0].body !== body) throw Error('Learning record changed during write')
    console.log('Learning checkpoint: ' + plan.action)
  }
  console.log('Review record gates GREEN for ' + snapshot.head + '; independently verify real CI, scope and protections before merge.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) {
    console.error('BLOCKED: ' + error.message)
    process.exitCode = 1
  }
}
