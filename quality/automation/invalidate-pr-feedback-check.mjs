import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'

const SHA40 = /^[a-f0-9]{40}$/

export function shouldInvalidateFeedbackGate(eventName, event) {
  if (eventName === 'issue_comment') {
    if (!event?.issue?.pull_request) return false
    // Codecov's mutable presentation comment is represented by its required
    // codecov/patch check and is deliberately excluded from feedback inventory.
    if (event.comment?.user?.login === 'codecov[bot]' && event.comment?.user?.type === 'Bot') return false
  }
  return ['pull_request_target', 'issue_comment', 'pull_request_review',
    'pull_request_review_comment', 'pull_request_review_thread'].includes(eventName)
}

export function pullRequestNumber(event) {
  const candidate = event?.pull_request?.number ?? event?.issue?.number ??
    event?.review?.pull_request?.number ?? event?.thread?.pull_request?.number
  return Number.isSafeInteger(candidate) && candidate > 0 ? candidate : null
}

export function buildInvalidationPayload({ repo, pr, head, runId, runAttempt, eventName, action }) {
  if (!SHA40.test(head ?? '') || !Number.isSafeInteger(pr) || pr < 1 ||
      !Number.isSafeInteger(runId) || runId < 1 ||
      !Number.isSafeInteger(runAttempt) || runAttempt < 1)
    throw Error('Invalid PR gate invalidation identity')
  return {
    name: PR_FEEDBACK_GATE_CONTEXT,
    head_sha: head,
    status: 'completed',
    conclusion: 'failure',
    external_id: 'invalidate:' + runId + ':' + runAttempt + ':pr-' + pr + ':' + head,
    details_url: 'https://github.com/' + repo + '/actions/runs/' + runId,
    output: {
      title: 'Final PR gate invalidated by newer feedback or PR state',
      summary: 'The PR source or feedback changed after the latest final delivery gate. The current exact HEAD must be re-assessed and the owner-only preflight check stage must pass again before merge.\n\nEvent: ' +
        String(eventName) + ' / ' + String(action ?? 'unknown')
    }
  }
}

function gh(args, input) {
  const raw = execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
  return JSON.parse(raw)
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME
  const eventPath = process.env.GITHUB_EVENT_PATH
  const repo = process.env.GITHUB_REPOSITORY
  const owner = process.env.GITHUB_REPOSITORY_OWNER
  if (!eventName || !eventPath || !repo || !owner || !process.env.GH_TOKEN)
    throw Error('Missing PR feedback invalidation runtime context')
  const event = JSON.parse(readFileSync(eventPath, 'utf8'))
  if (!shouldInvalidateFeedbackGate(eventName, event)) {
    console.log('No PR feedback invalidation is required for this event')
    return
  }
  const prNumber = pullRequestNumber(event)
  if (!prNumber) throw Error('Could not identify the affected pull request')
  const pr = gh(['api', 'repos/' + repo + '/pulls/' + prNumber])
  if (pr.state !== 'open' || !SHA40.test(pr.head?.sha ?? '')) {
    console.log('The affected pull request is no longer open; no active merge gate needs invalidation')
    return
  }
  const payload = buildInvalidationPayload({
    repo,
    pr: prNumber,
    head: pr.head.sha,
    runId: Number(process.env.GITHUB_RUN_ID),
    runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    eventName,
    action: event.action
  })
  const created = gh(['api', 'repos/' + repo + '/check-runs', '--method', 'POST', '--input', '-'], JSON.stringify(payload))
  if (created.name !== PR_FEEDBACK_GATE_CONTEXT || created.head_sha !== pr.head.sha ||
      created.status !== 'completed' || created.conclusion !== 'failure' ||
      created.app?.id !== PR_FEEDBACK_GATE_APP_ID)
    throw Error('GitHub did not confirm stale-gate invalidation under the pinned Actions publisher')
  console.log(JSON.stringify({
    pr: prNumber, head: pr.head.sha, checkRunId: created.id,
    check: created.name, conclusion: created.conclusion, publisherAppId: created.app.id
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
