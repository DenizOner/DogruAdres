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
  "b22-audit-recovery",
  "b22-browser-admin-vehicle-verify",
]

// CI impact planner keys (ci-impact-plan.mjs) mapped to workflow job ids.
// All B22 producer shards share the b22_browser decision. A job may be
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
  "b22-audit-recovery": "b22_browser",
  "b22-browser-admin-vehicle-verify": "b22_browser",
}

export const CANONICAL_ACCEPTANCE_ERRORS = new Set([
  "MISSING_PRODUCER_EVIDENCE",
  "PROVENANCE_IDENTITY_MISMATCH",
  "TEST_FAILURE",
  "INFRA_VERIFICATION_ERROR",
])

export function normalizeAcceptanceError(err, fallbackCode = "INFRA_VERIFICATION_ERROR") {
  const safeFallback = CANONICAL_ACCEPTANCE_ERRORS.has(fallbackCode) ? fallbackCode : "INFRA_VERIFICATION_ERROR"
  const rawCode = err && typeof err === "object" && err.code ? String(err.code) : null
  const existingCause = err && typeof err === "object" && err.causeCode ? String(err.causeCode) : null
  const isCanonical = rawCode !== null && CANONICAL_ACCEPTANCE_ERRORS.has(rawCode)
  const code = isCanonical ? rawCode : safeFallback
  const causeCode = existingCause ?? (!isCanonical && rawCode ? rawCode : null)
  const message = String(err && typeof err === "object" && "message" in err ? err.message : (err && typeof err === "object" && "error" in err ? err.error : err ?? "Verification error"))
  return { code, causeCode, message }
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0
}

function isNonEmptyId(v) {
  return (typeof v === "string" && v.trim().length > 0) || (typeof v === "number" && Number.isSafeInteger(v))
}

function parseStrictPositiveInt(v) {
  if (typeof v === "number") {
    return Number.isSafeInteger(v) && v >= 1 ? v : null
  }
  if (typeof v === "string" && /^[1-9]\d*$/.test(v)) {
    const n = Number(v)
    return Number.isSafeInteger(n) && n >= 1 ? n : null
  }
  return null
}

function isPositiveInteger(v) {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 1
}

function validateProducerManifest(jobId, def, manifest, artifactIntegrity, attemptProof, ctx, errors) {
  if (!manifest || typeof manifest !== "object") {
    errors.push(`Producer manifest missing for '${jobId}' [MISSING_PRODUCER_EVIDENCE]`)
    return
  }
  if (!isNonEmptyString(manifest.schema)) {
    errors.push(`Producer '${jobId}' missing schema [MISSING_PRODUCER_EVIDENCE]`)
  } else if (manifest.schema !== "PRODUCER-PROVENANCE-v2") {
    errors.push(`Producer '${jobId}' schema mismatch: expected='PRODUCER-PROVENANCE-v2' actual='${manifest.schema}' [MISSING_PRODUCER_EVIDENCE]`)
  }
  if (!isNonEmptyString(manifest.jobId)) {
    errors.push(`Producer '${jobId}' missing jobId [MISSING_PRODUCER_EVIDENCE]`)
  } else if (manifest.jobId !== jobId) {
    errors.push(`Producer manifest jobId mismatch: expected='${jobId}' actual='${manifest.jobId}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (!isNonEmptyString(manifest.jobWorkflowName)) {
    errors.push(`Producer '${jobId}' missing jobWorkflowName [MISSING_PRODUCER_EVIDENCE]`)
  } else if (manifest.jobWorkflowName !== def.jobWorkflowName) {
    errors.push(`Producer '${jobId}' jobWorkflowName mismatch: expected='${def.jobWorkflowName}' actual='${manifest.jobWorkflowName}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (!isNonEmptyString(manifest.artifactName)) {
    errors.push(`Producer '${jobId}' missing artifactName [MISSING_PRODUCER_EVIDENCE]`)
  } else if (manifest.artifactName !== def.artifactName) {
    errors.push(`Producer '${jobId}' artifactName mismatch: expected='${def.artifactName}' actual='${manifest.artifactName}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (manifest._sourceArtifact && manifest._sourceArtifact !== def.artifactName) {
    errors.push(`Producer '${jobId}' loaded from wrong artifact '${manifest._sourceArtifact}' (expected '${def.artifactName}') [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (!isNonEmptyString(manifest.gitHeadSha)) {
    errors.push(`Producer '${jobId}' missing gitHeadSha [MISSING_PRODUCER_EVIDENCE]`)
  } else if (manifest.gitHeadSha !== ctx.actualHeadSha) {
    errors.push(`Producer '${jobId}' gitHeadSha mismatch: expected='${ctx.actualHeadSha}' actual='${manifest.gitHeadSha}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (ctx.prHeadSha) {
    if (!isNonEmptyString(manifest.prHeadSha)) {
      errors.push(`Producer '${jobId}' missing prHeadSha [MISSING_PRODUCER_EVIDENCE]`)
    } else if (manifest.prHeadSha !== ctx.prHeadSha) {
      errors.push(`Producer '${jobId}' prHeadSha mismatch: expected='${ctx.prHeadSha}' actual='${manifest.prHeadSha}' [PROVENANCE_IDENTITY_MISMATCH]`)
    }
  }
  if (ctx.baseSha) {
    if (!isNonEmptyString(manifest.baseSha)) {
      errors.push(`Producer '${jobId}' missing baseSha [MISSING_PRODUCER_EVIDENCE]`)
    } else if (manifest.baseSha !== ctx.baseSha) {
      errors.push(`Producer '${jobId}' baseSha mismatch: expected='${ctx.baseSha}' actual='${manifest.baseSha}' [PROVENANCE_IDENTITY_MISMATCH]`)
    }
  }
  if (ctx.mergeRef) {
    if (!isNonEmptyString(manifest.mergeRef)) {
      errors.push(`Producer '${jobId}' missing mergeRef [MISSING_PRODUCER_EVIDENCE]`)
    } else if (manifest.mergeRef !== ctx.mergeRef) {
      errors.push(`Producer '${jobId}' mergeRef mismatch: expected='${ctx.mergeRef}' actual='${manifest.mergeRef}' [PROVENANCE_IDENTITY_MISMATCH]`)
    }
  }
  if (!isNonEmptyId(manifest.runId)) {
    errors.push(`Producer '${jobId}' missing runId [MISSING_PRODUCER_EVIDENCE]`)
  } else if (String(manifest.runId) !== String(ctx.runId)) {
    errors.push(`Producer '${jobId}' runId mismatch (stale/foreign run): expected='${ctx.runId}' actual='${manifest.runId}' [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  const manifestAttempt = manifest.runAttempt
  const currentAttempt = parseStrictPositiveInt(ctx.runAttempt)
  if (!isPositiveInteger(manifestAttempt)) {
    errors.push(`Producer '${jobId}' missing or invalid runAttempt=${String(manifestAttempt ?? "none")} (expected positive safe integer) [MISSING_PRODUCER_EVIDENCE]`)
  } else if (currentAttempt !== null && manifestAttempt > currentAttempt) {
    errors.push(`Producer '${jobId}' future/foreign runAttempt=${manifestAttempt} exceeds currentAttempt=${currentAttempt} [PROVENANCE_IDENTITY_MISMATCH]`)
  }

  if (!attemptProof || typeof attemptProof !== "object" || attemptProof.error) {
    const normalized = normalizeAcceptanceError(attemptProof, "MISSING_PRODUCER_EVIDENCE")
    errors.push(`Producer '${jobId}' attempt provenance missing or failed API verification [${normalized.code}]: ${attemptProof?.error ?? "missing"}`)
  } else {
    let identityMismatch = false
    if (!isNonEmptyId(attemptProof.runId)) {
      errors.push(`Producer '${jobId}' API attempt missing runId [MISSING_PRODUCER_EVIDENCE]`)
      identityMismatch = true
    } else if (String(attemptProof.runId) !== String(ctx.runId)) {
      errors.push(`Producer '${jobId}' API attempt runId mismatch [PROVENANCE_IDENTITY_MISMATCH]: expected='${ctx.runId}' actual='${attemptProof.runId}'`)
      identityMismatch = true
    }
    if (!isPositiveInteger(attemptProof.runAttempt)) {
      errors.push(`Producer '${jobId}' API attempt missing or invalid runAttempt [MISSING_PRODUCER_EVIDENCE]`)
      identityMismatch = true
    } else if (isPositiveInteger(manifestAttempt) && attemptProof.runAttempt !== manifestAttempt) {
      errors.push(`Producer '${jobId}' API attempt mismatch [PROVENANCE_IDENTITY_MISMATCH]: manifest=${String(manifestAttempt)} api=${attemptProof.runAttempt}`)
      identityMismatch = true
    }
    if (!isNonEmptyString(attemptProof.jobWorkflowName)) {
      errors.push(`Producer '${jobId}' API missing jobWorkflowName [MISSING_PRODUCER_EVIDENCE]`)
      identityMismatch = true
    } else if (attemptProof.jobWorkflowName !== def.jobWorkflowName) {
      errors.push(`Producer '${jobId}' API jobWorkflowName mismatch [PROVENANCE_IDENTITY_MISMATCH]: expected='${def.jobWorkflowName}' actual='${attemptProof.jobWorkflowName}'`)
      identityMismatch = true
    }
    if (!identityMismatch && (attemptProof.status !== "completed" || attemptProof.conclusion !== "success")) {
      let code = attemptProof.code && CANONICAL_ACCEPTANCE_ERRORS.has(attemptProof.code) ? attemptProof.code : null
      if (!code) {
        if (attemptProof.status === "timed_out" || attemptProof.conclusion === "timed_out") {
          code = "INFRA_VERIFICATION_ERROR"
        } else if (attemptProof.status !== "completed") {
          code = "MISSING_PRODUCER_EVIDENCE"
        } else if (attemptProof.conclusion === "failure") {
          code = "TEST_FAILURE"
        } else {
          // cancelled, skipped, neutral, action_required, unknown, etc.: no success evidence.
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

  if (new Set(evidenceFiles).size !== evidenceFiles.length) {
    errors.push(`Producer '${jobId}' duplicate evidenceFiles entries detected [PROVENANCE_IDENTITY_MISMATCH]`)
  }
  if (new Set(executedTests).size !== executedTests.length) {
    errors.push(`Producer '${jobId}' duplicate executedTests entries detected [PROVENANCE_IDENTITY_MISMATCH]`)
  }

  for (const spec of def.tests) {
    if (!executedTests.includes(spec.id)) {
      errors.push(`Producer '${jobId}' missing mandatory test '${spec.id}' [MISSING_PRODUCER_EVIDENCE]`)
    }
    if (!(spec.id in actualResults)) {
      errors.push(`Producer '${jobId}' test '${spec.id}' not executed [MISSING_PRODUCER_EVIDENCE]`)
    } else {
      const actual = actualResults[spec.id]
      if (actual === "PASS") {
        // valid
      } else if (actual === "FAIL" || actual === "FAILED") {
        errors.push(`Producer '${jobId}' test '${spec.id}' failed [TEST_FAILURE] (actual=${actual})`)
      } else if (actual === null || actual === undefined || ["NOT RUN", "NOT_RUN", "SKIPPED", "PENDING", "CANCELLED"].includes(actual)) {
        errors.push(`Producer '${jobId}' test '${spec.id}' not executed or skipped [MISSING_PRODUCER_EVIDENCE] (actual=${String(actual)})`)
      } else {
        errors.push(`Producer '${jobId}' test '${spec.id}' has invalid/unrecognized result value [MISSING_PRODUCER_EVIDENCE] (actual=${typeof actual === "string" ? actual : typeof actual})`)
      }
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

  const parsedRunAttempt = parseStrictPositiveInt(runAttempt)
  if (!prHeadSha || !baseSha || !mergeRef || !runId || parsedRunAttempt === null) {
    errors.push(
      `Incomplete PR provenance: prHeadSha=${prHeadSha ?? "none"} baseSha=${baseSha ?? "none"} mergeRef=${mergeRef ?? "none"} runId=${runId ?? "none"} runAttempt=${String(runAttempt ?? "none")}`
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
    if (Array.isArray(integrity?.missingArtifacts) && integrity.missingArtifacts.length > 0) {
      errors.push(`Artifact '${artifact}' missing or invalid evidence file(s): ${integrity.missingArtifacts.join(", ")} [MISSING_PRODUCER_EVIDENCE]`)
    }
    if (Array.isArray(integrity?.infrastructureErrors) && integrity.infrastructureErrors.length > 0) {
      errors.push(`Artifact '${artifact}' verification I/O error(s): ${integrity.infrastructureErrors.join(", ")} [INFRA_VERIFICATION_ERROR]`)
    }
    if (Array.isArray(integrity?.securityViolations) && integrity.securityViolations.length > 0) {
      errors.push(`Artifact '${artifact}' path/symlink boundary violation(s): ${integrity.securityViolations.join(", ")} [PROVENANCE_IDENTITY_MISMATCH]`)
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

function sha256File(filePath, fsImpl = fs) {
  const hash = createHash("sha256")
  hash.update(fsImpl.readFileSync(filePath))
  return hash.digest("hex")
}

function safeInspectArtifactFile(dirPath, realDirPath, relName, fsImpl = fs) {
  if (typeof relName !== "string" || relName.length === 0 || relName.includes("\0") || path.isAbsolute(relName)) {
    return { status: "security_violation", reason: `${String(relName)}:path_traversal` }
  }
  const resolvedDir = path.resolve(dirPath)
  const target = path.resolve(resolvedDir, relName)
  const prefix = resolvedDir.endsWith(path.sep) ? resolvedDir : resolvedDir + path.sep
  if (!target.startsWith(prefix)) {
    return { status: "security_violation", reason: `${relName}:path_traversal` }
  }
  let lst
  try {
    lst = fsImpl.lstatSync(target)
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return { status: "missing", reason: `${relName}:missing` }
    }
    return { status: "infra_error", reason: `${relName}:${err?.code ?? "IO_ERROR"}` }
  }
  if (lst.isSymbolicLink()) {
    return { status: "security_violation", reason: `${relName}:symlink_forbidden` }
  }
  if (!lst.isFile()) {
    return { status: "missing", reason: `${relName}:not_a_file` }
  }
  try {
    const realTarget = fsImpl.realpathSync(target)
    const realPrefix = realDirPath.endsWith(path.sep) ? realDirPath : realDirPath + path.sep
    if (!realTarget.startsWith(realPrefix)) {
      return { status: "security_violation", reason: `${relName}:symlink_escape` }
    }
  } catch (err) {
    return { status: "infra_error", reason: `${relName}:${err?.code ?? "IO_ERROR"}` }
  }
  return { status: "ok", target }
}

export function loadArtifactDirectoryState(gateArtifactsDir, { fsImpl = fs } = {}) {
  const presentArtifacts = []
  const artifactIntegrity = {}
  const producerManifests = {}
  const duplicateProducerManifests = []
  const invalidManifestFiles = []

  if (!gateArtifactsDir || !fsImpl.existsSync(gateArtifactsDir)) {
    return { presentArtifacts, artifactIntegrity, producerManifests, duplicateProducerManifests, invalidManifestFiles }
  }

  for (const entry of fsImpl.readdirSync(gateArtifactsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dirPath = path.join(gateArtifactsDir, entry.name)
    const missingArtifacts = []
    const hashMismatches = []
    const securityViolations = []
    const infrastructureErrors = []
    const verifiedLogMarkers = {}
    let files = []
    let totalBytes = 0
    let realDirPath = path.resolve(dirPath)

    try {
      realDirPath = fsImpl.realpathSync(dirPath)
      const rawEntries = fsImpl.readdirSync(dirPath, { recursive: true })
      for (const f of rawEntries) {
        const p = path.join(dirPath, String(f))
        const lst = fsImpl.lstatSync(p)
        if (!lst.isSymbolicLink() && lst.isFile()) {
          files.push(p)
          totalBytes += lst.size
        }
      }
    } catch (err) {
      infrastructureErrors.push(`${entry.name}:${err?.code ?? "IO_ERROR"}`)
    }

    const manifestInspect = safeInspectArtifactFile(dirPath, realDirPath, "provenance.json", fsImpl)
    if (manifestInspect.status === "security_violation") {
      securityViolations.push(manifestInspect.reason)
    } else if (manifestInspect.status === "infra_error") {
      infrastructureErrors.push(manifestInspect.reason)
    } else if (manifestInspect.status === "ok") {
      let rawManifest
      try {
        rawManifest = fsImpl.readFileSync(manifestInspect.target, "utf8")
      } catch (err) {
        infrastructureErrors.push(`provenance.json:${err?.code ?? "IO_ERROR"}`)
      }
      if (rawManifest !== undefined) {
        try {
          const parsed = JSON.parse(rawManifest)
          if (parsed && typeof parsed.jobId === "string") {
            parsed._sourceArtifact = entry.name
            if (producerManifests[parsed.jobId]) {
              duplicateProducerManifests.push(parsed.jobId)
            } else {
              producerManifests[parsed.jobId] = parsed
            }
            if (parsed.fileHashes && typeof parsed.fileHashes === "object") {
              for (const [relName, expectedHash] of Object.entries(parsed.fileHashes)) {
                const inspected = safeInspectArtifactFile(dirPath, realDirPath, relName, fsImpl)
                if (inspected.status === "security_violation") {
                  securityViolations.push(inspected.reason)
                  continue
                }
                if (inspected.status === "infra_error") {
                  infrastructureErrors.push(inspected.reason)
                  continue
                }
                if (inspected.status === "missing") {
                  missingArtifacts.push(inspected.reason)
                  continue
                }
                if (expectedHash == null || String(expectedHash).trim() === "") {
                  missingArtifacts.push(`${relName}:missing_hash`)
                  continue
                }
                if (!/^[a-f0-9]{64}$/.test(String(expectedHash))) {
                  missingArtifacts.push(`${relName}:invalid_hash_format`)
                  continue
                }
                try {
                  if (sha256File(inspected.target, fsImpl) !== expectedHash) {
                    hashMismatches.push(`${relName}:sha256_mismatch`)
                  }
                } catch (err) {
                  infrastructureErrors.push(`${relName}:${err?.code ?? "IO_ERROR"}`)
                }
              }
            }
            const def = PRODUCER_DEFINITIONS[parsed.jobId]
            if (def) {
              verifiedLogMarkers[parsed.jobId] = {}
              for (const spec of def.tests) {
                const logInspect = safeInspectArtifactFile(dirPath, realDirPath, spec.logFile, fsImpl)
                if (logInspect.status === "security_violation") {
                  securityViolations.push(logInspect.reason)
                  verifiedLogMarkers[parsed.jobId][spec.logFile] = []
                } else if (logInspect.status === "infra_error") {
                  infrastructureErrors.push(logInspect.reason)
                  verifiedLogMarkers[parsed.jobId][spec.logFile] = []
                } else if (logInspect.status === "ok") {
                  try {
                    const content = fsImpl.readFileSync(logInspect.target, "utf8")
                    verifiedLogMarkers[parsed.jobId][spec.logFile] = findLineStartMarkers(content, spec.markers).matched
                  } catch (err) {
                    infrastructureErrors.push(`${spec.logFile}:${err?.code ?? "IO_ERROR"}`)
                    verifiedLogMarkers[parsed.jobId][spec.logFile] = []
                  }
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
    }

    presentArtifacts.push(entry.name)
    artifactIntegrity[entry.name] = {
      exists: files.length > 0,
      fileCount: files.length,
      byteLength: totalBytes,
      missingArtifacts,
      hashMismatches,
      securityViolations,
      infrastructureErrors,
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
function isTransientException(err, depth = 0, seen = new Set()) {
  if (!err || typeof err !== "object" || depth > 6 || seen.has(err)) return false
  seen.add(err)
  if (err.code) {
    const c = String(err.code).toUpperCase()
    if (c === 'ECONNREFUSED' || c === 'ETIMEDOUT' || c === 'ENOTFOUND' ||
        c === 'ESOCKETTIMEDOUT' || c === 'ECONNRESET' || c === 'EAI_AGAIN' ||
        c === 'ENETUNREACH' || c === 'EHOSTUNREACH' || c === 'EPIPE' ||
        c === 'UND_ERR' || c === 'ERR_HTTP_INVALID_RESPONSE') return true
  }
  const msg = String(err?.message ?? '').toLowerCase()
  if (/network|connect|timeout|timed out|etimedout|socket hang up|econn|eai_|und_err/.test(msg)) return true
  if (err.cause) return isTransientException(err.cause, depth + 1, seen)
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
        const normalized = normalizeAcceptanceError(err, "INFRA_VERIFICATION_ERROR")
        if (!isTransientException(err)) {
          throw Object.assign(new Error(normalized.message), {
            code: normalized.code,
            causeCode: normalized.causeCode,
            cause: err,
          })
        }
        lastErr = Object.assign(new Error(normalized.message), {
          code: "INFRA_VERIFICATION_ERROR",
          causeCode: normalized.causeCode,
          cause: err,
        })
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
        let accessHidden = Boolean(res.headers?.get?.("x-github-sso"))
        if (!accessHidden) {
          try {
            const bodyText = await res.text()
            if (/must have admin rights|not accessible|bad credentials|saml|sso|permission|forbidden|requires authentication/i.test(bodyText)) {
              accessHidden = true
            }
          } catch { /* ignore body read errors on 404 */ }
        }
        lastErr.code = accessHidden ? "INFRA_VERIFICATION_ERROR" : "MISSING_PRODUCER_EVIDENCE"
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
    const attempt = manifest?.runAttempt
    if (!isPositiveInteger(attempt)) {
      proofs[jobId] = { error: `Invalid manifest runAttempt=${String(attempt ?? "none")}`, code: "MISSING_PRODUCER_EVIDENCE" }
      continue
    }
    try {
      if (!attemptCache.has(attempt)) {
        const allJobs = []
        let malformedApiError = null
        for (let page = 1; page <= 10; page++) {
          const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100${page > 1 ? `&page=${page}` : ""}`
          const res = await fetchOkWithRetry(url)
          let json
          try {
            json = await res.json()
          } catch {
            malformedApiError = `Malformed GitHub Actions API JSON response for attempt ${attempt}`
            break
          }
          if (!json || !Array.isArray(json.jobs)) {
            malformedApiError = `Malformed GitHub Actions API jobs response for attempt ${attempt}`
            break
          }
          allJobs.push(...json.jobs)
          if (!Number.isSafeInteger(json.total_count) || allJobs.length >= json.total_count || json.jobs.length === 0) {
            break
          }
        }
        if (malformedApiError) {
          proofs[jobId] = { error: malformedApiError, code: "INFRA_VERIFICATION_ERROR" }
          continue
        }
        attemptCache.set(attempt, allJobs)
      }
      const jobs = attemptCache.get(attempt)
      const matches = jobs.filter((j) => j?.name === def.jobWorkflowName)
      if (matches.length === 0) {
        proofs[jobId] = { error: `Expected 1 job named '${def.jobWorkflowName}' in attempt ${attempt}, found 0`, code: "MISSING_PRODUCER_EVIDENCE" }
        continue
      }
      if (matches.length > 1) {
        proofs[jobId] = { error: `Expected 1 job named '${def.jobWorkflowName}' in attempt ${attempt}, found ${matches.length}`, code: "PROVENANCE_IDENTITY_MISMATCH" }
        continue
      }
      const job = matches[0]
      let resolvedRunAttempt
      if (job.run_attempt === undefined) {
        // Attempt-scoped endpoint (/actions/runs/{runId}/attempts/{attempt}/jobs)
        // may omit job.run_attempt per GitHub REST schema; only undefined falls back.
        resolvedRunAttempt = attempt
      } else if (isPositiveInteger(job.run_attempt)) {
        resolvedRunAttempt = job.run_attempt
      } else {
        proofs[jobId] = {
          error: `Invalid GitHub API job.run_attempt=${String(job.run_attempt)} for attempt ${attempt}`,
          code: "PROVENANCE_IDENTITY_MISMATCH",
        }
        continue
      }
      const proof = {
        jobId,
        jobWorkflowName: job.name,
        githubJobId: job.id,
        runId: String(job.run_id),
        runAttempt: resolvedRunAttempt,
        status: job.status,
        conclusion: job.conclusion,
      }
      if (job.status === "timed_out" || job.conclusion === "timed_out") {
        proof.code = "INFRA_VERIFICATION_ERROR"
      } else if (job.status !== "completed") {
        proof.code = "MISSING_PRODUCER_EVIDENCE"
      } else if (job.conclusion === "failure") {
        proof.code = "TEST_FAILURE"
      } else if (job.conclusion !== "success") {
        // cancelled, skipped, neutral, action_required, unknown, etc.: no success evidence.
        proof.code = "MISSING_PRODUCER_EVIDENCE"
      }
      proofs[jobId] = proof
    } catch (err) {
      const normalized = normalizeAcceptanceError(err, err && err.status === 404 ? "MISSING_PRODUCER_EVIDENCE" : "INFRA_VERIFICATION_ERROR")
      proofs[jobId] = {
        error: normalized.message,
        code: normalized.code,
        ...(normalized.causeCode ? { causeCode: normalized.causeCode } : {}),
      }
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
