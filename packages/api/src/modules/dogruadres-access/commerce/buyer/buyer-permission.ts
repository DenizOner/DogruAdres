import { IdentityAccessDenied, IdentitySessions, isCurrentProtectedOwner, type SecuritySql } from "../../sessions/identity-session"
import { organizationActionAllowed, effectiveOrganizationActionAllowed } from "../../authorization/role-action-policy"
import { verifiedGroupActionGrant, verifiedPersonalOverride } from "../../authorization/permission-groups"

/** Explicit non-Owner Organization buyer permission with its
 * canonical audit/outbox. Protected Owner follows shared role policy.
 * Buyer checkout MUST still validate native Customer, cart, every Store block
 * and final revocation separately. No checkout writes in this module.
 */
export async function verifiedBuyerPurchaseGrant(
  db:SecuritySql,personId:string,organizationId:string
):Promise<boolean>{
  if(!/^daprs_[A-Za-z0-9_-]+$/.test(personId)||
     !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))throw new IdentityAccessDenied()
  const rows=await db.execute(`select g.id from da_organization_buyer_permission g
    join da_audit_event e on e.id=g.source_audit_event_id
      and e.deleted_at is null and e.module='dogruadres-access'
      and e.actor_person_id=g.issued_by_person_id
      and e.organization_id=g.organization_id
      and e.target_id=g.person_id
      and e.action='organization.buyer_permission_granted'
      and e.resource='buyer-permission'
      and e.new_values->>'grant_id'=g.id
      and e.new_values->>'person_id'=g.person_id
      and e.new_values->>'permission'=g.permission
    where g.person_id=? and g.organization_id=?
      and g.permission='buyer.purchase' and g.revoked_at is null
      and (g.expires_at is null or g.expires_at>statement_timestamp())
      and exists(select 1 from da_audit_outbox x
         where x.source_audit_event_id=e.id
           and x.source_module='dogruadres-access' and x.deleted_at is null)`,
    [personId,organizationId]) as {id:unknown}[]
  if(rows.length>1||rows.some(row=>typeof row.id!=="string"||
     !/^dabpg_[A-Za-z0-9_-]+$/.test(row.id as string)))throw new IdentityAccessDenied()
  return rows.length===1
}

/** Foundation-only candidate. NOT permission to complete a Mercur cart. */
export async function authorizedBuyerOrganizationDecision(
  db:SecuritySql,token:string,organizationId:string
):Promise<{person_id:string;organization_id:string;actor_type:string;actor_id:string;role:string}|null>{
  if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))
    throw new IdentityAccessDenied()
  const row=await new IdentitySessions(db).buyerOrganizationDecision(token,organizationId)
  if(!row||row.organization_id!==organizationId)return null
  const owner=row.role==="owner"&&row.protected_owner===true
  // A protected Owner must still pass the default role action policy;
  // narrowing it cannot fall through to a personal Member grant.
  const grant=row.role==="owner"?false:row.has_buyer_grant===true
  // #778 Slice 2: group + three-state override composition for ordinary
  // members. Legacy has_buyer_grant remains one audited contribution.
  if(owner||row.role==="owner"){
    if(!organizationActionAllowed(row.role,"buyer.purchase",owner,grant))return null
  }else{
    const [personalDecision,groupGrant]=await Promise.all([
      verifiedPersonalOverride(db,row.person_id,organizationId,"buyer.purchase"),
      verifiedGroupActionGrant(db,row.person_id,organizationId,"buyer.purchase"),
    ])
    if(!effectiveOrganizationActionAllowed({
      role:row.role,action:"buyer.purchase",protectedOwner:false,
      personalDecision,groupAllowed:groupGrant,auditedMemberGrant:grant,
    }))return null
  }
  return {
    person_id:row.person_id,
    organization_id:organizationId,
    actor_type:row.actor_type,
    actor_id:row.actor_id,
    role:row.role,
  }
}

export async function authorizedBuyerOrganization(
  db:SecuritySql,token:string,organizationId:string
):Promise<{person_id:string;organization_id:string}|null>{
  if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))
    throw new IdentityAccessDenied()
  const membership=await new IdentitySessions(db).organizations(token,organizationId,false)
  if(!membership||membership.organizations.length!==1||
     membership.organizations[0].id!==organizationId)return null
  const role=membership.organizations[0].role
  const owner=role==="owner" &&
    await isCurrentProtectedOwner(db,membership.person_id,organizationId)
  // A protected Owner must still pass the default role action policy;
  // narrowing it cannot fall through to a personal Member grant.
  const grant=role==="owner"?false:
    await verifiedBuyerPurchaseGrant(db,membership.person_id,organizationId)
  // #778 Slice 2: ordinary members also benefit from audited group grants
  // and personal overrides; protected Owners never fall through.
  if(role!=="owner"){
    const [personalDecision,groupGrant]=await Promise.all([
      verifiedPersonalOverride(db,membership.person_id,organizationId,"buyer.purchase"),
      verifiedGroupActionGrant(db,membership.person_id,organizationId,"buyer.purchase"),
    ])
    if(!effectiveOrganizationActionAllowed({
      role,action:"buyer.purchase",protectedOwner:false,
      personalDecision,groupAllowed:groupGrant,auditedMemberGrant:grant,
    }))return null
  }else if(!organizationActionAllowed(role,"buyer.purchase",owner,grant))return null
  return {person_id:membership.person_id,organization_id:organizationId}
}
