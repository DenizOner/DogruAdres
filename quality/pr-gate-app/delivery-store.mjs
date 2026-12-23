import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

const STORE_SCHEMA = 'PR-GATE-DELIVERIES-v5'
const LEGACY_SCHEMAS = new Set([
  'PR-GATE-DELIVERIES-v1', 'PR-GATE-DELIVERIES-v2', 'PR-GATE-DELIVERIES-v3', 'PR-GATE-DELIVERIES-v4'
])
const MAX_PENDING_DELIVERIES = 20000
const MAX_QUEUE_BYTES = 128 * 1024 * 1024
const SHA40 = /^[a-f0-9]{40}$/
const SHA64 = /^[a-f0-9]{64}$/
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))

function validateRecoveryRecord(record) {
  return record && Number.isSafeInteger(record.id) && record.id > 0 &&
    Number.isSafeInteger(record.attempts) && record.attempts >= (record.state === 'manual_required' ? 0 : 1) && record.attempts <= 3 &&
    validTime(record.requestedAt) && validTime(record.nextAttemptAt) &&
    Number.isInteger(record.lastStatusCode) && ['redelivery_submitting', 'redelivery_requested', 'manual_required'].includes(record.state) &&
    (record.guid === undefined || (typeof record.guid === 'string' && /^[0-9a-f-]{36}$/i.test(record.guid))) &&
    (record.originalDeliveredAt === undefined || validTime(record.originalDeliveredAt)) &&
    (record.requestDeliveryId === undefined || (Number.isSafeInteger(record.requestDeliveryId) && record.requestDeliveryId > 0))
}

function validateGateRun(record, requireSourceFingerprint = false) {
  return record && Number.isSafeInteger(record.runId) && record.runId > 0 &&
    Number.isSafeInteger(record.runAttempt) && record.runAttempt > 0 &&
    Number.isSafeInteger(record.prNumber) && record.prNumber > 0 &&
    SHA40.test(record.headSha ?? '') && SHA40.test(record.baseSha ?? '') &&
    SHA64.test(record.feedbackVersion ?? '') &&
    (requireSourceFingerprint ? SHA64.test(record.sourceFingerprint ?? '') :
      (record.sourceFingerprint === undefined || SHA64.test(record.sourceFingerprint))) &&
    Number.isSafeInteger(record.generation) && record.generation >= 0 &&
    validTime(record.startedAt) &&
    (record.stage === undefined || ['pre-review', 'pre-ready', 'pre-ci', 'check'].includes(record.stage))
}

export class DeliveryStore {
  constructor(filePath, maxEntries = 20000) {
    if (typeof filePath !== 'string' || !filePath) throw Error('Delivery store path is required')
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 100) throw Error('Delivery store capacity is invalid')
    this.filePath = filePath
    this.maxEntries = maxEntries
    this.ids = new Set()
    this.queue = []
    this.handledWebhookDeliveryIds = new Set()
    this.webhookRecoveries = new Map()
    this.prGenerations = new Map()
    this.gateRuns = new Map()
    this.initialReconciliation = null
    this.loaded = false
    this.writeQueue = Promise.resolve()
  }

  serialize(task) {
    const next = this.writeQueue.then(task)
    this.writeQueue = next.catch(() => {})
    return next
  }

  async load() {
    if (this.loaded) return
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 })
    let raw
    try { raw = await readFile(this.filePath, 'utf8') }
    catch (error) {
      if (error.code === 'ENOENT') { this.loaded = true; return }
      throw error
    }
    let parsed
    try { parsed = JSON.parse(raw) }
    catch { throw Error('Webhook delivery store is corrupt; refusing to reset deduplication history') }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.ids) ||
        parsed.ids.some(id => typeof id !== 'string' || !id)) {
      throw Error('Webhook delivery store has an unsupported or invalid schema')
    }
    if (LEGACY_SCHEMAS.has(parsed.schema) || parsed.schema === STORE_SCHEMA) {
      const queue = parsed.schema === 'PR-GATE-DELIVERIES-v1' ? [] : parsed.queue
      if (!Array.isArray(queue) || queue.some(job => !job || typeof job.deliveryId !== 'string' ||
          typeof job.event !== 'string' || !job.payload || typeof job.payload !== 'object' || Array.isArray(job.payload))) {
        throw Error('Webhook delivery queue contains a malformed job; refusing to discard it')
      }
      if (queue.length > MAX_PENDING_DELIVERIES)
        throw Error('Webhook delivery queue exceeds its safety limit; refusing to discard pending deliveries')
      this.ids = new Set(parsed.ids.slice(-this.maxEntries))
      this.queue = queue
      if (this.queue.some(job => this.ids.has(job.deliveryId)))
        throw Error('Webhook delivery store has an ID present in both processed and pending sets')

      if (['PR-GATE-DELIVERIES-v3', 'PR-GATE-DELIVERIES-v4', STORE_SCHEMA].includes(parsed.schema)) {
        if (!Array.isArray(parsed.handledWebhookDeliveryIds) ||
            parsed.handledWebhookDeliveryIds.some(id => !Number.isSafeInteger(id) || id < 1))
          throw Error('Webhook recovery ledger is malformed; refusing to repeat or forget recovery decisions')
        this.handledWebhookDeliveryIds = new Set(parsed.handledWebhookDeliveryIds.slice(-this.maxEntries))
      }

      if (parsed.schema === 'PR-GATE-DELIVERIES-v4' || parsed.schema === STORE_SCHEMA) {
        if (!Array.isArray(parsed.webhookRecoveries) || parsed.webhookRecoveries.some(record => !validateRecoveryRecord(record)))
          throw Error('Webhook redelivery state is malformed; refusing to forget an accepted redelivery')
        if (!Array.isArray(parsed.prGenerations) || parsed.prGenerations.some(item =>
          !item || !Number.isSafeInteger(item.prNumber) || item.prNumber < 1 ||
          !Number.isSafeInteger(item.generation) || item.generation < 0 ||
          !SHA40.test(item.headSha ?? '') || (item.lastDeliveryId !== null && typeof item.lastDeliveryId !== 'string'))) {
          throw Error('PR invalidation generation ledger is malformed')
        }
        if (!Array.isArray(parsed.gateRuns) || parsed.gateRuns.some(record =>
            !validateGateRun(record, parsed.schema === STORE_SCHEMA)))
          throw Error('Preflight run ledger is malformed; refusing to lose generation bindings')
        if (parsed.initialReconciliation !== null && parsed.initialReconciliation !== undefined &&
            (!Number.isSafeInteger(parsed.initialReconciliation.repositoryId) || parsed.initialReconciliation.repositoryId < 1 ||
             !Number.isSafeInteger(parsed.initialReconciliation.installationId) || parsed.initialReconciliation.installationId < 1 ||
             !validTime(parsed.initialReconciliation.completedAt))) {
          throw Error('Initial reconciliation marker is malformed')
        }
        this.webhookRecoveries = new Map(parsed.webhookRecoveries.map(record => [record.id, structuredClone(record)]))
        this.prGenerations = new Map(parsed.prGenerations.map(item => [item.prNumber, structuredClone(item)]))
        this.gateRuns = new Map(parsed.gateRuns.filter(record => record.sourceFingerprint).map(record => [record.runId + ':' + record.runAttempt, structuredClone(record)]))
        this.initialReconciliation = parsed.initialReconciliation ?? null
      }
    } else {
      throw Error('Webhook delivery store has an unsupported or invalid schema')
    }
    this.loaded = true
  }

  async persist({
    ids = this.ids, queue = this.queue, handledWebhookDeliveryIds = this.handledWebhookDeliveryIds,
    webhookRecoveries = this.webhookRecoveries, prGenerations = this.prGenerations,
    gateRuns = this.gateRuns, initialReconciliation = this.initialReconciliation
  } = {}) {
    const body = JSON.stringify({
      schema: STORE_SCHEMA,
      ids: [...ids],
      queue,
      handledWebhookDeliveryIds: [...handledWebhookDeliveryIds],
      webhookRecoveries: [...webhookRecoveries.values()],
      prGenerations: [...prGenerations.values()],
      gateRuns: [...gateRuns.values()],
      initialReconciliation
    })
    if (Buffer.byteLength(body, 'utf8') > MAX_QUEUE_BYTES) throw Error('Webhook delivery queue capacity exceeded')
    const temp = this.filePath + '.tmp-' + process.pid + '-' + randomUUID()
    try {
      await writeFile(temp, body + '\n', { mode: 0o600, flag: 'wx' })
      await rename(temp, this.filePath)
    } finally {
      await rm(temp, { force: true }).catch(() => {})
    }
  }

  async has(id) {
    await this.load()
    return this.ids.has(id)
  }

  async enqueue({ deliveryId, event, payload }) {
    if (typeof deliveryId !== 'string' || !deliveryId || typeof event !== 'string' || !event ||
        !payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw Error('Webhook delivery queue input is invalid')
    }
    await this.load()
    return this.serialize(async () => {
      if (this.ids.has(deliveryId) || this.queue.some(job => job.deliveryId === deliveryId)) {
        return { duplicate: true, queued: this.queue.some(job => job.deliveryId === deliveryId) }
      }
      if (this.queue.length >= MAX_PENDING_DELIVERIES) throw Error('Webhook delivery queue is full')
      const next = [...this.queue, { deliveryId, event, payload, queuedAt: new Date().toISOString() }]
      await this.persist({ queue: next })
      this.queue = next
      return { duplicate: false, queued: true }
    })
  }

  async pending(limit = 100, excludeDeliveryIds = []) {
    await this.load()
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || !Array.isArray(excludeDeliveryIds) ||
        excludeDeliveryIds.some(id => typeof id !== 'string')) throw Error('Webhook queue batch query is invalid')
    await this.writeQueue
    const excluded = new Set(excludeDeliveryIds)
    return this.queue.filter(job => !excluded.has(job.deliveryId)).slice(0, limit).map(job => structuredClone(job))
  }

  async wasWebhookDeliveryHandled(id) {
    await this.load()
    return this.handledWebhookDeliveryIds.has(id)
  }

  async getWebhookRecovery(id) {
    await this.load()
    const item = this.webhookRecoveries.get(id)
    return item ? structuredClone(item) : null
  }

  async setWebhookRecoveryIdentity(id, { guid, originalDeliveredAt }) {
    if (!Number.isSafeInteger(id) || id < 1 ||
        typeof guid !== 'string' || !/^[0-9a-f-]{36}$/i.test(guid) ||
        !validTime(originalDeliveredAt)) throw Error('Webhook recovery identity is invalid')
    await this.load()
    return this.serialize(async () => {
      const previous = this.webhookRecoveries.get(id)
      if (!previous) throw Error('Webhook recovery record does not exist')
      if (previous.guid && (previous.guid !== guid || previous.originalDeliveredAt !== originalDeliveredAt))
        throw Error('Webhook recovery GUID identity cannot be changed')
      const record = { ...previous, guid, originalDeliveredAt }
      if (!validateRecoveryRecord(record)) throw Error('Webhook recovery identity record is invalid')
      const next = new Map(this.webhookRecoveries)
      next.set(id, record)
      await this.persist({ webhookRecoveries: next })
      this.webhookRecoveries = next
      return structuredClone(record)
    })
  }

  async listWebhookRecoveries() {
    await this.load()
    await this.writeQueue
    return [...this.webhookRecoveries.values()].map(item => structuredClone(item))
  }

  async recordWebhookRedeliveryRequested(id, { statusCode, requestedAt, nextAttemptAt, guid, originalDeliveredAt, requestDeliveryId = id }) {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(statusCode) ||
        !validTime(requestedAt) || !validTime(nextAttemptAt) ||
        !Number.isSafeInteger(requestDeliveryId) || requestDeliveryId < 1 ||
        (guid !== undefined && (typeof guid !== 'string' || !/^[0-9a-f-]{36}$/i.test(guid))) ||
        (originalDeliveredAt !== undefined && !validTime(originalDeliveredAt)))
      throw Error('Webhook redelivery request record is invalid')
    await this.load()
    return this.serialize(async () => {
      const previous = this.webhookRecoveries.get(id)
      const record = {
        id, guid: guid ?? previous?.guid,
        originalDeliveredAt: originalDeliveredAt ?? previous?.originalDeliveredAt,
        requestDeliveryId,
        attempts: (previous?.attempts ?? 0) + 1, requestedAt, nextAttemptAt,
        lastStatusCode: statusCode, state: 'redelivery_submitting'
      }
      if (!validateRecoveryRecord(record)) throw Error('Webhook redelivery attempt limit or record shape is invalid')
      const next = new Map(this.webhookRecoveries)
      next.set(id, record)
      await this.persist({ webhookRecoveries: next })
      this.webhookRecoveries = next
      return structuredClone(record)
    })
  }

  async deferWebhookRecoveryCheck(id, { nextAttemptAt, lastStatusCode }) {
    if (!Number.isSafeInteger(id) || id < 1 || !validTime(nextAttemptAt) || !Number.isInteger(lastStatusCode))
      throw Error('Webhook recovery poll schedule is invalid')
    await this.load()
    return this.serialize(async () => {
      const previous = this.webhookRecoveries.get(id)
      if (!previous || !['redelivery_submitting', 'redelivery_requested'].includes(previous.state)) return false
      const record = { ...previous, nextAttemptAt, lastStatusCode }
      const next = new Map(this.webhookRecoveries)
      next.set(id, record)
      await this.persist({ webhookRecoveries: next })
      this.webhookRecoveries = next
      return true
    })
  }

  async markWebhookRedeliveryAccepted(id, { nextAttemptAt }) {
    if (!Number.isSafeInteger(id) || id < 1 || !validTime(nextAttemptAt))
      throw Error('Webhook redelivery acceptance record is invalid')
    await this.load()
    return this.serialize(async () => {
      const previous = this.webhookRecoveries.get(id)
      if (!previous || previous.state !== 'redelivery_submitting')
        throw Error('Webhook redelivery acceptance has no matching submitted attempt')
      const record = { ...previous, state: 'redelivery_requested', nextAttemptAt }
      if (!validateRecoveryRecord(record)) throw Error('Webhook redelivery acceptance record is invalid')
      const next = new Map(this.webhookRecoveries)
      next.set(id, record)
      await this.persist({ webhookRecoveries: next })
      this.webhookRecoveries = next
      return structuredClone(record)
    })
  }

  async recordWebhookRecoveryManual(id, { statusCode, at, guid, originalDeliveredAt, requestDeliveryId }) {
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(statusCode) || !validTime(at) ||
        (guid !== undefined && (typeof guid !== 'string' || !/^[0-9a-f-]{36}$/i.test(guid))) ||
        (originalDeliveredAt !== undefined && !validTime(originalDeliveredAt)) ||
        (requestDeliveryId !== undefined && (!Number.isSafeInteger(requestDeliveryId) || requestDeliveryId < 1)))
      throw Error('Webhook manual recovery record is invalid')
    await this.load()
    return this.serialize(async () => {
      const previous = this.webhookRecoveries.get(id)
      const record = {
        ...previous, guid: guid ?? previous?.guid,
        originalDeliveredAt: originalDeliveredAt ?? previous?.originalDeliveredAt,
        requestDeliveryId: requestDeliveryId ?? previous?.requestDeliveryId,
        id, attempts: previous?.attempts ?? 0, requestedAt: previous?.requestedAt ?? at,
        nextAttemptAt: at, lastStatusCode: statusCode, state: 'manual_required'
      }
      if (!Number.isSafeInteger(record.attempts) || record.attempts < 0 || record.attempts > 3)
        throw Error('Webhook manual recovery attempt count is invalid')
      const next = new Map(this.webhookRecoveries)
      next.set(id, record)
      await this.persist({ webhookRecoveries: next })
      this.webhookRecoveries = next
    })
  }

  async markWebhookDeliveryHandled(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw Error('GitHub App webhook delivery ID must be a positive integer')
    await this.load()
    return this.serialize(async () => {
      if (this.handledWebhookDeliveryIds.has(id)) return
      const nextHandled = new Set([...this.handledWebhookDeliveryIds, id])
      while (nextHandled.size > this.maxEntries) nextHandled.delete(nextHandled.values().next().value)
      const nextRecovery = new Map(this.webhookRecoveries)
      nextRecovery.delete(id)
      await this.persist({ handledWebhookDeliveryIds: nextHandled, webhookRecoveries: nextRecovery })
      this.handledWebhookDeliveryIds = nextHandled
      this.webhookRecoveries = nextRecovery
    })
  }

  async currentPrGeneration(prNumber) {
    if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw Error('Invalid PR generation lookup')
    await this.load()
    return this.prGenerations.get(prNumber)?.generation ?? 0
  }

  async bumpPrGeneration({ prNumber, headSha, deliveryId }) {
    if (!Number.isSafeInteger(prNumber) || prNumber < 1 || !SHA40.test(headSha ?? '') ||
        (deliveryId !== null && typeof deliveryId !== 'string')) throw Error('Invalid PR generation update')
    await this.load()
    return this.serialize(async () => {
      const previous = this.prGenerations.get(prNumber)
      const record = {
        prNumber, headSha, generation: (previous?.generation ?? 0) + 1,
        lastDeliveryId: deliveryId ?? null, updatedAt: new Date().toISOString()
      }
      const next = new Map(this.prGenerations)
      next.set(prNumber, record)
      while (next.size > this.maxEntries) next.delete(next.keys().next().value)
      await this.persist({ prGenerations: next })
      this.prGenerations = next
      return record.generation
    })
  }

  async beginGateRun({ runId, runAttempt, prNumber, headSha, baseSha, feedbackVersion, sourceFingerprint, stage = 'check', startedAt }) {
    if (!Number.isSafeInteger(runId) || runId < 1 || !Number.isSafeInteger(runAttempt) || runAttempt < 1 ||
        !Number.isSafeInteger(prNumber) || prNumber < 1 || !SHA40.test(headSha ?? '') ||
        !SHA40.test(baseSha ?? '') || !SHA64.test(feedbackVersion ?? '') || !SHA64.test(sourceFingerprint ?? '') ||
        !['pre-review', 'pre-ready', 'pre-ci', 'check'].includes(stage) || !validTime(startedAt))
      throw Error('Invalid final preflight run identity')
    await this.load()
    return this.serialize(async () => {
      const key = runId + ':' + runAttempt
      const record = {
        runId, runAttempt, prNumber, headSha, baseSha, feedbackVersion, sourceFingerprint, stage,
        generation: this.prGenerations.get(prNumber)?.generation ?? 0,
        startedAt
      }
      const next = new Map(this.gateRuns)
      next.set(key, record)
      while (next.size > this.maxEntries) next.delete(next.keys().next().value)
      await this.persist({ gateRuns: next })
      this.gateRuns = next
      return structuredClone(record)
    })
  }

  async getGateRun(runId, runAttempt) {
    await this.load()
    const item = this.gateRuns.get(runId + ':' + runAttempt)
    return item ? structuredClone(item) : null
  }

  async markGateRunCompleted(runId, runAttempt) {
    await this.load()
    return this.serialize(async () => {
      const next = new Map(this.gateRuns)
      const removed = next.delete(runId + ':' + runAttempt)
      if (!removed) return false
      await this.persist({ gateRuns: next })
      this.gateRuns = next
      return true
    })
  }

  async getInitialReconciliation() {
    await this.load()
    return this.initialReconciliation ? structuredClone(this.initialReconciliation) : null
  }

  async markInitialReconciliationCompleted({ repositoryId, installationId, completedAt }) {
    if (!Number.isSafeInteger(repositoryId) || repositoryId < 1 ||
        !Number.isSafeInteger(installationId) || installationId < 1 || !validTime(completedAt))
      throw Error('Initial reconciliation marker is invalid')
    await this.load()
    return this.serialize(async () => {
      const marker = { repositoryId, installationId, completedAt }
      await this.persist({ initialReconciliation: marker })
      this.initialReconciliation = marker
      return structuredClone(marker)
    })
  }

  async markProcessed(id) {
    if (typeof id !== 'string' || !id) throw Error('Webhook delivery ID is required')
    await this.load()
    return this.serialize(async () => {
      const nextQueue = this.queue.filter(job => job.deliveryId !== id)
      if (this.ids.has(id) && nextQueue.length === this.queue.length) return
      const nextIds = new Set([...this.ids, id])
      while (nextIds.size > this.maxEntries) nextIds.delete(nextIds.values().next().value)
      await this.persist({ ids: nextIds, queue: nextQueue })
      this.ids = nextIds
      this.queue = nextQueue
    })
  }
}
