import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { classifyCoverageSource, validateCoverageEvidence, getCoverageSourceMatrix, isCodecovPatchPathIncluded, validateFoundationSuiteEvidence } from "./coverage-source-matrix.mjs"

function reportTestContext(details) {
  const diagnostics = globalThis.__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
}
test("source evidence matrix is explicit, versioned and has unique IDs", () => {
  const matrix = getCoverageSourceMatrix()
  assert.equal(matrix.schemaVersion, 1)
  assert.ok(matrix.rules.length >= 7)
  const ids = matrix.rules.map((rule) => rule.id)
  const observed = { schemaVersion: matrix.schemaVersion, ruleCount: matrix.rules.length, uniqueRuleCount: new Set(ids).size };
  reportTestContext({
    scenario: { name: "Coverage source evidence matrix is explicit, versioned and has unique IDs", contract: "coverage provenance matrix schema" },
    initialState: { minimumRuleCount: 7, uniqueRuleIdsRequired: true },
    inputData: { requiredFields: ["id", "match", "mode", "proof", "requiredCheck"], allowedModes: ["lcov-ast", "alternative"] },
    intermediateGateResults: [
      { gate: "schema-version", expected: 1, actual: observed.schemaVersion, status: observed.schemaVersion === 1 ? "PASS" : "FAIL" },
      { gate: "minimum-rule-count", expected: 7, actual: observed.ruleCount, status: observed.ruleCount >= 7 ? "PASS" : "FAIL" },
      { gate: "unique-rule-ids", expected: observed.ruleCount, actual: observed.uniqueRuleCount, status: observed.ruleCount === observed.uniqueRuleCount ? "PASS" : "FAIL" },
    ],
    expected: { schemaVersion: 1, minimumRuleCount: 7, allRuleIdsUnique: true },
    actual: observed,
  });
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


test("real PostgreSQL 16 migration acceptance is the executable evidence for DB migration sources", () => {
  const cases = [
    ["packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", "quote-migrations", "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts", "bun integration-tests/postgres/quote-lifecycle.pg16.test.ts"],
    ["packages/api/src/modules/dogruadres-hr/migrations/Migration20261215150000.ts", "hr-migrations", "packages/api/integration-tests/postgres/hr-module.pg16.test.ts", "bun integration-tests/postgres/hr-module.pg16.test.ts"],
    ["packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts", "appearance-migration", "packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts", "bun integration-tests/postgres/appearance-preferences.pg16.test.ts"],
  ]
  for (const [path, id, testFile, command] of cases) {
    const rule = classifyCoverageSource(path)
    assert.equal(rule.id, id, path)
    assert.equal(rule.mode, "alternative", path)
    assert.ok(rule.requiredFiles.includes(testFile), path)
    assert.ok(rule.requiredWorkflowText.includes(command), path)
  }
  // Appearance migrations use exact disposable-PG16 alternative evidence rather than LCOV AST coverage.
  const appearance = classifyCoverageSource("packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts")
  assert.equal(appearance.id, "appearance-migration")
  assert.equal(appearance.requiredCheck, "MFA migration and transaction — isolated PostgreSQL 16")
  assert.deepEqual(appearance.requiredFiles, ["packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts"])
  assert.deepEqual(appearance.requiredWorkflowText, ["bun integration-tests/postgres/appearance-preferences.pg16.test.ts"])
  assert.equal(classifyCoverageSource("packages/api/src/modules/dogruadres-access/migrations/Migration20261017135550.ts").mode, "lcov-ast")
})

test("PG16 migration evidence requires a real run block, not a YAML comment", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-pg16-matrix-"))
  try {
    const testFile = "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    writeFileSync(join(root, testFile), [
      'import { Migration20261215000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261215000001"',
      "await applyMigration(new Migration20261215000001(null, null))",
    ].join("\n"))
    const actualRun = [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      "      - name: apply quote lifecycle migration",
      "        run: |",
      "          bun integration-tests/postgres/quote-lifecycle.pg16.test.ts",
    ].join("\n")
    writeFileSync(join(root, workflowFile), actualRun)
    assert.deepEqual(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", root), [])
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      "      - name: documentation only",
      "        run: echo 'no migration test'",
      "      # bun integration-tests/postgres/quote-lifecycle.pg16.test.ts",
    ].join("\n"))
    assert.ok(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", root).some(v => v.includes("MISSING_REQUIRED_WORKFLOW_EVIDENCE")))
    writeFileSync(join(root, testFile), "fixture without migration import or execution")
    assert.ok(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", root).some(v => v.includes("MISSING_EXACT_PG16_MIGRATION_EXECUTION")))
  } finally { rmSync(root, { recursive: true, force: true }) }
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

test("quote, HR and appearance migrations require exact PostgreSQL 16 execution evidence", () => {
  const cases = [
    ["packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", "quote-migrations", "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts", "bun integration-tests/postgres/quote-lifecycle.pg16.test.ts"],
    ["packages/api/src/modules/dogruadres-hr/migrations/Migration20261215150000.ts", "hr-migrations", "packages/api/integration-tests/postgres/hr-module.pg16.test.ts", "bun integration-tests/postgres/hr-module.pg16.test.ts"],
    ["packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts", "appearance-migration", "packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts", "bun integration-tests/postgres/appearance-preferences.pg16.test.ts"],
  ]
  for (const [path, id, testFile, workflowText] of cases) {
    const rule = classifyCoverageSource(path)
    assert.equal(rule.id, id, path)
    assert.equal(rule.mode, "alternative", path)
    assert.ok(rule.requiredFiles.includes(testFile), path)
    assert.ok(rule.requiredWorkflowText.includes(workflowText), path)
  }
  // Appearance migrations use exact disposable-PG16 alternative evidence rather than LCOV AST coverage.
  const appearance = classifyCoverageSource("packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts")
  assert.equal(appearance.id, "appearance-migration")
  assert.equal(appearance.mode, "alternative")
  assert.equal(appearance.requiredCheck, "MFA migration and transaction — isolated PostgreSQL 16")
  assert.deepEqual(appearance.requiredFiles, ["packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts"])
  assert.deepEqual(appearance.requiredWorkflowText, ["bun integration-tests/postgres/appearance-preferences.pg16.test.ts"])
})

test("access migrations keep AST LCOV and also require the real migration-ledger PG16 contract", () => {
  const rule = classifyCoverageSource("packages/api/src/modules/dogruadres-access/migrations/Migration20261017135550.ts")
  assert.equal(rule.id, "access-migrations")
  assert.equal(rule.mode, "lcov-ast")
  assert.ok(rule.requiredFiles.includes("packages/api/integration-tests/postgres/mfa-migrator-ledger.pg16.test.ts"))
})

test("appearance and HR receipt SQL files require exact PG16 test and workflow execution", () => {
  const cases = [
    {
      path: "packages/api/src/modules/dogruadres-access/platform/appearance-preferences-sql.ts",
      id: "appearance-preferences-sql",
      testFile: "packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts",
      command: "bun integration-tests/postgres/appearance-preferences.pg16.test.ts",
      fixture: "Migration20261219000000 personalAppearance personalSaveAppearance",
    },
    {
      path: "packages/api/src/modules/dogruadres-access/notifications/hr-notification-sql.ts",
      id: "hr-notification-sql",
      testFile: "packages/api/integration-tests/postgres/hr-notifications.pg16.test.ts",
      command: "bun integration-tests/postgres/hr-notifications.pg16.test.ts",
      fixture: "HR_NOTIFICATION_LIST_UNION_SQL HR_NOTIFICATION_READ_SQL real PG16 HR notification SQL",
    },
  ]
  const root = mkdtempSync(join(tmpdir(), "coverage-sql-matrix-"))
  try {
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      ...cases.flatMap((item) => [
        "      - name: " + item.id + " acceptance",
        "        run: |",
        "          " + item.command,
      ]),
    ].join("\n"))
    for (const item of cases) {
      assert.equal(classifyCoverageSource(item.path)?.id, item.id)
      assert.equal(isCodecovPatchPathIncluded(item.path), false, item.path)
      writeFileSync(join(root, item.testFile), item.fixture)
      assert.deepEqual(validateCoverageEvidence(item.path, root), [], item.id)
      assert.ok(classifyCoverageSource(item.path).requiredFiles.includes(item.testFile))
      assert.ok(classifyCoverageSource(item.path).requiredWorkflowText.includes(item.command))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("unknown production file extensions fail closed", () => {
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/query.sql"), null)
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/component.vue"), null)
})

test("alternative proof requires command inside run and an exact test file", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-matrix-"))
  try {
    const testFile = "packages/api/integration-tests/session-vertical/frontdoor.unit.test.mjs"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/session-vertical"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    writeFileSync(join(root, testFile), "fixture")
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  static:",
      "    steps:",
      "      - name: Closed public front door unit contract",
      "        run: node --test integration-tests/session-vertical/frontdoor.unit.test.mjs",
    ].join("\n"))
    assert.deepEqual(validateCoverageEvidence("packages/api/scripts/personal-frontdoor.mjs", root), [])
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  static:",
      "    steps:",
      "      - name: Closed public front door unit contract",
      "        run: echo 'test file not executed'",
      "      # node --test integration-tests/session-vertical/frontdoor.unit.test.mjs",
    ].join("\n"))
    assert.ok(validateCoverageEvidence("packages/api/scripts/personal-frontdoor.mjs", root).some((v) => v.includes("MISSING_REQUIRED_WORKFLOW_EVIDENCE")))
    rmSync(join(root, testFile))
    assert.ok(validateCoverageEvidence("packages/api/scripts/personal-frontdoor.mjs", root).some((v) => v.includes("MISSING_REQUIRED_TEST_FILE")))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("step names cannot substitute for actual workflow run commands", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-name-spoof-"))
  try {
    const testFile = "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    writeFileSync(join(root, testFile), [
      'import { Migration20261215000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261215000001"',
      "await applyMigration(new Migration20261215000001(null, null))",
    ].join("\n"))
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      "      - name: bun integration-tests/postgres/quote-lifecycle.pg16.test.ts",
      "        run: echo 'placeholder'",
    ].join("\n"))
    const failures = validateCoverageEvidence(
      "packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts",
      root,
    )
    assert.ok(failures.some((value) => value.includes("MISSING_REQUIRED_WORKFLOW_EVIDENCE")))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("browser-interpreted workspace runtime uses explicit Chrome acceptance evidence", () => {
  const feature = classifyCoverageSource("packages/api/src/workspaces/features/quotes/script.ts")
  const shared = classifyCoverageSource("packages/api/src/workspaces/shared/runtime/lifecycle.ts")
  assert.equal(feature.id, "browser-workspace-runtime")
  assert.equal(shared.id, "browser-workspace-runtime")
  assert.equal(feature.mode, "alternative")
  assert.match(feature.requiredCheck, /Chrome/)
  assert.ok(feature.requiredWorkflowText.includes("name: B22 browser acceptance and document scanner — Chrome and ClamAV"))
})
test("quote SQL requires a dedicated executable PostgreSQL 16 contract", () => {
  const rule = classifyCoverageSource("packages/api/src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql")
  assert.equal(rule.requiredFiles[0], "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts")
  assert.ok(rule.requiredWorkflowText.includes("bun integration-tests/postgres/quote-lifecycle.pg16.test.ts"))
})

test("appearance migration is bound to its real PG16 acceptance check", () => {
  const rule = classifyCoverageSource("packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts")
  assert.equal(rule.id, "appearance-migration")
  assert.equal(rule.requiredCheck, "MFA migration and transaction — isolated PostgreSQL 16")
  assert.deepEqual(rule.requiredFiles, ["packages/api/integration-tests/postgres/appearance-preferences.pg16.test.ts"])
})

test("non-LCOV production scripts and native sources have explicit evidence", () => {
  const cases = [
    ["packages/api/scripts/dashboard-csp.mjs", "dashboard-csp-script"],
    ["packages/api/scripts/bundle-dashboards.mjs", "bundle-dashboards-script"],
    ["packages/api/scripts/foundation-pg-backup-restore-proof.mjs", "backup-restore-script"],
    ["packages/api/scripts/foundation-smtp-send-proof.mjs", "smtp-send-proof-script"],
    ["packages/api/scripts/private-api.mjs", "private-api-script"],
    ["packages/api/scripts/native-preflight.cjs", "native-preflight-script"],
    ["packages/api/scripts/Test-BrowserPrerequisites.ps1", "browser-prerequisites-powershell"],
    ["packages/api/src/scripts/r1-authz.cs", "r1-authz-csharp"],
    ["apps/storefront/src/app/globals.css", "storefront-css-browser"],
  ]
  for (const [path, id] of cases) {
    const rule = classifyCoverageSource(path)
    assert.equal(rule?.id, id, path)
    assert.ok(rule.requiredCheck, path + " must keep a required check")
  }
})

test("unlisted MJS/CJS and unsupported source extensions fail closed", () => {
  assert.equal(classifyCoverageSource("packages/api/scripts/new-untested-script.mjs"), null)
  assert.equal(classifyCoverageSource("packages/api/scripts/new-untested-script.cjs"), null)
  assert.equal(classifyCoverageSource("packages/api/src/modules/example/query.sql"), null)
  assert.equal(classifyCoverageSource("apps/storefront/src/app/new-style.css")?.id, "storefront-css-browser")
})

test("admin and vendor locale JSON use explicit parity evidence rather than blanket exclusion", () => {
  const admin = classifyCoverageSource("apps/admin/src/i18n/en.json")
  const vendor = classifyCoverageSource("apps/vendor/src/i18n/tr.json")
  assert.equal(admin?.id, "admin-i18n-json")
  assert.equal(vendor?.id, "vendor-i18n-json")
  assert.equal(admin?.mode, "alternative")
  assert.equal(vendor?.mode, "alternative")
  assert.ok(admin.requiredFiles.includes("apps/admin/src/i18n/__tests__/resource-parity.unit.spec.ts"))
  assert.ok(vendor.requiredFiles.includes("apps/vendor/src/i18n/__tests__/resource-parity.unit.spec.ts"))
  assert.deepEqual(admin.requiredFoundationSuite, {
    id:"admin",
    name:"Admin organization management and localization"
  })
  assert.deepEqual(vendor.requiredFoundationSuite, {
    id:"vendor",
    name:"Vendor returns, vehicles and localization"
  })
  assert.deepEqual(admin.requiredWorkflowText, [])
  assert.deepEqual(vendor.requiredWorkflowText, [])
  assert.deepEqual(validateCoverageEvidence("apps/admin/src/i18n/en.json"), [])
  assert.deepEqual(validateCoverageEvidence("apps/vendor/src/i18n/tr.json"), [])
})

test("Admin and Vendor locale evidence follows the real matrix entry and shell test invocation", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8")
  const suiteRunner = readFileSync(new URL("./run-foundation-static-suites.sh", import.meta.url), "utf8")
  const matrix = getCoverageSourceMatrix()
  const admin = matrix.rules.find(rule => rule.id === "admin-i18n-json")
  const vendor = matrix.rules.find(rule => rule.id === "vendor-i18n-json")
  const positive = {
    admin:validateFoundationSuiteEvidence(workflow, suiteRunner, admin.requiredFoundationSuite, admin.requiredFiles),
    vendor:validateFoundationSuiteEvidence(workflow, suiteRunner, vendor.requiredFoundationSuite, vendor.requiredFiles)
  }

  reportTestContext({
    scenario:{name:"Admin and Vendor locale evidence follows the real Foundation matrix and test runner",contract:"coverage source -> Foundation matrix -> shell suite runner -> parity test"},
    initialState:{workflow:".github/workflows/identity-organization-foundation.yml",runner:"quality/ci/run-foundation-static-suites.sh"},
    inputData:{suites:["admin","vendor"],requiredParityTests:2},
    intermediateGateResults:[
      {gate:"admin-parity-invocation",expected:[],actual:positive.admin,status:positive.admin.length===0?"PASS":"FAIL"},
      {gate:"vendor-parity-invocation",expected:[],actual:positive.vendor,status:positive.vendor.length===0?"PASS":"FAIL"}
    ],
    expected:{admin:[],vendor:[],removedAdminParity:"MISSING_FOUNDATION_SUITE_TEST_INVOCATION"},
    actual:positive
  })

  assert.deepEqual(positive.admin, [])
  assert.deepEqual(positive.vendor, [])
  const brokenScript = suiteRunner.replace(
    "src/i18n/__tests__/resource-parity.unit.spec.ts",
    "src/i18n/__tests__/missing-resource-parity.unit.spec.ts"
  )
  const failures = validateFoundationSuiteEvidence(
    workflow, brokenScript, admin.requiredFoundationSuite, admin.requiredFiles
  )
  assert.ok(failures.some(error => error.startsWith("MISSING_FOUNDATION_SUITE_TEST_INVOCATION:admin:")),
    "coverage evidence must fail closed when the Admin suite runner stops executing its parity test")
})

test("unknown JSON under production source roots fails closed unless explicitly classified", () => {
  assert.equal(classifyCoverageSource("apps/admin/src/config/runtime.json"), null)
  assert.equal(classifyCoverageSource("apps/vendor/src/i18n/en.json").id, "vendor-i18n-json")
})



test("Codecov patch paths agree with LCOV and alternative-evidence classifications", () => {
  for (const path of [
    "packages/api/src/modules/dogruadres-quote/service.ts",
    "packages/api/src/modules/dogruadres-access/migrations/Migration20261218000000.ts",
    "apps/storefront/src/lib/pricing.ts",
    "apps/storefront/next.config.ts",
  ]) assert.equal(isCodecovPatchPathIncluded(path), true, path)

  for (const path of [
    "packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts",
    "packages/api/src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql",
    "packages/api/src/workspaces/features/quotes/script.ts",
    "packages/api/src/workspaces/platform/script.ts",
    "packages/api/src/workspaces/shared/runtime/lifecycle.ts",
    "apps/storefront/src/app/globals.css",
    "apps/admin/src/i18n/en.json",
    "apps/vendor/src/i18n/tr.json",
  ]) assert.equal(isCodecovPatchPathIncluded(path), false, path)
})

test("quote SQL alternative evidence requires the actual read-only PG16 execution contract", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-sql-evidence-"))
  try {
    const testFile = "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    const sqlProof = [
      'readFileSync(resolve(__dirname, "../../src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql"), "utf8")',
      'await tx.unsafe("SET TRANSACTION READ ONLY")',
      "return tx.unsafe(sql, [organizationId])",
      "assert.deepEqual(actual, expected",
      "PASS #779 legacy impact SQL executes on PG16 in READ ONLY mode",
    ].join("\n")
    writeFileSync(join(root, testFile), sqlProof)
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    steps:",
      "      - name: quote legacy SQL PG16 execution",
      "        run: |",
      "          bun integration-tests/postgres/quote-lifecycle.pg16.test.ts",
    ].join("\n"))
    assert.deepEqual(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql", root), [])
    writeFileSync(join(root, testFile), "test exists but does not execute SQL")
    assert.ok(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql", root).some(x => x.includes("MISSING_REQUIRED_TEST_BEHAVIOR")))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("migration evidence must import and execute the exact changed migration class", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-migration-evidence-"))
  try {
    const testFile = "packages/api/integration-tests/postgres/quote-lifecycle.pg16.test.ts"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    writeFileSync(join(root, testFile), [
      'import { Migration20990101000000 } from "../../src/modules/dogruadres-quote/migrations/Migration20990101000000"',
      "await applyMigration(new Migration20990101000000(null, null))",
    ].join("\n"))
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      "      - name: run exact quote migration test",
      "        run: |",
      "          bun integration-tests/postgres/quote-lifecycle.pg16.test.ts",
    ].join("\n"))
    assert.deepEqual(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/Migration20990101000000.ts", root), [])
    writeFileSync(join(root, testFile), 'import { Migration20990101000000 } from "./migration";')
    assert.ok(validateCoverageEvidence("packages/api/src/modules/dogruadres-quote/migrations/Migration20990101000000.ts", root).some(x => x.includes("MISSING_EXACT_PG16_MIGRATION_EXECUTION")))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test("browser platform workspace wrapper is mapped to browser alternative evidence", () => {
  const rule = classifyCoverageSource("packages/api/src/workspaces/platform/script.ts")
  assert.equal(rule.id, "browser-workspace-runtime")
  assert.equal(rule.mode, "alternative")
  assert.equal(isCodecovPatchPathIncluded("packages/api/src/workspaces/platform/script.ts"), false)
})


test("Job Board SQL service and exact feature migrations require the named PG16 acceptance", () => {
  const service = classifyCoverageSource("packages/api/src/modules/dogruadres-job-board/service.ts")
  assert.equal(service.id, "job-board-service-pg16")
  assert.equal(service.mode, "alternative")
  assert.equal(isCodecovPatchPathIncluded("packages/api/src/modules/dogruadres-job-board/service.ts"), false)

  const migrations = [
    "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261225180000.ts",
    "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261225200000.ts",
    "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261226130000.ts",
    "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261228120000.ts",
    "packages/api/src/modules/dogruadres-access/migrations/Migration20261225190000.ts",
    "packages/api/src/modules/dogruadres-audit-index/migrations/Migration20261225210000.ts",
  ]
  for (const path of migrations) {
    const rule = classifyCoverageSource(path)
    assert.equal(rule.id, "job-board-pg16-migrations", path)
    assert.equal(rule.mode, "alternative", path)
    assert.equal(isCodecovPatchPathIncluded(path), false, path)
    assert.deepEqual(rule.requiredFiles, ["packages/api/integration-tests/postgres/job-board.pg16.test.ts"])
  }
})

test("Job Board PG16 evidence is exact-test and exact-workflow bound", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-job-board-pg16-"))
  try {
    const testFile = "packages/api/integration-tests/postgres/job-board.pg16.test.ts"
    const workflowFile = ".github/workflows/identity-organization-foundation.yml"
    mkdirSync(join(root, "packages/api/integration-tests/postgres"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    const testSource = [
      'import { Migration20261225180000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261225180000"',
      'import { Migration20261225200000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261225200000"',
      'import { Migration20261226130000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261226130000"',
      'import { Migration20261228120000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261228120000"',
      'import { Migration20261225190000 } from "../../src/modules/dogruadres-access/migrations/Migration20261225190000"',
      'import { Migration20261225210000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261225210000"',
      "await migrate(db, Migration20261225180000)",
      "await migrate(db, Migration20261225190000)",
      "await migrate(db, Migration20261225200000)",
      "await migrate(db, Migration20261226130000)",
      "await migrate(db, Migration20261228120000)",
      "await migrate(db, Migration20261225210000)",
      "await service.createListing",
      "await service.submitListing",
      "await service.moderateListing",
      "await service.candidatePreviews",
      "await service.fullListing",
      "await service.saveCandidateProfile",
      "await service.apply",
      "await service.organizationApplications",
      "await service.updateApplicationStatus",
      "await service.updateListing",
      "await service.closeListing",
      "await service.claimJobBoardAuditOutbox",
      "await service.readClaimedJobBoardAudit",
      "await service.deferJobBoardAudit",
      "await service.quarantineJobBoardAudit",
      "await service.acknowledgeJobBoardAudit",
      "Owner permission migration updates only live protected Owner groups",
      "Audit Index accepts Job Board source and rejects an unknown source",
      "an Organization reads the profile version captured at submission after the Person updates their current profile",
      "submitted profile versions and employment history reject UPDATE DELETE and TRUNCATE",
      "DA-JOB candidate snapshots are immutable",
      "truncate da_job_candidate_employment",
    ].join("\n")
    writeFileSync(join(root, testFile), testSource)
    writeFileSync(join(root, workflowFile), [
      "jobs:",
      "  pg16:",
      "    name: MFA migration and transaction — isolated PostgreSQL 16",
      "    steps:",
      "      - name: DA-JOB real migration and service acceptance",
      "        run: |",
      "          bun integration-tests/postgres/job-board.pg16.test.ts",
    ].join("\n"))

    const paths = [
      "packages/api/src/modules/dogruadres-job-board/service.ts",
      "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261225180000.ts",
      "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261225200000.ts",
      "packages/api/src/modules/dogruadres-job-board/migrations/Migration20261228120000.ts",
      "packages/api/src/modules/dogruadres-access/migrations/Migration20261225190000.ts",
      "packages/api/src/modules/dogruadres-audit-index/migrations/Migration20261225210000.ts",
    ]
    for (const path of paths) assert.deepEqual(validateCoverageEvidence(path, root), [], path)

    writeFileSync(join(root, workflowFile), "jobs:\n  pg16:\n    steps:\n      - name: documentation only\n        run: echo no-test")
    assert.ok(validateCoverageEvidence(paths[0], root).some(value => value.includes("MISSING_REQUIRED_WORKFLOW_EVIDENCE")))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
