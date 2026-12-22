import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

const STORE_SCHEMA = 'PR-GATE-DELIVERIES-v3'
const LEGACY_SCHEMAS = new Set(['PR-GATE-DELIVERIES-v1', 'PR-GATE-DELIVERIES-v2'])
const MAX_PENDING_DELIVERIES = 20000
const MAX_QUEUE_BYTES = 128 * 1024 * 1024

export class DeliveryStore {
  constructor(filePath, maxEntries = 20000) {
    if (typeof filePath !== 'string' || !filePath) throw Error('Delivery store path is required')
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 100) throw Error('Delivery store capacity is invalid')
    this.filePath = filePath
    this.maxEntries = maxEntries
    this.ids = new Set()
    this.queue = []
    this.handledWebhookDeliveryIds = new Set()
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
    if (LEGACY_SCHEMAS.has(parsed.schema)) {
      this.ids = new Set(parsed.ids.slice(-this.maxEntries))
      this.queue = parsed.schema === 'PR-GATE-DELIVERIES-v2' && Array.isArray(parsed.queue) ? parsed.queue : []
      this.handledWebhookDeliveryIds = new Set()
    } else if (parsed.schema === STORE_SCHEMA && Array.isArray(parsed.queue)) {
      if (parsed.queue.some(job => !job || typeof job.deliveryId !== 'string' ||
          typeof job.event !== 'string' || !job.payload || typeof job.payload !== 'object' || Array.isArray(job.payload))) {
        throw Error('Webhook delivery queue contains a malformed job; refusing to discard it')
      }
      this.ids = new Set(parsed.ids.slice(-this.maxEntries))
      if (parsed.queue.length > MAX_PENDING_DELIVERIES) throw Error('Webhook delivery queue exceeds its safety limit; refusing to discard pending deliveries')
      this.queue = parsed.queue
      if (parsed.queue.some(job => this.ids.has(job.deliveryId))) {
        throw Error('Webhook delivery store has an ID present in both processed and pending sets')
      }
      if (!Array.isArray(parsed.handledWebhookDeliveryIds) ||
          parsed.handledWebhookDeliveryIds.some(id => !Number.isSafeInteger(id) || id < 1))
        throw Error('Webhook recovery ledger is malformed; refusing to repeat or forget recovery decisions')
      this.handledWebhookDeliveryIds = new Set(parsed.handledWebhookDeliveryIds.slice(-this.maxEntries))
    } else {
      throw Error('Webhook delivery store has an unsupported or invalid schema')
    }
    this.loaded = true
  }

  async persist(ids, queue, handledWebhookDeliveryIds = this.handledWebhookDeliveryIds) {
    const body = JSON.stringify({ schema: STORE_SCHEMA, ids: [...ids], queue, handledWebhookDeliveryIds: [...handledWebhookDeliveryIds] })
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
      await this.persist(this.ids, next, this.handledWebhookDeliveryIds)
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

  async markWebhookDeliveryHandled(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw Error('GitHub App webhook delivery ID must be a positive integer')
    await this.load()
    return this.serialize(async () => {
      if (this.handledWebhookDeliveryIds.has(id)) return
      const next = new Set([...this.handledWebhookDeliveryIds, id])
      while (next.size > this.maxEntries) next.delete(next.values().next().value)
      await this.persist(this.ids, this.queue, next)
      this.handledWebhookDeliveryIds = next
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
      await this.persist(nextIds, nextQueue, this.handledWebhookDeliveryIds)
      this.ids = nextIds
      this.queue = nextQueue
    })
  }
}
