/** B22 central Organization action policy (not a platform Staff or Seller grant).
 * Approved 06.11: the protected Owner group has fixed full Organization-action
 * permissions. Deployment variables, personal grants and ordinary group edits
 * cannot narrow it. This is not a role-label bypass: the caller must still
 * prove a current active protected Owner and an eligible Organization/resource.
 */
export type OrganizationAction = "buyer.purchase" | "products.edit" | "invitation.manage" | "membership.manage" | "membership.list" | "audit.timeline.read" | "organization.read" | "price.group.manage" | "store.follow" | "store.application.draft.manage" | "contacts.read" | "contacts.manage" | "inventory.read" | "inventory.manage"

/** #778 Slice 2: actions delegable through ordinary permission groups and
 * personal allow/deny overrides. Management actions (invitation.manage,
 * membership.manage, membership.list, audit.timeline.read, price.group.manage)
 * are intentionally absent: they stay protected-Owner-only.
 */
export const DELEGABLE_ORGANIZATION_ACTIONS: readonly OrganizationAction[] = Object.freeze([
  "buyer.purchase", "products.edit", "store.application.draft.manage",
  "contacts.read", "contacts.manage", "inventory.read", "inventory.manage",
  "organization.read", "store.follow",
])

export function isDelegableOrganizationAction(action: string): boolean {
  return (DELEGABLE_ORGANIZATION_ACTIONS as readonly string[]).includes(action)
}

/** Three-state personal override decision used by group-aware callers. */
export type PersonalPermissionDecision = "allow" | "deny" | "inherit"

/**
 * #778 Slice 2 effective-permission composition for ordinary members:
 * 1. Protected Owner short-circuit (unchanged): full fixed Owner actions.
 * 2. Explicit personal deny wins over everything else (non-Owner).
 * 3. Explicit personal allow grants a delegable action.
 * 4. Group result applies with OR semantics across all groups.
 * 5. A legacy audited per-action grant may still contribute (back-compat).
 * Platform/Store/resource checks remain the caller's duty; this function
 * never grants a management action to a non-Owner.
 */
export function effectiveOrganizationActionAllowed(input: {
  role: unknown
  action: OrganizationAction
  protectedOwner: boolean
  personalDecision: PersonalPermissionDecision
  groupAllowed: boolean
  auditedMemberGrant: boolean
}): boolean {
  const { role, action, protectedOwner, personalDecision, groupAllowed, auditedMemberGrant } = input
  if (role === "owner") return protectedOwner === true && DEFAULT_OWNER_ACTIONS.includes(action)
  if (personalDecision === "deny") return false
  if (personalDecision === "allow") {
    return isDelegableOrganizationAction(action) &&
      organizationActionAllowed(role, action, false, true)
  }
  if (personalDecision === "inherit") {
    return isDelegableOrganizationAction(action) &&
      (groupAllowed === true || auditedMemberGrant === true) &&
      organizationActionAllowed(role, action, false, true)
  }
  return false
}

export const DEFAULT_OWNER_ACTIONS: readonly OrganizationAction[] =
  Object.freeze(["buyer.purchase","products.edit","invitation.manage","membership.manage","membership.list","audit.timeline.read","organization.read","price.group.manage","store.follow","store.application.draft.manage","contacts.read","contacts.manage","inventory.read","inventory.manage"])

/** One central decision, using server-authenticated membership and action
 * proofs. Historic Organization "admin" rows have no inherent management
 * privilege; they are treated as ordinary members only for audited grants
 * until a separately proven, non-escalating membership migration is approved.
 * Store/platform policies and identity/MFA gates are evaluated by callers.
 */
export function organizationActionAllowed(
  role: unknown,
  action: OrganizationAction,
  protectedOwner: boolean,
  auditedMemberGrant: boolean,
): boolean {
  if(role==="owner")return protectedOwner===true && DEFAULT_OWNER_ACTIONS.includes(action)
  // Only an explicit, current audited Person×Organization grant permits
  // a non-Owner to prepare an unfinished draft. Legacy company "admin" is
  // not a role and must never inherit this new permission.
  if(action==="store.application.draft.manage")
    return role==="member" && auditedMemberGrant===true
  if(role==="member" || role==="admin")return !["invitation.manage","membership.manage","membership.list","audit.timeline.read","price.group.manage","store.follow"].includes(action) &&
    auditedMemberGrant===true
  return false
}

/** Checkout receives this same immutable Owner-policy decision and MUST still
 * apply fresh Person, Organization, Store and payment/checkout gates in SQL.
 */
export const ownerRoleAllows=(action:OrganizationAction):boolean =>
  organizationActionAllowed("owner",action,true,false)
