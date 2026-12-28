// Bun-native line coverage for the effective-permission fail-closed branches.
// Kept outside packages/api so the production Medusa TypeScript project does not
// attempt to resolve the Bun-only test module.
import { expect, test } from '../testing/bun-test.mjs'
import { PermissionGroupOperations } from "../../packages/api/src/modules/dogruadres-access/authorization/permission-groups.ts"

const membershipId = "damem_coverage_guard"
const operations = new PermissionGroupOperations({}, async () => [])

function makeDb(input = {}) {
  const calls = []
  const db = {
    calls,
    async execute(sql) {
      calls.push(sql)
      if (sql.includes("select m.id, m.organization_id")) {
        return input.membership ?? [{
          id: membershipId,
          organization_id: "daorg_coverage_guard",
          role: "member",
          protected_owner: false,
          status: "active",
        }]
      }
      if (sql.includes("select mode from da_organization_personal_permission")) {
        return input.personal ?? []
      }
      if (sql.includes("select g.actions from da_organization_permission_group_member")) {
        return input.groups ?? []
      }
      return []
    },
  }
  return db
}

test("unknown membership roles fail closed before reading personal or group grants", async () => {
  const db = makeDb({
    membership: [{
      id: membershipId,
      organization_id: "daorg_coverage_guard",
      role: "guest",
      protected_owner: false,
      status: "active",
    }],
    personal: [{ mode: "allow" }],
    groups: [{ actions: ["vehicle.update"] }],
  })

  expect(await operations.personalEffectivePermission(db, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(1)
})

test("duplicate active personal-permission rows fail closed", async () => {
  const db = makeDb({
    personal: [{ mode: "deny" }, { mode: "allow" }],
    groups: [{ actions: ["vehicle.update"] }],
  })

  expect(await operations.personalEffectivePermission(db, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(2)
})

test("unknown active personal-permission modes fail closed", async () => {
  const db = makeDb({
    personal: [{ mode: "corrupt" }],
    groups: [{ actions: ["vehicle.update"] }],
  })

  expect(await operations.personalEffectivePermission(db, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(2)
})

test("member baseline remains the final fallback when no personal or group grant exists", async () => {
  const db = makeDb({ personal: [], groups: [] })

  expect(await operations.personalEffectivePermission(db, membershipId, "vehicle.create")).toBe(true)
  expect(db.calls).toHaveLength(3)
})

test("role-policy fallback is evaluated when an inherited action has no matching group grant", async () => {
  const db = makeDb({
    personal: [{ mode: "inherit" }],
    groups: [{ actions: ["vehicle.read"] }],
  })

  // The group grants a different action; the effective group/personal decision
  // is false, so the central Member/Admin baseline is evaluated as the final step.
  expect(await operations.personalEffectivePermission(db, membershipId, "membership.manage")).toBe(false)
  expect(db.calls).toHaveLength(3)
})
