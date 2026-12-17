import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { classifyCoverageSource, validateCoverageEvidence, getCoverageSourceMatrix } from "./coverage-source-matrix.mjs"

test("source evidence matrix is explicit, versioned and has unique IDs", () => {
  const matrix = getCoverageSourceMatrix()
  assert.equal(matrix.schemaVersion, 1)
  assert.ok(matrix.rules.length >= 7)
  const ids = matrix.rules.map((rule) => rule.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const rule of matrix.rules) {
    assert.ok(rule.id && rule.match && rule.mode && rule.proof && rule.requiredCheck)
    assert.ok(["lcov-ast", "alternative"].includes(rule.mode))
    assert.ok(Array.isArray(rule.requiredFiles) && Array.isArray(rule.requiredWorkflowText))
  }
})

test("production TS/JS uses AST-derived LCOV", () => {
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/service.ts").mode, "lcov-ast")
  assert.equal(classifyCoverageSource("apps/storefront/src/lib/pricing.ts").mode, "lcov-ast")
})

test("read-only quote SQL has a PostgreSQL 16 evidence rule", () => {
  const rule = classifyCoverageSource("packages/api/src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql")
  assert.equal(rule.id, "quote-legacy-target-analysis-sql")
  assert.equal(rule.mode, "alternative")
  assert.ok(rule.requiredFiles.includes("packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts"))
})

test("frontdoor MJS requires its real Node behavior contract", () => {
  const rule = classifyCoverageSource("packages/api/scripts/personal-frontdoor.mjs")
  assert.equal(rule.id, "personal-frontdoor-node")
  assert.equal(rule.mode, "alternative")
})

test("migrations retain AST LCOV and require real PG16 proof", () => {
  const rule = classifyCoverageSource("packages/api/src/modules/dogruadres-hr/migrations/Migration20261215150000.ts")
  assert.equal(rule.id, "hr-migrations")
  assert.equal(rule.mode, "lcov-ast")
  assert.ok(rule.requiredFiles.includes("packages/api/integration-tests/postgres/hr-module.pg16.test.ts"))
})

test("unknown production file extensions fail closed", () => {
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/query.sql"), null)
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/component.vue"), null)
})

test("alternative proof verifies the test file and workflow command", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-matrix-"))
  try {
    const testFile = "packages/api/integration-tests/session-vertical/frontdoor.unit.test.mjs"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/session-vertical"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    writeFileSync(join(root, testFile), "fixture")
    writeFileSync(join(root, workflowFile), ["- name: Closed public front door unit contract", "node --test integration-tests/session-vertical/frontdoor.unit.test.mjs"].join(String.fromCharCode(10)))
    assert.deepEqual(validateCoverageEvidence("packages/api/scripts/personal-frontdoor.mjs", root), [])
    rmSync(join(root, testFile))
    assert.ok(validateCoverageEvidence("packages/api/scripts/personal-frontdoor.mjs", root).some((v) => v.includes("MISSING_REQUIRED_TEST_FILE")))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("workspace runtime scripts retain AST LCOV and require the B22 Chrome gate", () => {
  const feature = classifyCoverageSource("packages/api/src/workspaces/features/quotes/script.ts")
  const shared = classifyCoverageSource("packages/api/src/workspaces/shared/runtime/lifecycle.ts")
  assert.equal(feature.id, "browser-workspace-runtime")
  assert.equal(shared.id, "browser-workspace-runtime")
  assert.equal(feature.mode, "lcov-ast")
  assert.match(feature.requiredCheck, /Chrome/)
  assert.ok(feature.requiredWorkflowText.includes("name: B22 browser acceptance and document scanner — Chrome and ClamAV"))
})