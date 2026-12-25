import { PermissionGroupOperations } from "../permission-groups"

describe("PermissionGroupOperations.personalEffectivePermission", () => {
  const membershipId = "damem_vehicle_test"

  function makeDb(input: {
    membership?: any[]
    personal?: any[]
    groups?: any[]
  } = {}) {
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("select m.id, m.organization_id")) {
        return input.membership ?? [{
          id: membershipId, organization_id: "daorg_1", role: "member",
          protected_owner: false, status: "active",
        }]
      }
      if (sql.includes("select mode from da_organization_personal_permission")) return input.personal ?? []
      if (sql.includes("select g.actions from da_organization_permission_group_member")) return input.groups ?? []
      return []
    })
    return { execute } as any
  }

  const operations = new PermissionGroupOperations({}, async () => [])

  it("combines group actions and the Member baseline while filtering malformed/duplicate group actions", async () => {
    const db = makeDb({
      groups: [
        { actions: ["vehicle.delete", "vehicle.create", 42, "unknown.action", "vehicle.create"] },
        { actions: null },
      ],
    })
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.delete")).resolves.toBe(true)
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.update")).resolves.toBe(true)
  })

  it("lets an explicit personal deny override group and baseline grants", async () => {
    const db = makeDb({
      personal: [{ mode: "deny" }],
      groups: [{ actions: ["vehicle.create"] }],
    })
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.create")).resolves.toBe(false)
  })

  it("fails closed for a deleted/inactive or unknown membership/action", async () => {
    await expect(operations.personalEffectivePermission(makeDb({ membership: [] }), membershipId, "vehicle.read")).resolves.toBe(false)
    const db = makeDb()
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.fly" as any)).resolves.toBe(false)
    expect(db.execute).not.toHaveBeenCalled()
  })
})
