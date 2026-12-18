import assert from "node:assert/strict"
import test from "node:test"
import {
  isTrustedBaselineRun,
  hasTrustedBaselineArtifact,
} from "./coverage-baseline-required.mjs"

const SHA = "5e06792bdcafbde0dfbe8501ff59a8f88043ef74"

test("trusted baseline requires exact main SHA, workflow, trusted event and successful completion", () => {
  const good = {
    head_sha: SHA,
    head_branch: "main",
    path: ".github/workflows/coverage-main-baseline.yml",
    event: "push",
    status: "completed",
    conclusion: "success",
  }
  assert.equal(isTrustedBaselineRun(good, SHA), true)
  for (const bad of [
    { ...good, head_sha: "a".repeat(40) },
    { ...good, head_branch: "feature/branch" },
    { ...good, path: ".github/workflows/identity-organization-foundation.yml" },
    { ...good, event: "pull_request" },
    { ...good, status: "in_progress" },
    { ...good, conclusion: "failure" },
    { ...good, conclusion: "cancelled" },
  ]) assert.equal(isTrustedBaselineRun(bad, SHA), false)
})

test("trusted baseline requires the exact non-expired non-empty artifact", () => {
  const valid = { name: "dogruadres-main-baseline-" + SHA, expired: false, size_in_bytes: 1024 }
  assert.equal(hasTrustedBaselineArtifact([valid], SHA), true)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, expired: true }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, size_in_bytes: 0 }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, name: "dogruadres-main-baseline-other" }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([], SHA), false)
})
