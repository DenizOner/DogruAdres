import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { client, evaluate, makeRecord, readSlot, writeSlot, version, withRecordLock, analysisContext, feedbackInventory, evaluateStage } from './review-gate.mjs'

const head = 'a'.repeat(40), base = 'b'.repeat(40)
const user = { login: 'maintainer', type: 'User' }
const early = '2026-01-01T00:00:00Z', done = '2026-01-01T00:01:00Z', late = '2026-01-01T00:02:00Z'
const comment = (body, id = 1, updated_at = early) => ({ id, body, updated_at, user, author_association: 'OWNER' })
const review = (overrides = {}, id = 1, stamp = early) => {
  const fields = { target: 'DenizOner/DogruAdres PR #1', HEAD_SHA: head, base_SHA: base,
    writers: 'writer session', reviewer: 'separate session', transport: 'relay', inspected: 'source',
    coverage: 'tested scenarios', evidence: 'checks', findings: 'none', required_proof: 'VERIFIED', resolves: 'none',
    verdict: 'PASS', ...overrides }
  return comment(['REVIEW-PROVENANCE-v1', ...Object.entries(fields).map(([k,v]) => k + ': ' + v)].join('\n'), id, stamp)
}
const codex = (overrides = {}) => ({
  ...comment('<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' +
    JSON.stringify({ code_review: { commit_sha: head, status: 'completed', has_any_findings: false,
      has_unresolved_findings: false, ...overrides } }) + ' -->\n| Code Review | Completed <relative-time datetime="' + done + '">done</relative-time> |', 2, done),
  user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' }
})
const input = { dedupChecked: true, disposition: 'no-proposal', summary: 'No enduring change supported.', search: 'Existing rules and PR search checked.' }
const ci = () => ({ checks:[{id:10,app:1,name:'static',status:'completed',conclusion:'success',started:early,completed:done}], runs:[{id:11,workflow:1,attempt:1,status:'completed',conclusion:'success',updated:done}], statuses:[] })
const snapshot = () => ({ pr: 1, head, base, main: base, baseRef: 'main', behind: 0, state: 'OPEN',
  draft: false, mergeable: 'MERGEABLE', reviews: [], threads: [], inline: [], submitted: [], reactions: [],
  comments: [review(), codex()], timeline: [], ci:ci(), createdAt: early, author: user.login, body: 'Scope' })
const analyzed = s => ({ ...input, ...analysisContext(s) })
const good = () => { const s = snapshot(); s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final')); return s }
function blocked(s, id) { assert.ok(evaluate(s).failures.includes(id), id) }

test('all gates pass; no proposal is legitimate', () => assert.deepEqual(evaluate(good()).failures, []))
test('missing, pending, stale, malformed and unresolved Codex block', () => {
  for (const bot of [null, codex({ status: 'running' }), codex({ commit_sha: base }),
    codex({ has_unresolved_findings: true }), codex({ has_unresolved_findings: null }),
    { ...codex(), user }, { ...codex(), body: '<!-- codex-pull-request-review-summary -->\ninvalid' }]) {
    const s = good(); s.comments = [review(), ...(bot ? [bot] : [])]; blocked(s, 'PR-READY-07')
  }
  const s = good(); s.comments.push(codex()); blocked(s, 'PR-READY-07')
})
test('new trigger after completion cannot reuse previous receipt', () => {
  for (const event of ['ready_for_review', 'reopened', 'base_ref_changed']) {
    const s = good(); s.timeline.push({ event, created_at: late }); blocked(s, 'PR-READY-07')
  }
  const s = good(); s.comments.push(comment('@codex review', 5, late)); blocked(s, 'PR-READY-07')
  const edited = good(); edited.comments[1].updated_at = late
  edited.comments.push(comment('@codex review', 6, late)); blocked(edited, 'PR-READY-07')
})
test('independent proof must be current and explicit', () => {
  for (const r of [review({ verdict:'BLOCKED' }), review({ verdict:'CHANGES REQUIRED' }),
    review({ HEAD_SHA:head.slice(0,7) }), review({ HEAD_SHA:base }), review({ base_SHA:head }),
    review({ required_proof:'INCOMPLETE' }), review({ writers:'UNVERIFIED' }), review({ findings:'Open defect' }),
    comment(review().body.replace('coverage: tested scenarios\n', '')),
    { ...review(), author_association:'NONE' }]) {
    const s = good(); s.comments[0] = r; blocked(s, 'PR-READY-03')
  }
})
test('adverse reports require explicit exact-version reconciliation; edits invalidate it', () => {
  const s = good(), negative = review({ verdict:'CHANGES REQUIRED', findings:'Defect' }, 4)
  s.comments.push(negative, review({}, 5, late)); blocked(s, 'PR-READY-03')
  s.comments[3] = review({ resolves:version(negative), findings:'none' }, 5, late)
  assert.ok(!evaluate(s).failures.includes('PR-READY-03')); blocked(s, 'PR-READY-08')
  negative.body += '\n  New evidence'; blocked(s, 'PR-READY-03')
})
test('all readiness constraints remain fail closed', () => {
  for (const [patch, id] of [
    [{ threads:[{ isResolved:false }] },'PR-READY-01'], [{ threads:[{}] },'PR-READY-01'],
    [{ reviews:[{ state:'CHANGES_REQUESTED' }] },'PR-READY-02'], [{ draft:true },'PR-READY-04'],
    [{ mergeable:'UNKNOWN' },'PR-READY-05'], [{ main:head },'PR-READY-06'],
    [{ behind:1 },'PR-READY-06'], [{ state:'MERGED' },'PR-READY-06']]) blocked({ ...good(), ...patch }, id)
})
test('learning follows all material evidence, not just HEAD and Codex', () => {
  for (const change of [s => s.comments.push(review({}, 3, late)), s => s.comments[0].updated_at = late,
    s => s.inline.push({id:5, body:'New material finding'}), s => s.threads.push({id:'x', isResolved:true}),
    s => s.submitted.push({id:6, body:'New review'}), s => s.comments[1].updated_at = late]) {
    const s = good(); change(s); blocked(s, 'PR-READY-08')
  }
  const s = snapshot(); blocked(s, 'PR-READY-08')
  assert.deepEqual(evaluate(s, { requireLearning:false }).failures, [])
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
  const merged = { ...good(), state:'MERGED' }
  assert.equal(makeRecord(merged,analyzed(merged),'observation').phase,'observation')
  assert.throws(() => makeRecord(merged,analyzed(merged),'final'))
})

function fixture(options = {}) {
  let s = snapshot(), writes = 0, reads = 0
  const calls = []
  const run = (args, payload) => {
    calls.push(args)
    if (args[0] === 'pr') {
      reads++
      if (options.drift && reads > 1) s.body = 'Changed'
      return { headRefOid:head, baseRefOid:base, baseRefName:'main', isDraft:s.draft,
        mergeable:'MERGEABLE', state:s.state, reviewDecision:'', body:s.body, author:user, createdAt:early }
    }
    if (args[1] === 'user') return user
    if (args[1]?.includes('/branches/main')) return {commit:{sha:base}}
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
      const first = {id:name+'1',isResolved:true,state:'APPROVED'}, second = {id:name+'2',isResolved:true,state:'APPROVED'}
      return options.incomplete ? [page(true,[first],'cursor1')] :
        [page(true,[first],'cursor1'),page(false,[options.duplicateNode ? first : second],options.duplicateCursor ? 'cursor1' : 'cursor2')]
    }
    const path = args.at(-1)
    if (path.includes('/check-runs?')) return [{total_count:options.badTotal?2:1,check_runs:[{id:10,app:{id:1},name:'static',status:'completed',conclusion:'success',started_at:early,completed_at:done}]}]
    if (path.includes('/actions/runs?')) return [{total_count:1,workflow_runs:[{id:11,workflow_id:1,run_attempt:1,status:'completed',conclusion:'success',updated_at:done}]}]
    if (path.includes('/statuses?')) return [[]]
    if (path.includes('/issues/') && path.includes('/comments')) return [s.comments.slice(0,1),s.comments.slice(1)]
    if (path.includes('/timeline') || path.includes('/reactions') || path.includes('/pulls/')) return [[]]
    throw Error('Unexpected call: ' + args.join(' '))
  }
  return { c:client(run), writes:() => writes, calls }
}
test('CLI adapter paginates, writes one slot, rereads, and retries without mutation', () => {
  const f = fixture()
  assert.equal(f.c.load(1).comments.length,2)
  const payload = analyzed(f.c.load(1))
  assert.equal(f.c.record(1,payload,'final'),'updated')
  assert.equal(f.c.record(1,payload,'final'),'unchanged')
  assert.equal(f.writes(),1)
  assert.deepEqual(evaluate(f.c.load(1)).failures,[])
  assert.ok(f.calls.some(a => a.includes('--paginate') && a.includes('--slurp')))
})
test('CLI adapter fails closed on partial pagination, drift or API failure', () => {
  assert.throws(() => fixture({incomplete:true}).c.load(1),/pagination/)
  assert.throws(() => fixture({drift:true}).c.load(1),/changed/)
  const f = fixture({writeError:true})
  assert.throws(() => f.c.record(1,analyzed(f.c.load(1)),'final'),/API error/)
  blocked(f.c.load(1),'PR-READY-08')
})

test('pending Codex reactions and inline triggers cannot be hidden by an old completion', () => {
  const s = good()
  s.reactions.push({user:{login:'chatgpt-codex-connector[bot]',type:'Bot'},content:'eyes',created_at:late})
  blocked(s,'PR-READY-07')
  const inline = good()
  inline.inline.push(comment('Please @codex review again',7,late))
  blocked(inline,'PR-READY-07')
  const security = good()
  security.comments.push(comment('@codex security review',8,late))
  blocked(security,'PR-READY-07')
})
test('legacy or native adverse reports must be reconciled instead of ignored', () => {
  const s = good()
  const legacy = comment('# REVIEW-PROVENANCE-v1\nverdict: BLOCKED',7,early)
  s.comments.push(legacy)
  blocked(s,'PR-READY-03')
  s.comments.push(review({resolves:version(legacy)},8,late))
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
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
  const s = snapshot(), bad = review({required_proof:'INCOMPLETE'},7,early)
  s.comments = [bad,codex()]
  blocked(s,'PR-READY-03')
  s.comments.push(review({resolves:version(bad)},8,late))
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
  bad.body += '\n  Changed proof'
  blocked(s,'PR-READY-03')
  const t = good()
  t.comments.push({...review({verdict:'BLOCKED'},9,late),author_association:'NONE'})
  assert.deepEqual(evaluate(t).failures,[])
  t.comments = t.comments.filter(c => c.id !== 1)
  blocked(t,'PR-READY-03')
})
test('later security completion does not cancel ambiguous code-review activity', () => {
  const s = snapshot()
  const c = s.comments[1], securityDone = '2026-01-01T00:03:00Z'
  const state = {commit_sha:head,status:'completed',has_any_findings:false,has_unresolved_findings:false}
  c.body = c.body.replace(JSON.stringify({code_review:state}),JSON.stringify({code_review:state,security_review:state})) +
    '\n| Security Review | Completed <relative-time datetime="' + securityDone + '">done</relative-time> |'
  c.updated_at = securityDone
  assert.ok(!evaluate(s,{requireLearning:false}).failures.includes('PR-READY-07'))
  s.reactions.push({user:{login:'chatgpt-codex-connector[bot]',type:'Bot'},content:'eyes',created_at:late})
  blocked(s,'PR-READY-07')
  s.reactions = []
  s.comments.push({...comment('Review failed',9,late),user:c.user})
  blocked(s,'PR-READY-07')
})
test('record input cannot be relabeled with new review or CI evidence', () => {
  const s = snapshot(), old = analyzed(s)
  s.comments.push(review({},8,late))
  assert.throws(() => makeRecord(s,old,'interim'),/Analyzed evidence changed/)
  assert.throws(() => makeRecord(s,{...analyzed(s),head:base},'interim'),/Analyzed evidence changed/)
  const t = good(), oldInput = analyzed(t)
  t.ci.runs[0] = {...t.ci.runs[0],attempt:2,status:'in_progress',conclusion:null}
  blocked(t,'PR-READY-08')
  assert.throws(() => makeRecord(t,oldInput,'final'),/Analyzed evidence changed/)
  assert.throws(() => makeRecord(t,analyzed(t),'final'),/settled CI/)
  assert.deepEqual(evaluate(t,{requireLearning:false}).failures,[])
  t.ci.runs[0] = {...t.ci.runs[0],status:'completed',conclusion:'success'}
  t.ci.checks.push({...t.ci.checks[0],id:12,completed:late})
  blocked(t,'PR-READY-08')
  t.body = writeSlot(t.body,makeRecord(t,analyzed(t),'final'))
  assert.deepEqual(evaluate(t).failures,[])
})
test('pagination rejects repeated cursors, repeated nodes and incomplete totals', () => {
  assert.throws(() => fixture({duplicateCursor:true}).c.load(1),/Duplicate paginated/)
  assert.throws(() => fixture({duplicateNode:true}).c.load(1),/Duplicate paginated/)
  assert.throws(() => fixture({badTotal:true}).c.load(1),/Incomplete check_runs/)
})
test('response lost after successful write: fresh retry leaves one unchanged slot', () => {
  const f = fixture({lostResponse:true}), payload = analyzed(f.c.load(1))
  assert.throws(() => f.c.record(1,payload,'final'),/Response lost/)
  assert.equal(f.c.record(1,payload,'final'),'unchanged')
  assert.equal(f.writes(),1)
  assert.deepEqual(evaluate(f.c.load(1)).failures,[])
})

test('trusted ordinary feedback invalidates final learning until reanalysis', () => {
  const s = good(), old = analyzed(s)
  const feedback = comment('Material finding requires reconsideration', 31, late)
  s.comments.push(feedback)
  blocked(s,'PR-READY-08')
  assert.throws(() => makeRecord(s,old,'final'),/Analyzed evidence changed/)
  s.body = writeSlot(s.body,makeRecord(s,analyzed(s),'final'))
  assert.deepEqual(evaluate(s).failures,[])
  feedback.body = 'Updated finding disposition'
  blocked(s,'PR-READY-08')
  const fresh = good()
  fresh.comments.push({...feedback,author_association:'NONE'})
  assert.deepEqual(evaluate(fresh).failures,[])
})
test('separate pending CI work blocks final learning despite a newer successful run', () => {
  for (const kind of ['checks','runs']) {
    const s = snapshot()
    const previous = s.ci[kind][0]
    const clock = kind === 'checks' ? 'started' : 'updated'
    s.ci[kind] = [
      {...previous,[clock]:early,status:'in_progress',conclusion:null},
      {...previous,[clock]:late,id:previous.id+100,status:'completed',conclusion:'success'}
    ]
    assert.throws(() => makeRecord(s,analyzed(s),'final'),/settled CI/)
    assert.deepEqual(evaluate(s,{requireLearning:false}).failures,[])
    s.ci[kind][0] = {...s.ci[kind][0],status:'completed',conclusion:'failure'}
    s.body = writeSlot(s.body,makeRecord(s,analyzed(s),'final'))
    assert.deepEqual(evaluate(s).failures,[])
  }
})

test('material PR body changes invalidate learning without hashing the slot itself', () => {
  const s = good(), old = analyzed(s)
  const { prefix, value } = readSlot(s.body)
  s.body = writeSlot(s.body, {...value, summary:'Revised disposition'})
  assert.equal(analysisContext(s).evidenceVersion, old.evidenceVersion)
  assert.deepEqual(evaluate(s).failures,[])
  s.body = writeSlot(prefix + '\n\nChanged acceptance evidence', value)
  blocked(s,'PR-READY-08')
  assert.throws(() => makeRecord(s,old,'final'),/Analyzed evidence changed/)
  const fresh = analyzed(s)
  s.body = writeSlot(s.body,makeRecord(s,fresh,'final'))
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
    'Review and learning record unit contracts',
    'Live read-only review metadata contract'
  ]
  let previous = -1
  for (const name of names) {
    const marker = '      - name: ' + name + '\n'
    const index = workflow.indexOf(marker)
    assert.ok(index > previous && workflow.lastIndexOf(marker) === index, name)
    previous = index
  }
})

// Proactive preflight tests use the existing gate predicates and exact feedback inventory.
const assessmentFor = (s, statuses = {}, mode = 'normal') => {
  const { pr, head, base, feedbackVersion, items } = feedbackInventory(s)
  return { pr, head, base, feedbackVersion, mode, dispositions: items.map(x => ({
    key: x.key, version: x.version, status: x.adverse ? 'fixed' : 'informational',
    evidence: 'Fixture: reviewed source and applicable regression proof', ...statuses[x.key]
  })) }
}
const stagePass = (s, stage, a = assessmentFor(s)) => assert.deepEqual(evaluateStage(s, stage, a).failures, [])
const stageBlocked = (s, stage, a = assessmentFor(s)) => assert.ok(evaluateStage(s, stage, a).failures.length > 0, stage)

test('draft pre-review does not require downstream independent PASS or Codex', () => {
  const s = { ...snapshot(), draft: true, comments: [] }
  stagePass(s, 'pre-review')
  stageBlocked(s, 'pre-ready')
  stageBlocked(s, 'pre-ci')
  stageBlocked(s, 'check')
  s.comments.push(review())
  stagePass(s, 'pre-ready')
  stageBlocked(s, 'pre-ci')
})

test('normal pre-review blocks open threads and changes requests; correction-only reconciliation is restricted', () => {
  const s = { ...snapshot(), draft: true, comments: [],
    threads: [{ id: 'thread1', isResolved: false }],
    reviews: [{ id: 'request1', state: 'CHANGES_REQUESTED' }, { state: 'CHANGES_REQUESTED' }] }
  stageBlocked(s, 'pre-review')
  const dispositions = Object.fromEntries(feedbackInventory(s).items.map(x => [x.key, { status: 'awaiting-independent-confirmation' }]))
  const a = assessmentFor(s, dispositions, 'reconcile')
  stagePass(s, 'pre-review', a)
  assert.equal(evaluateStage(s, 'pre-review', a).mode, 'reconcile')
  for (const stage of ['pre-ready', 'pre-ci', 'check']) stageBlocked(s, stage, a)
  stageBlocked(s, 'pre-review', assessmentFor(s, { ...dispositions, 'thread:thread1': { status: 'open' } }, 'reconcile'))
  stageBlocked(s, 'pre-review', assessmentFor(s, { ...dispositions, 'opinion:aggregate': { evidence: '' } }, 'reconcile'))
  const unknown = { ...s, reviews: [{ id: 'unknown', state: 'PENDING' }] }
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
    threads: [{ id: 'closed', isResolved: true }], reviews: [{ id: 'approval', state: 'APPROVED' }] }
  const a = assessmentFor(s)
  assert.equal(a.dispositions.length, 6)
  stagePass(s, 'pre-review', a)
  for (let i = 0; i < a.dispositions.length; i++) {
    stageBlocked(s, 'pre-review', { ...a, dispositions: a.dispositions.filter((_, j) => j !== i) })
  }
  stageBlocked(s, 'pre-review', { ...a, dispositions: [...a.dispositions.slice(1), a.dispositions[1]] })
  stageBlocked(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'open' } }))
  stageBlocked(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'tracked-out-of-scope' } }))
  stagePass(s, 'pre-review', assessmentFor(s, { 'conversation:4': { status: 'tracked-out-of-scope', issue: 12, owner: 'owner' } }))
})

test('new, edited, deleted or reopened feedback, source drift and PR identity invalidate the assessment', () => {
  const s = { ...snapshot(), draft: true, threads: [{ id: 'closed', isResolved: true }] }
  const a = assessmentFor(s)
  for (const change of [
    t => t.comments.push(comment('New defect', 10, late)),
    t => { t.comments[0].body += '\nNew concern' },
    t => t.comments.pop(),
    t => t.inline.push(comment('New inline', 11)),
    t => t.submitted.push({ ...comment('New review', 12), state: 'COMMENTED' }),
    t => { t.threads[0].isResolved = false },
    t => t.reviews.push({ state: 'CHANGES_REQUESTED' }),
    t => t.reactions.push({ id: 13, content: 'eyes', created_at: late }),
    t => t.timeline.push({ event: 'reopened', created_at: late }),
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
})

test('explicit adverse reports and unresolved Codex metadata cannot be classified informational', () => {
  const s = { ...snapshot(), draft: true, comments: [
    review({ verdict: 'CHANGES REQUIRED', findings: 'Known defect' }),
    codex({ has_any_findings: true, has_unresolved_findings: true })
  ] }
  for (const key of ['conversation:1', 'conversation:2']) {
    stageBlocked(s, 'pre-review', assessmentFor(s, { [key]: { status: 'informational' } }))
  }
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
    { behind: 1 }, { state: 'CLOSED' }, { comments: [review()] },
    { comments: [codex()] }, { reviews: [{ state: 'CHANGES_REQUESTED' }] }
  ]) {
    stageBlocked({ ...s, ...patch }, 'pre-ci')
    stageBlocked({ ...s, ...patch }, 'check')
  }
})

test('feedback inventory fails closed for ambiguous or incomplete metadata', () => {
  for (const patch of [
    { inline: null }, { threads: [{ id: 'x' }] },
    { reviews: [{ state: 'APPROVED' }] },
    { comments: [comment('duplicate', 7), comment('duplicate', 7)] },
    { comments: [{ id: 5, body: 'missing timestamp' }] },
    { submitted: [{ id: 4, body: 'missing timestamp' }] }
  ]) assert.throws(() => feedbackInventory({ ...snapshot(), ...patch }))
})

