import { IdentityAccessDenied, isCurrentProtectedOwner, type SecuritySql } from "../../sessions/identity-session"
import {
  effectiveGroupOrPersonalAllowed, organizationActionAllowed,
  type OrganizationAction, type PersonalPermissionMode,
} from "../../authorization/role-action-policy"
import { verifiedActiveHrMembership, type VerifiedHrMembership } from "../hr/hr-permission"

export const JOB_PERMISSIONS = ["job.listings.manage","job.applications.read","job.applications.manage"] as const
export type JobPermission = (typeof JOB_PERMISSIONS)[number]
export function isJobPermission(value:unknown):value is JobPermission {
  return typeof value==="string"&&(JOB_PERMISSIONS as readonly string[]).includes(value)
}

export async function effectiveJobAllowed(db:SecuritySql,membershipId:string,action:JobPermission):Promise<boolean>{
  const personal=await db.execute(
    "select mode from da_organization_personal_permission where membership_id=? and action=? and deleted_at is null",
    [membershipId,action],
  ) as Array<{mode:string}>
  const mode=(personal.length===1?personal[0].mode:null) as PersonalPermissionMode|null
  const groups=await db.execute(
    `select g.actions from da_organization_permission_group_member gm
     join da_organization_permission_group g on g.id=gm.group_id
     where gm.membership_id=? and gm.deleted_at is null and g.deleted_at is null and g.is_system_owner_group=false`,
    [membershipId],
  ) as Array<{actions:unknown}>
  const allowed:OrganizationAction[]=[]
  for(const group of groups)if(Array.isArray(group.actions))for(const item of group.actions)
    if(isJobPermission(item)&&!allowed.includes(item))allowed.push(item)
  return effectiveGroupOrPersonalAllowed({action,personalMode:mode,groupActions:allowed})
}

/** Reuses the live Organization membership/session proof only; no HR feature
 * activation is read or required. All action grants still pass the central
 * action catalog and group/personal permission policy. */
export async function authorizedJobOrganizationDecision(
  db:SecuritySql,token:string,organizationId:string,action:JobPermission,
):Promise<Omit<VerifiedHrMembership,"protected_owner">|null>{
  if(!isJobPermission(action))throw new IdentityAccessDenied()
  const current=await verifiedActiveHrMembership(db,token,organizationId)
  if(!current)return null
  const owner=current.role==="owner"&&current.protected_owner&&
    await isCurrentProtectedOwner(db,current.person_id,organizationId)
  const allowed=owner
    ? organizationActionAllowed("owner",action,true,false)
    : current.role==="owner"?false:await effectiveJobAllowed(db,current.membership_id,action)
  if(!allowed)return null
  const {protected_owner:_protectedOwner,...decision}=current
  return decision
}
