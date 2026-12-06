import test from "node:test"
import assert from "node:assert/strict"
import { evaluateAcceptanceGate, REQUIRED_READY_JOBS } from "./acceptance-gate.mjs"

function allSuccessJobs() {
  return Object.fromEntries(REQUIRED_READY_JOBS.map((j) => [j, "success"]))
}

test("acceptance-gate: passes when ready PR has all required jobs and artifacts", () => {
  const res = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: false,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    jobs: allSuccessJobs(),
    requiredArtifacts: ["b22-admin-smtp-chrome-http-pg16"],
    presentArtifacts: ["b22-admin-smtp-chrome-http-pg16"],
  })
  assert.equal(res.passed, true)
  assert.equal(res.mode, "ready_full")
})

test("acceptance-gate: fails closed on missing, failed, cancelled, or skipped mandatory job", () => {
  for (const badState of ["failure", "cancelled", "skipped", undefined]) {
    const jobs = allSuccessJobs()
    if (badState === undefined) delete jobs["b22-browser-acceptance"]
    else jobs["b22-browser-acceptance"] = badState

    const res = evaluateAcceptanceGate({
      eventName: "pull_request",
      isDraft: false,
      docsOnly: false,
      expectedHeadSha: "abc1234",
      actualHeadSha: "abc1234",
      jobs,
    })
    assert.equal(res.passed, false, `Must fail closed when job is ${String(badState)}`)
  }
})

test("acceptance-gate: fails closed on SHA mismatch or missing artifact", () => {
  const shaRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: false,
    expectedHeadSha: "abc1234",
    actualHeadSha: "def5678",
    jobs: allSuccessJobs(),
  })
  assert.equal(shaRes.passed, false)

  const artRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: false,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    jobs: allSuccessJobs(),
    requiredArtifacts: ["b22-admin-smtp-chrome-http-pg16"],
    presentArtifacts: [],
  })
  assert.equal(artRes.passed, false)
})

test("acceptance-gate: allows legitimate draft and docs-only skips only when static+build succeed", () => {
  const draftRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: true,
    docsOnly: false,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    jobs: { static: "success", build: "success", "b22-browser-acceptance": "skipped" },
  })
  assert.equal(draftRes.passed, true)
  assert.equal(draftRes.mode, "draft")

  const docsRes = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: true,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    jobs: { static: "success", build: "success", "b22-browser-acceptance": "skipped" },
  })
  assert.equal(docsRes.passed, true)
  assert.equal(docsRes.mode, "docs_only")

  // If static failed even on docs_only, gate MUST fail closed
  const docsFailStatic = evaluateAcceptanceGate({
    eventName: "pull_request",
    isDraft: false,
    docsOnly: true,
    expectedHeadSha: "abc1234",
    actualHeadSha: "abc1234",
    jobs: { static: "failure", build: "skipped" },
  })
  assert.equal(docsFailStatic.passed, false)
})
