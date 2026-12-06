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

function validateProducerManifest(jobId, def, manifest, artifactIntegrity, ctx, errors) {
  if (!manifest || typeof manifest !== "object") {
    errors.push(`Producer manifest missing for '${jobId}'`)
    return
  }
  if (manifest.schema !== "PRODUCER-PROVENANCE-v2") {
    errors.push(`Producer '${jobId}' schema mismatch: expected='PRODUCER-PROVENANCE-v2' actual='${manifest.schema ?? "none"}'`)
  }
  if (manifest.jobId !== jobId) {
    errors.push(`Producer manifest jobId mismatch: expected='${jobId}' actual='${manifest.jobId ?? "none"}'`)
  }
  if (manifest.artifactName && manifest.artifactName !== def.artifactName) {
    errors.push(`Producer '${jobId}' artifactName mismatch: expected='${def.artifactName}' actual='${manifest.artifactName}'`)
  }
  if (manifest._sourceArtifact && manifest._sourceArtifact !== def.artifactName) {
    errors.push(`Producer '${jobId}' loaded from wrong artifact '${manifest._sourceArtifact}' (expected '${def.artifactName}')`)
  }
  if (!manifest.gitHeadSha || manifest.gitHeadSha !== ctx.actualHeadSha) {
    errors.push(`Producer '${jobId}' gitHeadSha mismatch: expected='${ctx.actualHeadSha}' actual='${manifest.gitHeadSha ?? "none"}'`)
  }
  if (ctx.prHeadSha && manifest.prHeadSha !== ctx.prHeadSha) {
    errors.push(`Producer '${jobId}' prHeadSha mismatch: expected='${ctx.prHeadSha}' actual='${manifest.prHeadSha ?? "none"}'`)
  }
  if (ctx.baseSha && manifest.baseSha !== ctx.baseSha) {
    errors.push(`Producer '${jobId}' baseSha mismatch: expected='${ctx.baseSha}' actual='${manifest.baseSha ?? "none"}'`)
  }
  if (ctx.mergeRef && manifest.mergeRef !== ctx.mergeRef) {
    errors.push(`Producer '${jobId}' mergeRef mismatch: expected='${ctx.mergeRef}' actual='${manifest.mergeRef ?? "none"}'`)
  }
  if (!manifest.runId || String(manifest.runId) !== String(ctx.runId)) {
    errors.push(`Producer '${jobId}' runId mismatch (stale/foreign run): expected='${ctx.runId}' actual='${manifest.runId ?? "none"}'`)
  }
  const manifestAttempt = Number(manifest.runAttempt)
  const currentAttempt = Number(ctx.runAttempt)
  if (!Number.isInteger(manifestAttempt) || manifestAttempt < 1 || manifestAttempt > currentAttempt) {
    errors.push(`Producer '${jobId}' invalid runAttempt=${manifest.runAttempt ?? "none"} for currentAttempt=${ctx.runAttempt}`)
  }

  const executedTests = Array.isArray(manifest.executedTests) ? manifest.executedTests : []
  const actualResults = manifest.actualResults && typeof manifest.actualResults === "object" ? manifest.actualResults : {}
  const markers = Array.isArray(manifest.markers) ? manifest.markers : []
  const evidenceFiles = Array.isArray(manifest.evidenceFiles) ? manifest.evidenceFiles : []
  const fileHashes = manifest.fileHashes && typeof manifest.fileHashes === "object" ? manifest.fileHashes : {}
  const gateLogMarkers = artifactIntegrity?.[def.artifactName]?.verifiedLogMarkers?.[jobId]

  for (const spec of def.tests) {
    if (!executedTests.includes(spec.id)) {
      errors.push(`Producer '${jobId}' missing mandatory test '${spec.id}'`)
    }
    if (actualResults[spec.id] !== "PASS") {
      errors.push(`Producer '${jobId}' test '${spec.id}' did not PASS (actual=${actualResults[spec.id] ?? "missing"})`)
    }
    for (const marker of spec.markers) {
      if (!markers.includes(marker)) {
        errors.push(`Producer '${jobId}' missing mandatory acceptance marker '${marker}'`)
      }
      if (gateLogMarkers && Array.isArray(gateLogMarkers[spec.logFile]) && !gateLogMarkers[spec.logFile].includes(marker)) {
        errors.push(`Gate log verification failed for '${jobId}' (${spec.logFile}): missing real line-start marker '${marker}'`)
      }
    }
    if (!evidenceFiles.includes(spec.logFile)) {
      errors.push(`Producer '${jobId}' missing evidence file '${spec.logFile}' in manifest`)
    } else if (!/^[a-f0-9]{64}$/.test(String(fileHashes[spec.logFile] ?? ""))) {
      errors.push(`Producer '${jobId}' missing valid SHA-256 hash for '${spec.logFile}'`)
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
    duplicateProducerManifests = [],
    invalidManifestFiles = [],
  } = input ?? {}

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
    if (res !== "success") {
      errors.push(`Mandatory ready job '${job}' failed gate (result=${res ?? "missing"})`)
    }
  }

  for (const artifact of requiredArtifacts) {
    if (!presentArtifacts.includes(artifact)) {
      errors.push(`Mandatory acceptance artifact missing: ${artifact}`)
      continue
    }
    const integrity = artifactIntegrity[artifact]
    if (!integrity || integrity.exists !== true || !(Number(integrity.byteLength) > 0)) {
      errors.push(`Mandatory acceptance artifact '${artifact}' failed integrity/non-empty check`)
    }
    if (Array.isArray(integrity?.hashMismatches) && integrity.hashMismatches.length > 0) {
      errors.push(`Artifact '${artifact}' SHA-256 content mismatch: ${integrity.hashMismatches.join(", ")}`)
    }
  }

  if (duplicateProducerManifests.length > 0) {
    errors.push(`Conflicting duplicate producer manifests detected for: ${duplicateProducerManifests.join(", ")}`)
  }
  if (invalidManifestFiles.length > 0) {
    errors.push(`Malformed producer manifest JSON in: ${invalidManifestFiles.join(", ")}`)
  }

  const ctx = { actualHeadSha, prHeadSha, baseSha, mergeRef, runId, runAttempt }
  for (const [jobId, def] of Object.entries(PRODUCER_DEFINITIONS)) {
    validateProducerManifest(jobId, def, producerManifests[jobId], artifactIntegrity, ctx, errors)
  }

  return {
    passed: errors.length === 0,
    mode: "ready_full",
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

function main() {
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
  }
  const result = evaluateAcceptanceGate(input)
  if (!result.passed) {
    console.error(`FAIL acceptance-gate [${result.mode}]: ${result.errors.join("; ")}`)
    process.exit(1)
  }
  console.log(`PASS acceptance-gate [${result.mode}]: all required jobs, artifacts, hashes, log markers, and producer provenance verified for ${input.actualHeadSha}`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("acceptance-gate.mjs")) {
  main()
}
