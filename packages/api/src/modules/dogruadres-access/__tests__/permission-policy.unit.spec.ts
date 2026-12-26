/* eslint-disable @typescript-eslint/no-explicit-any */
import { PermissionGroupOperations } from "../authorization/permission-groups"
import {
  PERMISSION_CATALOG,
  DEFAULT_OWNER_ACTIONS,
  organizationActionAllowed,
  effectiveGroupOrPersonalAllowed,
  type OrganizationAction,
} from "../authorization/role-action-policy"

/** KM-02/KM-03 (#780): three-option personal permission + multi-group union.
 * - deny overrides every group allow
 * - allow grants only delegable actions
 * - inherit = union of active groups (silence never vetoes another group)
 * - no source fails closed
 */
describe("effectiveGroupOrPersonalAllowed (KM-02/KM-03)", () => {
  const allActions = Object.keys(PERMISSION_CATALOG) as OrganizationAction[]

  it("catalog is complete: owner defaults cover every cataloged action", () => {
    expect(new Set(DEFAULT_OWNER_ACTIONS).size).toBe(allActions.length)
    for (const a of allActions) {
      expect(organizationActionAllowed("owner", a, true, false)).toBe(true)
      expect(organizationActionAllowed("owner", a, false, true)).toBe(false)
    }
  })

  it("deny overrides a group allow", () => {
    expect(
      effectiveGroupOrPersonalAllowed({
        action: "vehicle.create",
        personalMode: "deny",
        groupActions: ["vehicle.create"],
      }),
    ).toBe(false)
  })

  it("allow grants a delegable action even with no groups", () => {
    expect(
      effectiveGroupOrPersonalAllowed({
        action: "quote.export",
        personalMode: "allow",
        groupActions: [],
      }),
    ).toBe(true)
  })

  it("allow never grants a non-delegable action", () => {
    for (const a of ["vehicle.delete", "quote.delete", "quote.settings", "membership.manage"] as OrganizationAction[]) {
      expect(
        effectiveGroupOrPersonalAllowed({ action: a, personalMode: "allow", groupActions: [] }),
      ).toBe(false)
    }
  })

  it("inherit unions groups: one allowing group is enough, silence does not veto", () => {
    expect(
      effectiveGroupOrPersonalAllowed({
        action: "vehicle.create",
        personalMode: "inherit",
        groupActions: ["vehicle.read", "vehicle.create"],
      }),
    ).toBe(true)
    expect(
      effectiveGroupOrPersonalAllowed({
        action: "vehicle.create",
        personalMode: null,
        groupActions: ["vehicle.read"],
      }),
    ).toBe(false)
  })

  it("baseline vehicle permissions remain effective unless explicit personal deny overrides them", () => {
    const baseline: OrganizationAction[] = ["vehicle.read", "vehicle.create", "vehicle.update"]
    for (const action of baseline) {
      expect(organizationActionAllowed("member", action, false, false)).toBe(true)
      expect(organizationActionAllowed("admin", action, false, false)).toBe(true)
    }
    expect(effectiveGroupOrPersonalAllowed({
      action: "vehicle.create",
      personalMode: "deny",
      groupActions: ["vehicle.create"],
    })).toBe(false)
  })

  it("unknown action fails closed", () => {
    expect(
      effectiveGroupOrPersonalAllowed({
        action: "vehicle.fly" as OrganizationAction,
        personalMode: "allow",
        groupActions: ["vehicle.fly" as OrganizationAction],
      }),
    ).toBe(false)
  })

  it("legacy admin label grants nothing beyond member baseline; delete stays Owner-only", () => {
    expect(organizationActionAllowed("admin", "vehicle.delete", false, false)).toBe(false)
    expect(organizationActionAllowed("admin", "vehicle.delete", false, true)).toBe(false)
    expect(organizationActionAllowed("admin", "quote.settings", false, true)).toBe(false)
    expect(organizationActionAllowed("admin", "membership.manage", false, true)).toBe(false)
    expect(organizationActionAllowed("member", "vehicle.delete", false, true)).toBe(false)
    // baseline preserved (no silent revocation, retention #780)
    expect(organizationActionAllowed("member", "organization.read", false, false)).toBe(true)
    expect(organizationActionAllowed("member", "vehicle.create", false, false)).toBe(true)
    expect(organizationActionAllowed("member", "quote.export", false, false)).toBe(true)
    expect(organizationActionAllowed("admin", "vehicle.read", false, false)).toBe(true)
  })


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

  it("supports explicit personal allow for a delegable baseline action", async () => {
    const db = makeDb({ personal: [{ mode: "allow" }] })
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.create")).resolves.toBe(true)
  })

  it("fails closed when an explicit allow cannot grant a non-delegable action", async () => {
    const db = makeDb({ personal: [{ mode: "allow" }], groups: [] })
    await expect(
      operations.personalEffectivePermission(db, membershipId, "membership.manage"),
    ).resolves.toBe(false)
  })

  it("fails closed when no personal, group, or role baseline grants the action", async () => {
    const db = makeDb({ personal: [{ mode: "inherit" }], groups: [] })
    await expect(
      operations.personalEffectivePermission(db, membershipId, "membership.manage"),
    ).resolves.toBe(false)
  })

  it("fails closed for an unknown membership role even with a personal or group grant", async () => {
    const db = makeDb({
      membership: [{
        id: membershipId,
        organization_id: "daorg_1",
        role: "guest",
        protected_owner: false,
        status: "active",
      }],
      personal: [{ mode: "allow" }],
      groups: [{ actions: ["vehicle.update"] }],
    })

    await expect(
      operations.personalEffectivePermission(db, membershipId, "vehicle.update"),
    ).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("fails closed when personal permission rows are duplicated or malformed", async () => {
    for (const personal of [
      [{ mode: "deny" }, { mode: "allow" }],
      [{ mode: "corrupt" }],
    ]) {
      const db = makeDb({
        personal,
        groups: [{ actions: ["vehicle.update"] }],
      })
      await expect(
        operations.personalEffectivePermission(db, membershipId, "vehicle.update"),
      ).resolves.toBe(false)
    }
  })

  it("uses the protected Owner catalog decision before reading personal or group overrides", async () => {
    const db = makeDb({
      membership: [{
        id: membershipId,
        organization_id: "daorg_1",
        role: "owner",
        protected_owner: true,
        status: "active",
      }],
      personal: [{ mode: "deny" }],
      groups: [],
    })

    // Protected Owner is determined by the central immutable catalog and
    // is not narrowed by personal or ordinary permission-group overrides.
    await expect(
      operations.personalEffectivePermission(db, membershipId, "vehicle.delete"),
    ).resolves.toBe(true)
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("fails closed for an inactive membership before reading grants", async () => {
    const db = makeDb({
      membership: [{
        id: membershipId,
        organization_id: "daorg_1",
        role: "member",
        protected_owner: false,
        status: "suspended",
      }],
      personal: [{ mode: "allow" }],
      groups: [{ actions: ["vehicle.read"] }],
    })

    await expect(
      operations.personalEffectivePermission(db, membershipId, "vehicle.read"),
    ).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("fails closed for a deleted/inactive or unknown membership/action", async () => {
    await expect(operations.personalEffectivePermission(makeDb({ membership: [] }), membershipId, "vehicle.read")).resolves.toBe(false)
    const db = makeDb()
    await expect(operations.personalEffectivePermission(db, membershipId, "vehicle.fly" as any)).resolves.toBe(false)
    expect(db.execute).not.toHaveBeenCalled()
  })
})


})
