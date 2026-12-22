import { createHash, createSign } from 'node:crypto'
import { DEFAULT_BRANCH, FINAL_GATE_APP_ID, FINAL_GATE_CONTEXT, FRESHNESS_CONTEXT, REPOSITORY, SHA40 } from './constants.mjs'

const API_VERSION = '2026-03-10'
const API_BASE = 'https://api.github.com'

function base64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
}

export function createAppJwt({ appId, privateKey, now = Date.now() }) {
  if (!Number.isSafeInteger(Number(appId)) || Number(appId) < 1) throw Error('Invalid GitHub App ID')
  if (typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) throw Error('Invalid GitHub App private key')
  const nowSeconds = Math.floor(now / 1000)
  const header = base64url({ alg: 'RS256', typ: 'JWT' })
  const payload = base64url({ iat: nowSeconds - 60, exp: nowSeconds + 8 * 60, iss: Number(appId) })
  const unsigned = header + '.' + payload
  const signer = createSign('RSA-SHA256')
  signer.update(unsigned)
  signer.end()
  return unsigned + '.' + signer.sign(privateKey).toString('base64url')
}

export function createGitHubAppClient({ appId, privateKey, fetchImpl = fetch, apiBase = API_BASE, now = Date.now }) {
  const numericAppId = Number(appId)
  const tokenCache = new Map()
  let appSlug = null
  if (!Number.isSafeInteger(numericAppId) || numericAppId < 1) throw Error('Invalid GitHub App ID')
  if (typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) throw Error('Invalid GitHub App private key')

  async function request(path, { token, jwt, method = 'GET', body, expected = [200], timeoutMs = 2000 } = {}) {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION
    }
    if (token) headers.Authorization = 'Bearer ' + token
    else if (jwt) headers.Authorization = 'Bearer ' + jwt
    else throw Error('GitHub API authorization is missing')
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetchImpl(apiBase + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
    const text = await response.text()
    let data = null
    if (text) {
      try { data = JSON.parse(text) } catch { throw Error('GitHub API returned an invalid JSON response') }
    }
    if (!expected.includes(response.status)) {
      const suffix = response.status === 429 || response.status === 403 ? ' (permission, rate limit, or secondary rate limit)' : ''
      throw Error('GitHub API ' + method + ' ' + path + ' failed with HTTP ' + response.status + suffix)
    }
    return { data, headers: response.headers, status: response.status }
  }

  async function getInstallationToken(installationId, repository = REPOSITORY) {
    if (!Number.isSafeInteger(installationId) || installationId < 1) throw Error('Invalid GitHub App installation ID')
    const cached = tokenCache.get(installationId)
    if (cached && cached.expiresAt > now() + 60000) return cached.token
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    const repoName = repository.split('/')[1]
    const { data } = await request('/app/installations/' + installationId + '/access_tokens', {
      jwt, method: 'POST', expected: [201],
      body: { repositories: [repoName], permissions: {
        actions: 'read', checks: 'read', issues: 'read', pull_requests: 'read', statuses: 'write'
      } }
    })
    if (typeof data?.token !== 'string' || !data.token || !Number.isFinite(Date.parse(data.expires_at)))
      throw Error('GitHub did not issue a valid installation token')
    tokenCache.set(installationId, { token: data.token, expiresAt: Date.parse(data.expires_at) })
    return data.token
  }

  async function verifyAppIdentity() {
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    const { data } = await request('/app', { jwt })
    if (data?.id !== numericAppId || typeof data?.slug !== 'string' || !data.slug) throw Error('GitHub App identity does not match configured App ID')
    appSlug = data.slug
    return data
  }

  async function apiForInstallation(installationId, path, options = {}) {
    const token = await getInstallationToken(installationId)
    return request(path, { ...options, token })
  }

  async function getRepository(installationId) {
    const { data } = await apiForInstallation(installationId, '/repos/' + REPOSITORY)
    if (data?.full_name !== REPOSITORY || !Number.isSafeInteger(data?.id) || data.id < 1)
      throw Error('GitHub repository identity does not match the configured repository')
    return data
  }

  async function listWebhookDeliveries(cursor = null) {
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    // No status filter: a successful redelivery is a separate delivery ID
    // with the same GUID, so failure-only scans cannot confirm recovery.
    const query = new URLSearchParams({ per_page: '100' })
    if (cursor) query.set('cursor', cursor)
    const { data, headers } = await request('/app/hook/deliveries?' + query.toString(), { jwt })
    if (!Array.isArray(data)) throw Error('GitHub returned an invalid App webhook delivery page')
    const link = headers.get('link') ?? ''
    const next = link.split(',').find(part => /rel="next"/.test(part))
    const nextUrl = next ? next.match(/<([^>]+)>/)?.[1] : null
    const nextCursor = nextUrl ? new URL(nextUrl).searchParams.get('cursor') : null
    return { deliveries: data, nextCursor }
  }

  async function listFailedWebhookDeliveries(cursor = null) {
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    const query = new URLSearchParams({ per_page: '100', status: 'failure' })
    if (cursor) query.set('cursor', cursor)
    const { data, headers } = await request('/app/hook/deliveries?' + query.toString(), { jwt })
    if (!Array.isArray(data)) throw Error('GitHub returned an invalid App webhook delivery list')
    const link = headers.get('link') ?? ''
    const next = link.split(',').find(part => /rel="next"/.test(part))
    const nextUrl = next ? next.match(/<([^>]+)>/)?.[1] : null
    const nextCursor = nextUrl ? new URL(nextUrl).searchParams.get('cursor') : null
    return { deliveries: data, nextCursor }
  }

  async function redeliverWebhookDelivery(deliveryId) {
    if (!Number.isSafeInteger(deliveryId) || deliveryId < 1) throw Error('Invalid GitHub App webhook delivery ID')
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    const { data } = await request('/app/hook/deliveries/' + deliveryId + '/attempts', {
      jwt, method: 'POST', expected: [202]
    })
    return data
  }

  async function getWebhookDelivery(deliveryId) {
    if (!Number.isSafeInteger(deliveryId) || deliveryId < 1) throw Error('Invalid GitHub App webhook delivery ID')
    const jwt = createAppJwt({ appId: numericAppId, privateKey, now: now() })
    const { data } = await request('/app/hook/deliveries/' + deliveryId, { jwt })
    if (data?.id !== deliveryId || typeof data.guid !== 'string' || !/^[0-9a-f-]{36}$/i.test(data.guid) || !Number.isInteger(Number(data.status_code)))
      throw Error('GitHub returned an invalid App webhook delivery detail')
    return data
  }

  async function getPullRequest(installationId, prNumber) {
    const { data } = await apiForInstallation(installationId, '/repos/' + REPOSITORY + '/pulls/' + prNumber)
    return data
  }

  async function graphqlConnection(token, prNumber, connectionName, fields) {
    const output = []
    let cursor = null
    for (let page = 0; page < 20; page++) {
      const query = [
        'query($number:Int!,$cursor:String){',
        ' repository(owner:"DenizOner",name:"DogruAdres"){',
        '  pullRequest(number:$number){',
        '   ' + connectionName + '(first:100,after:$cursor){',
        '    nodes{' + fields + '} pageInfo{hasNextPage endCursor}',
        '   }',
        '  }',
        ' }',
        '}'
      ].join('\n')
      const { data } = await request('/graphql', {
        token, method: 'POST', body: { query, variables: { number: prNumber, cursor } }
      })
      if (Array.isArray(data?.errors) && data.errors.length) throw Error('GitHub GraphQL returned incomplete ' + connectionName)
      const connection = data?.data?.repository?.pullRequest?.[connectionName]
      if (!Array.isArray(connection?.nodes) || !connection.pageInfo) throw Error('GitHub GraphQL returned invalid ' + connectionName)
      output.push(...connection.nodes)
      if (output.length > 2000) throw Error(connectionName + ' exceeds the feedback snapshot limit')
      if (!connection.pageInfo.hasNextPage) return output
      if (typeof connection.pageInfo.endCursor !== 'string' || !connection.pageInfo.endCursor || connection.pageInfo.endCursor === cursor)
        throw Error('GitHub GraphQL pagination did not advance for ' + connectionName)
      cursor = connection.pageInfo.endCursor
    }
    throw Error('GitHub GraphQL pagination limit exceeded for ' + connectionName)
  }

  function stableRecords(records, key = item => String(item.id ?? '')) {
    return [...records].sort((a, b) => {
      const left = key(a), right = key(b)
      return left < right ? -1 : left > right ? 1 : 0
    })
  }

  function feedbackBodySnapshot(body) {
    if (typeof body !== 'string') throw Error('PR body is missing from feedback snapshot')
    const startMarker = '<!-- da-learning-checkpoint:v1 -->'
    const endMarker = '<!-- /da-learning-checkpoint:v1 -->'
    const starts = body.split(startMarker).length - 1
    const ends = body.split(endMarker).length - 1
    if (starts === 0 && ends === 0)
      return { prefix: body.trimEnd(), learningCheckpointDigest: null }
    if (starts !== 1 || ends !== 1 || !body.trimEnd().endsWith(endMarker))
      throw Error('PR learning checkpoint slot is malformed during feedback snapshot')
    const start = body.indexOf(startMarker)
    const contentStart = start + startMarker.length
    const end = body.indexOf(endMarker)
    if (end <= contentStart) throw Error('PR learning checkpoint slot is malformed during feedback snapshot')
    const checkpointContent = body.slice(contentStart, end)
    return {
      prefix: body.slice(0, start).trimEnd(),
      // The checkpoint is a separate gate artifact. Keep its content private,
      // but bind its exact bytes to the start/end preflight fingerprint so a
      // mid-run checkpoint edit cannot inherit a stale final success.
      learningCheckpointDigest: createHash('sha256').update(checkpointContent).digest('hex')
    }
  }

  async function getPullRequestFeedbackFingerprint(installationId, prNumber) {
    if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw Error('Invalid PR number for feedback snapshot')
    const token = await getInstallationToken(installationId)
    const root = '/repos/' + REPOSITORY
    const pr = (await request(root + '/pulls/' + prNumber, { token })).data
    if (pr?.number !== prNumber || pr.state !== 'open' ||
        typeof pr.head?.sha !== 'string' || !SHA40.test(pr.head.sha) ||
        typeof pr.base?.sha !== 'string' || !SHA40.test(pr.base.sha) ||
        typeof pr.base?.ref !== 'string' || typeof pr.draft !== 'boolean')
      throw Error('Live PR identity is incomplete for feedback snapshot')

    const [comments, timeline, inline, submitted, issueReactions, threads, latestReviews, main, comparison,
      checkRuns, workflowRuns, statuses, activeRulesResponse] = await Promise.all([
      paginated(token, root + '/issues/' + prNumber + '/comments?per_page=100'),
      paginated(token, root + '/issues/' + prNumber + '/timeline?per_page=100'),
      paginated(token, root + '/pulls/' + prNumber + '/comments?per_page=100'),
      paginated(token, root + '/pulls/' + prNumber + '/reviews?per_page=100'),
      paginated(token, root + '/issues/' + prNumber + '/reactions?per_page=100'),
      graphqlConnection(token, prNumber, 'reviewThreads', 'id isResolved'),
      graphqlConnection(token, prNumber, 'latestOpinionatedReviews', 'id state submittedAt'),
      request(root + '/branches/' + DEFAULT_BRANCH, { token }),
      request(root + '/compare/' + pr.base.sha + '...' + pr.head.sha, { token }),
      paginated(token, root + '/commits/' + pr.head.sha + '/check-runs?filter=all&per_page=100', {
        arrayKey: 'check_runs', maxPages: 20, maxItems: 2000
      }),
      paginated(token, root + '/actions/runs?head_sha=' + pr.head.sha + '&event=pull_request&per_page=100', {
        arrayKey: 'workflow_runs', maxPages: 20, maxItems: 2000
      }),
      paginated(token, root + '/commits/' + pr.head.sha + '/statuses?per_page=100'),
      request(root + '/rules/branches/' + encodeURIComponent(DEFAULT_BRANCH), { token })
    ])
    const trigger = record =>
      !(record?.user?.type === 'Bot' && record?.user?.login === 'chatgpt-codex-connector[bot]') &&
      typeof record?.body === 'string' && /@codex\s+(?:review|security review)\b/i.test(record.body)
    const reactionPaths = [
      ...comments.filter(trigger).map(record => root + '/issues/comments/' + record.id + '/reactions?per_page=100'),
      ...inline.filter(trigger).map(record => root + '/pulls/comments/' + record.id + '/reactions?per_page=100')
    ]
    const triggerReactions = await Promise.all(reactionPaths.map(path => paginated(token, path)))
    const relevantTimeline = timeline.filter(event =>
      ['ready_for_review', 'reopened', 'base_ref_changed'].includes(event.event)
    )
    if (!Array.isArray(activeRulesResponse.data))
      throw Error('Effective active branch rules are incomplete during feedback snapshot')
    const activeBranchRules = stableRecords(
      activeRulesResponse.data.map(rule => {
        if (typeof rule?.type !== 'string' || !rule.type) throw Error('Active branch rule has no type')
        return { type: rule.type, parameters: rule.parameters ?? null }
      }),
      rule => rule.type + ':' + JSON.stringify(rule.parameters)
    )
    const ciStatuses = statuses.filter(status =>
      !(status.context === FRESHNESS_CONTEXT && status.creator?.type === 'Bot' &&
        status.creator?.login === appSlug + '[bot]')
    ).map(status => ({ id: status.id, context: status.context, state: status.state }))
    const ciSource = {
      // The trusted final owner gate publishes its own completed Check Run
      // before workflow_run:completed is delivered. Exclude only that exact
      // context from the Actions App ID, or every successful preflight would
      // invalidate the source snapshot it is meant to finalize.
      checks: checkRuns
        .filter(check => !(check.name === FINAL_GATE_CONTEXT && check.app?.id === FINAL_GATE_APP_ID))
        .map(check => ({
          id: check.id ?? null, app: check.app?.id ?? null, appSlug: check.app?.slug ?? null,
          name: check.name, status: check.status, conclusion: check.conclusion ?? null,
          started: check.started_at ?? null, completed: check.completed_at ?? null,
          headSha: check.head_sha ?? null, externalId: check.external_id ?? null,
          checkSuiteId: check.check_suite?.id ?? null, detailsUrl: check.details_url ?? null
        })).sort((a, b) => a.id - b.id),
      runs: workflowRuns.map(run => ({
        id: run.id ?? null, workflow: run.workflow_id ?? null, workflowPath: run.path ?? null,
        workflowName: run.name ?? null, event: run.event ?? null, headSha: run.head_sha ?? null,
        attempt: run.run_attempt ?? null, status: run.status ?? null,
        conclusion: run.conclusion ?? null, updated: run.updated_at ?? null
      })).sort((a, b) => a.id - b.id),
      statuses: stableRecords(ciStatuses),
      activeBranchRules
    }
    const bodySnapshot = feedbackBodySnapshot(pr.body ?? '')
    const snapshot = {
      pr: {
        number: prNumber, state: pr.state, draft: pr.draft,
        headSha: pr.head.sha, headRef: pr.head.ref,
        baseSha: pr.base.sha, baseRef: pr.base.ref,
        mainSha: main.data?.commit?.sha ?? null,
        behindBy: comparison.data?.behind_by,
        bodyPrefix: bodySnapshot.prefix,
        learningCheckpointDigest: bodySnapshot.learningCheckpointDigest,
        title: pr.title ?? null, author: pr.user?.login ?? null,
        createdAt: pr.created_at ?? null, mergeable: pr.mergeable ?? null
      },
      comments: stableRecords(comments),
      inline: stableRecords(inline),
      submitted: stableRecords(submitted),
      threads: stableRecords(threads),
      reviews: stableRecords(latestReviews),
      timeline: stableRecords(relevantTimeline, item => String(item.id ?? item.event + ':' + item.created_at)),
      reactions: stableRecords([...issueReactions, ...triggerReactions.flat()]),
      ci: ciSource
    }
    if (!SHA40.test(snapshot.pr.mainSha ?? '') || !Number.isSafeInteger(snapshot.pr.behindBy) || snapshot.pr.behindBy < 0)
      throw Error('Default branch SHA or comparison state is missing from feedback snapshot')
    const sourceFingerprint = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
    return {
      prNumber, headSha: pr.head.sha, baseSha: pr.base.sha,
      feedbackSourceFingerprint: sourceFingerprint
    }
  }
  async function paginated(token, initialPath, { maxPages = 20, maxItems = 2000, arrayKey = null } = {}) {
    const output = []
    let path = initialPath
    for (let page = 0; path && page < maxPages; page++) {
      const { data, headers } = await request(path, { token })
      const items = arrayKey === null ? data : data?.[arrayKey]
      if (!Array.isArray(items)) throw Error('GitHub returned an invalid paginated list')
      output.push(...items)
      if (output.length > maxItems) throw Error('GitHub paginated result exceeds the configured safety limit')
      const link = headers.get('link') ?? ''
      const next = link.split(',').find(part => /rel="next"/.test(part))
      path = next ? next.match(/<([^>]+)>/)?.[1]?.replace(apiBase, '') ?? null : null
    }
    if (path) throw Error('GitHub pagination exceeded the configured page limit')
    return output
  }

  async function listPullRequestsForSha(installationId, sha) {
    if (!SHA40.test(sha ?? '')) throw Error('Invalid commit SHA for pull request lookup')
    const token = await getInstallationToken(installationId)
    return paginated(token, '/repos/' + REPOSITORY + '/commits/' + sha + '/pulls?per_page=100')
  }

  async function listOpenPullRequests(installationId, base = DEFAULT_BRANCH) {
    const token = await getInstallationToken(installationId)
    return paginated(token, '/repos/' + REPOSITORY + '/pulls?state=open&base=' + encodeURIComponent(base) + '&per_page=100',
      { maxPages: 10, maxItems: 1000 })
  }

  async function listCommitStatuses(installationId, headSha) {
    if (!SHA40.test(headSha ?? '')) throw Error('Invalid commit SHA for status lookup')
    const token = await getInstallationToken(installationId)
    return paginated(token, '/repos/' + REPOSITORY + '/commits/' + headSha + '/statuses?per_page=100',
      { maxPages: 20, maxItems: 2000 })
  }

  async function createCommitStatus(installationId, { headSha, state, description, targetUrl }) {
    if (!SHA40.test(headSha ?? '') || !['pending', 'success', 'error'].includes(state) ||
        typeof description !== 'string' || description.length < 1 || description.length > 140)
      throw Error('Invalid PR freshness commit status')
    if (!appSlug) throw Error('GitHub App identity must be verified before publishing commit statuses')
    const { data } = await apiForInstallation(installationId, '/repos/' + REPOSITORY + '/statuses/' + headSha, {
      method: 'POST', expected: [201],
      body: {
        state, context: FRESHNESS_CONTEXT, description,
        target_url: typeof targetUrl === 'string' ? targetUrl.slice(0, 255) : 'https://github.com/' + REPOSITORY
      }
    })
    if (data?.sha !== headSha || data?.context !== FRESHNESS_CONTEXT || data?.state !== state ||
        data?.creator?.type !== 'Bot' || data?.creator?.login !== appSlug + '[bot]')
      throw Error('GitHub did not confirm freshness status from the configured App identity')
    return data
  }

  async function createPendingStatus(installationId, { prNumber, headSha, deliveryId, reason }) {
    if (!Number.isSafeInteger(prNumber) || prNumber < 1 || typeof deliveryId !== 'string' || !deliveryId)
      throw Error('Invalid freshness status identity')
    return createCommitStatus(installationId, {
      headSha, state: 'pending',
      description: ('Reassessment required: ' + String(reason).replace(/[^a-zA-Z0-9 _-]/g, ' ').slice(0, 65) + ' #' + prNumber).slice(0, 140),
      targetUrl: 'https://github.com/' + REPOSITORY + '/pull/' + prNumber
    })
  }

  async function getWorkflowRun(installationId, runId) {
    if (!Number.isSafeInteger(runId) || runId < 1) throw Error('Invalid workflow run ID')
    const { data } = await apiForInstallation(installationId, '/repos/' + REPOSITORY + '/actions/runs/' + runId)
    if (data?.id !== runId) throw Error('GitHub workflow run identity mismatch')
    return data
  }

  async function listCheckRuns(installationId, headSha) {
    if (!SHA40.test(headSha ?? '')) throw Error('Invalid check-run head SHA')
    const token = await getInstallationToken(installationId)
    return paginated(token, '/repos/' + REPOSITORY + '/commits/' + headSha + '/check-runs?filter=all&per_page=100',
      { maxPages: 20, maxItems: 2000, arrayKey: 'check_runs' })
  }

  async function completeCheckRun(installationId, checkRunId, { conclusion, summary }) {
    if (!Number.isSafeInteger(checkRunId) || checkRunId < 1 || !['success', 'failure', 'cancelled'].includes(conclusion))
      throw Error('Invalid freshness check completion')
    const { data } = await apiForInstallation(installationId, '/repos/' + REPOSITORY + '/check-runs/' + checkRunId, {
      method: 'PATCH', expected: [200], body: {
        status: 'completed', conclusion, completed_at: new Date(now()).toISOString(),
        output: { title: conclusion === 'success' ? 'PR feedback is current' : 'PR feedback requires reassessment',
          summary: String(summary ?? '').slice(0, 60000) || 'No gate summary was provided.' }
      }
    })
    if (data?.id !== checkRunId || data?.name !== FRESHNESS_CONTEXT || data?.app?.id !== numericAppId ||
        data?.status !== 'completed' || data?.conclusion !== conclusion)
      throw Error('GitHub did not confirm freshness check completion under this App identity')
    return data
  }

  return { appId: numericAppId, verifyAppIdentity, getInstallationToken, getRepository, listFailedWebhookDeliveries, listWebhookDeliveries, redeliverWebhookDelivery, getPullRequest, listPullRequestsForSha,
    listOpenPullRequests, listCommitStatuses, createCommitStatus, createPendingStatus, getWebhookDelivery,
    getPullRequestFeedbackFingerprint, getWorkflowRun }
}
