/**
 * Fail-closed final acceptance gate evaluator for Identity Organization Foundation.
 * Never infers PASS from missing, cancelled, skipped-when-required, stale,
 * unverified-provenance, or mismatched-SHA evidence.
 */
import fs from "node:fs"
import path from "node:path"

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

export const MANDATORY_PRODUCER_SPECS = {
  "b22-browser-core": {
    requiredMarkers: ["B22_CORE_PASS"],
    requiredTests: ["foundation-medusa-cli:b22"],
    requiredArtifact: "b22-core-provenance",
  },
  "b22-browser-admin-vehicle-verify": {
    requiredMarkers: ["VEHICLE_AXE_PASS", "ADMIN_SMTP_PASS", "VERIFICATION_PASS"],
    requiredTests: ["vehicle-browser-axe", "admin-smtp-chrome", "foundation-medusa-cli:verification"],
    requiredArtifact: "b22-admin-smtp-chrome-http-pg16",
  },
}

function validateProducerManifest(jobId, spec, manifest, ctx, errors) {
  if (!manifest || typeof manifest !== "object") {
    errors.push(`Producer manifest missing for '${jobId}'`)
    return
  }
  if (manifest.jobId !== jobId) {
    errors.push(`Producer manifest jobId mismatch: expected='${jobId}' actual='${manifest.jobId ?? "none"}'`)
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
  const expectedTests = Array.isArray(manifest.expectedTests) && manifest.expectedTests.length > 0
    ? manifest.expectedTests
    : spec.requiredTests
  for (const t of expectedTests) {
    if (!executedTests.includes(t)) {
      errors.push(`Producer '${jobId}' missing executed test '${t}' in manifest`)
    }
  }
  for (const t of spec.requiredTests) {
    if (!executedTests.includes(t)) {
      errors.push(`Producer '${jobId}' missing mandatory baseline test '${t}'`)
    }
  }
  const markers = Array.isArray(manifest.markers) ? manifest.markers : []
  for (const m of spec.requiredMarkers) {
    if (!markers.includes(m)) {
      errors.push(`Producer '${jobId}' missing mandatory acceptance marker '${m}'`)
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

  // Static & build must always succeed on PRs (including draft / docs-only)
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

  // Ready non-docs-only PR: every single ready job must be 'success'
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
  }

  const ctx = { actualHeadSha, prHeadSha, baseSha, mergeRef, runId, runAttempt }
  for (const [jobId, spec] of Object.entries(MANDATORY_PRODUCER_SPECS)) {
    validateProducerManifest(jobId, spec, producerManifests[jobId], ctx, errors)
  }

  return {
    passed: errors.length === 0,
    mode: "ready_full",
    errors,
  }
}

function loadArtifactDirectoryState(gateArtifactsDir) {
  const presentArtifacts = []
  const artifactIntegrity = {}
  const producerManifests = {}

  if (!gateArtifactsDir || !fs.existsSync(gateArtifactsDir)) {
    return { presentArtifacts, artifactIntegrity, producerManifests }
  }

  for (const entry of fs.readdirSync(gateArtifactsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dirPath = path.join(gateArtifactsDir, entry.name)
    const files = fs.readdirSync(dirPath, { recursive: true })
      .map((f) => path.join(dirPath, String(f)))
      .filter((p) => fs.statSync(p).isFile())
    const totalBytes = files.reduce((acc, f) => acc + fs.statSync(f).size, 0)
    presentArtifacts.push(entry.name)
    artifactIntegrity[entry.name] = { exists: files.length > 0, fileCount: files.length, byteLength: totalBytes }

    const manifestPath = path.join(dirPath, "provenance.json")
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        if (parsed && typeof parsed.jobId === "string") {
          producerManifests[parsed.jobId] = parsed
        }
      } catch (err) {
        // Leave manifest missing so evaluateAcceptanceGate fails closed
      }
    }
  }

  return { presentArtifacts, artifactIntegrity, producerManifests }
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
  }
  const result = evaluateAcceptanceGate(input)
  if (!result.passed) {
    console.error(`FAIL acceptance-gate [${result.mode}]: ${result.errors.join("; ")}`)
    process.exit(1)
  }
  console.log(`PASS acceptance-gate [${result.mode}]: all required jobs, artifacts, and provenance verified for ${input.actualHeadSha}`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("acceptance-gate.mjs")) {
  main()
}
