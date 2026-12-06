/**
 * Producer-side provenance generator (PRODUCER-PROVENANCE-v2).
 * Reads real tee'd test execution logs, verifies that every expected test
 * actually emitted its real PASS markers, computes SHA-256 content hashes for
 * all evidence files, and writes provenance.json. Never fabricates PASS markers.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export const PRODUCER_DEFINITIONS = {
  "b22-browser-core": {
    tests: [
      {
        id: "foundation-medusa-cli:b22",
        logFile: "b22-core.log",
        markers: [
          "PASS Medusa 2.21.2 CLI db:migrate:",
          "PASS B22 test fixture:",
          "PASS B06 disposable native activation",
          "PASS B22 Chrome: Organization notification settings",
          "PASS B22 real audit relay:",
          "PASS B22 native HTTP negative:",
        ],
      },
    ],
  },
  "b22-browser-admin-vehicle-verify": {
    tests: [
      {
        id: "vehicle-browser-axe",
        logFile: "vehicle-axe.log",
        markers: ["PASS vehicle-browser-axe.test.ts"],
      },
      {
        id: "admin-smtp-chrome",
        logFile: "admin-smtp.log",
        markers: [
          "PASS B22 test fixture:",
          "PASS B06 disposable native activation",
          "PASS B22 Chrome: native Admin SMTP same-origin MFA/grant GET200",
        ],
      },
      {
        id: "foundation-medusa-cli:verification",
        logFile: "verification.log",
        markers: [
          "PASS Medusa 2.21.2 CLI db:migrate:",
          "PASS SMTP native boot:",
          "PASS exact-DB scope:",
        ],
      },
    ],
  },
}

function sha256File(filePath) {
  const hash = createHash("sha256")
  hash.update(fs.readFileSync(filePath))
  return hash.digest("hex")
}

export function buildProducerProvenance({
  jobId,
  workflowName,
  gitHeadSha,
  prHeadSha,
  baseSha,
  mergeRef,
  runId,
  runAttempt,
  artifactDir,
}) {
  const def = PRODUCER_DEFINITIONS[jobId]
  if (!def) {
    throw new Error(`Unknown producer jobId: ${jobId}`)
  }
  if (!artifactDir || !fs.existsSync(artifactDir)) {
    throw new Error(`Producer artifactDir missing: ${artifactDir}`)
  }

  const expectedTests = def.tests.map((t) => t.id)
  const executedTests = []
  const actualResults = {}
  const markers = []
  const evidenceFiles = []
  const fileHashes = {}

  for (const spec of def.tests) {
    const logPath = path.join(artifactDir, spec.logFile)
    if (!fs.existsSync(logPath)) {
      throw new Error(`Missing real execution log '${spec.logFile}' for test '${spec.id}'`)
    }
    const stat = fs.statSync(logPath)
    if (stat.size <= 0) {
      throw new Error(`Empty execution log '${spec.logFile}' for test '${spec.id}'`)
    }
    const content = fs.readFileSync(logPath, "utf8")
    for (const marker of spec.markers) {
      if (!content.includes(marker)) {
        throw new Error(`Test '${spec.id}' log '${spec.logFile}' missing required real marker: ${marker}`)
      }
      markers.push(marker)
    }
    executedTests.push(spec.id)
    actualResults[spec.id] = "PASS"
    evidenceFiles.push(spec.logFile)
    fileHashes[spec.logFile] = sha256File(logPath)
  }

  return {
    schema: "PRODUCER-PROVENANCE-v2",
    jobId,
    workflowName,
    gitHeadSha,
    prHeadSha,
    baseSha,
    mergeRef,
    runId: String(runId),
    runAttempt: Number(runAttempt),
    expectedTests,
    executedTests,
    actualResults,
    markers,
    evidenceFiles,
    fileHashes,
    generatedAt: new Date().toISOString(),
  }
}

function main() {
  const jobId = process.env.PRODUCER_JOB_ID
  const artifactDir = process.env.PRODUCER_ARTIFACT_DIR
  const payload = buildProducerProvenance({
    jobId,
    workflowName: process.env.GITHUB_WORKFLOW ?? "Identity Organization Foundation",
    gitHeadSha: process.env.GIT_HEAD_SHA,
    prHeadSha: process.env.PR_HEAD_SHA,
    baseSha: process.env.PR_BASE_SHA,
    mergeRef: process.env.MERGE_REF,
    runId: process.env.RUN_ID,
    runAttempt: process.env.RUN_ATTEMPT,
    artifactDir,
  })
  const outPath = path.join(artifactDir, "provenance.json")
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`PASS produce-provenance [${jobId}]: verified ${payload.executedTests.length} test(s), ${payload.markers.length} marker(s), ${payload.evidenceFiles.length} hashed file(s)`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("produce-provenance.mjs")) {
  main()
}
