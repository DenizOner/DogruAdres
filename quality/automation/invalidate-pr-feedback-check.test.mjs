import test from 'node:test'
import assert from 'node:assert/strict'
import {
  shouldInvalidateFeedbackGate, pullRequestNumber, buildInvalidationPayload
} from './invalidate-pr-feedback-check.mjs'
import { PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'

test('invalidates on PR source changes, reviews, review comments and thread resolution', () => {
  for (const event of ['pull_request_target','pull_request_review','pull_request_review_comment','pull_request_review_thread']) {
    assert.equal(shouldInvalidateFeedbackGate(event, { pull_request: { number: 861 } }), true, event)
  }
  assert.equal(shouldInvalidateFeedbackGate('issue_comment', {
    issue: { number: 861, pull_request: {} }, comment: { user: { login: 'maintainer', type: 'User' } }
  }), true)
})

test('does not invalidate for ordinary issues or Codecov status presentation', () => {
  assert.equal(shouldInvalidateFeedbackGate('issue_comment', {
    issue: { number: 100 }, comment: { user: { login: 'maintainer', type: 'User' } }
  }), false)
  assert.equal(shouldInvalidateFeedbackGate('issue_comment', {
    issue: { number: 861, pull_request: {} }, comment: { user: { login: 'codecov[bot]', type: 'Bot' } }
  }), false)
})

test('extracts PR identity from supported webhook shapes', () => {
  assert.equal(pullRequestNumber({ pull_request: { number: 861 } }), 861)
  assert.equal(pullRequestNumber({ issue: { number: 861, pull_request: {} } }), 861)
  assert.equal(pullRequestNumber({}), null)
})

test('publishes a failure bound to the live source HEAD and trusted Actions app', () => {
  const payload = buildInvalidationPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head: 'a'.repeat(40),
    runId: 1234, runAttempt: 2, eventName: 'issue_comment', action: 'created'
  })
  assert.equal(payload.name, PR_FEEDBACK_GATE_CONTEXT)
  assert.equal(payload.head_sha, 'a'.repeat(40))
  assert.equal(payload.status, 'completed')
  assert.equal(payload.conclusion, 'failure')
  assert.equal(payload.external_id, 'invalidate:1234:2:pr-861:' + 'a'.repeat(40))
  assert.ok(payload.output.summary.includes('issue_comment'))
  assert.equal(PR_FEEDBACK_GATE_APP_ID, 15368)
  assert.throws(() => buildInvalidationPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head: 'bad',
    runId: 1234, runAttempt: 2, eventName: 'issue_comment'
  }))
})
