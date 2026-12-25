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
})
