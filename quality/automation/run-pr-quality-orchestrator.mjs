import { readFileSync } from 'node:fs'
import {
  REPO, client, createGhRunner, withRecordLock, withGitHubOperationContext,
  buildQualityRequestComment, buildQualityLedgerMarker, parseQualityRequestComment, parseQualityStatusComment,
  buildQualityStatusComment, qualityRequestKey, currentReviewReport, currentGapReport,
  currentFinalLearningCheckpoint, qualityAssessmentFromAuditReports,
  reviewStateDiagnostics, gapStateDiagnostics, feedbackInventory,
  evaluate, evaluateStage, ciSettled, analysisContext,
  PR_FEEDBACK_GATE_CONTEXT, PR_FEEDBACK_GATE_APP_ID, PR_QUALITY_ORCHESTRATOR_CONTEXT,
  codecovPatchCoverage
} from './review-gate.mjs'
import {
  deriveQualityPlan, blockingPrerequisiteFailures, selectPullRequestNumbers, deletedStatusCommentRecoverySeed, isTrustedOrchestratorContext, isTrustedPullRequestSource, reconcilePullRequests,
  planQualityCheckRun, selectQualityCheckRun, planGitHubAutoMerge, buildEnableAutoMergeGraphqlArgs
} from './pr-quality-orchestrator.mjs'
import { REQUIRED_CHECKS, RULESET_REQUIRED_CONTEXTS, COVERAGE_REQUIRED_CHECKS } from '../ci/ci-impact-plan.mjs'
import { buildOrchestratorCheckRunPayload } from './publish-pr-feedback-check.mjs'

const gh = createGhRunner()
const gates = client(gh)
const B22_PRODUCER_CHECKS = Object.freeze([
  'Chrome Core — Store, Buyer, Seller & Document Scanner',
  'B22 Audit Lease & Native Worker Recovery — isolated PG16',
  'B22 Chrome — Vehicle, Admin SMTP & Verification'
])
const api = (path, method, payload) => withGitHubOperationContext(
  (method ?? 'GET').toUpperCase() + ' ' + path,
  () => gh(['api', path, ...(method ? ['--method', method, '--input', '-'] : [])],
    payload === undefined ? undefined : JSON.stringify(payload))
)

function currentCiFailures(ci, head) {
  if (!ci) return []
  const names = new Set([
    ...REQUIRED_CHECKS.map(x => x.context),
    ...RULESET_REQUIRED_CONTEXTS,
    ...COVERAGE_REQUIRED_CHECKS.map(x => x.context)
  ])
  if (ci.plan?.jobs?.b22_browser?.decision !== 'NOT_APPLICABLE') {
    for (const name of B22_PRODUCER_CHECKS) names.add(name)
  }
  const latest = new Map()
  for (const check of ci.checks ?? []) {
    if (check.name === PR_FEEDBACK_GATE_CONTEXT || check.name === PR_QUALITY_ORCHESTRATOR_CONTEXT) continue
    if (check.headSha !== head || !names.has(check.name)) continue
    const key = String(check.app) + ':' + check.name
    const previous = latest.get(key)
    if (!previous || Date.parse(check.started ?? 0) >= Date.parse(previous.started ?? 0)) latest.set(key, check)
  }
  const failures = []
  for (const check of latest.values()) {
    if (check.status === 'completed' &&
        !['success', 'skipped', 'neutral'].includes(check.conclusion)) {
      failures.push(check.name + ': ' + (check.conclusion ?? 'unknown'))
    }
  }
  const latestStatuses = new Map()
  for (const status of ci.statuses ?? []) {
    if (!names.has(status.context)) continue
    const prior = latestStatuses.get(status.context)
    if (!prior || Date.parse(status.updated ?? 0) >= Date.parse(prior.updated ?? 0))
      latestStatuses.set(status.context, status)
  }
  for (const status of latestStatuses.values()) {
    if (['failure', 'error'].includes(status.state))
      failures.push(status.context + ': ' + status.state)
  }
  const criticalWorkflows = new Set(['Identity Organization Foundation', 'CI Workflow & Secret Hygiene', 'CodeQL'])
  for (const run of ci.runs ?? []) {
    if (run.headSha === head && criticalWorkflows.has(run.workflowName) &&
        run.status === 'completed' &&
        ['failure', 'cancelled', 'timed_out', 'action_required'].includes(run.conclusion)) {
      failures.push(run.workflowName + ': ' + run.conclusion)
    }
  }
  return [...new Set(failures)].sort()
}

function taskRequests(snapshot) {
  return snapshot.comments.map(parseQualityRequestComment).filter(meta =>
    meta && meta.pr === snapshot.pr && meta.head === snapshot.head && meta.base === snapshot.base)
    .map(meta => ({ stage: meta.stage, requestKey: meta.requestKey, pr: meta.pr,
      head: meta.head, base: meta.base, issuedAt: meta.issuedAt }))
}

function derive(snapshot) {
  const reviewDiagnostics = reviewStateDiagnostics(snapshot)
  const gapDiagnostics = gapStateDiagnostics(snapshot)
  const reviewReport = currentReviewReport(snapshot)
  const gapReport = currentGapReport(snapshot)
  const checkpoint = currentFinalLearningCheckpoint(snapshot)
  const preflight = evaluate(snapshot, {
    requireReview: false, requireLearning: false, requireGap: false
  })
  const failures = currentCiFailures(snapshot.ci, snapshot.head)
  // This weaker-but-still-fail-closed result is used only to decide whether a
  // Draft may become Ready. The normal settled flag requires all real B22
  // producer jobs and is the only one allowed to start an independent review.
  const settled = ciSettled(snapshot.ci)
  const readyForTransition = ciSettled(snapshot.ci, { requireB22Producers:false })
  const codecov = codecovPatchCoverage(snapshot)
  // Codecov is explicitly an informational provider. Native Foundation
  // exact-HEAD coverage-completeness.mjs is the blocking LCOV/AST contract.
  // Retain the provider measurement in status diagnostics only.
  const prerequisiteFailures = [...preflight.failures]
  let finalFailures = []
  if (reviewDiagnostics.valid && gapDiagnostics.valid && checkpoint) {
    const assessment = qualityAssessmentFromAuditReports(snapshot)
    finalFailures = assessment
      ? evaluateStage(snapshot, 'check', assessment).failures
      : ['PR-FEEDBACK-COVERAGE']
  }
  return {
    input: {
      pr: snapshot.pr, head: snapshot.head, base: snapshot.base,
      closed: snapshot.state !== 'OPEN',
      draft: snapshot.draft,
      ciSettled: settled,
      ciReadyForTransition: readyForTransition,
      ciFailed: failures.length > 0,
      ciFailures: failures,
      prerequisiteFailures: [...new Set(prerequisiteFailures)],
      codecov,
      finalFailures,
      reviewPass: reviewDiagnostics.valid,
      reviewRequestKey: qualityRequestKey(snapshot, 'review'),
      reviewReport,
      learningValid: !!checkpoint,
      gapPass: gapDiagnostics.valid,
      gapRequestKey: qualityRequestKey(snapshot, 'gap'),
      gapReport,
      requests: taskRequests(snapshot)
    },
    reviewDiagnostics, gapDiagnostics, checkpoint
  }
}

const phaseToStatus = plan => {
  if (plan.phase === 'REVIEW_REQUESTED') return 'WAITING_FOR_REVIEW'
  if (plan.phase === 'GAP_REQUESTED') return 'WAITING_FOR_GAP'
  return plan.phase
}

function sameStatus(existing, state, detail) {
  if (!existing) return false
  const old = parseQualityStatusComment(existing)
  if (!old) return false
  const normalize = value => {
    const clone = { ...value }
    delete clone.updatedAt
    return clone
  }
  const oldDetail = existing.body.split('\n').slice(2).join('\n')
  return JSON.stringify(normalize(old)) === JSON.stringify(normalize(state)) && oldDetail === detail
}

function publishStatus(snapshot, phase, plan, detail, checkRunId = null) {
  const state = {
    schema: 'DA-PR-QUALITY-STATE-v1',
    pr: snapshot.pr, head: snapshot.head, base: snapshot.base,
    phase, updatedAt: new Date().toISOString(),
    ...(plan.requestKey ? { requestKey: plan.requestKey } : {}),
    ...(plan.reportId ? { reportId: plan.reportId } : {}),
    ...(plan.blockers?.length ? { blockers: plan.blockers } : {}),
    ...(checkRunId ? { checkRunId } : {})
  }
  const current = snapshot.comments
    .filter(comment => !comment.deletedRecovery && parseQualityStatusComment(comment))
    .sort((a, b) => Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at))
  const previousRequest = current[0] ? parseQualityRequestComment(current[0]) : null
  const needsPublicationStamp = Boolean(previousRequest && !previousRequest.requestPublishedAt)
  if (sameStatus(current[0], state, detail) && !needsPublicationStamp) return current[0].id

  const body = buildQualityStatusComment(state, detail)
  const published = current[0]
    ? api('repos/' + REPO + '/issues/comments/' + current[0].id, 'PATCH', { body })
    : api('repos/' + REPO + '/issues/' + snapshot.pr + '/comments', 'POST', { body })
  if (!published?.id) throw Error('GitHub did not return the persistent PR Quality status comment')

  const request = parseQualityRequestComment(published)
  if (request && !request.requestPublishedAt) {
    // The first write creates/edits the task. Persist the timestamp GitHub
    // returns for that write with a second PATCH to this SAME comment ID.
    // The first write already sent the one-shot @codex mention; this one does not.
    const serverPublishedAt = published.updated_at ?? published.created_at
    if (!serverPublishedAt || !Number.isFinite(Date.parse(serverPublishedAt)))
      throw Error('GitHub did not return a server publication timestamp for the PR Quality task')

    const handoffStart = detail.indexOf('## Automated quality handoff —')
    if (handoffStart < 0)
      throw Error('A PR Quality request marker was published without its task handoff')
    const statusPrefix = detail.slice(0, handoffStart).trimEnd()
    const stampedTask = buildQualityRequestComment(snapshot, request.stage, request, serverPublishedAt)
    const stampedDetail = [statusPrefix, stampedTask].filter(Boolean).join('\n\n')
    const confirmed = api(
      'repos/' + REPO + '/issues/comments/' + published.id,
      'PATCH',
      { body:buildQualityStatusComment(state, stampedDetail) }
    )
    const confirmedRequest = parseQualityRequestComment(confirmed)
    if (confirmed?.id !== published.id ||
        confirmedRequest?.requestPublishedAt !== serverPublishedAt)
      throw Error('GitHub did not confirm the immutable task timestamp on the existing status comment')
  }
  return published.id
}

function createTaskRequest(snapshot, stage) {
  // Task instructions and request metadata are included in the single
  // persistent PR Quality status comment. Never POST one comment per retry.
  const requestKey = qualityRequestKey(snapshot, stage)
  return !taskRequests(snapshot).some(request =>
    request.stage === stage && request.requestKey === requestKey)
}

function enableGitHubAutoMerge(snapshot, phase) {
  const details = api('repos/' + REPO + '/pulls/' + snapshot.pr)
  const operation = planGitHubAutoMerge(phase, details,
    { head:snapshot.head, base:snapshot.base })
  if (operation.action === 'skip') return { enabled:false, skipped:true }
  if (operation.action === 'blocked')
    throw Error('GitHub auto-merge can only be activated for an open, non-draft PR after all quality gates pass')
  if (operation.action === 'already-enabled') return { enabled:true, alreadyEnabled:true }
  if (!details.node_id) throw Error('GitHub did not return a pull-request node ID for auto-merge')
  try {
    const response = withGitHubOperationContext('GraphQL enablePullRequestAutoMerge for PR #' + snapshot.pr,
      () => gh(buildEnableAutoMergeGraphqlArgs(details.node_id, snapshot.head)))
    const autoMerge = response?.data?.enablePullRequestAutoMerge?.pullRequest?.autoMergeRequest
    if (autoMerge?.enabledAt && autoMerge.mergeMethod === 'SQUASH')
      return { enabled:true, alreadyEnabled:false }
  } catch (error) {
    // A concurrent event may have enabled auto-merge between the read and
    // mutation. Confirm live state before reporting a failure.
    const latest = api('repos/' + REPO + '/pulls/' + snapshot.pr)
    if (latest?.merged || String(latest?.auto_merge?.merge_method ?? '').toLowerCase() === 'squash')
      return { enabled:true, alreadyEnabled:true }
    throw error
  }
  const latest = api('repos/' + REPO + '/pulls/' + snapshot.pr)
  if (latest?.merged || String(latest?.auto_merge?.merge_method ?? '').toLowerCase() === 'squash')
    return { enabled:true, alreadyEnabled:true }
  throw Error('GitHub did not confirm per-PR squash auto-merge activation')
}

function publishQualityCheck(snapshot, phase, runId, runAttempt, summary) {
  const latest = selectQualityCheckRun(snapshot.ci?.checks ?? [], {
    pr:snapshot.pr, head:snapshot.head,
    context:PR_FEEDBACK_GATE_CONTEXT, appId:PR_FEEDBACK_GATE_APP_ID
  })
  const operation = planQualityCheckRun(phase, latest)
  if (operation.action === 'skip') return null
  if (operation.action === 'reuse') return operation.checkRunId
  const payload = buildOrchestratorCheckRunPayload({
    repo: REPO, pr: snapshot.pr, head: snapshot.head,
    status: operation.status,
    runId, runAttempt, phase, summary
  })
  const path = operation.action === 'update'
    ? 'repos/' + REPO + '/check-runs/' + operation.checkRunId
    : 'repos/' + REPO + '/check-runs'
  const result = api(path, operation.action === 'update' ? 'PATCH' : 'POST', payload)
  if (result?.name !== PR_FEEDBACK_GATE_CONTEXT || result.head_sha !== snapshot.head ||
      result.app?.id !== PR_FEEDBACK_GATE_APP_ID ||
      (operation.action === 'update' && result.id !== operation.checkRunId) ||
      (operation.status === 'completed' && (result.status !== 'completed' || result.conclusion !== 'success')) ||
      (operation.status === 'in_progress' && result.status !== 'in_progress'))
    throw Error('GitHub did not confirm the exact-head PR quality gate check run')
  return result.id
}

function statusDetail(snapshot, plan, derived) {
  const timeline = [
    ['Source prerequisites', blockingPrerequisiteFailures(derived.input.prerequisiteFailures).length
      ? 'BLOCKED' : (snapshot.draft ? 'PASS — Draft transition pending' : 'PASS')],
    ['Exact-HEAD CI', derived.input.ciSettled ? 'PASS' : (derived.input.ciFailed ? 'FAILED' : 'WAITING')],
    ['GitHub PR status', snapshot.draft ? 'DRAFT' : 'READY FOR REVIEW'],
    ['Independent PR Review', derived.input.reviewPass ? 'PASS' :
      (plan.phase.startsWith('REVIEW_') || plan.phase === 'WAITING_FOR_REVIEW' ? plan.phase : 'PENDING')],
    ['Learning checkpoint', derived.input.learningValid ? 'PASS' : 'PENDING'],
    ['Independent GAP Audit', derived.input.gapPass ? 'PASS' :
      (plan.phase.startsWith('GAP_') || plan.phase === 'WAITING_FOR_GAP' ? plan.phase : 'PENDING')],
    ['Auto-merge', plan.phase === 'COMPLETE' ? 'ENABLED / WAITING FOR PROTECTION' : 'NOT ENABLED'],
  ]
  const rows = timeline.map(([name, result]) => '- ' + name + ': **' + result + '**')
  const stage = plan.phase === 'WAITING_FOR_REVIEW' ? 'review' :
    plan.phase === 'WAITING_FOR_GAP' ? 'gap' : null
  // The one status comment carries the cross-stage audit ledger. Pass its
  // latest request metadata forward even when the stage/request key changes.
  const currentStatus = snapshot.comments.filter(comment => parseQualityStatusComment(comment))
    .sort((a,b) => Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at))[0]
  const previousRequest = (currentStatus && parseQualityRequestComment(currentStatus)) ??
    snapshot.comments.map(comment => ({ comment, meta:parseQualityRequestComment(comment) }))
      .filter(item => item.meta?.pr === snapshot.pr)
      .sort((a,b) => Date.parse(b.comment.updated_at ?? b.comment.created_at) -
        Date.parse(a.comment.updated_at ?? a.comment.created_at))[0]?.meta ?? null
  const taskDetail = stage ? buildQualityRequestComment(snapshot, stage, previousRequest) : null
  // When CI is blocked or the PR is closed, hide the stale task instructions
  // but retain the compressed receipt ledger in the same single status comment.
  const ledgerMarker = !taskDetail ? buildQualityLedgerMarker(previousRequest) : ''
  const codecov = derived.input.codecov
  const codecovReference = codecov?.source === 'check-run'
    ? 'Check Run #' + codecov.checkRunId
    : codecov?.source === 'comment' ? 'comment #' + codecov.commentId : null
  const codecovMeasurement = codecov?.parseable
    ? codecov.patchPercent + '% of diff hit (target ' + codecov.targetPercent + '%)'
    : 'provider metrics unavailable'
  const codecovLine = codecov?.present
    ? codecov.status === 'WAITING_FOR_CODECOV'
      ? '- Codecov patch measurement: **WAITING / ADVISORY** — exact-HEAD provider check ' +
        (codecovReference ?? '') + ' has not completed. The required Foundation native coverage gate remains authoritative.'
      : codecov.status === 'RECONCILED'
        ? '- Codecov patch measurement: **RECONCILED** — ' + codecovMeasurement +
          (codecovReference ? ' (' + codecovReference + ')' : '') +
          '. Foundation exact-HEAD coverage check #' + codecov.proofCheckId +
          ' in trusted workflow run #' + codecov.proofRunId +
          ' proves all changed executable lines are measured and covered. The provider line-count difference is not an uncovered executable-line finding.'
        : codecov.status === 'WAITING_FOR_NATIVE_PROOF'
          ? '- Codecov patch measurement: **BELOW TARGET / NATIVE PROOF PENDING** — ' + codecovMeasurement +
            (codecovReference ? ' (' + codecovReference + ')' : '') +
            '. The independent, required Foundation exact-HEAD coverage gate is still settling; Codecov itself is not a readiness blocker.'
          : codecov.status === 'UNRECONCILED'
            ? '- Codecov patch measurement: **BELOW TARGET / UNRECONCILED** — ' + codecovMeasurement +
              (codecovReference ? ' (' + codecovReference + ')' : '') +
              '. The required Foundation exact-HEAD AST/LCOV result remains the authoritative coverage decision.'
            : codecov.status === 'UNPARSEABLE'
              ? '- Codecov patch measurement: **UNPARSEABLE / ADVISORY** — the provider output could not be normalized. Native exact-HEAD Foundation coverage remains authoritative.'
              : '- Codecov patch measurement: **TARGET MET** — ' + codecovMeasurement +
                (codecovReference ? ' (' + codecovReference + ')' : '') + '.'
    : codecov?.staleReportCount
      ? '- Codecov patch measurement: **STALE / ADVISORY** — ' + codecov.staleReportCount +
        ' historical report(s) predate the current HEAD. Native exact-HEAD coverage remains authoritative.'
      : codecov?.latestStatusCommentId
        ? '- Codecov patch measurement: **NOT PRESENT / ADVISORY** — latest provider update contains no measured patch result. Native exact-HEAD coverage remains authoritative.'
        : '- Codecov patch measurement: **NOT PRESENT / ADVISORY** — no current Codecov metric is available. Native exact-HEAD coverage remains authoritative.'
  return [
    '## PR Quality Process',
    '',
    '**Current state:** ' + plan.phase,
    '**HEAD:** `' + snapshot.head + '`',
    '**Base:** `' + snapshot.base + '`',
    '',
    '### Timeline',
    ...rows,
    codecovLine,
    '',
    '### Next action',
    plan.detail ?? 'No further action is currently required.',
    ...(plan.blockers?.length ? ['', '### Blockers', ...plan.blockers.map(x => '- `' + x + '`')] : []),
    '',
    '_This one status comment is updated in place. Independent Review and GAP each use one report comment, edited on later runs. A report event automatically wakes the orchestrator. No workflow dispatch is required._',
    ...(taskDetail ? ['', taskDetail] : (ledgerMarker ? ['', ledgerMarker] : []))
  ].join('\n')
}

function listOpenPullRequests() {
  const rows = withGitHubOperationContext('gh pr list --state open --base main', () =>
    gh(['pr', 'list', '--repo', REPO, '--state', 'open', '--base', 'main',
      '--limit', '1000', '--json', 'number,headRefOid']))
  return rows.map(pr => ({ number: pr.number, head: { sha: pr.headRefOid } }))
}

function eventPullRequests(eventName, event) {
  const open = ['check_run', 'workflow_run', 'schedule'].includes(eventName)
    ? listOpenPullRequests() : []
  return selectPullRequestNumbers(eventName, event, open)
}

function runForPullRequest(pr, deletedStatusRecoverySeed = null) {
  let snapshot = gates.load(pr, { includeCi: true })
  // All events, including schedule and issue_comment, re-read the live PR
  // source repository. Fail closed when the head repository is a fork or
  // GitHub no longer exposes the source repository (for example, deleted fork).
  if (!isTrustedPullRequestSource({
    repository:REPO, headRepositoryFullName:snapshot.headRepositoryFullName
  })) {
    process.stdout.write(JSON.stringify({
      pr, head:snapshot.head, base:snapshot.base, action:'SKIP',
      reason:'FORK_OR_UNKNOWN_SOURCE_REPOSITORY'
    }) + '\n')
    return
  }
  // issue_comment fires from the default branch for any PR in the repository.
  // Never publish status, checks, learning writes or auto-merge for a PR whose
  // live base is not main, even if its comment was a valid wake-up signal.
  if (snapshot.baseRef !== 'main') {
    process.stdout.write(JSON.stringify({
      pr, head:snapshot.head, base:snapshot.base, action:'SKIP',
      reason:'NON_MAIN_TARGET_PR'
    }) + '\n')
    return
  }
  if (deletedStatusRecoverySeed) {
    // The webhook comment is never trusted solely because it carries a marker.
    // Validate the complete status envelope and matching PR before using its
    // compressed receipt ledger as read-only input to this live snapshot.
    const recoveryState = parseQualityStatusComment(deletedStatusRecoverySeed)
    if (!recoveryState || recoveryState.pr !== pr)
      throw Error('Deleted PR Quality status comment is not a valid recovery envelope for this PR')
    if (!snapshot.comments.some(comment =>
      comment.id === deletedStatusRecoverySeed.id && parseQualityStatusComment(comment))) {
      snapshot = {
        ...snapshot,
        comments:[...snapshot.comments, deletedStatusRecoverySeed]
      }
    }
  }
  let derived = derive(snapshot)
  let plan = deriveQualityPlan(derived.input)

  // The only multi-step transition is REVIEW PASS -> validated learning write
  // -> GAP request. Every state-changing action is followed by a new live read.
  if (plan.action === 'MARK_READY_FOR_REVIEW') {
    const details = api('repos/' + REPO + '/pulls/' + pr)
    if (!details?.node_id) throw Error('GitHub did not return a pull-request node ID for Ready-for-review transition')
    withGitHubOperationContext('GraphQL markPullRequestReadyForReview for PR #' + pr, () =>
      gh(['api', 'graphql', '-f',
        'query=mutation($pullRequestId:ID!){markPullRequestReadyForReview(input:{pullRequestId:$pullRequestId}){pullRequest{id isDraft}}}',
        '-f', 'pullRequestId=' + details.node_id]))
    snapshot = gates.load(pr, { includeCi:true })
    derived = derive(snapshot)
    plan = deriveQualityPlan(derived.input)
  }
  if (plan.action === 'REQUEST_REVIEW') {
    createTaskRequest(snapshot, 'review')
    plan = { ...plan, phase: 'WAITING_FOR_REVIEW',
      detail: 'The independent PR Review task is now in the persistent status comment. Waiting for the existing reviewer report comment to be created/edited.' }
  } else if (plan.action === 'WRITE_LEARNING') {
    const report = derived.input.reviewReport
    if (!report?.learningRecord) throw Error('Current Review PASS has no validated learning_record')
    const learning = { ...report.learningRecord, ...analysisContext(snapshot) }
    withRecordLock(pr, () => gates.record(pr, learning, 'final', { orchestrated: true }))
    snapshot = gates.load(pr, { includeCi: true })
    derived = derive(snapshot)
    plan = deriveQualityPlan(derived.input)
    if (plan.action === 'REQUEST_GAP') {
      createTaskRequest(snapshot, 'gap')
      plan = { ...plan, phase: 'WAITING_FOR_GAP',
        detail: 'The final learning checkpoint was written automatically. The independent GAP task is now in the persistent status comment.' }
    }
  } else if (plan.action === 'REQUEST_GAP') {
    createTaskRequest(snapshot, 'gap')
    plan = { ...plan, phase: 'WAITING_FOR_GAP',
      detail: 'The independent GAP task is now in the persistent status comment. Waiting for the existing GAP report comment to be created/edited.' }
  }

  if (plan.action === 'COMPLETE') {
    try {
      const autoMerge = enableGitHubAutoMerge(snapshot, plan.phase)
      if (autoMerge.enabled) {
        plan = { ...plan, detail: (plan.detail ?? '') +
          ' GitHub squash auto-merge is enabled; GitHub will complete the merge only after every required branch-protection condition is satisfied.' }
      }
    } catch (error) {
      // Keep the required check pending when GitHub could not activate
      // per-PR auto-merge. The 15-minute reconciliation can safely retry.
      plan = { ...plan, action:'BLOCKED', phase:'BLOCKED',
        blockers:[...(plan.blockers ?? []), 'GITHUB_AUTO_MERGE_NOT_ENABLED'],
        detail:'Independent Review, learning, GAP and native CI passed, but GitHub did not confirm per-PR squash auto-merge activation. The final quality check remains pending; the orchestrator will retry safely. Cause: ' +
          String(error?.message ?? error).slice(0, 500) }
    }
  }

  const phase = phaseToStatus(plan)
  const detail = statusDetail(snapshot, plan, derived)
  const checkRunId = publishQualityCheck(snapshot, phase,
    Number(process.env.GITHUB_RUN_ID), Number(process.env.GITHUB_RUN_ATTEMPT), detail)
  publishStatus(snapshot, phase, plan, detail, checkRunId)
  process.stdout.write(JSON.stringify({
    pr, head: snapshot.head, base: snapshot.base, phase, checkRunId,
    action: plan.action, blockers: plan.blockers ?? [],
    review: derived.reviewDiagnostics.valid ? 'PASS' : derived.reviewDiagnostics.reasonCodes,
    gap: derived.gapDiagnostics.valid ? 'PASS' : derived.gapDiagnostics.reasonCodes
  }) + '\n')
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const eventPrNumber = event.pull_request?.number ??
    (event.issue?.pull_request ? Number(event.issue.number) : undefined)
  if (!isTrustedOrchestratorContext({
    actions: process.env.GITHUB_ACTIONS,
    repository: process.env.GITHUB_REPOSITORY,
    ref: process.env.GITHUB_REF,
    workflowRef: process.env.GITHUB_WORKFLOW_REF,
    eventName,
    pullRequestNumber: eventPrNumber,
    baseRef: event.pull_request?.base?.ref,
    headRepositoryFullName: event.pull_request?.head?.repo?.full_name
  })) {
    throw Error('Untrusted event or workflow context; refusing to mutate the PR')
  }
  const prs = eventPullRequests(eventName, event)
  const deletedStatusRecovery = deletedStatusCommentRecoverySeed(
    eventName, event, eventPrNumber
  )
  const deletedActionsBotComment = eventName === 'issue_comment' &&
    event.action === 'deleted' && event.issue?.pull_request &&
    event.comment?.user?.type === 'Bot' &&
    event.comment?.user?.login === 'github-actions[bot]' &&
    event.comment?.user?.id === 41898282
  const deletedStatusMarker = typeof event.comment?.body === 'string' &&
    event.comment.body.split(/\r?\n/, 1)[0] === '<!-- da-pr-quality-status:v1 -->'
  if (deletedActionsBotComment &&
      (deletedStatusMarker || typeof event.comment?.body !== 'string') &&
      !deletedStatusRecovery)
    throw Error('Deleted PR Quality status comment payload is incomplete; refusing to publish a replacement without its receipt ledger')
  if (deletedStatusRecovery && !parseQualityStatusComment(deletedStatusRecovery))
    throw Error('Deleted PR Quality status comment has an invalid or incomplete state envelope; refusing to publish a replacement without its receipt ledger')
  const results = reconcilePullRequests(prs, pr =>
    runForPullRequest(pr, pr === eventPrNumber ? deletedStatusRecovery : null))
  for (const failure of results.failures) {
    const message = String(failure.error?.message ?? failure.error)
      .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
      .slice(0, 500)
    process.stderr.write('PR #' + failure.pr + ' reconciliation failed: ' + message + '\n')
  }
  if (results.failures.length) {
    // The workflow fails visibly, but every other PR in the batch has already
    // received its own reconciliation attempt. The next event/sweep retries
    // this PR from live state; no stale event payload is replayed.
    process.exitCode = 1
  }
}

try { main() } catch (error) {
  const message = String(error?.message ?? error).replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
  process.stderr.write('PR quality orchestration failed closed: ' + message.slice(0, 800) + '\n')
  process.exitCode = 1
}
