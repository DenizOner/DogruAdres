import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/coverage-main-baseline.yml", import.meta.url), "utf8")

test("main baseline runs only on trusted main pushes and manual main dispatches", () => {
  assert.ok(workflow.includes("push:"))
  assert.ok(workflow.includes("branches: [main]"))
  assert.ok(workflow.includes("workflow_dispatch:"))
  assert.ok(workflow.includes("refs/heads/main"))
  assert.equal(workflow.includes("pull_request:"), false)
})

test("main baseline executes locked source suites and requires all normalized reports", () => {
  for (const part of ["bun-version", "1.4.2", "bun install --frozen-lockfile", "coverageDirectory=coverage/main-baseline", "bun-storefront-main-baseline", "bun-admin-main-baseline", "resource-parity.unit.spec.ts", "bun-vendor-main-baseline", "CODECOV_TOKEN", "fail_ci_if_error", "dogruadres-main-baseline"]) {
    assert.ok(workflow.includes(part), "missing trusted baseline requirement: " + part)
  }
})

test("main baseline preserves exact-SHA LCOV artifacts and fails upload errors", () => {
  for (const part of [
    "dogruadres-main-baseline-",
    "retention-days: 90",
    "if-no-files-found: error",
    "fail_ci_if_error: true",
  ]) assert.ok(workflow.includes(part), "missing exact-main baseline evidence: " + part)
})

test("Foundation fetches immutable base and head commits before baseline diff", () => {
  const foundation = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8")
  assert.ok(foundation.includes("fetch-depth: 0"))
  assert.ok(foundation.includes('git fetch --no-tags origin "$PR_BASE_SHA" "$PR_HEAD_SHA"'))
  assert.ok(foundation.includes('git cat-file -e "$PR_BASE_SHA^{commit}"'))
  assert.ok(foundation.includes('git cat-file -e "$PR_HEAD_SHA^{commit}"'))
})
