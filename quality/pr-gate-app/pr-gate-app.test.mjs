import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, verify as verifySignature } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { test as diagnosticTest, reportTestContext } from '../testing/node-test.mjs'
import { DeliveryStore } from './delivery-store.mjs'
import { createAppJwt, createGitHubAppClient } from './github-app-client.mjs'
import { FINAL_GATE_APP_ID, FINAL_GATE_CONTEXT, FRESHNESS_CONTEXT, REPOSITORY,
  GITHUB_ACTIONS_BOT_LOGIN, GITHUB_ACTIONS_BOT_ID, QUALITY_STATUS_MARKER,
  QUALITY_REQUEST_MARKER, QUALITY_REQUEST_SCHEMA } from './constants.mjs'
import { routeWebhook, validateWebhookInstallation, shouldInvalidatePullRequest, minimizeWebhookPayload } from './webhook-routing.mjs'
import { readRawBody, verifyWebhookSignature } from './webhook-security.mjs'
import { createWebhookServer } from './server.mjs'
import { createWebhookService } from './webhook-service.mjs'
import { reconcileOpenPullRequests } from './reconcile.mjs'
import { waitForFreshnessStatus } from './wait-for-freshness-status.mjs'
import { startDeliveryWorker } from './worker.mjs'
import { isDeliveryForInstallation, isTransientWebhookDeliveryFailure, recoverFailedWebhookDeliveries } from './webhook-recovery.mjs'

const shaA = 'a'.repeat(40)
const shaB = 'b'.repeat(40)
const delivery = '12345678-1234-4123-8123-123456789012'
const secret = 'a-webhook-secret-with-at-least-32-bytes'
const installationId = 987654
const appId = 7654321
const repoPayload = { full_name: REPOSITORY }
const installation = { id: installationId }
const pullRequest = (number = 17, head = shaA, state = 'open') => ({
  number, state, head: { sha: head }, base: { ref: 'main' }
})

test('webhook signature validation uses the raw body and rejects tampering', () => {
  const raw = Buffer.from('{"action":"created","text":"ıslak imza"}', 'utf8')
  const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  assert.equal(verifyWebhookSignature(raw, signature, secret), true)
  assert.equal(verifyWebhookSignature(Buffer.from(raw.toString() + 'x'), signature, secret), false)
  assert.equal(verifyWebhookSignature(raw, 'sha1=bad', secret), false)
  assert.equal(verifyWebhookSignature(raw, signature, 'short'), false)
})

test('raw body reader enforces a strict byte limit', async () => {
  async function* chunks() { yield Buffer.from('abc'); yield Buffer.from('def') }
  assert.equal((await readRawBody(chunks(), 6)).toString(), 'abcdef')
  await assert.rejects(() => readRawBody(chunks(), 5), error => error.statusCode === 413)
})

test('App JWT is RS256-signed and expires well within GitHub limits', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwt = createAppJwt({ appId, privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }), now: 1_800_000_000_000 })
  const [header, payload, signature] = jwt.split('.')
  const signingInput = Buffer.from(header + '.' + payload)
  assert.equal(verifySignature('RSA-SHA256', signingInput, publicKey, Buffer.from(signature, 'base64url')), true)
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  assert.equal(decoded.iss, appId)
  assert.ok(decoded.exp - decoded.iat <= 9 * 60)
})

test('webhook routing invalidates comments, reviews, threads and PR state changes', () => {
  const base = { repository: repoPayload, installation }
  const events = [
    ['issue_comment', { ...base, action: 'created', issue: { number: 17, pull_request: { url: 'https://api.github.com/...' } } }],
    ['pull_request_review', { ...base, action: 'dismissed', pull_request: { number: 17 } }],
    ['pull_request_review_comment', { ...base, action: 'edited', pull_request: { number: 17 } }],
    ['pull_request_review_thread', { ...base, action: 'resolved', pull_request: { number: 17 } }],
    ['pull_request', { ...base, action: 'synchronize', pull_request: { number: 17 } }]
  ]
  for (const [event, payload] of events) {
    const result = routeWebhook({ event, payload, appId })
    assert.deepEqual(result.prNumbers, [17], event)
    assert.equal(result.ignored, false, event)
  }
  const futureAction = routeWebhook({ event: 'issue_comment', payload: {
    ...base, action: 'a_future_github_action', issue: { number: 17, pull_request: {} }
  }, appId })
  assert.equal(futureAction.ignored, false, 'unknown actions on subscribed events must invalidate conservatively')
  assert.deepEqual(futureAction.prNumbers, [17])
})

test('webhook routing ignores non-PR comments and only exact publisher self-generated gate checks', () => {
  const base = { repository: repoPayload, installation }
  assert.equal(routeWebhook({ event: 'issue_comment', payload: { ...base, action: 'created', issue: { number: 4 } }, appId }).ignored, true)

  const ownFreshness = routeWebhook({ event: 'check_run', payload: {
    ...base, action: 'created', check_run: { name: FRESHNESS_CONTEXT, app: { id: appId }, head_sha: shaA }
  }, appId })
  assert.equal(ownFreshness.ignored, true)

  const ownFinalGate = routeWebhook({ event: 'check_run', payload: {
    ...base, action: 'completed', check_run: { name: FINAL_GATE_CONTEXT, app: { id: FINAL_GATE_APP_ID }, head_sha: shaA }
  }, appId })
  assert.equal(ownFinalGate.ignored, true)

  const spoofedFreshness = routeWebhook({ event: 'check_run', payload: {
    ...base, action: 'created', check_run: { name: FRESHNESS_CONTEXT, app: { id: appId + 1 }, head_sha: shaA, pull_requests: [{ number: 17 }] }
  }, appId })
  assert.equal(spoofedFreshness.ignored, false, 'a different App cannot spoof the freshness self-event by reusing its name')
  assert.deepEqual(spoofedFreshness.prNumbers, [17])

  const spoofedFinalGate = routeWebhook({ event: 'check_run', payload: {
    ...base, action: 'completed', check_run: { name: FINAL_GATE_CONTEXT, app: { id: appId }, head_sha: shaA, pull_requests: [{ number: 17 }] }
  }, appId })
  assert.equal(spoofedFinalGate.ignored, false, 'a different App cannot spoof the trusted final-gate publisher')
  assert.deepEqual(spoofedFinalGate.prNumbers, [17])

  const sameNamedForeignStatus = routeWebhook({ event: 'status', payload: {
    ...base, sha: shaA, context: FRESHNESS_CONTEXT
  }, appId })
  assert.equal(sameNamedForeignStatus.ignored, false, 'status contexts are never self-filtered by name alone')
  assert.equal(sameNamedForeignStatus.commitSha, shaA)

  const preflight = routeWebhook({ event: 'workflow_run', payload: {
    ...base, action: 'completed', workflow: { name: 'PR Feedback Preflight', path: '.github/workflows/pr-feedback-preflight.yml' },
    workflow_run: { id: 4321, head_sha: shaA }
  }, appId })
  assert.equal(preflight.ignored, false)
  assert.equal(preflight.reason, 'trusted_preflight_workflow_run_completed')
  assert.equal(preflight.workflowRunId, 4321)
})

test('status and workflow events resolve PRs by the exact commit SHA', () => {
  const base = { repository: repoPayload, installation }
  const status = routeWebhook({ event: 'status', payload: { ...base, sha: shaA, context: 'codecov/patch' }, appId })
  assert.equal(status.commitSha, shaA)
  assert.deepEqual(status.prNumbers, [])
  const workflow = routeWebhook({ event: 'workflow_run', payload: { ...base, action: 'completed',
    workflow: { name: 'Foundation', path: '.github/workflows/identity-organization-foundation.yml' },
    workflow_run: { head_sha: shaB, pull_requests: [] } }, appId })
  assert.equal(workflow.commitSha, shaB)
})

test('webhook queue projection preserves gate identity but strips comment bodies and user metadata', () => {
  const raw = {
    repository: { full_name: REPOSITORY, private: false },
    installation,
    action: 'created',
    sender: { login: 'someone', email: 'private@example.invalid' },
    issue: { number: 17, pull_request: { url: 'https://api.github.com/repos/DenizOner/DogruAdres/pulls/17' } },
    comment: { body: 'private comment content', user: { login: 'someone' } }
  }
  const minimal = minimizeWebhookPayload('issue_comment', raw)
  assert.deepEqual(minimal, {
    repository: { full_name: REPOSITORY },
    installation,
    action: 'created',
    issue: { number: 17, pull_request: {} }
  })
  assert.equal(JSON.stringify(minimal).includes('private comment content'), false)
  assert.throws(() => minimizeWebhookPayload('issue_comment', { ...raw, repository: { full_name: 'elsewhere/repo' } }),
    /cannot be minimized/)
})

test('installation binding and PR eligibility fail closed', () => {
  assert.equal(validateWebhookInstallation({ repository: repoPayload, installation }, installationId), true)
  assert.equal(validateWebhookInstallation({ repository: repoPayload, installation }, installationId + 1), false)
  assert.equal(validateWebhookInstallation({ repository: { full_name: 'other/repo' }, installation }, installationId), false)
  assert.equal(shouldInvalidatePullRequest(pullRequest()), true)
  assert.equal(shouldInvalidatePullRequest(pullRequest(17, shaA, 'closed')), false)
  assert.equal(shouldInvalidatePullRequest({ ...pullRequest(), base: { ref: 'release' } }), false)
})

test('delivery store durably queues webhooks, survives restart and deduplicates processed IDs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-'))
  const path = join(dir, 'deliveries.json')
  const payload = { repository: repoPayload, installation, action: 'created' }
  try {
    const first = new DeliveryStore(path, 100)
    assert.equal(await first.has(delivery), false)
    assert.deepEqual(await first.enqueue({ deliveryId: delivery, event: 'issue_comment', payload }), { duplicate: false, queued: true })
    assert.deepEqual(await first.enqueue({ deliveryId: delivery, event: 'issue_comment', payload }), { duplicate: true, queued: true })
    const second = new DeliveryStore(path, 100)
    assert.equal((await second.pending()).length, 1)
    assert.equal((await second.pending())[0].deliveryId, delivery)
    await second.markProcessed(delivery)
    assert.equal(await second.has(delivery), true)
    assert.deepEqual(await second.pending(), [])
    const third = new DeliveryStore(path, 100)
    assert.equal(await third.has(delivery), true)
    const data = JSON.parse(await readFile(path, 'utf8'))
    assert.equal(data.schema, 'PR-GATE-DELIVERIES-v5')
    assert.deepEqual(data.queue, [])
    await second.markWebhookDeliveryHandled(12345)
    const fourth = new DeliveryStore(path, 100)
    assert.equal(await fourth.wasWebhookDeliveryHandled(12345), true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('delivery store upgrades v4 state but discards gate runs without a live feedback source fingerprint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-store-v4-upgrade-'))
  const path = join(dir, 'deliveries.json')
  const legacyRun = {
    runId: 77, runAttempt: 1, prNumber: 17, headSha: shaA, baseSha: shaB,
    feedbackVersion: 'f'.repeat(64), stage: 'check', generation: 3,
    startedAt: new Date().toISOString()
  }
  try {
    await writeFile(path, JSON.stringify({
      schema: 'PR-GATE-DELIVERIES-v4', ids: [], queue: [], handledWebhookDeliveryIds: [],
      webhookRecoveries: [], prGenerations: [{ prNumber: 17, headSha: shaA, generation: 3, lastDeliveryId: 'old' }],
      gateRuns: [legacyRun], initialReconciliation: null
    }))
    const store = new DeliveryStore(path)
    assert.equal(await store.getGateRun(77, 1), null,
      'a pre-v5 run without a source snapshot cannot be finalized after upgrade')
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'upgrade-check' })
    const upgraded = JSON.parse(await readFile(path, 'utf8'))
    assert.equal(upgraded.schema, 'PR-GATE-DELIVERIES-v5')
    assert.deepEqual(upgraded.gateRuns, [])
    assert.equal(upgraded.prGenerations[0].generation, 4)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('delivery queue can select later jobs while an earlier job is in backoff', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-backoff-'))
  const path = join(dir, 'deliveries.json')
  try {
    const store = new DeliveryStore(path)
    await store.enqueue({ deliveryId: '52345678-1234-4123-8123-123456789012', event: 'issue_comment', payload: { repository: repoPayload } })
    await store.enqueue({ deliveryId: '62345678-1234-4123-8123-123456789012', event: 'pull_request_review', payload: { repository: repoPayload } })
    const later = await store.pending(10, ['52345678-1234-4123-8123-123456789012'])
    assert.deepEqual(later.map(job => job.deliveryId), ['62345678-1234-4123-8123-123456789012'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('corrupt delivery store fails closed instead of forgetting processed webhooks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-corrupt-'))
  const path = join(dir, 'deliveries.json')
  try {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(path, '{broken json')
    const store = new DeliveryStore(path)
    await assert.rejects(() => store.load(), /corrupt/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('App client verifies its slug, caches installation tokens and publishes exact freshness Commit Status', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const calls = []
  const appSlug = 'dogruadres-pr-gate'
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body })
    if (url.endsWith('/app/installations/' + installationId + '/access_tokens'))
      return new Response(JSON.stringify({ token: 'installation-token', expires_at: new Date(Date.now() + 3600000).toISOString() }), { status: 201 })
    if (url.endsWith('/repos/' + REPOSITORY + '/statuses/' + shaA)) {
      const body = JSON.parse(options.body)
      return new Response(JSON.stringify({
        id: 123, sha: shaA, context: body.context, state: body.state,
        creator: { type: 'Bot', login: appSlug + '[bot]' }
      }), { status: 201 })
    }
    if (url.endsWith('/app/hook/deliveries?per_page=100&status=failure')) {
      return new Response(JSON.stringify([{ id: 98765, guid: '0b989ba4-242f-11e5-81e1-c7b6966d2516', status: 'Timed Out', status_code: 0, event: 'issue_comment', installation_id: installationId, repository_id: 1098293240, delivered_at: new Date().toISOString() }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.endsWith('/app/hook/deliveries?per_page=100')) {
      return new Response(JSON.stringify([{ id: 98766, guid: '0b989ba4-242f-11e5-81e1-c7b6966d2516', redelivery: true, status: 'OK', status_code: 200, event: 'issue_comment', installation_id: installationId, repository_id: 1098293240, delivered_at: new Date().toISOString() }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.endsWith('/app/hook/deliveries/98765/attempts'))
      return new Response(JSON.stringify({ id: 98765, status: 'Accepted' }), { status: 202 })
    if (url.endsWith('/app/hook/deliveries/98765'))
      return new Response(JSON.stringify({ id: 98765, guid: '0b989ba4-242f-11e5-81e1-c7b6966d2516', status: 'Timed Out', status_code: 0, delivered_at: new Date().toISOString() }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY)) return new Response(JSON.stringify({ id: 1098293240, full_name: REPOSITORY }), { status: 200 })
    if (url.includes('/commits/' + shaA + '/statuses?per_page=100')) {
      return new Response(JSON.stringify([{
        id: 123, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
        creator: { type: 'Bot', login: appSlug + '[bot]' }
      }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (url.endsWith('/app')) return new Response(JSON.stringify({ id: appId, slug: appSlug }), { status: 200 })
    throw Error('Unexpected mocked URL: ' + url)
  }
  const client = createGitHubAppClient({ appId, privateKey: pem, fetchImpl })
  assert.deepEqual(await client.verifyAppIdentity(), { id: appId, slug: appSlug })
  await client.getInstallationToken(installationId)
  await client.getInstallationToken(installationId)

  const status = await client.createPendingStatus(installationId, {
    prNumber: 17, headSha: shaA, deliveryId: delivery, reason: 'issue_comment_created'
  })
  assert.equal(status.state, 'pending')
  assert.equal(status.context, FRESHNESS_CONTEXT)
  assert.equal(status.creator.login, appSlug + '[bot]')

  const statuses = await client.listCommitStatuses(installationId, shaA)
  assert.equal(statuses.length, 1)
  assert.equal(statuses[0].id, 123)
  assert.equal((await client.getRepository(installationId)).id, 1098293240)
  const failed = await client.listFailedWebhookDeliveries()
  assert.equal(failed.deliveries[0].id, 98765)
  const allDeliveries = await client.listWebhookDeliveries()
  assert.equal(allDeliveries.deliveries[0].id, 98766)
  assert.equal(allDeliveries.deliveries[0].guid, failed.deliveries[0].guid)
  assert.ok(!calls.find(call => call.url.endsWith('/app/hook/deliveries?per_page=100')).url.includes('status='),
    'GUID verification must enumerate success and failure outcomes')
  await client.redeliverWebhookDelivery(98765)
  const detail = await client.getWebhookDelivery(98765)
  assert.equal(detail.id, 98765)
  assert.equal(detail.guid, failed.deliveries[0].guid)
  assert.equal(detail.status_code, 0)
  assert.equal(calls.filter(call => call.url.endsWith('/app/installations/' + installationId + '/access_tokens')).length, 1)
})
test('App client feedback source fingerprint changes for learning checkpoint edits and new feedback', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const bodyPrefix = 'Product task context\n\nAcceptance criteria'
  const comments = [
    { id: 9, body: '@codex review', updated_at: '2026-12-22T10:00:00Z', author_association: 'OWNER',
      user: { login: 'DenizOner', type: 'User' } }
  ]
  let body = bodyPrefix + '\n\n<!-- da-learning-checkpoint:v1 --><!-- /da-learning-checkpoint:v1 -->'
  let extraComment = false
  const checkRuns = [{
    id: 101, app: { id: 254, slug: 'github-actions' }, name: 'Foundation static checks',
    status: 'completed', conclusion: 'success', head_sha: shaA, external_id: 'run-1',
    check_suite: { id: 201 }, details_url: 'https://github.com/' + REPOSITORY + '/actions/runs/1/job/2'
  }]
  const workflowRuns = [{
    id: 301, workflow_id: 401, path: '.github/workflows/identity-organization-foundation.yml@refs/pull/17/merge',
    name: 'Identity Organization Foundation', event: 'pull_request', head_sha: shaA,
    run_attempt: 1, status: 'completed', conclusion: 'success', updated_at: '2026-12-22T10:02:00Z'
  }]
  const freshnessContext = 'PR Feedback Gate — Live Freshness'
  let statuses = [{
    id: 501, context: freshnessContext, state: 'pending',
    creator: { type: 'Bot', login: 'dogruadres-pr-gate[bot]' }
  }]
  let requiredPublisher = 254
  const makeFetch = () => async (url, options = {}) => {
    if (url.endsWith('/app/installations/' + installationId + '/access_tokens'))
      return new Response(JSON.stringify({ token: 'snapshot-token', expires_at: new Date(Date.now() + 3600000).toISOString() }), { status: 201 })
    if (url.endsWith('/app')) return new Response(JSON.stringify({ id: appId, slug: 'dogruadres-pr-gate' }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/pulls/17')) {
      return new Response(JSON.stringify({
        number: 17, state: 'open', draft: true, title: 'Test PR', body,
        head: { sha: shaA, ref: 'feature' }, base: { sha: shaB, ref: 'main' }, mergeable: 'MERGEABLE'
      }), { status: 200 })
    }
    if (url.endsWith('/repos/' + REPOSITORY + '/issues/17/comments?per_page=100')) {
      const value = extraComment ? [...comments, { id: 10, body: 'new review feedback', updated_at: '2026-12-22T10:01:00Z',
        author_association: 'MEMBER', user: { login: 'Reviewer', type: 'User' } }] : comments
      return new Response(JSON.stringify(value), { status: 200 })
    }
    if (url.endsWith('/repos/' + REPOSITORY + '/issues/17/timeline?per_page=100') ||
        url.endsWith('/repos/' + REPOSITORY + '/pulls/17/comments?per_page=100') ||
        url.endsWith('/repos/' + REPOSITORY + '/pulls/17/reviews?per_page=100') ||
        url.endsWith('/repos/' + REPOSITORY + '/issues/17/reactions?per_page=100') ||
        url.endsWith('/repos/' + REPOSITORY + '/issues/comments/9/reactions?per_page=100'))
      return new Response(JSON.stringify([]), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/branches/main'))
      return new Response(JSON.stringify({ commit: { sha: 'e'.repeat(40) } }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/compare/' + shaB + '...' + shaA))
      return new Response(JSON.stringify({ behind_by: 0 }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/commits/' + shaA + '/check-runs?filter=all&per_page=100'))
      return new Response(JSON.stringify({ check_runs: checkRuns }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/actions/runs?head_sha=' + shaA + '&event=pull_request&per_page=100'))
      return new Response(JSON.stringify({ workflow_runs: workflowRuns }), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/commits/' + shaA + '/statuses?per_page=100'))
      return new Response(JSON.stringify(statuses), { status: 200 })
    if (url.endsWith('/repos/' + REPOSITORY + '/rules/branches/main'))
      return new Response(JSON.stringify([{
        type: 'required_status_checks',
        parameters: { required_status_checks: [{ context: 'Foundation static checks', integration_id: requiredPublisher }] }
      }]), { status: 200 })
    if (url.endsWith('/graphql')) {
      const query = JSON.parse(options.body).query
      const name = query.includes('reviewThreads') ? 'reviewThreads' : 'latestOpinionatedReviews'
      return new Response(JSON.stringify({ data: { repository: { pullRequest: {
        [name]: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } }
      } } } }), { status: 200 })
    }
    throw Error('Unexpected snapshot API URL: ' + url)
  }
  const client = createGitHubAppClient({ appId, privateKey: pem, fetchImpl: makeFetch() })
  await client.verifyAppIdentity()
  const first = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  body = bodyPrefix + '\n\n<!-- da-learning-checkpoint:v1 -->\n{"phase":"final","version":2}\n<!-- /da-learning-checkpoint:v1 -->'
  const learningOnly = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(learningOnly.feedbackSourceFingerprint, first.feedbackSourceFingerprint,
    'writing a learning checkpoint after an initially empty slot must change the source fingerprint and prevent stale finalization')
  extraComment = true
  const withComment = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withComment.feedbackSourceFingerprint, first.feedbackSourceFingerprint,
    'a new conversation comment must change the live feedback source fingerprint')

  statuses = [{ ...statuses[0], id: 502, state: 'success' }]
  const ownStatusCompletion = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.equal(ownStatusCompletion.feedbackSourceFingerprint, withComment.feedbackSourceFingerprint,
    'the App own pending-to-success status must not self-invalidate its source snapshot')

  checkRuns.push({
    id: 102, app: { id: FINAL_GATE_APP_ID, slug: 'github-actions' }, name: FINAL_GATE_CONTEXT,
    status: 'completed', conclusion: 'success', head_sha: shaA, external_id: '7001:1:pr-17:' + shaA,
    check_suite: { id: 203 }, details_url: 'https://github.com/' + REPOSITORY + '/actions/runs/7001'
  })
  const withTrustedFinalGate = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.equal(withTrustedFinalGate.feedbackSourceFingerprint, ownStatusCompletion.feedbackSourceFingerprint,
    'the trusted final owner Check Run is created by the same workflow before workflow_run:completed and must not self-invalidate')

  checkRuns.push({
    id: 103, app: { id: FINAL_GATE_APP_ID + 1, slug: 'untrusted-check-publisher' }, name: FINAL_GATE_CONTEXT,
    status: 'completed', conclusion: 'success', head_sha: shaA, external_id: 'untrusted-final-gate',
    check_suite: { id: 204 }, details_url: 'https://example.invalid/untrusted'
  })
  const withSpoofedFinalGatePublisher = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withSpoofedFinalGatePublisher.feedbackSourceFingerprint, ownStatusCompletion.feedbackSourceFingerprint,
    'a same-name Check Run from any other publisher remains source evidence and must invalidate')

  checkRuns.push({
    id: 102, app: { id: 254, slug: 'github-actions' }, name: 'New security check',
    status: 'in_progress', conclusion: null, head_sha: shaA, external_id: 'run-2',
    check_suite: { id: 202 }, details_url: 'https://github.com/' + REPOSITORY + '/actions/runs/2/job/3'
  })
  const withNewCheckRun = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withNewCheckRun.feedbackSourceFingerprint, ownStatusCompletion.feedbackSourceFingerprint,
    'a new check run must invalidate a snapshot even before its webhook arrives')

  workflowRuns[0] = { ...workflowRuns[0], run_attempt: 2, status: 'in_progress', conclusion: null,
    updated_at: '2026-12-22T10:03:00Z' }
  const withNewWorkflowAttempt = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withNewWorkflowAttempt.feedbackSourceFingerprint, withNewCheckRun.feedbackSourceFingerprint,
    'a new workflow attempt must invalidate the snapshot')

  statuses = [...statuses, {
    id: 503, context: freshnessContext, state: 'pending',
    creator: { type: 'Bot', login: 'another-pr-gate[bot]' }
  }]
  const withForeignPublisher = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withForeignPublisher.feedbackSourceFingerprint, withNewWorkflowAttempt.feedbackSourceFingerprint,
    'another publisher using the same freshness context must remain in the source snapshot')

  requiredPublisher = 999
  const withRulesetChange = await client.getPullRequestFeedbackFingerprint(installationId, 17)
  assert.notEqual(withRulesetChange.feedbackSourceFingerprint, withForeignPublisher.feedbackSourceFingerprint,
    'a changed required-check publisher must invalidate the snapshot')

  assert.equal(first.headSha, shaA)
  assert.equal(first.baseSha, shaB)
})

test('failed webhook recovery follows distinct redelivery IDs by shared GUID before marking the original handled', async () => {
  const now = Date.now()
  const recent = new Date(now - 60_000).toISOString()
  const guid = '0b989ba4-242f-11e5-81e1-c7b6966d2516'
  const permanentGuid = '1b989ba4-242f-11e5-81e1-c7b6966d2516'
  assert.equal(isTransientWebhookDeliveryFailure({ status_code: 503, status: 'Service Unavailable' }), true)
  assert.equal(isTransientWebhookDeliveryFailure({ status_code: 429, status: 'Rate limited' }), true)
  assert.equal(isTransientWebhookDeliveryFailure({ status_code: 401, status: 'Unauthorized' }), false)
  assert.equal(isTransientWebhookDeliveryFailure({ status_code: 404, status: 'Not Found' }), false)
  assert.equal(isTransientWebhookDeliveryFailure({ status: 'Timed Out' }), true)

  const deliveries = [
    { id: 1, guid, status_code: 503, status: 'Service Unavailable', installation_id: installationId, repository_id: 1098293240, delivered_at: recent, event: 'issue_comment' },
    { id: 2, guid: permanentGuid, status_code: 401, status: 'Unauthorized', installation_id: installationId, repository_id: 1098293240, delivered_at: recent, event: 'issue_comment' },
    { id: 3, guid: '2b989ba4-242f-11e5-81e1-c7b6966d2516', status_code: 503, status: 'Service Unavailable', installation_id: installationId + 1, repository_id: 1098293240, delivered_at: recent, event: 'issue_comment' },
    { id: 4, guid: '3b989ba4-242f-11e5-81e1-c7b6966d2516', status_code: 503, status: 'Service Unavailable', installation_id: installationId, repository_id: 1098293241, delivered_at: recent, event: 'issue_comment' },
    { id: 5, guid: '4b989ba4-242f-11e5-81e1-c7b6966d2516', status_code: 503, status: 'Service Unavailable', installation_id: installationId, repository_id: 1098293240, delivered_at: new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString(), event: 'issue_comment' }
  ]
  assert.equal(isDeliveryForInstallation(deliveries[0], { repositoryId: 1098293240, installationId, now }), true)
  assert.equal(isDeliveryForInstallation(deliveries[4], { repositoryId: 1098293240, installationId, now }), false)

  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-recovery-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const redelivered = []
  let visibleAttempts = []
  const github = {
    listFailedWebhookDeliveries: async () => ({ deliveries, nextCursor: null }),
    listWebhookDeliveries: async () => ({ deliveries: visibleAttempts, nextCursor: null }),
    redeliverWebhookDelivery: async id => { redelivered.push(id); return { id, status: 'Accepted' } },
    getWebhookDelivery: async id => {
      assert.equal(id, 1)
      return deliveries[0]
    }
  }
  try {
    const first = await recoverFailedWebhookDeliveries({
      github, config: { repositoryId: 1098293240, installationId }, store, logger: { warn() {}, error() {} }, now: () => now
    })
    assert.deepEqual(redelivered, [1])
    assert.equal(first.redelivered, 1)
    assert.equal(await store.wasWebhookDeliveryHandled(1), false, 'HTTP 202 acceptance is not terminal delivery success')
    assert.equal((await store.getWebhookRecovery(1)).state, 'redelivery_requested')
    assert.equal((await store.getWebhookRecovery(1)).guid, guid)
    assert.equal((await store.getWebhookRecovery(2)).state, 'manual_required')

    // GitHub creates a distinct delivery ID for each redelivery, retaining
    // the original X-GitHub-Delivery GUID.
    visibleAttempts = [{
      id: 101, guid, status: 'Service Unavailable', status_code: 503, redelivery: true,
      delivered_at: new Date(now + 60_001).toISOString(), installation_id: installationId,
      repository_id: 1098293240, event: 'issue_comment'
    }]
    deliveries.push(visibleAttempts[0])
    const second = await recoverFailedWebhookDeliveries({
      github, config: { repositoryId: 1098293240, installationId }, store, logger: { warn() {}, error() {} }, now: () => now + 120_000
    })
    assert.equal(second.redelivered, 1, 'a confirmed failed redelivery attempt is retried')
    assert.deepEqual(redelivered, [1, 101], 'the newest failed redelivery ID is retried, not the original ID')
    assert.equal(await store.wasWebhookDeliveryHandled(1), false)

    visibleAttempts = [
      ...visibleAttempts,
      { id: 102, guid, status: 'OK', status_code: 200, redelivery: true,
        delivered_at: new Date(now + 180_001).toISOString(), installation_id: installationId,
        repository_id: 1098293240, event: 'issue_comment' }
    ]
    const third = await recoverFailedWebhookDeliveries({
      github, config: { repositoryId: 1098293240, installationId }, store, logger: { warn() {}, error() {} }, now: () => now + 300_000
    })
    assert.equal(third.recovered, 1, 'only a confirmed successful distinct-ID redelivery becomes handled')
    assert.equal(await store.wasWebhookDeliveryHandled(1), true)
    assert.equal(await store.wasWebhookDeliveryHandled(101), true,
      'older failed redelivery IDs in the same GUID chain are also marked handled')
    assert.equal(await store.wasWebhookDeliveryHandled(102), true)
    assert.equal(await store.getWebhookRecovery(1), null)

    const requestedAt = new Date(now + 400_000).toISOString()
    const nextAttemptAt = new Date(now + 401_000).toISOString()
    const redirectGuid = '5b989ba4-242f-11e5-81e1-c7b6966d2516'
    await store.recordWebhookRedeliveryRequested(6, {
      statusCode: 503, requestedAt, nextAttemptAt, guid: redirectGuid,
      originalDeliveredAt: recent, requestDeliveryId: 6
    })
    await store.markWebhookRedeliveryAccepted(6, { nextAttemptAt })
    const redirectResult = await recoverFailedWebhookDeliveries({
      github: {
        listFailedWebhookDeliveries: async () => ({ deliveries: [], nextCursor: null }),
        listWebhookDeliveries: async () => ({ deliveries: [{
          id: 60, guid: redirectGuid, status: 'Found', status_code: 302, redelivery: true,
          delivered_at: new Date(now + 402_000).toISOString(),
          installation_id: installationId, repository_id: 1098293240
        }], nextCursor: null }),
        redeliverWebhookDelivery: async () => { throw Error('no further redelivery expected') },
        getWebhookDelivery: async () => { throw Error('GUID-bearing ledger must not query the original ID') }
      },
      config: { repositoryId: 1098293240, installationId }, store,
      logger: { warn() {}, error() {} }, now: () => now + 403_000
    })
    assert.equal(redirectResult.recovered, 1, 'GitHub classifies the 200–399 status range as a successful delivery')
    assert.equal(await store.wasWebhookDeliveryHandled(6), true)
    assert.equal((await store.getWebhookRecovery(6)), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('legacy v5 recovery records restore the original GUID before inspecting distinct redelivery IDs', async () => {
  const now = Date.now()
  const originalDeliveredAt = new Date(now - 120_000).toISOString()
  const requestedAt = new Date(now - 60_000).toISOString()
  const nextAttemptAt = new Date(now - 1).toISOString()
  const guid = '6b989ba4-242f-11e5-81e1-c7b6966d2516'
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-legacy-guid-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  try {
    await store.recordWebhookRedeliveryRequested(77, {
      statusCode: 503, requestedAt, nextAttemptAt, requestDeliveryId: 77
    })
    await store.markWebhookRedeliveryAccepted(77, { nextAttemptAt })
    let getOriginalCalls = 0
    let redeliveryCalls = 0
    const github = {
      listFailedWebhookDeliveries: async () => ({ deliveries: [], nextCursor: null }),
      listWebhookDeliveries: async () => ({ deliveries: [{
        id: 78, guid, redelivery: true, status: 'OK', status_code: 200,
        delivered_at: new Date(now - 30_000).toISOString(),
        installation_id: installationId, repository_id: 1098293240
      }], nextCursor: null }),
      getWebhookDelivery: async id => {
        getOriginalCalls++
        assert.equal(id, 77)
        return {
          id: 77, guid, redelivery: false, status: 'Service Unavailable', status_code: 503,
          delivered_at: originalDeliveredAt, installation_id: installationId, repository_id: 1098293240
        }
      },
      redeliverWebhookDelivery: async () => { redeliveryCalls++; throw Error('no new redelivery expected') }
    }
    const result = await recoverFailedWebhookDeliveries({
      github, config: { repositoryId: 1098293240, installationId }, store,
      logger: { warn() {}, error() {} }, now: () => now
    })
    assert.equal(getOriginalCalls, 1, 'legacy records recover immutable GUID identity from the original delivery')
    assert.equal(redeliveryCalls, 0)
    assert.equal(result.recovered, 1)
    assert.equal(await store.wasWebhookDeliveryHandled(77), true)
    assert.equal(await store.getWebhookRecovery(77), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('startup reconciliation places every open main PR into exact-HEAD pending state', async () => {
  const prs = [pullRequest(17, shaA), pullRequest(18, shaB, 'closed'), { ...pullRequest(19, shaA), base: { ref: 'release' } }]
  const pending = []
  const github = {
    listOpenPullRequests: async () => prs,
    getPullRequest: async (_installation, number) => prs.find(pr => pr.number === number),
    createPendingStatus: async (_installation, input) => {
      pending.push(input)
      return { id: 900 + pending.length, sha: input.headSha, context: FRESHNESS_CONTEXT, state: 'pending' }
    }
  }
  const result = await reconcileOpenPullRequests({
    config: { appId, appSlug: 'dogruadres-pr-gate', installationId, repository: REPOSITORY, defaultBranch: 'main' },
    github, logger: { info() {} }
  })
  assert.deepEqual(result.map(item => item.pr), [17])
  assert.deepEqual(pending.map(item => item.headSha), [shaA])
  assert.equal(result[0].state, 'pending')
})

test('startup reconciliation retries when the PR head changes while pending is created', async () => {
  const current = pullRequest(17, shaB)
  const heads = [shaA, shaB]
  const pending = []
  const github = {
    listOpenPullRequests: async () => [current],
    getPullRequest: async () => ({ ...current, head: { sha: heads.shift() ?? shaB } }),
    createPendingStatus: async (_installation, input) => {
      pending.push(input.headSha)
      return { id: 990 + pending.length, sha: input.headSha, context: FRESHNESS_CONTEXT, state: 'pending' }
    }
  }
  const result = await reconcileOpenPullRequests({
    config: { appId, appSlug: 'dogruadres-pr-gate', installationId, repository: REPOSITORY, defaultBranch: 'main' },
    github, logger: { info() {}, warn() {} }
  })
  assert.deepEqual(pending, [shaA, shaB])
  assert.equal(result[0].head, shaB)
})

test('webhook service reads the current PR head instead of trusting an event snapshot', async () => {
  const pending = []
  const processed = new Set()
  const github = {
    getPullRequest: async () => pullRequest(17, shaB),
    createPendingStatus: async (_installation, input) => { pending.push(input); return { id: 200 + pending.length, head_sha: input.headSha, name: FRESHNESS_CONTEXT, status: 'in_progress', app: { id: appId } } },
    listPullRequestsForSha: async () => []
  }
  const store = { has: async id => processed.has(id), markProcessed: async id => processed.add(id), bumpPrGeneration: async () => 1 }
  const service = createWebhookService({ config: { appId, appSlug: 'dogruadres-pr-gate', installationId, repository: REPOSITORY, defaultBranch: 'main' }, github, deliveryStore: store, logger: { info() {}, warn() {} } })
  const payload = { repository: repoPayload, installation, action: 'created', issue: { number: 17, pull_request: { head: { sha: shaA } } } }
  const result = await service.handle({ event: 'issue_comment', deliveryId: delivery, payload })
  assert.equal(result.invalidated, 1)
  assert.equal(pending[0].headSha, shaB)
  assert.equal(processed.has(delivery), true)
  const duplicate = await service.handle({ event: 'issue_comment', deliveryId: delivery, payload })
  assert.equal(duplicate.duplicate, true)
  assert.equal(pending.length, 1)
})

test('webhook service retries when PR head moves during invalidation', async () => {
  const heads = [shaA, shaB, shaB, shaB]
  const pending = []
  const github = {
    getPullRequest: async () => pullRequest(17, heads.shift() ?? shaB),
    createPendingStatus: async (_installation, input) => { pending.push(input); return { id: 400 + pending.length, head_sha: input.headSha, name: FRESHNESS_CONTEXT, status: 'in_progress', app: { id: appId } } },
    listPullRequestsForSha: async () => []
  }
  const store = { has: async () => false, markProcessed: async () => {}, bumpPrGeneration: async () => 1 }
  const service = createWebhookService({ config: { appId, appSlug: 'dogruadres-pr-gate', installationId, repository: REPOSITORY, defaultBranch: 'main' }, github, deliveryStore: store, logger: { info() {}, warn() {} } })
  const payload = { repository: repoPayload, installation, action: 'submitted', pull_request: { number: 17 } }
  const result = await service.handle({ event: 'pull_request_review', deliveryId: '22345678-1234-4123-8123-123456789012', payload, allowLargeFanout: true })
  assert.equal(result.outcomes[0].headSha, shaB)
  assert.deepEqual(pending.map(item => item.headSha), [shaA, shaB])
})

test('wrong installation cannot invalidate PRs', async () => {
  const service = createWebhookService({
    config: { appId, appSlug: 'dogruadres-pr-gate', installationId, repository: REPOSITORY, defaultBranch: 'main' },
    github: {}, deliveryStore: { has: async () => false, markProcessed: async () => {} }, logger: { info() {}, warn() {} }
  })
  const payload = { repository: repoPayload, installation: { id: installationId + 1 }, action: 'created',
    issue: { number: 17, pull_request: {} } }
  await assert.rejects(() => service.handle({ event: 'issue_comment', deliveryId: '32345678-1234-4123-8123-123456789012', payload }), error => error.statusCode === 403)
})

test('trusted final preflight publishes success only for the current exact HEAD and generation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-preflight-success-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const baseSha = 'c'.repeat(40)
  const feedbackVersion = 'd'.repeat(64)
  const appSlug = 'dogruadres-pr-gate'
  const runId = 7001
  const runAttempt = 1
  const workflowPath = '.github/workflows/pr-feedback-preflight.yml'
  const displayTitle = 'PR Feedback Preflight #17 stage=check head=' + shaA + ' base=' + baseSha + ' feedback=' + feedbackVersion
  const runState = { status: 'in_progress', conclusion: null }
  const statuses = [{
    id: 800, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
    creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
  }]
  const pr = { ...pullRequest(17, shaA), base: { ref: 'main', sha: baseSha } }
  const published = []
  const github = {
    getWorkflowRun: async (_installation, id) => {
      assert.equal(id, runId)
      return {
        id, path: workflowPath + '@refs/heads/main', event: 'workflow_dispatch',
        head_branch: 'main', actor: { login: 'DenizOner' }, triggering_actor: { login: 'DenizOner' },
        display_title: displayTitle, status: runState.status, conclusion: runState.conclusion,
        run_attempt: runAttempt, run_started_at: new Date().toISOString(), created_at: new Date().toISOString()
      }
    },
    getPullRequest: async () => pr,
    getPullRequestFeedbackFingerprint: async () => ({ prNumber: 17, headSha: shaA, baseSha: baseSha, feedbackSourceFingerprint: 'f'.repeat(64) }),
    createPendingStatus: async (_installation, input) => {
      const status = {
        id: 700 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT, state: 'pending',
        creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listCommitStatuses: async () => [...statuses],
    createCommitStatus: async (_installation, input) => {
      const status = {
        id: 800 + published.length + 1, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: input.state, description: input.description,
        creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
      }
      statuses.push(status)
      published.push(status)
      return status
    }
  }
  try {
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'initial-pending' })
    const service = createWebhookService({
      config: { appId, appSlug, installationId, repository: REPOSITORY, defaultBranch: 'main' },
      github, deliveryStore: store, logger: { info() {}, warn() {} }
    })
    const started = await service.handle({
      event: 'workflow_run', deliveryId: '73345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'in_progress',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(started.preflight, 'started')
    assert.equal((await store.getGateRun(runId, runAttempt)).generation, 2)
    assert.equal((await store.getGateRun(runId, runAttempt)).stage, 'check')
    assert.equal((await store.getGateRun(runId, runAttempt)).sourceFingerprint, 'f'.repeat(64))

    runState.status = 'completed'
    runState.conclusion = 'success'
    const completed = await service.handle({
      event: 'workflow_run', deliveryId: '83345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'completed',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(completed.preflight, 'success')
    assert.equal(completed.headSha, shaA)
    assert.deepEqual(published.map(status => status.state), ['success'])
    assert.equal(statuses.at(-1).creator.login, appSlug + '[bot]')
    assert.equal(await store.getGateRun(runId, runAttempt), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('live feedback changes without a delivered webhook prevent final App freshness success', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-live-feedback-stale-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const baseSha = 'c'.repeat(40)
  const feedbackVersion = 'd'.repeat(64)
  const appSlug = 'dogruadres-pr-gate'
  const runId = 7010
  const runAttempt = 1
  const workflowPath = '.github/workflows/pr-feedback-preflight.yml'
  const displayTitle = 'PR Feedback Preflight #17 stage=check head=' + shaA + ' base=' + baseSha + ' feedback=' + feedbackVersion
  const runState = { status: 'in_progress', conclusion: null }
  const statuses = [{
    id: 1300, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
    creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
  }]
  const sources = [
    { prNumber: 17, headSha: shaA, baseSha, feedbackSourceFingerprint: 'f'.repeat(64) },
    { prNumber: 17, headSha: shaA, baseSha, feedbackSourceFingerprint: 'e'.repeat(64) }
  ]
  const successes = []
  const pending = []
  const pr = { ...pullRequest(17, shaA), base: { ref: 'main', sha: baseSha } }
  const github = {
    getWorkflowRun: async (_installation, id) => ({
      id, path: workflowPath + '@refs/heads/main', event: 'workflow_dispatch',
      head_branch: 'main', actor: { login: 'DenizOner' }, triggering_actor: { login: 'DenizOner' },
      display_title: displayTitle, status: runState.status, conclusion: runState.conclusion,
      run_attempt: runAttempt, run_started_at: new Date().toISOString(), created_at: new Date().toISOString()
    }),
    getPullRequest: async () => pr,
    getPullRequestFeedbackFingerprint: async () => {
      const value = sources.shift()
      assert.ok(value, 'feedback snapshot should be read at preflight start and finalization')
      return value
    },
    createPendingStatus: async (_installation, input) => {
      pending.push(input)
      const status = {
        id: 1300 + pending.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: 'pending', creator: { type: 'Bot', login: appSlug + '[bot]' },
        description: input.reason, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listCommitStatuses: async () => [...statuses],
    createCommitStatus: async (_installation, input) => {
      if (input.state === 'success') successes.push(input)
      const status = {
        id: 1400 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: input.state, creator: { type: 'Bot', login: appSlug + '[bot]' },
        description: input.description, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    }
  }
  try {
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'initial' })
    const service = createWebhookService({
      config: { appId, appSlug, installationId, repository: REPOSITORY, defaultBranch: 'main' },
      github, deliveryStore: store, logger: { info() {}, warn() {} }
    })
    await service.handle({
      event: 'workflow_run', deliveryId: '78345678-1234-4123-8123-123456789013',
      payload: {
        repository: repoPayload, installation, action: 'in_progress',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal((await store.getGateRun(runId, runAttempt)).sourceFingerprint, 'f'.repeat(64))
    assert.equal(sources.length, 1)

    // A new comment/review exists at GitHub, but its webhook is deliberately
    // delayed: generation and durable webhook queue remain unchanged.
    runState.status = 'completed'
    runState.conclusion = 'success'
    const result = await service.handle({
      event: 'workflow_run', deliveryId: '78345678-1234-4123-8123-123456789014',
      payload: {
        repository: repoPayload, installation, action: 'completed',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(result.ignored, true)
    assert.equal(result.reason, 'live_feedback_snapshot_changed_during_preflight')
    assert.deepEqual(successes, [])
    assert.equal(await store.currentPrGeneration(17), 3)
    assert.equal(statuses.at(-1).state, 'pending')
    assert.equal(await store.getGateRun(runId, runAttempt), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('successful preparatory preflight stages leave the freshness status pending for the final check', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-preflight-preparation-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const baseSha = 'c'.repeat(40)
  const feedbackVersion = 'd'.repeat(64)
  const appSlug = 'dogruadres-pr-gate'
  const runId = 7005
  const runAttempt = 1
  const workflowPath = '.github/workflows/pr-feedback-preflight.yml'
  const displayTitle = 'PR Feedback Preflight #17 stage=pre-review head=' + shaA + ' base=' + baseSha + ' feedback=' + feedbackVersion
  const runState = { status: 'in_progress', conclusion: null }
  const statuses = [{
    id: 1000, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
    creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
  }]
  const pendingInputs = []
  const pr = { ...pullRequest(17, shaA), base: { ref: 'main', sha: baseSha } }
  const github = {
    getWorkflowRun: async (_installation, id) => ({
      id, path: workflowPath + '@refs/heads/main', event: 'workflow_dispatch',
      head_branch: 'main', actor: { login: 'DenizOner' }, triggering_actor: { login: 'DenizOner' },
      display_title: displayTitle, status: runState.status, conclusion: runState.conclusion,
      run_attempt: runAttempt, run_started_at: new Date().toISOString(), created_at: new Date().toISOString()
    }),
    getPullRequest: async () => pr,
    getPullRequestFeedbackFingerprint: async () => ({ prNumber: 17, headSha: shaA, baseSha: baseSha, feedbackSourceFingerprint: 'f'.repeat(64) }),
    createPendingStatus: async (_installation, input) => {
      pendingInputs.push(input)
      const status = {
        id: 1000 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: 'pending', creator: { type: 'Bot', login: appSlug + '[bot]' },
        description: input.reason, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listCommitStatuses: async () => [...statuses],
    createCommitStatus: async (_installation, input) => {
      assert.notEqual(input.state, 'success', 'preparatory stages must never clear the merge barrier')
      const status = {
        id: 2000 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: input.state, creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    }
  }
  try {
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'initial-pending' })
    const service = createWebhookService({
      config: { appId, appSlug, installationId, repository: REPOSITORY, defaultBranch: 'main' },
      github, deliveryStore: store, logger: { info() {}, warn() {} }
    })
    const started = await service.handle({
      event: 'workflow_run', deliveryId: '76345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'in_progress',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(started.preflight, 'started')
    assert.equal(pendingInputs[0].reason, 'trusted_preflight_started_stage_pre-review_run_' + runId + '_attempt_' + runAttempt)
    assert.equal((await store.getGateRun(runId, runAttempt)).stage, 'pre-review')

    runState.status = 'completed'
    runState.conclusion = 'success'
    const completed = await service.handle({
      event: 'workflow_run', deliveryId: '77345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'completed',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(completed.preflight, 'stage_completed_pending')
    assert.equal(completed.stage, 'pre-review')
    assert.equal(statuses.at(-1).state, 'pending')
    assert.equal(await store.getGateRun(runId, runAttempt), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a newer webhook generation during final preflight keeps freshness pending and blocks stale success', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-preflight-stale-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const baseSha = 'c'.repeat(40)
  const feedbackVersion = 'd'.repeat(64)
  const appSlug = 'dogruadres-pr-gate'
  const runId = 7002
  const runAttempt = 1
  const workflowPath = '.github/workflows/pr-feedback-preflight.yml'
  const displayTitle = 'PR Feedback Preflight #17 stage=check head=' + shaA + ' base=' + baseSha + ' feedback=' + feedbackVersion
  const runState = { status: 'in_progress', conclusion: null }
  const statuses = [{
    id: 900, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
    creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
  }]
  const pr = { ...pullRequest(17, shaA), base: { ref: 'main', sha: baseSha } }
  const successStatuses = []
  const github = {
    getWorkflowRun: async (_installation, id) => ({
      id, path: workflowPath + '@refs/heads/main', event: 'workflow_dispatch',
      head_branch: 'main', actor: { login: 'DenizOner' }, triggering_actor: { login: 'DenizOner' },
      display_title: displayTitle, status: runState.status, conclusion: runState.conclusion,
      run_attempt: runAttempt, run_started_at: new Date().toISOString(), created_at: new Date().toISOString()
    }),
    getPullRequest: async () => pr,
    getPullRequestFeedbackFingerprint: async () => ({ prNumber: 17, headSha: shaA, baseSha, feedbackSourceFingerprint: 'f'.repeat(64) }),
    createPendingStatus: async (_installation, input) => {
      const status = {
        id: 900 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT, state: 'pending',
        creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listCommitStatuses: async () => [...statuses],
    createCommitStatus: async (_installation, input) => {
      if (input.state === 'success') successStatuses.push(input)
      const status = {
        id: 902 + successStatuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: input.state, creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listPullRequestsForSha: async () => []
  }
  try {
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'initial-pending' })
    const service = createWebhookService({
      config: { appId, appSlug, installationId, repository: REPOSITORY, defaultBranch: 'main' },
      github, deliveryStore: store, logger: { info() {}, warn() {} }
    })
    await service.handle({
      event: 'workflow_run', deliveryId: '93345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'in_progress',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })

    const invalidation = await service.handle({
      event: 'issue_comment', deliveryId: '94345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'created',
        issue: { number: 17, pull_request: {} }
      }
    })
    assert.equal(invalidation.invalidated, 1)
    assert.equal(await store.currentPrGeneration(17), 3)

    runState.status = 'completed'
    runState.conclusion = 'success'
    const completed = await service.handle({
      event: 'workflow_run', deliveryId: '95345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'completed',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(completed.ignored, true)
    assert.equal(completed.reason, 'newer_feedback_generation_superseded_preflight')
    assert.deepEqual(successStatuses, [])
    assert.equal(statuses.at(-1).state, 'pending')
    assert.equal(await store.getGateRun(runId, runAttempt), null)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('preflight freshness wait is a no-op until the App context is required by effective main branch rules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-wait-noop-'))
  const assessmentPath = join(dir, 'assessment.json')
  await writeFile(assessmentPath, JSON.stringify({ pr: 17, head: shaA, base: shaB }))
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    if (url.endsWith('/rules/branches/main'))
      return new Response(JSON.stringify([
        { type: 'required_status_checks', ruleset_source_type: 'Organization',
          parameters: { required_status_checks: [{ context: 'Other required check', integration_id: 15368 }] } }
      ]), { status: 200 })
    throw Error('Unexpected API request before freshness activation: ' + url)
  }
  try {
    const result = await waitForFreshnessStatus({
      env: {
        GH_TOKEN: 'test-token', GH_REPO: REPOSITORY, PR_NUMBER: '17',
        GITHUB_RUN_ID: '7001', GITHUB_RUN_ATTEMPT: '1', ASSESSMENT_PATH: assessmentPath
      },
      fetchImpl, logger: { info() {} }
    })
    assert.equal(result.required, false)
    assert.equal(result.ready, true)
    assert.equal(calls.length, 1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('preflight freshness wait requires the exact App publisher and this workflow run pending status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-wait-pending-'))
  const assessmentPath = join(dir, 'assessment.json')
  const baseSha = 'b'.repeat(40)
  const runId = 7002
  const attempt = 2
  const appSlug = 'dogruadres-pr-gate'
  await writeFile(assessmentPath, JSON.stringify({ pr: 17, head: shaA, base: baseSha }))
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    if (url.endsWith('/rules/branches/main'))
      return new Response(JSON.stringify([
        { type: 'required_status_checks', ruleset_source_type: 'Organization',
          ruleset_source: 'DenizOner', ruleset_id: 2,
          parameters: { required_status_checks: [{ context: FRESHNESS_CONTEXT, integration_id: appId }] } }
      ]), { status: 200 })
    if (url.endsWith('/pulls/17'))
      return new Response(JSON.stringify({ number: 17, state: 'open', head: { sha: shaA }, base: { ref: 'main', sha: baseSha } }), { status: 200 })
    if (url.endsWith('/commits/' + shaA + '/statuses?per_page=100')) {
      const count = calls.filter(value => value.endsWith('/commits/' + shaA + '/statuses?per_page=100')).length
      const statuses = count === 1 ? [] : [{
        id: 800, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
        description: 'Reassessment required: trusted_final_preflight_started_run_' + runId + '_attempt_' + attempt + ' #17',
        creator: { type: 'Bot', login: appSlug + '[bot]' }, updated_at: new Date().toISOString()
      }]
      return new Response(JSON.stringify(statuses), { status: 200 })
    }
    throw Error('Unexpected API request: ' + url)
  }
  let sleeps = 0
  try {
    const result = await waitForFreshnessStatus({
      env: {
        GH_TOKEN: 'test-token', GH_REPO: REPOSITORY, PR_NUMBER: '17',
        GITHUB_RUN_ID: String(runId), GITHUB_RUN_ATTEMPT: String(attempt),
        ASSESSMENT_PATH: assessmentPath, PR_GATE_APP_ID: String(appId), PR_GATE_APP_SLUG: appSlug
      },
      fetchImpl, pollMs: 1, timeoutMs: 100,
      sleepImpl: async () => { sleeps++ }, logger: { info() {} }
    })
    assert.equal(result.required, true)
    assert.equal(result.ready, true)
    assert.equal(result.statusId, 800)
    assert.equal(result.integrationId, appId)
    assert.equal(sleeps, 1)
    assert.equal(calls.filter(value => value.endsWith('/pulls/17')).length, 2, 'PR identity is re-read after the pending status is observed')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('preflight freshness wait rejects an active ruleset with a different App publisher', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-wait-wrong-publisher-'))
  const assessmentPath = join(dir, 'assessment.json')
  await writeFile(assessmentPath, JSON.stringify({ pr: 17, head: shaA, base: shaB }))
  const fetchImpl = async url => {
    if (url.endsWith('/rules/branches/main'))
      return new Response(JSON.stringify([
        { type: 'required_status_checks', ruleset_source_type: 'Repository',
          ruleset_id: 3,
          parameters: { required_status_checks: [{ context: FRESHNESS_CONTEXT, integration_id: appId + 1 }] } }
      ]), { status: 200 })
    throw Error('No PR read is allowed after a publisher mismatch')
  }
  try {
    await assert.rejects(() => waitForFreshnessStatus({
      env: {
        GH_TOKEN: 'test-token', GH_REPO: REPOSITORY, PR_NUMBER: '17',
        GITHUB_RUN_ID: '7003', GITHUB_RUN_ATTEMPT: '1', ASSESSMENT_PATH: assessmentPath,
        PR_GATE_APP_ID: String(appId), PR_GATE_APP_SLUG: 'dogruadres-pr-gate'
      },
      fetchImpl, logger: { info() {} }
    }), /does not match the active ruleset expected publisher/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('preflight freshness wait times out when the latest status belongs to another run or bot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-wait-timeout-'))
  const assessmentPath = join(dir, 'assessment.json')
  const baseSha = 'b'.repeat(40)
  await writeFile(assessmentPath, JSON.stringify({ pr: 17, head: shaA, base: baseSha }))
  const fetchImpl = async url => {
    if (url.endsWith('/rules/branches/main'))
      return new Response(JSON.stringify([
        { type: 'required_status_checks', ruleset_source_type: 'Repository',
          ruleset_id: 4,
          parameters: { required_status_checks: [{ context: FRESHNESS_CONTEXT, integration_id: appId }] } }
      ]), { status: 200 })
    if (url.endsWith('/pulls/17'))
      return new Response(JSON.stringify({ number: 17, state: 'open', head: { sha: shaA }, base: { ref: 'main', sha: baseSha } }), { status: 200 })
    if (url.endsWith('/commits/' + shaA + '/statuses?per_page=100'))
      return new Response(JSON.stringify([{
        id: 801, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
        description: 'Reassessment required: trusted_final_preflight_started_run_OLD_attempt_1 #17',
        creator: { type: 'Bot', login: 'another-app[bot]' }, updated_at: new Date().toISOString()
      }]), { status: 200 })
    throw Error('Unexpected API request: ' + url)
  }
  let clock = 1000
  try {
    await assert.rejects(() => waitForFreshnessStatus({
      env: {
        GH_TOKEN: 'test-token', GH_REPO: REPOSITORY, PR_NUMBER: '17',
        GITHUB_RUN_ID: '7004', GITHUB_RUN_ATTEMPT: '1', ASSESSMENT_PATH: assessmentPath,
        PR_GATE_APP_ID: String(appId), PR_GATE_APP_SLUG: 'dogruadres-pr-gate'
      },
      fetchImpl, now: () => clock, pollMs: 5, timeoutMs: 10,
      sleepImpl: async ms => { clock += ms }, logger: { info() {} }
    }), /Timed out waiting for the exact App-issued pending freshness status/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('final preflight workflow pins trusted source and waits for App freshness before the read-only gate', async () => {
  const workflow = await readFile('.github/workflows/pr-feedback-preflight.yml', 'utf8')
  const checkoutAt = workflow.indexOf('Checkout trusted default-branch gate code')
  const verifyAt = workflow.indexOf('Verify trusted gate checkout matches workflow source')
  const waitAt = workflow.indexOf("Wait for this run's exact App freshness status when required")
  const gateAt = workflow.indexOf('Execute read-only gate against live GitHub state')
  assert.ok(checkoutAt >= 0 && verifyAt > checkoutAt && waitAt > verifyAt && gateAt > waitAt)
  assert.ok(workflow.slice(checkoutAt, verifyAt).includes('ref: ${{ github.workflow_sha }}'))
  assert.match(workflow.slice(verifyAt, waitAt), /git rev-parse HEAD/)
  assert.match(workflow.slice(verifyAt, waitAt), /EXPECTED_WORKFLOW_SHA/)
  assert.match(workflow.slice(waitAt, gateAt), /PR_GATE_APP_ID/)
  assert.match(workflow.slice(waitAt, gateAt), /PR_GATE_APP_SLUG/)
  assert.match(workflow.slice(waitAt, gateAt), /GITHUB_RUN_ID/)
  assert.match(workflow.slice(waitAt, gateAt), /GITHUB_RUN_ATTEMPT/)
  assert.match(workflow.slice(gateAt), /PR_GATE_APP_ID/)
  assert.match(workflow.slice(gateAt), /PR_GATE_APP_SLUG/)
})

test('a durably queued feedback webhook blocks final success before its worker processes the event', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'da-pr-gate-queued-invalidation-'))
  const store = new DeliveryStore(join(dir, 'deliveries.json'))
  const baseSha = 'c'.repeat(40)
  const feedbackVersion = 'd'.repeat(64)
  const appSlug = 'dogruadres-pr-gate'
  const runId = 7006
  const runAttempt = 1
  const workflowPath = '.github/workflows/pr-feedback-preflight.yml'
  const displayTitle = 'PR Feedback Preflight #17 stage=check head=' + shaA + ' base=' + baseSha + ' feedback=' + feedbackVersion
  const runState = { status: 'in_progress', conclusion: null }
  const statuses = [{
    id: 1100, sha: shaA, context: FRESHNESS_CONTEXT, state: 'pending',
    creator: { type: 'Bot', login: appSlug + '[bot]' }, created_at: new Date().toISOString()
  }]
  const successes = []
  const pr = { ...pullRequest(17, shaA), base: { ref: 'main', sha: baseSha } }
  const github = {
    getWorkflowRun: async (_installation, id) => ({
      id, path: workflowPath + '@refs/heads/main', event: 'workflow_dispatch',
      head_branch: 'main', actor: { login: 'DenizOner' }, triggering_actor: { login: 'DenizOner' },
      display_title: displayTitle, status: runState.status, conclusion: runState.conclusion,
      run_attempt: runAttempt, run_started_at: new Date().toISOString(), created_at: new Date().toISOString()
    }),
    getPullRequest: async () => pr,
    getPullRequestFeedbackFingerprint: async () => ({
      prNumber: 17, headSha: shaA, baseSha,
      feedbackSourceFingerprint: 'f'.repeat(64)
    }),
    createPendingStatus: async (_installation, input) => {
      const status = {
        id: 1100 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: 'pending', creator: { type: 'Bot', login: appSlug + '[bot]' },
        description: input.reason, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    },
    listCommitStatuses: async () => [...statuses],
    createCommitStatus: async (_installation, input) => {
      if (input.state === 'success') successes.push(input)
      const status = {
        id: 1200 + statuses.length, sha: input.headSha, context: FRESHNESS_CONTEXT,
        state: input.state, creator: { type: 'Bot', login: appSlug + '[bot]' },
        description: input.description, created_at: new Date().toISOString()
      }
      statuses.push(status)
      return status
    }
  }
  try {
    await store.bumpPrGeneration({ prNumber: 17, headSha: shaA, deliveryId: 'initial' })
    const service = createWebhookService({
      config: { appId, appSlug, installationId, repository: REPOSITORY, defaultBranch: 'main' },
      github, deliveryStore: store, logger: { info() {}, warn() {} }
    })
    await service.handle({
      event: 'workflow_run', deliveryId: '78345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'in_progress',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    await store.enqueue({
      deliveryId: '79345678-1234-4123-8123-123456789012',
      event: 'issue_comment',
      payload: {
        repository: repoPayload, installation, action: 'created',
        issue: { number: 17, pull_request: {} }
      }
    })
    runState.status = 'completed'
    runState.conclusion = 'success'
    const result = await service.handle({
      event: 'workflow_run', deliveryId: '80345678-1234-4123-8123-123456789012',
      payload: {
        repository: repoPayload, installation, action: 'completed',
        workflow: { name: 'PR Feedback Preflight', path: workflowPath },
        workflow_run: { id: runId, run_attempt: runAttempt, head_sha: shaA }
      }
    })
    assert.equal(result.ignored, true)
    assert.equal(result.reason, 'queued_webhook_event_superseded_preflight')
    assert.equal(result.deliveryId, '79345678-1234-4123-8123-123456789012')
    assert.deepEqual(successes, [])
    assert.equal(statuses.at(-1).state, 'pending')
    assert.equal((await store.pending()).length, 1, 'the queued feedback event remains durable for the worker')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('delivery worker retries failures without dropping the durable queue item', async () => {
  const job = { deliveryId: '42345678-1234-4123-8123-123456789012', event: 'issue_comment', payload: { repository: repoPayload } }
  let queued = [job]
  let attempts = 0
  let resolveSuccess
  const success = new Promise(resolve => { resolveSuccess = resolve })
  const store = { pending: async () => queued }
  const service = { handle: async () => {
    attempts++
    if (attempts === 1) throw Error('temporary GitHub API outage')
    queued = []
    resolveSuccess()
  } }
  const worker = startDeliveryWorker({ store, service, pollMs: 5, baseDelayMs: 5, maxDelayMs: 20, logger: { error() {} } })
  try {
    await Promise.race([success, new Promise((_, reject) => setTimeout(() => reject(Error('worker retry timed out')), 1000))])
    assert.equal(attempts, 2)
    assert.deepEqual(queued, [])
  } finally {
    worker.stop()
    await worker.done
  }
})

test('delivery worker processes later events while one earlier delivery is backing off', async () => {
  const first = { deliveryId: '72345678-1234-4123-8123-123456789012', event: 'issue_comment', payload: { repository: repoPayload } }
  const second = { deliveryId: '82345678-1234-4123-8123-123456789012', event: 'pull_request_review', payload: { repository: repoPayload } }
  let queued = [first, second]
  let firstAttempts = 0
  let resolveSecond
  const secondProcessed = new Promise(resolve => { resolveSecond = resolve })
  const store = { pending: async (_limit, excluded = []) => queued.filter(job => !excluded.includes(job.deliveryId)) }
  const service = { handle: async ({ deliveryId }) => {
    if (deliveryId === first.deliveryId) {
      firstAttempts++
      throw Error('first delivery API outage')
    }
    queued = queued.filter(job => job.deliveryId !== deliveryId)
    resolveSecond()
  } }
  const worker = startDeliveryWorker({ store, service, pollMs: 5, baseDelayMs: 100, maxDelayMs: 100, logger: { error() {} } })
  try {
    await Promise.race([secondProcessed, new Promise((_, reject) => setTimeout(() => reject(Error('later delivery starved')), 1000))])
    assert.equal(firstAttempts, 1)
    assert.deepEqual(queued.map(job => job.deliveryId), [first.deliveryId])
  } finally {
    worker.stop()
    await worker.done
  }
})

test('HTTP webhook endpoint acknowledges durable work and leaves transient App API errors for the worker', async t => {
  const deliveries = []
  const deliveryStore = { enqueue: async input => { deliveries.push(input); return { duplicate: false, queued: true } } }
  const service = { handle: async () => { throw Error('temporary GitHub API outage') } }
  const config = { webhookSecret: secret, repository: REPOSITORY, installationId }
  const server = createWebhookServer({ config, deliveryStore, service, logger: { warn() {}, error() {} } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port + '/webhooks/github'
  const raw = Buffer.from(JSON.stringify({ repository: repoPayload, installation, action: 'created', issue: { number: 17, pull_request: {} }, comment: { body: 'do not persist this body' } }))
  const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment',
    'x-github-delivery': 'a2345678-1234-4123-8123-123456789012', 'x-hub-signature-256': signature }, body: raw })
  assert.equal(deliveries.length, 1, 'payload is persisted before invoking the worker path')
  assert.equal(response.status, 202, 'a durable delivery is not reported as failed for automatic GitHub redelivery')
  assert.equal((await response.json()).deferred, true)
})

test('HTTP webhook endpoint rejects invalid signatures and durably enqueues before acknowledging', async t => {
  const delivered = []
  const deliveryStore = { enqueue: async input => { delivered.push(input); return { duplicate: false, queued: true } } }
  const config = { webhookSecret: secret, repository: REPOSITORY, installationId }
  let invalidated = false
  let serviceCalls = 0
  const serviceErrors = []
  const service = { handle: async input => {
    serviceCalls++
    assert.equal(delivered.length, 1, 'the event must be durable before processing')
    assert.equal(input.deliveryId, delivery)
    assert.equal(input.event, 'issue_comment')
    invalidated = true
    return { invalidated: 1 }
  } }
  const server = createWebhookServer({ config, deliveryStore, service, logger: {
    warn() {},
    error(message, metadata) { serviceErrors.push({ message, metadata }) }
  } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const address = server.address()
  const url = 'http://127.0.0.1:' + address.port + '/webhooks/github'
  const raw = Buffer.from(JSON.stringify({ repository: repoPayload, installation, action: 'created', issue: { number: 17, pull_request: {} } }))
  const bad = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment',
    'x-github-delivery': delivery, 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, body: raw })
  assert.equal(bad.status, 401)
  assert.equal(delivered.length, 0)
  const wrongInstallationPayload = Buffer.from(JSON.stringify({ repository: repoPayload, installation: { id: installationId + 1 }, action: 'created' }))
  const wrongInstallationSignature = 'sha256=' + createHmac('sha256', secret).update(wrongInstallationPayload).digest('hex')
  const wrongInstallation = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment',
    'x-github-delivery': '92345678-1234-4123-8123-123456789012', 'x-hub-signature-256': wrongInstallationSignature }, body: wrongInstallationPayload })
  assert.equal(wrongInstallation.status, 403)
  assert.equal(delivered.length, 0, 'wrong installation must be rejected before durable enqueue')
  const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  const good = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment',
    'x-github-delivery': delivery, 'x-hub-signature-256': signature }, body: raw })
  assert.equal(good.status, 202)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].deliveryId, delivery)
  assert.equal(delivered[0].event, 'issue_comment')
  assert.equal('comment' in delivered[0].payload, false, 'raw comment body is not retained in the durable queue')
  assert.deepEqual(delivered[0].payload.issue, { number: 17, pull_request: {} })
  assert.equal(serviceCalls, 1, 'the durable delivery must reach the invalidation service; errors: ' + JSON.stringify(serviceErrors))
  assert.equal(invalidated, true, 'the pending invalidation must finish before HTTP 202 is returned')
  assert.equal((await good.json()).invalidated, true)
})

diagnosticTest('PR Gate App ignores only genuine orchestrator status/task comments', (t) => {
  reportTestContext(t, {
    initialState: { suite:'pr-gate-app', evaluator:'webhook routing control-comment trust boundary', externalServices:false },
    inputData: { scenario:'exact GitHub Actions control comments must not invalidate freshness; copied markers from humans or other bots remain feedback' },
    intermediateGateResults: [],
    expected: { assertionOutcome:'PASS' },
    actual: { status:'RUNNING' }
  })
  const base = { repository:repoPayload, installation }
  const requestMeta = { schema:QUALITY_REQUEST_SCHEMA, stage:'review', pr:17,
    head:'a'.repeat(40), base:'b'.repeat(40), requestKey:'c'.repeat(64),
    attempt:1, issuedAt:'2026-12-29T12:00:00.000Z' }
  const genuineUser = { login:GITHUB_ACTIONS_BOT_LOGIN, type:'Bot', id:GITHUB_ACTIONS_BOT_ID }
  const statusControl = routeWebhook({ event:'issue_comment', payload:{
    ...base, action:'created', issue:{number:17,pull_request:{}},
    comment:{user:genuineUser,body:QUALITY_STATUS_MARKER + '\n<!-- da-pr-quality-state:v1 {} -->'}
  }, appId })
  assert.equal(statusControl.ignored,true)
  const taskControl = routeWebhook({ event:'issue_comment', payload:{
    ...base, action:'created', issue:{number:17,pull_request:{}},
    comment:{user:genuineUser,body:'@codex review\n' + QUALITY_REQUEST_MARKER + JSON.stringify(requestMeta) + ' -->'}
  }, appId })
  assert.equal(taskControl.ignored,true)
  const humanCopy = routeWebhook({ event:'issue_comment', payload:{
    ...base, action:'created', issue:{number:17,pull_request:{}},
    comment:{user:{login:'deniz',type:'User',id:1},body:QUALITY_STATUS_MARKER}
  }, appId })
  assert.equal(humanCopy.ignored,false)
  assert.deepEqual(humanCopy.prNumbers,[17])
  const foreignBotCopy = routeWebhook({ event:'issue_comment', payload:{
    ...base, action:'created', issue:{number:17,pull_request:{}},
    comment:{user:{login:'other-app[bot]',type:'Bot',id:1234},
      body:QUALITY_REQUEST_MARKER + JSON.stringify(requestMeta) + ' -->'}
  }, appId })
  assert.equal(foreignBotCopy.ignored,false)
  assert.deepEqual(foreignBotCopy.prNumbers,[17])
})
