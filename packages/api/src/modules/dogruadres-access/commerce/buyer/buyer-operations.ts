/// <reference lib="es2022.intl" />


import { randomUUID } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../sessions/identity-session"
import { platformApprovedSellerIds } from "../stores/ownership/legal-store-ownership"
import { authorizedBuyerOrganization, verifiedBuyerPurchaseGrant } from "./buyer-permission"
import { organizationActionAllowed } from "../../authorization/role-action-policy"
import type { FoundationAuditInput } from "../../foundation-types"
import { DOGRUADRES_AUDIT_MODULE } from "../../foundation-types"

import { BuyerFollowAndCheckoutOperations } from "./buyer-follow-operations"
import { queueDigestIfEligible } from "../../notifications/notification-preferences"

export class BuyerOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  async personalChangeBuyerPermission(
    token:string,input:{action:"grant"|"revoke";organization_id:string;membership_id:string},
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^[A-Za-z0-9_-]{1,128}$/.test(input.membership_id)||
       !["grant","revoke"].includes(input.action))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const current=await sessions.current(token,true,false)
    if(!current)return null
    const owner=await sessions.organizations(token,input.organization_id,false)
    if(!owner||owner.person_id!==current.person_id||owner.organizations.length!==1||
       owner.organizations[0].role!=="owner")return null
    // Role-only ownership never grants authority to edit member permissions.
    // A narrowed Owner role must also deny this buyer grant/revoke writer.
    if(!organizationActionAllowed("owner","membership.manage",
       await isCurrentProtectedOwner(db,current.person_id,input.organization_id),false))return null
    const target=await db.execute(`select m.person_id from da_organization_membership m
      join da_person p on p.id=m.person_id
      where m.id=? and m.organization_id=? and m.deleted_at is null
        and p.deleted_at is null and p.disabled_at is null
        ${input.action==="grant"?"and m.status='active'":""}
      for share of m,p`,[input.membership_id,input.organization_id])
    if(target.length!==1||typeof target[0].person_id!=="string"||
       !/^daprs_[A-Za-z0-9_-]+$/.test(target[0].person_id))return null
    const personId=target[0].person_id as string
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('b22-buyer-purchase'),hashtext(?))`,
      [input.organization_id+":"+personId])
    // Recheck issuer after locks; never rely on an earlier UI role label.
    const currentOwner=await sessions.organizations(token,input.organization_id,false)
    if(!currentOwner||currentOwner.person_id!==current.person_id||
       currentOwner.organizations.length!==1||
       currentOwner.organizations[0].role!=="owner")return null
    const active=await db.execute(`select id from da_organization_buyer_permission
      where person_id=? and organization_id=? and permission='buyer.purchase'
        and revoked_at is null for update`,[personId,input.organization_id])
    if(active.length>1)throw new IdentityAccessDenied()
    if(input.action==="grant"){
      if(active.length){
        if(!await verifiedBuyerPurchaseGrant(db,personId,input.organization_id))
          throw new IdentityAccessDenied()
        return {status:"active" as const,grant_id:active[0].id as string}
      }
      const grantId="dabpg_"+randomUUID()
      const [audit]=await this.persistAuditEventsWithOutbox_([{
        actor_person_id:current.person_id,actor_type:current.actor_type,actor_id:current.actor_id,
        role_context:"owner",organization_id:input.organization_id,
        action:"organization.buyer_permission_granted",module:DOGRUADRES_AUDIT_MODULE,
        resource:"buyer-permission",target_id:personId,
        new_values:{grant_id:grantId,person_id:personId,permission:"buyer.purchase"},
        occurred_at:new Date()
      }],context)
      await (context.transactionManager as {flush():Promise<void>}).flush()
      await db.execute(`insert into da_organization_buyer_permission
        (id,person_id,organization_id,permission,issued_by_person_id,source_audit_event_id)
        values (?,?,?,'buyer.purchase',?,?)`,
        [grantId,personId,input.organization_id,current.person_id,audit.id])
      // #778 Slice 3: personal notification receipt + digest (same tx).
      await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
        values (?,?,?)`,["danot_"+randomUUID(),personId,audit.id])
      await queueDigestIfEligible(db, {
        person_id: personId, organization_id: input.organization_id,
        category: "organization_membership", event_action: audit.action,
        audit_event_id: audit.id, summary_key: "buyer_permission",
      })
      return {status:"active" as const,grant_id:grantId}
    }
    if(active.length===0)return {status:"revoked" as const,grant_id:null}
    const grantId=active[0].id as string
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:current.person_id,actor_type:current.actor_type,actor_id:current.actor_id,
      role_context:"owner",organization_id:input.organization_id,
      action:"organization.buyer_permission_revoked",module:DOGRUADRES_AUDIT_MODULE,
      resource:"buyer-permission",target_id:personId,
      previous_values:{grant_id:grantId,person_id:personId,permission:"buyer.purchase"},
      new_values:{grant_id:grantId,status:"revoked"},occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const changed=await db.execute(`update da_organization_buyer_permission
      set revoked_at=clock_timestamp()
      where id=? and revoked_at is null returning id`,[grantId])
    if(changed.length!==1||!audit.id)throw new IdentityAccessDenied()
    // #778 Slice 3: personal notification receipt + digest (same tx).
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      values (?,?,?)`,["danot_"+randomUUID(),personId,audit.id])
    await queueDigestIfEligible(db, {
      person_id: personId, organization_id: input.organization_id,
      category: "organization_membership", event_action: audit.action,
      audit_event_id: audit.id, summary_key: "buyer_permission",
    })
    return {status:"revoked" as const,grant_id:grantId}
  }

  async personalListBuyerPermissions(
    token:string,organizationId:string,context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),session=new IdentitySessions(db)
    const current=await session.organizations(token,organizationId,false)
    if(!current||current.organizations.length!==1||
       current.organizations[0].role!=="owner"||
       !organizationActionAllowed("owner","membership.list",
         await isCurrentProtectedOwner(db,current.person_id,organizationId),false))return null
    const rows=await db.execute(`select g.id,g.person_id
      from da_organization_buyer_permission g
      join da_audit_event e on e.id=g.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.actor_person_id=g.issued_by_person_id
        and e.organization_id=g.organization_id and e.target_id=g.person_id
        and e.action='organization.buyer_permission_granted'
        and e.resource='buyer-permission'
        and e.new_values->>'grant_id'=g.id
        and e.new_values->>'person_id'=g.person_id
        and e.new_values->>'permission'=g.permission
      where g.organization_id=? and g.permission='buyer.purchase'
        and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>statement_timestamp())
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
      order by g.id limit 101`,[organizationId])
    if(rows.length>100||rows.some(g=>typeof g.id!=="string"||
       !/^dabpg_[A-Za-z0-9_-]+$/.test(g.id)||
       typeof g.person_id!=="string"||!/^daprs_[A-Za-z0-9_-]+$/.test(g.person_id)))
      throw new IdentityAccessDenied()
    return rows as Array<{id:string;person_id:string}>
  }

  /** B22: Store-scoped Buyer Organization block is a Seller policy, NOT a
   * user permission. Only a strong, live Foundation Organization Owner may
   * write it. Native Seller approval/member checks remain in the HTTP edge.
   * A block never cancels historical orders or enables checkout.
   */
  async personalChangeStoreBuyerBlock(
    token:string,input:{action:"block"|"unblock";organization_id:string;
      seller_id:string;buyer_organization_id:string},
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.buyer_organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !["block","unblock"].includes(input.action))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const current=await sessions.current(token,true,false)
    if(!current)return null
    const owner=await sessions.organizations(token,input.organization_id,false)
    if(!owner||owner.person_id!==current.person_id||
       owner.organizations.length!==1||owner.organizations[0].role!=="owner")return null
    // Authoritative protected Owner check holds the live membership row lock
    // in the same Foundation transaction as the domain and audit writes.
    if(!await isCurrentProtectedOwner(db,current.person_id,input.organization_id))return null
    const target=await db.execute(`select id from da_organization
      where id=? and deleted_at is null for share`,[input.buyer_organization_id])
    if(target.length!==1)return null
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('b22-store-buyer-block'),hashtext(?))`,
      [input.seller_id+":"+input.buyer_organization_id])
    const finalOwner=await sessions.organizations(token,input.organization_id,false)
    if(!finalOwner||finalOwner.person_id!==current.person_id||
       finalOwner.organizations.length!==1||
       finalOwner.organizations[0].role!=="owner")return null
    const sellers=await platformApprovedSellerIds(db,input.organization_id)
    if(!sellers.includes(input.seller_id))return null
    const rows=await db.execute(`select b.id,
      exists(select 1 from da_audit_event e
        where e.id=b.source_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access'
          and e.action='organization.store_buyer_blocked'
          and e.resource='store-buyer-block'
          and e.organization_id=b.owner_organization_id
          and e.actor_person_id=b.issued_by_person_id
          and e.target_id=b.seller_id
          and e.new_values->>'block_id'=b.id
          and e.new_values->>'buyer_organization_id'=b.buyer_organization_id
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=e.id
              and x.source_module='dogruadres-access'
              and x.deleted_at is null)) as proof
      from da_store_buyer_organization_block b
      where b.owner_organization_id=? and b.seller_id=?
        and b.buyer_organization_id=? and b.revoked_at is null
      for update of b`,[input.organization_id,input.seller_id,input.buyer_organization_id])
    if(rows.length>1||rows.some(r=>r.proof!==true||typeof r.id!=="string"||
       !/^dasbb_[A-Za-z0-9_-]+$/.test(r.id)))throw new IdentityAccessDenied()
    if(input.action==="block"){
      if(rows.length===1)return {status:"blocked" as const}
      const id="dasbb_"+randomUUID()
      const [audit]=await this.persistAuditEventsWithOutbox_([{
        actor_person_id:current.person_id,actor_type:current.actor_type,
        actor_id:current.actor_id,role_context:"owner",
        organization_id:input.organization_id,
        action:"organization.store_buyer_blocked",module:DOGRUADRES_AUDIT_MODULE,
        resource:"store-buyer-block",target_id:input.seller_id,
        new_values:{block_id:id,buyer_organization_id:input.buyer_organization_id},
        occurred_at:new Date()
      }],context)
      await (context.transactionManager as {flush():Promise<void>}).flush()
      const inserted=await db.execute(`insert into da_store_buyer_organization_block
        (id,owner_organization_id,seller_id,buyer_organization_id,
         issued_by_person_id,source_audit_event_id)
        values (?,?,?,?,?,?) returning id`,
        [id,input.organization_id,input.seller_id,
         input.buyer_organization_id,current.person_id,audit.id])
      if(inserted.length!==1)throw new IdentityAccessDenied()
      return {status:"blocked" as const}
    }
    if(rows.length===0)return {status:"unblocked" as const}
    const id=rows[0].id as string
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:current.person_id,actor_type:current.actor_type,
      actor_id:current.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:"organization.store_buyer_unblocked",module:DOGRUADRES_AUDIT_MODULE,
      resource:"store-buyer-block",target_id:input.seller_id,
      previous_values:{block_id:id,buyer_organization_id:input.buyer_organization_id},
      new_values:{block_id:id,status:"unblocked"},occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const changed=await db.execute(`update da_store_buyer_organization_block
      set revoked_at=clock_timestamp(),revoked_by_person_id=?,
        revocation_audit_event_id=?
      where id=? and revoked_at is null returning id`,
      [current.person_id,audit.id,id])
    if(changed.length!==1)throw new IdentityAccessDenied()
    return {status:"unblocked" as const}
  }


  /** Audited Buyer Organization admission into a native Seller-owned group.
   * Native Seller/Member/CustomerGroup link verified at the first-party edge;
   * no Person Customer membership, private price or checkout is enabled.
   */
  async personalStorePriceGroupAccess(
    token:string,input:{action:"grant"|"revoke"|"read";organization_id:string;
      seller_id:string;buyer_organization_id:string;customer_group_id:string;
      member_binding_id:string;member_actor_id:string;member_person_id:string},
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.buyer_organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !/^cusgroup_[A-Za-z0-9_-]+$/.test(input.customer_group_id)||
       !/^dabind_[A-Za-z0-9_-]+$/.test(input.member_binding_id)||
       !/^[A-Za-z0-9_-]{1,160}$/.test(input.member_actor_id)||
       !/^daprs_[A-Za-z0-9_-]+$/.test(input.member_person_id)||
       !["grant","revoke","read"].includes(input.action))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const current=await sessions.current(token,true,false)
    if(!current||current.person_id!==input.member_person_id)return null

    // Serialize with supported AccountLinking.unlink() on the exact actor.
    // The primary session/Person epoch is already locked by current().
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('da-actor-link'),hashtext(?))`,
      ["member:"+input.member_actor_id])
    const currentBindings=await db.execute(`select b.id from da_verified_actor_binding b
      join da_actor_mapping a on a.person_id=b.person_id
        and a.actor_type=b.actor_type and a.actor_id=b.actor_id
        and a.deleted_at is null
      where b.id=? and b.person_id=? and b.actor_type='member'
        and b.actor_id=? and b.verified_at is not null
        and b.revoked_at is null for share of b,a`,
      [input.member_binding_id,current.person_id,input.member_actor_id])
    if(currentBindings.length!==1||currentBindings[0].id!==input.member_binding_id)
      return null
    const allowed=async()=>{
      const member=await sessions.organizations(token,input.organization_id,false)
      if(!member||member.person_id!==current.person_id||
         member.organizations.length!==1||member.organizations[0].role!=="owner")return false
      if(!organizationActionAllowed("owner","price.group.manage",
           await isCurrentProtectedOwner(db,current.person_id,input.organization_id),false))return false
      return (await platformApprovedSellerIds(db,input.organization_id)).includes(input.seller_id)
    }
    if(!await allowed())return null
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('b22-price-group'),hashtext(?))`,
      [input.seller_id+":"+input.buyer_organization_id+":"+input.customer_group_id])
    if(!await allowed())return null
    // A suspended Buyer cannot read even the existence of a former grant;
    // revocation remains available for safe administrative cleanup.
    if(input.action!=="revoke"){
      const target=await db.execute(`select id from da_organization
        where id=? and status='active' and deleted_at is null for share`,
        [input.buyer_organization_id])
      if(target.length!==1)return null
    }
    const rows=await db.execute(`select g.id,
      exists(select 1 from da_audit_event e
        where e.id=g.source_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access'
          and e.action='organization.store_price_group_granted'
          and e.resource='store-price-group'
          and e.organization_id=g.owner_organization_id
          and e.actor_person_id=g.issued_by_person_id
          and e.target_id=g.seller_id
          and e.new_values->>'grant_id'=g.id
          and e.new_values->>'customer_group_id'=g.customer_group_id
          and e.new_values->>'buyer_organization_id'=g.buyer_organization_id
          and exists(select 1 from da_audit_outbox o
            where o.source_audit_event_id=e.id
              and o.source_module='dogruadres-access' and o.deleted_at is null)
      ) as proof
      from da_store_buyer_price_group g
      where g.owner_organization_id=? and g.seller_id=?
        and g.buyer_organization_id=? and g.customer_group_id=?
        and g.revoked_at is null for update of g`,
      [input.organization_id,input.seller_id,input.buyer_organization_id,
       input.customer_group_id])
    if(rows.length>1||rows.some(row=>row.proof!==true||
       typeof row.id!=="string"||!/^dabpgm_[A-Za-z0-9_-]+$/.test(row.id)))
      throw new IdentityAccessDenied()
    if(input.action==="read")return {status:rows.length?"active" as const:"revoked" as const}
    if(input.action==="grant"){
      if(rows.length)return {status:"active" as const}
      const grantId="dabpgm_"+randomUUID()
      const [audit]=await this.persistAuditEventsWithOutbox_([{
        actor_person_id:current.person_id,actor_type:current.actor_type,
        actor_id:current.actor_id,role_context:"owner",
        organization_id:input.organization_id,
        action:"organization.store_price_group_granted",
        module:DOGRUADRES_AUDIT_MODULE,resource:"store-price-group",
        target_id:input.seller_id,
        new_values:{grant_id:grantId,customer_group_id:input.customer_group_id,
          buyer_organization_id:input.buyer_organization_id},occurred_at:new Date()
      }],context)
      await (context.transactionManager as {flush():Promise<void>}).flush()
      const inserted=await db.execute(`insert into da_store_buyer_price_group
        (id,owner_organization_id,seller_id,buyer_organization_id,
         customer_group_id,issued_by_person_id,source_audit_event_id)
        values (?,?,?,?,?,?,?) returning id`,
        [grantId,input.organization_id,input.seller_id,input.buyer_organization_id,
         input.customer_group_id,current.person_id,audit.id])
      if(inserted.length!==1)throw new IdentityAccessDenied()
      return {status:"active" as const}
    }
    if(!rows.length)return {status:"revoked" as const}
    const grantId=rows[0].id as string
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:current.person_id,actor_type:current.actor_type,
      actor_id:current.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:"organization.store_price_group_revoked",
      module:DOGRUADRES_AUDIT_MODULE,resource:"store-price-group",
      target_id:input.seller_id,
      previous_values:{grant_id:grantId,customer_group_id:input.customer_group_id,
        buyer_organization_id:input.buyer_organization_id},
      new_values:{grant_id:grantId,status:"revoked"},occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const updated=await db.execute(`update da_store_buyer_price_group
      set revoked_at=clock_timestamp(),revoked_by_person_id=?,
        revocation_audit_event_id=?
      where id=? and revoked_at is null returning id`,
      [current.person_id,audit.id,grantId])
    if(updated.length!==1)throw new IdentityAccessDenied()
    return {status:"revoked" as const}
  }


  /**
   * Server-only active Buyer Organization's Store-specific price group IDs.
   * This is neither native Person/Customer group membership nor checkout
   * authority. The catalog checks current Store Buyer block and native scope
   * separately; each call verifies Foundation's current buyer + Store origin.
   */
  async personalBuyerStorePriceGroupIds(
    token:string,buyerOrganizationId:string,sellerId:string,
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(buyerOrganizationId)||
       !/^sel_[A-Za-z0-9_-]+$/.test(sellerId))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const buyer=await authorizedBuyerOrganization(db,token,buyerOrganizationId)
    if(!buyer)return null
    const owners=await db.execute(`select organization_id from
      da_organization_seller_ownership where seller_id=? and revoked_at is null`,
      [sellerId])
    if(owners.length!==1||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(owners[0]?.organization_id))
      throw new IdentityAccessDenied()
    const ownerOrganizationId=owners[0].organization_id as string
    if(!(await platformApprovedSellerIds(db,ownerOrganizationId)).includes(sellerId))
      throw new IdentityAccessDenied()
    const rows=await db.execute(`select g.id,g.customer_group_id,
      g.owner_organization_id,
      exists(select 1 from da_audit_event e
        where e.id=g.source_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access'
          and e.resource='store-price-group'
          and e.action='organization.store_price_group_granted'
          and e.organization_id=g.owner_organization_id
          and e.actor_person_id=g.issued_by_person_id
          and e.target_id=g.seller_id
          and e.new_values->>'grant_id'=g.id
          and e.new_values->>'buyer_organization_id'=g.buyer_organization_id
          and e.new_values->>'customer_group_id'=g.customer_group_id
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=e.id
              and x.source_module='dogruadres-access'
              and x.deleted_at is null)
      ) as proof
      from da_store_buyer_price_group g
      where g.seller_id=? and g.buyer_organization_id=?
        and g.revoked_at is null
      order by g.customer_group_id,g.id limit 21`,
      [sellerId,buyerOrganizationId])
    if(rows.length>20||
       new Set(rows.map(x=>x.customer_group_id)).size!==rows.length||
       rows.some(x=>x.proof!==true||
         typeof x.id!=="string"||!/^dabpgm_[A-Za-z0-9_-]+$/.test(x.id)||
         x.owner_organization_id!==ownerOrganizationId||
         typeof x.customer_group_id!=="string"||
         !/^cusgroup_[A-Za-z0-9_-]+$/.test(x.customer_group_id)))
      throw new IdentityAccessDenied()
    return {person_id:buyer.person_id,
      organization_id:buyerOrganizationId,seller_id:sellerId,
      customer_group_ids:rows.map(x=>x.customer_group_id as string)}
  }

  /** Read-only native Seller set against Foundation's authoritative Store
   * Buyer Organization block ledger. A missing or malformed audit/outbox
   * never becomes ALLOW; true means any Store denies this Buyer Organization.
   */
  async personalStoreBuyerBlockDecision(
    token:string,buyerOrganizationId:string,sellerIds:string[],
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(buyerOrganizationId)||
       !Array.isArray(sellerIds)||sellerIds.length>50||
       new Set(sellerIds).size!==sellerIds.length||
       sellerIds.some(id=>typeof id!=="string"||
         !/^sel_[A-Za-z0-9_-]+$/.test(id)))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const buyer=await authorizedBuyerOrganization(db,token,buyerOrganizationId)
    if(!buyer)return null
    if(!sellerIds.length)return {blocked:false,ownership_verified:false}
    // Each participating Seller must have exactly one current platform
    // Organization origin before saying every Store policy was verified.
    // A native SellerMember alone is never legal Store ownership.
    const ownerRows=await db.execute(`select seller_id,organization_id
      from da_organization_seller_ownership where revoked_at is null
        and seller_id in (${sellerIds.map(()=>"?").join(",")})`,sellerIds)
    if(ownerRows.length>sellerIds.length||
       new Set(ownerRows.map(r=>r.seller_id)).size!==ownerRows.length||
       ownerRows.some(r=>typeof r.organization_id!=="string"||
         !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(r.organization_id)||
         !sellerIds.includes(r.seller_id)))throw new IdentityAccessDenied()
    for(const row of ownerRows){
      const confirmed=await platformApprovedSellerIds(db,row.organization_id)
      if(!confirmed.includes(row.seller_id))throw new IdentityAccessDenied()
    }
    const ownershipVerified=ownerRows.length===sellerIds.length
    const rows=await db.execute(`select b.id,b.owner_organization_id,b.seller_id,
      exists(select 1 from da_audit_event e
        where e.id=b.source_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access'
          and e.resource='store-buyer-block'
          and e.action='organization.store_buyer_blocked'
          and e.organization_id=b.owner_organization_id
          and e.actor_person_id=b.issued_by_person_id
          and e.target_id=b.seller_id
          and e.new_values->>'block_id'=b.id
          and e.new_values->>'buyer_organization_id'=b.buyer_organization_id
          and exists(select 1 from da_audit_outbox x
            where x.source_audit_event_id=e.id and x.source_module='dogruadres-access'
              and x.deleted_at is null)) as proof
      from da_store_buyer_organization_block b
      where b.buyer_organization_id=? and b.revoked_at is null
        and b.seller_id in (${sellerIds.map(()=>"?").join(",")})`,
      [buyerOrganizationId,...sellerIds])
    if(rows.length>sellerIds.length||rows.some(r=>r.proof!==true||
       typeof r.id!=="string"||!/^dasbb_[A-Za-z0-9_-]+$/.test(r.id)||
       typeof r.owner_organization_id!=="string"||
       typeof r.seller_id!=="string"))throw new IdentityAccessDenied()
    for(const row of rows){
      const confirmed=await platformApprovedSellerIds(db,row.owner_organization_id)
      if(!confirmed.includes(row.seller_id))throw new IdentityAccessDenied()
    }
    return {blocked:rows.length!==0,ownership_verified:ownershipVerified}
  }


  /** First B22 Store-follow slice. A follow is a Buyer Organization relation,
   * never a Person wishlist, native Seller grant or buyer price permission.
   * Member delegation awaits the separately approved action-grant UX.
   */
  private followAndCheckout_(context: Context = {}) {
    return new BuyerFollowAndCheckoutOperations(securitySql(context.transactionManager), this.persistAuditEventsWithOutbox, context)
  }
  personalBuyerStoreFollowState(token: string, organizationId: string, sellerId: string, context: Context = {}) {
    return this.followAndCheckout_(context).personalBuyerStoreFollowState(token, organizationId, sellerId, context)
  }
  personalBuyerStoreFollows(token: string, organizationId: string, after?: string, context: Context = {}) {
    return this.followAndCheckout_(context).personalBuyerStoreFollows(token, organizationId, after, context)
  }
  personalChangeBuyerStoreFollow(token: string, input: any, context: Context = {}) {
    return this.followAndCheckout_(context).personalChangeBuyerStoreFollow(token, input, context)
  }
  personalBuyerOrganization(token: string, organizationId: string, context: Context = {}) {
    return this.followAndCheckout_(context).personalBuyerOrganization(token, organizationId, context)
  }
  personalBuyerOrganizationDecision(token: string, organizationId: string, context: Context = {}) {
    return this.followAndCheckout_(context).personalBuyerOrganizationDecision(token, organizationId, context)
  }
  personalClaimBuyerCart(...args: Parameters<BuyerFollowAndCheckoutOperations["personalClaimBuyerCart"]>) {
    return this.followAndCheckout_(args[4]).personalClaimBuyerCart(...args)
  }
  personalBuyerCartAttribution(...args: Parameters<BuyerFollowAndCheckoutOperations["personalBuyerCartAttribution"]>) {
    return this.followAndCheckout_(args[4]).personalBuyerCartAttribution(...args)
  }
  authorizeBuyerCheckout(...args: Parameters<BuyerFollowAndCheckoutOperations["authorizeBuyerCheckout"]>) {
    return this.followAndCheckout_(args[3]).authorizeBuyerCheckout(...args)
  }
}
