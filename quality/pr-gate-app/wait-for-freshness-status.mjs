import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

export const REPOSITORY = 'DenizOner/DogruAdres'
export const DEFAULT_BRANCH = 'main'
export const FRESHNESS_CONTEXT = 'PR Feedback Gate — Live Freshness'
const SHA40 = /^[a-f0-9]{40}$/
const API_VERSION = '2022-11-28'

function safeRepository(value) {
  if (value !== REPOSITORY) throw Error('Freshness preflight is restricted to ' + REPOSITORY)
  return value
}

function matchesPattern(pattern, branch) {
  if (pattern === '~ALL') return true
  if (pattern === '~DEFAULT_BRANCH') return branch === DEFAULT_BRANCH
  const expression = '^' + String(pattern).split('*').map(part =>
    part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')
  ).join('.*') + '$'
  return new RegExp(expression).test('refs/heads/' + branch)
}

function appliesToDefaultBranch(ruleSet) {
  const condition = ruleSet?.conditions?.ref_name
  if (!condition) return true
  const includes = Array.isArray(condition.include) ? condition.include : []
  const excludes = Array.isArray(condition.exclude) ? condition.exclude : []
  if (includes.length && !includes.some(pattern => matchesPattern(pattern, DEFAULT_BRANCH))) return false
  if (excludes.some(pattern => matchesPattern(pattern, DEFAULT_BRANCH))) return false
  return true
}

async function api(url, token, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': API_VERSION
    },
    signal: AbortSignal.timeout(5000)
  })
  const text = await response.text()
  let data
  try { data = text ? JSON.parse(text) : null }
  catch { throw Error('GitHub API returned invalid JSON') }
  if (!response.ok) throw Error('GitHub API request failed with HTTP ' + response.status)
  return { data, headers: response.headers }
}

async function pages(path, token, fetchImpl) {
  const result = []
  let next = path
  for (let page = 0; next && page < 10; page++) {
    const response = await api(next, token, fetchImpl)
    if (!Array.isArray(response.data)) throw Error('GitHub API returned an invalid list')
    result.push(...response.data)
    const link = response.headers.get('link') ?? ''
    const match = link.split(',').find(part => /rel="next"/.test(part))
    const candidate = match ? match.match(/<([^>]+)>/)?.[1] ?? null : null
    if (candidate) {
      const parsed = new URL(candidate)
      if (parsed.origin !== 'https://api.github.com') throw Error('GitHub pagination link used an unexpected host')
    }
    next = candidate
  }
  if (next) throw Error('GitHub API pagination limit exceeded')
  return result
}

export async function requiredFreshnessPublisher({ token, repository = REPOSITORY, fetchImpl = fetch }) {
  safeRepository(repository)
  const root = 'https://api.github.com/repos/' + repository
  const summaries = await pages(root + '/rulesets?per_page=100', token, fetchImpl)
  const applicable = summaries.filter(ruleSet =>
    ruleSet?.target === 'branch' && ruleSet?.enforcement === 'active' && appliesToDefaultBranch(ruleSet)
  )
  const requirements = []
  for (const summary of applicable) {
    const detail = (await api(root + '/rulesets/' + summary.id, token, fetchImpl)).data
    if (detail?.target !== 'branch' || detail?.enforcement !== 'active' || !appliesToDefaultBranch(detail)) continue
    for (const rule of detail?.rules ?? []) {
      if (rule.type !== 'required_status_checks') continue
      for (const check of rule.parameters?.required_status_checks ?? []) {
        if (check.context === FRESHNESS_CONTEXT) {
          requirements.push({
            ruleSetId: detail.id,
            integrationId: check.integration_id ?? null
          })
        }
      }
    }
  }
  if (!requirements.length) return { required: false, integrationId: null }
  const ids = new Set(requirements.map(item => item.integrationId))
  if (ids.size !== 1 || !Number.isSafeInteger(requirements[0].integrationId) || requirements[0].integrationId < 1)
    throw Error('Required freshness context has missing or conflicting expected publisher IDs')
  return { required: true, integrationId: requirements[0].integrationId }
}

export async function waitForFreshnessStatus({
  env = process.env,
  fetchImpl = fetch,
  sleepImpl = delay,
  now = Date.now,
  timeoutMs = 180_000,
  pollMs = 2_000,
  logger = console
} = {}) {
  const repository = safeRepository(env.GH_REPO ?? REPOSITORY)
  const token = env.GH_TOKEN
  const prNumber = Number(env.PR_NUMBER)
  const runId = Number(env.GITHUB_RUN_ID)
  const runAttempt = Number(env.GITHUB_RUN_ATTEMPT ?? '1')
  const assessmentPath = env.ASSESSMENT_PATH
  if (typeof token !== 'string' || !token) throw Error('GH_TOKEN is required for freshness status verification')
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw Error('PR_NUMBER is invalid')
  if (!Number.isSafeInteger(runId) || runId < 1 || !Number.isSafeInteger(runAttempt) || runAttempt < 1)
    throw Error('GitHub workflow run identity is invalid')
  if (typeof assessmentPath !== 'string' || !assessmentPath) throw Error('ASSESSMENT_PATH is required')
  const assessment = JSON.parse(readFileSync(assessmentPath, 'utf8'))
  if (assessment.pr !== prNumber || !SHA40.test(assessment.head ?? '') || !SHA40.test(assessment.base ?? ''))
    throw Error('Assessment PR/HEAD/base identity is invalid')
  if (timeoutMs < 1 || pollMs < 1) throw Error('Freshness wait timing is invalid')

  const publisher = await requiredFreshnessPublisher({ token, repository, fetchImpl })
  if (!publisher.required) {
    logger.info?.('PR Gate freshness context is not yet required by an active main ruleset; App wait is not activated')
    return { required: false, ready: true, headSha: assessment.head }
  }

  const appId = Number(env.PR_GATE_APP_ID)
  const appSlug = env.PR_GATE_APP_SLUG
  if (!Number.isSafeInteger(appId) || appId < 1 || appId !== publisher.integrationId)
    throw Error('Configured PR Gate App ID does not match the active ruleset expected publisher')
  if (typeof appSlug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,38}$/.test(appSlug))
    throw Error('PR_GATE_APP_SLUG is missing or invalid')

  const root = 'https://api.github.com/repos/' + repository
  const pr = (await api(root + '/pulls/' + prNumber, token, fetchImpl)).data
  if (pr?.state !== 'open' || pr.base?.ref !== DEFAULT_BRANCH ||
      pr.head?.sha !== assessment.head || pr.base?.sha !== assessment.base)
    throw Error('PR HEAD/base/state changed before freshness preflight; regenerate assessment')

  const runMarker = 'run_' + runId + '_attempt_' + runAttempt
  const deadline = now() + timeoutMs
  while (now() <= deadline) {
    const statuses = await pages(root + '/commits/' + assessment.head + '/statuses?per_page=100', token, fetchImpl)
    const matching = statuses
      .filter(status => status.context === FRESHNESS_CONTEXT)
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id)
    const latest = matching[0]
    if (latest?.sha === assessment.head && latest.state === 'pending' &&
        latest.creator?.type === 'Bot' && latest.creator?.login === appSlug + '[bot]' &&
        typeof latest.description === 'string' && latest.description.includes(runMarker)) {
      const current = (await api(root + '/pulls/' + prNumber, token, fetchImpl)).data
      if (current?.state !== 'open' || current.base?.ref !== DEFAULT_BRANCH ||
          current.head?.sha !== assessment.head || current.base?.sha !== assessment.base)
        throw Error('PR HEAD/base/state changed while waiting for App freshness status')
      logger.info?.('Current workflow run has its exact-HEAD App freshness pending status', {
        prNumber, headSha: assessment.head, runId, runAttempt, statusId: latest.id
      })
      return { required: true, ready: true, headSha: assessment.head, statusId: latest.id, integrationId: appId }
    }
    await sleepImpl(Math.min(pollMs, Math.max(1, deadline - now())))
  }
  throw Error('Timed out waiting for the exact App-issued pending freshness status for this preflight run')
}

async function main() {
  const result = await waitForFreshnessStatus()
  console.log(JSON.stringify(result))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('BLOCKED: ' + String(error.message ?? 'unknown').slice(0, 500))
    process.exitCode = 1
  })
}
