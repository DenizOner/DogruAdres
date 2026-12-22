import { FRESHNESS_CONTEXT, MAX_PR_FANOUT, PREFLIGHT_WORKFLOW_PATH, REPOSITORY, SHA40 } from './constants.mjs'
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

function parsePreflightDisplayTitle(value) {
  if (typeof value !== 'string') return null
  const match = value.match(/^PR Feedback Preflight #([1-9][0-9]*) stage=(pre-review|pre-ready|pre-ci|check) head=([a-f0-9]{40}) base=([a-f0-9]{40}) feedback=([a-f0-9]{64})$/)
  if (!match) return null
  return {
    prNumber: Number(match[1]), stage: match[2], headSha: match[3], baseSha: match[4], feedbackVersion: match[5]
  }
}

export function createWebhookService({ config, github, deliveryStore, logger = console }) {
  if (!config || config.repository !== REPOSITORY) throw Error('PR Gate App is restricted to the configured DogruAdres repository')
  if (!Number.isSafeInteger(config.installationId) || config.installationId < 1) throw Error('A single GitHub App installation ID is required')
  if (typeof config.appSlug !== 'string' || !config.appSlug) throw Error('Verified GitHub App slug is required')
  const serial = keyedSerialExecutor()
  const deliverySerial = keyedSerialExecutor()
  const appBotLogin = config.appSlug + '[bot]'
  const owner = config.repository.split('/')[0]

  async function invalidatePullRequest(installationId, prNumber, deliveryId, reason, maxAttempts = 3) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) throw Error('Invalid PR invalidation retry count')
    return serial(String(prNumber), async () => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const pr = await github.getPullRequest(installationId, prNumber)
        if (!shouldInvalidatePullRequest(pr, config.defaultBranch))
          return { prNumber, invalidated: false, reason: 'pull_request_not_open_on_default_branch' }
        const headSha = pr.head.sha
        // Advance generation before publishing pending. A finalizer that runs
        // after this point must observe the newer generation and cannot write
        // success from a pre-existing preflight run.
        const generation = await deliveryStore.bumpPrGeneration({ prNumber, headSha, deliveryId })
        const status = await github.createPendingStatus(installationId, {
          prNumber, headSha, deliveryId: deliveryId + ':pr-' + prNumber + ':attempt-' + attempt,
          reason
        })
        const latestPr = await github.getPullRequest(installationId, prNumber)
        if (latestPr.state !== 'open') return { prNumber, invalidated: false, reason: 'pull_request_closed_during_invalidation' }
        if (latestPr.base?.ref !== config.defaultBranch) return { prNumber, invalidated: false, reason: 'base_branch_changed_during_invalidation' }
        if (latestPr.head?.sha === headSha) return { prNumber, invalidated: true, headSha, statusId: status.id, generation }
        logger.warn?.('PR Gate App observed a moving PR head; retrying invalidation', { prNumber, attempt })
      }
      throw Error('PR HEAD kept changing while invalidating; the durable local worker must retry this delivery')
    })
  }

  async function findQueuedInvalidation(prNumber, headSha, installationId, currentDeliveryId) {
    const queued = await deliveryStore.pending(1000, [currentDeliveryId])
    if (queued.length >= 1000) throw Error('Webhook backlog exceeds the finalization scan limit; freshness remains pending')
    for (const job of queued) {
      const routed = routeWebhook({
        event: job.event, payload: job.payload, appId: config.appId,
        appSlug: config.appSlug, repository: config.repository
      })
      if (routed.ignored) continue
      if (routed.prNumbers?.includes(prNumber) || routed.commitSha === headSha) return job
      if (routed.workflowRunId) {
        const queuedRun = await github.getWorkflowRun(installationId, routed.workflowRunId)
        const queuedIdentity = parsePreflightDisplayTitle(queuedRun.display_title)
        if (queuedIdentity?.prNumber === prNumber && queuedIdentity.headSha === headSha) return job
      }
    }
    return null
  }

  async function handlePreflightWorkflowRun(installationId, runId, action, currentDeliveryId) {
    const run = await github.getWorkflowRun(installationId, runId)
    const workflowPath = String(run.path ?? '').split('@')[0]
    if (workflowPath !== PREFLIGHT_WORKFLOW_PATH || run.event !== 'workflow_dispatch' ||
        run.head_branch !== config.defaultBranch ||
        run.actor?.login?.toLowerCase() !== owner.toLowerCase() ||
        run.triggering_actor?.login?.toLowerCase() !== owner.toLowerCase()) {
      logger.warn?.('PR Gate App ignored a workflow run outside the trusted owner-only preflight boundary', {
        runId, workflowPath, event: run.event, headBranch: run.head_branch
      })
      return { ignored: true, reason: 'workflow_run_not_trusted_owner_preflight' }
    }
    const identity = parsePreflightDisplayTitle(run.display_title)
    if (!identity) return { ignored: true, reason: 'preflight_run_identity_missing_or_invalid' }
    if (!['in_progress', 'completed'].includes(run.status) ||
        (action === 'completed' && run.status !== 'completed')) {
      throw Error('Trusted preflight workflow event action/status mismatch')
    }
    // Webhook deliveries can arrive out of order. If an in_progress delivery
    // is delayed until the run has completed, process it as completion rather
    // than rejecting it and leaving the PR freshness state unresolved.
    const effectiveAction = run.status === 'completed' ? 'completed' : action
    if (run.head_branch !== config.defaultBranch) throw Error('Trusted preflight workflow did not run on main')

    return serial(String(identity.prNumber), async () => {
      const pr = await github.getPullRequest(installationId, identity.prNumber)
      if (!shouldInvalidatePullRequest(pr, config.defaultBranch) ||
          pr.head.sha !== identity.headSha || pr.base?.sha !== identity.baseSha) {
        if (action === 'completed') await deliveryStore.markGateRunCompleted(runId, Number(run.run_attempt) || 1)
        return { ignored: true, reason: 'preflight_target_moved_or_closed' }
      }

      const runAttempt = Number(run.run_attempt) || 1
      if (effectiveAction === 'in_progress') {
        const preflightDeliveryId = 'preflight:' + runId + ':' + runAttempt
        const generation = await deliveryStore.bumpPrGeneration({
          prNumber: identity.prNumber, headSha: identity.headSha, deliveryId: preflightDeliveryId
        })
        // Pending is published before the potentially slower feedback snapshot.
        // If the source read fails, the merge barrier remains closed.
        const pending = await github.createPendingStatus(installationId, {
          prNumber: identity.prNumber, headSha: identity.headSha,
          deliveryId: preflightDeliveryId,
          reason: 'trusted_preflight_started_stage_' + identity.stage + '_run_' + runId + '_attempt_' + runAttempt
        })
        const source = await github.getPullRequestFeedbackFingerprint(installationId, identity.prNumber)
        if (source.headSha !== identity.headSha || source.baseSha !== identity.baseSha)
          throw Error('PR HEAD/base changed while capturing the preflight feedback source')
        const record = await deliveryStore.beginGateRun({
          runId, runAttempt, prNumber: identity.prNumber, headSha: identity.headSha,
          baseSha: identity.baseSha, feedbackVersion: identity.feedbackVersion,
          sourceFingerprint: source.feedbackSourceFingerprint, stage: identity.stage,
          startedAt: run.run_started_at ?? run.created_at
        })
        const currentGeneration = await deliveryStore.currentPrGeneration(identity.prNumber)
        if (currentGeneration !== generation || record.generation !== generation) {
          await deliveryStore.markGateRunCompleted(runId, runAttempt)
          return { ignored: true, reason: 'newer_feedback_generation_during_source_capture' }
        }
        return { preflight: 'started', prNumber: identity.prNumber, generation: record.generation,
          sourceFingerprint: record.sourceFingerprint, statusId: pending.id }
      }

      const record = await deliveryStore.getGateRun(runId, runAttempt)
      if (!record) {
        // A completion without its start snapshot cannot prove feedback stayed
        // unchanged. Keep the merge barrier pending and require a fresh run.
        const missingStartDeliveryId = 'missing-start-snapshot:' + runId + ':' + runAttempt
        await deliveryStore.bumpPrGeneration({
          prNumber: identity.prNumber, headSha: identity.headSha, deliveryId: missingStartDeliveryId
        })
        await github.createPendingStatus(installationId, {
          prNumber: identity.prNumber, headSha: identity.headSha, deliveryId: missingStartDeliveryId,
          reason: 'preflight_start_snapshot_missing_run_' + runId + '_attempt_' + runAttempt
        })
        return { ignored: true, reason: 'preflight_start_snapshot_missing_retry_required' }
      }
      if (!record.sourceFingerprint) {
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        throw Error('Preflight run has no source feedback snapshot; final success is forbidden')
      }
      const currentGeneration = await deliveryStore.currentPrGeneration(identity.prNumber)
      if (currentGeneration !== record.generation) {
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        return { ignored: true, reason: 'newer_feedback_generation_superseded_preflight' }
      }
      if (identity.stage !== 'check') {
        if (run.conclusion !== 'success') {
          const statuses = await github.listCommitStatuses(installationId, identity.headSha)
          const latest = statuses.filter(item => item.context === FRESHNESS_CONTEXT)
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
          if (latest?.state === 'pending' && latest.creator?.type === 'Bot' && latest.creator?.login === appBotLogin) {
            await github.createCommitStatus(installationId, {
              headSha: identity.headSha, state: 'error',
              description: 'PR feedback preflight stage did not pass; rerun before final check.',
              targetUrl: 'https://github.com/' + REPOSITORY + '/actions/runs/' + runId
            })
          }
          await deliveryStore.markGateRunCompleted(runId, runAttempt)
          return { preflight: 'failed', stage: identity.stage, prNumber: identity.prNumber, conclusion: run.conclusion }
        }
        // Successful preparatory stages do not clear the merge barrier.
        // Only the final check stage may publish success for the current generation.
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        return { preflight: 'stage_completed_pending', stage: identity.stage, prNumber: identity.prNumber }
      }

      if (run.conclusion !== 'success') {
        const statuses = await github.listCommitStatuses(installationId, identity.headSha)
        const latest = statuses.filter(item => item.context === FRESHNESS_CONTEXT)
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
        if (latest?.state === 'pending' && latest.creator?.type === 'Bot' && latest.creator?.login === appBotLogin) {
          await github.createCommitStatus(installationId, {
            headSha: identity.headSha, state: 'error',
            description: 'Final PR feedback preflight did not pass.',
            targetUrl: 'https://github.com/' + REPOSITORY + '/actions/runs/' + runId
          })
        }
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        return { preflight: 'failed', prNumber: identity.prNumber, conclusion: run.conclusion }
      }
      // Re-read after the final gate has settled. The status is completed only
      // when this exact App's latest status is still pending and no later
      // webhook generation has been processed for the PR.
      const [latestPr, latestGeneration, statuses, latestSource] = await Promise.all([
        github.getPullRequest(installationId, identity.prNumber),
        deliveryStore.currentPrGeneration(identity.prNumber),
        github.listCommitStatuses(installationId, identity.headSha),
        github.getPullRequestFeedbackFingerprint(installationId, identity.prNumber)
      ])
      const generationAfterSnapshot = await deliveryStore.currentPrGeneration(identity.prNumber)
      if (latestGeneration !== record.generation || generationAfterSnapshot !== record.generation ||
          latestPr.state !== 'open' ||
          latestPr.base?.ref !== config.defaultBranch || latestPr.base?.sha !== identity.baseSha ||
          latestPr.head?.sha !== identity.headSha ||
          latestSource.headSha !== identity.headSha || latestSource.baseSha !== identity.baseSha) {
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        return { ignored: true, reason: 'preflight_evidence_became_stale_before_finalize' }
      }
      if (latestSource.feedbackSourceFingerprint !== record.sourceFingerprint) {
        const staleDeliveryId = 'stale-feedback-source:' + runId + ':' + runAttempt
        await deliveryStore.bumpPrGeneration({
          prNumber: identity.prNumber, headSha: identity.headSha, deliveryId: staleDeliveryId
        })
        await github.createPendingStatus(installationId, {
          prNumber: identity.prNumber, headSha: identity.headSha, deliveryId: staleDeliveryId,
          reason: 'live_feedback_changed_during_preflight_run_' + runId + '_attempt_' + runAttempt
        })
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        logger.warn?.('PR Gate App kept freshness pending because live feedback changed during preflight', {
          prNumber: identity.prNumber, runId, runAttempt
        })
        return { ignored: true, reason: 'live_feedback_snapshot_changed_during_preflight' }
      }
      const latest = statuses.filter(item => item.context === FRESHNESS_CONTEXT)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
      if (latest?.state !== 'pending' || latest.creator?.type !== 'Bot' || latest.creator?.login !== appBotLogin) {
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        throw Error('Final preflight cannot finalize because the latest freshness status is not this App pending status')
      }
      // The webhook endpoint may have durably queued feedback that the worker
      // has not processed yet. Do not publish success while a matching event is
      // waiting behind another delivery or transient API retry.
      const queuedInvalidation = await findQueuedInvalidation(identity.prNumber, identity.headSha, installationId, currentDeliveryId)
      if (queuedInvalidation) {
        await deliveryStore.markGateRunCompleted(runId, runAttempt)
        logger.warn?.('PR Gate App kept freshness pending because an invalidating webhook is still queued', {
          prNumber: identity.prNumber, deliveryId: queuedInvalidation.deliveryId, event: queuedInvalidation.event
        })
        return { ignored: true, reason: 'queued_webhook_event_superseded_preflight', deliveryId: queuedInvalidation.deliveryId }
      }
      const success = await github.createCommitStatus(installationId, {
        headSha: identity.headSha, state: 'success',
        description: 'PR feedback review, GAP and CI evidence are current.',
        targetUrl: 'https://github.com/' + REPOSITORY + '/actions/runs/' + runId
      })
      await deliveryStore.markGateRunCompleted(runId, runAttempt)
      logger.info?.('PR Gate App finalized the exact-HEAD freshness status after trusted preflight', {
        prNumber: identity.prNumber, headSha: identity.headSha, runId, statusId: success.id
      })
      return { preflight: 'success', prNumber: identity.prNumber, headSha: identity.headSha, statusId: success.id }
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

      const routed = routeWebhook({ event, payload, appId: config.appId, appSlug: config.appSlug, repository: config.repository })
      if (routed.ignored) {
        await deliveryStore.markProcessed(deliveryId)
        return { ignored: true, reason: routed.reason, deliveryId }
      }

      const installationId = payload.installation.id
      if (event === 'workflow_run' && routed.reason.startsWith('trusted_preflight_workflow_run_')) {
        const result = await handlePreflightWorkflowRun(installationId, routed.workflowRunId, routed.workflowRunAction, deliveryId)
        await deliveryStore.markProcessed(deliveryId)
        return { deliveryId, event, ...result }
      }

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
