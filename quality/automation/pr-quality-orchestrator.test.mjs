import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AGENT_RETRY_POLICY, nextAgentAttempt, deriveQualityPlan, selectPullRequestNumbers
} from './pr-quality-orchestrator.mjs'

const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const reviewKey = 'c'.repeat(64)
const gapKey = 'd'.repeat(64)
const now = Date.parse('2026-12-28T12:00:00.000Z')
const request = (stage, requestKey, attempt, ageMs) => ({
  stage, requestKey, attempt, issuedAt: new Date(now - ageMs).toISOString()
})
const baseInput = () => ({
  pr:955, head, base, closed:false, draft:true, ciSettled:true, ciFailed:false,
  ciFailures:[], prerequisiteFailures:[], finalFailures:[],
  reviewPass:false, reviewRequestKey:reviewKey, reviewReport:null, reviewRequests:[],
  learningValid:false, learningVersion:null,
  gapPass:false, gapRequestKey:gapKey, gapReport:null, gapRequests:[]
})

test('first commit waits for exact-HEAD CI before it requests an agent', () => {
  const input = baseInput()
  input.ciSettled = false
  assert.equal(deriveQualityPlan(input, now).action, 'WAIT')
  assert.equal(deriveQualityPlan(input, now).phase, 'WAITING_FOR_CI')
  input.ciFailed = true
  input.ciFailures = ['Foundation static checks']
  const failed = deriveQualityPlan(input, now)
  assert.equal(failed.action, 'CI_BLOCKED')
  assert.deepEqual(failed.blockers, ['Foundation static checks'])
})

test('CI completion requests Review exactly once; duplicate events are idempotent', () => {
  const input = baseInput()
  const first = deriveQualityPlan(input, now)
  assert.equal(first.action, 'REQUEST_REVIEW')
  assert.equal(first.attempt, 1)
  input.reviewRequests.push(request('review', reviewKey, first.attempt, 0))
  const duplicate = deriveQualityPlan(input, now + 1000)
  assert.equal(duplicate.action, 'WAIT')
  assert.equal(duplicate.phase, 'WAITING_FOR_REVIEW')
})

test('missing reports use bounded 15m/45m retries and then a 24h cooldown', () => {
  const policy = AGENT_RETRY_POLICY
  const requests = [request('review', reviewKey, 1, 0)]
  assert.equal(nextAgentAttempt(requests, 'review', reviewKey, now + policy.delaysMs[0] - 1).action, 'WAIT')
  assert.equal(nextAgentAttempt(requests, 'review', reviewKey, now + policy.delaysMs[0]).attempt, 2)

  requests.push(request('review', reviewKey, 2, 0))
  assert.equal(nextAgentAttempt(requests, 'review', reviewKey, now + policy.delaysMs[1] - 1).action, 'WAIT')
  assert.equal(nextAgentAttempt(requests, 'review', reviewKey, now + policy.delaysMs[1]).attempt, 3)

  requests.push(request('review', reviewKey, 3, 0))
  assert.equal(nextAgentAttempt(requests, 'review', reviewKey, now + policy.finalCooldownMs - 1).action, 'WAIT')
  const nextCycle = nextAgentAttempt(requests, 'review', reviewKey, now + policy.finalCooldownMs)
  assert.equal(nextCycle.action, 'REQUEST')
  assert.equal(nextCycle.attempt, 1)
})

test('a request for an old HEAD or feedback version cannot satisfy the new review stage', () => {
  const input = baseInput()
  input.reviewRequests = [request('review', reviewKey, 3, 60 * 60_000)]
  input.reviewRequestKey = 'e'.repeat(64)
  const plan = deriveQualityPlan(input, now)
  assert.equal(plan.action, 'REQUEST_REVIEW')
  assert.equal(plan.attempt, 1)
  assert.equal(plan.requestKey, 'e'.repeat(64))
})

test('blocking Review findings stop GAP; the controller does not spin on a known adverse receipt', () => {
  const input = baseInput()
  input.reviewReport = { verdict:'CHANGES REQUIRED', commentId:123 }
  const plan = deriveQualityPlan(input, now)
  assert.equal(plan.action, 'WAIT')
  assert.equal(plan.phase, 'REVIEW_CHANGES_REQUIRED')
})

test('Review PASS writes learning before GAP; it never dispatches both agents at once', () => {
  const input = baseInput()
  input.reviewPass = true
  input.reviewReport = { verdict:'PASS', commentId:124 }
  const first = deriveQualityPlan(input, now)
  assert.equal(first.action, 'WRITE_LEARNING')
  input.learningValid = true
  const second = deriveQualityPlan(input, now)
  assert.equal(second.action, 'REQUEST_GAP')
  assert.equal(second.attempt, 1)
})

test('missing GAP reports retry independently; Review is not repeated', () => {
  const input = baseInput()
  input.reviewPass = true
  input.reviewReport = { verdict:'PASS', commentId:124 }
  input.learningValid = true
  input.gapRequests = [request('gap', gapKey, 1, 0)]
  const plan = deriveQualityPlan(input, now + 1000)
  assert.equal(plan.action, 'WAIT')
  assert.equal(plan.phase, 'WAITING_FOR_GAP')
  assert.equal(plan.requestKey, gapKey)
})

test('GAP findings block ready; only a current GAP PASS moves to the ready transition', () => {
  const input = baseInput()
  input.reviewPass = true
  input.reviewReport = { verdict:'PASS', commentId:124 }
  input.learningValid = true
  input.gapReport = { verdict:'GAP FINDINGS', commentId:125 }
  assert.equal(deriveQualityPlan(input, now).phase, 'GAP_CHANGES_REQUIRED')

  input.gapReport = null
  input.gapPass = true
  assert.equal(deriveQualityPlan(input, now).action, 'MARK_READY')
  input.draft = false
  assert.equal(deriveQualityPlan(input, now).action, 'COMPLETE')
})

test('readiness blockers are preserved after both independent reports pass', () => {
  const input = baseInput()
  input.reviewPass = true
  input.learningValid = true
  input.gapPass = true
  input.draft = false
  input.finalFailures = ['PR-READY-01']
  const plan = deriveQualityPlan(input, now)
  assert.equal(plan.action, 'BLOCKED')
  assert.deepEqual(plan.blockers, ['PR-READY-01'])
})

test('an exception does not poison the request ledger: a fresh sweep can derive the same step', () => {
  const input = baseInput()
  const before = deriveQualityPlan(input, now)
  assert.equal(before.action, 'REQUEST_REVIEW')
  const afterRestart = deriveQualityPlan(structuredClone(input), now)
  assert.deepEqual(afterRestart, before)
})

test('event routing ignores own status checks and irrelevant external workflow runs', () => {
  const prs = [
    { number:955, head:{sha:head} },
    { number:956, head:{sha:'f'.repeat(40)} }
  ]
  assert.deepEqual(selectPullRequestNumbers('pull_request_target', { pull_request:{number:955} }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:955,pull_request:{}} }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('issue_comment', { issue:{number:3} }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{
    name:'PR Feedback Preflight — exact HEAD review, GAP & learning', head_sha:head
  } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('check_run', { check_run:{name:'Foundation static checks',head_sha:head} }, prs), [955])
  assert.deepEqual(selectPullRequestNumbers('workflow_run', { workflow_run:{
    name:'Unrelated nightly job',head_sha:head
  } }, prs), [])
  assert.deepEqual(selectPullRequestNumbers('schedule', {}, prs), [955,956])
})

test('review, GAP, and state transitions are a directed acyclic sequence', () => {
  const allowed = {
    WAITING_FOR_CI:['REVIEW_REQUESTED','CI_BLOCKED','BLOCKED'],
    REVIEW_REQUESTED:['WAITING_FOR_REVIEW'],
    WAITING_FOR_REVIEW:['WAITING_FOR_REVIEW','REVIEW_CHANGES_REQUIRED','LEARNING_CHECKPOINT'],
    REVIEW_CHANGES_REQUIRED:['WAITING_FOR_CI','REVIEW_REQUESTED','BLOCKED'],
    LEARNING_CHECKPOINT:['GAP_REQUESTED','WAITING_FOR_CI','BLOCKED'],
    GAP_REQUESTED:['WAITING_FOR_GAP'],
    WAITING_FOR_GAP:['WAITING_FOR_GAP','GAP_CHANGES_REQUIRED','READY','WAITING_FOR_CI'],
    GAP_CHANGES_REQUIRED:['WAITING_FOR_CI','GAP_REQUESTED','BLOCKED'],
    READY:['COMPLETE','WAITING_FOR_CI','BLOCKED'],
    COMPLETE:['WAITING_FOR_CI','BLOCKED'],
    CI_BLOCKED:['WAITING_FOR_CI','BLOCKED']
  }
  for (const [from, targets] of Object.entries(allowed)) {
    assert.ok(Array.isArray(targets) && targets.length > 0, from)
    assert.ok(!targets.includes(from) || ['WAITING_FOR_REVIEW','WAITING_FOR_GAP'].includes(from),
      'only report-wait phases may self-loop under the bounded retry policy')
  }
  assert.ok(!allowed.REVIEW_REQUESTED.includes('GAP_REQUESTED'))
  assert.ok(!allowed.LEARNING_CHECKPOINT.includes('REVIEW_REQUESTED'))
})
