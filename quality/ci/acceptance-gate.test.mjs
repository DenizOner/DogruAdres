import test from "node:test"
import assert from "node:assert/strict"
import { evaluateAcceptanceGate, REQUIRED_READY_JOBS } from "./acceptance-gate.mjs"

function allSuccessJobs() {
  return Object.fromEntries(REQUIRED_READY_JOBS.map((j) => [j, "success"]))
}

function validManifests(overrides = {}) {
  const base = {
    gitHeadSha: "merge1234",
    prHeadSha: "prhead1234",
    baseSha: "base1234",
    mergeRef: "refs/pull/715/merge",
    runId: "999999",
    runAttempt: 1,
  }
  return {
    "b22-browser-core": {
      ...base,
      jobId: "b22-browser-core",
      expectedTests: ["foundation-medusa-cli:b22"],
      executedTests: ["foundation-medusa-cli:b22"],
      markers: ["B22_CORE_PASS"],
      ...overrides["b22-browser-core"],
    },
    "b22-browser-admin-vehicle-verify": {
      ...base,
      jobId: "b22-browser-admin-vehicle-verify",
      expectedTests: ["vehicle-browser-axe", "admin-smtp-chrome", "foundation-medusa-cli:verification"],
      executedTests: ["vehicle-browser-axe", "admin-smtp-chrome", "foundation-medusa-cli:verification"],
      markers: ["VEHICLE_AXE_PASS", "ADMIN_SMTP_PASS", "VERIFICATION_PASS"],
      ...overrides["b22-browser-admin-vehicle-verify"],
    },
  }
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
    mergeRef: "refs/pull/715/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: allSuccessJobs(),
    requiredArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16"],
    presentArtifacts: ["b22-core-provenance", "b22-admin-smtp-chrome-http-pg16"],
    artifactIntegrity: {
      "b22-core-provenance": { exists: true, byteLength: 512 },
      "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 4096 },
    },
    producerManifests: validManifests(),
    ...overrides,
  }
}

test("acceptance-gate: passes when ready PR has all required jobs, artifacts, and producer provenance", () => {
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
    })
  )
  assert.equal(res.passed, true, res.errors.join("; "))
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

test("acceptance-gate: fails closed on checkout SHA mismatch, missing PR provenance, or stale runId", () => {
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
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": { runId: "111111" },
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
})

test("acceptance-gate: fails closed on missing artifact, empty artifact, missing marker, or incomplete test manifest", () => {
  assert.equal(
    evaluateAcceptanceGate(validInput({ presentArtifacts: ["b22-core-provenance"] })).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        artifactIntegrity: {
          "b22-core-provenance": { exists: true, byteLength: 512 },
          "b22-admin-smtp-chrome-http-pg16": { exists: true, byteLength: 0 },
        },
      })
    ).passed,
    false
  )
  assert.equal(
    evaluateAcceptanceGate(
      validInput({
        producerManifests: validManifests({
          "b22-browser-admin-vehicle-verify": { markers: ["VEHICLE_AXE_PASS"] },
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
    mergeRef: "refs/pull/715/merge",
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
    mergeRef: "refs/pull/715/merge",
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
    mergeRef: "refs/pull/715/merge",
    runId: "999999",
    runAttempt: 1,
    jobs: { static: "failure", build: "skipped" },
  })
  assert.equal(docsFailStatic.passed, false)
})
