import {
  DEFAULT_BRANCH, FINAL_GATE_CONTEXT, FRESHNESS_CONTEXT, MAX_PR_FANOUT, PREFLIGHT_WORKFLOW_PATH,
  RELEVANT_EVENTS, REPOSITORY, SHA40
} from './constants.mjs'

const ACTIONS = {
  pull_request: new Set(['opened', 'reopened', 'synchronize', 'ready_for_review', 'converted_to_draft', 'edited', 'review_requested', 'review_request_removed']),
  issue_comment: new Set(['created', 'edited', 'deleted']),
  pull_request_review: new Set(['submitted', 'edited', 'dismissed']),
  pull_request_review_comment: new Set(['created', 'edited', 'deleted']),
  pull_request_review_thread: new Set(['resolved', 'unresolved']),
  check_run: new Set(['created', 'completed', 'rerequested', 'requested_action']),
  check_suite: new Set(['completed', 'requested', 'rerequested']),
  workflow_run: new Set(['requested', 'in_progress', 'completed']),
}

function uniqueNumbers(values) {
  const result = [...new Set(values.map(Number).filter(value => Number.isSafeInteger(value) && value > 0))]
  if (result.length > MAX_PR_FANOUT) throw Error('Webhook PR fan-out exceeds the configured safety limit')
  return result.sort((a, b) => a - b)
}

function prNumbers(values) {
  return uniqueNumbers((Array.isArray(values) ? values : []).map(item => item?.number))
}

export function routeWebhook({ event, payload, appId, repository = REPOSITORY }) {
  if (!RELEVANT_EVENTS.has(event)) return { ignored: true, reason: 'unsupported_event', prNumbers: [], commitSha: null }
  if (payload?.repository?.full_name !== repository) return { ignored: true, reason: 'repository_mismatch', prNumbers: [], commitSha: null }
  const action = payload.action ?? null
  if (ACTIONS[event] && !ACTIONS[event].has(action))
    return { ignored: true, reason: 'irrelevant_action', prNumbers: [], commitSha: null }

  if (event === 'pull_request') {
    return { ignored: false, reason: 'pull_request_' + action, prNumbers: prNumbers([payload.pull_request]), commitSha: null }
  }
  if (event === 'issue_comment') {
    if (!payload.issue?.pull_request) return { ignored: true, reason: 'issue_is_not_a_pull_request', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'issue_comment_' + action, prNumbers: uniqueNumbers([payload.issue.number]), commitSha: null }
  }
  if (event === 'pull_request_review' || event === 'pull_request_review_comment' || event === 'pull_request_review_thread') {
    return { ignored: false, reason: event + '_' + action, prNumbers: prNumbers([payload.pull_request]), commitSha: null }
  }
  if (event === 'check_run') {
    const check = payload.check_run
    if (check?.name === FRESHNESS_CONTEXT || check?.name === FINAL_GATE_CONTEXT)
      return { ignored: true, reason: 'own_gate_check_run', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'check_run_' + action, prNumbers: prNumbers(check?.pull_requests), commitSha: check?.head_sha ?? null }
  }
  if (event === 'check_suite') {
    if (payload.check_suite?.app?.id === appId)
      return { ignored: true, reason: 'own_app_check_suite', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'check_suite_' + action, prNumbers: prNumbers(payload.check_suite?.pull_requests), commitSha: payload.check_suite?.head_sha ?? null }
  }
  if (event === 'workflow_run') {
    const workflow = payload.workflow
    const run = payload.workflow_run
    if (workflow?.path === PREFLIGHT_WORKFLOW_PATH || workflow?.name === 'PR Feedback Preflight')
      return { ignored: true, reason: 'preflight_workflow_is_not_ci_evidence', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'workflow_run_' + action, prNumbers: prNumbers(run?.pull_requests), commitSha: run?.head_sha ?? null }
  }
  if (event === 'status') {
    if ([FRESHNESS_CONTEXT, FINAL_GATE_CONTEXT].includes(payload.context))
      return { ignored: true, reason: 'own_gate_status', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'commit_status_changed', prNumbers: [], commitSha: SHA40.test(payload.sha ?? '') ? payload.sha : null }
  }
  return { ignored: true, reason: 'unhandled_event', prNumbers: [], commitSha: null }
}

export function validateWebhookInstallation(payload, expectedInstallationId, repository = REPOSITORY) {
  if (payload?.repository?.full_name !== repository) return false
  const id = payload?.installation?.id
  return Number.isSafeInteger(id) && id > 0 && id === expectedInstallationId
}

export function shouldInvalidatePullRequest(pr, defaultBranch = DEFAULT_BRANCH) {
  return pr?.state === 'open' && pr?.base?.ref === defaultBranch && SHA40.test(pr?.head?.sha ?? '')
}

