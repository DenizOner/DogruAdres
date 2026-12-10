import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { taskSnapshot, checkTask, reportVersion, readIntegratedTarget } from './task-completion-gate.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { client, evaluate, parseReview, parseChallengeFrom, CHALLENGE_REQUIRED_FROM, CHALLENGE_FROM_MS, makeRecord, readSlot, writeSlot, version, withRecordLock, analysisContext, feedbackInventory, evaluateStage, codexFallback } from './review-gate.mjs'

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
const limitBot = () => ({ ...comment('You have reached your Codex usage limits for code reviews.', 10, done),
  user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } })
const fallbackMarker = (id = 11, markerHead = head) =>
  comment(`CODEX-FALLBACK-EXCEPTION-v1 PR=1 HEAD=${markerHead} BASE=${base}`, id, done)
const fallbackGood = () => {
  const s = snapshot()
  s.comments = [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two' }, 3), limitBot(), fallbackMarker()]
  s.body = writeSlot(s.body, makeRecord(s, analyzed(s), 'final'))
  return s
}
test('Codex fallback: two distinct independent PASS reports with limit evidence pass', () => {
  const s = fallbackGood()
  assert.equal(codexFallback(s), true)
  assert.deepEqual(evaluate(s).failures, [])
})
test('Codex fallback fails closed without marker, limit evidence, or two distinct PASS reports', () => {
  const cases = []
  { const s = fallbackGood(); s.comments = s.comments.filter(c => !c.body.startsWith('CODEX-FALLBACK')); cases.push(s) }
  { const s = fallbackGood(); s.comments = s.comments.map(c => c.id === 11 ? fallbackMarker(11, base) : c); cases.push(s) }
  { const s = fallbackGood(); s.comments = s.comments.filter(c => c.id !== 10); cases.push(s) }
  { const s = snapshot(); s.comments = [review({ reviewer: 'same reviewer' }, 1), review({ reviewer: 'same reviewer' }, 3), limitBot(), fallbackMarker()]; cases.push(s) }
  { const s = snapshot(); s.comments = [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two', findings: 'open defect' }, 3), limitBot(), fallbackMarker()]; cases.push(s) }
  { const s = fallbackGood(); s.comments.push(fallbackMarker(12)); cases.push(s) }
  for (const s of cases) { assert.equal(codexFallback(s), false); blocked(s, 'PR-READY-07') }
})
test('Codex fallback fails closed on completed-with-findings summary and stale limit evidence', () => {
  const completedWithFindings = { ...codex({ has_unresolved_findings: true }), id: 20, updated_at: '2026-01-01T00:03:00Z' }
  const s1 = snapshot()
  s1.comments = [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two' }, 3), limitBot(), fallbackMarker(), completedWithFindings]
  assert.equal(codexFallback(s1), false)
  const staleLimit = { ...limitBot(), id: 21, updated_at: '2025-01-01T00:00:00Z' }
  const s2 = snapshot()
  s2.comments = [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two' }, 3), staleLimit, fallbackMarker()]
  assert.equal(codexFallback(s2), false)
  const s3 = snapshot()
  s3.comments = [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two' }, 3), limitBot(), fallbackMarker(11, base)]
  assert.equal(codexFallback(s3), false)
  const baseComments = () => [review({ reviewer: 'denetci one' }, 1), review({ reviewer: 'denetci two' }, 3), limitBot(), fallbackMarker()]
  { const s = snapshot(); s.comments = [...baseComments(), { ...comment('@codex security review', 12, '2026-01-01T00:05:00Z') }]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = baseComments(); s.timeline = [{ event: 'ready_for_review', created_at: '2026-01-01T00:05:00Z' }]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), { ...comment('@codex review', 12, 'not-a-time') }]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); const secDone = codex({ status: 'completed', has_unresolved_findings: true }); secDone.body = secDone.body.replace('"code_review"', '"security_review"'); s.comments = [...baseComments(), secDone]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), { ...comment('<!-- codex-pull-request-review-summary -->\nmalformed', 13, done), user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } }]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = baseComments(); s.reactions = [{ content: 'eyes', created_at: '2026-01-01T00:05:00Z', user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } }]; assert.equal(codexFallback(s), false) }
  const botSummary = (state, id = 22) => ({ ...comment('<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' + state + ' -->', id, done),
    user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } })
  for (const bad of ['{}', '[]', '"x"', 'null', '{"code_review":null}', '{"security_review":null}']) {
    const s = snapshot(); s.comments = [...baseComments(), botSummary(bad)]; assert.equal(codexFallback(s), false, bad)
  }
  { const s = snapshot(); const dup = botSummary(JSON.stringify({ code_review: { commit_sha: head, status: 'running' } }), 23);
    dup.body += '\n<!-- codex-review-state:v1 ' + JSON.stringify({ code_review: { commit_sha: head, status: 'completed' } });
    s.comments = [...baseComments(), dup]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = baseComments(); s.createdAt = 'not-a-time'; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = baseComments(); delete s.reactions; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), botSummary('{"code_review":{}}')]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), botSummary(JSON.stringify({ code_review: { commit_sha: head } }))]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), botSummary(JSON.stringify({ code_review: { commit_sha: head, status: 'running' } }), 23)]; s.comments[s.comments.length - 1].updated_at = '2026-01-01T00:05:00Z'; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), botSummary(JSON.stringify({ code_review: { commit_sha: head, status: 'failed' } }), 23), botSummary(JSON.stringify({ code_review: { commit_sha: head, status: 'running' } }), 24)]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [...baseComments(), { ...comment('Code review queued', 25, '2026-01-01T00:05:00Z'), user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' } }]; assert.equal(codexFallback(s), false) }
  { const s = snapshot(); s.comments = [review({ reviewer: 'Denetci One' }, 1), review({ reviewer: 'denetci  one' }, 3), limitBot(), fallbackMarker()]; assert.equal(codexFallback(s), false) }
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

// Parent-task completion remains separate from per-PR gates and uses the same CI test entry point.
function taskFixture() {
  const bytes = new Map([['/private/request','Original assignment'],['/private/amendment','Owner approved amendment'],
    ['/private/issue','Canonical issue'],['/private/artifact','Actual analysis artifact']])
  const digestFile = file => createHash('sha256').update(bytes.get(file)).digest('hex')
  const src = (id,kind,file) => ({id,kind,file,reference:id,revision:'v1',sha256:digestFile(file)})
  const scope = {schema:'TASK-SCOPE-v1',task:'parent-1',outcome:'Integrated outcome',ref:'refs/heads/main',
    writers:['author-1','worker-2'],
    sources:[src('S1','assignment','/private/request'),src('S2','amendment','/private/amendment'),src('S3','issue','/private/issue')],
    requirements:[
      {id:'R1',description:'Whole journey',sources:['S1','S3'],disposition:'required',
        criteria:[{id:'C1',description:'Real execution',proof:'executed'},{id:'C2',description:'Independent journey',proof:'independent-executed'}]},
      {id:'R2',description:'Authorized exclusion',sources:['S1','S2'],disposition:'excluded',criteria:[],
        exclusion:{source:'S2',reason:'Owner explicitly excluded this requirement'}}
    ],
    deliveries:[{id:'D1',description:'Slice 1 acceptance'},{id:'D2',description:'Slice 2 and combined acceptance'}],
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
    const report = {schema:'TASK-COMPLETION-PROVENANCE-v1',reportId:'audit-1',...identity,
      reviewer:'independent-3',writers:[...scope.writers],independence:'VERIFIED',readOnly:true,provenance:'Separate actual execution',
      sources:scope.sources.map(x=>x.id),rows:scope.requirements.map(r=>r.disposition==='excluded'?
        {id:r.id,sources:r.sources,status:'AUTHORIZED EXCLUSION',authorizationSource:r.exclusion.source,rationale:'Explicit owner decision',criteria:[]}:
        {id:r.id,sources:r.sources,status:'COMPLETE',implementation:['exact source'],
          criteria:r.criteria.map(c=>c.disposition==='excluded'?
            {id:c.id,status:'AUTHORIZED EXCLUSION',authorizationSource:c.exclusion.source,rationale:'Explicit owner decision'}:
            {id:c.id,status:'VERIFIED',proof:c.proof,evidence:['actual proof']})}),
      reconciles:scope.priorReports.map(x=>({id:x.id,sha256:x.sha256,evidence:['Verified correction and retention']})),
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
test('task completion requires actual writer inventory, separate reviewer and verified read-only provenance',()=>{
  const f=taskFixture()
  for(const change of [
    r=>r.report.reviewer='author-1',r=>r.report.writers=['worker-2'],r=>r.report.writers.push('worker-2'),
    r=>r.report.independence='UNVERIFIED',r=>r.report.readOnly=false,r=>r.report.provenance='UNKNOWN',
    r=>r.report.reviewer='UNVERIFIED'
  ]){
    const r=f.make();change(r);r.closure.reportVersion=reportVersion(r.report);taskBlock(f,r,/reviewer provenance/)
  }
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
  if (detail) c.body += '\n  ' + detail
  return c
}
test('R1 historical report before the boundary without engineering_challenge remains valid', () => {
  const s = good(); s.comments[0] = review({}, 1, beforeBoundary)
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
})
test('R2 report exactly at the transition boundary requires engineering_challenge', () => {
  const missing = good(); missing.comments[0] = review({}, 1, atBoundary); blocked(missing, 'PR-READY-03')
  const present = good(); present.comments[0] = challenged({ engineering_challenge: 'ACCEPTABLE' }, atBoundary)
  assert.ok(!evaluate(present).failures.includes('PR-READY-03'))
})
test('R3 post-transition report without engineering_challenge is rejected', () => {
  const s = good(); s.comments[0] = review({}, 1, afterBoundary); blocked(s, 'PR-READY-03')
  assert.equal(parseReview(review({}, 1, afterBoundary)), null)
})
test('R4 historical compatibility and edited-report boundary', () => {
  const present = good(); present.comments[0] = challenged({ engineering_challenge: 'ACCEPTABLE' }, beforeBoundary)
  assert.ok(!evaluate(present).failures.includes('PR-READY-03'))
  const original = review({}, 7, beforeBoundary)
  assert.notEqual(parseReview(original), null)
  const edited = { ...original, updated_at: afterBoundary, body: original.body + '\n  Edited after the boundary' }
  assert.equal(parseReview(edited), null)
  const s = good(); s.comments[0] = edited; blocked(s, 'PR-READY-03')
  const fixed = { ...edited, body: edited.body + '\nengineering_challenge: ACCEPTABLE' }
  assert.notEqual(parseReview(fixed), null)
  assert.notEqual(version(fixed), version(original))
})
test('R5 Category B-only report with detail passes without a blocking finding', () => {
  const s = good(); s.comments[0] = challenged({ engineering_challenge: 'NON-BLOCKING-RECOMMENDATIONS' }, afterBoundary, 'Optional benefit: simpler future change; current approach remains acceptable.')
  assert.ok(!evaluate(s).failures.includes('PR-READY-03'))
})
test('R6 NON-BLOCKING-RECOMMENDATIONS without an indented detail line is rejected', () => {
  const c = challenged({ engineering_challenge: 'NON-BLOCKING-RECOMMENDATIONS' }, afterBoundary)
  assert.equal(parseReview(c), null)
  const s = good(); s.comments[0] = c; blocked(s, 'PR-READY-03')
})
test('R7 duplicate, malformed or inconsistent engineering_challenge values are rejected', () => {
  assert.equal(parseReview(challenged({ engineering_challenge: 'CONFIRMED-FINDINGS' }, afterBoundary)), null)
  const dup = challenged({ engineering_challenge: 'ACCEPTABLE' }, afterBoundary); dup.body += '\nengineering_challenge: ACCEPTABLE'
  assert.equal(parseReview(dup), null)
  assert.equal(parseReview(challenged({ engineering_challenge: 'PREFERENCE' }, afterBoundary)), null)
})
test('R8 Category A and B coexist with A in findings and B detail preserved', () => {
  const c = challenged({ verdict: 'CHANGES REQUIRED', findings: 'Category A: unjustified duplication creates maintenance risk', engineering_challenge: 'CONFIRMED-FINDINGS' }, afterBoundary, 'Category B: optional extraction could simplify a future change; current structure remains acceptable.')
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
      .replace(/CHALLENGE_REQUIRED_FROM = '[^']*'/, "CHALLENGE_REQUIRED_FROM = 'not-canonical'")
    assert.ok(source.includes("'not-canonical'"))
    writeFileSync(join(dir, 'gate.mjs'), source)
    writeFileSync(join(dir, 'run.mjs'), "import './gate.mjs'\nconsole.log('IMPORTED_OK')\n")
    let status = 0, stdout = ''
    try { stdout = execFileSync(process.execPath, [join(dir, 'run.mjs')], { encoding: 'utf8' }) }
    catch (e) { status = e.status; stdout = String(e.stdout ?? '') }
    assert.notEqual(status, 0)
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

