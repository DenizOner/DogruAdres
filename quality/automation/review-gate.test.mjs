import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, learningBody, recordAction, validLearning } from './review-gate.mjs'

const head = 'a'.repeat(40), base = 'b'.repeat(40)
const user = { login: 'maintainer', type: 'User' }
const comment = (body, id = 1, updated_at = '2026-01-01T00:00:00Z') =>
  ({ id, body, updated_at, user, author_association: 'OWNER' })
const review = (verdict = 'PASS', revision = head, against = base) => comment([
  'REVIEW-PROVENANCE-v1', 'target: DenizOner/DogruAdres PR #1',
  'HEAD_SHA: ' + revision, 'base_SHA: ' + against, 'writers: writer',
  'reviewer: separate session', 'transport: relay', 'inspected: source',
  'coverage: tested scenarios', 'evidence: checks', 'findings: none', 'verdict: ' + verdict
].join('\n'))
const codex = (overrides = {}) => ({
  ...comment('<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' +
    JSON.stringify({ code_review: { commit_sha: head, status: 'completed', has_any_findings: false,
      has_unresolved_findings: false, ...overrides } }) + ' -->', 2),
  user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' }
})
const learning = { head, base, codexId: 2, codexUpdatedAt: codex().updated_at,
  dedupChecked: true, disposition: 'no-proposal', summary: 'No enduring change supported.' }
const good = () => ({ pr: 1, head, base, main: base, baseRef: 'main', behind: 0, state: 'OPEN',
  draft: false, mergeable: 'MERGEABLE', reviews: [], threads: [],
  comments: [review(), codex(), comment(learningBody(learning), 3)] })
function blocked(snapshot, id) { assert.ok(evaluate(snapshot).failures.includes(id)) }

test('all record gates pass; no proposal is legitimate', () => assert.deepEqual(evaluate(good()).failures, []))
test('missing, pending, stale, malformed and unresolved Codex never pass', () => {
  for (const bot of [null, codex({ status: 'running' }), codex({ commit_sha: base }),
    codex({ has_unresolved_findings: true }), codex({ has_unresolved_findings: null }),
    { ...codex(), user }, { ...codex(), body: '<!-- codex-pull-request-review-summary -->\ninvalid' }]) {
    const s = good(); s.comments = [review(), ...(bot ? [bot] : [])]
    blocked(s, 'PR-READY-07')
  }
  const s = good(); s.comments.push(codex()); blocked(s, 'PR-READY-07')
})
test('latest independent report must be valid and exact, not a prefix or old PASS', () => {
  for (const r of [review('BLOCKED'), review('CHANGES REQUIRED'), review('PASS', head.slice(0,7)),
    review('PASS', base), review('PASS', head, head),
    comment(review().body.replace('coverage: tested scenarios\n', '')),
    { ...review(), author_association: 'NONE' }]) {
    const s = good(); s.comments[0] = r; blocked(s, 'PR-READY-03')
  }
  const s = good(); s.comments.push({ ...review('CHANGES REQUIRED'), id: 9 }); blocked(s, 'PR-READY-03')
})
test('existing readiness constraints remain fail closed', () => {
  for (const [patch, id] of [
    [{ threads: [{ isResolved: false }] }, 'PR-READY-01'],
    [{ threads: [{ }] }, 'PR-READY-01'],
    [{ reviews: [{ state: 'CHANGES_REQUESTED' }] }, 'PR-READY-02'],
    [{ draft: true }, 'PR-READY-04'],
    [{ mergeable: 'UNKNOWN' }, 'PR-READY-05'],
    [{ main: head }, 'PR-READY-06'],
    [{ behind: 1 }, 'PR-READY-06'],
    [{ state: 'MERGED' }, 'PR-READY-06']
  ]) blocked({ ...good(), ...patch }, id)
})
test('learning must be present, unique, exact and after the current Codex receipt', () => {
  for (const value of [{ ...learning, dedupChecked: false }, { ...learning, base: head },
    { ...learning, codexUpdatedAt: 'old' }, { ...learning, summary: '' },
    { ...learning, disposition: 'proposal-pending' }]) {
    const s = good(); s.comments[2] = comment(learningBody(value), 3); blocked(s, 'PR-READY-08')
  }
  const s = good(); s.comments.pop(); blocked(s, 'PR-READY-08')
  assert.deepEqual(evaluate(s, { requireLearning: false }).failures, [])
  const duplicate = good(); duplicate.comments.push(comment(learningBody(learning), 4))
  blocked(duplicate, 'PR-READY-08')
  const changed = good(); changed.comments[1].updated_at = '2026-01-02T00:00:00Z'
  blocked(changed, 'PR-READY-08')
  assert.equal(validLearning({ ...learning, disposition: 'proposal-pending', mechanism: 'missing-contract', proposal: 'Canonical proposal reference' },
    good(), evaluate(good()).codex), true)
})
test('idempotent learning record plan refuses duplicate and foreign records', () => {
  const body = learningBody(learning), existing = comment(body, 3)
  assert.deepEqual(recordAction([], user.login, body), { action: 'create' })
  assert.deepEqual(recordAction([existing], user.login, body), { action: 'unchanged', id: 3 })
  assert.deepEqual(recordAction([existing], user.login, body + '\n'), { action: 'update', id: 3 })
  assert.throws(() => recordAction([existing, existing], user.login, body))
  assert.throws(() => recordAction([existing], 'other', body))
})
