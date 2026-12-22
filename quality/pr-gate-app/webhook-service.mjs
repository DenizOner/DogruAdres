import { FRESHNESS_CONTEXT, MAX_PR_FANOUT, REPOSITORY } from './constants.mjs'
import { routeWebhook, shouldInvalidatePullRequest, validateWebhookInstallation } from './webhook-routing.mjs'

function keyedSerialExecutor() {
  const tails = new Map()
  return async function run(key, task) {
    const previous = tails.get(key) ?? Promise.resolve()
    let release
    const current = new Promise(resolve => { release = resolve })
    const tail = previous.catch(() => {}).then(() => current)
    tails.set(key, tail)
    await previous.catch(() => {})
    try { return await task() }
    finally {
      release()
      if (tails.get(key) === tail) tails.delete(key)
    }
  }
}

export function createWebhookService({ config, github, deliveryStore, logger = console }) {
  if (!config || config.repository !== REPOSITORY) throw Error('PR Gate App is restricted to the configured DogruAdres repository')
  if (!Number.isSafeInteger(config.installationId) || config.installationId < 1) throw Error('A single GitHub App installation ID is required')
  const serial = keyedSerialExecutor()
  const deliverySerial = keyedSerialExecutor()

  async function invalidatePullRequest(installationId, prNumber, deliveryId, reason, maxAttempts = 3) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) throw Error('Invalid PR invalidation retry count')
    return serial(String(prNumber), async () => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const pr = await github.getPullRequest(installationId, prNumber)
        if (!shouldInvalidatePullRequest(pr, config.defaultBranch))
          return { prNumber, invalidated: false, reason: 'pull_request_not_open_on_default_branch' }
        const headSha = pr.head.sha
        const check = await github.createPendingCheck(installationId, {
          prNumber, headSha, deliveryId: deliveryId + ':pr-' + prNumber + ':attempt-' + attempt, reason
        })
        const latestPr = await github.getPullRequest(installationId, prNumber)
        if (latestPr.state !== 'open') return { prNumber, invalidated: false, reason: 'pull_request_closed_during_invalidation' }
        if (latestPr.base?.ref !== config.defaultBranch) return { prNumber, invalidated: false, reason: 'base_branch_changed_during_invalidation' }
        if (latestPr.head?.sha === headSha) return { prNumber, invalidated: true, headSha, checkRunId: check.id }
        logger.warn?.('PR Gate App observed a moving PR head; retrying invalidation', { prNumber, attempt })
      }
      throw Error('PR HEAD kept changing while invalidating; the durable local worker must retry this delivery')
    })
  }

  async function handle(input) {
    const deliveryId = input?.deliveryId
    if (typeof deliveryId !== 'string' || !/^[0-9a-f-]{36}$/i.test(deliveryId))
      throw Object.assign(Error('Invalid GitHub webhook delivery ID'), { statusCode: 400 })
    return deliverySerial(deliveryId, async () => {
      const { event, payload } = input
      if (payload?.repository?.full_name !== config.repository) return { ignored: true, reason: 'repository_mismatch' }
      if (!validateWebhookInstallation(payload, config.installationId, config.repository))
        throw Object.assign(Error('Webhook installation identity does not match the configured installation'), { statusCode: 403 })
      if (await deliveryStore.has(deliveryId)) return { duplicate: true, deliveryId }

      const routed = routeWebhook({ event, payload, appId: config.appId, repository: config.repository })
      if (routed.ignored) {
        await deliveryStore.markProcessed(deliveryId)
        return { ignored: true, reason: routed.reason, deliveryId }
      }

      const installationId = payload.installation.id
      let numbers = routed.prNumbers
      if (!numbers.length && routed.commitSha) {
        const associated = await github.listPullRequestsForSha(installationId, routed.commitSha)
        numbers = [...new Set(associated.map(pr => pr.number).filter(Number.isSafeInteger))].sort((a, b) => a - b)
      }
      if (numbers.length > MAX_PR_FANOUT) throw Error('Webhook PR fan-out exceeds the configured safety limit')
      const background = input.allowLargeFanout === true
      const syncLimit = background ? MAX_PR_FANOUT : 1
      if (numbers.length > syncLimit) throw Object.assign(Error('Webhook affects multiple PRs; retained in durable queue for background processing'), { statusCode: 503 })
      const maxAttempts = background ? 3 : 1
      const outcomes = []
      for (const prNumber of numbers) {
        outcomes.push(await invalidatePullRequest(installationId, prNumber, deliveryId, routed.reason, maxAttempts))
      }
      await deliveryStore.markProcessed(deliveryId)
      const invalidated = outcomes.filter(item => item.invalidated).length
      logger.info?.('PR Gate App processed webhook', { event, deliveryId, prCount: numbers.length, invalidated })
      return { deliveryId, event, invalidated, outcomes }
    })
  }

  return { handle, invalidatePullRequest }
}
