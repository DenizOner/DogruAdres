import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validatePublisherEnvelope, buildCheckRunPayload
} from './publish-pr-feedback-check.mjs'
import {
  PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID
} from './review-gate.mjs'

const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const manifest = () => ({
  schema: 'PR-FEEDBACK-PREFLIGHT-v1',
  pr: 861,
  stage: 'check',
  repository: 'DenizOner/DogruAdres',
  actor: 'DenizOner',
  triggeringActor: 'DenizOner',
  eventName: 'workflow_dispatch',
  ref: 'refs/heads/main',
  workflow: 'PR Feedback Preflight',
  workflowRef: 'DenizOner/DogruAdres/.github/workflows/pr-feedback-preflight.yml@refs/heads/main',
  workflowSha: 'c'.repeat(40),
  runId: 1234,
  runAttempt: 2,
  assessment: { pr: 861, head, base, feedbackVersion: 'd'.repeat(64), mode: 'normal', dispositions: [] }
})
const workflowRun = () => ({
  id: 1234, run_attempt: 2, event: 'workflow_dispatch',
  name: 'PR Feedback Preflight',
  path: '.github/workflows/pr-feedback-preflight.yml',
  head_branch: 'main', head_sha: 'c'.repeat(40),
  repository: { full_name: 'DenizOner/DogruAdres' },
  conclusion: 'success'
})
const context = () => ({
  manifest: manifest(), workflowRun(), repository: 'DenizOner/DogruAdres',
  owner: 'DenizOner', defaultBranch: 'main'
})

test('accepts only a complete owner-dispatched final check from protected main', () => {
  const result = validatePublisherEnvelope(context())
  assert.equal(result.publish, true)
  assert.equal(result.pr, 861)
  assert.equal(result.head, head)
  assert.equal(result.base, base)
})

test('ignores intermediate preflight stages; they cannot emit the required merge check', () => {
  const input = context()
  input.manifest.stage = 'pre-review'
  assert.deepEqual(validatePublisherEnvelope(input), { publish: false, reason: 'non-final-stage' })
})

test('rejects untrusted actors, altered workflow source, stale run IDs and wrong repository', () => {
  const cases = [
    x => { x.manifest.actor = 'contributor' },
    x => { x.manifest.triggeringActor = 'contributor' },
    x => { x.manifest.ref = 'refs/heads/contributor' },
    x => { x.workflowRun.head_sha = 'e'.repeat(40) },
    x => { x.workflowRun.path = '.github/workflows/untrusted.yml' },
    x => { x.manifest.runId = 999 },
    x => { x.manifest.repository = 'attacker/repo' },
    x => { x.workflowRun.repository.full_name = 'attacker/repo' },
    x => { x.manifest.assessment.feedbackVersion = 'not-a-hash' },
    x => { x.manifest.assessment.mode = 'reconcile' },
  ]
  for (const mutate of cases) {
    const input = context()
    mutate(input)
    assert.throws(() => validatePublisherEnvelope(input))
  }
})

test('builds only source-HEAD completed success/failure check runs with bounded summary', () => {
  const payload = buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head,
    conclusion: 'success', runId: 1234, runAttempt: 2, summary: 'verified'
  })
  assert.equal(payload.name, PR_FEEDBACK_GATE_CONTEXT)
  assert.equal(payload.head_sha, head)
  assert.equal(payload.status, 'completed')
  assert.equal(payload.conclusion, 'success')
  assert.equal(payload.external_id, '1234:2:pr-861:' + head)
  assert.ok(payload.output.summary.includes('verified'))
  assert.throws(() => buildCheckRunPayload({
    repo: 'DenizOner/DogruAdres', pr: 861, head, conclusion: 'neutral',
    runId: 1234, runAttempt: 2, summary: ''
  }))
  assert.equal(PR_FEEDBACK_GATE_APP_ID, 15368)
})
