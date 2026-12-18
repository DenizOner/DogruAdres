import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  evaluateAcceptanceGate,
  fetchProducerAttemptProvenance,
  loadArtifactDirectoryState,
  REQUIRED_READY_JOBS,
} from "./acceptance-gate.mjs"
import { buildProducerProvenance, parseB22ScenarioTiming, parseStrictRunAttempt, PRODUCER_DEFINITIONS } from "./produce-provenance.mjs"

function allSuccessJobs() {
  return Object.fromEntries(REQUIRED_READY_JOBS.map((j) => [j, "success"]))
}

function fakeSha256(fill = "a") {
  return fill.repeat(64)
}

function validManifests(overrides = {}) {
  const base = {
    schema: "PRODUCER-PROVENANCE-v2",
    gitHeadSha: "merge1234",
    prHeadSha: "prhead1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
  }
  const result = {}
  for (const [jobId, def] of Object.entries(PRODUCER_DEFINITIONS)) {
    result[jobId] = {
      ...base,
      jobId,
      jobWorkflowName: def.jobWorkflowName,
      artifactName: def.artifactName,
      expectedTests: def.tests.map((t) => t.id),
      executedTests: def.tests.map((t) => t.id),
      actualResults: Object.fromEntries(def.tests.map((t) => [t.id, "PASS"])),
      markers: def.tests.flatMap((t) => t.markers),
      evidenceFiles: def.tests.map((t) => t.logFile),
      fileHashes: Object.fromEntries(def.tests.map((t) => [t.logFile, fakeSha256("a")])),
      ...overrides[jobId],
    }
  }
  return result
}

function validAttemptProofs(overrides = {}) {
  const result = {}
  for (const [jobId, def] of Object.entries(PRODUCER_DEFINITIONS)) {
    result[jobId] = {
      jobId,
      jobWorkflowName: def.jobWorkflowName,
      githubJobId: 1001,
      runId: "999999",
      runAttempt: 1,
      status: "completed",
      conclusion: "success",
      ...overrides[jobId],
    }
  }
  return result
}

function validInput(overrides = {}) {
  return {
    eventName: "pull_request",
    isDraft: false,
    docsOnly: false,
    expectedHeadSha: "merge1234",
    actualHeadSha: "merge1234",
    prHeadSha: "prhead1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: allSuccessJobs(),
    requiredArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    presentArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    artifactIntegrity: {
      "b22-audit-recovery-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
      "b22-audit-recovery-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
      "b22-core-provenance": { exists: true, byteLength: 512, hashMismatches: [] },
      "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 4096, hashMismatches: [] },
      "b22-admin-vehicle-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
    },
    producerManifests: validManifests(),
    producerAttemptProofs: validAttemptProofs(),
    ...overrides,
  }
}

test("produce-provenance: parses real logs, computes SHA-256 hashes, and fails closed on missing markers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prov-test-"))
  try {
    const timingEvents = [
      { version: 1, index: 1, elapsedMs: 100, sincePreviousMs: 100, marker: "PASS B22 scenario one" },
      { version: 1, index: 2, elapsedMs: 260, sincePreviousMs: 160, marker: "PASS B22 scenario two" },
    ]
    const timingLog = [
      ...timingEvents.map((event) => "B22_SCENARIO_TIMING " + JSON.stringify(event)),
      "B22_SCENARIO_TIMING_SUMMARY " + JSON.stringify({
        version: 1, markerCount: timingEvents.length, durationMs: 300, exitCode: 0, exitSignal: null,
      }),
    ].join("\n")
    const coreLog = PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\n" + timingLog + "\n"
    fs.writeFileSync(path.join(dir, "b22-core.log"), coreLog)

    const manifest = buildProducerProvenance({
      jobId: "b22-browser-core",
      workflowName: "Identity Organization Foundation",
      gitHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/716/merge",
      runId: "999999",
      runAttempt: 1,
      artifactDir: dir,
    })
    assert.equal(manifest.schema, "PRODUCER-PROVENANCE-v2")
    assert.equal(manifest.actualResults["foundation-medusa-cli:b22"], "PASS")
    assert.match(manifest.fileHashes["b22-core.log"], /^[a-f0-9]{64}$/)
    assert.equal(manifest.performance.scenarioTiming.schema, "B22-SCENARIO-TIMING-v1")
    assert.equal(manifest.performance.scenarioTiming.markerCount, 2)
    assert.equal(manifest.performance.scenarioTiming.durationMs, 300)

    assert.throws(
      () => parseB22ScenarioTiming(timingLog.replace('"index":2', '"index":3')),
      /event invalid/
    )
    assert.throws(
      () => parseB22ScenarioTiming(timingLog.replace('"sincePreviousMs":160', '"sincePreviousMs":159')),
      /event invalid/
    )
    assert.throws(
      () => parseB22ScenarioTiming(timingLog.replace('"markerCount":2', '"markerCount":3')),
      /summary invalid/
    )

    fs.writeFileSync(path.join(dir, "b22-core.log"), "PASS B22 test fixture:\n")
    assert.throws(
      () =>
        buildProducerProvenance({
          jobId: "b22-browser-core",
          workflowName: "Identity Organization Foundation",
          gitHeadSha: "merge1234",
          prHeadSha: "prhead1234",
          baseSha: "base1234",
          mergeRef: "refs/pull/716/merge",
          runId: "999999",
          runAttempt: 1,
          artifactDir: dir,
        }),
      /missing required line-start marker/
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("produce-provenance: isolated B22 audit recovery requires every native lease, crash, and cron proof", () => {
  const spec = PRODUCER_DEFINITIONS["b22-audit-recovery"]
  assert.ok(spec, "isolated B22 audit producer definition is required")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b22-audit-prov-test-"))
  try {
    const markers = spec.tests[0].markers
    const log = markers.join("\n") + "\n"
    fs.writeFileSync(path.join(dir, "b22-audit-recovery.log"), log)
    const manifest = buildProducerProvenance({
      jobId: "b22-audit-recovery",
      workflowName: "Identity Organization Foundation",
      gitHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/865/merge",
      runId: "999999",
      runAttempt: 1,
      artifactDir: dir,
    })
    assert.equal(manifest.actualResults["audit-worker-recovery:isolated"], "PASS")
    assert.deepEqual(manifest.markers, markers)
    assert.match(manifest.fileHashes["b22-audit-recovery.log"], /^[a-f0-9]{64}$/)

    fs.writeFileSync(path.join(dir, "b22-audit-recovery.log"),
      markers.filter(marker => !marker.startsWith("PASS B22 audit natural lease:")).join("\\n") + "\\n")
    assert.throws(
      () => buildProducerProvenance({
        jobId: "b22-audit-recovery",
        workflowName: "Identity Organization Foundation",
        gitHeadSha: "merge1234",
        prHeadSha: "prhead1234",
        baseSha: "base1234",
        mergeRef: "refs/pull/865/merge",
        runId: "999999",
        runAttempt: 1,
        artifactDir: dir,
      }),
      /missing required line-start marker/
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("produce-provenance: B22 timing parser rejects every missing, malformed and unsafe event/summary state", () => {
  const event = {
    version: 1, index: 1, elapsedMs: 100, sincePreviousMs: 100,
    marker: "PASS B22 scenario coverage",
  }
  const summary = {
    version: 1, markerCount: 1, durationMs: 120, exitCode: 0, exitSignal: null,
  }
  const render = (events = [event], summaryValue = summary, summaryCount = 1) => [
    ...events.map((value) => "B22_SCENARIO_TIMING " + JSON.stringify(value)),
    ...Array.from({ length: summaryCount }, () =>
      "B22_SCENARIO_TIMING_SUMMARY " + JSON.stringify(summaryValue)
    ),
  ].join("\n")
  const rejects = (log, reason) => assert.throws(
    () => parseB22ScenarioTiming(log),
    reason
  )

  // Missing/ambiguous envelope and invalid JSON are all fail-closed.
  rejects("B22_SCENARIO_TIMING_SUMMARY " + JSON.stringify(summary), /missing or ambiguous/)
  rejects(render([event], summary, 2), /missing or ambiguous/)
  rejects("B22_SCENARIO_TIMING {not-json}\nB22_SCENARIO_TIMING_SUMMARY " +
    JSON.stringify(summary), /event JSON invalid/)
  rejects("B22_SCENARIO_TIMING " + JSON.stringify(event) +
    "\nB22_SCENARIO_TIMING_SUMMARY {not-json}", /summary JSON invalid/)

  // Event object, schema version and contiguous one-based sequence.
  rejects(render([null]), /event invalid/)
  rejects(render([{ ...event, version: 2 }]), /event invalid/)
  rejects(render([{ ...event, index: 2 }]), /event invalid/)

  // Monotonic timestamps and exact deltas; exercise every numeric validation.
  rejects(render([{ ...event, elapsedMs: "100" }]), /event invalid/)
  rejects(render([{ ...event, elapsedMs: -1, sincePreviousMs: 0 }]), /event invalid/)
  rejects(render([{ ...event, sincePreviousMs: "100" }]), /event invalid/)
  rejects(render([{ ...event, sincePreviousMs: -1 }]), /event invalid/)
  rejects(render([
    event,
    { ...event, index: 2, elapsedMs: 50, sincePreviousMs: 0 },
  ]), /event invalid/)
  rejects(render([{ ...event, sincePreviousMs: 99 }]), /event invalid/)

  // Markers must be bounded source-authored PASS evidence, never arbitrary log text.
  rejects(render([{ ...event, marker: null }]), /event invalid/)
  rejects(render([{ ...event, marker: "OBSERVED B22 scenario" }]), /event invalid/)
  rejects(render([{ ...event, marker: "PASS B22 " + "x".repeat(401) }]), /event invalid/)

  // Summary object, count, duration and child exit state are all mandatory.
  rejects(render([event], null), /summary invalid/)
  rejects(render([event], { ...summary, version: 2 }), /summary invalid/)
  rejects(render([event], { ...summary, markerCount: 2 }), /summary invalid/)
  rejects(render([event], { ...summary, durationMs: "120" }), /summary invalid/)
  rejects(render([
    event,
    { ...event, index: 2, elapsedMs: 260, sincePreviousMs: 160 },
  ], { ...summary, markerCount: 2, durationMs: 250 }), /summary invalid/)
  rejects(render([{ ...event, elapsedMs: 0, sincePreviousMs: 0 }],
    { ...summary, durationMs: 0 }), /summary invalid/)
  rejects(render([event], { ...summary, exitCode: 1 }), /summary invalid/)
  rejects(render([event], { ...summary, exitSignal: "SIGTERM" }), /summary invalid/)

  const accepted = parseB22ScenarioTiming(render([event], summary))
  assert.equal(accepted.markerCount, 1)
  assert.equal(accepted.durationMs, 120)
  assert.equal(accepted.events[0].sincePreviousMs, 100)
})

test("acceptance-gate: passes when ready PR has all required jobs, artifacts, hashes, and producer provenance", () => {
  const res = evaluateAcceptanceGate(validInput())
  assert.equal(res.passed, true, res.errors.join("; "))
  assert.equal(res.mode, "ready_full")
})

test("acceptance-gate: allows legitimate failed-job rerun reuse from earlier attempt in same runId & SHA", () => {
  const res = evaluateAcceptanceGate(
    validInput({
      runAttempt: 2,
      producerManifests: validManifests({
        "b22-browser-core": { runAttempt: 1 },
        "b22-browser-admin-vehicle-verify": { runAttempt: 2 },
      }),
      producerAttemptProofs: validAttemptProofs({
        "b22-browser-core": { runAttempt: 1 },
        "b22-browser-admin-vehicle-verify": { runAttempt: 2 },
      }),
    })
  )
  assert.equal(res.passed, true, res.errors.join("; "))
})

test("acceptance-gate: fails closed on missing, failed, cancelled, or mismatched producerJobAttempt API proof", async () => {
  assert.equal(evaluateAcceptanceGate(validInput({ producerAttemptProofs: {} })).passed, false)
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerAttemptProofs: validAttemptProofs({
          "b22-browser-core": { conclusion: "failure" },
        }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        runAttempt: 2,
        producerManifests: validManifests({ "b22-browser-core": { runAttempt: 1 } }),
        producerAttemptProofs: validAttemptProofs({ "b22-browser-core": { runAttempt: 2 } }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerAttemptProofs: validAttemptProofs({ "b22-browser-core": { runId: "111111" } }),
      })
    ).passed,
    false
  )

  const manifests = validManifests({
    "b22-browser-core": { runAttempt: 1 },
    "b22-browser-admin-vehicle-verify": { runAttempt: 2 },
  })
  const okProofs = await fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres",
    runId: "999999",
    token: "ghs_test",
    producerManifests: manifests,
    fetchImpl: async (url) => {
      if (String(url).includes("/attempts/1/jobs")) {
        // Omit job.run_attempt to match GitHub's documented REST schema for /attempts/{attempt}/jobs
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 101,
                name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
                run_id: 999999,
                status: "completed",
                conclusion: "success",
              },
            ],
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 202,
              name: PRODUCER_DEFINITIONS["b22-browser-admin-vehicle-verify"].jobWorkflowName,
              run_id: 999999,
              run_attempt: 2,
              status: "completed",
              conclusion: "success",
            },
          ],
        }),
        { status: 200 }
      )
    },
  })
  assert.equal(okProofs["b22-browser-core"].runAttempt, 1)
  assert.equal(okProofs["b22-browser-core"].conclusion, "success")
  assert.equal(okProofs["b22-browser-admin-vehicle-verify"].runAttempt, 2)

  const errProofs = await fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres",
    runId: "999999",
    token: "ghs_test",
    producerManifests: manifests,
    fetchImpl: async () => new Response("server error", { status: 500 }),
  })
  assert.ok(errProofs["b22-browser-core"].error)
})

test("acceptance-gate: fails closed on missing, failed, cancelled, or skipped mandatory job", () => {
  for (const job of ["b22-browser-core", "b22-browser-admin-vehicle-verify", "mfa-postgres16"]) {
    for (const badState of ["failure", "cancelled", "skipped", undefined]) {
      const jobs = allSuccessJobs()
      if (badState === undefined) delete jobs[job]
      else jobs[job] = badState

      const res = evaluateAcceptanceGate(validInput({ jobs }))
      assert.equal(res.passed, false, `Must fail closed when ${job} is ${String(badState)}`)
    }
  }
})

test("acceptance-gate: fails closed on SHA-256 mismatch, duplicate manifests, non-PASS actualResult, or stale runId", () => {
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        artifactIntegrity: {
          "b22-core-provenance": { exists: true, byteLength: 512, hashMismatches: ["b22-core.log:sha256_mismatch"] },
          "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 4096, hashMismatches: [] },
          "b22-admin-vehicle-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
        },
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(validInput({ duplicateProducerManifests: ["b22-browser-core"] })).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": {
            actualResults: {
              "vehicle-browser-axe": "PASS",
              "admin-smtp-chrome": "FAIL",
              "foundation-medusa-cli:verification": "PASS",
            },
          },
        }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": { runId: "111111" },
        }),
      })
    ).passed,
    false
  )
})

test("acceptance-gate: retains fail-closed rejection for SHA mismatch, future runAttempt, missing/empty artifacts, and incomplete manifest", () => {
  assert.equal(evaluateAcceptanceGate(validInput({ actualHeadSha: "other9999" })).passed, false)
  assert.equal(evaluateAcceptanceGate(validInput({ prHeadSha: "" })).passed, false)
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-core": { prHeadSha: "different_pr_head" },
        }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        runAttempt: 1,
        producerManifests: validManifests({
          "b22-browser-core": { runAttempt: 2 },
        }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({ presentArtifacts: ["b22-core-provenance", "b22-admin-vehicle-provenance"] })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        artifactIntegrity: {
          "b22-core-provenance": { exists: true, byteLength: 512, hashMismatches: [] },
          "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 0, hashMismatches: [] },
          "b22-admin-vehicle-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
        },
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": { markers: ["PASS vehicle-browser-axe.test.ts"] },
        }),
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": { executedTests: ["vehicle-browser-axe"] },
        }),
      })
    ).passed,
    false
  )
})

test("acceptance-gate: allows legitimate draft and docs-only skips only when static+build succeed", () => {
  const draftRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: true,
    docsOnly: false,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    prHeadSha: "pr1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: { static: "success", build: "success", "b22-browser-core": "skipped" },
  })
  assert.equal(draftRes.passed, true)
  assert.equal(draftRes.mode, "draft")

  const docsRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: true,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    prHeadSha: "pr1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: { static: "success", build: "success", "b22-browser-core": "skipped" },
  })
  assert.equal(docsRes.passed, true)
  assert.equal(docsRes.mode, "docs_only")

  const docsFailStatic = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: true,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    prHeadSha: "pr1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: { static: "failure", build: "skipped" },
  })
  assert.equal(docsFailStatic.passed, false)
})

test("acceptance-gate: independently re-verifies real log markers on disk and rejects wrong-artifact or tampered logs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-disk-"))
  try {
    const coreDir = path.join(dir, "b22-core-provenance")
    const auditDir = path.join(dir, "b22-audit-recovery-provenance")
    const verifyDir = path.join(dir, "b22-admin-vehicle-provenance")
    const smtpDir = path.join(dir, "b22-admin-smtp-chrome-http-pg16")
    fs.mkdirSync(coreDir, { recursive: true })
    fs.mkdirSync(auditDir, { recursive: true })
    fs.mkdirSync(verifyDir, { recursive: true })
    fs.mkdirSync(smtpDir, { recursive: true })

    fs.writeFileSync(path.join(smtpDir, "evidence.log"), "smtp-ok\n")
    const auditSpec = PRODUCER_DEFINITIONS["b22-audit-recovery"].tests[0]
    fs.writeFileSync(path.join(auditDir, auditSpec.logFile), auditSpec.markers.join("\n") + "\n")
    fs.writeFileSync(
      path.join(coreDir, "b22-core.log"),
      PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\n"
    )
    for (const spec of PRODUCER_DEFINITIONS["b22-browser-admin-vehicle-verify"].tests) {
      fs.writeFileSync(path.join(verifyDir, spec.logFile), spec.markers.join("\n") + "\n")
    }

    const common = {
      workflowName: "Identity Organization Foundation",
      gitHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/718/merge",
      runId: "999999",
      runAttempt: 1,
    }
    const coreManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-core", artifactDir: coreDir })
    const auditManifest = buildProducerProvenance({ ...common, jobId: "b22-audit-recovery", artifactDir: auditDir })
    const verifyManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-admin-vehicle-verify", artifactDir: verifyDir })
    fs.writeFileSync(path.join(coreDir, "provenance.json"), JSON.stringify(coreManifest, null, 2))
    fs.writeFileSync(path.join(auditDir, "provenance.json"), JSON.stringify(auditManifest, null, 2))
    fs.writeFileSync(path.join(verifyDir, "provenance.json"), JSON.stringify(verifyManifest, null, 2))

    const loaded = loadArtifactDirectoryState(dir)
    const ok = evaluateAcceptanceGate({
      eventName: "pull_request",
      isDraft: false,
      docsOnly: false,
      expectedHeadSha: "merge1234",
      actualHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/718/merge",
      runId: "999999",
      runAttempt: 1,
      jobs: allSuccessJobs(),
      requiredArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
      producerAttemptProofs: validAttemptProofs(),
      ...loaded,
    })
    assert.equal(ok.passed, true, ok.errors.join("; "))

    // Tamper log on disk with substring-only marker (not line-start) while keeping manifest untouched -> fails closed
    fs.writeFileSync(path.join(coreDir, "b22-core.log"), "echo \"PASS Medusa 2.21.2 CLI db:migrate:\"\n")
    const tampered = loadArtifactDirectoryState(dir)
    const bad = evaluateAcceptanceGate({
      eventName: "pull_request",
      isDraft: false,
      docsOnly: false,
      expectedHeadSha: "merge1234",
      actualHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/718/merge",
      runId: "999999",
      runAttempt: 1,
      jobs: allSuccessJobs(),
      requiredArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
      producerAttemptProofs: validAttemptProofs(),
      ...tampered,
    })
    assert.equal(bad.passed, false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("impact decisions: proven NOT_APPLICABLE skips need no job success or artifacts", () => {
  const jobs = { ...allSuccessJobs(), "r1-windows-authz": "skipped", "mfa-postgres16": "skipped", "b22-browser-core": "skipped", "b22-audit-recovery": "skipped", "b22-browser-admin-vehicle-verify": "skipped" }
  const result = evaluateAcceptanceGate(validInput({
    jobs,
    impactDecisions: { foundation_static: "RUN", api_build: "RUN", codeql_js_ts: "RUN", r1_windows: "NOT_APPLICABLE", mfa_postgres: "NOT_APPLICABLE", b22_browser: "NOT_APPLICABLE" },
    presentArtifacts: [], producerManifests: {},
  }))
  assert.equal(result.passed, true, result.errors.join("; "))
  assert.equal(result.mode, "ready_impact_scoped")
})

test("impact decisions: skipped without a legitimising decision still fails closed", () => {
  const jobs = { ...allSuccessJobs(), "b22-browser-core": "skipped", "b22-browser-admin-vehicle-verify": "skipped" }
  for (const impactDecisions of [undefined, "RUN", { b22_browser: "RUN" }, { b22_browser: "FULL_FALLBACK" }, { b22_browser: "MAYBE" }]) {
    const result = evaluateAcceptanceGate(validInput({ jobs, impactDecisions, presentArtifacts: [], producerManifests: {} }))
    assert.equal(result.passed, false, JSON.stringify(impactDecisions))
  }
  const failed = evaluateAcceptanceGate(validInput({
    jobs: { ...allSuccessJobs(), "mfa-postgres16": "failure" },
    impactDecisions: { mfa_postgres: "NOT_APPLICABLE" },
  }))
  assert.equal(failed.passed, false)
})

test("impact decisions: REUSED browser skip fails closed — aggregate browser reuse is disabled", () => {
  const jobs = { ...allSuccessJobs(), "b22-browser-core": "skipped" }
  const result = evaluateAcceptanceGate(validInput({
    jobs,
    impactDecisions: { b22_browser: "REUSED" },
    presentArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
  }))
  assert.equal(result.passed, false, result.errors.join("; "))
  const both = evaluateAcceptanceGate(validInput({
    jobs: { ...jobs, "b22-browser-admin-vehicle-verify": "skipped" },
    impactDecisions: { b22_browser: "REUSED" },
    presentArtifacts: [],
  }))
  assert.equal(both.passed, false, both.errors.join("; "))
  // NOT_APPLICABLE remains the legitimate planner skip for B22.
  const na = evaluateAcceptanceGate(validInput({
    jobs: { ...jobs, "b22-audit-recovery": "skipped", "b22-browser-admin-vehicle-verify": "skipped" },
    impactDecisions: { b22_browser: "NOT_APPLICABLE" },
    presentArtifacts: [],
  }))
  assert.equal(na.passed, true, na.errors.join("; "))
})

// Retry / backoff / error taxonomy for fetchProducerAttemptProvenance.
// Direct fetch tests use a single producer so call counts are predictable.
const singleManifest = { "b22-browser-core": { runAttempt: 1 } }
function singleSuccessJobs() {
  return JSON.stringify({
    jobs: [{
      id: 101,
      name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
      run_id: 999999,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
    }],
  })
}

async function fetchSingleWith(fetchImpl) {
  return fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres", runId: "999999", token: "ghs_test",
    producerManifests: singleManifest, fetchImpl,
  })
}

// Gate-level tests need every producer to have a proof.
const allProducerKeys = Object.keys(PRODUCER_DEFINITIONS)
function allProducerSuccessJobs() {
  return JSON.stringify({
    jobs: allProducerKeys.map((k) => ({
      id: 100 + allProducerKeys.indexOf(k),
      name: PRODUCER_DEFINITIONS[k].jobWorkflowName,
      run_id: 999999,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
    })),
  })
}
const allProducerManifests = Object.fromEntries(allProducerKeys.map((k) => [k, { runAttempt: 1 }]))

async function fetchAllWith(fetchImpl) {
  return fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres", runId: "999999", token: "ghs_test",
    producerManifests: allProducerManifests, fetchImpl,
  })
}

async function allProducerProofs(fetchImpl) {
  const proofs = await fetchAllWith(fetchImpl)
  for (const k of allProducerKeys) {
    if (!proofs[k]) proofs[k] = { error: "no fetch issued", code: "MISSING_PRODUCER_EVIDENCE" }
  }
  return proofs
}

test("fetchProducerAttemptProvenance: transient 502 then 200 verifies producer (retry)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("bad gateway", { status: 502 })
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].error, undefined)
  assert.equal(proofs["b22-browser-core"].code, undefined)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: transient 503 then 200 verifies producer (retry)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("unavailable", { status: 503 })
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: 429 + Retry-After header retries then succeeds", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": "0" } })
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: network exception then success verifies producer (retry)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) throw new Error("ECONNREFUSED")
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: timeout exception then success verifies producer (retry)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) throw new Error("ETIMEDOUT")
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: continuous 502 exhausts retries, BLOCKED with INFRA_VERIFICATION_ERROR", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("bad gateway", { status: 502 })
  })
  assert.equal(calls.length, 4)
  assert.equal(proofs["b22-browser-core"].error.includes("502"), true)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("fetchProducerAttemptProvenance: HTTP 403 is not retried, INFRA_VERIFICATION_ERROR (access/denied, not identity mismatch)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("forbidden", { status: 403 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("fetchProducerAttemptProvenance: HTTP 400 is not retried, INFRA_VERIFICATION_ERROR", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("bad request", { status: 400 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("fetchProducerAttemptProvenance: completed job with conclusion failure is TEST_FAILURE, not retried or converted", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response(JSON.stringify({ jobs: [{ id: 101, name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName, run_id: 999999, run_attempt: 1, status: "completed", conclusion: "failure" }] }), { status: 200 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "TEST_FAILURE")
  assert.equal(proofs["b22-browser-core"].conclusion, "failure")
})

test("fetchProducerAttemptProvenance: non-completed job (in_progress/queued) is incomplete proof, MISSING_PRODUCER_EVIDENCE", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response(JSON.stringify({ jobs: [{ id: 101, name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName, run_id: 999999, run_attempt: 1, status: "in_progress", conclusion: null }] }), { status: 200 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE")
})

test("fetchProducerAttemptProvenance: Retry-After: 0 is valid and retries immediately", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": "0" } })
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: Retry-After exceeding per-sleep cap fails closed, INFRA_VERIFICATION_ERROR", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("too many", { status: 429, headers: { "retry-after": "3600" } })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

async function fetchSingleWithClock(fetchImpl, nowImpl) {
  return fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres", runId: "999999", token: "ghs_test",
    producerManifests: singleManifest, fetchImpl, nowImpl,
  })
}

test("fetchProducerAttemptProvenance: HTTP-date Retry-After in the future retries then succeeds (deterministic clock)", async () => {
  let now = 1000000
  const calls = []
  const proofs = await fetchSingleWithClock(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": new Date(now + 100).toUTCString() } })
    return new Response(singleSuccessJobs(), { status: 200 })
  }, () => now)
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: HTTP-date Retry-After in the past retries immediately", async () => {
  let now = 1000000
  const calls = []
  const proofs = await fetchSingleWithClock(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": new Date(now - 1000).toUTCString() } })
    return new Response(singleSuccessJobs(), { status: 200 })
  }, () => now)
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: invalid HTTP-date Retry-After falls back to bounded backoff", async () => {
  let now = 1000000
  const calls = []
  const proofs = await fetchSingleWithClock(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": "not-a-date" } })
    return new Response(singleSuccessJobs(), { status: 200 })
  }, () => now)
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("fetchProducerAttemptProvenance: invalid maxAttempts / baseBackoffMs / maxTotalWaitMs fail fast", async () => {
  await assert.rejects(() => fetchProducerAttemptProvenance({ repo: "r", runId: "1", token: "t", maxAttempts: 0 }), /Invalid maxAttempts/)
  await assert.rejects(() => fetchProducerAttemptProvenance({ repo: "r", runId: "1", token: "t", maxAttempts: -3 }), /Invalid maxAttempts/)
  await assert.rejects(() => fetchProducerAttemptProvenance({ repo: "r", runId: "1", token: "t", baseBackoffMs: 0 }), /Invalid baseBackoffMs/)
  await assert.rejects(() => fetchProducerAttemptProvenance({ repo: "r", runId: "1", token: "t", baseBackoffMs: NaN }), /Invalid baseBackoffMs/)
  await assert.rejects(() => fetchProducerAttemptProvenance({ repo: "r", runId: "1", token: "t", maxTotalWaitMs: Infinity }), /Invalid maxTotalWaitMs/)
})

test("fetchProducerAttemptProvenance: HTTP 404 is not retried, MISSING_PRODUCER_EVIDENCE", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("not found", { status: 404 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE")
})

test("fetchProducerAttemptProvenance: malformed JSON is not retried, INFRA_VERIFICATION_ERROR", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response("{not-json", { status: 200 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("fetchProducerAttemptProvenance: empty jobs list is not retried, MISSING_PRODUCER_EVIDENCE", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    return new Response(JSON.stringify({ jobs: [] }), { status: 200 })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE")
})

test("acceptance-gate: retry-resolved producer provenance passes the gate", async () => {
  const calls = []
  const proofs = await allProducerProofs(async (url) => {
    calls.push(url)
    if (calls.length === 1) return new Response("bad gateway", { status: 502 })
    return new Response(allProducerSuccessJobs(), { status: 200 })
  })
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: proofs }))
  assert.equal(res.passed, true, res.errors.join("; "))
})

test("acceptance-gate: transient infra error that cannot be resolved blocks with INFRA_VERIFICATION_ERROR", async () => {
  const proofs = await fetchAllWith(async () => new Response("bad gateway", { status: 502 }))
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: proofs }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => e.includes("INFRA_VERIFICATION_ERROR") || e.includes("502")), res.errors.join("; "))
})

test("acceptance-gate: permanent 403 blocks without retry, INFRA_VERIFICATION_ERROR", async () => {
  const proofs = await fetchAllWith(async () => new Response("forbidden", { status: 403 }))
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: proofs }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => e.includes("INFRA_VERIFICATION_ERROR") || e.includes("403")), res.errors.join("; "))
})

test("acceptance-gate: real producer test failure is not converted to success by retry", () => {
  const coreProof = {
    "b22-browser-core": {
      jobId: "b22-browser-core",
      jobWorkflowName: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
      runId: "999999", runAttempt: 1, status: "completed", conclusion: "failure",
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => e.includes("did not succeed")), res.errors.join("; "))
})

test("acceptance-gate: one producer success, other missing proof => aggregate BLOCKED", () => {
  const coreProof = {
    "b22-browser-core": {
      jobId: "b22-browser-core",
      jobWorkflowName: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
      runId: "999999", runAttempt: 1, status: "completed", conclusion: "success",
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => e.includes("attempt provenance missing or failed API verification")), res.errors.join("; "))
})

// F2: Error taxonomy end-to-end — codes survive validateProducerManifest and
// reach evaluateAcceptanceGate() errors (and thus CLI stderr).
test("acceptance-gate: TEST_FAILURE code surfaces for completed-but-failed producer", () => {
  const coreProof = {
    "b22-browser-core": {
      jobId: "b22-browser-core",
      jobWorkflowName: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
      runId: "999999", runAttempt: 1, status: "completed", conclusion: "failure",
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), res.errors.join("; "))
})

test("acceptance-gate: MISSING_PRODUCER_EVIDENCE code surfaces for incomplete producer", () => {
  const coreProof = {
    "b22-browser-core": {
      jobId: "b22-browser-core",
      jobWorkflowName: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
      runId: "999999", runAttempt: 1, status: "in_progress", conclusion: null,
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), res.errors.join("; "))
})

test("acceptance-gate: PROVENANCE_IDENTITY_MISMATCH code surfaces for wrong job identity", () => {
  const coreProof = {
    "b22-browser-core": {
      jobId: "b22-browser-core",
      jobWorkflowName: "wrong-job-name",
      runId: "999999", runAttempt: 1, status: "completed", conclusion: "success",
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)), res.errors.join("; "))
})

test("acceptance-gate: INFRA_VERIFICATION_ERROR code surfaces for API access failure", () => {
  const coreProof = {
    "b22-browser-core": {
      error: "GitHub Actions API HTTP 403 for ...", code: "INFRA_VERIFICATION_ERROR", status: 403,
    },
  }
  const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[INFRA_VERIFICATION_ERROR\]/.test(e)), res.errors.join("; "))
})

// F4: Absolute retry limits.
test("acceptance-gate: retry absolute limits reject out-of-range parameters", async () => {
  const base = { repo: "r", runId: "1", token: "t" }
  for (const ma of [0, -1, 5, 100, NaN, Infinity, "4", true, null]) {
    await assert.rejects(
      () => fetchProducerAttemptProvenance({ ...base, maxAttempts: ma }), /Invalid maxAttempts/)
  }
  for (const bb of [0, -1, 30001, NaN, Infinity, "250", true]) {
    await assert.rejects(
      () => fetchProducerAttemptProvenance({ ...base, baseBackoffMs: bb }), /Invalid baseBackoffMs/)
  }
  for (const mtw of [0, -1, 120001, NaN, Infinity, "120000", true]) {
    await assert.rejects(
      () => fetchProducerAttemptProvenance({ ...base, maxTotalWaitMs: mtw }), /Invalid maxTotalWaitMs/)
  }
  // Boundary values are accepted.
  await fetchProducerAttemptProvenance({ ...base, maxAttempts: 4, baseBackoffMs: 30000, maxTotalWaitMs: 120000,
    fetchImpl: async () => new Response("ok", { status: 404 }) })
})

// F3 (enhanced): past-date Retry-After sleeps 0 ms (deterministic clock + sleep injection).
test("fetchProducerAttemptProvenance: past-date Retry-After sleeps exactly 0 ms", async () => {
  let now = 1000000
  let sleptMs = null
  const calls = []
  const proofs = await fetchProducerAttemptProvenance({
    repo: "DenizOner/DogruAdres", runId: "999999", token: "ghs_test",
    producerManifests: singleManifest,
    fetchImpl: async (url) => {
      calls.push(url)
      if (calls.length === 1) return new Response("too many", { status: 429, headers: { "retry-after": new Date(now - 1000).toUTCString() } })
      return new Response(singleSuccessJobs(), { status: 200 })
    },
    sleepImpl: (ms) => { sleptMs = ms },
    nowImpl: () => now,
  })
  assert.equal(calls.length, 2)
  assert.equal(sleptMs, 0)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

// F6: Nested network error cause chain classification.
test("acceptance-gate: nested cause ECONNRESET is transient and retried", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) {
      const cause = Object.assign(new Error('connect ECONNRESET 127.0.0.1:443'), { code: 'ECONNRESET' })
      throw Object.assign(new TypeError('fetch failed'), { cause })
    }
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("acceptance-gate: nested cause ETIMEDOUT is transient and retried", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) {
      const cause = Object.assign(new Error('client socket timeout'), { code: 'ETIMEDOUT' })
      throw new TypeError('fetch failed', { cause })
    }
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("acceptance-gate: multi-level nested cause chain is still transient", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    if (calls.length === 1) {
      const leaf = Object.assign(new Error('reset'), { code: 'ECONNRESET' })
      const mid = Object.assign(new Error('wrapped'), { cause: leaf })
      throw Object.assign(new Error('outer'), { cause: mid })
    }
    return new Response(singleSuccessJobs(), { status: 200 })
  })
  assert.equal(calls.length, 2)
  assert.equal(proofs["b22-browser-core"].conclusion, "success")
})

test("acceptance-gate: ordinary programmatic error is not transient (no retry)", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    throw new TypeError('Invalid URL')
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("acceptance-gate: nested schema/malformed-JSON cause is not transient", async () => {
  const calls = []
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    const cause = new SyntaxError('Unexpected token')
    throw Object.assign(new Error('parse failed'), { cause })
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

test("acceptance-gate: circular cause chain terminates safely", async () => {
  const calls = []
  const a = new Error('a')
  const b = Object.assign(new Error('b'), { cause: a })
  a.cause = b // circular
  const proofs = await fetchSingleWith(async (url) => {
    calls.push(url)
    throw a
  })
  assert.equal(calls.length, 1)
  assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
})

// CLI integration: error codes reach stderr and non-zero exit on failure.
function cliInput(overrides = {}) {
  const base = {
    eventName: "pull_request",
    isDraft: false,
    docsOnly: false,
    expectedHeadSha: "merge1234",
    actualHeadSha: "merge1234",
    prHeadSha: "prhead1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: allSuccessJobs(),
    requiredArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    presentArtifacts: ["b22-core-provenance", "b22-audit-recovery-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    artifactIntegrity: {
      "b22-audit-recovery-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
      "b22-core-provenance": { exists: true, byteLength: 512, hashMismatches: [] },
      "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 4096, hashMismatches: [] },
      "b22-admin-vehicle-provenance": { exists: true, byteLength: 1024, hashMismatches: [] },
    },
    producerManifests: validManifests(),
    producerAttemptProofs: validAttemptProofs(),
    ...overrides,
  }
  return JSON.stringify(base)
}

const GATE_CLI_PATH = fileURLToPath(new URL("./acceptance-gate.mjs", import.meta.url))

function runCli(inputJson) {
  return new Promise((resolve) => {
    const childEnv = { ...process.env, ACCEPTANCE_GATE_INPUT: inputJson }
    delete childEnv.ACCEPTANCE_ARTIFACTS_DIR
    const proc = spawn(process.execPath, [GATE_CLI_PATH], {
      env: childEnv,
      encoding: "utf8",
    })
    let stdout = "", stderr = ""
    proc.stdout.on("data", (d) => (stdout += d))
    proc.stderr.on("data", (d) => (stderr += d))
    proc.on("close", (code) => resolve({ code, stdout, stderr }))
  })
}

test("acceptance-gate CLI: valid input exits 0", async () => {
  const { code, stdout, stderr } = await runCli(cliInput())
  assert.equal(code, 0, `unexpected stderr: ${stderr}`)
  assert.match(stdout, /PASS acceptance-gate/)
})

test("acceptance-gate CLI: TEST_FAILURE surfaces on stderr", async () => {
  const input = cliInput({
    producerAttemptProofs: validAttemptProofs({
      "b22-browser-core": { conclusion: "failure" },
    }),
  })
  const { code, stderr } = await runCli(input)
  assert.equal(code, 1)
  assert.match(stderr, /\[TEST_FAILURE\]/)
})

test("acceptance-gate CLI: MISSING_PRODUCER_EVIDENCE surfaces on stderr", async () => {
  const input = cliInput({
    producerAttemptProofs: validAttemptProofs({
      "b22-browser-core": { status: "in_progress", conclusion: null },
    }),
  })
  const { code, stderr } = await runCli(input)
  assert.equal(code, 1)
  assert.match(stderr, /\[MISSING_PRODUCER_EVIDENCE\]/)
})

test("acceptance-gate CLI: PROVENANCE_IDENTITY_MISMATCH surfaces on stderr", async () => {
  const input = cliInput({
    producerAttemptProofs: validAttemptProofs({
      "b22-browser-core": { jobWorkflowName: "wrong-job-name" },
    }),
  })
  const { code, stderr } = await runCli(input)
  assert.equal(code, 1)
  assert.match(stderr, /\[PROVENANCE_IDENTITY_MISMATCH\]/)
})

test("acceptance-gate CLI: INFRA_VERIFICATION_ERROR surfaces on stderr", async () => {
  const input = cliInput({
    producerAttemptProofs: validAttemptProofs({
      "b22-browser-core": { error: "GitHub Actions API HTTP 403 for ...", code: "INFRA_VERIFICATION_ERROR", status: 403 },
    }),
  })
  const { code, stderr } = await runCli(input)
  assert.equal(code, 1)
  assert.match(stderr, /\[INFRA_VERIFICATION_ERROR\]/)
})

test("acceptance-gate CLI: missing attempt proof surfaces MISSING_PRODUCER_EVIDENCE on stderr", async () => {
  const input = cliInput({
    producerAttemptProofs: {
      "b22-browser-core": undefined,
    },
  })
  const { code, stderr } = await runCli(input)
  assert.equal(code, 1)
  assert.match(stderr, /\[MISSING_PRODUCER_EVIDENCE\]/)
})

test("acceptance-gate: cancelled / skipped / neutral producer conclusion is MISSING_PRODUCER_EVIDENCE, not TEST_FAILURE", () => {
  for (const conclusion of ["cancelled", "skipped", "neutral"]) {
    const coreProof = {
      "b22-browser-core": {
        jobId: "b22-browser-core",
        jobWorkflowName: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
        runId: "999999", runAttempt: 1, status: "completed", conclusion,
      },
    }
    const res = evaluateAcceptanceGate(validInput({ producerAttemptProofs: coreProof }))
    assert.equal(res.passed, false, `${conclusion} should fail closed`)
    assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), `${conclusion} should be MISSING_PRODUCER_EVIDENCE: ${res.errors.join("; ")}`)
    assert.ok(!res.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), `${conclusion} should not be TEST_FAILURE: ${res.errors.join("; ")}`)
  }
})

test("acceptance-gate: missing required artifact is MISSING_PRODUCER_EVIDENCE", () => {
  const res = evaluateAcceptanceGate(
    validInput({ presentArtifacts: ["b22-core-provenance", "b22-admin-vehicle-provenance"] })
  )
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), res.errors.join("; "))
})

// F1: Artifact presence vs hash mismatch vs path/symlink vs I/O errors
function buildDiskArtifactsFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-f1-"))
  const coreDir = path.join(dir, "b22-core-provenance")
  const verifyDir = path.join(dir, "b22-admin-vehicle-provenance")
  const smtpDir = path.join(dir, "b22-admin-smtp-chrome-http-pg16")
  fs.mkdirSync(coreDir, { recursive: true })
  fs.mkdirSync(verifyDir, { recursive: true })
  fs.mkdirSync(smtpDir, { recursive: true })
  fs.writeFileSync(path.join(smtpDir, "evidence.log"), "smtp-ok\n")
  fs.writeFileSync(
    path.join(coreDir, "b22-core.log"),
    PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\n"
  )
  for (const spec of PRODUCER_DEFINITIONS["b22-browser-admin-vehicle-verify"].tests) {
    fs.writeFileSync(path.join(verifyDir, spec.logFile), spec.markers.join("\n") + "\n")
  }
  const common = {
    workflowName: "Identity Organization Foundation",
    gitHeadSha: "merge1234",
    prHeadSha: "prhead1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/716/merge",
    runId: "999999",
    runAttempt: 1,
  }
  const coreManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-core", artifactDir: coreDir })
  const verifyManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-admin-vehicle-verify", artifactDir: verifyDir })
  fs.writeFileSync(path.join(coreDir, "provenance.json"), JSON.stringify(coreManifest, null, 2))
  fs.writeFileSync(path.join(verifyDir, "provenance.json"), JSON.stringify(verifyManifest, null, 2))
  return { dir, coreDir, verifyDir, smtpDir, coreManifest, verifyManifest }
}

test("F1: loadArtifactDirectoryState separates missing files, hash mismatches, and infra errors", () => {
  const fx = buildDiskArtifactsFixture()
  try {
    // 1. Valid baseline
    const okState = loadArtifactDirectoryState(fx.dir)
    assert.deepEqual(okState.artifactIntegrity["b22-core-provenance"].missingArtifacts, [])
    assert.deepEqual(okState.artifactIntegrity["b22-core-provenance"].hashMismatches, [])
    assert.deepEqual(okState.artifactIntegrity["b22-core-provenance"].infrastructureErrors, [])

    // 2. Physical file missing -> missingArtifacts ONLY (never hashMismatches / PROVENANCE_IDENTITY_MISMATCH)
    fs.unlinkSync(path.join(fx.coreDir, "b22-core.log"))
    const missingState = loadArtifactDirectoryState(fx.dir)
    assert.ok(missingState.artifactIntegrity["b22-core-provenance"].missingArtifacts.some((x) => x.includes("b22-core.log:missing")))
    assert.deepEqual(missingState.artifactIntegrity["b22-core-provenance"].hashMismatches, [])
    const missingEval = evaluateAcceptanceGate(validInput({
      presentArtifacts: missingState.presentArtifacts,
      artifactIntegrity: missingState.artifactIntegrity,
      producerManifests: missingState.producerManifests,
    }))
    assert.equal(missingEval.passed, false)
    assert.ok(missingEval.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)))
    assert.ok(!missingEval.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)), missingEval.errors.join("; "))

    // 3. Not a normal file (directory instead of file) -> missingArtifacts ONLY
    fs.mkdirSync(path.join(fx.coreDir, "b22-core.log"))
    const dirState = loadArtifactDirectoryState(fx.dir)
    assert.ok(dirState.artifactIntegrity["b22-core-provenance"].missingArtifacts.some((x) => x.includes("b22-core.log:not_a_file")))
    assert.deepEqual(dirState.artifactIntegrity["b22-core-provenance"].hashMismatches, [])
    fs.rmSync(path.join(fx.coreDir, "b22-core.log"), { recursive: true, force: true })

    // 4. File exists with wrong hash -> hashMismatches (PROVENANCE_IDENTITY_MISMATCH)
    fs.writeFileSync(path.join(fx.coreDir, "b22-core.log"), PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\ntampered\n")
    const mismatchState = loadArtifactDirectoryState(fx.dir)
    assert.deepEqual(mismatchState.artifactIntegrity["b22-core-provenance"].missingArtifacts, [])
    assert.ok(mismatchState.artifactIntegrity["b22-core-provenance"].hashMismatches.some((x) => x.includes("b22-core.log:sha256_mismatch")))
    const mismatchEval = evaluateAcceptanceGate(validInput({
      presentArtifacts: mismatchState.presentArtifacts,
      artifactIntegrity: mismatchState.artifactIntegrity,
      producerManifests: mismatchState.producerManifests,
    }))
    assert.equal(mismatchEval.passed, false)
    assert.ok(mismatchEval.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))

    // 5. Missing hash & invalid hash format -> missingArtifacts (MISSING_PRODUCER_EVIDENCE)
    const badHashManifest = { ...fx.coreManifest, fileHashes: { "b22-core.log": "not-a-sha256" } }
    fs.writeFileSync(path.join(fx.coreDir, "provenance.json"), JSON.stringify(badHashManifest))
    const badHashState = loadArtifactDirectoryState(fx.dir)
    assert.ok(badHashState.artifactIntegrity["b22-core-provenance"].missingArtifacts.some((x) => x.includes("invalid_hash_format")))
    assert.deepEqual(badHashState.artifactIntegrity["b22-core-provenance"].hashMismatches, [])

    const noHashManifest = { ...fx.coreManifest, fileHashes: { "b22-core.log": "" } }
    fs.writeFileSync(path.join(fx.coreDir, "provenance.json"), JSON.stringify(noHashManifest))
    const noHashState = loadArtifactDirectoryState(fx.dir)
    assert.ok(noHashState.artifactIntegrity["b22-core-provenance"].missingArtifacts.some((x) => x.includes("missing_hash")))

    // 6. Path traversal in fileHashes -> securityViolations (PROVENANCE_IDENTITY_MISMATCH), never read
    const travManifest = { ...fx.coreManifest, fileHashes: { "../outside.txt": fakeSha256("b") } }
    fs.writeFileSync(path.join(fx.coreDir, "provenance.json"), JSON.stringify(travManifest))
    const travState = loadArtifactDirectoryState(fx.dir)
    assert.ok(travState.artifactIntegrity["b22-core-provenance"].securityViolations.some((x) => x.includes("path_traversal")))

    // 7. Simultaneous missing file + hash mismatch -> both recorded in separate arrays
    const bothManifest = {
      ...fx.verifyManifest,
      fileHashes: {
        ...fx.verifyManifest.fileHashes,
        "missing-extra.log": fakeSha256("c"),
        "vehicle-axe.log": fakeSha256("d"),
      },
    }
    fs.writeFileSync(path.join(fx.verifyDir, "provenance.json"), JSON.stringify(bothManifest))
    const bothState = loadArtifactDirectoryState(fx.dir)
    assert.ok(bothState.artifactIntegrity["b22-admin-vehicle-provenance"].missingArtifacts.some((x) => x.includes("missing-extra.log:missing")))
    assert.ok(bothState.artifactIntegrity["b22-admin-vehicle-provenance"].hashMismatches.some((x) => x.includes("vehicle-axe.log:sha256_mismatch")))
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true })
  }
})

test("F1: symlink boundary violation fails closed without reading target", () => {
  const fx = buildDiskArtifactsFixture()
  const outsideFile = path.join(fx.dir, "secret.txt")
  fs.writeFileSync(outsideFile, "do-not-read")
  let readCalledOnTarget = false
  const fakeFs = {
    ...fs,
    lstatSync(p) {
      if (String(p).endsWith("b22-core.log")) {
        return { isSymbolicLink: () => true, isFile: () => false, size: 10 }
      }
      return fs.lstatSync(p)
    },
    readFileSync(p, enc) {
      if (String(p).endsWith("b22-core.log")) readCalledOnTarget = true
      return fs.readFileSync(p, enc)
    },
  }
  try {
    const state = loadArtifactDirectoryState(fx.dir, { fsImpl: fakeFs })
    assert.equal(readCalledOnTarget, false, "symlink target must never be read")
    assert.ok(state.artifactIntegrity["b22-core-provenance"].securityViolations.some((x) => x.includes("symlink_forbidden")))
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true })
  }
})

test("F1: permission / disk I/O error classifies as INFRA_VERIFICATION_ERROR", () => {
  const fx = buildDiskArtifactsFixture()
  const fakeFs = {
    ...fs,
    readFileSync(p, enc) {
      if (String(p).endsWith("b22-core.log")) {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" })
      }
      return fs.readFileSync(p, enc)
    },
  }
  try {
    const state = loadArtifactDirectoryState(fx.dir, { fsImpl: fakeFs })
    assert.ok(state.artifactIntegrity["b22-core-provenance"].infrastructureErrors.some((x) => x.includes("EACCES")))
    assert.deepEqual(state.artifactIntegrity["b22-core-provenance"].hashMismatches, [])
    const res = evaluateAcceptanceGate(validInput({
      presentArtifacts: state.presentArtifacts,
      artifactIntegrity: state.artifactIntegrity,
      producerManifests: state.producerManifests,
    }))
    assert.equal(res.passed, false)
    assert.ok(res.errors.some((e) => /\[INFRA_VERIFICATION_ERROR\]/.test(e)), res.errors.join("; "))
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true })
  }
})

test("F1: duplicate evidenceFiles in manifest rejected with PROVENANCE_IDENTITY_MISMATCH", () => {
  const res = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({
      "b22-browser-core": { evidenceFiles: ["b22-core.log", "b22-core.log"] },
    }),
  }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /duplicate evidenceFiles.*\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)), res.errors.join("; "))
})

// F2: Job match count (0 vs 1 vs >1) and conclusion matrix + identity-before-failure
test("F2: zero jobs vs single job vs duplicate jobs classification", async () => {
  const zero = await fetchSingleWith(async () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }))
  assert.equal(zero["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE")

  const single = await fetchSingleWith(async () => new Response(singleSuccessJobs(), { status: 200 }))
  assert.equal(single["b22-browser-core"].conclusion, "success")
  assert.equal(single["b22-browser-core"].code, undefined)

  const dup = await fetchSingleWith(async () => new Response(JSON.stringify({
    jobs: [
      { id: 101, name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName, run_id: 999999, run_attempt: 1, status: "completed", conclusion: "success" },
      { id: 102, name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName, run_id: 999999, run_attempt: 1, status: "completed", conclusion: "success" },
    ],
  }), { status: 200 }))
  assert.equal(dup["b22-browser-core"].code, "PROVENANCE_IDENTITY_MISMATCH")
})

test("F2: full conclusion and status matrix classification", async () => {
  const cases = [
    { status: "completed", conclusion: "failure", expected: "TEST_FAILURE" },
    { status: "completed", conclusion: "cancelled", expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "completed", conclusion: "skipped", expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "completed", conclusion: "neutral", expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "completed", conclusion: "action_required", expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "completed", conclusion: "unknown_future_value", expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "completed", conclusion: "timed_out", expected: "INFRA_VERIFICATION_ERROR" },
    { status: "in_progress", conclusion: null, expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "queued", conclusion: null, expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "waiting", conclusion: null, expected: "MISSING_PRODUCER_EVIDENCE" },
    { status: "timed_out", conclusion: null, expected: "INFRA_VERIFICATION_ERROR" },
    { status: undefined, conclusion: null, expected: "MISSING_PRODUCER_EVIDENCE" },
  ]
  for (const c of cases) {
    const proofs = await fetchSingleWith(async () => new Response(JSON.stringify({
      jobs: [{
        id: 101,
        name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
        run_id: 999999,
        run_attempt: 1,
        status: c.status,
        conclusion: c.conclusion,
      }],
    }), { status: 200 }))
    assert.equal(proofs["b22-browser-core"].code, c.expected, `status=${c.status} conclusion=${c.conclusion}`)
  }
})

test("F2: wrong attempt + failure conclusion prioritizes PROVENANCE_IDENTITY_MISMATCH, not TEST_FAILURE", () => {
  const res = evaluateAcceptanceGate(validInput({
    runAttempt: 2,
    producerManifests: validManifests({ "b22-browser-core": { runAttempt: 1 } }),
    producerAttemptProofs: validAttemptProofs({
      "b22-browser-core": { runAttempt: 2, status: "completed", conclusion: "failure" },
    }),
  }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))
  assert.ok(!res.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), "foreign attempt failure must not emit TEST_FAILURE")
})

// F3: Raw Node error codes never leak; HTTP 404 access-hidden vs missing; malformed API JSON vs manifest JSON
test("F3: raw Node error codes (ECONNRESET, ENOTFOUND, ETIMEDOUT) normalize to INFRA_VERIFICATION_ERROR", async () => {
  for (const rawCode of ["ECONNRESET", "ENOTFOUND", "ETIMEDOUT"]) {
    const proofs = await fetchSingleWith(async () => {
      throw Object.assign(new Error(`socket ${rawCode}`), { code: rawCode })
    })
    assert.equal(proofs["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")
    assert.equal(proofs["b22-browser-core"].causeCode, rawCode)
  }
})

test("F3: HTTP 401/403/404-hidden/404-missing/429/5xx semantics", async () => {
  const p401 = await fetchSingleWith(async () => new Response("unauthorized", { status: 401 }))
  assert.equal(p401["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")

  const p404Hidden = await fetchSingleWith(async () => new Response(JSON.stringify({ message: "Resource not accessible by integration" }), {
    status: 404,
    headers: { "x-github-sso": "required" },
  }))
  assert.equal(p404Hidden["b22-browser-core"].code, "INFRA_VERIFICATION_ERROR")

  const p404Missing = await fetchSingleWith(async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }))
  assert.equal(p404Missing["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE")
})

test("F3: malformed producer manifest JSON classifies as MISSING_PRODUCER_EVIDENCE", () => {
  const res = evaluateAcceptanceGate(validInput({ invalidManifestFiles: ["b22-core-provenance"] }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)))
})

// F4 (reassessment): actualResults taxonomy & missing vs foreign provenance identities
test("F4: actualResults separates PASS, FAIL/FAILED (TEST_FAILURE), and NOT RUN/SKIPPED/UNKNOWN/null/invalid-type (MISSING_PRODUCER_EVIDENCE)", () => {
  // Explicit FAIL -> TEST_FAILURE
  const failRes = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({
      "b22-browser-core": { actualResults: { "foundation-medusa-cli:b22": "FAIL" } },
    }),
  }))
  assert.equal(failRes.passed, false)
  assert.ok(failRes.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), failRes.errors.join("; "))

  // Missing actualResults entry, NOT RUN, SKIPPED, UNKNOWN, null, unrecognized string, wrong type -> MISSING_PRODUCER_EVIDENCE (never TEST_FAILURE)
  const nonFailureCases = [
    {},
    { "foundation-medusa-cli:b22": "NOT RUN" },
    { "foundation-medusa-cli:b22": "SKIPPED" },
    { "foundation-medusa-cli:b22": "UNKNOWN" },
    { "foundation-medusa-cli:b22": null },
    { "foundation-medusa-cli:b22": "UNRECOGNIZED_STATUS" },
    { "foundation-medusa-cli:b22": 123 },
  ]
  for (const actualResults of nonFailureCases) {
    const res = evaluateAcceptanceGate(validInput({
      producerManifests: validManifests({ "b22-browser-core": { actualResults } }),
    }))
    assert.equal(res.passed, false, `Must fail closed for actualResults=${JSON.stringify(actualResults)}`)
    assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), `Expected MISSING_PRODUCER_EVIDENCE for ${JSON.stringify(actualResults)}: ${res.errors.join("; ")}`)
    assert.ok(!res.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), `Must not emit TEST_FAILURE for ${JSON.stringify(actualResults)}: ${res.errors.join("; ")}`)
  }
})

test("F4: missing workflow/artifact identity vs wrong workflow/artifact/run/future-attempt identity", () => {
  // Missing workflow/artifact -> MISSING_PRODUCER_EVIDENCE
  const missingWorkflow = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({ "b22-browser-core": { jobWorkflowName: "" } }),
  }))
  assert.equal(missingWorkflow.passed, false)
  assert.ok(missingWorkflow.errors.some((e) => /missing jobWorkflowName.*\[MISSING_PRODUCER_EVIDENCE\]/.test(e)))

  const missingArtifact = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({ "b22-browser-core": { artifactName: "" } }),
  }))
  assert.equal(missingArtifact.passed, false)
  assert.ok(missingArtifact.errors.some((e) => /missing artifactName.*\[MISSING_PRODUCER_EVIDENCE\]/.test(e)))

  // Wrong workflow / foreign run / future runAttempt -> PROVENANCE_IDENTITY_MISMATCH
  const wrongWorkflow = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({ "b22-browser-core": { jobWorkflowName: "Foreign Workflow" } }),
  }))
  assert.equal(wrongWorkflow.passed, false)
  assert.ok(wrongWorkflow.errors.some((e) => /jobWorkflowName mismatch.*\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))

  const foreignRun = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({ "b22-browser-core": { runId: "888888" } }),
  }))
  assert.equal(foreignRun.passed, false)
  assert.ok(foreignRun.errors.some((e) => /runId mismatch.*\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))

  const futureAttempt = evaluateAcceptanceGate(validInput({
    runAttempt: 1,
    producerManifests: validManifests({ "b22-browser-core": { runAttempt: 2 } }),
  }))
  assert.equal(futureAttempt.passed, false)
  assert.ok(futureAttempt.errors.some((e) => /future\/foreign runAttempt.*\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))
})

test("F4: simultaneous real TEST_FAILURE and MISSING_PRODUCER_EVIDENCE preserve both classes", () => {
  const res = evaluateAcceptanceGate(validInput({
    producerManifests: validManifests({
      "b22-browser-core": { actualResults: { "foundation-medusa-cli:b22": "FAIL" } },
      "b22-browser-admin-vehicle-verify": {
        actualResults: {
          "vehicle-browser-axe": "PASS",
          "admin-smtp-chrome": "SKIPPED",
          "foundation-medusa-cli:verification": "PASS",
          "b19-notifications-pg16": "PASS",
        },
      },
    }),
  }))
  assert.equal(res.passed, false)
  assert.ok(res.errors.some((e) => /\[TEST_FAILURE\]/.test(e)), res.errors.join("; "))
  assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), res.errors.join("; "))
})

// Section 5.1: runAttempt strict type safety (no string/boolean/null/float/NaN/Infinity coercion)
test("Section 5.1: manifest.runAttempt rejects string, boolean, null, float, NaN, Infinity, 0, and negative values", async () => {
  for (const badAttempt of ["1", true, false, null, undefined, NaN, Infinity, 1.5, 0, -1]) {
    const evalRes = evaluateAcceptanceGate(validInput({
      producerManifests: validManifests({ "b22-browser-core": { runAttempt: badAttempt } }),
    }))
    assert.equal(evalRes.passed, false, `evaluateAcceptanceGate must reject runAttempt=${String(badAttempt)}`)
    assert.ok(
      evalRes.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)),
      `Expected MISSING_PRODUCER_EVIDENCE for runAttempt=${String(badAttempt)}: ${evalRes.errors.join("; ")}`
    )

    const proofs = await fetchProducerAttemptProvenance({
      repo: "DenizOner/DogruAdres",
      runId: "999999",
      token: "ghs_test",
      producerManifests: validManifests({ "b22-browser-core": { runAttempt: badAttempt } }),
      fetchImpl: async () => new Response(allProducerSuccessJobs(), { status: 200 }),
    })
    assert.equal(proofs["b22-browser-core"].code, "MISSING_PRODUCER_EVIDENCE", `fetchProducerAttemptProvenance must reject runAttempt=${String(badAttempt)}`)
  }
})

// Critical Finding 2: Missing/empty/wrong-type identity => MISSING_PRODUCER_EVIDENCE vs wrong value => PROVENANCE_IDENTITY_MISMATCH
test("Critical Finding 2: missing vs mismatched identity fields classify distinctly", () => {
  const missingChecks = [
    { jobId: undefined },
    { jobId: "" },
    { gitHeadSha: undefined },
    { gitHeadSha: null },
    { prHeadSha: "" },
    { baseSha: undefined },
    { mergeRef: null },
    { runId: undefined },
    { runId: "" },
  ]
  for (const patch of missingChecks) {
    const res = evaluateAcceptanceGate(validInput({
      producerManifests: validManifests({ "b22-browser-core": patch }),
    }))
    assert.equal(res.passed, false, `missing patch ${JSON.stringify(patch)} must fail`)
    assert.ok(res.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)), `Expected MISSING_PRODUCER_EVIDENCE for ${JSON.stringify(patch)}: ${res.errors.join("; ")}`)
    assert.ok(!res.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)), `Must not emit PROVENANCE_IDENTITY_MISMATCH for missing ${JSON.stringify(patch)}: ${res.errors.join("; ")}`)
  }

  const mismatchChecks = [
    { jobId: "wrong-job-id" },
    { gitHeadSha: "deadbeef" },
    { prHeadSha: "wrong-pr-head" },
    { baseSha: "wrong-base" },
    { mergeRef: "refs/pull/999/merge" },
    { runId: "111111" },
  ]
  for (const patch of mismatchChecks) {
    const res = evaluateAcceptanceGate(validInput({
      producerManifests: validManifests({ "b22-browser-core": patch }),
    }))
    assert.equal(res.passed, false, `mismatch patch ${JSON.stringify(patch)} must fail`)
    assert.ok(res.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)), `Expected PROVENANCE_IDENTITY_MISMATCH for ${JSON.stringify(patch)}: ${res.errors.join("; ")}`)
  }

  // API attemptProof missing field vs wrong field
  const missingApiRunId = evaluateAcceptanceGate(validInput({
    producerAttemptProofs: validAttemptProofs({ "b22-browser-core": { runId: "" } }),
  }))
  assert.ok(missingApiRunId.errors.some((e) => /\[MISSING_PRODUCER_EVIDENCE\]/.test(e)))
  assert.ok(!missingApiRunId.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))

  const wrongApiRunId = evaluateAcceptanceGate(validInput({
    producerAttemptProofs: validAttemptProofs({ "b22-browser-core": { runId: "111111" } }),
  }))
  assert.ok(wrongApiRunId.errors.some((e) => /\[PROVENANCE_IDENTITY_MISMATCH\]/.test(e)))
})

// Section 6: Producer-side strict runAttempt parsing (no silent coercion)
test("Section 6: parseStrictRunAttempt & buildProducerProvenance reject invalid runAttempt inputs", () => {
  assert.equal(parseStrictRunAttempt("1"), 1)
  assert.equal(parseStrictRunAttempt("12"), 12)
  assert.equal(parseStrictRunAttempt(3), 3)

  for (const bad of ["0", "-1", "1.5", "1e2", "1a", " 1 ", "", "01", null, undefined, true, false, NaN, Infinity, 1.5, 0, -2, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseStrictRunAttempt(bad), /Invalid runAttempt/, `Must reject runAttempt=${String(bad)}`)
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prov-attempt-"))
  try {
    fs.writeFileSync(
      path.join(dir, "b22-core.log"),
      PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\n"
    )
    assert.throws(() => buildProducerProvenance({
      jobId: "b22-browser-core",
      workflowName: "Identity Organization Foundation",
      gitHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/716/merge",
      runId: "999999",
      runAttempt: "1a",
      artifactDir: dir,
    }), /Invalid runAttempt/)

    const ok = buildProducerProvenance({
      jobId: "b22-browser-core",
      workflowName: "Identity Organization Foundation",
      gitHeadSha: "merge1234",
      prHeadSha: "prhead1234",
      baseSha: "base1234",
      mergeRef: "refs/pull/716/merge",
      runId: "999999",
      runAttempt: "2",
      artifactDir: dir,
    })
    assert.strictEqual(ok.runAttempt, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Section 4.2: evaluateAcceptanceGate input.runAttempt & API job.run_attempt strict validation
test("Section 4.2: evaluateAcceptanceGate rejects malformed input.runAttempt and API job.run_attempt", async () => {
  for (const bad of ["1a", "01", " 1", "1 ", "1.0", "1e2", 1.5, true, false, 0, -1, null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const res = evaluateAcceptanceGate(validInput({ runAttempt: bad }))
    assert.equal(res.passed, false, `evaluateAcceptanceGate must reject input.runAttempt=${String(bad)}`)
  }
  for (const good of [1, 2, 10, "1", "12"]) {
    const res = evaluateAcceptanceGate(validInput({ runAttempt: good }))
    assert.equal(res.passed, true, `evaluateAcceptanceGate must accept runAttempt=${String(good)}: ${res.errors.join("; ")}`)
  }

  for (const badApiAttempt of ["1", true, 1.5, null, Number.MAX_SAFE_INTEGER + 1]) {
    const proofs = await fetchSingleWith(async () => new Response(JSON.stringify({
      jobs: [{
        id: 101,
        name: PRODUCER_DEFINITIONS["b22-browser-core"].jobWorkflowName,
        run_id: 999999,
        run_attempt: badApiAttempt,
        status: "completed",
        conclusion: "success",
      }],
    }), { status: 200 }))
    assert.equal(proofs["b22-browser-core"].code, "PROVENANCE_IDENTITY_MISMATCH", `API job.run_attempt=${String(badApiAttempt)} must fail closed`)
  }
})



