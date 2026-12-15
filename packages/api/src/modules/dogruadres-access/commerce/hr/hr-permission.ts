import { IdentityAccessDenied, IdentitySessions, isCurrentProtectedOwner, type SecuritySql } from "../../sessions/identity-session"
import {
  effectiveGroupOrPersonalAllowed,
  organizationActionAllowed,
  type OrganizationAction,
  type PersonalPermissionMode,
} from "../../authorization/role-action-policy"

/** HR permissions (#778 successor scope, product-owner approved 2026-12-13).
 * Decisions follow the KM model (#253/#780): protected Owner via the central
 * catalog; everyone else via live personal exception (deny > allow) and
 * normal permission-group union. Sensitive HR actions are non-delegable for
 * the personal-allow shortcut (see role-action-policy). No HR action is ever
 * granted by role label, email similarity or display tab. */
export const HR_PERMISSIONS = [
  "hr.employees.read",
  "hr.employees.create",
  "hr.employees.update",
  "hr.periods.manage",
  "hr.departments.manage",
  "hr.titles.manage",
  "hr.compensation.read",
  "hr.compensation.manage",
  "hr.leave.read",
  "hr.leave.create",
  "hr.leave.decide",
  "hr.leave.balance",
  "hr.documents.read",
  "hr.documents.manage",
  "hr.config.manage",
  "hr.audit.read",
] as const
export type HrPermission = (typeof HR_PERMISSIONS)[number]

export function isHrPermission(value: unknown): value is HrPermission {
  return typeof value === "string" && (HR_PERMISSIONS as readonly string[]).includes(value)
}

type MembershipRow = { id: string; role: string; protected_owner: boolean; status: string }

export async function effectiveHrAllowed(db: SecuritySql, membershipId: string, action: HrPermission): Promise<boolean> {
  const personal = (await db.execute(
    `select mode from da_organization_personal_permission
      where membership_id = ? and action = ? and deleted_at is null`,
    [membershipId, action],
  )) as { mode: string }[]
  const mode = (personal.length === 1 ? personal[0].mode : null) as PersonalPermissionMode | null
  const groups = (await db.execute(
    `select g.actions from da_organization_permission_group_member gm
      join da_organization_permission_group g on g.id = gm.group_id
      where gm.membership_id = ? and gm.deleted_at is null and g.deleted_at is null
        and g.is_system_owner_group = false`,
    [membershipId],
  )) as { actions: unknown }[]
  const groupActions: OrganizationAction[] = []
  for (const g of groups) {
    if (Array.isArray(g.actions)) {
      for (const a of g.actions) {
        if (typeof a === "string" && isHrPermission(a) && !groupActions.includes(a as OrganizationAction)) {
          groupActions.push(a as OrganizationAction)
        }
      }
    }
  }
  return effectiveGroupOrPersonalAllowed({ action, personalMode: mode, groupActions })
}

export type VerifiedHrMembership = {
  person_id: string; organization_id: string; actor_type: string; actor_id: string;
  role: string; membership_id: string; protected_owner: boolean
}

/** Permission-FREE active-membership proof for self-service: the caller must
 * be an active member of exactly this Organization (revoked membership,
 * foreign-org session and suspended org all fail closed). HR permissions
 * themselves are NOT implied — sensitive sections still need hr.* grants. */
export async function verifiedActiveHrMembership(
  db: SecuritySql,
  token: string,
  organizationId: string,
): Promise<VerifiedHrMembership | null> {
  if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)) throw new IdentityAccessDenied()
  const membership = await new IdentitySessions(db).organizations(token, organizationId, false)
  if (!membership || membership.organizations.length !== 1 ||
      membership.organizations[0].id !== organizationId) return null
  const rows = (await db.execute(
    `select id, role, protected_owner, status from da_organization_membership
      where person_id = ? and organization_id = ? and deleted_at is null limit 2`,
    [membership.person_id, organizationId],
  )) as MembershipRow[]
  if (rows.length !== 1 || rows[0].status !== "active") return null
  const m = rows[0]
  return {
    person_id: membership.person_id,
    organization_id: organizationId,
    actor_type: membership.actor_type ?? "",
    actor_id: membership.actor_id ?? "",
    role: m.role,
    membership_id: m.id,
    protected_owner: m.protected_owner === true,
  }
}

export type ResolvedHrTargetMembership = {
  membership_id: string; person_id: string; organization_id: string;
  status: string; role: string; protected_owner: boolean
}

/** Offboarding resolution (DR-11, Discussion #563): an actor freshly
 * authorized for hr.periods.manage in this Organization may resolve the
 * target employee's canonical membership row (exact person + organization).
 * Read-only and fail-closed on any ambiguity; the revocation itself always
 * goes through changeMembership with its own authorization and audit. */
export async function resolveHrTargetMembership(
  db: SecuritySql,
  token: string,
  organizationId: string,
  targetPersonId: string,
): Promise<ResolvedHrTargetMembership | null> {
  const decision = await authorizedHrOrganizationDecision(db, token, organizationId, "hr.periods.manage")
  if (!decision) return null
  if (!/^daprs_[A-Za-z0-9_-]{1,80}$/.test(targetPersonId)) return null
  const rows = (await db.execute(
    `select id, role, protected_owner, status from da_organization_membership
      where person_id = ? and organization_id = ? and deleted_at is null limit 2`,
    [targetPersonId, organizationId],
  )) as MembershipRow[]
  if (rows.length !== 1) return null
  const m = rows[0]
  return {
    membership_id: m.id,
    person_id: targetPersonId,
    organization_id: organizationId,
    status: m.status,
    role: m.role,
    protected_owner: m.protected_owner === true,
  }
}

/** Single fresh decision for an HR route action. Returns the verified actor
 * context or null (fail closed); identity problems throw IdentityAccessDenied. */
export async function authorizedHrOrganizationDecision(
  db: SecuritySql,
  token: string,
  organizationId: string,
  action: OrganizationAction,
): Promise<Omit<VerifiedHrMembership, "protected_owner"> | null> {
  if (!isHrPermission(action)) throw new IdentityAccessDenied()
  const verified = await verifiedActiveHrMembership(db, token, organizationId)
  if (!verified) return null
  const role = verified.role
  const isOwner = role === "owner" && verified.protected_owner &&
    (await isCurrentProtectedOwner(db, verified.person_id, organizationId))
  const allowed = isOwner
    ? organizationActionAllowed("owner", action, true, false)
    : role === "owner"
      ? false
      : await effectiveHrAllowed(db, verified.membership_id, action as HrPermission)
  if (!allowed) return null
  const { protected_owner: _po, ...decision } = verified
  return decision
}
