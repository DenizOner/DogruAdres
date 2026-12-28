import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'

const SHA40 = /^[a-f0-9]{40}$/
const SHA64 = /^[a-f0-9]{64}$/
const WORKFLOW_PATH = '.github/workflows/pr-feedback-preflight.yml'
const WORKFLOW_NAME = 'PR Feedback Preflight'

export function validateDispatchEnvelope({ manifest, assessment, repository, owner, actor,
  triggeringActor, eventName, ref, workflow, workflowRef, workflowSha, checkoutSha, runId, runAttempt, defaultBranch }) {
  if (!manifest || typeof manifest !== 'object' || !assessment || typeof assessment !== 'object')
    throw Error('Missing owner-dispatch manifest or assessment')
  if (manifest.schema !== 'PR-FEEDBACK-PREFLIGHT-v1' || manifest.stage !== 'check')
    throw Error('Only the final owner preflight stage can publish the required check')
  if (manifest.repository !== repository || assessment.pr !== manifest.pr)
    throw Error('Repository or PR identity mismatch')
  if (actor?.toLowerCase() !== owner?.toLowerCase() ||
      triggeringActor?.toLowerCase() !== owner?.toLowerCase() ||
      manifest.actor?.toLowerCase() !== owner?.toLowerCase() ||
      manifest.triggeringActor?.toLowerCase() !== owner?.toLowerCase())
    throw Error('Only the repository owner may publish the final delivery gate')
  if (eventName !== 'workflow_dispatch' || manifest.eventName !== eventName)
    throw Error('Final delivery gate must be owner-dispatched')
  if (ref !== 'refs/heads/' + defaultBranch || manifest.ref !== ref)
    throw Error('Final delivery gate must execute from the protected default branch')
  if (workflow !== WORKFLOW_NAME || manifest.workflow !== WORKFLOW_NAME ||
      workflowRef !== repository + '/' + WORKFLOW_PATH + '@refs/heads/' + defaultBranch ||
      manifest.workflowRef !== workflowRef)
    throw Error('Unexpected workflow source identity')
  if (!SHA40.test(workflowSha ?? '') || manifest.workflowSha !== workflowSha ||
      !SHA40.test(checkoutSha ?? '') || manifest.checkoutSha !== checkoutSha || checkoutSha !== workflowSha)
    throw Error('Trusted checkout SHA does not match the workflow source SHA')
  if (!Number.isSafeInteger(manifest.pr) || manifest.pr < 1 ||
      manifest.runId !== runId || manifest.runAttempt !== runAttempt ||
      !Number.isSafeInteger(runId) || runId < 1 ||
      !Number.isSafeInteger(runAttempt) || runAttempt < 1)
    throw Error('Preflight run identity mismatch')
  if (!SHA40.test(assessment.head ?? '') || !SHA40.test(assessment.base ?? '') ||
      !SHA64.test(assessment.feedbackVersion ?? '') || assessment.mode !== 'normal' ||
      !Array.isArray(assessment.dispositions))
    throw Error('Malformed final assessment or stale feedback binding')
  return { pr: manifest.pr, head: assessment.head, base: assessment.base, assessment }
}

export function buildCheckRunPayload({ repo, pr, head, conclusion, runId, runAttempt, summary }) {
  if (!SHA40.test(head ?? '') || !['success', 'failure'].includes(conclusion) ||
      !Number.isSafeInteger(pr) || pr < 1 || !Number.isSafeInteger(runId) || runId < 1 ||
      !Number.isSafeInteger(runAttempt) || runAttempt < 1)
    throw Error('Invalid aggregate check-run payload identity')
  return {
    name: PR_FEEDBACK_GATE_CONTEXT,
    head_sha: head,
    status: 'completed',
    conclusion,
    external_id: runId + ':' + runAttempt + ':pr-' + pr + ':' + head,
    details_url: 'https://github.com/' + repo + '/actions/runs/' + runId,
    output: {
      title: conclusion === 'success' ? 'Exact-HEAD delivery gate passed' : 'Exact-HEAD delivery gate blocked',
      summary: String(summary ?? '').slice(0, 60000) || 'No gate summary was produced.'
    }
  }
}

export function buildOrchestratorCheckRunPayload({ repo, pr, head, status, runId,
  runAttempt, phase, summary }) {
  if (!SHA40.test(head ?? '') || !['in_progress', 'completed'].includes(status) ||
      (status === 'completed' && phase !== 'COMPLETE') ||
      (status === 'in_progress' && phase === 'COMPLETE') ||
      !Number.isSafeInteger(pr) || pr < 1 ||
      !Number.isSafeInteger(runId) || runId < 1 ||
      !Number.isSafeInteger(runAttempt) || runAttempt < 1 ||
      typeof phase !== 'string' || !phase)
    throw Error('Invalid orchestrator check-run payload identity')
  return {
    name: PR_FEEDBACK_GATE_CONTEXT,
    head_sha: head,
    status,
    ...(status === 'completed' ? { conclusion: 'success', completed_at: new Date().toISOString() } : {}),
    external_id: 'orchestrator:' + runId + ':' + runAttempt + ':pr-' + pr + ':' + head + ':' + phase,
    details_url: 'https://github.com/' + repo + '/actions/runs/' + runId,
    output: {
      title: status === 'completed' ? 'Exact-HEAD delivery gate passed' : 'Exact-HEAD delivery gate pending',
      summary: String(summary ?? '').slice(0, 60000) || 'No gate summary was produced.'
    }
  }
}

function gh(args, input) {
  try {
    return JSON.parse(execFileSync('gh', args, {
      encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024
    }))
  } catch (error) {
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr.toString('utf8') : String(error.stderr ?? error.message ?? '')
    const stdout = Buffer.isBuffer(error.stdout) ? error.stdout.toString('utf8') : String(error.stdout ?? '')
    const detail = (stderr + '\n' + stdout)
      .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
      .slice(0, 5000)
    throw Object.assign(new Error(detail || 'GitHub CLI request failed'), { cause: error })
  }
}

function sanitize(value) {
  return String(value ?? '')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .slice(0, 12000)
}

function main() {
  const env = process.env
  const required = [
    'GH_TOKEN','GITHUB_REPOSITORY','GITHUB_REPOSITORY_OWNER','GITHUB_ACTOR',
    'GITHUB_TRIGGERING_ACTOR','GITHUB_EVENT_NAME','GITHUB_REF','GITHUB_WORKFLOW',
    'GITHUB_WORKFLOW_REF','GITHUB_WORKFLOW_SHA','GITHUB_CHECKOUT_SHA','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT',
    'PR_FEEDBACK_ASSESSMENT_PATH','PR_FEEDBACK_MANIFEST_PATH','PR_FEEDBACK_RESULT_PATH',
    'PR_FEEDBACK_OUTPUT_PATH'
  ]
  if (required.some(name => !env[name])) throw Error('Missing trusted dispatch publisher context')
  const manifest = JSON.parse(readFileSync(env.PR_FEEDBACK_MANIFEST_PATH, 'utf8'))
  const assessment = JSON.parse(readFileSync(env.PR_FEEDBACK_ASSESSMENT_PATH, 'utf8'))
  const result = JSON.parse(readFileSync(env.PR_FEEDBACK_RESULT_PATH, 'utf8'))
  const gateOutput = readFileSync(env.PR_FEEDBACK_OUTPUT_PATH, 'utf8')
  const defaultBranch = gh(['api', 'repos/' + env.GITHUB_REPOSITORY]).default_branch
  const envelope = validateDispatchEnvelope({
    manifest, assessment, repository: env.GITHUB_REPOSITORY,
    owner: env.GITHUB_REPOSITORY_OWNER, actor: env.GITHUB_ACTOR,
    triggeringActor: env.GITHUB_TRIGGERING_ACTOR, eventName: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF, workflow: env.GITHUB_WORKFLOW, workflowRef: env.GITHUB_WORKFLOW_REF,
    workflowSha: env.GITHUB_WORKFLOW_SHA, checkoutSha: env.GITHUB_CHECKOUT_SHA,
    runId: Number(env.GITHUB_RUN_ID),
    runAttempt: Number(env.GITHUB_RUN_ATTEMPT), defaultBranch
  })

  const prBefore = gh(['api', 'repos/' + env.GITHUB_REPOSITORY + '/pulls/' + envelope.pr])
  if (prBefore.state !== 'open' || prBefore.base?.ref !== defaultBranch)
    throw Error('Target PR is closed or no longer targets the protected default branch')
  let headForCheck = prBefore.head?.sha
  let conclusion = 'failure'
  let summary = 'The final owner-dispatched preflight did not pass.\n\n' + sanitize(gateOutput)
  const gatePassed = Number.isInteger(result.exit_code) && result.exit_code === 0

  if (headForCheck !== envelope.head || prBefore.base?.sha !== envelope.base) {
    summary = 'The PR HEAD/base changed during preflight. The current exact HEAD is blocked until the owner reruns the final gate.'
  } else if (gatePassed) {
    try {
      const output = execFileSync('node', [
        'quality/automation/review-gate.mjs', 'check', String(envelope.pr), env.PR_FEEDBACK_ASSESSMENT_PATH
      ], { encoding: 'utf8', env, maxBuffer: 32 * 1024 * 1024 })
      const prAfter = gh(['api', 'repos/' + env.GITHUB_REPOSITORY + '/pulls/' + envelope.pr])
      if (prAfter.state === 'open' && prAfter.head?.sha === envelope.head &&
          prAfter.base?.sha === envelope.base && prAfter.base?.ref === defaultBranch) {
        conclusion = 'success'
        summary = 'The trusted owner-dispatched main-branch gate re-read live GitHub state and verified exact-HEAD REVIEW-PROVENANCE-v3, TASK-GAP-AUDIT-v4, stable finding lifecycle, classified feedback inventory, catalogued branch and coverage checks, settled CI evidence, protections and the learning checkpoint.\n\n' + sanitize(output)
      } else {
        headForCheck = prAfter.head?.sha
        summary = 'The PR target changed while the final gate was being re-evaluated; this check fails closed on the current HEAD.'
      }
    } catch (error) {
      const detail = sanitize((error.stdout ? String(error.stdout) : '') + '\n' +
        (error.stderr ? String(error.stderr) : '') + '\n' + error.message)
      summary = 'The live final gate failed against current GitHub state.\n\n' + detail
    }
  }

  const payload = buildCheckRunPayload({
    repo: env.GITHUB_REPOSITORY, pr: envelope.pr, head: headForCheck, conclusion,
    runId: Number(env.GITHUB_RUN_ID), runAttempt: Number(env.GITHUB_RUN_ATTEMPT), summary
  })
  const created = gh(['api', 'repos/' + env.GITHUB_REPOSITORY + '/check-runs', '--method', 'POST', '--input', '-'], JSON.stringify(payload))
  if (created.name !== PR_FEEDBACK_GATE_CONTEXT || created.head_sha !== headForCheck ||
      created.conclusion !== conclusion || created.status !== 'completed' ||
      created.app?.id !== PR_FEEDBACK_GATE_APP_ID)
    throw Error('GitHub did not confirm the required check under the pinned Actions publisher')
  console.log(JSON.stringify({
    pr: envelope.pr, head: headForCheck, base: envelope.base,
    checkRunId: created.id, check: created.name, conclusion: created.conclusion,
    publisherAppId: created.app.id
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
