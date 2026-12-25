import {
  IdentityAccessDenied,
  IdentitySessions,
  isCurrentProtectedOwner,
  type SecuritySql,
} from "../../sessions/identity-session"
import {
  effectiveGroupOrPersonalAllowed, organizationActionAllowed,
  type OrganizationAction, type PersonalPermissionMode,
} from "../../authorization/role-action-policy"

export const JOB_PERMISSIONS = ["job.listings.manage","job.applications.read","job.applications.manage"] as const
export type JobPermission = (typeof JOB_PERMISSIONS)[number]

type VerifiedJobMembership = {
  person_id:string
  organization_id:string
  actor_type:string
  actor_id:string
  role:string
  membership_id:string
  protected_owner:boolean
}

export function isJobPermission(value: unknown): value is JobPermission {
  return typeof value === "string" && (JOB_PERMISSIONS as readonly string[]).includes(value)
}

/**
 * Resolve the current Person and one active Organization membership through
 * the Access-owned IdentitySessions boundary. Do not read auth/session tables
 * from the Job Board feature module or trust request actor claims.
 */
async function verifiedActiveJobMembership(
  db:SecuritySql,token:string,organizationId:string,
):Promise<VerifiedJobMembership|null>{
  if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))throw new IdentityAccessDenied()
  const membership=await new IdentitySessions(db).organizations(token,organizationId,false)
  if(!membership||membership.organizations.length!==1||
     membership.organizations[0].id!==organizationId)return null

  const selected=membership.organizations[0]
  const rows=await db.execute(
    `select id,role,protected_owner,status
       from da_organization_membership
      where id=? and person_id=? and organization_id=?
        and status='active' and revoked_at is null and deleted_at is null
      limit 2`,
    [selected.membership_id,membership.person_id,organizationId],
  ) as Array<{id:string;role:string;protected_owner:boolean;status:string}>
  if(rows.length!==1||rows[0].status!=="active"||
     rows[0].role!==selected.role)return null
  return {
    person_id:membership.person_id,
    organization_id:organizationId,
    actor_type:membership.actor_type??"",
    actor_id:membership.actor_id??"",
    role:rows[0].role,
    membership_id:rows[0].id,
    protected_owner:rows[0].protected_owner===true,
  }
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
): Promise<Omit<VerifiedJobMembership,"protected_owner"> | null> {
  if (!isJobPermission(action)) throw new IdentityAccessDenied()
  const verified = await verifiedActiveJobMembership(db,token,organizationId)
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
