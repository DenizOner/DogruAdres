import { IdentityAccessDenied, isCurrentProtectedOwner, type SecuritySql } from "../../sessions/identity-session"
import {
  effectiveGroupOrPersonalAllowed, organizationActionAllowed,
  type OrganizationAction, type PersonalPermissionMode,
} from "../../authorization/role-action-policy"
import { verifiedActiveOrganizationMembership, type VerifiedOrganizationMembership } from "../organization/organization-membership-proof"

export const JOB_PERMISSIONS = ["job.listings.manage","job.applications.read","job.applications.manage"] as const
export type JobPermission = (typeof JOB_PERMISSIONS)[number]
export function isJobPermission(value: unknown): value is JobPermission {
  return typeof value === "string" && (JOB_PERMISSIONS as readonly string[]).includes(value)
}

/** Personal "allow" is not an authority source for sensitive Job Board data;
 * the central policy's non-delegable set forces explicit group grants.
 */
export async function effectiveJobAllowed(db: SecuritySql, membershipId: string, action: JobPermission): Promise<boolean> {
  const personal = await db.execute(
    `select mode from da_organization_personal_permission
      where membership_id=? and action=? and deleted_at is null`, [membershipId,action],
  ) as Array<{mode:string}>
  const mode = (personal.length === 1 ? personal[0].mode : null) as PersonalPermissionMode | null
  const groups = await db.execute(
    `select g.actions from da_organization_permission_group_member gm
      join da_organization_permission_group g on g.id=gm.group_id
      where gm.membership_id=? and gm.deleted_at is null and g.deleted_at is null
        and g.is_system_owner_group=false`, [membershipId],
  ) as Array<{actions:unknown}>
  const groupActions: OrganizationAction[] = []
  for (const group of groups) if (Array.isArray(group.actions)) {
    for (const value of group.actions) if (isJobPermission(value) && !groupActions.includes(value)) groupActions.push(value)
  }
  return effectiveGroupOrPersonalAllowed({action,personalMode:mode,groupActions})
}

export async function authorizedJobOrganizationDecision(
  db: SecuritySql, token: string, organizationId: string, action: JobPermission,
): Promise<Omit<VerifiedOrganizationMembership,"protected_owner"> | null> {
  if (!isJobPermission(action)) throw new IdentityAccessDenied()
  const verified = await verifiedActiveOrganizationMembership(db,token,organizationId)
  if (!verified) return null
  const protectedOwner = verified.role === "owner" && verified.protected_owner &&
    await isCurrentProtectedOwner(db,verified.person_id,organizationId)
  const allowed = protectedOwner
    ? organizationActionAllowed("owner",action,true,false)
    : verified.role === "owner"
      ? false
      : await effectiveJobAllowed(db,verified.membership_id,action)
  if (!allowed) return null
  const {protected_owner:_protectedOwner,...decision}=verified
  return decision
}
