const MAX_PAGES_PER_SCAN = 10
const MAX_REDELIVERIES = 3
const MAX_REDELIVERIES_PER_SCAN = 20
const MAX_DELIVERY_AGE_MS = 3 * 24 * 60 * 60 * 1000
const REDELIVERY_POLL_MS = 60 * 1000
const GUID = /^[0-9a-f-]{36}$/i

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

function isMatchingRedelivery(delivery, record) {
  const deliveredAt = Date.parse(delivery?.delivered_at)
  return delivery?.id !== record.id && delivery?.guid === record.guid && delivery?.redelivery === true &&
    Number.isSafeInteger(delivery.id) && delivery.id > 0 &&
    Number.isFinite(deliveredAt) && deliveredAt >= Date.parse(record.requestedAt)
}

async function listRedeliveryAttempts(github, record, config, now) {
  if (typeof github.listWebhookDeliveries !== 'function')
    throw Error('GitHub App client must list all delivery outcomes to verify a redelivery GUID')
  const attempts = []
  let cursor = null
  for (let page = 0; page < MAX_PAGES_PER_SCAN; page++) {
    const result = await github.listWebhookDeliveries(cursor)
    if (!Array.isArray(result?.deliveries))
      throw Error('GitHub returned an invalid unfiltered App webhook delivery page')
    for (const delivery of result.deliveries) {
      if (delivery?.guid !== record.guid || delivery?.redelivery !== true ||
          !Number.isSafeInteger(delivery?.id) || delivery.id === record.id) continue
      if (Date.parse(delivery.delivered_at) < Date.parse(record.originalDeliveredAt)) continue
      if (!isDeliveryForInstallation(delivery, {
        repositoryId: config.repositoryId, installationId: config.installationId, now
      })) continue
      attempts.push(delivery)
    }
    cursor = result.nextCursor ?? null
    if (!cursor) return attempts.sort((a, b) =>
      Date.parse(b.delivered_at) - Date.parse(a.delivered_at) || b.id - a.id
    )
  }
  if (cursor) throw Error('All-delivery GUID scan exceeded its page limit; recovery remains pending')
  return attempts.sort((a, b) =>
    Date.parse(b.delivered_at) - Date.parse(a.delivered_at) || b.id - a.id
  )
}

export async function recoverFailedWebhookDeliveries({ github, config, store, logger = console, now = Date.now }) {
  if (!github || typeof github.listFailedWebhookDeliveries !== 'function' ||
      typeof github.listWebhookDeliveries !== 'function' ||
      typeof github.redeliverWebhookDelivery !== 'function' ||
      typeof github.getWebhookDelivery !== 'function' || !store ||
      typeof store.wasWebhookDeliveryHandled !== 'function' ||
      typeof store.markWebhookDeliveryHandled !== 'function' ||
      typeof store.listWebhookRecoveries !== 'function' ||
      typeof store.getWebhookRecovery !== 'function' ||
      typeof store.recordWebhookRedeliveryRequested !== 'function' ||
      typeof store.markWebhookRedeliveryAccepted !== 'function' ||
      typeof store.setWebhookRecoveryIdentity !== 'function' ||
      typeof store.recordWebhookRecoveryManual !== 'function' ||
      typeof store.deferWebhookRecoveryCheck !== 'function') {
    throw Error('Webhook recovery requires App JWT delivery/GUID inspection and a persistent redelivery state ledger')
  }

  const stats = { listed: 0, redelivered: 0, recovered: 0, pending: 0, manualRequired: 0, permanentFailures: 0, ignored: 0 }
  let redeliveriesThisScan = 0
  const records = await store.listWebhookRecoveries()

  async function requestRedelivery(delivery, id = delivery.id, requestDeliveryId = delivery.id, identity = null) {
    if (redeliveriesThisScan >= MAX_REDELIVERIES_PER_SCAN) {
      stats.pending++
      return
    }
    if (!isTransientWebhookDeliveryFailure(delivery)) {
      await store.recordWebhookRecoveryManual(id, {
        statusCode: Number(delivery.status_code) || 0, at: new Date(now()).toISOString(),
        guid: identity?.guid ?? delivery.guid,
        originalDeliveredAt: identity?.originalDeliveredAt ?? delivery.delivered_at,
        requestDeliveryId
      })
      stats.permanentFailures++
      return
    }
    const guid = identity?.guid ?? delivery.guid
    const originalDeliveredAt = identity?.originalDeliveredAt ?? delivery.delivered_at
    if (typeof guid !== 'string' || !GUID.test(guid) || !Number.isSafeInteger(requestDeliveryId) ||
        !deliveryAgeValid({ delivered_at: originalDeliveredAt }, now())) {
      await store.recordWebhookRecoveryManual(id, {
        statusCode: Number(delivery.status_code) || 0, at: new Date(now()).toISOString()
      })
      stats.manualRequired++
      logger.error?.('PR Gate App cannot safely redeliver without the original delivery GUID and timestamp', {
        deliveryId: id
      })
      return
    }
    const requestedAt = new Date(now()).toISOString()
    const nextAttemptAt = new Date(now() + REDELIVERY_POLL_MS).toISOString()
    const record = await store.recordWebhookRedeliveryRequested(id, {
      statusCode: Number(delivery.status_code) || 0, requestedAt, nextAttemptAt,
      guid, originalDeliveredAt, requestDeliveryId
    })
    try {
      // Persist "submitting" before POST. A timeout after GitHub accepted the
      // request is ambiguous; poll all deliveries by GUID before resubmitting.
      await github.redeliverWebhookDelivery(requestDeliveryId)
      await store.markWebhookRedeliveryAccepted(id, { nextAttemptAt })
      redeliveriesThisScan++
      stats.redelivered++
      logger.warn?.('PR Gate App requested webhook redelivery; awaiting a new delivery ID with the same GUID', {
        deliveryId: id, requestDeliveryId, guid, statusCode: delivery.status_code,
        attempt: record.attempts, event: delivery.event
      })
    } catch (error) {
      logger.error?.('PR Gate App redelivery request outcome is uncertain; durable submitting state retained', {
        deliveryId: id, requestDeliveryId, attempt: record.attempts,
        message: String(error.message ?? 'unknown').slice(0, 240)
      })
    }
  }

  async function inspectExisting(inputRecord) {
    let record = inputRecord
    if (record.state === 'manual_required') {
      stats.manualRequired++
      return
    }
    // v5 ledgers created before GUID-aware recovery may have an accepted
    // redelivery without its original GUID. Recover that immutable identity
    // from the original delivery record; never guess from a newer event.
    if (!record.guid || !record.originalDeliveredAt) {
      let original
      try { original = await github.getWebhookDelivery(record.id) }
      catch (error) {
        await store.deferWebhookRecoveryCheck(record.id, {
          nextAttemptAt: new Date(now() + REDELIVERY_POLL_MS).toISOString(),
          lastStatusCode: record.lastStatusCode
        })
        logger.warn?.('PR Gate App could not yet restore the original webhook GUID for recovery', {
          deliveryId: record.id, message: String(error.message ?? 'unknown').slice(0, 240)
        })
        stats.pending++
        return
      }
      if (original?.id !== record.id || !GUID.test(original?.guid ?? '') ||
          !isDeliveryForInstallation(original, {
            repositoryId: config.repositoryId, installationId: config.installationId, now: now()
          })) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: Number(original?.status_code) || record.lastStatusCode,
          at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        return
      }
      record = await store.setWebhookRecoveryIdentity(record.id, {
        guid: original.guid, originalDeliveredAt: original.delivered_at
      })
    }

    if (Date.parse(record.nextAttemptAt) > now()) {
      stats.pending++
      return
    }

    if (!deliveryAgeValid({ delivered_at: record.originalDeliveredAt }, now())) {
      await store.recordWebhookRecoveryManual(record.id, {
        statusCode: record.lastStatusCode, at: new Date(now()).toISOString()
      })
      stats.manualRequired++
      return
    }

    let attempt
    try {
      const attempts = await listRedeliveryAttempts(github, record, config, now())
      attempt = attempts.find(item => isMatchingRedelivery(item, record)) ?? null
      record._allRedeliveryIds = attempts.map(item => item.id)
    } catch (error) {
      await store.deferWebhookRecoveryCheck(record.id, {
        nextAttemptAt: new Date(now() + REDELIVERY_POLL_MS).toISOString(),
        lastStatusCode: record.lastStatusCode
      })
      logger.warn?.('PR Gate App could not yet enumerate all delivery attempts for the original GUID', {
        deliveryId: record.id, guid: record.guid,
        message: String(error.message ?? 'unknown').slice(0, 240)
      })
      stats.pending++
      return
    }

    if (attempt) {
      if (!isDeliveryForInstallation(attempt, {
        repositoryId: config.repositoryId, installationId: config.installationId, now: now()
      }) || attempt.guid !== record.guid || attempt.redelivery !== true) {
        stats.pending++
        return
      }
      const statusCode = Number(attempt.status_code)
      if (Number.isInteger(statusCode) && statusCode >= 200 && statusCode <= 399) {
        // GitHub's App delivery list uses the 200–399 range for success.
        await store.markWebhookDeliveryHandled(record.id)
        for (const attemptId of record._allRedeliveryIds ?? []) {
          await store.markWebhookDeliveryHandled(attemptId)
        }
        stats.recovered++
        logger.info?.('PR Gate App verified a successful redelivery with a distinct delivery ID', {
          originalDeliveryId: record.id, redeliveryId: attempt.id, guid: record.guid, statusCode
        })
        return
      }
      if (!isTransientWebhookDeliveryFailure(attempt)) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: Number.isInteger(statusCode) ? statusCode : record.lastStatusCode,
          at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        logger.error?.('PR Gate App webhook redelivery ended in a permanent failure; owner action is required', {
          originalDeliveryId: record.id, redeliveryId: attempt.id, statusCode
        })
        return
      }
      if (record.attempts >= MAX_REDELIVERIES) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode, at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        logger.error?.('PR Gate App exhausted bounded webhook redelivery attempts', {
          deliveryId: record.id, attempts: record.attempts
        })
        return
      }
      // Redeliver the most recent failed attempt ID; GitHub creates another
      // distinct delivery ID with the same GUID for the next attempt.
      await requestRedelivery(attempt, record.id, attempt.id, {
        guid: record.guid, originalDeliveredAt: record.originalDeliveredAt
      })
      return
    }

    // No new delivery with this GUID is visible. A prior POST may have timed
    // out before its 202 reached us; only "submitting" permits a safe retry.
    if (record.state === 'redelivery_submitting') {
      if (record.attempts >= MAX_REDELIVERIES || now() - Date.parse(record.requestedAt) > MAX_DELIVERY_AGE_MS) {
        await store.recordWebhookRecoveryManual(record.id, {
          statusCode: record.lastStatusCode, at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        return
      }
      let source
      try { source = await github.getWebhookDelivery(record.requestDeliveryId ?? record.id) }
      catch { source = { status_code: record.lastStatusCode, event: 'unknown' } }
      await requestRedelivery(source, record.id, record.requestDeliveryId ?? record.id, {
        guid: record.guid, originalDeliveredAt: record.originalDeliveredAt
      })
      return
    }

    // A 202 response is only request acceptance. Keep it pending and poll
    // the all-outcome delivery list until a distinct same-GUID attempt appears.
    await store.deferWebhookRecoveryCheck(record.id, {
      nextAttemptAt: new Date(now() + REDELIVERY_POLL_MS).toISOString(),
      lastStatusCode: record.lastStatusCode
    })
    stats.pending++
  }

  for (const record of records) {
    if (await store.wasWebhookDeliveryHandled(record.id)) continue
    await inspectExisting(record)
  }
  // Distinct redelivery IDs share one GUID and therefore one recovery chain.
  // Avoid creating a second ledger for a failed redelivery of an active chain.
  const activeRecoveryGuids = new Set(
    (await store.listWebhookRecoveries()).map(record => record.guid).filter(guid => typeof guid === 'string')
  )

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
      if (GUID.test(delivery.guid ?? '') && activeRecoveryGuids.has(delivery.guid)) continue
      if (!isTransientWebhookDeliveryFailure(delivery)) {
        await store.recordWebhookRecoveryManual(delivery.id, {
          statusCode: Number(delivery.status_code), at: new Date(now()).toISOString(),
          guid: delivery.guid, originalDeliveredAt: delivery.delivered_at, requestDeliveryId: delivery.id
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
      if (!GUID.test(delivery.guid ?? '')) {
        await store.recordWebhookRecoveryManual(delivery.id, {
          statusCode: Number(delivery.status_code) || 0, at: new Date(now()).toISOString()
        })
        stats.manualRequired++
        logger.error?.('PR Gate App failed delivery has no valid GUID; automatic redelivery is unsafe', {
          deliveryId: delivery.id
        })
        continue
      }
      await requestRedelivery(delivery)
      if (GUID.test(delivery.guid ?? '')) activeRecoveryGuids.add(delivery.guid)
    }
    cursor = result.nextCursor ?? null
    if (!cursor) return stats
  }
  if (cursor) throw Error('Failed webhook delivery scan exceeded its page limit; next scan will resume from the recent window')
  return stats
}
