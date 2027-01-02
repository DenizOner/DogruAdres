import { REQUIRED_CHECKS, RULESET_REQUIRED_CONTEXTS, COVERAGE_REQUIRED_CHECKS } from '../ci/ci-impact-plan.mjs'
import { CODEX_REVIEW_BOT_ID, parseQualityStatusComment } from './review-gate.mjs'

export { CODEX_REVIEW_BOT_ID }

// Only these native CI workflows may wake the orchestrator on completion.
// The workflow-run payload is a signal, never acceptance evidence.
export const CI_WORKFLOW_RUN_NAMES = Object.freeze(["Identity Organization Foundation","CI Workflow & Secret Hygiene","Architecture & Code Quality","Security Deep Audit","Real Application DAST (OWASP ZAP)","Mutation & Load Testing","Real API Load (k6)","Isolated release filesystem contract","Medusa Redis Event Bus integration","Redis ACL template integration","Safe branch lifecycle inventory (NO DELETION)","Governance automation and browser tooling"])

// Pure, event-driven orchestration policy for PR quality.
// Human or local agents perform the requested review/audit and post a report.
// GitHub evaluates the report event and advances one stage. No agent API,
// paid Codex subscription, manual workflow dispatch or agent retry loop; it never invokes a direct merge API
// is required by this module.

const STAGES = new Set(['review', 'gap'])
// Stable GitHub Actions App bot identity. Marker text alone never grants
// control-comment authority: ordinary human feedback may contain copied HTML comments.
const GITHUB_ACTIONS_BOT_ID = 41898282
const TRUSTED_REPOSITORY = 'DenizOner/DogruAdres'

/**
 * The privileged orchestrator may act only on PRs whose head is in the
 * protected repository. Same-repository feature branches remain supported;
 * fork-origin PRs are rejected, including when their base is main.
 */
export function isTrustedPullRequestSource({ repository, headRepositoryFullName }) {
  return repository === TRUSTED_REPOSITORY &&
    headRepositoryFullName === TRUSTED_REPOSITORY
}
const sha40 = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const sha64 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export function isTrustedOrchestratorContext({
  actions, repository, ref, workflowRef, eventName, pullRequestNumber, baseRef,
  headRepositoryFullName
}) {
  const expectedWorkflowRef =
    'DenizOner/DogruAdres/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
  if (actions !== 'true' || repository !== 'DenizOner/DogruAdres' ||
      workflowRef !== expectedWorkflowRef) return false

  // Comment/check/workflow/schedule handlers execute only from protected main.
  // Issue-comment events must identify an actual PR; the runner then re-reads
  // its live baseRef and rejects non-main PRs. Public-repository event policy
  // can reject pull_request_target before a job is created, so it is not used.
  if (eventName === 'issue_comment')
    return ref === 'refs/heads/main' && Number.isSafeInteger(pullRequestNumber) &&
      pullRequestNumber > 0
  if (['check_run', 'workflow_run', 'schedule'].includes(eventName))
    return ref === 'refs/heads/main'

  // GitHub native review events use refs/pull/<number>/merge while the workflow
  // source is still loaded from main. Admit only the exact PR targeting main.
  if (['pull_request_review', 'pull_request_review_comment'].includes(eventName)) {
    return Number.isSafeInteger(pullRequestNumber) && pullRequestNumber > 0 &&
      baseRef === 'main' && ref === 'refs/pull/' + pullRequestNumber + '/merge' &&
      isTrustedPullRequestSource({ repository, headRepositoryFullName })
  }

  // Manual dispatch, fork events and unknown event types are denied.
  // Scheduled reconciliation is explicitly admitted above only from protected main.
  return false
}

// PR-READY-04 is a readiness-state marker, not a blocking source defect while
// the PR is intentionally Draft. Keep this policy shared by planning and
// status reporting so the timeline cannot contradict the state machine.
export function blockingPrerequisiteFailures(failures, options = {}) {
  if (!Array.isArray(failures)) throw Error('Invalid prerequisite failure list')
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      (options.draft !== undefined && typeof options.draft !== 'boolean'))
    throw Error('Invalid prerequisite failure state')
  // PR-READY-04 is the expected not-ready marker only while GitHub says Draft.
  // On a Ready PR it is contradictory evidence and must remain blocking.
  return options.draft === true
    ? failures.filter(id => id !== 'PR-READY-04')
    : [...failures]
}

// GitHub's Ready marker is distinct from both CI completion and independent Review.
export function qualityStatusTimeline(input) {
  if (!input || typeof input !== "object") throw Error("Invalid quality status timeline input")
  const phase = typeof input.phase === "string" ? input.phase : ""
  const reviewStatus = input.reviewPass === true ? "PASS" :
    (phase.startsWith("REVIEW_") || phase === "WAITING_FOR_REVIEW" ? phase : "PENDING")
  const gapStatus = input.gapPass === true ? "PASS" :
    (phase.startsWith("GAP_") || phase === "WAITING_FOR_GAP" ? phase : "PENDING")
  return [
    ["GitHub PR status", input.draft === true ? "DRAFT" : "READY (Draft değil)"],
    ["Pre-Ready CI", input.ciReadyForTransition === true ? "PASS" : input.ciFailed === true ? "FAILED" : "WAITING"],
    // Only attribute a failure to Post-Ready after the pre-Ready gate itself passed.
    ["Post-Ready CI", input.draft === true ? "NOT STARTED" :
      input.ciSettled === true ? "PASS" :
      input.ciReadyForTransition === true && input.ciFailed === true ? "FAILED" : "WAITING"],
    ["Independent Review", reviewStatus],
    ["Learning checkpoint", input.learningValid === true ? "PASS" : "PENDING"],
    ["Independent GAP Audit", gapStatus],
    ["Auto-merge", phase === "COMPLETE" ? "ENABLED / WAITING FOR PROTECTION" : "NOT ENABLED"],
  ]
}

// Reconcile every PR independently. A malformed snapshot, transient API
// failure or one PR's auto-merge issue must not abort a scheduled sweep for
// other PRs. The caller reports the failures after all candidates were tried.
export function reconcilePullRequests(prNumbers, reconcile) {
  if (!Array.isArray(prNumbers) || typeof reconcile !== 'function')
    throw Error('Invalid PR reconciliation inputs')
  const numbers = [...new Set(prNumbers.filter(n => Number.isSafeInteger(n) && n > 0))]
    .sort((a, b) => a - b)
  const completed = []
  const failures = []
  for (const pr of numbers) {
    try {
      completed.push({ pr, result: reconcile(pr) })
    } catch (error) {
      failures.push({ pr, error })
    }
  }
  return { completed, failures }
}

function hasRequest(requests, stage, requestKey) {
  return (Array.isArray(requests) ? requests : []).some(request =>
    request?.stage === stage && request.requestKey === requestKey &&
    request.pr > 0 && request.head && request.base)
}

export function buildEnableAutoMergeGraphqlArgs(nodeId, expectedHead) {
  if (typeof nodeId !== 'string' || !nodeId.trim() || !sha40(expectedHead))
    throw Error('Invalid pull-request ID or expected head for auto-merge activation')
  return [
    'api', 'graphql', '-f',
    'query=mutation($pullRequestId:ID!,$expectedHeadOid:GitObjectID!){enablePullRequestAutoMerge(input:{pullRequestId:$pullRequestId,mergeMethod:SQUASH,expectedHeadOid:$expectedHeadOid}){pullRequest{id autoMergeRequest{enabledAt mergeMethod}}}}',
    '-f', 'pullRequestId=' + nodeId,
    '-f', 'expectedHeadOid=' + expectedHead
  ]
}

export function planGitHubAutoMerge(phase, pullRequest, expected = {}) {
  if (phase !== 'COMPLETE') return { action: 'skip' }
  if (!pullRequest || pullRequest.state !== 'open' || pullRequest.draft === true)
    return { action: 'blocked', reason: 'PULL_REQUEST_NOT_READY' }
  if (!sha40(expected.head) || !sha40(expected.base) ||
      pullRequest.head?.sha !== expected.head || pullRequest.base?.sha !== expected.base)
    return { action: 'blocked', reason: 'PULL_REQUEST_REVISION_CHANGED' }
  if (pullRequest.auto_merge) {
    const method = String(pullRequest.auto_merge.merge_method ?? '').toLowerCase()
    return method === 'squash'
      ? { action: 'already-enabled', method: 'squash' }
      : { action: 'blocked', reason: 'AUTO_MERGE_METHOD_MISMATCH', actualMethod: method || 'unknown' }
  }
  return { action: 'enable', method: 'squash', expectedHead: expected.head }
}

// GitHub check-runs belong to commits, not pull requests. Two open PRs can
// legitimately share a HEAD SHA, so name+app+SHA is not enough to attribute
// an orchestrator check-run to the current PR.
export function selectQualityCheckRun(checks, { pr, head, context, appId } = {}) {
  if (!Array.isArray(checks) || !Number.isSafeInteger(pr) || pr < 1 ||
      !sha40(head) || typeof context !== 'string' || !context ||
      !Number.isSafeInteger(appId) || appId < 1) return null
  const matches = checks.filter(check => {
    if (check?.name !== context || check?.app !== appId || check?.headSha !== head ||
        typeof check.externalId !== 'string') return false
    const fields = check.externalId.split(':')
    return fields.length === 6 && fields[0] === 'orchestrator' &&
      /^\d+$/.test(fields[1]) && /^\d+$/.test(fields[2]) &&
      fields[3] === 'pr-' + pr && fields[4] === head &&
      typeof fields[5] === 'string' && fields[5].length > 0
  })
  return matches.sort((a, b) =>
    Date.parse(b.started ?? 0) - Date.parse(a.started ?? 0) ||
    Number(b.id ?? 0) - Number(a.id ?? 0))[0] ?? null
}

export function planQualityCheckRun(phase, latest) {
  if (phase === 'CLOSED') return { action: 'skip' }
  const complete = phase === 'COMPLETE'
  if (complete && latest?.status === 'completed' && latest.conclusion === 'success' &&
      Number.isSafeInteger(latest.id)) {
    return { action: 'reuse', checkRunId: latest.id }
  }
  if (latest?.status === 'in_progress' && Number.isSafeInteger(latest.id)) {
    return {
      action: 'update',
      checkRunId: latest.id,
      status: complete ? 'completed' : 'in_progress'
    }
  }
  return { action: 'create', status: complete ? 'completed' : 'in_progress' }
}

/**
 * The status graph is intentionally monotonic for one exact PR/HEAD/feedback
 * identity: source prerequisites and CI -> Ready -> independent Review ->
 * learning -> independent GAP -> final gates/auto-merge. A report with findings
 * pauses on that identity; a new HEAD or feedback version creates a new key.
 * An already-published request is never republished, so duplicate GitHub events
 * cannot create an agent loop or comment storm.
 */
export function deriveQualityPlan(input) {
  if (!input || typeof input !== 'object' ||
      !Number.isSafeInteger(input.pr) || input.pr < 1 ||
      !sha40(input.head) || !sha40(input.base) ||
      typeof input.draft !== 'boolean' ||
      !Array.isArray(input.prerequisiteFailures) ||
      !Array.isArray(input.finalFailures) ||
      !Array.isArray(input.requests)) {
    throw Error('Incomplete PR quality orchestration snapshot')
  }

  const base = { pr: input.pr, head: input.head, base: input.base }
  if (input.closed) return { ...base, action: 'CLOSED', phase: 'CLOSED',
    detail: 'The pull request is closed. No further audit tasks will be issued.' }

  // Draft state is deliberately not a blocker: the process starts while the
  // author is still preparing the PR. All other source-readiness failures stay
  // fail-closed until the author fixes them.
  const blockers = blockingPrerequisiteFailures(input.prerequisiteFailures, { draft: input.draft })
  if (blockers.length) return { ...base, action: 'BLOCKED', phase: 'BLOCKED', blockers,
    detail: 'Resolve the listed readiness prerequisites. No independent audit task is issued while these source conditions are unsafe.' }

  // Draft and Ready states have different CI contracts. The B22 aggregate
  // deliberately succeeds in Draft while its real Chrome/ClamAV producer jobs
  // are skipped. That is sufficient only to expose a source-ready PR; after
  // the Ready transition, the full exact-HEAD producer evidence is mandatory.
  const phaseCiSettled = input.draft
    ? input.ciReadyForTransition === true
    : input.ciSettled === true
  if (!phaseCiSettled) return {
    ...base, action: input.ciFailed ? 'CI_BLOCKED' : 'WAIT',
    phase: input.ciFailed ? 'CI_BLOCKED' : 'WAITING_FOR_CI',
    blockers: input.ciFailures ?? [],
    detail: input.ciFailed
      ? 'Current exact-HEAD CI/security evidence contains a failed or cancelled required check. A new successful run is required.'
      : input.draft
        ? 'Waiting for exact-HEAD source, static, build, test and security checks before the Ready transition.'
        : 'Waiting for all exact-HEAD required CI, security, planner, coverage and individual B22 producer checks to succeed.'
  }

  // Ready starts the real B22 Chrome/ClamAV producers. Do not publish a Review
  // task in this same pass: the next live snapshot must prove those individual
  // producer checks completed successfully for this exact HEAD.
  if (input.draft) return {
    ...base, action:'MARK_READY_FOR_REVIEW', phase:'READY_FOR_REVIEW',
    detail:'Pre-Ready exact-HEAD source and CI checks are complete. Mark the PR Ready to start the mandatory B22 producers; independent Review is handed off only after all three producer checks succeed.'
  }

  if (!input.reviewPass) {
    const report = input.reviewReport
    if (report?.verdict === 'INVALID') return {
      ...base, action: 'WAIT', phase: 'REVIEW_REPORT_INVALID',
      reportId: report.commentId ?? null,
      detail: report.reason ?? 'A current-HEAD Review report exists but its schema or request binding is invalid. Correct the report; do not create another task.'
    }
    if (report && ['CHANGES REQUIRED', 'BLOCKED'].includes(report.verdict)) return {
      ...base, action: 'WAIT', phase: 'REVIEW_CHANGES_REQUIRED',
      reportId: report.commentId ?? null,
      detail: 'The current independent Review found issues. Correct the code or feedback, then the new exact identity will receive a fresh Review request.'
    }
    if (hasRequest(input.requests, 'review', input.reviewRequestKey)) return {
      ...base, action: 'WAIT', phase: 'WAITING_FOR_REVIEW',
      requestKey: input.reviewRequestKey,
      detail: 'The exact Review task is visible in the persistent PR Quality status comment. Waiting for the independent reviewer to update its single report comment.'
    }
    return { ...base, action: 'REQUEST_REVIEW', phase: 'REVIEW_REQUESTED',
      requestKey: input.reviewRequestKey, attempt: 1,
      detail: 'CI and source prerequisites are ready. Publish the task inside the single persistent PR Quality status comment; do not create a separate request comment.' }
  }

  if (!input.learningValid) return {
    ...base, action: 'WRITE_LEARNING', phase: 'LEARNING_CHECKPOINT',
    detail: 'A valid current Review PASS exists. The orchestrator will write its validated learning record into the PR body before requesting GAP.'
  }

  if (!input.gapPass) {
    const report = input.gapReport
    if (report?.verdict === 'INVALID') return {
      ...base, action: 'WAIT', phase: 'GAP_REPORT_INVALID',
      reportId: report.commentId ?? null,
      detail: report.reason ?? 'A current-HEAD GAP report exists but its schema or request binding is invalid. Correct the report; do not create another task.'
    }
    if (report && ['GAP FINDINGS', 'GAP BLOCKED'].includes(report.verdict)) return {
      ...base, action: 'WAIT', phase: 'GAP_CHANGES_REQUIRED',
      reportId: report.commentId ?? null,
      detail: 'The independent GAP audit found incomplete work. Correct the identified gaps; a changed HEAD or feedback identity will automatically initiate the next cycle.'
    }
    if (hasRequest(input.requests, 'gap', input.gapRequestKey)) return {
      ...base, action: 'WAIT', phase: 'WAITING_FOR_GAP',
      requestKey: input.gapRequestKey,
      detail: 'The exact GAP task is visible in the persistent PR Quality status comment. Waiting for the independent auditor to update its single report comment.'
    }
    return { ...base, action: 'REQUEST_GAP', phase: 'GAP_REQUESTED',
      requestKey: input.gapRequestKey, attempt: 1,
      detail: 'Review and learning are complete. Publish the GAP task in the persistent PR Quality status comment; the auditor edits the existing GAP report comment.' }
  }

  const finalBlockers = blockingPrerequisiteFailures(input.finalFailures, { draft: input.draft })
  if (finalBlockers.length) return {
    ...base, action: 'BLOCKED', phase: 'BLOCKED', blockers: finalBlockers,
    detail: 'Independent Review and GAP passed, but one or more final readiness or feedback-disposition conditions remain unsatisfied.'
  }

  return { ...base, action: 'COMPLETE', phase: 'COMPLETE',
    detail: 'The current HEAD/base has passed the complete automated PR quality process. GitHub per-PR squash auto-merge is enabled; GitHub will perform the final merge only after every required protection condition passes.' }
}

/**
 * Event routing is deliberately narrow. Comments produced by this workflow
 * carry the quality-control marker and are ignored, preventing self-trigger
 * loops. CI events are correlated only by the exact open PR head SHA.
 */
const SHARED_QUALITY_STATUS_MARKER = '<!-- da-pr-quality-status:v1 -->'

/**
 * A deleted combined status comment may be the only surviving copy of the
 * immutable Review/GAP receipt ledger. Recover its exact body from the
 * authenticated issue_comment webhook payload, but only for the matching PR
 * and the repository's real GitHub Actions bot identity.
 *
 * The caller must still validate the complete status schema before attaching
 * this as a read-only recovery seed to a freshly fetched live PR snapshot.
 */
export function deletedStatusCommentRecoverySeed(eventName, event, pullRequestNumber) {
  if (eventName !== 'issue_comment' || event?.action !== 'deleted' ||
      !Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 ||
      !event.issue?.pull_request || Number(event.issue.number) !== pullRequestNumber)
    return null
  const comment = event.comment
  if (!comment || !Number.isSafeInteger(comment.id) || comment.id < 1 ||
      comment.user?.type !== 'Bot' ||
      comment.user?.login !== 'github-actions[bot]' ||
      comment.user?.id !== GITHUB_ACTIONS_BOT_ID)
    return null
  const state = parseQualityStatusComment(comment)
  if (!state || state.pr !== pullRequestNumber) return null
  return { ...comment, deletedRecovery:true }
}

export function selectPullRequestNumbers(eventName, event, openPullRequests = []) {
  if (!event || typeof event !== 'object') return []
  const unique = values => [...new Set(values.filter(x => Number.isSafeInteger(x) && x > 0))].sort((a, b) => a - b)

  if (eventName === 'issue_comment') {
    const body = String(event.comment?.body ?? '')
    const isSharedStatusComment = body.startsWith('<!-- da-pr-quality-status:v1 -->')
    const hasTaskRequestMarker = body.split('\n')
      .some(line => line.startsWith('<!-- da-pr-quality-request:v2 '))
    const hasControlMarker = isSharedStatusComment || hasTaskRequestMarker
    const isAuthenticControlComment = event.comment?.user?.type === 'Bot' &&
      event.comment?.user?.login === 'github-actions[bot]' &&
      event.comment?.user?.id === GITHUB_ACTIONS_BOT_ID
    if (hasControlMarker && isAuthenticControlComment) {
      // The production status comment contains BOTH markers. Its edits are
      // presentation/state persistence and must not wake the same workflow.
      // Only a standalone legacy task-request edit is a recovery signal;
      // deletion of either control-comment form still triggers reconciliation.
      const editedStandaloneRequest = event.action === 'edited' &&
        hasTaskRequestMarker && !isSharedStatusComment
      if (event.action === 'deleted' || editedStandaloneRequest)
        return event.issue?.pull_request ? unique([event.issue.number]) : []
      return []
    }
    // Every comment on a PR is a wake-up signal, not an authority grant.
    // The runner re-reads all live feedback and report authorship is verified
    // independently by review-gate.mjs. This includes outside collaborators,
    // CodeQL/security bots and local agents using a GitHub identity other than
    // the optional Codex App. Only genuine Actions control comments are ignored.
    return event.issue?.pull_request ? unique([event.issue.number]) : []
  }

  if (eventName === 'pull_request_review' || eventName === 'pull_request_review_comment') {
    // Reviews and inline review comments may be authored by humans, security
    // scanners or other providers. They only wake the orchestrator; the live
    // report/feedback trust boundary is enforced after the PR snapshot reload.
    return event.pull_request ? unique([event.pull_request.number]) : []
  }

  if (eventName === 'schedule') {
    // Periodic reconciliation recovers missed/coalesced webhooks. The runner
    // supplies all open main-target PRs; exact request keys and idempotent
    // check/comment updates prevent duplicate work or agent handoffs.
    return unique(openPullRequests.map(pr => pr.number))
  }

  if (eventName === 'check_run') {
    const name = event.check_run?.name
    const accepted = new Set([
      ...REQUIRED_CHECKS.map(x => x.context),
      ...RULESET_REQUIRED_CONTEXTS,
      ...COVERAGE_REQUIRED_CHECKS.map(x => x.context)
    ])
    if (name === 'PR Feedback Preflight — exact HEAD review, GAP & learning' ||
        name === 'PR Quality Orchestrator' || !accepted.has(name)) return []
    const headSha = event.check_run?.head_sha
    return unique(openPullRequests.filter(pr => pr.head?.sha === headSha).map(pr => pr.number))
  }

  if (eventName === 'workflow_run') {
    const run = event.workflow_run
    // GitHub Actions does not emit a usable check_run wake-up for Actions-
    // created suites. This explicit allow-list supplies immediate completion
    // signals; the actual PR/CI evidence is always re-read from GitHub.
    if (run?.event !== 'pull_request' ||
        !CI_WORKFLOW_RUN_NAMES.includes(run?.name) ||
        !sha40(run?.head_sha)) return []
    return unique(openPullRequests
      .filter(pr => pr.head?.sha === run.head_sha)
      .map(pr => pr.number))
  }

  return []
}
