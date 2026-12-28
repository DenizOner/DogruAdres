// Pure orchestration policy for the PR quality workflow.
// This module has no GitHub/network side effects; the workflow adapter performs
// the selected action only after deriving a plan from a fresh live snapshot.

export const AGENT_RETRY_POLICY = Object.freeze({
  delaysMs: Object.freeze([15 * 60_000, 45 * 60_000]),
  finalCooldownMs: 24 * 60 * 60_000,
  maxAttempts: 3
})

const STAGES = new Set(['review', 'gap'])
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))

function latestRequest(requests, stage, requestKey) {
  return (Array.isArray(requests) ? requests : [])
    .filter(request => request?.stage === stage && request.requestKey === requestKey &&
      Number.isSafeInteger(request.attempt) && request.attempt >= 1 &&
      request.attempt <= AGENT_RETRY_POLICY.maxAttempts && validTime(request.issuedAt))
    .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt) || b.attempt - a.attempt)[0] ?? null
}

/**
 * Return the next bounded retry decision for one exact stage/request identity.
 * Attempt 1 waits 15m, attempt 2 waits 45m, attempt 3 receives a 24h cooldown
 * before a new cycle starts at attempt 1. There is never a rapid unbounded loop.
 */
export function nextAgentAttempt(requests, stage, requestKey, now = Date.now()) {
  if (!STAGES.has(stage) || !/^[a-f0-9]{64}$/.test(requestKey) ||
      !Number.isFinite(now)) throw Error('Invalid agent retry identity')
  const latest = latestRequest(requests, stage, requestKey)
  if (!latest) return { action: 'REQUEST', attempt: 1, previous: null, dueAt: now }

  const issuedAt = Date.parse(latest.issuedAt)
  const delay = latest.attempt === AGENT_RETRY_POLICY.maxAttempts
    ? AGENT_RETRY_POLICY.finalCooldownMs
    : AGENT_RETRY_POLICY.delaysMs[latest.attempt - 1]
  const dueAt = issuedAt + delay
  if (now < dueAt) return { action: 'WAIT', attempt: latest.attempt, previous: latest, dueAt }
  const attempt = latest.attempt === AGENT_RETRY_POLICY.maxAttempts ? 1 : latest.attempt + 1
  return { action: 'REQUEST', attempt, previous: latest, dueAt }
}

/**
 * Map verified live evidence to one orchestration action. No function in this
 * module creates a comment, dispatches a workflow, changes PR state or writes a
 * learning record. An adapter must execute exactly the returned action.
 */
export function deriveQualityPlan(input, now = Date.now()) {
  if (!input || typeof input !== 'object' ||
      !Number.isSafeInteger(input.pr) || input.pr < 1 ||
      !/^[a-f0-9]{40}$/.test(input.head ?? '') ||
      !/^[a-f0-9]{40}$/.test(input.base ?? '') ||
      !Array.isArray(input.prerequisiteFailures) ||
      !Array.isArray(input.finalFailures) ||
      !Array.isArray(input.requests) ||
      !Number.isFinite(now)) throw Error('Incomplete PR quality orchestration snapshot')

  const base = { pr: input.pr, head: input.head, base: input.base }
  if (input.closed) return { ...base, action: 'CLOSED', phase: 'CLOSED', detail: 'The pull request is closed.' }

  const blockers = input.prerequisiteFailures.filter(id => id !== 'PR-READY-04')
  if (blockers.length) return {
    ...base, action: 'BLOCKED', phase: 'BLOCKED', blockers,
    detail: 'Resolve the listed readiness prerequisites before independent audit can proceed.'
  }

  if (!input.ciSettled) return {
    ...base, action: input.ciFailed ? 'CI_BLOCKED' : 'WAIT',
    phase: input.ciFailed ? 'CI_BLOCKED' : 'WAITING_FOR_CI',
    blockers: input.ciFailures ?? [],
    detail: input.ciFailed
      ? 'Current required CI/security evidence has a failed or cancelled result. A corrected run is required.'
      : 'Waiting for all exact-HEAD CI, security, planner and coverage evidence to settle.'
  }

  if (!input.reviewPass) {
    if (input.reviewReport && ['CHANGES REQUIRED', 'BLOCKED'].includes(input.reviewReport.verdict)) {
      return { ...base, action: 'WAIT', phase: 'REVIEW_CHANGES_REQUIRED',
        reportId: input.reviewReport.commentId ?? null,
        detail: 'The requested independent review found blocking issues. A corrective commit or feedback change is required.' }
    }
    const retry = nextAgentAttempt(input.requests, 'review', input.reviewRequestKey, now)
    return retry.action === 'REQUEST'
      ? { ...base, action: 'REQUEST_REVIEW', phase: 'REVIEW_REQUESTED',
          requestKey: input.reviewRequestKey, attempt: retry.attempt, dueAt: retry.dueAt }
      : { ...base, action: 'WAIT', phase: 'WAITING_FOR_REVIEW',
          requestKey: input.reviewRequestKey, attempt: retry.attempt, retryAt: retry.dueAt,
          detail: 'The independent reviewer has been requested; waiting for its exact structured report.' }
  }

  if (!input.learningValid) return {
    ...base, action: 'WRITE_LEARNING', phase: 'LEARNING_CHECKPOINT',
    detail: 'The valid Review PASS is present; write or refresh its final learning checkpoint.'
  }

  if (!input.gapPass) {
    if (input.gapReport && ['GAP FINDINGS', 'GAP BLOCKED'].includes(input.gapReport.verdict)) {
      return { ...base, action: 'WAIT', phase: 'GAP_CHANGES_REQUIRED',
        reportId: input.gapReport.commentId ?? null,
        detail: 'The independent GAP audit found blocking gaps. A corrective commit or feedback change is required.' }
    }
    const retry = nextAgentAttempt(input.requests, 'gap', input.gapRequestKey, now)
    return retry.action === 'REQUEST'
      ? { ...base, action: 'REQUEST_GAP', phase: 'GAP_REQUESTED',
          requestKey: input.gapRequestKey, attempt: retry.attempt, dueAt: retry.dueAt }
      : { ...base, action: 'WAIT', phase: 'WAITING_FOR_GAP',
          requestKey: input.gapRequestKey, attempt: retry.attempt, retryAt: retry.dueAt,
          detail: 'The independent GAP auditor has been requested; waiting for its exact structured report.' }
  }

  const finalBlockers = input.finalFailures.filter(id => id !== 'PR-READY-04')
  if (finalBlockers.length) return {
    ...base, action: 'BLOCKED', phase: 'BLOCKED', blockers: finalBlockers,
    detail: 'Independent Review and GAP passed, but another readiness condition is not satisfied.'
  }

  if (input.draft) return {
    ...base, action: 'MARK_READY', phase: 'READY',
    detail: 'Review, learning, GAP and exact-HEAD quality evidence passed. Marking the PR ready is now safe.'
  }

  return { ...base, action: 'COMPLETE', phase: 'COMPLETE',
    detail: 'The exact current PR HEAD/base passed the complete automated quality gate.' }
}

/**
 * Select only the PRs relevant to an event. This is pure to make event routing
 * deterministic and easy to simulate, including duplicate and irrelevant bot events.
 */
export function selectPullRequestNumbers(eventName, event, openPullRequests = []) {
  if (!event || typeof event !== 'object') return []
  const unique = values => [...new Set(values.filter(x => Number.isSafeInteger(x) && x > 0))].sort((a, b) => a - b)
  if (eventName === 'pull_request_target') return unique([event.pull_request?.number])
  if (eventName === 'issue_comment' || eventName === 'pull_request_review' ||
      eventName === 'pull_request_review_comment') {
    return event.issue?.pull_request || event.pull_request
      ? unique([event.issue?.number ?? event.pull_request?.number]) : []
  }
  if (eventName === 'check_run') {
    if (event.check_run?.name === 'PR Feedback Preflight — exact HEAD review, GAP & learning') return []
    const sha = event.check_run?.head_sha
    return unique(openPullRequests.filter(pr => pr.head?.sha === sha).map(pr => pr.number))
  }
  if (eventName === 'workflow_run') {
    const sha = event.workflow_run?.head_sha
    const accepted = ['Identity Organization Foundation', 'CI Workflow & Secret Hygiene', 'CodeQL']
    if (!accepted.includes(event.workflow_run?.name)) return []
    return unique(openPullRequests.filter(pr => pr.head?.sha === sha).map(pr => pr.number))
  }
  if (eventName === 'schedule' || eventName === 'workflow_dispatch')
    return unique(openPullRequests.map(pr => pr.number))
  return []
}
