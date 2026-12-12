import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  jestGlobExecuted,
  resolveToken,
  tokenCandidates,
  runTextOf,
  findOrphans,
  collectInventory,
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
      // The api-src glob executes this file, so use a vendor orphan instead:
      mkdirSync(join(root, "apps/vendor/src/routes/v/__tests__"), { recursive: true })
      writeFileSync(join(root, "apps/vendor/src/routes/v/__tests__/v.unit.spec.ts"), "export {}\n")
      let result = findOrphans(root)
      assert.ok(result.orphans.includes("apps/vendor/src/routes/v/__tests__/v.unit.spec.ts"))
      assert.ok(!result.orphans.includes(orphanPath))

      writeFileSync(
        join(root, "quality/ci/coverage-inventory-allowlist.json"),
        JSON.stringify({
          entries: [
            { path: "apps/vendor/src/routes/v/__tests__/v.unit.spec.ts", reason: "fixture reason" },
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
