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

/**
 * Job Board is only available to active Organizations with the canonical
 * platform-staff provisioning/review proof. This is checked at the shared
 * authorization boundary as well as again inside the Job Board transaction.
 */
export async function hasCanonicalJobBoardProvisioning(
  db:SecuritySql,organizationId:string,
):Promise<boolean>{
  const rows=await db.execute(
    `select o.id from da_organization o
     where o.id=? and o.status='active' and o.deleted_at is null
       and exists(
         select 1
         from da_audit_event e
         join da_security_outbox so on so.audit_event_id=e.id
         where e.organization_id=o.id
           and e.action='organization.provisioned'
           and e.module='dogruadres-access'
           and e.role_context='platform_staff'
           and e.resource='organization'
           and e.target_id=o.id
           and e.new_values->>'staff_grant_id' is not null
           and e.new_values->>'staff_resource'='platform'
           and e.new_values->>'staff_task' in ('organization.provision','organization.review')
           and e.deleted_at is null
       )
     limit 2 for share of o`,
    [organizationId],
  ) as Array<{id:string}>
  return rows.length===1&&rows[0].id===organizationId
}

export async function effectiveJobAllowed(db:SecuritySql,membershipId:string,action:JobPermission):Promise<boolean>{
  const personal=await db.execute(
    "select mode from da_organization_personal_permission where membership_id=? and action=? and deleted_at is null for share",
    [membershipId,action],
  ) as Array<{mode:string}>
  const mode=(personal.length===1?personal[0].mode:null) as PersonalPermissionMode|null
  const groups=await db.execute(
    `select gm.id as membership_id,g.id as group_id,g.actions
     from da_organization_permission_group_member gm
     join da_organization_permission_group g on g.id=gm.group_id
     where gm.membership_id=? and gm.deleted_at is null and g.deleted_at is null and g.is_system_owner_group=false
     order by gm.id,g.id for share of gm,g`,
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
  // Do not grant launcher or route permission for an Organization that the
  // transactional Job Board service would later reject as unprovisioned.
  if(!await hasCanonicalJobBoardProvisioning(db,organizationId))return null
  const owner=current.role==="owner"&&current.protected_owner&&
    await isCurrentProtectedOwner(db,current.person_id,organizationId)
  const allowed=owner
    ? organizationActionAllowed("owner",action,true,false)
    : current.role==="owner"?false:await effectiveJobAllowed(db,current.membership_id,action)
  if(!allowed)return null
  // Return only the authorization principal; the internal protection proof
  // is deliberately not part of the public decision shape.
  return {
    person_id: current.person_id,
    organization_id: current.organization_id,
    actor_type: current.actor_type,
    actor_id: current.actor_id,
    role: current.role,
    membership_id: current.membership_id,
  }
}


/**
 * Re-evaluate one exact Job Board action inside the consuming module's
 * transaction. The caller must first acquire the Access-owned Organization
 * permission-group and Person×Organization membership advisory locks, then
 * lock/revalidate the live membership. This helper locks the current grant
 * rows and uses the same central policy as the HTTP decision.
 */
export async function authorizedJobOrganizationAction(
  db:SecuritySql,
  membershipId:string,
  personId:string,
  organizationId:string,
  role:string,
  action:JobPermission,
):Promise<boolean>{
  if(!isJobPermission(action)||!membershipId||
     !/^daprs_[A-Za-z0-9_-]{1,80}$/.test(personId)||
     !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))return false
  if(role==="owner"){
    if(!await isCurrentProtectedOwner(db,personId,organizationId))return false
    return organizationActionAllowed("owner",action,true,false)
  }
  if(role!=="admin"&&role!=="member")return false
  return effectiveJobAllowed(db,membershipId,action)
}
