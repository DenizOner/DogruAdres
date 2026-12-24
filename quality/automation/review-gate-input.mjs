import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const SHA40 = /^[a-f0-9]{40}$/
const SHA64 = /^[a-f0-9]{64}$/
const STAGES = new Set(['snapshot', 'pre-review', 'pre-ready', 'pre-ci', 'check'])

export function parseReviewGateDispatchEvent(event, context = {}) {
  const repository = context.repository
  const actor = context.actor
  const triggeringActor = context.triggeringActor
  const ref = context.ref
  const workflowSha = context.workflowSha
  const checkoutSha = context.checkoutSha
  if (!repository || !/^[^/]+\/[^/]+$/.test(repository)) throw Error('Missing or invalid GITHUB_REPOSITORY')
  const owner = repository.split('/')[0]
  if (actor?.toLowerCase() !== owner.toLowerCase()) throw Error('Only the repository owner may run PR feedback preflight')
  if (triggeringActor?.toLowerCase() !== owner.toLowerCase()) throw Error('Only the repository owner may trigger or rerun PR feedback preflight')
  const defaultBranch = event?.repository?.default_branch
  if (!defaultBranch || ref !== 'refs/heads/' + defaultBranch) throw Error('Preflight workflow must run from the repository default branch')
  if (event?.repository?.full_name?.toLowerCase() !== repository.toLowerCase()) throw Error('Workflow event repository mismatch')
  if (!SHA40.test(workflowSha ?? '') || !SHA40.test(checkoutSha ?? '') || checkoutSha !== workflowSha)
    throw Error('Trusted gate checkout must match the workflow source SHA')

  const inputs = event?.inputs
  if (!inputs || typeof inputs !== 'object') throw Error('Missing workflow_dispatch inputs')
  const stage = inputs.stage
  if (!STAGES.has(stage)) throw Error('Invalid preflight stage')
  const pr = Number(inputs.pr_number)
  if (!Number.isSafeInteger(pr) || pr < 1 || String(pr) !== String(inputs.pr_number).trim()) throw Error('Invalid PR number')

  let assessment = null
  if (stage === 'snapshot') {
    // Snapshot is a read-only live inventory; it deliberately needs no
    // owner-authored disposition JSON.
    if (typeof inputs.assessment_json === 'string' && inputs.assessment_json.trim())
      throw Error('Snapshot stage does not accept assessment_json; leave that field blank')
  } else {
    if (typeof inputs.assessment_json !== 'string' || !inputs.assessment_json.trim())
      throw Error('Missing assessment_json input')
    // GitHub's manual string field is effectively a single-line transport.
    // Accept a copied Markdown fence when it survives intact; raw JSON is preferred.
    const rawAssessment = inputs.assessment_json.trim()
    const lines = rawAssessment.split(/\r?\n/)
    let assessmentText = rawAssessment
    const fence = String.fromCharCode(96).repeat(3)
    const openingFence = lines[0]?.trim().toLowerCase()
    if ((openingFence === fence || openingFence === fence + 'json') &&
        lines.length >= 3 && lines[lines.length - 1].trim() === fence) {
      assessmentText = lines.slice(1, -1).join('\n').trim()
    }
    try { assessment = JSON.parse(assessmentText) }
    catch {
      throw Error('assessment_json is not valid JSON; paste the complete raw JSON contents, not a filename or download link')
    }
    if (!assessment || typeof assessment !== 'object' || Array.isArray(assessment))
      throw Error('Assessment must be a JSON object')
    if (assessment.pr !== pr || !SHA40.test(assessment.head ?? '') || !SHA40.test(assessment.base ?? '') ||
        !SHA64.test(assessment.feedbackVersion ?? '') ||
        !['normal', 'reconcile'].includes(assessment.mode) || !Array.isArray(assessment.dispositions))
      throw Error('Assessment identity or shape is invalid')
    if (stage !== 'pre-review' && assessment.mode !== 'normal')
      throw Error('Reconciliation mode is allowed only for pre-review')
  }

  return { stage, pr, assessment }
}

function main() {
  const outputPath = process.argv[2]
  if (!outputPath) throw Error('Usage: review-gate-input.mjs <assessment-output-path>')
  const eventPath = process.env.GITHUB_EVENT_PATH
  if (!eventPath) throw Error('GITHUB_EVENT_PATH is unavailable')
  const event = JSON.parse(readFileSync(eventPath, 'utf8'))
  const request = parseReviewGateDispatchEvent(event, {
    repository: process.env.GITHUB_REPOSITORY,
    actor: process.env.GITHUB_ACTOR,
    triggeringActor: process.env.GITHUB_TRIGGERING_ACTOR,
    ref: process.env.GITHUB_REF,
    workflowSha: process.env.GITHUB_WORKFLOW_SHA,
    checkoutSha: process.env.GITHUB_CHECKOUT_SHA
  })
  mkdirSync(dirname(outputPath), { recursive: true })
  if (request.assessment !== null) writeFileSync(outputPath, JSON.stringify(request.assessment, null, 2) + '\n', { flag: 'wx' })
  const manifest = {
    schema: 'PR-FEEDBACK-PREFLIGHT-v1',
    pr: request.pr,
    stage: request.stage,
    repository: process.env.GITHUB_REPOSITORY,
    actor: process.env.GITHUB_ACTOR,
    triggeringActor: process.env.GITHUB_TRIGGERING_ACTOR,
    eventName: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    workflow: process.env.GITHUB_WORKFLOW,
    workflowRef: process.env.GITHUB_WORKFLOW_REF,
    workflowSha: process.env.GITHUB_WORKFLOW_SHA,
    checkoutSha: process.env.GITHUB_CHECKOUT_SHA,
    runId: Number(process.env.GITHUB_RUN_ID),
    runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT)
  }
  writeFileSync(join(dirname(outputPath), 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    'stage=' + request.stage + '\npr=' + request.pr + '\n')
  console.log('Validated owner-only workflow_dispatch input for PR #' + request.pr + ' / ' + request.stage)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
