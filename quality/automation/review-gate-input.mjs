import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const SHA40 = /^[a-f0-9]{40}$/
const SHA64 = /^[a-f0-9]{64}$/
const STAGES = new Set(['snapshot', 'pre-review', 'pre-ready', 'pre-ci', 'check'])

export function validateSnapshotPair(snapshot, inventory, expectedPr, expectedTarget = {}) {
  if (!Number.isSafeInteger(expectedPr) || expectedPr < 1 ||
      !snapshot || typeof snapshot !== 'object' ||
      !inventory || typeof inventory !== 'object' ||
      snapshot.pr !== expectedPr ||
      inventory.pr !== expectedPr ||
      !SHA40.test(snapshot.head ?? '') ||
      !SHA40.test(snapshot.base ?? '') ||
      !SHA40.test(snapshot.main ?? '') ||
      typeof snapshot.draft !== 'boolean' ||
      typeof snapshot.baseRef !== 'string' || !snapshot.baseRef ||
      !Number.isSafeInteger(snapshot.behind) || snapshot.behind < 0 ||
      !['OPEN', 'CLOSED'].includes(snapshot.state) ||
      !['MERGEABLE', 'CONFLICTING', 'UNKNOWN'].includes(snapshot.mergeable) ||
      !SHA40.test(inventory.head ?? '') ||
      !SHA40.test(inventory.base ?? '') ||
      !SHA40.test(inventory.main ?? '') ||
      typeof inventory.draft !== 'boolean' ||
      typeof inventory.baseRef !== 'string' || !inventory.baseRef ||
      !Number.isSafeInteger(inventory.behind) || inventory.behind < 0 ||
      !['OPEN', 'CLOSED'].includes(inventory.state) ||
      !['MERGEABLE', 'CONFLICTING', 'UNKNOWN'].includes(inventory.mergeable) ||
      !SHA64.test(snapshot.gapFeedbackVersion ?? '') ||
      !SHA64.test(snapshot.feedbackVersion ?? '') ||
      !SHA64.test(inventory.feedbackVersion ?? '') ||
      snapshot.head !== inventory.head ||
      snapshot.base !== inventory.base ||
      snapshot.main !== inventory.main ||
      snapshot.baseRef !== inventory.baseRef ||
      snapshot.behind !== inventory.behind ||
      snapshot.state !== inventory.state ||
      snapshot.mergeable !== inventory.mergeable ||
      snapshot.draft !== inventory.draft ||
      snapshot.feedbackVersion !== inventory.feedbackVersion) {
    throw Error('Snapshot and feedback inventory do not describe the same PR/HEAD/base/feedback version; rerun snapshot')
  }

  const ci = snapshot.ci
  const learningVersion = snapshot.learningCheckpointVersion
  if (!SHA64.test(snapshot.evidenceVersion ?? '') ||
      !SHA64.test(snapshot.ciEvidenceFingerprint ?? '') ||
      !SHA64.test(snapshot.reviewFingerprint ?? '') ||
      snapshot.reviewDiagnostics?.expectedFingerprint !== snapshot.reviewFingerprint ||
      !Number.isSafeInteger(snapshot.reviewDiffFileCount) || snapshot.reviewDiffFileCount < 1 ||
      !ci || !Array.isArray(ci.checks) || !Array.isArray(ci.runs) || ci.runs.length < 1 ||
      !Array.isArray(ci.statuses) ||
      !Array.isArray(inventory.items) ||
      !Array.isArray(snapshot.failures) ||
      !(learningVersion === 'NONE' || SHA64.test(learningVersion ?? ''))) {
    throw Error('Snapshot evidence metadata is incomplete or malformed; rerun snapshot')
  }
  if (!expectedTarget || typeof expectedTarget !== 'object' || Array.isArray(expectedTarget) ||
      (expectedTarget.head !== undefined && (!SHA40.test(expectedTarget.head ?? '') || snapshot.head !== expectedTarget.head)) ||
      (expectedTarget.base !== undefined && (!SHA40.test(expectedTarget.base ?? '') || snapshot.base !== expectedTarget.base)) ||
      (expectedTarget.draft !== undefined && (typeof expectedTarget.draft !== 'boolean' || snapshot.draft !== expectedTarget.draft)) ||
      (expectedTarget.headRepositoryFullName !== undefined &&
        (typeof expectedTarget.headRepositoryFullName !== 'string' ||
         !expectedTarget.headRepositoryFullName ||
         snapshot.headRepositoryFullName !== expectedTarget.headRepositoryFullName))) {
    throw Error('Snapshot pair does not match the expected PR event HEAD/base/draft')
  }
  // Drafts must be marked not-ready. A GAP failure is not universal because
  // the strictly scoped documentation-only path legitimately omits per-PR GAP.
  if (snapshot.draft === true && !snapshot.failures.includes('PR-READY-04')) {
    throw Error('Draft snapshot is missing its PR-READY-04 readiness failure')
  }
  if (snapshot.draft === false && snapshot.failures.includes('PR-READY-04')) {
    throw Error('Ready snapshot contains a stale PR-READY-04 readiness failure')
  }
  return true
}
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
    const snapshotInput = typeof inputs.assessment_json === 'string' ? inputs.assessment_json.trim() : ''
    if (snapshotInput && snapshotInput !== '{}')
      throw Error('Snapshot stage accepts only the default empty object; leave assessment_json at its default')
  } else {
    if (typeof inputs.assessment_json !== 'string' || !inputs.assessment_json.trim())
      throw Error('Missing assessment_json input')
    // The dispatch field must contain the raw JSON document, not a file path,
    // sandbox link, or Markdown code fence.
    try { assessment = JSON.parse(inputs.assessment_json) }
    catch {
      throw Error('assessment_json is not valid JSON; paste the complete raw JSON contents, not a filename, sandbox link, or Markdown code fence')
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
