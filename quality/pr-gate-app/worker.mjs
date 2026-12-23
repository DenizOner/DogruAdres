import { setTimeout as delay } from 'node:timers/promises'

export function startDeliveryWorker({ store, service, logger = console, pollMs = 500, baseDelayMs = 1000, maxDelayMs = 60000 }) {
  if (!store || typeof store.pending !== 'function' || !service || typeof service.handle !== 'function')
    throw Error('Delivery worker requires a persistent store and webhook service')
  let stopping = false
  const retryAt = new Map()
  const attempts = new Map()

  const done = (async () => {
    while (!stopping) {
      let jobs
      try {
        jobs = await store.pending(100, [...retryAt.keys()])
      } catch (error) {
        logger.error?.('PR Gate worker could not read its durable queue', { message: String(error.message ?? 'unknown').slice(0, 300) })
        await delay(pollMs)
        continue
      }

      let attempted = false
      for (const job of jobs) {
        if (stopping) break
        if ((retryAt.get(job.deliveryId) ?? 0) > Date.now()) continue
        attempted = true
        try {
          await service.handle({ event: job.event, deliveryId: job.deliveryId, payload: job.payload, allowLargeFanout: true })
          retryAt.delete(job.deliveryId)
          attempts.delete(job.deliveryId)
        } catch (error) {
          const count = (attempts.get(job.deliveryId) ?? 0) + 1
          attempts.set(job.deliveryId, count)
          const wait = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.min(count - 1, 10)))
          retryAt.set(job.deliveryId, Date.now() + wait)
          logger.error?.('PR Gate webhook job failed; durable job retained for retry', {
            event: job.event,
            deliveryId: job.deliveryId,
            attempt: count,
            retryInMs: wait,
            message: String(error.message ?? 'unknown').slice(0, 300)
          })
        }
      }
      if (!attempted || jobs.length === 0) await delay(pollMs)
    }
  })()

  return {
    stop() { stopping = true },
    done
  }
}
