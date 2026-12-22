const MAX_PAGES_PER_SCAN = 10
const MAX_REDELIVERIES = 3
const MAX_REDELIVERIES_PER_SCAN = 20
const MAX_DELIVERY_AGE_MS = 3 * 24 * 60 * 60 * 1000
const REDELIVERY_POLL_MS = 60 * 1000

export function isTransientWebhookDeliveryFailure(delivery) {
  const code = Number(delivery?.status_code)
  if (code === 408 || code === 429 || code === 0 || (code >= 500 && code <= 599)) return true
  if (Number.isInteger(code) && code >= 400 && code <= 499) return false
  const status = String(delivery?.status ?? '')
  return /timed?\s*out|timeout|connection|network/i.test(status)
}

function deliveryAgeValid(delivery, now) {
  const deliveredAt = Date.parse(delivery?.delivered_at)
  return Number.isFinite(deliveredAt) && deliveredAt <= now + 60_000 && now - deliveredAt <= MAX_DELIVERY_AGE_MS
}

export function isDeliveryForInstallation(delivery, { repositoryId, installationId, now = Date.now() }) {
  if (!Number.isSafeInteger(repositoryId) || repositoryId < 1 ||
      !Number.isSafeInteger(installationId) || installationId < 1) return false
  if (delivery?.repository_id !== repositoryId || delivery?.installation_id !== installationId) return false
  if (!Number.isSafeInteger(delivery?.id) || delivery.id < 1) return false
  return deliveryAgeValid(delivery, now)
}

function isNewerRedeliveryAttempt(detail, requestedAt) {
  const deliveredAt = Date.parse(detail?.delivered_at)
  return detail?.redelivery === true && Number.isFinite(deliveredAt) &&
    deliveredAt >= Date.parse(requestedAt)
}

function isSuccessfulRedelivery(detail, requestedAt) {
  return isNewerRedeliveryAttempt(detail, requestedAt) &&
    Number(detail?.status_code) >= 200 && Number(detail?.status_code) <= 299
}

export async function recoverFailedWebhookDeliveries({ github, config, store, logger = console, now = Date.now }) {
  if (!github || typeof github.listFailedWebhookDeliveries !== 'function' ||
      typeof github.redeliverWebhookDelivery !== 'function' ||
      typeof github.getWebhookDelivery !== 'function' || !store ||
      typeof store.wasWebhookDeliveryHandled !== 'function' ||
      typeof store.markWebhookDeliveryHandled !== 'function' ||
      typeof store.listWebhookRecoveries !== 'function' ||
      typeof store.getWebhookRecovery !== 'function' ||
      typeof store.recordWebhookRedeliveryRequested !== 'function' ||
      typeof store.markWebhookRedeliveryAccepted !== 'function' ||
      typeof store.recordWebhookRecoveryManual !== 'function' ||
      typeof store.deferWebhookRecoveryCheck !== 'function') {
    throw Error('Webhook recovery requires App JWT delivery inspection and a persistent redelivery state ledger')
  }

  const stats = { listed: 0, redelivered: 0, recovered: 0, pending: 0, manualRequired: 0, permanentFailures: 0, ignored: 0 }
  let redeliveriesThisScan = 0
  const records = await store.listWebhookRecoveries()

  async function requestRedelivery(delivery, id = delivery.id) {
    if (redeliveriesThisScan >= MAX_REDELIVERIES_PER_SCAN) {
      stats.pending++
      return
    }
    if (!isTransientWebhookDeliveryFailure(delivery)) {
      await store.recordWebhookRecoveryManual(id, { statusCode: Number(delivery.status_code), at: new Date(now()).toISOString() })
      stats.permanentFailures++
      return
    }
    const requestedAt = new Date(now()).toISOString()
    const nextAttemptAt = new Date(now() + REDELIVERY_POLL_MS).toISOString()
    const record = await store.recordWebhookRedeliveryRequested(id, {
      statusCode: Number(delivery.status_code) || 0, requestedAt, nextAttemptAt
    })
    try {
      // Persist "submitting" before the request. A network timeout after the
      // server accepted the request is ambiguous; the next scan inspects the
      // current delivery first and only resubmits when no newer attempt exists.
      await github.redeliverWebhookDelivery(id)
      await store.markWebhookRedeliveryAccepted(id, { nextAttemptAt })
      redeliveriesThisScan++
      stats.redelivered++
      logger.warn?.('PR Gate App requested webhook redelivery; awaiting a confirmed attempt result', {
        deliveryId: id, statusCode: delivery.status_code, attempt: record.attempts, event: delivery.event
      })
    } catch (error) {
      logger.error?.('PR Gate App redelivery request outcome is uncertain; durable submitting state retained', {
        deliveryId: id, attempt: record.attempts, message: String(error.message ?? 'unknown').slice(0, 240)
      })
    }
  }

  async function inspectExisting(record) {
    if (record.state === 'manual_required') {
      stats.manualRequired++
      return
    }
    if (Date.parse(record.nextAttemptAt) > now()) {
      stats.pending++
      return
    }
    let detail
    try { detail = await github.getWebhookDelivery(record.id) }
    catch (error) {
      await store.deferWebhookRecoveryCheck(record.id, {
        nextAttemptAt: new Date(now() + REDELIVERY_POLL_MS).toISOString(),
        lastStatusCode: record.lastStatusCode
      })
      logger.warn?.('PR Gate App could not yet verify an accepted webhook redelivery', {
        deliveryId: record.id, message: String(error.message ?? 'unknown').slice(0, 240)
      })
      stats.pending++
      return
    }

    if (!deliveryAgeValid(detail, now())) {
      await store.recordWebhookRecoveryManual(record.id, {
        statusCode: Number(detail.status_code) || record.lastStatusCode, at: new Date(now()).toISOString()
      })
      stats.manualRequired++
      return
    }

    if (isSuccessfulRedelivery(detail, record.requestedAt)) {
      await store.markWebhookDeliveryHandled(record.id)
      stats.recovered++
      logger.info?.('PR Gate App verified a successful webhook redelivery', {
        deliveryId: record.id, statusCode: detail.status_code
      })
      return
    }

    if (isNewerRedeliveryAttempt(detail, record.requestedAt)) {
      if (!isTransientWebhookDeliveryFailure(detail)) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: Number(detail.status_code), at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        logger.error?.('PR Gate App webhook redelivery ended in a permanent failure; owner action is required', {
          deliveryId: record.id, statusCode: detail.status_code
        })
        return
      }
      if (record.attempts >= MAX_REDELIVERIES) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: Number(detail.status_code), at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        logger.error?.('PR Gate App exhausted bounded webhook redelivery attempts', {
          deliveryId: record.id, attempts: record.attempts
        })
        return
      }
      await requestRedelivery(detail, record.id)
      return
    }

    // No newer attempt is visible. If the POST outcome was ambiguous (state
    // still "submitting"), retry it within the bounded attempt budget. If the
    // POST returned 202 ("requested"), just poll until GitHub exposes its result.
    if (record.state === 'redelivery_submitting') {
      if (record.attempts >= MAX_REDELIVERIES || now() - Date.parse(record.requestedAt) > MAX_DELIVERY_AGE_MS) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: record.lastStatusCode, at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        return
      }
      await requestRedelivery(detail, record.id)
      return
    }

    await store.deferWebhookRecoveryCheck(record.id, {
      nextAttemptAt: new Date(now() + REDELIVERY_POLL_MS).toISOString(),
      lastStatusCode: Number(detail.status_code) || record.lastStatusCode
    })
    stats.pending++
  }

  for (const record of records) {
    if (await store.wasWebhookDeliveryHandled(record.id)) continue
    await inspectExisting(record)
  }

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
      if (await store.getWebhookRecovery(delivery.id)) continue
      if (!isTransientWebhookDeliveryFailure(delivery)) {
        await store.recordWebhookRecoveryManual(delivery.id, {
          statusCode: Number(delivery.status_code), at: new Date(now()).toISOString()
        })
        stats.permanentFailures++
        logger.warn?.('PR Gate App will not automatically redeliver a permanent webhook failure', {
          deliveryId: delivery.id, statusCode: delivery.status_code, status: delivery.status
        })
        continue
      }
      if (redeliveriesThisScan >= MAX_REDELIVERIES_PER_SCAN) {
        logger.warn?.('PR Gate App reached the per-scan webhook redelivery limit')
        return stats
      }
      await requestRedelivery(delivery)
    }
    cursor = result.nextCursor ?? null
    if (!cursor) return stats
  }
  if (cursor) throw Error('Failed webhook delivery scan exceeded its page limit; next scan will resume from the recent window')
  return stats
}
