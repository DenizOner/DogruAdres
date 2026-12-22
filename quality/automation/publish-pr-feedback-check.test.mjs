import test from 'node:test'
import assert from 'node:assert/strict'
import { validateDispatchEnvelope, buildCheckRunPayload } from './publish-pr-feedback-check.mjs'
import { PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'

const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
function fixture() {
  const workflowRef = 'DenizOner/DogruAdres/.github/workflows/pr-feedback-preflight.yml@refs/heads/main'
  return {
    manifest: {
      schema: 'PR-FEEDBACK-PREFLIGHT-v1', pr: 861, stage: 'check',
      repository: 'DenizOner/DogruAdres', actor: 'DenizOner',
      triggeringActor: 'DenizOner', eventName: 'workflow_dispatch',
      ref: 'refs/heads/main', workflow: 'PR Feedback Preflight', workflowRef,
      workflowSha: 'c'.repeat(40), runId: 1234, runAttempt: 2
    },
    assessment: { pr: 861, head, base, feedbackVersion: 'd'.repeat(64), mode: 'normal', dispositions: [] },
    repository: 'DenizOner/DogruAdres', owner: 'DenizOner', actor: 'DenizOner',
    triggeringActor: 'DenizOner', eventName: 'workflow_dispatch',
    ref: 'refs/heads/main', workflow: 'PR Feedback Preflight', workflowRef,
    workflowSha: 'c'.repeat(40), runId: 1234, runAttempt: 2, defaultBranch: 'main'
  }
}

test('accepts only complete final owner dispatch from protected main', () => {
  const result = validateDispatchEnvelope(fixture())
  assert.equal(result.pr, 861)
  assert.equal(result.head, head)
  assert.equal(result.base, base)
})

test('rejects untrusted actor, source ref, workflow, run identity and malformed assessment', () => {
  const mutations = [
    x => { x.actor = 'contributor' },
    x => { x.triggeringActor = 'contributor' },
    x => { x.ref = 'refs/heads/contributor' },
    x => { x.workflowRef = 'DenizOner/DogruAdres/.github/workflows/evil.yml@refs/heads/main' },
    x => { x.manifest.workflowSha = 'not-a-sha' },
    x => { x.runId = 999 },
    x => { x.repository = 'attacker/repo' },
    x => { x.assessment.feedbackVersion = 'not-a-hash' },
    x => { x.assessment.mode = 'reconcile' }
  ]
  for (const mutate of mutations) {
    const input = fixture()
    mutate(input)
    assert.throws(() => validateDispatchEnvelope(input))
  }
})

test('does not publish intermediate stages', () => {
  const input = fixture()
  input.manifest.stage = 'pre-review'
  assert.throws(() => validateDispatchEnvelope(input))
})

test('builds a completed source-HEAD check with pinned Actions publisher identity', () => {
  const payload = buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head, conclusion: 'success',
    runId: 1234, runAttempt: 2, summary: 'verified'
  })
  assert.equal(payload.name, PR_FEEDBACK_GATE_CONTEXT)
  assert.equal(payload.head_sha, head)
  assert.equal(payload.status, 'completed')
  assert.equal(payload.conclusion, 'success')
  assert.equal(payload.external_id, '1234:2:pr-861:' + head)
  assert.ok(payload.output.summary.includes('verified'))
  assert.equal(PR_FEEDBACK_GATE_APP_ID, 15368)
  assert.throws(() => buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head,
    conclusion: 'neutral', runId: 1234, runAttempt: 2, summary: ''
  }))
})
