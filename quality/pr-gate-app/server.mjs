import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { DeliveryStore } from './delivery-store.mjs'
import { createGitHubAppClient } from './github-app-client.mjs'
import { loadConfig } from './config.mjs'
import { MAX_WEBHOOK_BYTES, RELEVANT_EVENTS } from './constants.mjs'
import { readRawBody, verifyWebhookSignature } from './webhook-security.mjs'
import { createWebhookService } from './webhook-service.mjs'
import { minimizeWebhookPayload, validateWebhookInstallation } from './webhook-routing.mjs'
import { startDeliveryWorker } from './worker.mjs'
import { startWebhookRecoveryWorker } from './webhook-recovery-worker.mjs'
import { reconcileOpenPullRequests } from './reconcile.mjs'

function reply(response, status, body) {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  response.end(text)
}

export function createWebhookServer({ config, deliveryStore, service, logger = console }) {
  if (!config || !deliveryStore || typeof deliveryStore.enqueue !== 'function' || !service || typeof service.handle !== 'function')
    throw Error('PR Gate server requires validated config, durable delivery store and invalidation service')
  const server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      return reply(response, 200, { ok: true, service: 'dogruadres-pr-gate' })
    }
    if (request.method !== 'POST' || request.url !== '/webhooks/github') {
      return reply(response, 404, { error: 'not_found' })
    }
    let rawBody
    try { rawBody = await readRawBody(request, MAX_WEBHOOK_BYTES) }
    catch (error) { return reply(response, error.statusCode ?? 400, { error: 'invalid_payload_size' }) }

    const signature = request.headers['x-hub-signature-256']
    if (!verifyWebhookSignature(rawBody, signature, config.webhookSecret)) {
      logger.warn?.('PR Gate App rejected an invalid webhook signature')
      return reply(response, 401, { error: 'invalid_signature' })
    }
    const deliveryId = request.headers['x-github-delivery']
    const event = request.headers['x-github-event']
    if (typeof deliveryId !== 'string' || typeof event !== 'string')
      return reply(response, 400, { error: 'missing_delivery_headers' })
    let payload
    try { payload = JSON.parse(rawBody.toString('utf8')) }
    catch { return reply(response, 400, { error: 'invalid_json' }) }
    if (payload?.repository?.full_name !== config.repository) {
      return reply(response, 202, { accepted: true, ignored: true, reason: 'repository_mismatch' })
    }
    if (!validateWebhookInstallation(payload, config.installationId, config.repository)) {
      return reply(response, 403, { error: 'installation_mismatch' })
    }
    if (!RELEVANT_EVENTS.has(event)) return reply(response, 202, { accepted: true, ignored: true })
    let queued
    let minimalPayload
    try {
      minimalPayload = minimizeWebhookPayload(event, payload)
      queued = await deliveryStore.enqueue({ deliveryId, event, payload: minimalPayload })
    } catch (error) {
      logger.error?.('PR Gate App could not persist webhook delivery', { event, deliveryId, message: String(error.message ?? 'unknown').slice(0, 300) })
      return reply(response, 503, { error: 'webhook_persistence_failed' })
    }

    if (queued.duplicate && !queued.queued) {
      return reply(response, 202, { accepted: true, duplicate: true, queued: false, invalidated: false })
    }

    try {
      const outcome = await service.handle({ event, deliveryId, payload: minimalPayload })
      return reply(response, 202, {
        accepted: true, duplicate: queued.duplicate === true, queued: queued.queued === true,
        invalidated: Number(outcome?.invalidated ?? 0) > 0
      })
    } catch (error) {
      // The event is already durable. GitHub does not automatically redeliver
      // failed deliveries, so the local worker is the retry authority.
      logger.error?.('PR Gate App persisted delivery for asynchronous retry', {
        event, deliveryId, statusCode: error.statusCode ?? 500,
        message: String(error.message ?? 'unknown').slice(0, 300)
      })
      return reply(response, 202, { accepted: true, duplicate: queued.duplicate === true, queued: true, deferred: true })
    }
  })
  server.headersTimeout = 7000
  server.requestTimeout = 9000
  server.maxHeadersCount = 32
  return server
}

async function main() {
  const config = await loadConfig()
  const github = createGitHubAppClient({ appId: config.appId, privateKey: config.privateKey, apiBase: config.apiBase })
  const app = await github.verifyAppIdentity()
  if (app.id !== config.appId || typeof app.slug !== 'string' || !app.slug) throw Error('GitHub App identity verification failed')
  config.appSlug = app.slug
  await github.getInstallationToken(config.installationId, config.repository)
  const repository = await github.getRepository(config.installationId)
  config.repositoryId = repository.id
  const deliveryStore = new DeliveryStore(config.stateFile)
  await deliveryStore.load()
  const service = createWebhookService({ config, github, deliveryStore })
  const server = createWebhookServer({ config, deliveryStore, service })
  const reconciliation = await deliveryStore.getInitialReconciliation()
  const reconciliationMatches = reconciliation?.repositoryId === repository.id &&
    reconciliation?.installationId === config.installationId
  if (config.forceReconciliation || !reconciliationMatches) {
    const bootstrap = await reconcileOpenPullRequests({ config, github, store: deliveryStore })
    await deliveryStore.markInitialReconciliationCompleted({
      repositoryId: repository.id, installationId: config.installationId, completedAt: new Date().toISOString()
    })
    console.info('DogruAdres PR Gate initial reconciliation completed', {
      openPullRequests: bootstrap.length, forced: config.forceReconciliation
    })
  } else {
    console.info('DogruAdres PR Gate startup reconciliation skipped; persistent bootstrap marker is current')
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.host, resolve)
  })
  const worker = startDeliveryWorker({ store: deliveryStore, service })
  const recoveryWorker = startWebhookRecoveryWorker({ github, config, store: deliveryStore })
  console.info('DogruAdres PR Gate webhook service is listening', { host: config.host, port: config.port, appId: config.appId })
  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    worker.stop()
    recoveryWorker.stop()
    await new Promise(resolve => server.close(resolve))
    await Promise.all([worker.done, recoveryWorker.done])
  }
  process.once('SIGTERM', () => { void shutdown() })
  process.once('SIGINT', () => { void shutdown() })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('PR Gate App startup failed:', String(error.message ?? 'unknown').slice(0, 500))
    process.exitCode = 1
  })
}
