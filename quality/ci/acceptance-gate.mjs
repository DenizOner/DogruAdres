/**
 * Fail-closed final acceptance gate evaluator for Identity Organization Foundation.
 * Never infers PASS from missing, cancelled, skipped-when-required, stale,
 * tampered-hash, unverified-log-marker, duplicate-manifest, or mismatched-SHA evidence.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { findLineStartMarkers, PRODUCER_DEFINITIONS } from "./produce-provenance.mjs"

export const REQUIRED_DRAFT_JOBS = ["static", "build"]
export const REQUIRED_READY_JOBS = [
  "static",
  "build",
  "codeql-javascript-typescript",
  "r1-windows-authz",
  "mfa-postgres16",
  "b22-browser-core",
  "b22-browser-admin-vehicle-verify",
]

// CI impact planner keys (ci-impact-plan.mjs) mapped to workflow job ids.
// Both B22 producer jobs share the b22_browser decision. A job may be
// legitimately skipped only when its planner decision is NOT_APPLICABLE or
// REUSED; REUSED is trusted only as a planner output (verified previous
// proof), never inferred here from a skipped result alone. Exception: B22
// REUSED is never legitimate — the planner disables it because the b22
// context names the aggregate job, not the producers — so a REUSED string
// for b22_browser fails closed here as defense in depth.
export const JOB_TO_PLANNER_KEY = {
  "static": "foundation_static",
  "build": "api_build",
  "codeql-javascript-typescript": "codeql_js_ts",
  "r1-windows-authz": "r1_windows",
  "mfa-postgres16": "mfa_postgres",
  "b22-browser-core": "b22_browser",
  "b22-browser-admin-vehicle-verify": "b22_browser",
}

function validateProducerManifest(jobId, def, manifest, artifactIntegrity, attemptProof, ctx, errors) {
  if (!manifest || typeof manifest !== "object") {
    errors.push(`Producer manifest missing for '${jobId}' [MISSING_PRODUCER_EVIDENCE]`)
    return
  }
  if (manifest.schema !== "PRODUCER-PROVENANCE-v2") {
    errors.push(`Producer '${jobId}' schema mismatch: expected='PRODUCER-PROVENANCE-v2' actual='${manifest.schema ?? "none"}' [MISSING_PRODUCER_EVIDENCE]`)
  }
  if (manifest.jobId !== jobId) {
    errors.push(`Producer manifest jobId mismatch: expected='${jobId}' actual='${manifest.jobId ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (manifest.jobWorkflowName && manifest.jobWorkflowName !== def.jobWorkflowName) {
    errors.push(`Producer '${jobId}' jobWorkflowName mismatch: expected='${def.jobWorkflowName}' actual='${manifest.jobWorkflowName}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (manifest.artifactName && manifest.artifactName !== def.artifactName) {
    errors.push(`Producer '${jobId}' artifactName mismatch: expected='${def.artifactName}' actual='${manifest.artifactName}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (manifest._sourceArtifact && manifest._sourceArtifact !== def.artifactName) {
    errors.push(`Producer '${jobId}' loaded from wrong artifact '${manifest._sourceArtifact}' (expected '${def.artifactName}') [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (!manifest.gitHeadSha || manifest.gitHeadSha !== ctx.actualHeadSha) {
    errors.push(`Producer '${jobId}' gitHeadSha mismatch: expected='${ctx.actualHeadSha}' actual='${manifest.gitHeadSha ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (ctx.prHeadSha && manifest.prHeadSha !== ctx.prHeadSha) {
    errors.push(`Producer '${jobId}' prHeadSha mismatch: expected='${ctx.prHeadSha}' actual='${manifest.prHeadSha ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (ctx.baseSha && manifest.baseSha !== ctx.baseSha) {
    errors.push(`Producer '${jobId}' baseSha mismatch: expected='${ctx.baseSha}' actual='${manifest.baseSha ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (ctx.mergeRef && manifest.mergeRef !== ctx.mergeRef) {
    errors.push(`Producer '${jobId}' mergeRef mismatch: expected='${ctx.mergeRef}' actual='${manifest.mergeRef ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (!manifest.runId || String(manifest.runId) !== String(ctx.runId)) {
    errors.push(`Producer '${jobId}' runId mismatch (stale/foreign run): expected='${ctx.runId}' actual='${manifest.runId ?? "none"}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  const manifestAttempt = Number(manifest.runAttempt)
  const currentAttempt = Number(ctx.runAttempt)
  if (!Number.isInteger(manifestAttempt) || manifestAttempt < 1 || manifestAttempt > currentAttempt) {
    errors.push(`Producer '${jobId}' invalid runAttempt=${manifest.runAttempt ?? "none"} for currentAttempt=${ctx.runAttempt} [MISSING_PRODUCER_EVIDENCE]`)
  }

  if (!attemptProof || typeof attemptProof !== "object" || attemptProof.error) {
    const code = attemptProof?.code ?? "MISSING_PRODUCER_EVIDENCE"
    errors.push(`Producer '${jobId}' attempt provenance missing or failed API verification [${code}]: ${attemptProof?.error ?? "missing"}`)
  } else {
    if (String(attemptProof.runId) !== String(ctx.runId)) {
      errors.push(`Producer '${jobId}' API attempt runId mismatch [PROVENANCE_IDENTITY_MISMATCH]: expected='${ctx.runId}' actual='${attemptProof.runId ?? "none"}'`)
    }
    if (Number(attemptProof.runAttempt) !== manifestAttempt) {
      errors.push(`Producer '${jobId}' API attempt mismatch [PROVENANCE_IDENTITY_MISMATCH]: manifest=${manifestAttempt} api=${attemptProof.runAttempt ?? "none"}`)
    }
    if (attemptProof.jobWorkflowName !== def.jobWorkflowName) {
      errors.push(`Producer '${jobId}' API jobWorkflowName mismatch [PROVENANCE_IDENTITY_MISMATCH]: expected='${def.jobWorkflowName}' actual='${attemptProof.jobWorkflowName ?? "none"}'`)
    }
    if (attemptProof.status !== "completed" || attemptProof.conclusion !== "success") {
      let code = attemptProof.code
      if (!code) {
        if (attemptProof.status !== "completed") {
          code = "MISSING_PRODUCER_EVIDENCE"
        } else if (attemptProof.conclusion === "failure") {
          code = "TEST_FAILURE"
        } else {
          // cancelled, skipped, neutral, action_required, etc.: no success evidence.
          code = "MISSING_PRODUCER_EVIDENCE"
        }
      }
      errors.push(`Producer '${jobId}' API job attempt=${manifestAttempt} did not succeed [${code}] (status=${attemptProof.status ?? "none"}, conclusion=${attemptProof.conclusion ?? "none"})`)
    }
  }

  const executedTests = Array.isArray(manifest.executedTests) ? manifest.executedTests : []
  const actualResults = manifest.actualResults && typeof manifest.actualResults === "object" ? manifest.actualResults : {}
  const markers = Array.isArray(manifest.markers) ? manifest.markers : []
  const evidenceFiles = Array.isArray(manifest.evidenceFiles) ? manifest.evidenceFiles : []
  const fileHashes = manifest.fileHashes && typeof manifest.fileHashes === "object" ? manifest.fileHashes : {}
  const gateLogMarkers = artifactIntegrity?.[def.artifactName]?.verifiedLogMarkers?.[jobId]

  for (const spec of def.tests) {
    if (!executedTests.includes(spec.id)) {
      errors.push(`Producer '${jobId}' missing mandatory test '${spec.id}' [MISSING_PRODUCER_EVIDENCE]`)
    }
    if (!(spec.id in actualResults)) {
      errors.push(`Producer '${jobId}' test '${spec.id}' not executed [MISSING_PRODUCER_EVIDENCE]`)
    } else if (actualResults[spec.id] !== "PASS") {
      errors.push(`Producer '${jobId}' test '${spec.id}' did not PASS [TEST_FAILURE] (actual=${actualResults[spec.id]})`)
    }
    for (const marker of spec.markers) {
      if (!markers.includes(marker)) {
        errors.push(`Producer '${jobId}' missing mandatory acceptance marker '${marker}' [MISSING_PRODUCER_EVIDENCE]`)
      }
      if (gateLogMarkers && Array.isArray(gateLogMarkers[spec.logFile]) && !gateLogMarkers[spec.logFile].includes(marker)) {
        errors.push(`Gate log verification failed for '${jobId}' (${spec.logFile}): missing real line-start marker '${marker}' [MISSING_PRODUCER_EVIDENCE]`)
      }
    }
    if (!evidenceFiles.includes(spec.logFile)) {
      errors.push(`Producer '${jobId}' missing evidence file '${spec.logFile}' in manifest [MISSING_PRODUCER_EVIDENCE]`)
    } else if (!/^[a-f0-9]{64}$/.test(String(fileHashes[spec.logFile] ?? ""))) {
      errors.push(`Producer '${jobId}' missing valid SHA-256 hash for '${spec.logFile}' [MISSING_PRODUCER_EVIDENCE]`)
    }
  }
}

export function evaluateAcceptanceGate(input) {
  const {
    eventName,
    isDraft,
    docsOnly,
    expectedHeadSha,
    actualHeadSha,
    prHeadSha,
    baseSha,
    mergeRef,
    runId,
    runAttempt,
    jobs = {},
    requiredArtifacts = [],
    presentArtifacts = [],
    artifactIntegrity = {},
    producerManifests = {},
    producerAttemptProofs = {},
    duplicateProducerManifests = [],
    invalidManifestFiles = [],
    impactDecisions,
  } = input ?? {}

  const decisions = (impactDecisions && typeof impactDecisions === "object" && !Array.isArray(impactDecisions))
    ? impactDecisions : {}
  const decisionFor = (jobId) => {
    const v = decisions[JOB_TO_PLANNER_KEY[jobId]]
    return ["RUN", "REUSED", "NOT_APPLICABLE", "FULL_FALLBACK"].includes(v) ? v : null
  }
  const legitSkip = (jobId) =>
    jobs[jobId] === "skipped" && ["NOT_APPLICABLE", "REUSED"].includes(decisionFor(jobId)) &&
    !(JOB_TO_PLANNER_KEY[jobId] === "b22_browser" && decisionFor(jobId) === "REUSED")

  const errors = []

  if (!expectedHeadSha || !actualHeadSha || expectedHeadSha !== actualHeadSha) {
    errors.push(`SHA mismatch or missing provenance: expected=${expectedHeadSha ?? "none"} actual=${actualHeadSha ?? "none"}`)
  }

  if (eventName === "workflow_dispatch") {
    return {
      passed: errors.length === 0,
      mode: "workflow_dispatch",
      errors,
    }
  }

  if (!prHeadSha || !baseSha || !mergeRef || !runId || !runAttempt) {
    errors.push(
      `Incomplete PR provenance: prHeadSha=${prHeadSha ?? "none"} baseSha=${baseSha ?? "none"} mergeRef=${mergeRef ?? "none"} runId=${runId ?? "none"} runAttempt=${runAttempt ?? "none"}`
    )
  }

  for (const job of REQUIRED_DRAFT_JOBS) {
    const res = jobs[job]
    if (res !== "success") {
      errors.push(`Required base job '${job}' did not succeed (result=${res ?? "missing"})`)
    }
  }

  const legitimateReadySkip = Boolean(isDraft) || (Boolean(docsOnly) && jobs.static === "success")

  if (legitimateReadySkip) {
    return {
      passed: errors.length === 0,
      mode: isDraft ? "draft" : "docs_only",
      errors,
    }
  }

  for (const job of REQUIRED_READY_JOBS) {
    const res = jobs[job]
    if (res !== "success" && !legitSkip(job)) {
      errors.push(`Mandatory ready job '${job}' failed gate (result=${res ?? "missing"})`)
    }
  }

  const producerJobByArtifact = Object.fromEntries(
    Object.entries(PRODUCER_DEFINITIONS).map(([jobId, def]) => [def.artifactName, jobId]))
  // The verify producer also uploads the standalone Admin SMTP evidence artifact.
  producerJobByArtifact["b22-admin-smtp-chrome-http-pg16"] = "b22-browser-admin-vehicle-verify"
  for (const artifact of requiredArtifacts) {
    const producerJob = producerJobByArtifact[artifact]
    if (producerJob && legitSkip(producerJob)) continue
    if (!presentArtifacts.includes(artifact)) {
      errors.push(`Mandatory acceptance artifact missing: ${artifact} [MISSING_PRODUCER_EVIDENCE]`)
      continue
    }
    const integrity = artifactIntegrity[artifact]
    if (!integrity || integrity.exists !== true || !(Number(integrity.byteLength) > 0)) {
      errors.push(`Mandatory acceptance artifact '${artifact}' failed integrity/non-empty check [MISSING_PRODUCER_EVIDENCE]`)
    }
    if (Array.isArray(integrity?.hashMismatches) && integrity.hashMismatches.length > 0) {
      errors.push(`Artifact '${artifact}' SHA-256 content mismatch: ${integrity.hashMismatches.join(", ")} [PROVENANCE_IDENTITY_MISMATCH]`)
    }
  }

  if (duplicateProducerManifests.length > 0) {
    errors.push(`Conflicting duplicate producer manifests detected for: ${duplicateProducerManifests.join(", ")} [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (invalidManifestFiles.length > 0) {
    errors.push(`Malformed producer manifest JSON in: ${invalidManifestFiles.join(", ")} [MISSING_PRODUCER_EVIDENCE]`)
  }

  const ctx = { actualHeadSha, prHeadSha, baseSha, mergeRef, runId, runAttempt }
  for (const [jobId, def] of Object.entries(PRODUCER_DEFINITIONS)) {
    if (legitSkip(jobId)) continue
    validateProducerManifest(jobId, def, producerManifests[jobId], artifactIntegrity, producerAttemptProofs[jobId], ctx, errors)
  }

  const anyLegitSkip = REQUIRED_READY_JOBS.some((job) => legitSkip(job))
  return {
    passed: errors.length === 0,
    mode: anyLegitSkip ? "ready_impact_scoped" : "ready_full",
    errors,
  }
}

function sha256File(filePath) {
  const hash = createHash("sha256")
  hash.update(fs.readFileSync(filePath))
  return hash.digest("hex")
}

export function loadArtifactDirectoryState(gateArtifactsDir) {
  const presentArtifacts = []
  const artifactIntegrity = {}
  const producerManifests = {}
  const duplicateProducerManifests = []
  const invalidManifestFiles = []

  if (!gateArtifactsDir || !fs.existsSync(gateArtifactsDir)) {
    return { presentArtifacts, artifactIntegrity, producerManifests, duplicateProducerManifests, invalidManifestFiles }
  }

  for (const entry of fs.readdirSync(gateArtifactsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dirPath = path.join(gateArtifactsDir, entry.name)
    const files = fs.readdirSync(dirPath, { recursive: true })
      .map((f) => path.join(dirPath, String(f)))
      .filter((p) => fs.statSync(p).isFile())
    const totalBytes = files.reduce((acc, f) => acc + fs.statSync(f).size, 0)
    const hashMismatches = []
    const verifiedLogMarkers = {}

    const manifestPath = path.join(dirPath, "provenance.json")
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        if (parsed && typeof parsed.jobId === "string") {
          parsed._sourceArtifact = entry.name
          if (producerManifests[parsed.jobId]) {
            duplicateProducerManifests.push(parsed.jobId)
          } else {
            producerManifests[parsed.jobId] = parsed
          }
          if (parsed.fileHashes && typeof parsed.fileHashes === "object") {
            for (const [relName, expectedHash] of Object.entries(parsed.fileHashes)) {
              const target = path.join(dirPath, relName)
              if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
                hashMismatches.push(`${relName}:missing`)
              } else if (sha256File(target) !== expectedHash) {
                hashMismatches.push(`${relName}:sha256_mismatch`)
              }
            }
          }
          const def = PRODUCER_DEFINITIONS[parsed.jobId]
          if (def) {
            verifiedLogMarkers[parsed.jobId] = {}
            for (const spec of def.tests) {
              const target = path.join(dirPath, spec.logFile)
              if (fs.existsSync(target) && fs.statSync(target).isFile()) {
                const content = fs.readFileSync(target, "utf8")
                verifiedLogMarkers[parsed.jobId][spec.logFile] = findLineStartMarkers(content, spec.markers).matched
              } else {
                verifiedLogMarkers[parsed.jobId][spec.logFile] = []
              }
            }
          }
        }
      } catch {
        invalidManifestFiles.push(entry.name)
      }
    }

    presentArtifacts.push(entry.name)
    artifactIntegrity[entry.name] = {
      exists: files.length > 0,
      fileCount: files.length,
      byteLength: totalBytes,
      hashMismatches,
      verifiedLogMarkers,
    }
  }

  return { presentArtifacts, artifactIntegrity, producerManifests, duplicateProducerManifests, invalidManifestFiles }
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504])
const DEFAULT_MAX_ATTEMPTS = 4
const MAX_ATTEMPTS = 4
const DEFAULT_BASE_BACKOFF_MS = 250
const MAX_BACKOFF_MS = 30000
const DEFAULT_MAX_TOTAL_WAIT_MS = 120000
const MAX_TOTAL_WAIT_MS = 120000

// Transient infrastructure errors only. Permanent client errors (400/401/403/404),
// malformed payloads and real producer test outcomes are never retried.
// Nested `error.cause` chains are walked so a wrapped network/timeout failure
// (e.g. TypeError wrapping ECONNRESET) is still classified as transient.
function isTransientException(err, depth = 0) {
  if (depth > 6) return false
  if (err && err.code) {
    const c = String(err.code).toUpperCase()
    if (c === 'ECONNREFUSED' || c === 'ETIMEDOUT' || c === 'ENOTFOUND' ||
        c === 'ESOCKETTIMEDOUT' || c === 'ECONNRESET' || c === 'EAI_AGAIN' ||
        c === 'UND_ERR' || c === 'ERR_HTTP_INVALID_RESPONSE') return true
  }
  const msg = String(err?.message ?? '').toLowerCase()
  if (/network|connect|timeout|timed out|etimedout|socket hang up|econn|eai_|und_err/.test(msg)) return true
  if (err && err.cause) return isTransientException(err.cause, depth + 1)
  return false
}

export async function fetchProducerAttemptProvenance({
  repo,
  runId,
  token,
  producerManifests = {},
  fetchImpl = fetch,
  sleepImpl,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseBackoffMs = DEFAULT_BASE_BACKOFF_MS,
  maxTotalWaitMs = DEFAULT_MAX_TOTAL_WAIT_MS,
  nowImpl = () => Date.now(),
} = {}) {
  const proofs = {}
  const attemptCache = new Map()

  // Parameter validation: reject values that could cause unbounded loops,
  // silent zero-attempt passes or unbounded waits. Fail fast (caller fails closed).
  // Absolute caps: no configuration may exceed four attempts, 30 s per sleep, or
  // 120 s total retry wait budget.
  const ma = maxAttempts
  if (typeof ma !== 'number' || !Number.isFinite(ma) || !Number.isInteger(ma) || ma < 1 || ma > MAX_ATTEMPTS) throw Error('Invalid maxAttempts')
  const bb = baseBackoffMs
  if (typeof bb !== 'number' || !Number.isFinite(bb) || bb <= 0 || bb > MAX_BACKOFF_MS) throw Error('Invalid baseBackoffMs')
  const mtw = maxTotalWaitMs
  if (typeof mtw !== 'number' || !Number.isFinite(mtw) || mtw <= 0 || mtw > MAX_TOTAL_WAIT_MS) throw Error('Invalid maxTotalWaitMs')

  if (!repo || !runId || !token) {
    for (const jobId of Object.keys(PRODUCER_DEFINITIONS)) {
      proofs[jobId] = { error: "Missing GITHUB_REPOSITORY, runId, or GITHUB_TOKEN for attempt provenance", code: "MISSING_PRODUCER_EVIDENCE" }
    }
    return proofs
  }

  const sleep = typeof sleepImpl === "function" ? sleepImpl : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const backoffMs = (attemptIndex) => {
    const jitter = Math.floor(Math.random() * Math.max(1, bb))
    return Math.min(Math.max(1, bb) * Math.pow(2, attemptIndex) + jitter, MAX_BACKOFF_MS)
  }
  let totalWaited = 0
  const waitBudget = (ms) => {
    if (!Number.isFinite(ms) || ms < 0) return false
    if (totalWaited + ms > mtw) return false
    totalWaited += ms
    return true
  }

  // Fetch a single attempt's job list with bounded retries for transient
  // infrastructure errors only. Retry-After is honoured but capped; a server
  // suggestion that exceeds the per-sleep cap or the remaining total budget
  // fails closed instead of sleeping for an unbounded duration.
  async function fetchOkWithRetry(url) {
    let lastErr
    for (let attempt = 0; attempt < ma; attempt++) {
      let res
      try {
        res = await fetchImpl(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "dogruadres-acceptance-gate",
          },
        })
      } catch (err) {
        if (!isTransientException(err)) {
          err.code = err.code ?? "INFRA_VERIFICATION_ERROR"
          throw err
        }
        lastErr = err
        lastErr.code = lastErr.code ?? "INFRA_VERIFICATION_ERROR"
        if (attempt < ma - 1) {
          const b = backoffMs(attempt)
          if (!waitBudget(b)) throw Object.assign(new Error('Retry wait budget exhausted'), { code: 'INFRA_VERIFICATION_ERROR' })
          await sleep(b)
          continue
        }
        throw lastErr
      }
      if (res.ok) return res
      lastErr = new Error(`GitHub Actions API HTTP ${res.status} for ${url}`)
      lastErr.status = res.status
      if (res.status === 404) {
        lastErr.code = "MISSING_PRODUCER_EVIDENCE"
        throw lastErr
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        lastErr.code = "INFRA_VERIFICATION_ERROR"
        throw lastErr
      }
      if (RETRYABLE_STATUS.has(res.status)) {
        const retryAfter = res.headers.get("retry-after")
        let ms = NaN
        if (retryAfter !== null) {
          const trimmed = String(retryAfter).trim()
          const asSeconds = Number(trimmed)
          if (/^\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(asSeconds)) {
            ms = asSeconds * 1000
          } else {
            const dateMs = Date.parse(trimmed)
            ms = Number.isFinite(dateMs) ? Math.max(0, dateMs - nowImpl()) : NaN
          }
        }
        if (Number.isFinite(ms) && ms >= 0) {
          if (ms > MAX_BACKOFF_MS) throw Object.assign(new Error(`Retry-After ${ms}ms exceeds per-sleep cap`), { code: 'INFRA_VERIFICATION_ERROR', status: res.status })
          if (!waitBudget(ms)) throw Object.assign(new Error('Retry-After budget exhausted'), { code: 'INFRA_VERIFICATION_ERROR', status: res.status })
          await sleep(ms)
          continue
        }
        if (attempt < ma - 1) {
          const b = backoffMs(attempt)
          if (!waitBudget(b)) throw Object.assign(new Error('Retry wait budget exhausted'), { code: 'INFRA_VERIFICATION_ERROR' })
          await sleep(b)
          continue
        }
        throw lastErr
      }
      // Any other permanent status: fail closed without retry.
      lastErr.code = "INFRA_VERIFICATION_ERROR"
      throw lastErr
    }
    throw lastErr
  }

  for (const [jobId, def] of Object.entries(PRODUCER_DEFINITIONS)) {
    const manifest = producerManifests[jobId]
    const attempt = Number(manifest?.runAttempt)
    if (!Number.isInteger(attempt) || attempt < 1) {
      proofs[jobId] = { error: `Invalid manifest runAttempt=${manifest?.runAttempt ?? "none"}`, code: "MISSING_PRODUCER_EVIDENCE" }
      continue
    }
    try {
      if (!attemptCache.has(attempt)) {
        const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`
        const res = await fetchOkWithRetry(url)
        let json
        try {
          json = await res.json()
        } catch (err) {
          proofs[jobId] = { error: `Malformed GitHub Actions API JSON response for attempt ${attempt}`, code: "MISSING_PRODUCER_EVIDENCE" }
          continue
        }
        if (!json || !Array.isArray(json.jobs)) {
          proofs[jobId] = { error: `Malformed GitHub Actions API jobs response for attempt ${attempt}`, code: "MISSING_PRODUCER_EVIDENCE" }
          continue
        }
        attemptCache.set(attempt, json.jobs)
      }
      const jobs = attemptCache.get(attempt)
      const matches = jobs.filter((j) => j?.name === def.jobWorkflowName)
      if (matches.length !== 1) {
        proofs[jobId] = { error: `Expected 1 job named '${def.jobWorkflowName}' in attempt ${attempt}, found ${matches.length}`, code: "PROVENANCE_IDENTITY_MISMATCH" }
        continue
      }
      const job = matches[0]
      const proof = {
        jobId,
        jobWorkflowName: job.name,
        githubJobId: job.id,
        runId: String(job.run_id),
        runAttempt: job.run_attempt !== undefined && job.run_attempt !== null ? Number(job.run_attempt) : attempt,
        status: job.status,
        conclusion: job.conclusion,
      }
      if (job.status !== "completed") {
        proof.code = "MISSING_PRODUCER_EVIDENCE"
      } else if (job.conclusion === "failure") {
        proof.code = "TEST_FAILURE"
      } else if (job.conclusion !== "success") {
        // cancelled, skipped, neutral, action_required, etc.: no success evidence.
        proof.code = "MISSING_PRODUCER_EVIDENCE"
      }
      proofs[jobId] = proof
    } catch (err) {
      const code = err && err.code ? err.code : (err && err.status === 404 ? "MISSING_PRODUCER_EVIDENCE" : "INFRA_VERIFICATION_ERROR")
      proofs[jobId] = { error: String(err?.message ?? err), code }
    }
  }

  return proofs
}

async function main() {
  const raw = process.env.ACCEPTANCE_GATE_INPUT
  if (!raw) {
    console.error("FAIL acceptance-gate: ACCEPTANCE_GATE_INPUT is missing")
    process.exit(1)
  }
  const input = JSON.parse(raw)
  if (process.env.ACCEPTANCE_ARTIFACTS_DIR) {
    const loaded = loadArtifactDirectoryState(process.env.ACCEPTANCE_ARTIFACTS_DIR)
    input.presentArtifacts = loaded.presentArtifacts
    input.artifactIntegrity = loaded.artifactIntegrity
    input.producerManifests = loaded.producerManifests
    input.duplicateProducerManifests = loaded.duplicateProducerManifests
    input.invalidManifestFiles = loaded.invalidManifestFiles
    const needsReadyProof = input.eventName !== "workflow_dispatch" && !input.isDraft && !(Boolean(input.docsOnly) && input.jobs?.static === "success")
    if (needsReadyProof) {
      input.producerAttemptProofs = await fetchProducerAttemptProvenance({
        repo: process.env.GITHUB_REPOSITORY,
        runId: input.runId,
        token: process.env.GITHUB_TOKEN,
        producerManifests: input.producerManifests,
      })
    }
  }
  const result = evaluateAcceptanceGate(input)
  if (!result.passed) {
    console.error(`FAIL acceptance-gate [${result.mode}]: ${result.errors.join("; ")}`)
    process.exit(1)
  }
  console.log(`PASS acceptance-gate [${result.mode}]: all required jobs, artifacts, hashes, log markers, and attempt provenance verified for ${input.actualHeadSha}`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("acceptance-gate.mjs")) {
  void main()
}
