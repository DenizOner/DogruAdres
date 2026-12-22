import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID } from './review-gate.mjs'

const SHA40 = /^[a-f0-9]{40}$/
const SHA64 = /^[a-f0-9]{64}$/
const PREFLIGHT_PATH = '.github/workflows/pr-feedback-preflight.yml'
const PREFLIGHT_NAME = 'PR Feedback Preflight'

export function validatePublisherEnvelope({ manifest, workflowRun, repository, owner, defaultBranch }) {
  if (!manifest || typeof manifest !== 'object' || !workflowRun || typeof workflowRun !== 'object')
    throw Error('Missing preflight publisher envelope')
  if (manifest.schema !== 'PR-FEEDBACK-PREFLIGHT-v1') throw Error('Unknown preflight manifest schema')
  if (manifest.stage !== 'check') return { publish: false, reason: 'non-final-stage' }
  if (manifest.repository !== repository || workflowRun.repository?.full_name !== repository)
    throw Error('Preflight repository identity mismatch')
  if (manifest.actor?.toLowerCase() !== owner.toLowerCase() ||
      manifest.triggeringActor?.toLowerCase() !== owner.toLowerCase())
    throw Error('Only the repository owner can publish the final delivery gate')
  if (manifest.eventName !== 'workflow_dispatch' || workflowRun.event !== 'workflow_dispatch')
    throw Error('The source preflight must be owner-dispatched workflow_dispatch')
  if (manifest.ref !== 'refs/heads/' + defaultBranch || workflowRun.head_branch !== defaultBranch)
    throw Error('The source preflight must run from the protected default branch')
  if (manifest.workflow !== PREFLIGHT_NAME || workflowRun.name !== PREFLIGHT_NAME ||
      workflowRun.path !== PREFLIGHT_PATH || !manifest.workflowRef?.endsWith('@refs/heads/' + defaultBranch))
    throw Error('Unexpected source workflow identity')
  if (!SHA40.test(manifest.workflowSha ?? '') || manifest.workflowSha !== workflowRun.head_sha)
    throw Error('Workflow source SHA mismatch')
  if (!Number.isSafeInteger(manifest.pr) || manifest.pr < 1 ||
      manifest.runId !== workflowRun.id || manifest.runAttempt !== workflowRun.run_attempt)
    throw Error('Preflight run identity mismatch')
  const assessment = manifest.assessment
  if (!assessment || assessment.pr !== manifest.pr || !SHA40.test(assessment.head ?? '') ||
      !SHA40.test(assessment.base ?? '') || !SHA64.test(assessment.feedbackVersion ?? '') ||
      assessment.mode !== 'normal' || !Array.isArray(assessment.dispositions))
    throw Error('Invalid owner assessment bound to preflight manifest')
  return { publish: true, pr: manifest.pr, head: assessment.head, base: assessment.base, assessment }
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

function findFiles(root) {
  const found = {}
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (['manifest.json', 'assessment.json', 'gate-result.json', 'gate-output.txt'].includes(name))
        found[name] = path
    }
  }
  walk(root)
  return found
}

function gh(args, input) {
  try {
    const raw = execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
    return JSON.parse(raw)
  } catch (error) {
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr.toString('utf8') : String(error.stderr ?? error.message ?? '')
    const stdout = Buffer.isBuffer(error.stdout) ? error.stdout.toString('utf8') : String(error.stdout ?? '')
    const detail = (stderr + '\n' + stdout).replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]').slice(0, 5000)
    throw Object.assign(new Error(detail || 'GitHub CLI request failed'), { cause: error })
  }
}

function sanitize(text) {
  return String(text ?? '')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .slice(0, 12000)
}

function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH
  const artifactRoot = process.env.PR_FEEDBACK_ARTIFACT_ROOT
  const repository = process.env.GITHUB_REPOSITORY
  const owner = process.env.GITHUB_REPOSITORY_OWNER
  if (!eventPath || !artifactRoot || !repository || !owner || !process.env.GH_TOKEN)
    throw Error('Missing trusted publisher runtime context')
  const event = JSON.parse(readFileSync(eventPath, 'utf8'))
  const workflowRun = event.workflow_run
  const defaultBranch = event.repository?.default_branch
  const artifactFiles = findFiles(artifactRoot)
  if (!artifactFiles.manifest.json || !artifactFiles.assessment.json || !artifactFiles['gate-result.json'])
    throw Error('The source preflight did not upload a complete manifest, assessment and gate result')
  const manifest = JSON.parse(readFileSync(artifactFiles['manifest.json'], 'utf8'))
  const assessment = JSON.parse(readFileSync(artifactFiles['assessment.json'], 'utf8'))
  manifest.assessment = assessment
  const envelope = validatePublisherEnvelope({ manifest, workflowRun, repository, owner, defaultBranch })
  if (!envelope.publish) {
    console.log('No final aggregate check is published for stage ' + manifest.stage)
    return
  }

  const gateResult = JSON.parse(readFileSync(artifactFiles['gate-result.json'], 'utf8'))
  const gateOutput = artifactFiles['gate-output.txt']
    ? readFileSync(artifactFiles['gate-output.txt'], 'utf8') : ''
  const gateFailed = workflowRun.conclusion !== 'success' || gateResult.exit_code !== 0 ||
    !Number.isInteger(gateResult.exit_code)
  let conclusion = 'failure'
  let summary = gateFailed
    ? 'The owner-dispatched final preflight did not pass. Review the exact source workflow artifact and rerun the normal check after remediation.'
    : 'The original owner-dispatched gate passed; live target and evidence are being independently re-read.'

  const pr = gh(['api', 'repos/' + repository + '/pulls/' + envelope.pr])
  const targetStillCurrent = pr.state === 'open' && pr.head?.sha === envelope.head &&
    pr.base?.sha === envelope.base && pr.base?.ref === defaultBranch
  if (!targetStillCurrent) {
    summary = 'The PR HEAD/base/state changed after the source preflight; no success can be carried forward. Rerun the final gate for the current exact target.'
  } else if (!gateFailed) {
    const assessmentPath = artifactFiles['assessment.json']
    try {
      const output = execFileSync('node', [
        'quality/automation/review-gate.mjs', 'check', String(envelope.pr), assessmentPath
      ], { encoding: 'utf8', env: process.env, maxBuffer: 32 * 1024 * 1024 })
      const after = gh(['api', 'repos/' + repository + '/pulls/' + envelope.pr])
      if (after.state === 'open' && after.head?.sha === envelope.head &&
          after.base?.sha === envelope.base && after.base?.ref === defaultBranch) {
        conclusion = 'success'
        summary = 'The trusted default-branch gate re-ran against live GitHub state and verified REVIEW-PROVENANCE-v2, TASK-GAP-AUDIT-v3, feedback inventory, settled CI evidence, protections and the learning checkpoint.\n\n' + sanitize(output)
      } else {
        summary = 'The PR target changed while the final gate was being re-evaluated; this check fails closed.'
      }
    } catch (error) {
      const detail = sanitize((error.stdout ? String(error.stdout) : '') + '\n' +
        (error.stderr ? String(error.stderr) : '') + '\n' + error.message)
      summary = 'The trusted default-branch gate failed against current live GitHub state.\n\n' + detail
    }
  } else {
    summary += '\n\n' + sanitize(gateOutput)
  }

  const payload = buildCheckRunPayload({
    repo: repository, pr: envelope.pr, head: envelope.head, conclusion,
    runId: workflowRun.id, runAttempt: workflowRun.run_attempt, summary
  })
  const created = gh(['api', 'repos/' + repository + '/check-runs', '--method', 'POST', '--input', '-'], JSON.stringify(payload))
  if (created.name !== PR_FEEDBACK_GATE_CONTEXT || created.head_sha !== envelope.head ||
      created.conclusion !== conclusion || created.status !== 'completed' ||
      created.app?.id !== PR_FEEDBACK_GATE_APP_ID)
    throw Error('GitHub did not confirm the aggregate check under the pinned Actions publisher')
  console.log(JSON.stringify({
    pr: envelope.pr, head: envelope.head, base: envelope.base,
    checkRunId: created.id, check: created.name, conclusion: created.conclusion,
    publisherAppId: created.app.id
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
