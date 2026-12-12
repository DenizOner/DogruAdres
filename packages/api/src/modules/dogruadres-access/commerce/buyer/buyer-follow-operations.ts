/// <reference lib="es2022.intl" />
import { ActorDelegation } from "../../authorization/actor-delegation"
import { ownerRoleAllows } from "../../authorization/role-action-policy"

import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../sessions/identity-session"
import { platformApprovedSellerIds } from "../stores/ownership/legal-store-ownership"
import { authorizedBuyerOrganization, authorizedBuyerOrganizationDecision } from "./buyer-permission"
import { organizationActionAllowed } from "../../authorization/role-action-policy"
import type { FoundationAuditInput } from "../../foundation-types"
import { DOGRUADRES_AUDIT_MODULE } from "../../foundation-types"


export class BuyerFollowAndCheckoutOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  private async currentStoreFollowOwner_(
    db:SecuritySql,token:string,organizationId:string
  ){
    const sessions=new IdentitySessions(db)
    const actor=await sessions.current(token,false,false)
    if(!actor)return null
    const member=await sessions.organizations(token,organizationId,false)
    if(!member||member.person_id!==actor.person_id||
       member.organizations.length!==1||
       member.organizations[0].role!=="owner")return null
    const owner=await isCurrentProtectedOwner(db,actor.person_id,organizationId)
    if(!organizationActionAllowed("owner","store.follow",owner,false))return null
    return actor
  }

  private async storeFollowRow_(db:SecuritySql,organizationId:string,sellerId:string){
    const rows=await db.execute(
      "select f.version,f.revoked_at,exists(select 1 from da_audit_event e "+
      "where e.id=f.source_audit_event_id and e.deleted_at is null "+
      "and e.organization_id=f.buyer_organization_id "+
      "and e.module='dogruadres-access' and e.resource='buyer-store-follow' "+
      "and e.target_id=f.seller_id and e.actor_person_id is not null "+
      "and e.action in ('organization.store_followed','organization.store_unfollowed') "+
      "and exists(select 1 from da_audit_outbox o "+
      "where o.source_audit_event_id=e.id and o.source_module='dogruadres-access' "+
      "and o.deleted_at is null)) as proof "+
      "from da_buyer_store_follow f "+
      "where f.buyer_organization_id=? and f.seller_id=?",
      [organizationId,sellerId])
    if(rows.length>1||rows.some(x=>x.proof!==true||
      !Number.isInteger(Number(x.version))||Number(x.version)<1))
      throw new IdentityAccessDenied()
    return rows.length?rows[0]:null
  }

  async personalBuyerStoreFollowState(
    token:string,organizationId:string,sellerId:string,
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^sel_[A-Za-z0-9_-]+$/.test(sellerId))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    if(!await this.currentStoreFollowOwner_(db,token,organizationId))return null
    const row=await this.storeFollowRow_(db,organizationId,sellerId)
    return {organization_id:organizationId,seller_id:sellerId,
      following:!!row&&row.revoked_at===null,
      version:row?Number(row.version):0}
  }

  /** Only the current protected Owner may enumerate their own active follows.
   * Catalog visibility is deliberately irrelevant: suspended/blocked Stores
   * must remain removable. Return IDs only, not Store names or other Buyers.
   * The cursor is a validated Seller ID; the composite key bounds each page.
   */
  async personalBuyerStoreFollows(
    token:string,organizationId:string,after:string|undefined,
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       (after!==undefined&&!/^sel_[A-Za-z0-9_-]+$/.test(after)))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    if(!await this.currentStoreFollowOwner_(db,token,organizationId))return null
    const rows=await db.execute(
      "select seller_id from da_buyer_store_follow "+
      "where buyer_organization_id=? and revoked_at is null "+
      (after===undefined?"":"and seller_id>? ")+
      "order by seller_id limit 21",
      after===undefined?[organizationId]:[organizationId,after])
    if(!Array.isArray(rows)||rows.length>21||
       rows.some(r=>typeof r.seller_id!=="string"||
         !/^sel_[A-Za-z0-9_-]+$/.test(r.seller_id)))
      throw new IdentityAccessDenied()
    const stores:{seller_id:string;version:number}[]=[]
    for(const item of rows.slice(0,20)){
      const row=await this.storeFollowRow_(db,organizationId,item.seller_id)
      if(!row||row.revoked_at!==null||Number(row.version)>=2147483647)
        throw new IdentityAccessDenied()
      stores.push({seller_id:item.seller_id,version:Number(row.version)})
    }
    return {organization_id:organizationId,stores,
      next_cursor:rows.length>20?stores[stores.length-1].seller_id:null}
  }

  async personalChangeBuyerStoreFollow(
    token:string,input:{action:"follow"|"unfollow";organization_id:string;
      seller_id:string;expected_version:number},
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !["follow","unfollow"].includes(input.action)||
       !Number.isInteger(input.expected_version)||
       input.expected_version<0||input.expected_version>=2147483647)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    // All Owner/Store policy writers lock Person/session/Owner first, then
    // Store×Buyer. Reversing this order deadlocks follow against Store block.
    const actor=await this.currentStoreFollowOwner_(db,token,input.organization_id)
    if(!actor)return null
    // Block and follow operations serialize on the same Store×Buyer pair.
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-buyer-block'),hashtext(?))",
      [input.seller_id+":"+input.organization_id])
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-buyer-store-follow'),hashtext(?))",
      [input.organization_id+":"+input.seller_id])
    if(input.action==="follow"){
      const origins=await db.execute(
        "select organization_id from da_organization_seller_ownership "+
        "where seller_id=? and revoked_at is null",[input.seller_id])
      if(origins.length!==1||
         typeof origins[0].organization_id!=="string"||
         !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(origins[0].organization_id))
        return null
      const approved=await platformApprovedSellerIds(db,origins[0].organization_id)
      if(!approved.includes(input.seller_id))return null
      const blocked=await db.execute(
        "select id from da_store_buyer_organization_block "+
        "where seller_id=? and buyer_organization_id=? and revoked_at is null limit 2",
        [input.seller_id,input.organization_id])
      if(blocked.length)return null
    }
    const row=await this.storeFollowRow_(db,input.organization_id,input.seller_id)
    const previousVersion=row?Number(row.version):0
    const wasFollowing=!!row&&row.revoked_at===null
    if(previousVersion!==input.expected_version||
       wasFollowing===(input.action==="follow"))
      return {conflict:true as const}
    const version=previousVersion+1
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:actor.person_id,actor_type:actor.actor_type,
      actor_id:actor.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:input.action==="follow"?"organization.store_followed":
        "organization.store_unfollowed",
      module:DOGRUADRES_AUDIT_MODULE,resource:"buyer-store-follow",
      target_id:input.seller_id,
      previous_values:{following:wasFollowing,version:previousVersion},
      new_values:{following:input.action==="follow",version},
      occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    if(!row){
      const inserted=await db.execute(
        "insert into da_buyer_store_follow "+
        "(buyer_organization_id,seller_id,version,source_audit_event_id) "+
        "values (?,?,1,?) returning version",
        [input.organization_id,input.seller_id,audit.id])
      if(inserted.length!==1)throw new IdentityAccessDenied()
    }else{
      const updated=await db.execute(
        "update da_buyer_store_follow set version=?,source_audit_event_id=?, "+
        "updated_at=clock_timestamp(), "+
        "followed_at=case when ?='follow' then clock_timestamp() else followed_at end, "+
        "revoked_at=case when ?='unfollow' then clock_timestamp() else null end "+
        "where buyer_organization_id=? and seller_id=? and version=? returning version",
        [version,audit.id,input.action,input.action,input.organization_id,
          input.seller_id,previousVersion])
      if(updated.length!==1)throw new IdentityAccessDenied()
    }
    return {conflict:false as const,organization_id:input.organization_id,
      seller_id:input.seller_id,following:input.action==="follow",version}
  }

  async personalBuyerOrganization(
    token:string,organizationId:string,context:Context={}
  ){
    return authorizedBuyerOrganization(securitySql(context.transactionManager),token,organizationId)
  }

  async personalBuyerOrganizationDecision(
    token:string,organizationId:string,context:Context={}
  ){
    return authorizedBuyerOrganizationDecision(securitySql(context.transactionManager),token,organizationId)
  }


  // Native Cart's customer_id is verified by the API against Medusa before
  // and after this Foundation-only transaction. Cross-module Cart mutation
  // cannot be locked here: this is NOT a checkout or commercial eligibility.
  // One Cart ID may never be silently reassigned to another legal Organization.
  async personalClaimBuyerCart(
    token:string,organizationId:string,cartId:string,customerId:string,
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^cart_[A-Za-z0-9_-]{1,123}$/.test(cartId)||
       !/^cus_[A-Za-z0-9_-]+$/.test(customerId))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('b22-buyer-cart-attribution'),hashtext(?))`,[cartId])
    const identity=await new IdentitySessions(db).current(token,true,false)
    if(!identity)return null
    const buyer=await authorizedBuyerOrganization(db,token,organizationId)
    const linked=await new ActorDelegation(db).binding(token,"customer")
    if(!buyer||buyer.person_id!==identity.person_id||!linked||
       linked.session.person_id!==identity.person_id||
       linked.binding.person_id!==identity.person_id||
       linked.binding.revoked_at||linked.binding.actor_id!==customerId)
      return null
    const existing=await db.execute(`select a.cart_id,a.organization_id,a.person_id,
      a.customer_id,a.source_audit_event_id from da_buyer_cart_attribution a
      where a.cart_id=? for update`,[cartId])
    if(existing.length>1)throw new IdentityAccessDenied()
    if(existing.length===1){
      const row=existing[0]
      if(row.organization_id!==organizationId||row.person_id!==identity.person_id||
         row.customer_id!==customerId)throw new IdentityAccessDenied()
      const evidence=await db.execute(`select e.id from da_audit_event e
        where e.id=? and e.deleted_at is null
          and e.module='dogruadres-access'
          and e.resource='buyer-cart-attribution'
          and e.action='organization.buyer_cart_attributed'
          and e.actor_person_id=? and e.organization_id=?
          and e.target_id=? and e.new_values->>'cart_id'=?
          and e.new_values->>'customer_id'=?
          and exists(select 1 from da_audit_outbox o
            where o.source_audit_event_id=e.id
              and o.source_module='dogruadres-access' and o.deleted_at is null)`,
        [row.source_audit_event_id,identity.person_id,organizationId,cartId,cartId,customerId])
      if(evidence.length!==1)throw new IdentityAccessDenied()
      return {status:"attributed" as const,organization_id:organizationId}
    }
    // Refresh authority after obtaining the cart-scoped lock. Checkout must
    // still enforce final authorization and every Seller-specific block.
    const currentBuyer=await authorizedBuyerOrganization(db,token,organizationId)
    const currentLink=await new ActorDelegation(db).binding(token,"customer")
    if(!currentBuyer||currentBuyer.person_id!==identity.person_id||
       !currentLink||currentLink.session.person_id!==identity.person_id||
       currentLink.binding.person_id!==identity.person_id||
       currentLink.binding.actor_id!==customerId||
       currentLink.binding.revoked_at)return null
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:identity.person_id,actor_type:identity.actor_type,
      actor_id:identity.actor_id,organization_id:organizationId,
      action:"organization.buyer_cart_attributed",
      module:DOGRUADRES_AUDIT_MODULE,resource:"buyer-cart-attribution",
      target_id:cartId,
      new_values:{cart_id:cartId,customer_id:customerId},
      occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const inserted=await db.execute(`insert into da_buyer_cart_attribution
      (cart_id,organization_id,person_id,customer_id,source_audit_event_id)
      values (?,?,?,?,?) returning cart_id`,
      [cartId,organizationId,identity.person_id,customerId,audit.id])
    if(inserted.length!==1)throw new IdentityAccessDenied()
    return {status:"attributed" as const,organization_id:organizationId}
  }

  async personalBuyerCartAttribution(
    token:string,organizationId:string,cartId:string,customerId:string,
    context:Context={}
  ){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^cart_[A-Za-z0-9_-]{1,123}$/.test(cartId)||
       !/^cus_[A-Za-z0-9_-]+$/.test(customerId))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const buyer=await authorizedBuyerOrganization(db,token,organizationId)
    const linked=await new ActorDelegation(db).binding(token,"customer")
    if(!buyer||!linked||linked.session.person_id!==buyer.person_id||
       linked.binding.person_id!==buyer.person_id||linked.binding.revoked_at||
       linked.binding.actor_id!==customerId)return null
    const rows=await db.execute(`select a.source_audit_event_id from da_buyer_cart_attribution a
      join da_audit_event e on e.id=a.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.resource='buyer-cart-attribution'
        and e.action='organization.buyer_cart_attributed'
        and e.actor_person_id=a.person_id and e.organization_id=a.organization_id
        and e.target_id=a.cart_id
        and e.new_values->>'cart_id'=a.cart_id
        and e.new_values->>'customer_id'=a.customer_id
      where a.cart_id=? and a.organization_id=? and a.person_id=?
        and a.customer_id=?
        and exists(select 1 from da_audit_outbox o
          where o.source_audit_event_id=e.id
            and o.source_module='dogruadres-access' and o.deleted_at is null)`,
      [cartId,organizationId,buyer.person_id,customerId])
    if(rows.length>1)throw new IdentityAccessDenied()
    return rows.length===1
  }


  /**
   * B22 final checkout decision (L). Called only from Mercur's split-cart
   * validate hook, after the native Cart lock and native source reads but
   * before OrderGroup/order writes. One PostgreSQL statement gives all
   * Foundation-owned facts one READ COMMITTED snapshot: a revocation committed
   * before this SELECT is denied; a later revocation may overlap this checkout.
   *
   * The caller must validate the native Cart snapshot and current Mercur Seller
   * lifecycle before calling this method. No native module manager is passed
   * into Foundation and no cross-module transaction is claimed.
   */
  async authorizeBuyerCheckout(
    cartId:string,
    customerId:string,
    sellerIds:string[],
    context:Context={}
  ):Promise<boolean>{
    if(!/^cart_[A-Za-z0-9_-]{1,123}$/.test(cartId)||
       !/^cus_[A-Za-z0-9_-]+$/.test(customerId)||
       !Array.isArray(sellerIds)||sellerIds.length<1||sellerIds.length>50||
       new Set(sellerIds).size!==sellerIds.length||
       sellerIds.some(id=>typeof id!=="string"||!/^sel_[A-Za-z0-9_-]+$/.test(id)))
      throw new IdentityAccessDenied()

    const db=securitySql(context.transactionManager)
    const sellerSlots=sellerIds.map(()=>"?").join(",")
    // IMPORTANT: This is the single final Foundation SELECT (L). Do not split
    // these predicates into sequential service reads or cached decisions.
    const rows=await db.execute(`
      select a.cart_id
      from da_buyer_cart_attribution a
      join da_person person
        on person.id=a.person_id
       and person.disabled_at is null
       and person.deleted_at is null
      join da_organization buyer
        on buyer.id=a.organization_id
       and buyer.status='active' and buyer.deleted_at is null
      join da_audit_event attribution_event
        on attribution_event.id=a.source_audit_event_id
       and attribution_event.deleted_at is null
       and attribution_event.module='dogruadres-access'
       and attribution_event.resource='buyer-cart-attribution'
       and attribution_event.action='organization.buyer_cart_attributed'
       and attribution_event.actor_person_id=a.person_id
       and attribution_event.organization_id=a.organization_id
       and attribution_event.target_id=a.cart_id
       and attribution_event.new_values->>'cart_id'=a.cart_id
       and attribution_event.new_values->>'customer_id'=a.customer_id
      where a.cart_id=? and a.customer_id=?
        and exists(
          select 1 from da_audit_outbox attribution_outbox
          where attribution_outbox.source_audit_event_id=attribution_event.id
            and attribution_outbox.source_module='dogruadres-access'
            and attribution_outbox.deleted_at is null
        )
        and (
          select count(*) from da_organization_membership m
          where m.organization_id=a.organization_id
            and m.person_id=a.person_id
            and m.status='active' and m.revoked_at is null
            and m.deleted_at is null
        )=1
        and (
          (? and exists(select 1 from da_organization_membership protected_owner
            where protected_owner.person_id=a.person_id
              and protected_owner.organization_id=a.organization_id
              and protected_owner.role='owner'
              and protected_owner.protected_owner=true
              and protected_owner.status='active'
              and protected_owner.revoked_at is null
              and protected_owner.deleted_at is null))
          or (not exists(select 1 from da_organization_membership owner_role
            where owner_role.person_id=a.person_id
              and owner_role.organization_id=a.organization_id
              and owner_role.role='owner'
              and owner_role.status='active'
              and owner_role.revoked_at is null
              and owner_role.deleted_at is null)
          and (select count(*) from da_organization_buyer_permission g
          join da_audit_event grant_event
            on grant_event.id=g.source_audit_event_id
           and grant_event.deleted_at is null
           and grant_event.module='dogruadres-access'
           and grant_event.resource='buyer-permission'
           and grant_event.action='organization.buyer_permission_granted'
           and grant_event.actor_person_id=g.issued_by_person_id
           and grant_event.organization_id=g.organization_id
           and grant_event.target_id=g.person_id
           and grant_event.new_values->>'grant_id'=g.id
           and grant_event.new_values->>'person_id'=g.person_id
           and grant_event.new_values->>'permission'=g.permission
          join da_audit_outbox grant_outbox
            on grant_outbox.source_audit_event_id=grant_event.id
           and grant_outbox.source_module='dogruadres-access'
           and grant_outbox.deleted_at is null
          where g.person_id=a.person_id
            and g.organization_id=a.organization_id
            and g.permission='buyer.purchase'
            and g.revoked_at is null
            and (g.expires_at is null or g.expires_at>statement_timestamp())
          )=1)
          -- #778 Slice 2 (review A4/A2), reconciled to #780 KM-01/02/03 canonical
          -- producers: a group grant satisfies L only inside the not-owner
          -- branch, with an audited group-member addition, and an audited
          -- personal deny vetoes it. Tables may not exist on older ledgers;
          -- the to_regclass guard keeps pre-KM behavior fail-closed.
          or (not exists(select 1 from da_organization_membership owner_role2
            where owner_role2.person_id=a.person_id
              and owner_role2.organization_id=a.organization_id
              and owner_role2.role='owner'
              and owner_role2.status='active'
              and owner_role2.revoked_at is null
              and owner_role2.deleted_at is null)
          and (select count(*) from da_organization_buyer_permission g
          join da_audit_event grant_event
            on grant_event.id=g.source_audit_event_id
           and grant_event.deleted_at is null
           and grant_event.module='dogruadres-access'
           and grant_event.resource='buyer-permission'
           and grant_event.action='organization.buyer_permission_granted'
           and grant_event.actor_person_id=g.issued_by_person_id
           and grant_event.organization_id=g.organization_id
           and grant_event.target_id=g.person_id
           and grant_event.new_values->>'grant_id'=g.id
           and grant_event.new_values->>'person_id'=g.person_id
           and grant_event.new_values->>'permission'=g.permission
          join da_audit_outbox grant_outbox
            on grant_outbox.source_audit_event_id=grant_event.id
           and grant_outbox.source_module='dogruadres-access'
           and grant_outbox.deleted_at is null
          where g.person_id=a.person_id
            and g.organization_id=a.organization_id
            and g.permission='buyer.purchase'
            and g.revoked_at is null
            and (g.expires_at is null or g.expires_at>statement_timestamp())
          )=0
          and to_regclass('public.da_organization_permission_group_member') is not null
          and exists(select 1 from da_organization_permission_group_member gm2
            join da_organization_membership gm2m on gm2m.id=gm2.membership_id
              and gm2m.person_id=a.person_id and gm2m.organization_id=a.organization_id
              and gm2m.status='active' and gm2m.revoked_at is null and gm2m.deleted_at is null
            join da_organization_permission_group grp2 on grp2.id=gm2.group_id and grp2.deleted_at is null
              and grp2.organization_id=a.organization_id
              and grp2.actions @> '["buyer.purchase"]'::jsonb
            join da_audit_event ga_event on ga_event.organization_id=a.organization_id
              and ga_event.target_id=grp2.id
              and ga_event.deleted_at is null and ga_event.module='dogruadres-access'
              and ga_event.action in ('organization.permission_group_created','organization.permission_group_updated')
            join da_audit_outbox ga_outbox on ga_outbox.source_audit_event_id=ga_event.id
              and ga_outbox.source_module='dogruadres-access' and ga_outbox.deleted_at is null
            join da_audit_event gm_event on gm_event.organization_id=a.organization_id
              and gm_event.target_id=a.person_id
              and gm_event.deleted_at is null and gm_event.module='dogruadres-access'
              and gm_event.action='organization.permission_group_member_added'
              and gm_event.new_values->>'group_id'=gm2.group_id
              and gm_event.new_values->>'membership_id'=gm2.membership_id
            join da_audit_outbox gm_outbox on gm_outbox.source_audit_event_id=gm_event.id
              and gm_outbox.source_module='dogruadres-access' and gm_outbox.deleted_at is null
            where gm2.deleted_at is null)
          and not exists(select 1 from da_organization_personal_permission po
            join da_organization_membership pom on pom.id=po.membership_id
              and pom.person_id=a.person_id and pom.organization_id=a.organization_id
            join da_audit_event po_event on po_event.organization_id=a.organization_id
              and po_event.target_id=a.person_id
              and po_event.deleted_at is null and po_event.module='dogruadres-access'
              and po_event.action='organization.personal_permission_changed'
              and po_event.resource='personal-permission'
              and po_event.new_values->>'membership_id'=po.membership_id
              and po_event.new_values->>'permission_action'=po.action
              and po_event.new_values->>'mode'=po.mode
            join da_audit_outbox po_outbox on po_outbox.source_audit_event_id=po_event.id
              and po_outbox.source_module='dogruadres-access' and po_outbox.deleted_at is null
            where po.action='buyer.purchase' and po.mode='deny' and po.deleted_at is null)
          )
        )
        and (
          select count(*) from da_verified_actor_binding binding
          join da_actor_mapping actor
            on actor.person_id=binding.person_id
           and actor.actor_type=binding.actor_type
           and actor.actor_id=binding.actor_id
           and actor.deleted_at is null
          where binding.person_id=a.person_id
            and binding.actor_type='customer'
            and binding.actor_id=a.customer_id
            and binding.revoked_at is null
            and binding.verified_at is not null
        )=1
        and (
          select count(distinct ownership.seller_id)
          from da_organization_seller_ownership ownership
          join da_organization seller_organization
            on seller_organization.id=ownership.organization_id
           and seller_organization.status='active'
           and seller_organization.deleted_at is null
          join da_audit_event ownership_event
            on ownership_event.id=ownership.verification_audit_event_id
           and ownership_event.deleted_at is null
           and ownership_event.organization_id=ownership.organization_id
           and ownership_event.target_id=ownership.seller_id
           and ownership_event.module='dogruadres-access'
           and (
             (ownership_event.action='organization.store_application_created'
              and ownership_event.resource='store-application'
              and exists (
                select 1 from da_store_application application
                where application.id=(ownership_event.new_values->>'application_id')
                  and application.organization_id=ownership.organization_id
                  and application.seller_id=ownership.seller_id
                  and application.status='created'
                  and application.person_id=ownership_event.actor_person_id
              ))
             or
             (ownership_event.action='organization.store_association_approved'
              and ownership_event.resource='store-association')
           )
          join da_audit_outbox ownership_outbox
            on ownership_outbox.source_audit_event_id=ownership_event.id
           and ownership_outbox.source_module='dogruadres-access'
           and ownership_outbox.deleted_at is null
          where ownership.seller_id in (${sellerSlots})
            and ownership.revoked_at is null
        )=?
        -- One paused or unverifiable Owner pause record denies the WHOLE
        -- multi-Seller cart. No partial order group may be written.
        and not exists(
          select 1 from da_store_owner_pause pause
          where pause.seller_id in (${sellerSlots})
            and (pause.paused=true or not exists(
              select 1 from da_audit_event proof
              where proof.id=pause.source_audit_event_id
                and proof.deleted_at is null
                and proof.module='dogruadres-access'
                and proof.resource='store-owner-pause'
                and proof.organization_id=pause.organization_id
                and proof.target_id=pause.seller_id
                and proof.action=(case when pause.paused then
                  'organization.store_owner_paused' else
                  'organization.store_owner_resumed' end)
                and proof.new_values->>'request_id'=pause.request_id
                and proof.new_values->>'version'=pause.version::text
                and proof.new_values->>'paused'=pause.paused::text
                and exists(select 1 from da_audit_outbox outbox
                  where outbox.source_audit_event_id=proof.id
                    and outbox.source_module='dogruadres-access'
                    and outbox.deleted_at is null)))
        )
        and not exists(
          select 1 from da_store_owner_closing c
          where c.seller_id in (${sellerSlots})
            and (c.state='closing' or not exists(
              select 1 from da_audit_event e
              join da_audit_outbox x on x.source_audit_event_id=e.id
                and x.source_module='dogruadres-access' and x.deleted_at is null
              where e.id=c.source_audit_event_id and e.deleted_at is null
                and e.module='dogruadres-access'
                and e.organization_id=c.organization_id and e.target_id=c.seller_id
                and e.resource='store-owner-closing'
                and e.action=(case when c.state='closing'
                  then 'organization.store_owner_closing_started'
                  else 'organization.store_owner_closing_withdrawn' end)
                and e.new_values->>'state'=c.state
                and e.new_values->>'version'=c.version::text
                and e.new_values->>'request_id'=c.request_id
                and (e.new_values->>'started_at')::timestamptz=c.started_at
                and (e.new_values->>'due_at')::timestamptz=c.due_at))
        )
        -- A platform closure (including contested or unverified notification)
        -- immediately blocks the whole multi-Seller Cart; no partial checkout.
        and not exists(
          select 1 from da_store_platform_closing c
          where c.seller_id in (${sellerSlots})
        )
        and not exists(
          select 1 from da_store_buyer_organization_block block
          where block.buyer_organization_id=a.organization_id
            and block.seller_id in (${sellerSlots})
            and block.revoked_at is null
        )
      limit 2
    `,[cartId,customerId,ownerRoleAllows("buyer.purchase"),...sellerIds,sellerIds.length,...sellerIds,...sellerIds,...sellerIds,...sellerIds])
    if(rows.length>1)throw new IdentityAccessDenied()
    return rows.length===1
  }


}
