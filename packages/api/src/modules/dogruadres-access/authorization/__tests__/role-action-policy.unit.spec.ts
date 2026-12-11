import {
  organizationActionAllowed,
  effectiveOrganizationActionAllowed,
  isDelegableOrganizationAction,
  DELEGABLE_ORGANIZATION_ACTIONS,
} from "../role-action-policy"

describe("role-action-policy (#778 Slice 2 composition)", () => {
  const base = { role: "member", action: "buyer.purchase" as const, protectedOwner: false }

  it("protected Owner keeps full fixed actions and ignores personal deny", () => {
    expect(effectiveOrganizationActionAllowed({
      role: "owner", action: "buyer.purchase", protectedOwner: true,
      personalDecision: "deny", groupAllowed: false, auditedMemberGrant: false,
    })).toBe(true)
    expect(effectiveOrganizationActionAllowed({
      role: "owner", action: "membership.manage", protectedOwner: true,
      personalDecision: "deny", groupAllowed: false, auditedMemberGrant: false,
    })).toBe(true)
    // Non-protected owner label alone grants nothing.
    expect(effectiveOrganizationActionAllowed({
      role: "owner", action: "buyer.purchase", protectedOwner: false,
      personalDecision: "allow", groupAllowed: true, auditedMemberGrant: true,
    })).toBe(false)
  })

  it("personal deny wins over group and legacy grant", () => {
    expect(effectiveOrganizationActionAllowed({
      ...base, personalDecision: "deny", groupAllowed: true, auditedMemberGrant: true,
    })).toBe(false)
  })

  it("personal allow grants delegable actions only", () => {
    expect(effectiveOrganizationActionAllowed({
      ...base, personalDecision: "allow", groupAllowed: false, auditedMemberGrant: false,
    })).toBe(true)
    expect(effectiveOrganizationActionAllowed({
      role: "member", action: "membership.manage", protectedOwner: false,
      personalDecision: "allow", groupAllowed: true, auditedMemberGrant: true,
    })).toBe(false)
    expect(effectiveOrganizationActionAllowed({
      role: "member", action: "invitation.manage", protectedOwner: false,
      personalDecision: "allow", groupAllowed: true, auditedMemberGrant: true,
    })).toBe(false)
  })

  it("inherit falls back to group OR legacy grant", () => {
    expect(effectiveOrganizationActionAllowed({
      ...base, personalDecision: "inherit", groupAllowed: true, auditedMemberGrant: false,
    })).toBe(true)
    expect(effectiveOrganizationActionAllowed({
      ...base, personalDecision: "inherit", groupAllowed: false, auditedMemberGrant: true,
    })).toBe(true)
    expect(effectiveOrganizationActionAllowed({
      ...base, personalDecision: "inherit", groupAllowed: false, auditedMemberGrant: false,
    })).toBe(false)
  })

  it("inherit cannot delegate management actions even with group flag", () => {
    expect(effectiveOrganizationActionAllowed({
      role: "member", action: "membership.list", protectedOwner: false,
      personalDecision: "inherit", groupAllowed: true, auditedMemberGrant: true,
    })).toBe(false)
  })

  it("legacy organizationActionAllowed behavior is unchanged", () => {
    expect(organizationActionAllowed("owner", "buyer.purchase", true, false)).toBe(true)
    expect(organizationActionAllowed("owner", "buyer.purchase", false, false)).toBe(false)
    expect(organizationActionAllowed("member", "buyer.purchase", false, true)).toBe(true)
    expect(organizationActionAllowed("member", "buyer.purchase", false, false)).toBe(false)
    expect(organizationActionAllowed("admin", "store.application.draft.manage", false, true)).toBe(false)
    expect(organizationActionAllowed("member", "invitation.manage", false, true)).toBe(false)
  })

  it("delegable catalog excludes all management actions", () => {
    for (const a of ["invitation.manage", "membership.manage", "membership.list", "audit.timeline.read", "price.group.manage"]) {
      expect(isDelegableOrganizationAction(a)).toBe(false)
    }
    for (const a of DELEGABLE_ORGANIZATION_ACTIONS) {
      expect(isDelegableOrganizationAction(a)).toBe(true)
    }
    expect(DELEGABLE_ORGANIZATION_ACTIONS).toHaveLength(9)
  })
})
