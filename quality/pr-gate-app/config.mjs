import { readFile } from 'node:fs/promises'
import { DEFAULT_BRANCH, REPOSITORY } from './constants.mjs'

function positiveInteger(value, name) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw Error(name + ' must be a positive integer')
  return number
}

export async function loadConfig(env = process.env) {
  const appId = positiveInteger(env.GITHUB_APP_ID, 'GITHUB_APP_ID')
  const installationId = positiveInteger(env.GITHUB_APP_INSTALLATION_ID, 'GITHUB_APP_INSTALLATION_ID')
  const repository = env.GITHUB_REPOSITORY ?? REPOSITORY
  if (repository !== REPOSITORY) throw Error('GITHUB_REPOSITORY must be exactly ' + REPOSITORY)
  const webhookSecret = env.GITHUB_WEBHOOK_SECRET
  if (typeof webhookSecret !== 'string' || Buffer.byteLength(webhookSecret, 'utf8') < 32)
    throw Error('GITHUB_WEBHOOK_SECRET must contain at least 32 UTF-8 bytes')
  let privateKey = env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, '\n')
  if (!privateKey && env.GITHUB_APP_PRIVATE_KEY_PATH) privateKey = await readFile(env.GITHUB_APP_PRIVATE_KEY_PATH, 'utf8')
  if (typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) throw Error('GitHub App private key is unavailable')
  if (env.PR_GATE_FORCE_RECONCILIATION !== undefined && !['true', 'false'].includes(env.PR_GATE_FORCE_RECONCILIATION))
    throw Error('PR_GATE_FORCE_RECONCILIATION must be true or false')
  return {
    appId, installationId, repository, webhookSecret, privateKey,
    forceReconciliation: env.PR_GATE_FORCE_RECONCILIATION === 'true',
    defaultBranch: env.PR_GATE_DEFAULT_BRANCH ?? DEFAULT_BRANCH,
    stateFile: env.PR_GATE_STATE_FILE ?? '/var/lib/dogruadres-pr-gate/deliveries.json',
    host: env.PR_GATE_HOST ?? '127.0.0.1',
    port: positiveInteger(env.PR_GATE_PORT ?? '8787', 'PR_GATE_PORT'),
    apiBase: env.GITHUB_API_URL ?? 'https://api.github.com'
  }
}
