/// <reference lib="es2022.intl" />

import { ActorDelegation } from "../../../authorization/actor-delegation"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../../sessions/identity-session"
import { platformApprovedSellerIds } from "../ownership/legal-store-ownership"
import { validStoreName, validStoreHandle, STORE_RENAME_RISK_VERSION } from "./store-name-policy"
import type { FoundationAuditInput } from "../../../foundation-types"
import { DOGRUADRES_AUDIT_MODULE } from "../../../foundation-types"

import { authorizedTransferredOldNameHoldExclusion } from "./store-rename-sql"
import { StoreNameTransferOperations } from "./store-name-transfer-operations"
import { StoreRenameStaffOperations } from "./store-rename-staff-operations"

export class StoreRenameOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  private transfers_(context: Context = {}) {
    return new StoreNameTransferOperations(securitySql(context.transactionManager), this.persistAuditEventsWithOutbox, context)
  }
  private staff_(context: Context = {}) {
    return new StoreRenameStaffOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox,
      context,
      (db, sellerId) => this.transfers_(context).hasUnresolvedStoreReactivationClaim_(db, sellerId)
    )
  }
  personalAssignSuspendedStoreNameRight(token: string, input: any, context: Context = {}) { return this.transfers_(context).personalAssignSuspendedStoreNameRight(token, input, context) }
  personalCurrentSuspendedStoreName(...args: Parameters<StoreNameTransferOperations["personalCurrentSuspendedStoreName"]>) { return this.transfers_(args[2]).personalCurrentSuspendedStoreName(...args) }
  personalClaimStoreReactivation(token: string, input: any, context: Context = {}) { return this.transfers_(context).personalClaimStoreReactivation(token, input, context) }
  personalUnresolvedStoreReactivationClaim(...args: Parameters<StoreNameTransferOperations["personalUnresolvedStoreReactivationClaim"]>) { return this.transfers_(args[2]).personalUnresolvedStoreReactivationClaim(...args) }
  personalReleaseSuspendedStoreReactivationClaim(token: string, input: any, context: Context = {}) { return this.transfers_(context).personalReleaseSuspendedStoreReactivationClaim(token, input, context) }
  personalRecordStoreReactivation(token: string, input: any, context: Context = {}) { return this.transfers_(context).personalRecordStoreReactivation(token, input, context) }
  personalRecordStoreApplicationRejection(token: string, input: any, context: Context = {}) { return this.transfers_(context).personalRecordStoreApplicationRejection(token, input, context) }
  personalReviewableStoreApplications(token: string, target?: any, context: Context = {}, page = 0) { return this.transfers_(context).personalReviewableStoreApplications(token, target, context, page) }
  personalReviewableStoreRenameRequests(token: string, target?: any, context: Context = {}) { return this.staff_(context).personalReviewableStoreRenameRequests(token, target, context) }
  personalRejectStoreRenameRequest(token: string, input: any, context: Context = {}) { return this.staff_(context).personalRejectStoreRenameRequest(token, input, context) }
  personalClaimStoreRenameApproval(token: string, input: any, context: Context = {}) { return this.staff_(context).personalClaimStoreRenameApproval(token, input, context) }
  personalWithStoreRenameApprovalStaffLock(token: string, input: any, work: any, context: Context = {}) { return this.staff_(context).personalWithStoreRenameApprovalStaffLock(token, input, work, context) }
  personalRecordStoreRenameApproval(token: string, input: any, context: Context = {}) { return this.staff_(context).personalRecordStoreRenameApproval(token, input, context) }

  async personalRequestStoreRename(token:string,input:{
    request_id:string;organization_id:string;seller_id:string;
    name:string;handle:string;risk_acknowledged:true;
    risk_version:typeof STORE_RENAME_RISK_VERSION
  },context:Context={}){
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       typeof input.name!=="string"||!validStoreName(input.name)||
       typeof input.handle!=="string"||!validStoreHandle(input.handle)||
       input.risk_acknowledged!==true||
       input.risk_version!==STORE_RENAME_RISK_VERSION)throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const identity=await sessions.current(token,true,false)
    if(!identity)return null
    const company=await sessions.organizations(token,input.organization_id,false)
    if(!company||company.person_id!==identity.person_id||
       company.organizations.length!==1||
       company.organizations[0].role!=="owner"||
       !await isCurrentProtectedOwner(db,identity.person_id,input.organization_id))return null
    const stores=await platformApprovedSellerIds(db,input.organization_id)
    if(!stores.includes(input.seller_id))return null
    const binding=await new ActorDelegation(db).binding(token,"member")
    if(!binding||binding.binding.person_id!==identity.person_id||
       !binding.binding.actor_id)return null
    // Staff approval and suspended Store reactivation already take this
    // per-Seller advisory lock before accessing native Seller rows. Match
    // their lock order to avoid a mutual wait (Owner SHARE -> Staff lock,
    // Staff lock -> Seller UPDATE) during a concurrent suspend/rename.
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext(?))",
      [input.seller_id])
    // Lock the named Seller's row and current Member link only for our local
    // request transaction. Native direct HTTP writes remain blocked at ingress.
    const native=await db.execute(`select s.name,s.handle from seller s
      join seller_member sm on sm.seller_id=s.id and sm.deleted_at is null
      join member m on m.id=sm.member_id and m.deleted_at is null and m.is_active=true
      where s.id=? and sm.member_id=? and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
      for share of s,sm,m`,[input.seller_id,binding.binding.actor_id])
    if(native.length!==1||typeof native[0].name!=="string"||
       typeof native[0].handle!=="string")return null
    const oldName=native[0].name as string,oldHandle=native[0].handle as string
    // An idempotency key is scoped to the authorized Person, Organization and
    // exact payload. Replays do not duplicate audit/outbox or new requests.
    const prior=await db.execute(`select organization_id,seller_id,requested_by_person_id,
      proposed_name,proposed_handle,risk_version,status
      from da_store_rename_request where id=? for update`,[input.request_id])
    if(prior.length>1)throw new IdentityAccessDenied()
    if(prior.length){
      const row=prior[0]
      if(row.organization_id!==input.organization_id||row.seller_id!==input.seller_id||
         row.requested_by_person_id!==identity.person_id||
         row.proposed_name!==input.name||row.proposed_handle!==input.handle||
         row.risk_version!==input.risk_version)throw new IdentityAccessDenied()
      return {status:row.status as string,request_id:input.request_id,replayed:true}
    }
    // Staff may still be completing an earlier native Store unsuspend.
    // No NEW Owner rename is allowed until its claim has a terminal receipt.
    if(await this.transfers_(context).hasUnresolvedStoreReactivationClaim_(db,input.seller_id))
      return {status:"conflict" as const}
    const pending=await db.execute(`select id from da_store_rename_request
      where seller_id=? and status in ('pending_review','approving') limit 1`,[input.seller_id])
    if(pending.length)return {status:"conflict" as const}
    const canonical=await db.execute(`select
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(?,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') as requested_hash,
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(?,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') as existing_hash`,
      [input.name,oldName])
    const hash=canonical[0]?.requested_hash
    if(canonical.length!==1||typeof hash!=="string"||
       !/^[a-f0-9]{64}$/.test(hash))throw new IdentityAccessDenied()
    // Name AND URL must change together; an unchanged pair is not a request.
    if(hash===canonical[0].existing_hash||input.handle===oldHandle)
      return {status:"invalid_change" as const}
    // Optimistic preflight only. It never reserves a name and the future staff
    // approval MUST repeat every check under its own mutually exclusive lock.
    const conflict=await db.execute(`select 1 from da_store_application
      where store_name_hash=? and
        (name_claim_released_at is null or name_claim_released_at>clock_timestamp())
        and (seller_id is null or seller_id<>?) limit 1`,
      [hash,input.seller_id])
    const nativeConflict=await db.execute(`select 1 from seller where id<>?
      and (deleted_at is null or deleted_at>clock_timestamp()-interval '30 days')
      and (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(name,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or lower(handle)=?)
      limit 1`,[input.seller_id,hash,input.handle])
    const held=await db.execute(`select 1 from da_store_rename_request h
      where (h.status='approving' or
        (h.status='approved' and h.approved_at>
          clock_timestamp()-interval '30 days'))
      and (
        (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(h.old_name,NFKC)),
          '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or h.old_handle=?)
        or (h.status='approving' and
          (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(h.proposed_name,NFKC)),
            '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or h.proposed_handle=?))
      ) ${authorizedTransferredOldNameHoldExclusion}
      limit 1`,[hash,input.handle,hash,input.handle,
        input.seller_id,input.organization_id,hash,input.handle])
    const otherTransfer=await db.execute(`select 1 from da_store_name_transfer
      where status='assigned' and target_seller_id<>? and
        (name_hash=? or old_handle=?) limit 1`,
      [input.seller_id,hash,input.handle])
    if(conflict.length||nativeConflict.length||held.length||otherTransfer.length)
      return {status:"unavailable" as const}
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:identity.person_id,actor_type:identity.actor_type,actor_id:identity.actor_id,
      role_context:"owner",organization_id:input.organization_id,
      action:"organization.store_rename_requested",module:DOGRUADRES_AUDIT_MODULE,
      resource:"store-rename-request",target_id:input.seller_id,
      new_values:{request_id:input.request_id,risk_version:STORE_RENAME_RISK_VERSION,
        status:"pending_review"},occurred_at:new Date()
    }],context)
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const rows=await db.execute(`insert into da_store_rename_request
      (id,organization_id,seller_id,requested_by_person_id,old_name,old_handle,
       proposed_name,proposed_handle,risk_version,risk_acknowledged_at,
       source_audit_event_id,status)
      values(?,?,?,?,?,?,?,?,?,clock_timestamp(),?,'pending_review')
      returning id`,[input.request_id,input.organization_id,input.seller_id,
       identity.person_id,oldName,oldHandle,input.name,input.handle,
       STORE_RENAME_RISK_VERSION,audit.id])
    if(rows.length!==1)throw new IdentityAccessDenied()
    return {status:"pending_review" as const,request_id:input.request_id,replayed:false}
  }

  /** A current protected Owner may withdraw the organization's pending name/URL
   * change, without modifying the approved native Seller. Reuse the same
   * per-Seller transaction advisory lock as Staff approve/reject: once Staff
   * claims an approval, cancellation cannot silently override that decision.
   */
  async personalWithdrawStoreRenameRequest(token:string,input:{
    request_id:string;organization_id:string;seller_id:string
  },context:Context={}){
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const identity=await sessions.current(token,true,false)
    if(!identity)return null
    const company=await sessions.organizations(token,input.organization_id,false)
    if(!company||company.person_id!==identity.person_id||
       company.organizations.length!==1||
       company.organizations[0].role!=="owner"||
       !await isCurrentProtectedOwner(db,identity.person_id,input.organization_id))
      return null
    if(!(await platformApprovedSellerIds(db,input.organization_id)).includes(input.seller_id))
      return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext(?))",
      [input.seller_id])
    const rows=await db.execute(`select r.id,r.status,r.risk_version
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
      join da_organization_seller_ownership o
        on o.seller_id=r.seller_id and o.organization_id=r.organization_id
        and o.revoked_at is null
      join da_audit_event origin on origin.id=o.verification_audit_event_id
        and origin.deleted_at is null and origin.organization_id=r.organization_id
        and origin.target_id=r.seller_id and origin.module='dogruadres-access'
      join da_audit_event e on e.id=r.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.action='organization.store_rename_requested'
        and e.resource='store-rename-request'
        and e.organization_id=r.organization_id and e.target_id=r.seller_id
        and e.actor_person_id=r.requested_by_person_id
        and e.new_values->>'request_id'=r.id
        and e.new_values->>'risk_version'=r.risk_version
      where r.id=? and r.organization_id=? and r.seller_id=?
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id and x.deleted_at is null
            and x.source_module='dogruadres-access')
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=origin.id and x.deleted_at is null
            and x.source_module='dogruadres-access')
      for update of r`,[input.request_id,input.organization_id,
      input.seller_id])
    if(rows.length!==1||rows[0].risk_version!==STORE_RENAME_RISK_VERSION||
       rows[0].status!=="pending_review")
      return {status:"conflict" as const}
    const updated=await db.execute(`update da_store_rename_request
      set status='withdrawn',updated_at=clock_timestamp()
      where id=? and organization_id=? and seller_id=?
        and status='pending_review'
      returning id`,[input.request_id,input.organization_id,
      input.seller_id])
    if(updated.length!==1||updated[0].id!==input.request_id)
      throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:identity.person_id,actor_type:identity.actor_type,
      actor_id:identity.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:"organization.store_rename_withdrawn",
      module:DOGRUADRES_AUDIT_MODULE,
      resource:"store-rename-request",target_id:input.seller_id,
      new_values:{request_id:input.request_id,status:"withdrawn"},
      occurred_at:new Date()
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    return {status:"withdrawn" as const,request_id:input.request_id,
      seller_id:input.seller_id}
  }

  /** Private list scope for Owner Store-name management ONLY. Unlike the
   * ordinary commercial Store picker it may include approved suspended
   * Sellers, but never grants selling, products.edit or platform authority.
   * Native membership and status are independently verified by the GET
   * adapter; no native Seller IDs are inferred from a browser-selected URL.
   */
  async personalStoreRenameCandidateIds(token:string,organizationId:string,
    context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const session=new IdentitySessions(db)
    const current=await session.current(token,true,false)
    if(!current)return null
    const scope=await session.organizations(token,organizationId,false)
    if(!scope||scope.person_id!==current.person_id||
       scope.organizations.length!==1||scope.organizations[0].role!=="owner"||
       !await isCurrentProtectedOwner(db,current.person_id,organizationId))return null
    const sellerIds=await platformApprovedSellerIds(db,organizationId)
    return {person_id:current.person_id,organization_id:organizationId,
      seller_ids:sellerIds}
  }

  /** Private Owner readback for uncertain requests. No native rename or
   * approval outcome is inferred from a pending request.
   */
  async personalStoreRenameRequests(token:string,organizationId:string,sellerId:string,
    context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^sel_[A-Za-z0-9_-]+$/.test(sellerId))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const identity=await sessions.current(token,true,false)
    if(!identity)return null
    const scope=await sessions.organizations(token,organizationId,false)
    if(!scope||scope.person_id!==identity.person_id||
       scope.organizations.length!==1||scope.organizations[0].role!=="owner"||
       !await isCurrentProtectedOwner(db,identity.person_id,organizationId))return null
    if(!(await platformApprovedSellerIds(db,organizationId)).includes(sellerId))return null
    const requests=await db.execute(`select id,status,proposed_name,proposed_handle,
      created_at from da_store_rename_request
      where organization_id=? and seller_id=?
      order by created_at desc,id desc limit 10`,[organizationId,sellerId])
    if(requests.length>10||requests.some(row=>typeof row.id!=="string"||
       !/^dasrn_[a-f0-9]{32}$/.test(row.id)||
       !["pending_review","approving","approved","rejected","withdrawn"].includes(row.status)))
      throw new IdentityAccessDenied()
    return {organization_id:organizationId,seller_id:sellerId,
      requests:requests.map(row=>({id:row.id as string,status:row.status as string,
        proposed_name:row.proposed_name as string,
        proposed_handle:row.proposed_handle as string,
        created_at:row.created_at}))}
  }

  // B22: legal ownership candidates are NOT a grant, and never leave this
  // module without separately verified live native Seller/Member authority.
  
}
