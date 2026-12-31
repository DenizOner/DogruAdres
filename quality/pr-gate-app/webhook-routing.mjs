import {
  DEFAULT_BRANCH, FINAL_GATE_APP_ID, FINAL_GATE_CONTEXT, FRESHNESS_CONTEXT, MAX_PR_FANOUT, PREFLIGHT_WORKFLOW_PATH,
  RELEVANT_EVENTS, REPOSITORY, SHA40, GITHUB_ACTIONS_BOT_LOGIN, GITHUB_ACTIONS_BOT_ID,
  QUALITY_STATUS_MARKER, QUALITY_REQUEST_MARKER, QUALITY_REQUEST_SCHEMA
} from './constants.mjs'


function uniqueNumbers(values) {
  const result = [...new Set(values.map(Number).filter(value => Number.isSafeInteger(value) && value > 0))]
  if (result.length > MAX_PR_FANOUT) throw Error('Webhook PR fan-out exceeds the configured safety limit')
  return result.sort((a, b) => a - b)
}

function prNumbers(values) {
  return uniqueNumbers((Array.isArray(values) ? values : []).map(item => item?.number))
}

function isOrchestratorControlComment(comment, prNumber) {
  if (comment?.user?.type !== 'Bot' ||
      comment.user.login !== GITHUB_ACTIONS_BOT_LOGIN ||
      comment.user.id !== GITHUB_ACTIONS_BOT_ID ||
      !Number.isSafeInteger(prNumber) || prNumber < 1 ||
      typeof comment.body !== 'string') return false
  const lines = comment.body.split(/\r?\n/)
  if (lines[0] === QUALITY_STATUS_MARKER) return true
  const markers = lines.filter(line =>
    line.startsWith(QUALITY_REQUEST_MARKER) && line.endsWith(' -->'))
  if (markers.length !== 1) return false
  try {
    const meta = JSON.parse(markers[0].slice(QUALITY_REQUEST_MARKER.length, -4))
    return meta?.schema === QUALITY_REQUEST_SCHEMA &&
      meta.pr === prNumber && ['review','gap'].includes(meta.stage) &&
      /^[a-f0-9]{40}$/.test(meta.head) && /^[a-f0-9]{40}$/.test(meta.base) &&
      /^[a-f0-9]{64}$/.test(meta.requestKey) &&
      Number.isSafeInteger(meta.attempt) && meta.attempt >= 1 && meta.attempt <= 2 &&
      typeof meta.issuedAt === 'string' && Number.isFinite(Date.parse(meta.issuedAt))
  } catch { return false }
}

export function routeWebhook({ event, payload, appId, appSlug, repository = REPOSITORY }) {
  if (!RELEVANT_EVENTS.has(event)) return { ignored: true, reason: 'unsupported_event', prNumbers: [], commitSha: null }
  if (payload?.repository?.full_name !== repository) return { ignored: true, reason: 'repository_mismatch', prNumbers: [], commitSha: null }
  const action = payload.action ?? null
  // Unknown actions on a subscribed event fail closed: route them through
  // live PR/commit lookup rather than assuming a future GitHub action is harmless.

  if (event === 'pull_request') {
    return { ignored: false, reason: 'pull_request_' + action, prNumbers: prNumbers([payload.pull_request]), commitSha: null }
  }
  if (event === 'issue_comment') {
    if (!payload.issue?.pull_request) return { ignored: true, reason: 'issue_is_not_a_pull_request', prNumbers: [], commitSha: null }
    if (isOrchestratorControlComment(payload.comment, Number(payload.issue.number)))
      return { ignored: true, reason: 'orchestrator_control_comment', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'issue_comment_' + action, prNumbers: uniqueNumbers([payload.issue.number]), commitSha: null }
  }
  if (event === 'pull_request_review' || event === 'pull_request_review_comment' || event === 'pull_request_review_thread') {
    return { ignored: false, reason: event + '_' + action, prNumbers: prNumbers([payload.pull_request]), commitSha: null }
  }
  if (event === 'check_run') {
    const check = payload.check_run
    const publisherAppId = Number(check?.app?.id)
    if (check?.name === FRESHNESS_CONTEXT && publisherAppId === appId)
      return { ignored: true, reason: 'own_freshness_check_run', prNumbers: [], commitSha: null }
    if (check?.name === FINAL_GATE_CONTEXT && publisherAppId === FINAL_GATE_APP_ID)
      return { ignored: true, reason: 'trusted_final_gate_check_run', prNumbers: [], commitSha: null }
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
    if (workflow?.path === PREFLIGHT_WORKFLOW_PATH || workflow?.name === 'PR Feedback Preflight') {
      if (!['in_progress', 'completed'].includes(action))
        return { ignored: true, reason: 'preflight_workflow_action_not_relevant', prNumbers: [], commitSha: null }
      if (!Number.isSafeInteger(Number(run?.id)) || Number(run.id) < 1)
        throw Error('Trusted preflight workflow event is missing a valid run ID')
      return { ignored: false, reason: 'trusted_preflight_workflow_run_' + action,
        prNumbers: [], commitSha: null, workflowRunId: Number(run.id), workflowRunAction: action }
    }
    return { ignored: false, reason: 'workflow_run_' + action, prNumbers: prNumbers(run?.pull_requests), commitSha: run?.head_sha ?? null }
  }
  if (event === 'status') {
    const sender = payload.sender
    if (payload.context === FRESHNESS_CONTEXT && sender?.type === 'Bot' &&
        typeof appSlug === 'string' && sender.login === appSlug + '[bot]')
      return { ignored: true, reason: 'own_freshness_commit_status', prNumbers: [], commitSha: null }
    return { ignored: false, reason: 'commit_status_changed', prNumbers: [], commitSha: SHA40.test(payload.sha ?? '') ? payload.sha : null }
  }
  return { ignored: true, reason: 'unhandled_event', prNumbers: [], commitSha: null }
}

export function minimizeWebhookPayload(event, payload) {
  if (!RELEVANT_EVENTS.has(event) || !payload || typeof payload !== 'object' ||
      payload.repository?.full_name !== REPOSITORY || !Number.isSafeInteger(payload.installation?.id)) {
    throw Error('Webhook payload cannot be minimized for this repository/event')
  }
  const minimal = {
    repository: { full_name: REPOSITORY },
    installation: { id: payload.installation.id },
    action: typeof payload.action === 'string' ? payload.action : null
  }
  const numbers = values => [...new Set((Array.isArray(values) ? values : [])
    .map(item => Number(item?.number)).filter(value => Number.isSafeInteger(value) && value > 0))]
    .sort((a, b) => a - b)
  if (event === 'pull_request') {
    minimal.pull_request = { number: Number(payload.pull_request?.number) }
  } else if (event === 'issue_comment') {
    minimal.issue = { number: Number(payload.issue?.number) }
    if (payload.issue?.pull_request) minimal.issue.pull_request = {}
  } else if (['pull_request_review', 'pull_request_review_comment', 'pull_request_review_thread'].includes(event)) {
    minimal.pull_request = { number: Number(payload.pull_request?.number) }
  } else if (event === 'check_run') {
    minimal.check_run = {
      name: String(payload.check_run?.name ?? '').slice(0, 200),
      app: { id: Number(payload.check_run?.app?.id) || null },
      head_sha: typeof payload.check_run?.head_sha === 'string' ? payload.check_run.head_sha : null,
      pull_requests: numbers(payload.check_run?.pull_requests).map(number => ({ number }))
    }
  } else if (event === 'check_suite') {
    minimal.check_suite = {
      app: { id: Number(payload.check_suite?.app?.id) || null },
      head_sha: typeof payload.check_suite?.head_sha === 'string' ? payload.check_suite.head_sha : null,
      pull_requests: numbers(payload.check_suite?.pull_requests).map(number => ({ number }))
    }
  } else if (event === 'workflow_run') {
    minimal.workflow = {
      name: String(payload.workflow?.name ?? '').slice(0, 200),
      path: String(payload.workflow?.path ?? '').slice(0, 500)
    }
    minimal.workflow_run = {
      id: Number(payload.workflow_run?.id) || null,
      run_attempt: Number(payload.workflow_run?.run_attempt) || 1,
      head_sha: typeof payload.workflow_run?.head_sha === 'string' ? payload.workflow_run.head_sha : null,
      pull_requests: numbers(payload.workflow_run?.pull_requests).map(number => ({ number }))
    }
  } else if (event === 'status') {
    minimal.context = String(payload.context ?? '').slice(0, 200)
    minimal.sha = typeof payload.sha === 'string' ? payload.sha : null
    minimal.sender = { login: String(payload.sender?.login ?? '').slice(0, 100), type: String(payload.sender?.type ?? '').slice(0, 30) }
  }
  return minimal
}

export function validateWebhookInstallation(payload, expectedInstallationId, repository = REPOSITORY) {
  if (payload?.repository?.full_name !== repository) return false
  const id = payload?.installation?.id
  return Number.isSafeInteger(id) && id > 0 && id === expectedInstallationId
}

export function shouldInvalidatePullRequest(pr, defaultBranch = DEFAULT_BRANCH) {
  return pr?.state === 'open' && pr?.base?.ref === defaultBranch && SHA40.test(pr?.head?.sha ?? '')
}

