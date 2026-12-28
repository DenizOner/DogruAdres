/**
 * Producer-side provenance generator (PRODUCER-PROVENANCE-v2).
 * Reads real tee'd test execution logs, verifies that every expected test
 * actually emitted its exact line-start PASS markers, computes SHA-256 content
 * hashes for all evidence files, and writes provenance.json.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export const PRODUCER_DEFINITIONS = {
  "b22-browser-core": {
    artifactName: "b22-core-provenance",
    jobWorkflowName: "Chrome Core — Store, Buyer, Seller & Document Scanner",
    tests: [
      {
        id: "foundation-medusa-cli:b22",
        logFile: "b22-core.log",
        markers: [
          "PASS Medusa 2.21.2 CLI db:migrate: Foundation discovered and ledger recorded on disposable PG16",
          "PASS B22 test fixture: two native primary identities prepared for existing signed R1 preflight",
          "PASS B06 disposable native activation via existing R1 CAS/readback; TEST_FIXTURE NOT_AUTHORITY",
          "PASS B22 Chrome: M0 canonical Person private mobile GET",
          "PASS B22 native Mercur product workflow: draft persisted",
          "PASS B22 Chrome: Organization notification settings real keyboard activation",
          "PASS B22 Chrome/HTTPS/PG16: verified Owner initial Store applications GET simulated 503",
          "PASS B22 Chrome: Owner Store draft saved, edited, reloaded",
          "PASS B22 real audit relay: Owner 30-day closing/withdrawal delivered to Index",
        ],
      },
    ],
  },
  "b22-audit-recovery": {
    artifactName: "b22-audit-recovery-provenance",
    jobWorkflowName: "B22 Audit Lease & Native Worker Recovery — isolated PG16",
    tests: [
      {
        id: "audit-worker-recovery:isolated",
        logFile: "b22-audit-recovery.log",
        markers: [
          "PASS Medusa 2.21.2 CLI db:migrate: Foundation discovered and ledger recorded on disposable PG16",
          "PASS B22 isolated audit fixture: native User/AuthIdentity, protected Owner, Organization, verified Member invitation, revoke and membership change; four canonical pending audit/outbox event types",
          "PASS B22 audit real ACK: committed receipt lost, PG16 delivered, exactly one Index record, stale ACK rejected",
          "PASS B22 audit natural lease: DB clock 60s, new token, attempt=2, stale denial, noncommitted ACK recovery and one Index record",
          "PASS B22 audit native scheduler and crash restart: true Medusa cron, PostgreSQL-enforced natural lease expiry, stale token denial, durable ACK and one Index record",
          "PASS B22 isolated audit recovery: lost ACK, natural 60s PG16 lease expiry, task-owned SIGKILL and native Medusa cron verified on a separate disposable database",
        ],
      },
    ],
  },
  "b22-browser-admin-vehicle-verify": {
    artifactName: "b22-admin-vehicle-provenance",
    jobWorkflowName: "B22 Chrome — Vehicle, Admin SMTP & Verification",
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
          "PASS B22 native HTTP negative:",
        ],
      },
      {
        id: "b19-notifications-pg16",
        logFile: "b19-notifications.log",
        markers: ["PASS B19 real Chrome/HTTPS/PG16:"],
      },
    ],
  },
}

export function findLineStartMarkers(content, requiredMarkers) {
  const lines = String(content).split(/\r?\n/)
  const matched = []
  const missing = []
  const evidence = {}

  for (const marker of requiredMarkers) {
    const idx = lines.findIndex((line) => line.trimStart().startsWith(marker))
    if (idx >= 0) {
      matched.push(marker)
      evidence[marker] = { lineNumber: idx + 1, line: lines[idx].trim().slice(0, 200) }
    } else {
      missing.push(marker)
    }
  }

  return { matched, missing, evidence }
}

function sha256File(filePath) {
  const hash = createHash("sha256")
  hash.update(fs.readFileSync(filePath))
  return hash.digest("hex")
}

export function parseB22ScenarioTiming(content) {
  const lines = String(content).split(/\r?\n/)
  const eventPrefix = "B22_SCENARIO_TIMING "
  const summaryPrefix = "B22_SCENARIO_TIMING_SUMMARY "
  const eventLines = lines.filter((line) => line.startsWith(eventPrefix))
  const summaryLines = lines.filter((line) => line.startsWith(summaryPrefix))
  if (eventLines.length === 0 || summaryLines.length !== 1) {
    throw new Error("B22 scenario timing evidence missing or ambiguous")
  }

  const events = []
  let previousElapsed = 0
  for (let i = 0; i < eventLines.length; i++) {
    let event
    try {
      event = JSON.parse(eventLines[i].slice(eventPrefix.length))
    } catch {
      throw new Error("B22 scenario timing event JSON invalid")
    }
    if (!event || event.version !== 1 || event.index !== i + 1 ||
        !Number.isSafeInteger(event.elapsedMs) || event.elapsedMs < 0 ||
        !Number.isSafeInteger(event.sincePreviousMs) || event.sincePreviousMs < 0 ||
        event.elapsedMs < previousElapsed ||
        event.sincePreviousMs !== event.elapsedMs - previousElapsed ||
        typeof event.marker !== "string" || !event.marker.startsWith("PASS B22") ||
        event.marker.length > 400) {
      throw new Error("B22 scenario timing event invalid at index " + String(i + 1))
    }
    previousElapsed = event.elapsedMs
    events.push({
      index: event.index,
      elapsedMs: event.elapsedMs,
      sincePreviousMs: event.sincePreviousMs,
      marker: event.marker,
    })
  }

  let summary
  try {
    summary = JSON.parse(summaryLines[0].slice(summaryPrefix.length))
  } catch {
    throw new Error("B22 scenario timing summary JSON invalid")
  }
  if (!summary || summary.version !== 1 ||
      summary.markerCount !== events.length ||
      !Number.isSafeInteger(summary.durationMs) || summary.durationMs < previousElapsed ||
      summary.durationMs < 1 || summary.exitCode !== 0 || summary.exitSignal !== null) {
    throw new Error("B22 scenario timing summary invalid or incomplete")
  }

  return {
    schema: "B22-SCENARIO-TIMING-v1",
    markerCount: events.length,
    durationMs: summary.durationMs,
    events,
  }
}

export function parseStrictRunAttempt(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`Invalid runAttempt: ${String(value)}`)
    }
    return value
  }
  if (typeof value === "string") {
    if (!/^[1-9]\d*$/.test(value)) {
      throw new Error(`Invalid runAttempt: ${value}`)
    }
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new Error(`Invalid runAttempt: ${value}`)
    }
    return parsed
  }
  throw new Error(`Invalid runAttempt: ${String(value)}`)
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
  requireB22ScenarioTiming = false,
}) {
  const def = PRODUCER_DEFINITIONS[jobId]
  if (!def) {
    throw new Error(`Unknown producer jobId: ${jobId}`)
  }
  if (!artifactDir || !fs.existsSync(artifactDir)) {
    throw new Error(`Producer artifactDir missing: ${artifactDir}`)
  }

  const parsedRunAttempt = parseStrictRunAttempt(runAttempt)

  const expectedTests = def.tests.map((t) => t.id)
  const executedTests = []
  const actualResults = {}
  const markers = []
  const markerEvidence = {}
  const evidenceFiles = []
  let b22ScenarioTiming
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
    if (jobId === "b22-browser-core" && spec.id === "foundation-medusa-cli:b22") {
      const hasTimingEvidence = content.split(/\r?\n/).some((line) =>
        line.startsWith("B22_SCENARIO_TIMING ") ||
        line.startsWith("B22_SCENARIO_TIMING_SUMMARY ")
      )
      if (requireB22ScenarioTiming || hasTimingEvidence) {
        b22ScenarioTiming = parseB22ScenarioTiming(content)
      }
    }
    const parsed = findLineStartMarkers(content, spec.markers)
    if (parsed.missing.length > 0) {
      throw new Error(
        `Test '${spec.id}' log '${spec.logFile}' missing required line-start marker(s): ${parsed.missing.join(", ")}`
      )
    }
    for (const marker of parsed.matched) {
      markers.push(marker)
      markerEvidence[marker] = { file: spec.logFile, ...parsed.evidence[marker] }
    }
    executedTests.push(spec.id)
    actualResults[spec.id] = "PASS"
    evidenceFiles.push(spec.logFile)
    fileHashes[spec.logFile] = sha256File(logPath)
  }

  return {
    schema: "PRODUCER-PROVENANCE-v2",
    jobId,
    jobWorkflowName: def.jobWorkflowName,
    artifactName: def.artifactName,
    workflowName,
    gitHeadSha,
    prHeadSha,
    baseSha,
    mergeRef,
    runId: String(runId),
    runAttempt: parsedRunAttempt,
    expectedTests,
    executedTests,
    actualResults,
    markers,
    markerEvidence,
    ...(b22ScenarioTiming ? { performance: { scenarioTiming: b22ScenarioTiming } } : {}),
    evidenceFiles,
    fileHashes,
    generatedAt: new Date().toISOString(),
  }
}

function main() {
  const jobId = process.env.PRODUCER_JOB_ID
  const artifactDir = process.env.PRODUCER_ARTIFACT_DIR
  if (jobId === "b22-browser-core" && process.env.B22_SCENARIO_TIMING_REQUIRED !== "true") {
    throw new Error("B22 scenario timing provenance must be explicitly required by the workflow")
  }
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
    requireB22ScenarioTiming: jobId === "b22-browser-core",
  })
  const outPath = path.join(artifactDir, "provenance.json")
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`PASS produce-provenance [${jobId}]: verified ${payload.executedTests.length} test(s), ${payload.markers.length} line-start marker(s), ${payload.evidenceFiles.length} hashed file(s)`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("produce-provenance.mjs")) {
  main()
}
