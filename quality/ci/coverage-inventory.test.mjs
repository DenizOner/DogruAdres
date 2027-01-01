import assert from "node:assert/strict"
import { describe } from "node:test"
import { test as it, reportTestContext } from "../testing/node-test.mjs"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  jestGlobExecuted,
  hasFullApiUnitCoverageStep,
  resolveToken,
  tokenCandidates,
  runTextOf,
  findOrphans,
  collectInventory,
  collectExecutedPaths,
} from "./coverage-inventory.mjs"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

describe("jestGlobExecuted mirrors packages/api jest unit testMatch", () => {
  it("accepts api src unit specs under __tests__", () => {
    assert.equal(
      jestGlobExecuted("packages/api/src/modules/x/__tests__/x.unit.spec.ts"),
      true,
    )
    // jest.config testMatch class is [jt]s (no x): a .tsx spec is NOT
    // executed by the glob and must be credited explicitly or allowlisted.
    assert.equal(
      jestGlobExecuted("packages/api/src/api/y/__tests__/y.unit.spec.tsx"),
      false,
    )
  })

  it("rejects specs outside the glob", () => {
    assert.equal(jestGlobExecuted("packages/api/src/modules/x/x.unit.spec.ts"), false)
    assert.equal(
      jestGlobExecuted("packages/api/src/infrastructure/config/__tests__/production-secrets.unit.test.ts"),
      false,
    )
    assert.equal(jestGlobExecuted("apps/admin/src/routes/x.unit.spec.tsx"), false)
  })
})

describe("workflow token resolution", () => {
  it("resolves cwd-relative tokens against the step working-directory", () => {
    assert.deepEqual(resolveToken("src/lib/helpers/a.ts", "apps/storefront"), [
      "apps/storefront/src/lib/helpers/a.ts",
    ])
    assert.deepEqual(resolveToken("src/modules/x.ts", "packages/api"), [
      "packages/api/src/modules/x.ts",
    ])
    assert.deepEqual(resolveToken("quality/ci/x.test.mjs", ""), ["quality/ci/x.test.mjs"])
  })

  it("resolves ../ tokens against the step working-directory", () => {
    assert.deepEqual(
      resolveToken("../../quality/ci/acceptance-gate.test.mjs", "packages/api"),
      ["quality/ci/acceptance-gate.test.mjs"],
    )
  })

  it("generates candidate forms for context-free workflow text", () => {
    const candidates = tokenCandidates("src/routes/vehicles/__tests__/v.unit.spec.ts")
    assert.ok(candidates.includes("apps/vendor/src/routes/vehicles/__tests__/v.unit.spec.ts"))
    assert.ok(candidates.includes("packages/api/src/routes/vehicles/__tests__/v.unit.spec.ts"))
  })

  it("runTextOf keeps only run values, not comments or env mentions", () => {
    const text = [
      "      - name: example src/should-not-count.unit.spec.ts",
      "        env:",
      "          NOTE: src/also-not-count.unit.spec.ts",
      "        run: |",
      "          bun test src/real-run.unit.spec.ts",
      "      - name: next",
      "        run: node --test quality/ci/x.test.mjs # trailing",
    ].join("\n")
    const runText = runTextOf(text)
    assert.ok(runText.includes("src/real-run.unit.spec.ts"))
    assert.ok(runText.includes("quality/ci/x.test.mjs"))
    assert.ok(!runText.includes("should-not-count"))
    assert.ok(!runText.includes("also-not-count"))
  })

  it("re-scans the block-terminating line and captures plain multiline runs", () => {
    const text = [
      "        run: |",
      "          bun test src/block-a.unit.spec.ts",
      "        run: node --test src/inline-b.unit.spec.ts",
      "          src/plain-multiline.unit.spec.ts",
      "        run: >2",
      "          bun test src/block-c.unit.spec.ts",
      "      - name: after",
    ].join("\n")
    const runText = runTextOf(text)
    assert.ok(runText.includes("src/block-a.unit.spec.ts"))
    assert.ok(runText.includes("src/inline-b.unit.spec.ts"))
    assert.ok(runText.includes("src/plain-multiline.unit.spec.ts"))
    assert.ok(runText.includes("src/block-c.unit.spec.ts"))
  })

  it("measures dash-first run steps by key column, not raw indent", () => {
    const text = [
      "      - run: node --test src/dash-a.unit.spec.ts",
      "        env:",
      "          NOTE: src/env-not-run.unit.spec.ts",
      "      - run: |",
      "          bun test src/dash-b.unit.spec.ts",
      "      - name: after",
    ].join("\n")
    const runText = runTextOf(text)
    assert.ok(runText.includes("src/dash-a.unit.spec.ts"))
    assert.ok(runText.includes("src/dash-b.unit.spec.ts"))
    assert.ok(!runText.includes("env-not-run"))
  })
})

describe("workflow shell dispatcher evidence", () => {
  it("resolves run_suite paths and verifies API unit coverage in an external shell dispatcher", (t) => {
    reportTestContext(t, {
      scenario: {
        name: "shell dispatcher execution inventory and API unit-test partitioning",
        source: "temporary isolated repository fixture",
      },
      initialState: {
        fixtureRoot: "not-created",
        workflowDispatcher: "not-written",
        shellInvocation: "not-executed",
      },
      inputData: {
        testPaths: [
          "apps/admin/src/routes/example/__tests__/example.unit.spec.tsx",
          "apps/storefront/src/components/example/example.unit.test.mjs",
        ],
        apiSuiteValues: ["api-unit-1", "api-unit-2", "api-unit-3", "api-unit-4"],
        expectedPartitionSelector: '--shard="${partition}/4"',
      },
      intermediateGateResults: [],
      expected: {
        adminAndStorefrontPathsResolved: true,
        completeApiUnitDenominatorRecognized: true,
        invalidPartitionSelectorRejected: true,
        orphanSuites: [],
      },
      actual: { phase: "fixture-setup-before-assertions" },
    })
    const root = mkdtempSync(join(tmpdir(), "coverage-shell-dispatcher-"))
    try {
      const adminSuite = "apps/admin/src/routes/example/__tests__/example.unit.spec.tsx"
      const storefrontSuite = "apps/storefront/src/components/example/example.unit.test.mjs"
      for (const path of [adminSuite, storefrontSuite]) {
        const full = join(root, path)
        mkdirSync(dirname(full), { recursive: true })
        writeFileSync(full, "test('fixture', () => {})\n")
      }
      mkdirSync(join(root, "packages/api"), { recursive: true })
      writeFileSync(join(root, "packages/api/jest.config.js"), [
        'if (process.env.TEST_TYPE === "integration:http") {}',
        'else if (process.env.TEST_TYPE === "unit") {',
        '  module.exports.testMatch = ["**/src/**/__tests__/**/*.unit.spec.[jt]s"]',
        '}',
      ].join("\n"))
      mkdirSync(join(root, ".github/workflows"), { recursive: true })
      mkdirSync(join(root, "quality/ci"), { recursive: true })
      const workflow = [
        "jobs:",
        "  static-test-suites:",
        "    strategy:",
        "      matrix:",
        "        include:",
        "          - suite: api-unit-1",
        "          - suite: api-unit-2",
        "          - suite: api-unit-3",
        "          - suite: api-unit-4",
        "    steps:",
        "      - name: Run API unit-test partition",
        "        run: bash quality/ci/run-foundation-static-suites.sh",
        "  static-coverage:",
        "    steps:",
        "      - name: Collect exact API unit-test partition reports",
        "        run: |",
        "          for partition in 1 2 3 4; do",
        '            add_report "packages/api/coverage/unit-partition-${partition}/lcov.info" required',
        "          done",
      ].join("\n")
      const script = [
        "#!/usr/bin/env bash",
        'case "$FOUNDATION_SUITE" in',
        "  admin)",
        '    cd "$ROOT/apps/admin"',
        "    run_suite admin node runner.mjs -- bun test src/routes/example/__tests__/example.unit.spec.tsx",
        "    ;;",
        "  storefront)",
        '    cd "$ROOT/apps/storefront"',
        "    run_suite storefront node runner.mjs -- node --test src/components/example/example.unit.test.mjs",
        "    ;;",
        "  api-unit-1|api-unit-2|api-unit-3|api-unit-4)",
        '    cd "$ROOT/packages/api"',
        "    export TEST_TYPE=unit",
        '    partition="${FOUNDATION_SUITE##*-}"',
        '    run_suite api-domain-unit-tests-partition node runner.mjs -- bun run jest --runInBand --shard="${partition}/4" --coverage --coverageDirectory="coverage/unit-partition-${partition}" --collectCoverageFrom=\'src/**/*.{ts,tsx}\' --collectCoverageFrom=\'!src/**/__tests__/**\' --collectCoverageFrom=\'medusa-config.ts\'',
        "    ;;",
        "esac",
      ].join("\n")
      writeFileSync(join(root, ".github/workflows/identity-organization-foundation.yml"), workflow)
      writeFileSync(join(root, "quality/ci/run-foundation-static-suites.sh"), script)

      const executed = collectExecutedPaths(root)
      assert.ok(executed.has(adminSuite), "admin suite must resolve under apps/admin")
      assert.ok(executed.has(storefrontSuite), "storefront suite must resolve under apps/storefront")
      assert.equal(hasFullApiUnitCoverageStep(root), true,
        "the shell dispatcher, four matrix selectors and four LCOV reports retain the complete API Jest denominator")

      const missingShardFour = workflow.replace('          - suite: api-unit-4', "")
      assert.notEqual(missingShardFour, workflow,
        "the negative fixture must actually remove API partition 4")
      writeFileSync(join(root, ".github/workflows/identity-organization-foundation.yml"), missingShardFour)
      assert.equal(hasFullApiUnitCoverageStep(root), false,
        "a missing API matrix partition must fail closed")
      writeFileSync(join(root, ".github/workflows/identity-organization-foundation.yml"), workflow)
      assert.deepEqual(findOrphans(root).orphans, [])

      writeFileSync(
        join(root, "quality/ci/run-foundation-static-suites.sh"),
        script.replace('--shard="${partition}/4"', "--shard=1/4"),
      )
      assert.equal(hasFullApiUnitCoverageStep(root), false,
        "an invalid dynamic selector must not earn full API coverage credit")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("workflow glob inventory evidence", () => {
  it("expands shell globs only to real inventoried suites that match", () => {
    const root = mkdtempSync(join(tmpdir(), "coverage-workflow-glob-"))
    try {
      const selected = "quality/automation/repo-pulse.test.mjs"
      const nested = "quality/automation/nested/not-selected.test.mjs"
      const unrelated = "quality/ci/orphan.test.mjs"
      for (const path of [selected, nested, unrelated]) {
        const full = join(root, path)
        mkdirSync(dirname(full), { recursive: true })
        writeFileSync(full, "test('fixture', () => {})\n")
      }
      mkdirSync(join(root, ".github/workflows"), { recursive: true })
      writeFileSync(join(root, ".github/workflows/governance.yml"), [
        "name: Governance",
        "jobs:",
        "  tests:",
        "    steps:",
        "      - name: Run automation contracts",
        "        run: node --test quality/automation/*.test.mjs",
      ].join("\n"))

      const executed = collectExecutedPaths(root)
      assert.ok(executed.has(selected), "matching root-level suite must be credited")
      assert.ok(!executed.has(nested), "single-star glob must not cross a directory")
      assert.ok(!executed.has(unrelated), "unrelated suite must not be credited")
      const { orphans } = findOrphans(root)
      assert.ok(!orphans.includes(selected))
      assert.ok(orphans.includes(nested))
      assert.ok(orphans.includes(unrelated))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("findOrphans fail-closed fixtures", () => {
  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "coverage-inventory-"))
    mkdirSync(join(root, "packages/api/src/x/__tests__"), { recursive: true })
    mkdirSync(join(root, ".github/workflows"), { recursive: true })
    mkdirSync(join(root, "quality/ci"), { recursive: true })
    writeFileSync(
      join(root, "packages/api/src/x/__tests__/orphan.unit.spec.ts"),
      "export {}\n",
    )
    writeFileSync(join(root, ".github/workflows/w.yml"), "name: w\njobs: {}\n")
    writeFileSync(
      join(root, "quality/ci/coverage-inventory-allowlist.json"),
      JSON.stringify({ entries: [] }),
    )
    return root
  }

  it("flags an orphan, suppresses with a reasoned allowlist entry, flags stale entries", () => {
    const root = fixture()
    try {
      const orphanPath = "packages/api/src/x/__tests__/orphan.unit.spec.ts"
      // Without the verified full TEST_TYPE=unit coverage step, this API
      // suite is also an orphan; its path alone does not earn glob credit.
      let result = findOrphans(root)
      assert.ok(result.orphans.includes(orphanPath))

      writeFileSync(
        join(root, "quality/ci/coverage-inventory-allowlist.json"),
        JSON.stringify({
          entries: [
            { path: orphanPath, reason: "fixture reason" },
            { path: "apps/vendor/src/routes/gone.unit.spec.ts", reason: "stale fixture" },
          ],
        }),
      )
      result = findOrphans(root)
      assert.deepEqual(result.orphans, [])
      assert.deepEqual(result.staleAllowlist, ["apps/vendor/src/routes/gone.unit.spec.ts"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("repository inventory guard", () => {
  it("finds the expected DogruAdres unit suites on disk", () => {
    const inventory = collectInventory(repoRoot)
    assert.ok(inventory.length >= 100, `inventory too small: ${inventory.length}`)
    assert.ok(inventory.includes("packages/api/src/api/organization/__tests__/organization-quotes.unit.spec.ts"))
    assert.ok(inventory.includes("apps/storefront/src/components/molecules/LoginForm/LoginForm.navigation.unit.test.mjs"))
    assert.equal(hasFullApiUnitCoverageStep(repoRoot), true,
      "API unit suites are only glob-credited while the Foundation LCOV full-run step exists")
  })

  it("every inventoried suite is executed by CI or allowlisted with a reason", () => {
    const { orphans, staleAllowlist, invalidAllowlist } = findOrphans(repoRoot)
    assert.deepEqual(invalidAllowlist, [])
    assert.deepEqual(staleAllowlist, [])
    assert.deepEqual(
      orphans,
      [],
      `orphan suites executed by no CI step:\n${orphans.join("\n")}`,
    )
  })
})


describe("full API Jest unit-glob execution contract", () => {
  it("does not credit API suites when the Foundation full-glob coverage step is absent", () => {
    const root = mkdtempSync(join(tmpdir(), "coverage-api-glob-"))
    try {
      const suite = "packages/api/src/modules/example/__tests__/example.unit.spec.ts"
      const unrelatedSuite = "packages/api/src/modules/other/__tests__/other.unit.spec.ts"
      const workflow = ".github/workflows/identity-organization-foundation.yml"
      mkdirSync(join(root, "packages/api/src/modules/example/__tests__"), { recursive: true })
      mkdirSync(join(root, "packages/api/src/modules/other/__tests__"), { recursive: true })
      mkdirSync(join(root, ".github/workflows"), { recursive: true })
      writeFileSync(join(root, "packages/api/jest.config.js"), [
        'if (process.env.TEST_TYPE === "integration:http") {}',
        'else if (process.env.TEST_TYPE === "unit") {',
        '  module.exports.testMatch = ["**/src/**/__tests__/**/*.unit.spec.[jt]s"]',
        '}',
      ].join("\n"))
      writeFileSync(join(root, suite), "test('example', () => {})\n")
      writeFileSync(join(root, unrelatedSuite), "test('other', () => {})\n")
      const fullRun = [
        "jobs:",
        "  static:",
        "    steps:",
        "      - name: Full API unit coverage - all DogruAdres suites",
        "        working-directory: packages/api",
        "        env:",
        "          TEST_TYPE: unit",
        "        run: bun run jest --runInBand --coverage",
      ].join("\n")
      writeFileSync(join(root, workflow), fullRun)
      assert.equal(hasFullApiUnitCoverageStep(root), true)
      assert.deepEqual(findOrphans(root).orphans, [])

      const completePartitions = [
        "jobs:",
        "  static:",
        "    steps:",
        "      - name: Full API unit-test coverage — both partitions",
        "        working-directory: packages/api",
        "        env:",
        "          TEST_TYPE: unit",
        "        run: |",
        "          node runner.mjs -- bun run jest --runInBand --shard=1/2 --coverage",
        "          node runner.mjs -- bun run jest --runInBand --shard=2/2 --coverage",
      ].join("\n")
      writeFileSync(join(root, workflow), completePartitions)
      assert.equal(hasFullApiUnitCoverageStep(root), true,
        "both Jest partitions must be present before the API unit suite receives full coverage credit")
      assert.deepEqual(findOrphans(root).orphans, [])

      // Missing, duplicate and inconsistent API unit-test partitions fail closed.
      writeFileSync(join(root, workflow), completePartitions.replace(
        "          node runner.mjs -- bun run jest --runInBand --shard=2/2 --coverage", ""))
      assert.equal(hasFullApiUnitCoverageStep(root), false)
      writeFileSync(join(root, workflow), completePartitions.replace(
        "--shard=2/2", "--shard=1/2"))
      assert.equal(hasFullApiUnitCoverageStep(root), false)
      writeFileSync(join(root, workflow), completePartitions.replace(
        "--shard=2/2", "--shard=2/3"))
      assert.equal(hasFullApiUnitCoverageStep(root), false)

      writeFileSync(join(root, workflow), [
        "jobs:",
        "  static:",
        "    steps:",
        "      - name: Focused API unit coverage",
        "        working-directory: packages/api",
        "        env:",
        "          TEST_TYPE: unit",
        "        run: bun run jest --runInBand --runTestsByPath src/modules/example/__tests__/example.unit.spec.ts --coverage",
      ].join("\n"))
      assert.equal(hasFullApiUnitCoverageStep(root), false)
      assert.ok(!findOrphans(root).orphans.includes(suite),
        "a suite directly named by runTestsByPath is a configured explicit run")
      assert.ok(findOrphans(root).orphans.includes(unrelatedSuite),
        "an unreferenced suite must not inherit coverage credit from a named subset")

      writeFileSync(join(root, workflow), fullRun)
      writeFileSync(join(root, "packages/api/jest.config.js"), [
        'if (process.env.TEST_TYPE === "integration:http") {}',
        'else if (process.env.TEST_TYPE === "unit") {',
        '  module.exports.testMatch = ["**/src/**/__tests__/**/*.unit.spec.tsx"]',
        '}',
      ].join("\n"))
      assert.equal(hasFullApiUnitCoverageStep(root), false,
        "a changed Jest testMatch cannot be silently treated as the known [jt]s glob")
      assert.ok(findOrphans(root).orphans.includes(suite))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("workflow comments and echo/printf output do not count as executed test commands", () => {
    const root = mkdtempSync(join(tmpdir(), "coverage-run-command-"))
    try {
      const suite = "apps/vendor/src/routes/v/__tests__/v.unit.spec.ts"
      const workflow = ".github/workflows/example.yml"
      mkdirSync(join(root, "apps/vendor/src/routes/v/__tests__"), { recursive: true })
      mkdirSync(join(root, ".github/workflows"), { recursive: true })
      writeFileSync(join(root, suite), "test('v', () => {})\n")
      writeFileSync(join(root, workflow), [
        "jobs:",
        "  test:",
        "    steps:",
        "      - name: Documentation only",
        "        run: |",
        "          echo 'node --test apps/vendor/src/routes/v/__tests__/v.unit.spec.ts'",
        "          # node --test apps/vendor/src/routes/v/__tests__/v.unit.spec.ts",
      ].join("\n"))
      const result = findOrphans(root)
      assert.ok(result.orphans.includes(suite))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
