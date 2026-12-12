import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  jestGlobExecuted,
  resolveToken,
  tokenCandidates,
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
    assert.equal(
      jestGlobExecuted("packages/api/src/api/y/__tests__/y.unit.spec.tsx"),
      true,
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
