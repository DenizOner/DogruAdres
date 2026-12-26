/** B22 central Organization action policy (not a platform Staff or Seller grant).
 * Approved 06.11: the protected Owner group has fixed full Organization-action
 * permissions. Deployment variables, personal grants and ordinary group edits
 * cannot narrow it. This is not a role-label bypass: the caller must still
 * prove a current active protected Owner and an eligible Organization/resource.
 *
 * KM-04 (#780): this module is the ONE permission catalog. Every
 * module-scoped action (vehicle/quote/inventory/...) is declared here with
 * its module owner, so no route or workflow may invent a second decision
 * engine or keep a local role shortcut. New actions require a deliberate
 * catalog entry plus consumer wiring; absence from this list fails closed.
 */
export type OrganizationAction = "buyer.purchase" | "products.edit" | "invitation.manage" | "membership.manage" | "membership.list" | "audit.timeline.read" | "organization.read" | "price.group.manage" | "store.follow" | "store.application.draft.manage" | "contacts.read" | "contacts.manage" | "contacts.create" | "contacts.update" | "contacts.archive" | "contacts.delete" | "contacts.merge" | "contacts.identity.link" | "contacts.sensitive.read" | "contacts.sensitive.manage" | "contacts.import" | "inventory.read" | "inventory.manage" | "vehicle.read" | "vehicle.create" | "vehicle.update" | "vehicle.delete" | "quote.create" | "quote.read" | "quote.update" | "quote.approve" | "quote.send" | "quote.export" | "quote.delete" | "quote.settings" | "hr.employees.read" | "hr.employees.create" | "hr.employees.update" | "hr.periods.manage" | "hr.departments.manage" | "hr.titles.manage" | "hr.compensation.read" | "hr.compensation.manage" | "hr.leave.read" | "hr.leave.create" | "hr.leave.decide" | "hr.leave.balance" | "hr.documents.read" | "hr.documents.manage" | "hr.config.manage" | "hr.audit.read" | "job.listings.manage" | "job.applications.read" | "job.applications.manage"

export const DEFAULT_OWNER_ACTIONS: readonly OrganizationAction[] =
  Object.freeze(["buyer.purchase","products.edit","invitation.manage","membership.manage","membership.list","audit.timeline.read","organization.read","price.group.manage","store.follow","store.application.draft.manage","contacts.read","contacts.manage","contacts.create","contacts.update","contacts.archive","contacts.delete","contacts.merge","contacts.identity.link","contacts.sensitive.read","contacts.sensitive.manage","contacts.import","inventory.read","inventory.manage","vehicle.read","vehicle.create","vehicle.update","vehicle.delete","quote.create","quote.read","quote.update","quote.approve","quote.send","quote.export","quote.delete","quote.settings","hr.employees.read","hr.employees.create","hr.employees.update","hr.periods.manage","hr.departments.manage","hr.titles.manage","hr.compensation.read","hr.compensation.manage","hr.leave.read","hr.leave.create","hr.leave.decide","hr.leave.balance","hr.documents.read","hr.documents.manage","hr.config.manage","hr.audit.read","job.listings.manage","job.applications.read","job.applications.manage"])

/** KM-04 permission catalog: action -> owning module. This is the single
 * registry every module consults; there is no per-module second catalog. */
export const PERMISSION_CATALOG: Readonly<Record<OrganizationAction, string>> = Object.freeze({
  "buyer.purchase": "dogruadres-access",
  "products.edit": "dogruadres-access",
  "invitation.manage": "dogruadres-access",
  "membership.manage": "dogruadres-access",
  "membership.list": "dogruadres-access",
  "audit.timeline.read": "dogruadres-access",
  "organization.read": "dogruadres-access",
  "price.group.manage": "dogruadres-access",
  "store.follow": "dogruadres-access",
  "store.application.draft.manage": "dogruadres-access",
  "contacts.read": "dogruadres-rehber",
  "contacts.manage": "dogruadres-rehber",
  "contacts.create": "dogruadres-rehber",
  "contacts.update": "dogruadres-rehber",
  "contacts.archive": "dogruadres-rehber",
  "contacts.delete": "dogruadres-rehber",
  "contacts.merge": "dogruadres-rehber",
  "contacts.identity.link": "dogruadres-rehber",
  "contacts.sensitive.read": "dogruadres-rehber",
  "contacts.sensitive.manage": "dogruadres-rehber",
  "contacts.import": "dogruadres-rehber",
  "inventory.read": "dogruadres-inventory",
  "inventory.manage": "dogruadres-inventory",
  "vehicle.read": "dogruadres-vehicle",
  "vehicle.create": "dogruadres-vehicle",
  "vehicle.update": "dogruadres-vehicle",
  "vehicle.delete": "dogruadres-vehicle",
  "quote.create": "dogruadres-quote",
  "quote.read": "dogruadres-quote",
  "quote.update": "dogruadres-quote",
  "quote.approve": "dogruadres-quote",
  "quote.send": "dogruadres-quote",
  "quote.export": "dogruadres-quote",
  "quote.delete": "dogruadres-quote",
  "quote.settings": "dogruadres-quote",
  "hr.employees.read": "dogruadres-hr",
  "hr.employees.create": "dogruadres-hr",
  "hr.employees.update": "dogruadres-hr",
  "hr.periods.manage": "dogruadres-hr",
  "hr.departments.manage": "dogruadres-hr",
  "hr.titles.manage": "dogruadres-hr",
  "hr.compensation.read": "dogruadres-hr",
  "hr.compensation.manage": "dogruadres-hr",
  "hr.leave.read": "dogruadres-hr",
  "hr.leave.create": "dogruadres-hr",
  "hr.leave.decide": "dogruadres-hr",
  "hr.leave.balance": "dogruadres-hr",
  "hr.documents.read": "dogruadres-hr",
  "hr.documents.manage": "dogruadres-hr",
  "hr.config.manage": "dogruadres-hr",
  "hr.audit.read": "dogruadres-hr",
  "job.listings.manage": "dogruadres-job-board",
  "job.applications.read": "dogruadres-job-board",
  "job.applications.manage": "dogruadres-job-board",
} as const)

/** Actions a plain active Member may perform on the strength of an active
 * membership alone (no audited personal/group grant). Everything else a
 * non-Owner does requires an explicit audited grant (KM-03 group/personal
 * evaluation below). `organization.read` preserves the long-standing scoped
 * directory read; vehicle/quote reads are own-resource scoped reads that
 * every active member already had and KM-04 must not silently revoke.
 * #779 separately decided that quote approval is not an edit baseline:
 * a non-Owner needs an explicit audited quote.approve permission. */
const MEMBER_BASELINE_ACTIONS: ReadonlySet<OrganizationAction> = new Set([
  "organization.read",
  "vehicle.read",
  "vehicle.create",
  "vehicle.update",
  "quote.create",
  "quote.read",
  "quote.update",
  "quote.send",
  "quote.export",
] as const)

/** Destructive or money-like operations a plain Member may never do even
 * with a generic audited grant flag; they need the specific group/personal
 * permission evaluated by `effectiveGroupOrPersonalAllowed`. */
const NON_DELEGABLE_ACTIONS: ReadonlySet<OrganizationAction> = new Set([
  "hr.compensation.read",
  "hr.compensation.manage",
  "hr.documents.read",
  "hr.documents.manage",
  "invitation.manage",
  "membership.manage",
  "membership.list",
  "audit.timeline.read",
  "price.group.manage",
  "store.follow",
  "vehicle.delete",
  "quote.delete",
  "quote.settings",
  "job.listings.manage",
  "job.applications.read",
  "job.applications.manage",
] as const)

export type PersonalPermissionMode = "allow" | "deny" | "inherit"

/**
 * KM-03 three-option personal permission evaluation, combined with KM-02
 * multi-group union:
 * - explicit personal "deny" overrides every group allow (but never a
 *   protected Owner, who is decided before this helper is consulted);
 * - explicit personal "allow" grants only when the action is delegable and
 *   in the caller's resource scope (scope is the caller's responsibility);
 * - "inherit" (or no personal row) falls back to the union of the member's
 *   normal groups: any group allowing the action grants it, a group silence
 *   never vetoes another group's allow;
 * - no source at all fails closed.
 * Protected-Owner membership and platform ceilings are never widened here.
 */
export function effectiveGroupOrPersonalAllowed(input: {
  action: OrganizationAction
  personalMode: PersonalPermissionMode | null | undefined
  groupActions: readonly OrganizationAction[]
}): boolean {
  if (input.action === undefined || !PERMISSION_CATALOG[input.action]) return false
  if (input.personalMode === "deny") return false
  if (input.personalMode === "allow") {
    return !NON_DELEGABLE_ACTIONS.has(input.action)
  }
  // inherit / unset: union across all active normal groups
  return input.groupActions.includes(input.action)
}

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
  if (!PERMISSION_CATALOG[action]) return false
  if(role==="owner")return protectedOwner===true && DEFAULT_OWNER_ACTIONS.includes(action)
  // Only an explicit, current audited Person×Organization grant permits
  // a non-Owner to prepare an unfinished draft. Legacy company "admin" is
  // not a role and must never inherit this new permission.
  if(action==="store.application.draft.manage")
    return role==="member" && auditedMemberGrant===true
  if(role==="member"){ 
    if(MEMBER_BASELINE_ACTIONS.has(action))return true
    return !NON_DELEGABLE_ACTIONS.has(action) && auditedMemberGrant===true
  }
  // Legacy company "admin" rows have no inherent privilege (KM-07): they
  // are ordinary members for audited grants and nothing more. In
  // particular vehicle.delete / quote.delete / quote.settings / management
  // actions are never granted by the role label alone.
  if(role==="admin"){
    if(MEMBER_BASELINE_ACTIONS.has(action))return true
    return !NON_DELEGABLE_ACTIONS.has(action) && auditedMemberGrant===true
  }
  return false
}

/** Checkout receives this same immutable Owner-policy decision and MUST still
 * apply fresh Person, Organization, Store and payment/checkout gates in SQL.
 */
export const ownerRoleAllows=(action:OrganizationAction):boolean =>
  organizationActionAllowed("owner",action,true,false)
