import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { loadConfig } from './config.mjs'
import { createGitHubAppClient } from './github-app-client.mjs'
import { shouldInvalidatePullRequest } from './webhook-routing.mjs'

export async function reconcileOpenPullRequests({ config, github, store = null, logger = console }) {
  const prs = await github.listOpenPullRequests(config.installationId, config.defaultBranch)
  const outcomes = []
  for (const pr of prs) {
    if (!shouldInvalidatePullRequest(pr, config.defaultBranch)) continue
    const number = pr.number
    let completed = false
    for (let attempt = 1; attempt <= 3; attempt++) {
      const current = await github.getPullRequest(config.installationId, number)
      if (!shouldInvalidatePullRequest(current, config.defaultBranch)) break
      const sha = current.head.sha
      const status = await github.createPendingStatus(config.installationId, {
        prNumber: number, headSha: sha, deliveryId: 'bootstrap-' + randomUUID() + '-attempt-' + attempt,
        reason: 'initial_app_installation_reconciliation'
      })
      const after = await github.getPullRequest(config.installationId, number)
      if (after.state === 'open' && after.base?.ref === config.defaultBranch && after.head?.sha === sha) {
        if (store) await store.bumpPrGeneration({ prNumber: number, headSha: sha, deliveryId: 'bootstrap:' + number })
        outcomes.push({ pr: number, head: sha, statusId: status.id, state: 'pending' })
        completed = true
        break
      }
    }
    if (!completed) throw Error('Could not invalidate a stable current HEAD for PR #' + number)
  }
  logger.info?.('PR Gate App initial reconciliation completed', { openPullRequests: outcomes.length })
  return outcomes
}

async function main() {
  const config = await loadConfig()
  const github = createGitHubAppClient({ appId: config.appId, privateKey: config.privateKey, apiBase: config.apiBase })
  await github.verifyAppIdentity()
  await github.getInstallationToken(config.installationId, config.repository)
  const outcomes = await reconcileOpenPullRequests({ config, github })
  for (const item of outcomes) console.log(JSON.stringify(item))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error('PR Gate reconciliation failed:', error.message); process.exitCode = 1 })
}
