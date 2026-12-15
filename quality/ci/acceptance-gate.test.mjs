import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  evaluateAcceptanceGate,
  fetchProducerAttemptProvenance,
  loadArtifactDirectoryState,
  REQUIRED_READY_JOBS,
} from "./acceptance-gate.mjs"
import { buildProducerProvenance, PRODUCER_DEFINITIONS } from "./produce-provenance.mjs"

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
    requiredArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    presentArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
    artifactIntegrity: {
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
    const coreLog = PRODUCER_DEFINITIONS["b22-browser-core"].tests[0].markers.join("\n") + "\n"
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
      mergeRef: "refs/pull/718/merge",
      runId: "999999",
      runAttempt: 1,
    }
    const coreManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-core", artifactDir: coreDir })
    const verifyManifest = buildProducerProvenance({ ...common, jobId: "b22-browser-admin-vehicle-verify", artifactDir: verifyDir })
    fs.writeFileSync(path.join(coreDir, "provenance.json"), JSON.stringify(coreManifest, null, 2))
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
      requiredArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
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
      requiredArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
      producerAttemptProofs: validAttemptProofs(),
      ...tampered,
    })
    assert.equal(bad.passed, false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("impact decisions: proven NOT_APPLICABLE skips need no job success or artifacts", () => {
  const jobs = { ...allSuccessJobs(), "r1-windows-authz": "skipped", "mfa-postgres16": "skipped", "b22-browser-core": "skipped", "b22-browser-admin-vehicle-verify": "skipped" }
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

test("impact decisions: REUSED browser skip fails closed — B22 reuse is disabled", () => {
  const jobs = { ...allSuccessJobs(), "b22-browser-core": "skipped" }
  const result = evaluateAcceptanceGate(validInput({
    jobs,
    impactDecisions: { b22_browser: "REUSED" },
    presentArtifacts: ["b22-admin-smtp-chrome-http-pg16", "b22-admin-vehicle-provenance"],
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
    jobs: { ...jobs, "b22-browser-admin-vehicle-verify": "skipped" },
    impactDecisions: { b22_browser: "NOT_APPLICABLE" },
    presentArtifacts: [],
  }))
  assert.equal(na.passed, true, na.errors.join("; "))
})
