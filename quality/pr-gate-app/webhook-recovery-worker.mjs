import { setTimeout as delay } from 'node:timers/promises'
import { recoverFailedWebhookDeliveries } from './webhook-recovery.mjs'

export function startWebhookRecoveryWorker({
  github, config, store, logger = console, intervalMs = 5 * 60 * 1000
}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 30_000) throw Error('Webhook recovery interval must be at least 30 seconds')
  let stopping = false
  const done = (async () => {
    while (!stopping) {
      try {
        const stats = await recoverFailedWebhookDeliveries({ github, config, store, logger })
        logger.info?.('PR Gate failed-webhook recovery scan completed', stats)
      } catch (error) {
        logger.error?.('PR Gate failed-webhook recovery scan failed', {
          message: String(error.message ?? 'unknown').slice(0, 300)
        })
      }
      if (!stopping) await delay(intervalMs)
    }
  })()
  return {
    stop() { stopping = true },
    done
  }
}
