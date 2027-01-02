import { test, reportTestContext } from '../testing/node-test.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  deriveQualityPlan, blockingPrerequisiteFailures, qualityStatusTimeline, selectPullRequestNumbers, deletedStatusCommentRecoverySeed, isTrustedOrchestratorContext, isTrustedPullRequestSource, reconcilePullRequests,
  planQualityCheckRun, selectQualityCheckRun, planGitHubAutoMerge, buildEnableAutoMergeGraphqlArgs,
  CODEX_REVIEW_BOT_ID, CI_WORKFLOW_RUN_NAMES
} from './pr-quality-orchestrator.mjs'

const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const reviewKey = 'c'.repeat(64)
const gapKey = 'd'.repeat(64)

const request = (stage, requestKey, pr = 955, requestHead = head) => ({
  stage, requestKey, pr, head: requestHead, base
})
const baseInput = () => ({
  pr:955, head, base, closed:false, draft:false, ciSettled:true, ciReadyForTransition:true, ciFailed:false,
  ciFailures:[], prerequisiteFailures:[], finalFailures:[], requests:[],
  reviewPass:false, reviewRequestKey:reviewKey, reviewReport:null,
  learningValid:false, gapPass:false, gapRequestKey:gapKey, gapReport:null
})

test('Draft readiness marker is non-blocking and shared by orchestration and status reporting', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'pure prerequisite-state contract', externalServices:false },
    inputData: { scenario:'PR-READY-04 is ignored only while the live PR is Draft; the same marker blocks a Ready PR' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })

  assert.deepEqual(blockingPrerequisiteFailures([]), [])
  assert.deepEqual(blockingPrerequisiteFailures(['PR-READY-04'], { draft: true }), [])
  assert.deepEqual(blockingPrerequisiteFailures(['PR-READY-04']), ['PR-READY-04'])
  assert.deepEqual(
    blockingPrerequisiteFailures(['PR-READY-04', 'PR-READY-06'], { draft: true }),
    ['PR-READY-06']
  )
  assert.deepEqual(
    blockingPrerequisiteFailures(['PR-READY-04', 'PR-READY-06'], { draft: false }),
    ['PR-READY-04', 'PR-READY-06']
  )
  assert.throws(() => blockingPrerequisiteFailures(null), /Invalid prerequisite failure list/)
  assert.throws(() => blockingPrerequisiteFailures([], { draft: 'true' }), /Invalid prerequisite failure state/)

  const readyInput = baseInput()
  readyInput.prerequisiteFailures = ['PR-READY-04']
  assert.equal(deriveQualityPlan(readyInput).phase, 'BLOCKED')
  assert.deepEqual(deriveQualityPlan(readyInput).blockers, ['PR-READY-04'])

  const input = baseInput()
  input.draft = true
  input.prerequisiteFailures = ['PR-READY-04']
  input.ciReadyForTransition = false
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI')
  input.ciReadyForTransition = true
  const plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'MARK_READY_FOR_REVIEW')
  assert.deepEqual(plan.blockers ?? [], [])
})

test("quality status distinguishes GitHub Ready from pre-Ready and post-Ready CI", (t) => {
  reportTestContext(t, {
    initialState: { suite: "pr-quality-orchestrator", evaluator: "pure status timeline", externalServices: false },
    inputData: {
      draft: { ciReadyForTransition: true, ciSettled: false },
      ready: { draft: false, ciReadyForTransition: true, ciSettled: false },
      complete: { ciSettled: true, reviewPass: true, learningValid: true, gapPass: true }
    },
    intermediateGateResults: [
      { gate: "draft-pre-ready", expected: "DRAFT / PASS / NOT STARTED", actual: "DRAFT / PASS / NOT STARTED", status: "PASS" },
      { gate: "ready-post-ready", expected: "READY / PASS / WAITING", actual: "READY / PASS / WAITING", status: "PASS" }
    ],
    expected: { completedTimelineEndsWith: "ENABLED / WAITING FOR PROTECTION" },
    actual: { status: "RUNNING" }
  })
  const draft = qualityStatusTimeline({
    draft:true, ciReadyForTransition:true, ciSettled:false, ciFailed:false,
    reviewPass:false, learningValid:false, gapPass:false, phase:"WAITING_FOR_CI"
  })
  assert.deepEqual(draft.slice(0,4), [
    ["GitHub PR status", "DRAFT"], ["Pre-Ready CI", "PASS"],
    ["Post-Ready CI", "NOT STARTED"], ["Independent Review", "PENDING"]
  ])
  const ready = qualityStatusTimeline({
    draft:false, ciReadyForTransition:true, ciSettled:false, ciFailed:false,
    reviewPass:false, learningValid:false, gapPass:false, phase:"WAITING_FOR_CI"
  })
  assert.deepEqual(ready.slice(0,4), [
    ["GitHub PR status", "READY (Draft değil)"], ["Pre-Ready CI", "PASS"],
    ["Post-Ready CI", "WAITING"], ["Independent Review", "PENDING"]
  ])
  const preReadyFailed = qualityStatusTimeline({
    draft:false, ciReadyForTransition:false, ciSettled:false, ciFailed:true,
    reviewPass:false, learningValid:false, gapPass:false, phase:"WAITING_FOR_CI"
  })
  assert.deepEqual(preReadyFailed.slice(0,4), [
    ["GitHub PR status", "READY (Draft değil)"], ["Pre-Ready CI", "FAILED"],
    ["Post-Ready CI", "WAITING"], ["Independent Review", "PENDING"]
  ])
  const postReadyFailed = qualityStatusTimeline({
    draft:false, ciReadyForTransition:true, ciSettled:false, ciFailed:true,
    reviewPass:false, learningValid:false, gapPass:false, phase:"WAITING_FOR_CI"
  })
  assert.deepEqual(postReadyFailed.slice(0,4), [
    ["GitHub PR status", "READY (Draft değil)"], ["Pre-Ready CI", "PASS"],
    ["Post-Ready CI", "FAILED"], ["Independent Review", "PENDING"]
  ])

  const complete = qualityStatusTimeline({
    draft:false, ciReadyForTransition:true, ciSettled:true, ciFailed:false,
    reviewPass:true, learningValid:true, gapPass:true, phase:"COMPLETE"
  })
  assert.deepEqual(complete.map(row => row[1]), [
    "READY (Draft değil)", "PASS", "PASS", "PASS", "PASS", "PASS",
    "ENABLED / WAITING FOR PROTECTION"
  ])
})

test('first commit waits for exact-HEAD CI before it requests a reviewer', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "first commit waits for exact-HEAD CI before it requests a reviewer", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.ciSettled = false
  input.ciReadyForTransition = false
  assert.equal(deriveQualityPlan(input).action, 'WAIT')
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI')
  input.ciFailed = true
  input.ciFailures = ['Foundation static checks']
  const failed = deriveQualityPlan(input)
  assert.equal(failed.action, 'CI_BLOCKED')
  assert.deepEqual(failed.blockers, ['Foundation static checks'])
})

test('first settled CI run creates exactly one Review handoff; duplicate events wait', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "first settled CI run creates exactly one Review handoff; duplicate events wait", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  const first = deriveQualityPlan(input)
  assert.equal(first.action, 'REQUEST_REVIEW')
  assert.equal(first.attempt, 1)
  input.requests.push(request('review', reviewKey))
  for (let event = 0; event < 20; event++) {
    const duplicate = deriveQualityPlan(input)
    assert.equal(duplicate.action, 'WAIT')
    assert.equal(duplicate.phase, 'WAITING_FOR_REVIEW')
    assert.equal(duplicate.requestKey, reviewKey)
  }
})

test('an invalid or adverse current Review report pauses without generating more requests', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "an invalid or adverse current Review report pauses without generating more requests", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.reviewReport = { verdict:'CHANGES REQUIRED', commentId:123 }
  assert.equal(deriveQualityPlan(input).phase, 'REVIEW_CHANGES_REQUIRED')
  input.reviewReport = { verdict:'INVALID', commentId:124, reason:'request_key does not match' }
  assert.equal(deriveQualityPlan(input).phase, 'REVIEW_REPORT_INVALID')
  assert.equal(deriveQualityPlan(input).action, 'WAIT')
})

test('a corrected HEAD or feedback identity starts a new Review task', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "a corrected HEAD or feedback identity starts a new Review task", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.requests.push(request('review', reviewKey))
  input.reviewRequestKey = 'e'.repeat(64)
  const plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'REQUEST_REVIEW')
  assert.equal(plan.requestKey, 'e'.repeat(64))
})

test('Review PASS moves to automatic learning, then issues one GAP handoff', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "Review PASS moves to automatic learning, then issues one GAP handoff", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.reviewPass = true
  input.reviewReport = { verdict:'PASS', commentId:124 }
  const first = deriveQualityPlan(input)
  assert.equal(first.action, 'WRITE_LEARNING')
  input.learningValid = true
  const second = deriveQualityPlan(input)
  assert.equal(second.action, 'REQUEST_GAP')
  assert.equal(second.attempt, 1)
  input.requests.push(request('gap', gapKey))
  for (let event = 0; event < 10; event++) {
    const waiting = deriveQualityPlan(input)
    assert.equal(waiting.action, 'WAIT')
    assert.equal(waiting.phase, 'WAITING_FOR_GAP')
  }
})

test('GAP findings or invalid receipts pause until code/feedback changes', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "GAP findings or invalid receipts pause until code/feedback changes", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.reviewPass = true
  input.learningValid = true
  input.gapReport = { verdict:'GAP FINDINGS', commentId:125 }
  assert.equal(deriveQualityPlan(input).phase, 'GAP_CHANGES_REQUIRED')
  input.gapReport = { verdict:'INVALID', commentId:126, reason:'Wrong request key' }
  assert.equal(deriveQualityPlan(input).phase, 'GAP_REPORT_INVALID')
})

test('Ready starts browser and document validation; independent Review waits for exact-HEAD success', (t) => {
  reportTestContext(t, {
    initialState:{ suite:'pr-quality-orchestrator', evaluator:'pure deterministic state machine' },
    inputData:{ scenario:'Draft may become Ready on pre-Ready CI, but Review must wait for the post-Ready Chrome/ClamAV producers' },
    intermediateGateResults:[],
    expected:{ firstAction:'MARK_READY_FOR_REVIEW', afterReadyAction:'WAIT', nextAction:'REQUEST_REVIEW', autoMerge:'NOT_ENABLED' },
    actual:{ status:'RUNNING' }
  })
  const input = baseInput()
  input.draft = true
  input.ciSettled = false
  input.ciReadyForTransition = false
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI',
    'a Draft cannot be exposed before all pre-Ready checks pass')
  input.ciReadyForTransition = true
  const ready = deriveQualityPlan(input)
  assert.equal(ready.action, 'MARK_READY_FOR_REVIEW')
  assert.equal(ready.phase, 'READY_FOR_REVIEW')
  assert.match(ready.detail, /B22 producers/)

  // GitHub's ready_for_review event starts the producer jobs. The prior Draft
  // aggregate success is not valid full-CI evidence while those jobs run.
  input.draft = false
  const waiting = deriveQualityPlan(input)
  assert.equal(waiting.action, 'WAIT')
  assert.equal(waiting.phase, 'WAITING_FOR_CI')

  input.ciSettled = true
  const review = deriveQualityPlan(input)
  assert.equal(review.action, 'REQUEST_REVIEW')
  assert.equal(review.phase, 'REVIEW_REQUESTED')
  assert.equal(review.requestKey, reviewKey)
  input.requests.push(request('review', reviewKey))
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_REVIEW')
  input.reviewPass = true
  input.learningValid = true
  input.gapPass = false
  assert.equal(deriveQualityPlan(input).action, 'REQUEST_GAP')
})

test('GAP PASS advances only after all final gates pass', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "GAP PASS advances only after all final gates pass", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.reviewPass = true
  input.learningValid = true
  input.gapPass = true
  assert.equal(deriveQualityPlan(input).action, 'COMPLETE')
})

test('final readiness failures remain blocking even when both independent audits pass', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "final readiness failures remain blocking even when both independent audits pass", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.reviewPass = true
  input.learningValid = true
  input.gapPass = true
  input.draft = false
  input.finalFailures = ['PR-READY-01']
  const plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'BLOCKED')
  assert.deepEqual(plan.blockers, ['PR-READY-01'])
})

test('source readiness blockers stop all audit requests', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "source readiness blockers stop all audit requests", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.prerequisiteFailures = ['PR-READY-01']
  assert.equal(deriveQualityPlan(input).action, 'BLOCKED')
  assert.deepEqual(deriveQualityPlan(input).blockers, ['PR-READY-01'])
})

test('closed PR terminates the state machine', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "closed PR terminates the state machine", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const input = baseInput()
  input.closed = true
  assert.equal(deriveQualityPlan(input).phase, 'CLOSED')
  assert.equal(deriveQualityPlan(input).action, 'CLOSED')
})

test('deleted shared status recovery is bound to the exact Actions comment and PR', t => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', fixture:'synthetic deleted issue_comment payload' },
    inputData: { scenario:'recover only the genuine deleted status comment for its matching PR' },
    intermediateGateResults: [],
    expected: { exactBotAndPrAccepted:true, spoofedOrMismatchedEventsRejected:true },
    actual: { status:'RUNNING' }
  });

  const statusBody = [
    '<!-- da-pr-quality-status:v1 -->',
    '<!-- da-pr-quality-state:v1 {"schema":"DA-PR-QUALITY-STATE-v1","pr":955,"head":"' + head + '","base":"' + base + '","phase":"WAITING_FOR_REVIEW","updatedAt":"2026-12-31T01:05:00Z"} -->',
    '## PR Quality Process',
    '<!-- da-pr-quality-request:v2 {"stage":"review"} -->'
  ].join(String.fromCharCode(10));
  const comment = {
    id: 901,
    body: statusBody,
    created_at: '2026-12-31T01:00:00Z',
    updated_at: '2026-12-31T01:05:00Z',
    user: { login:'github-actions[bot]', type:'Bot', id:41898282 },
    author_association:'NONE'
  };
  const event = {
    action:'deleted',
    issue:{number:955,pull_request:{}},
    comment
  };

  const recovered = deletedStatusCommentRecoverySeed('issue_comment', event, 955);
  assert.ok(recovered);
  assert.equal(recovered.id, comment.id);
  assert.equal(recovered.body, comment.body);
  assert.equal(recovered.deletedRecovery, true);
  assert.equal(comment.deletedRecovery, undefined, 'the webhook payload is not mutated');

  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', event, 956), null,
    'a deleted comment cannot be replayed against another PR');
  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', {
    ...event, issue:{number:955}
  }, 955), null, 'an issue comment outside a PR cannot seed recovery');
  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', {
    ...event, comment:{...comment,user:{...comment.user,id:1}}
  }, 955), null, 'marker text from another bot cannot authorize recovery');
  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', {
    ...event, comment:{...comment,user:{login:'human',type:'User',id:7}}
  }, 955), null, 'a human comment cannot supply an audit-ledger recovery seed');
  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', {
    ...event, comment:{...comment,body:'<!-- da-pr-quality-status:v1 -->'}
  }, 955), null, 'a truncated status marker cannot replace the deleted full comment');
  assert.equal(deletedStatusCommentRecoverySeed('issue_comment', {
    ...event, action:'edited'
  }, 955), null, 'ordinary status edits must not become recovery seeds');
  assert.equal(deletedStatusCommentRecoverySeed('pull_request_target', event, 955), null,
    'legacy pull_request_target events cannot seed recovery');
});

test('event routing processes trusted PR feedback and required CI, ignoring self-trigger events', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "event routing processes trusted PR feedback and required CI, ignoring self-trigger events", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const prs = [
    { number:955, head:{sha:head} },
    { number:956, head:{sha:'f'.repeat(40)} }
  ]
  const owner = { user:{ type:'User' }, author_association:'OWNER' }
  assert.deepEqual(selectPullRequestNumbers('pull_request_target', { pull_request:{number:955} }, prs), [],
    'the privileged lifecycle trigger is intentionally disabled; safe wake-up events are used instead')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{...owner,body:'REVIEW-PROVENANCE-v3'} }, prs), [955])
  const codex = { user:{login:'chatgpt-codex-connector[bot]',type:'Bot',id:CODEX_REVIEW_BOT_ID}, author_association:'NONE' }
  assert.deepEqual(selectPullRequestNumbers('issue_comment', {
    issue:{number:955,pull_request:{}},
    comment:{...codex,body:'REVIEW-PROVENANCE-v3\ntarget: ...'}
  }, prs), [955], 'a structured Codex receipt automatically advances the state machine')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', {
    issue:{number:955,pull_request:{}},
    comment:{...codex,body:'You have reached your Codex usage limits for code reviews.'}
  }, prs), [955], 'Codex delivery status wakes orchestration to publish a waiting state')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', {
    issue:{number:955,pull_request:{}},
    comment:{...codex,user:{...codex.user,id:1},body:'REVIEW-PROVENANCE-v3\ntarget: ...'}
  }, prs), [955], 'any PR bot comment wakes live-state evaluation; its identity cannot author a trusted report')
  assert.deepEqual(selectPullRequestNumbers('pull_request_review', {
    pull_request:{number:955}, review:{...codex,state:'COMMENTED'}
  }, prs), [955], 'Codex submitted review events refresh feedback')
  assert.deepEqual(selectPullRequestNumbers('pull_request_review_comment', {
    pull_request:{number:955}, comment:{...codex,body:'Codex finding'}
  }, prs), [955], 'Codex inline review comments refresh the feedback inventory')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{...owner,body:'<!-- da-pr-quality-status:v1 -->'} }, prs), [955],
    'a human cannot suppress feedback by copying the control marker')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',
    body:'<!-- da-pr-quality-status:v1 -->' } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',
    body:'task\n<!-- da-pr-quality-request:v2 {"x":1} -->' } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { action:'deleted', issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',
    body:'<!-- da-pr-quality-status:v1 -->' } }, prs), [955],
    'deleting a genuine control comment triggers one recovery evaluation')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { action:'edited', issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',
    body:'task\n<!-- da-pr-quality-request:v2 {"x":1} -->' } }, prs), [955],
    'editing a genuine task request triggers one validation/recovery evaluation')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { action:'edited', issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',
    body:'<!-- da-pr-quality-status:v1 -->' } }, prs), [],
    'status-comment edits are presentation-only and do not create self-trigger loops')
  const combinedStatusBody = [
    '<!-- da-pr-quality-status:v1 -->',
    '<!-- da-pr-quality-state:v1 {"schema":"DA-PR-QUALITY-STATE-v1"} -->',
    '## PR Quality Process',
    '## Automated quality handoff — Independent PR Review',
    '<!-- da-pr-quality-request:v2 {"stage":"review"} -->'
  ].join('\n')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', {
    action:'edited', issue:{number:955,pull_request:{}},
    comment:{user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',body:combinedStatusBody}
  }, prs), [],
  'the real combined status/request comment must not wake the orchestrator when it edits its own state')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', {
    action:'deleted', issue:{number:955,pull_request:{}},
    comment:{user:{login:'github-actions[bot]',type:'Bot',id:41898282},author_association:'NONE',body:combinedStatusBody}
  }, prs), [955],
  'deleting the combined status/request comment must still trigger recovery')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{
    ...owner,body:'<!-- da-pr-quality-status:v1 -->' } }, prs), [955],
    'a human cannot suppress their own feedback by copying an orchestration marker')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{
    ...owner,body:'task\n<!-- da-pr-quality-request:v2 {"x":1} -->' } }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{
    user:{login:'github-actions[bot]',type:'Bot',id:1},author_association:'NONE',
    body:'<!-- da-pr-quality-status:v1 -->' } }, prs), [955],
    'a marker with a different bot ID is ordinary feedback and cannot suppress reevaluation')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}}, comment:{user:{type:'User'},author_association:'NONE',body:'spam'} }, prs), [955],
    'outside collaborators and other commenters wake the evaluator; trust is checked from live data')
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:3} }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('pull_request_review', { pull_request:{number:955}, review:owner }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('pull_request_review', { pull_request:{number:955}, review:{...owner,author_association:'NONE'} }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('pull_request_review_comment', { pull_request:{number:955}, comment:owner }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('pull_request_review_comment', {
    pull_request:{number:955}, comment:{user:{login:'github-advanced-security[bot]',type:'Bot',id:57789},body:'Security finding'}
  }, prs), [955], 'security-provider review comments must also wake the gate')
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{
    name:'PR Feedback Preflight — exact HEAD review, GAP & learning', head_sha:head
  } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{
    name:'PR Quality Orchestrator', head_sha:head
  } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{name:'Foundation static checks',head_sha:head} }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{name:'Unknown external check',head_sha:head} }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{name:'codecov/patch',head_sha:head} }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('workflow_run', { workflow_run:{
    name:'Identity Organization Foundation', event:'pull_request', head_sha:head, conclusion:'success'
  } }, prs), [955], 'a completed trusted CI run wakes the exact current PR immediately')
  assert.deepEqual(selectPullRequestNumbers('workflow_run', { workflow_run:{
    name:'Identity Organization Foundation', event:'pull_request', head_sha:'f'.repeat(40), conclusion:'success'
  } }, prs), [956], 'correlation uses the immutable run head SHA against live open PR heads')
  assert.deepEqual(selectPullRequestNumbers('workflow_run', { workflow_run:{
    name:'Unknown workflow', event:'pull_request', head_sha:head
  } }, prs), [], 'unlisted workflows cannot wake privileged orchestration')
  assert.deepEqual(selectPullRequestNumbers('workflow_run', { workflow_run:{
    name:'Identity Organization Foundation', event:'push', head_sha:head
  } }, prs), [], 'push completions cannot be attributed to a PR')

  assert.deepEqual(selectPullRequestNumbers('schedule', {}, prs), [955,956],
    'scheduled reconciliation re-reads all open main-target PRs and relies on idempotent task keys')
  assert.deepEqual(selectPullRequestNumbers('workflow_dispatch', {}, prs), [])
  assert.ok(CI_WORKFLOW_RUN_NAMES.includes('Identity Organization Foundation'))
  assert.equal(new Set(CI_WORKFLOW_RUN_NAMES).size, CI_WORKFLOW_RUN_NAMES.length,
    'workflow completion allow-list must not contain duplicates')
})

test('check-run lifecycle updates the existing pending run and avoids duplicate contexts', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'pure deterministic check-run lifecycle policy', externalServices:false },
    inputData: { scenario:'existing in-progress check-run is updated in place; completed runs are only reused or replaced' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  assert.deepEqual(planQualityCheckRun('CLOSED', null), { action:'skip' })
  assert.deepEqual(planQualityCheckRun('WAITING_FOR_REVIEW', null),
    { action:'create', status:'in_progress' })
  assert.deepEqual(planQualityCheckRun('WAITING_FOR_REVIEW',
    { id:41, status:'in_progress', conclusion:null }),
    { action:'update', checkRunId:41, status:'in_progress' })
  assert.deepEqual(planQualityCheckRun('COMPLETE',
    { id:41, status:'in_progress', conclusion:null }),
    { action:'update', checkRunId:41, status:'completed' })
  assert.deepEqual(planQualityCheckRun('COMPLETE',
    { id:41, status:'completed', conclusion:'success' }),
    { action:'reuse', checkRunId:41 })
  assert.deepEqual(planQualityCheckRun('WAITING_FOR_CI',
    { id:41, status:'completed', conclusion:'success' }),
    { action:'create', status:'in_progress' })
  assert.deepEqual(planQualityCheckRun('COMPLETE',
    { id:41, status:'completed', conclusion:'failure' }),
    { action:'create', status:'completed' })

  const exactHead = 'a'.repeat(40)
  const ownRun = {
    id:41, name:'PR Feedback Preflight — exact HEAD review, GAP & learning',
    app:15368, headSha:exactHead,
    externalId:'orchestrator:700:1:pr-955:'+exactHead+':WAITING_FOR_REVIEW',
    started:'2026-12-31T10:00:00Z', status:'in_progress', conclusion:null
  }
  const otherPrRun = {
    ...ownRun, id:42, started:'2026-12-31T10:05:00Z',
    externalId:'orchestrator:701:1:pr-956:'+exactHead+':COMPLETE',
    status:'completed', conclusion:'success'
  }
  const identity = {
    pr:955, head:exactHead,
    context:'PR Feedback Preflight — exact HEAD review, GAP & learning', appId:15368
  }
  assert.equal(selectQualityCheckRun([ownRun,otherPrRun],identity)?.id,41,
    'A later check-run for a different PR with the same HEAD must not replace this PR run')
  assert.equal(selectQualityCheckRun([otherPrRun],identity),null,
    'A different PR check-run must never be reused as this PR evidence')
  assert.equal(selectQualityCheckRun([{...ownRun,externalId:'700:1:pr-955:'+exactHead}],identity),null,
    'A legacy or unbound check-run must not be attributed to this PR')
  assert.equal(selectQualityCheckRun(null,identity),null,
    'Missing check collections fail closed')
  assert.equal(selectQualityCheckRun([ownRun],{...identity,pr:0}),null,
    'Invalid PR identity fails closed')
  assert.equal(selectQualityCheckRun([ownRun],{...identity,appId:0}),null,
    'Invalid publisher identity fails closed')
  assert.equal(selectQualityCheckRun([{...ownRun,headSha:'f'.repeat(40)}],identity),null,
    'A different head cannot be reused')
  assert.equal(selectQualityCheckRun([{...ownRun,name:'another context'}],identity),null,
    'A different check context cannot be reused')
  const earlierPhase={...ownRun,id:40,started:'2026-12-31T09:00:00Z',
    externalId:'orchestrator:699:1:pr-955:'+exactHead+':WAITING_FOR_CI'}
  assert.equal(selectQualityCheckRun([earlierPhase,ownRun],identity)?.id,41,
    'The latest check-run for this PR is selected across phase transitions')
})

test('GitHub per-PR auto-merge is activated only after both independent audits and all gates pass', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'pure GitHub auto-merge activation policy', externalServices:false },
    inputData: { scenario:'the orchestrator may enable per-PR auto-merge only for a final, non-draft, open PR; GitHub still enforces branch protection' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  const current = { head:{sha:head}, base:{sha:base}, state:'open', draft:false, auto_merge:null }
  assert.deepEqual(planGitHubAutoMerge('WAITING_FOR_REVIEW', current, {head,base}), { action:'skip' })
  assert.deepEqual(planGitHubAutoMerge('READY', current, {head,base}), { action:'skip' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, draft:true }, {head,base}),
    { action:'blocked', reason:'PULL_REQUEST_NOT_READY' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, state:'closed' }, {head,base}),
    { action:'blocked', reason:'PULL_REQUEST_NOT_READY' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, head:{sha:'e'.repeat(40)} }, {head,base}),
    { action:'blocked', reason:'PULL_REQUEST_REVISION_CHANGED' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE', current, {head,base}),
    { action:'enable', method:'squash', expectedHead:head })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, auto_merge:{enabled_by:{login:'maintainer'},merge_method:'squash'} }, {head,base}),
    { action:'already-enabled', method:'squash' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, auto_merge:{enabled_by:{login:'maintainer'},merge_method:'merge'} }, {head,base}),
    { action:'blocked', reason:'AUTO_MERGE_METHOD_MISMATCH', actualMethod:'merge' })
  assert.deepEqual(planGitHubAutoMerge('COMPLETE',
    { ...current, auto_merge:{enabled_by:{login:'maintainer'}} }, {head,base}),
    { action:'blocked', reason:'AUTO_MERGE_METHOD_MISMATCH', actualMethod:'unknown' })
})

test('GitHub auto-merge GraphQL request is squash-only and pinned to the exact expected HEAD', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'pure auto-merge GraphQL request builder', externalServices:false },
    inputData: { scenario:'auto-merge request must be conditional on the exact PR HEAD and must never invoke mergePullRequest directly' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  const args = buildEnableAutoMergeGraphqlArgs('PR_node_955', head)
  assert.ok(args[0] === 'api' && args[1] === 'graphql')
  assert.ok(args.some(value => value.includes('mergeMethod:SQUASH')))
  assert.ok(args.some(value => value.includes('expectedHeadOid:$expectedHeadOid')))
  assert.deepEqual(args.slice(-4), ['-f', 'pullRequestId=PR_node_955', '-f', 'expectedHeadOid='+head])
  assert.throws(() => buildEnableAutoMergeGraphqlArgs('', head), /Invalid pull-request ID/)
  assert.throws(() => buildEnableAutoMergeGraphqlArgs('PR_node_955', 'not-a-sha'), /Invalid pull-request ID/)
})

test('trusted workflow context admits only safe default-branch wake-ups and rejects ref spoofing', (t) => {
  reportTestContext(t, {
    initialState: { suite: 'pr-quality-orchestrator', evaluator: 'pure deterministic state machine', externalServices: false },
    inputData: { scenario: "trusted workflow context admits exact main-target review events and rejects ref spoofing", fixture: 'synthetic baseInput() and test-local mutations' },
    intermediateGateResults: [],
    expected: { assertionOutcome: 'PASS' },
    actual: { status: 'RUNNING' }
  })

  const workflowRef = 'DenizOner/DogruAdres/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
  const common = { actions:'true', repository:'DenizOner/DogruAdres', headRepositoryFullName:'DenizOner/DogruAdres', workflowRef }

  for (const eventName of ['check_run', 'workflow_run', 'schedule']) {
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/heads/main'
    }), true)
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/pull/955/merge', pullRequestNumber:955, baseRef:'main'
    }), false)
  }
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'pull_request_target', ref:'refs/heads/main',
    pullRequestNumber:955, baseRef:'main'
  }), false, 'legacy pull_request_target invocations are not an authorized wake-up path')

  assert.equal(isTrustedPullRequestSource({
    repository:'DenizOner/DogruAdres', headRepositoryFullName:'DenizOner/DogruAdres'
  }), true, 'same-repository feature branches remain eligible')
  assert.equal(isTrustedPullRequestSource({
    repository:'DenizOner/DogruAdres', headRepositoryFullName:'contributor/DogruAdres'
  }), false, 'fork-origin PRs are not eligible for privileged automation')
  assert.equal(isTrustedPullRequestSource({
    repository:'DenizOner/DogruAdres', headRepositoryFullName:null
  }), false, 'unknown or deleted source repositories fail closed')
  assert.equal(isTrustedPullRequestSource({
    repository:'untrusted/OtherRepo', headRepositoryFullName:'untrusted/OtherRepo'
  }), false, 'a matching but untrusted repository cannot impersonate the target')

  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'pull_request_target', ref:'refs/heads/main',
    pullRequestNumber:955, baseRef:'main', headRepositoryFullName:'contributor/DogruAdres'
  }), false, 'legacy pull_request_target is denied regardless of PR source')
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'issue_comment', ref:'refs/heads/main',
    pullRequestNumber:955
  }), true, 'PR issue-comment wake-ups are admitted only with an identifiable PR')
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'issue_comment', ref:'refs/heads/main'
  }), false, 'issue comments without PR identity cannot wake the privileged orchestrator')

  for (const eventName of ['pull_request_review', 'pull_request_review_comment']) {
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/pull/955/merge',
      pullRequestNumber:955, baseRef:'main'
    }), true)
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/pull/955/merge',
      pullRequestNumber:955, baseRef:'main', headRepositoryFullName:'contributor/DogruAdres'
    }), false, 'review events from forks must never invoke the privileged orchestrator')
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/pull/956/merge',
      pullRequestNumber:955, baseRef:'main'
    }), false, 'PR merge ref must match event PR number')
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/pull/955/merge',
      pullRequestNumber:955, baseRef:'release'
    }), false, 'non-main base is not authorized')
    assert.equal(isTrustedOrchestratorContext({
      ...common, eventName, ref:'refs/heads/main',
      pullRequestNumber:955, baseRef:'main'
    }), false, 'review event must use the exact PR merge ref')
  }

  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'schedule', ref:'refs/pull/955/merge'
  }), false, 'scheduled reconciliation must execute only from protected main')
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'workflow_dispatch', ref:'refs/heads/main'
  }), false)
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/pull/955/merge',
    pullRequestNumber:955, baseRef:'main',
    workflowRef:workflowRef.replace('@refs/heads/main','@refs/heads/feature')
  }), false)
  assert.equal(isTrustedOrchestratorContext({
    ...common, eventName:'pull_request_review', ref:'refs/pull/955/merge',
    pullRequestNumber:955, baseRef:'main', actions:'false'
  }), false)
})

test('one PR reconciliation failure cannot strand the remaining open-PR sweep', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'per-PR failure isolation', externalServices:false },
    inputData: { scenario:'a malformed or transiently unavailable PR must not stop reconciliation of subsequent open PRs' },
    intermediateGateResults: [],
    expected: { processedPrs:[955,956,957], failedPrs:[956], allCandidatesAttempted:true },
    actual: { status:'RUNNING' }
  })
  const attempted = []
  const result = reconcilePullRequests([957,955,956,955,0,-1], pr => {
    attempted.push(pr)
    if (pr === 956) throw new Error('simulated transient GitHub API failure')
    return 'reconciled'
  })
  assert.deepEqual(attempted, [955,956,957], 'numbers are deduplicated and sorted')
  assert.deepEqual(result.completed, [
    { pr:955, result:'reconciled' },
    { pr:957, result:'reconciled' }
  ])
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].pr, 956)
  assert.match(result.failures[0].error.message, /simulated transient/)
  assert.throws(() => reconcilePullRequests('955', () => {}), /Invalid PR reconciliation/)
  assert.throws(() => reconcilePullRequests([955], null), /Invalid PR reconciliation/)
})

test('orchestration uses one-shot GitHub agent handoffs, not direct agent API dispatch', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'pure state machine plus comment handoff', externalServices:false },
    inputData: { scenario:'one supported @codex mention per exact stage/request key; no direct API or CLI invocation' },
    intermediateGateResults: [],
    expected: { reviewHandoff:'one mention', gapHandoff:'one mention', duplicateMentions:0, directAgentApiCalls:0 },
    actual: { status:'RUNNING' }
  })

  // Policy remains deterministic and has no hidden provider/API dependency.
  const source = deriveQualityPlan.toString()
  assert.ok(!/codex|openai|dispatch|fetch\(/i.test(source))
  const input = baseInput()
  const plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'REQUEST_REVIEW')
  assert.equal(plan.attempt, 1)

  // The comment builder emits a supported GitHub mention only when a new
  // request identity is created. A duplicate event reuses the same request
  // metadata and never repeats the handoff.
  const reviewGate = readFileSync(new URL('./review-gate.mjs', import.meta.url), 'utf8')
  assert.match(reviewGate, /reviewTask \? '@codex review' : '@codex'/)
  assert.match(reviewGate, /previousRequest\?\.requestKey === requestKey/)
  assert.doesNotMatch(reviewGate, /codex exec|openai\/codex-action|OPENAI_API_KEY/,
    'the orchestrator does not start a second agent runtime or need a separate API key')
})


test('full event lifecycle simulation is idempotent and has no autonomous retry loop', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'deterministic lifecycle simulation', externalServices:false },
    inputData: { scenario:'CI wake-up -> one Review task -> Review receipt -> learning -> one GAP task -> GAP receipt -> Ready/Complete; duplicates and stale revisions never create task storms' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS', duplicateTaskCount:0, autonomousAgentRetries:0 },
    actual: { status:'RUNNING' }
  })

  const input = baseInput()
  input.draft = true
  input.ciSettled = false
  input.ciReadyForTransition = false
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI')
  input.ciReadyForTransition = true

  // Source-ready CI exposes the Draft as Ready, which starts the B22 producer
  // jobs. The independent Review handoff waits for their exact-HEAD success.
  let plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'MARK_READY_FOR_REVIEW')
  assert.equal(plan.phase, 'READY_FOR_REVIEW')
  input.draft = false // Reflect the successful GitHub ready_for_review update.
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI')
  input.ciSettled = true
  plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'REQUEST_REVIEW')
  assert.equal(plan.attempt, 1)
  const firstReviewKey = plan.requestKey
  input.requests.push(request('review', firstReviewKey))

  // Duplicate webhooks and scheduled reconciliation must not republish a task.
  for (let i = 0; i < 30; i++) {
    plan = deriveQualityPlan(input)
    assert.equal(plan.action, 'WAIT')
    assert.equal(plan.phase, 'WAITING_FOR_REVIEW')
    assert.equal(plan.requestKey, firstReviewKey)
  }

  input.reviewPass = true
  input.reviewReport = { verdict:'PASS', commentId:701 }
  assert.equal(deriveQualityPlan(input).action, 'WRITE_LEARNING')
  input.learningValid = true
  plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'REQUEST_GAP')
  const firstGapKey = plan.requestKey
  input.requests.push(request('gap', firstGapKey))
  for (let i = 0; i < 30; i++) {
    plan = deriveQualityPlan(input)
    assert.equal(plan.action, 'WAIT')
    assert.equal(plan.phase, 'WAITING_FOR_GAP')
    assert.equal(plan.requestKey, firstGapKey)
  }

  input.gapPass = true
  assert.equal(deriveQualityPlan(input).action, 'COMPLETE')

  // A new commit invalidates old receipts and starts one new identity cycle.
  input.head = 'e'.repeat(40)
  input.ciSettled = false
  assert.equal(deriveQualityPlan(input).phase, 'WAITING_FOR_CI',
    'a new HEAD invalidates all prior CI evidence before a new Review task')
  input.ciSettled = true
  input.reviewPass = false
  input.reviewReport = null
  input.learningValid = false
  input.gapPass = false
  input.gapReport = null
  input.reviewRequestKey = 'f'.repeat(64)
  input.gapRequestKey = '9'.repeat(64)
  plan = deriveQualityPlan(input)
  assert.equal(plan.action, 'REQUEST_REVIEW')
  assert.equal(plan.requestKey, input.reviewRequestKey)
  input.requests.push(request('review', input.reviewRequestKey, input.pr, input.head))
  for (let i = 0; i < 10; i++) {
    plan = deriveQualityPlan(input)
    assert.equal(plan.action, 'WAIT')
    assert.equal(plan.phase, 'WAITING_FOR_REVIEW')
  }

  // Invalid reports wait for correction or a new commit; no agent retry is run.
  input.reviewReport = { verdict:'INVALID', commentId:702, reason:'wrong request_key' }
  assert.equal(deriveQualityPlan(input).phase, 'REVIEW_REPORT_INVALID')
  assert.equal(deriveQualityPlan(input).action, 'WAIT')
  input.closed = true
  assert.equal(deriveQualityPlan(input).action, 'CLOSED')
})


test('PR quality workflow is event-driven, protected-main-only and has no dispatch prerequisite', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-quality-orchestrator', evaluator:'workflow trigger/security contract', externalServices:false },
    inputData: { scenario:'normal PR progress wakes from lifecycle, feedback, audit and check events; manual dispatch is not a required transition' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS', workflowDispatchRequired:false },
    actual: { status:'RUNNING' }
  })
  const workflow = readFileSync(new URL('../../.github/workflows/pr-quality-orchestrator.yml', import.meta.url), 'utf8')
  const runner = readFileSync(new URL('./run-pr-quality-orchestrator.mjs', import.meta.url), 'utf8')
  assert.match(runner,
    /blockingPrerequisiteFailures\(derived\.input\.prerequisiteFailures, \{ draft: derived\.input\.draft \}\)/,
    'the human-readable status timeline must share the state machine blocker policy')
  assert.match(runner,
    /snapshot\.draft \? 'PASS — Draft transition pending' : 'PASS'/,
    'the Draft-only readiness marker must be interpreted using the live Draft state')
  assert.doesNotMatch(runner,
    /derived\.input\.prerequisiteFailures\.length\s*\?\s*'BLOCKED'/,
    'the timeline must not regress to treating PR-READY-04 as a blocking failure')
  // The Ready-for-review GraphQL mutation requires contents:write even though
  // the workflow does not modify repository files. Keep that extra authority
  // confined to this one privileged job, not the workflow-wide token scope.
  const orchestratorJob = workflow.split('  orchestrate:\n')[1] ?? ''
  const jobPermissions = orchestratorJob.split('    permissions:\n')[1]?.split('\n    steps:\n')[0] ?? ''
  assert.match(jobPermissions, /^\s+contents:\s+write\s*$/m,
    'the Ready-for-review GraphQL transition requires job-scoped contents:write')
  const workflowPermissions = workflow.split('\npermissions:\n')[1]?.split('\n\n')[0] ?? ''
  assert.match(workflowPermissions, /^\s+contents:\s+read\s*$/m,
    'contents:write must not be elevated to the workflow-wide token')
  assert.doesNotMatch(workflow, /^\s*pull_request_target:/m,
    'public-repository policy can reject pull_request_target before a job is created')
  for (const event of ['issue_comment:', 'pull_request_review:', 'pull_request_review_comment:', 'check_run:', 'workflow_run:', 'schedule:']) {
    assert.ok(workflow.includes(event), 'safe automatic wake-up event is missing: ' + event)
  }
  const workflowRunBlock = workflow.split('  workflow_run:\n')[1]?.split('\n  schedule:')[0] ?? ''
  for (const name of CI_WORKFLOW_RUN_NAMES) {
    assert.ok(workflowRunBlock.includes('- "' + name + '"'),
      'workflow_run trigger must include ' + name)
  }
  assert.match(workflow, /cron:\s*['"]\*\/15 \* \* \* \*['"]/,
    'scheduled reconciliation is the automatic recovery backstop')
  assert.match(workflow, /cancel-in-progress:\s*false/,
    'a newer event must not cancel an in-flight state transition')
  assert.match(workflow, /github\.workflow_ref == 'DenizOner\/DogruAdres\/\.github\/workflows\/pr-quality-orchestrator\.yml@refs\/heads\/main'/,
    'the privileged workflow must run only from protected main')
  assert.match(workflow, /ref:\s*\$\{\{ github\.workflow_sha \}\}/,
    'the runner must checkout the exact trusted workflow revision')
  assert.doesNotMatch(workflow, /^\s*workflow_dispatch:/m,
    'manual workflow dispatch cannot be part of ordinary PR orchestration')
  assert.match(runner, /event\.issue\?\.pull_request\s*\?\s*Number\(event\.issue\.number\)/,
    'issue_comment events must carry an identifiable PR number into the trusted-context check')
  assert.match(runner, /if \(snapshot\.baseRef !== 'main'\)/,
    'issue_comment wake-ups for non-main-target PRs must be rejected after live lookup')
  assert.match(runner, /reconcilePullRequests\(prs,\s*pr\s*=>\s*runForPullRequest\(pr,\s*pr\s*===\s*eventPrNumber\s*\?\s*deletedStatusRecovery\s*:\s*null\)\)/,
    'one PR failure must not stop the remaining sweep, and only the deleted comment PR may receive its recovery seed')
  assert.match(runner, /const deletedStatusRecovery = deletedStatusCommentRecoverySeed\(/,
    'deleted status recovery must originate from the authenticated event payload')
  const reviewGate = readFileSync(new URL('./review-gate.mjs', import.meta.url), 'utf8')
  assert.match(reviewGate, /reviewTask \? '@codex review' : '@codex'/,
    'the single status comment performs the one-shot GitHub Codex handoff')
  assert.match(reviewGate, /sameRequest \? previousRequest\.issuedAt/,
    'repeated reconciliation preserves the request identity and does not reissue it')
})
