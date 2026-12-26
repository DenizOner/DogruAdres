// Bun-native line coverage for the effective-permission fail-closed branches.
// The Jest unit suite also asserts these rules; this file makes the production
// TypeScript lines measurable in the Bun LCOV report used by the CI coverage gate.
import { expect, test } from "bun:test"
import { PermissionGroupOperations } from "../authorization/permission-groups"

const membershipId = "damem_coverage_guard"
const operations = new PermissionGroupOperations({}, async () => [])

function makeDb(input: {
  membership?: any[]
  personal?: any[]
  groups?: any[]
} = {}) {
  const calls: string[] = []
  const db = {
    calls,
    async execute(sql: string) {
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

  expect(await operations.personalEffectivePermission(db as any, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(1)
})

test("duplicate active personal-permission rows fail closed", async () => {
  const db = makeDb({
    personal: [{ mode: "deny" }, { mode: "allow" }],
    groups: [{ actions: ["vehicle.update"] }],
  })

  expect(await operations.personalEffectivePermission(db as any, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(2)
})

test("unknown active personal-permission modes fail closed", async () => {
  const db = makeDb({
    personal: [{ mode: "corrupt" }],
    groups: [{ actions: ["vehicle.update"] }],
  })

  expect(await operations.personalEffectivePermission(db as any, membershipId, "vehicle.update")).toBe(false)
  expect(db.calls).toHaveLength(2)
})

test("member baseline remains the final fallback when no personal or group grant exists", async () => {
  const db = makeDb({ personal: [], groups: [] })

  expect(await operations.personalEffectivePermission(db as any, membershipId, "vehicle.create")).toBe(true)
  expect(db.calls).toHaveLength(3)
})
