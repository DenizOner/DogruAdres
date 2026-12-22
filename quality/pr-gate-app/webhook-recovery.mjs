const MAX_PAGES_PER_SCAN = 10
const MAX_REDELIVERIES_PER_SCAN = 20
const MAX_DELIVERY_AGE_MS = 3 * 24 * 60 * 60 * 1000

export function isTransientWebhookDeliveryFailure(delivery) {
  const code = Number(delivery?.status_code)
  if (code === 408 || code === 429 || code === 0 || (code >= 500 && code <= 599)) return true
  if (Number.isInteger(code) && code >= 400 && code <= 499) return false
  const status = String(delivery?.status ?? '')
  return /timed?\s*out|timeout|connection|network/i.test(status)
}

export function isDeliveryForInstallation(delivery, { repositoryId, installationId, now = Date.now() }) {
  if (!Number.isSafeInteger(repositoryId) || repositoryId < 1 ||
      !Number.isSafeInteger(installationId) || installationId < 1) return false
  if (delivery?.repository_id !== repositoryId || delivery?.installation_id !== installationId) return false
  if (!Number.isSafeInteger(delivery?.id) || delivery.id < 1) return false
  const deliveredAt = Date.parse(delivery.delivered_at)
  if (!Number.isFinite(deliveredAt) || deliveredAt > now + 60_000 ||
      now - deliveredAt > MAX_DELIVERY_AGE_MS) return false
  return true
}

export async function recoverFailedWebhookDeliveries({ github, config, store, logger = console, now = Date.now }) {
  if (!github || typeof github.listFailedWebhookDeliveries !== 'function' ||
      typeof github.redeliverWebhookDelivery !== 'function' || !store ||
      typeof store.wasWebhookDeliveryHandled !== 'function' ||
      typeof store.markWebhookDeliveryHandled !== 'function') {
    throw Error('Webhook recovery requires App JWT APIs and a persistent delivery recovery ledger')
  }
  const stats = { listed: 0, redelivered: 0, permanentFailures: 0, ignored: 0 }
  let cursor = null
  for (let page = 0; page < MAX_PAGES_PER_SCAN; page++) {
    const result = await github.listFailedWebhookDeliveries(cursor)
    if (!Array.isArray(result?.deliveries)) throw Error('Failed-delivery API returned an invalid page')
    stats.listed += result.deliveries.length
    for (const delivery of result.deliveries) {
      if (!isDeliveryForInstallation(delivery, {
        repositoryId: config.repositoryId, installationId: config.installationId, now: now()
      })) {
        stats.ignored++
        continue
      }
      if (await store.wasWebhookDeliveryHandled(delivery.id)) continue
      if (!isTransientWebhookDeliveryFailure(delivery)) {
        await store.markWebhookDeliveryHandled(delivery.id)
        stats.permanentFailures++
        logger.warn?.('PR Gate App will not automatically redeliver a permanent webhook failure', {
          deliveryId: delivery.id, statusCode: delivery.status_code, status: delivery.status
        })
        continue
      }
      if (stats.redelivered >= MAX_REDELIVERIES_PER_SCAN) {
        logger.warn?.('PR Gate App reached the per-scan webhook redelivery limit')
        return stats
      }
      await github.redeliverWebhookDelivery(delivery.id)
      await store.markWebhookDeliveryHandled(delivery.id)
      stats.redelivered++
      logger.warn?.('PR Gate App requested redelivery for a transient failed webhook', {
        deliveryId: delivery.id, statusCode: delivery.status_code, event: delivery.event
      })
    }
    cursor = result.nextCursor ?? null
    if (!cursor) return stats
  }
  if (cursor) throw Error('Failed webhook delivery scan exceeded its page limit; next scan will resume from the recent window')
  return stats
}

