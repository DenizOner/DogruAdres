/// <reference lib="es2022.intl" />


import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  
  IdentityAccessDenied,
  type SecuritySql,
} from "../../../sessions/identity-session"
import { platformApprovedSellerIds } from "../ownership/legal-store-ownership"
import { validStoreName, validStoreHandle, STORE_RENAME_RISK_VERSION } from "./store-name-policy"
import type { FoundationAuditInput } from "../../../foundation-types"
import { DOGRUADRES_AUDIT_MODULE } from "../../../foundation-types"

import { authorizedTransferredOldNameHoldExclusion } from "./store-rename-sql"

export class StoreRenameStaffOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context,
    private hasUnresolvedReactivationClaimHook?: (db: SecuritySql, sellerId: string) => Promise<boolean>
  ) {}

  private hasUnresolvedStoreReactivationClaim_(db: SecuritySql, sellerId: string) {
    if (!this.hasUnresolvedReactivationClaimHook) throw new Error("hasUnresolvedReactivationClaimHook not wired")
    return this.hasUnresolvedReactivationClaimHook(db, sellerId)
  }

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  async personalReviewableStoreRenameRequests(token:string,page=0,
    context:Context={}){
    if(!Number.isSafeInteger(page)||page<0||page>1000)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(db).staff(token,"store.approve","platform")
    if(!staff)return null
    const rows=await db.execute(`select r.id request_id,r.organization_id,
      d.name organization_name,r.seller_id,r.old_name,r.old_handle,
      r.proposed_name,r.proposed_handle,r.created_at,s.status seller_status,
      r.status request_status
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
        and ((r.status='pending_review' and s.name=r.old_name and s.handle=r.old_handle)
          or (r.status='approving' and
             ((s.name=r.old_name and s.handle=r.old_handle) or
              (s.name=r.proposed_name and s.handle=r.proposed_handle))))
      join da_organization_seller_ownership o on o.seller_id=r.seller_id
        and o.organization_id=r.organization_id and o.revoked_at is null
      join da_audit_event origin on origin.id=o.verification_audit_event_id
        and origin.deleted_at is null and origin.organization_id=r.organization_id
        and origin.target_id=r.seller_id
        and origin.module='dogruadres-access'
      join da_audit_event e on e.id=r.source_audit_event_id
        and e.deleted_at is null
        and e.module='dogruadres-access'
        and e.action='organization.store_rename_requested'
        and e.resource='store-rename-request'
        and e.organization_id=r.organization_id
        and e.target_id=r.seller_id
        and e.new_values->>'request_id'=r.id
        and e.new_values->>'risk_version'=r.risk_version
        and e.actor_person_id=r.requested_by_person_id
      where r.status in ('pending_review','approving') and r.risk_version=?
        and r.risk_acknowledged_at is not null
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
          and x.source_module='dogruadres-access' and x.deleted_at is null)
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=origin.id
          and x.source_module='dogruadres-access' and x.deleted_at is null)
      order by r.created_at desc,r.id desc
      limit 21 offset ${page*20}`,[STORE_RENAME_RISK_VERSION])
    if(!Array.isArray(rows)||rows.length>21||
       rows.some(row=>typeof row.request_id!=="string"||
         !/^dasrn_[a-f0-9]{32}$/.test(row.request_id)||
         typeof row.organization_id!=="string"||
         !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row.organization_id)||
         typeof row.seller_id!=="string"||
         !/^sel_[A-Za-z0-9_-]+$/.test(row.seller_id)||
         typeof row.organization_name!=="string"||
         !["open","suspended"].includes(row.seller_status)||
         !["pending_review","approving"].includes(row.request_status)||
         typeof row.old_name!=="string"||typeof row.old_handle!=="string"||
         typeof row.proposed_name!=="string"||
         !validStoreName(row.proposed_name)||
         typeof row.proposed_handle!=="string"||
         !validStoreHandle(row.proposed_handle))||
       new Set(rows.map(row=>row.request_id)).size!==rows.length)
      throw new IdentityAccessDenied()
    // Origin alone is never authority: the same canonical ownership proof
    // (including its original application/association event and outbox)
    // must still validate for EACH Store before returning private names.
    for(const row of rows){
      if(!(await platformApprovedSellerIds(db,row.organization_id)).includes(row.seller_id))
        throw new IdentityAccessDenied()
    }
    // A final grant recheck prevents a revoked/replaced staff principal from
    // receiving even private names if the read overlapped revocation.
    const fresh=await new IdentitySessions(db).staff(token,"store.approve","platform")
    if(!fresh||fresh.grant_id!==staff.grant_id)return null
    return {page,has_more:rows.length>20,pending:rows.slice(0,20).map(row=>({
      request_id:row.request_id as string,organization_id:row.organization_id as string,
      organization_name:row.organization_name as string,seller_id:row.seller_id as string,
      old_name:row.old_name as string,old_handle:row.old_handle as string,
      proposed_name:row.proposed_name as string,proposed_handle:row.proposed_handle as string,
      created_at:row.created_at,seller_status:row.seller_status as "open"|"suspended",
      status:row.request_status as "pending_review"|"approving"
    }))}
  }

  /** A reasoned rejection is a complete review outcome: the current
   * Seller remains unchanged, the Owner can read the final request status,
   * and a canonical audit/outbox is written in the same transaction. This
   * grants no ability to approve or actually rename a native Seller.
   */
  async personalRejectStoreRenameRequest(token:string,input:{
    request_id:string;seller_id:string;reason:string
  },context:Context={}){
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       typeof input.reason!=="string"||input.reason.trim()!==input.reason||
       input.reason.length<10||input.reason.length>500)
      throw new IdentityAccessDenied()
    // Validate displayable characters without silently rewriting the audit reason.
    const readable=/[\p{L}\p{N}\p{Extended_Pictographic}]/u
    const ignorable=/\p{Default_Ignorable_Code_Point}/gu
    let readableCount=0
    for(const {segment} of new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(input.reason)){
      if(readable.test(segment.replace(ignorable,"")))readableCount++
    }
    if(readableCount<10)throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const sessions=new IdentitySessions(db)
    const staff=await sessions.staff(token,"store.approve","platform")
    if(!staff)return null
    const grant=await db.execute(`select g.id from da_platform_staff_grant g
      where g.id=? and g.person_id=? and g.task='store.approve'
        and g.resource='platform' and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>clock_timestamp())
      for share of g`,[staff.grant_id,staff.person_id])
    if(grant.length!==1||grant[0].id!==staff.grant_id)return null
    const fresh=await sessions.staff(token,"store.approve","platform")
    if(!fresh||fresh.grant_id!==staff.grant_id)return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext(?))",
      [input.seller_id])
    const rows=await db.execute(`select r.organization_id,r.seller_id,
      r.status,r.old_name,r.old_handle,r.risk_version,r.source_audit_event_id
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
        and s.name=r.old_name and s.handle=r.old_handle
      join da_audit_event e on e.id=r.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.action='organization.store_rename_requested'
        and e.resource='store-rename-request'
        and e.organization_id=r.organization_id
        and e.target_id=r.seller_id
        and e.actor_person_id=r.requested_by_person_id
        and e.new_values->>'request_id'=r.id
      where r.id=? and r.seller_id=?
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
      for update of r`,[input.request_id,input.seller_id])
    if(rows.length!==1||rows[0].status!=="pending_review"||
       rows[0].risk_version!==STORE_RENAME_RISK_VERSION)
      return {status:"conflict" as const}
    const org=rows[0].organization_id as string
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(org)||
       !(await platformApprovedSellerIds(db,org)).includes(input.seller_id))
      return null
    const updated=await db.execute(`update da_store_rename_request
      set status='rejected',updated_at=clock_timestamp()
      where id=? and seller_id=? and status='pending_review'
      returning id`,[input.request_id,input.seller_id])
    if(updated.length!==1||updated[0].id!==input.request_id)
      throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:staff.person_id,actor_type:staff.actor_type,
      actor_id:staff.actor_id,role_context:"platform_staff",
      organization_id:org,
      action:"organization.store_rename_rejected",
      module:DOGRUADRES_AUDIT_MODULE,
      resource:"store-rename-request",target_id:input.seller_id,
      new_values:{request_id:input.request_id,status:"rejected",
        reason:input.reason,staff_grant_id:staff.grant_id},
      occurred_at:new Date()
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    return {status:"rejected" as const,request_id:input.request_id,
      seller_id:input.seller_id}
  }


  /** Approval is a two-phase, fail-closed operation. Commit the intention
   * BEFORE Mercur's separate workflow, so a process crash never releases the
   * proposed name or the old URL for another Store. An uncertain operation
   * remains 'approving' and cannot be retried automatically.
   */
  async personalClaimStoreRenameApproval(token:string,input:{
    request_id:string;seller_id:string
  },context:Context={}){
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const sessions=new IdentitySessions(db)
    const staff=await sessions.staff(token,"store.approve","platform")
    if(!staff)return null
    const grant=await db.execute(`select g.id from da_platform_staff_grant g
      where g.id=? and g.person_id=? and g.task='store.approve'
        and g.resource='platform' and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>clock_timestamp())
      for share of g`,[staff.grant_id,staff.person_id])
    if(grant.length!==1||grant[0].id!==staff.grant_id)return null
    const fresh=await sessions.staff(token,"store.approve","platform")
    if(!fresh||fresh.grant_id!==staff.grant_id)return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext(?))",
      [input.seller_id])
    // An OPEN Seller whose unsuspend completion is still unresolved must
    // retain the exact name+URL needed for canonical Staff reconciliation.
    if(await this.hasUnresolvedStoreReactivationClaim_(db,input.seller_id))
      return {status:"conflict" as const}
    const rows=await db.execute(`select r.organization_id,r.old_name,r.old_handle,
      r.proposed_name,r.proposed_handle,r.risk_version
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
        and s.name=r.old_name and s.handle=r.old_handle
      join da_organization_seller_ownership o on o.seller_id=r.seller_id
        and o.organization_id=r.organization_id and o.revoked_at is null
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
      where r.id=? and r.seller_id=? and r.status='pending_review'
        and r.risk_acknowledged_at is not null
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=origin.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
      for update of r`,[input.request_id,input.seller_id])
    if(rows.length!==1)return {status:"conflict" as const}
    const r=rows[0]
    if(r.risk_version!==STORE_RENAME_RISK_VERSION||
       typeof r.proposed_name!=="string"||!validStoreName(r.proposed_name)||
       typeof r.proposed_handle!=="string"||!validStoreHandle(r.proposed_handle)||
       r.proposed_handle===r.old_handle||
       !(await platformApprovedSellerIds(db,r.organization_id)).includes(input.seller_id))
      return null
    const hashes=await db.execute(`select
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(?,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') new_hash,
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(?,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') old_hash`,
      [r.proposed_name,r.old_name])
    if(hashes.length!==1||typeof hashes[0].new_hash!=="string"||
       !/^[a-f0-9]{64}$/.test(hashes[0].new_hash)||
       hashes[0].new_hash===hashes[0].old_hash)
      return {status:"conflict" as const}
    const hash=hashes[0].new_hash as string,oldHash=hashes[0].old_hash as string
    if(typeof oldHash!=="string"||!/^[a-f0-9]{64}$/.test(oldHash))
      throw new IdentityAccessDenied()
    // Fail BEFORE any native Seller write if a historical/legacy Store lacks
    // a verifiable original active claim or previous approved rename.
    const originalClaim=await db.execute(`select id from da_store_application
      where seller_id=? and store_name_hash=? and name_claim_released_at is null
      limit 2`,[input.seller_id,oldHash])
    // History may legitimately contain A -> B -> C -> B. Only the MOST
    // RECENT completed rename proves the currently active native name+URL;
    // older matching rows are retained as immutable history, not ambiguity.
    const priorClaim=await db.execute(`select proposed_handle,
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(proposed_name,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') as approved_name_hash
      from da_store_rename_request
      where seller_id=? and id<>? and status='approved'
        and approved_at is not null
      order by approved_at desc,id desc limit 1`,
      [input.seller_id,input.request_id])
    const currentPrior=priorClaim.length===1&&
      priorClaim[0].approved_name_hash===oldHash&&
      priorClaim[0].proposed_handle===r.old_handle
    const transferredSource=await db.execute(`select 1 from da_store_name_transfer
      where status='assigned' and source_seller_id=? and old_handle=?
        and name_hash=? and source_organization_id=?
        and exists(select 1 from da_audit_event e
          join da_audit_outbox x on x.source_audit_event_id=e.id
          where e.id=da_store_name_transfer.source_audit_event_id
            and e.action='organization.store_name_right_assigned'
            and e.module='dogruadres-access'
            and e.deleted_at is null and x.deleted_at is null)
      limit 2`,[input.seller_id,r.old_handle,oldHash,r.organization_id])
    if(originalClaim.length>1||transferredSource.length>1||
       !(originalClaim.length===1||currentPrior||transferredSource.length===1))
      return {status:"conflict" as const}
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-global-store-name'),hashtext(?))",
      [hash])
    // Different proposed names may still target ONE native Seller URL.
    // Always lock name first, then URL, BEFORE reading shared reservations.
    // The URL advisory is transaction-scoped: the second Store can observe
    // the first committed 'approving' hold and fail closed before Mercur.
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-global-store-handle'),hashtext(?))",
      [r.proposed_handle])
    const application=await db.execute(`select 1 from da_store_application
      where store_name_hash=?
        and (name_claim_released_at is null or name_claim_released_at>clock_timestamp())
      limit 1`,[hash])
    const native=await db.execute(`select 1 from seller where id<>?
      and (deleted_at is null or deleted_at>clock_timestamp()-interval '30 days')
      and (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(name,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or lower(handle)=?)
      limit 1`,[input.seller_id,hash,r.proposed_handle])
    // Approved old names/URLs hold exactly 30 calendar days. 'approving'
    // protects BOTH old and new values without expiration after a crash.
    const holds=await db.execute(`select 1 from da_store_rename_request h
      where h.id<>? and
        (h.status='approving' or
         (h.status='approved' and h.approved_at>
            clock_timestamp()-interval '30 days'))
        and (
          ((h.status='approving' or h.status='approved') and
           (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(h.old_name,NFKC)),
             '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or h.old_handle=?))
          or (h.status='approving' and
            (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(h.proposed_name,NFKC)),
              '[[:space:]]+',' ','g')),'UTF8')),'hex')=? or h.proposed_handle=?))
        ) ${authorizedTransferredOldNameHoldExclusion}
        limit 1`,[input.request_id,hash,r.proposed_handle,hash,r.proposed_handle,
          input.seller_id,r.organization_id,hash,r.proposed_handle])
    const transferReservation=await db.execute(`select 1 from da_store_name_transfer
      where status='assigned' and target_seller_id<>? and
        (name_hash=? or old_handle=?) limit 1`,
      [input.seller_id,hash,r.proposed_handle])
    if(application.length||native.length||holds.length||transferReservation.length)
      return {status:"unavailable" as const}
    const already=await db.execute(`select 1 from da_store_rename_request
      where seller_id=? and id<>? and status='approving' limit 1`,
      [input.seller_id,input.request_id])
    if(already.length)return {status:"conflict" as const}
    const claimed=await db.execute(`update da_store_rename_request
      set status='approving',updated_at=clock_timestamp()
      where id=? and seller_id=? and status='pending_review'
      returning id`,[input.request_id,input.seller_id])
    if(claimed.length!==1)throw new IdentityAccessDenied()
    return {status:"claimed" as const}
  }

  /** Hold the current Staff grant through the native Mercur workflow and
   * final readback. This separately committed phase deliberately cannot start
   * unless the preceding durable claim exists.
   */
  async personalWithStoreRenameApprovalStaffLock<T>(token:string,input:{
    request_id:string;seller_id:string
  },execute:(data:{name:string;handle:string},context:Context)=>Promise<T>,
    context:Context={}):Promise<T|null>{
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       typeof execute!=="function")throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const sessions=new IdentitySessions(db)
    const staff=await sessions.staff(token,"store.approve","platform")
    if(!staff)return null
    const grant=await db.execute(`select id from da_platform_staff_grant
      where id=? and person_id=? and task='store.approve' and resource='platform'
        and revoked_at is null
        and (expires_at is null or expires_at>clock_timestamp())
      for share`,[staff.grant_id,staff.person_id])
    if(grant.length!==1||grant[0].id!==staff.grant_id)return null
    const fresh=await sessions.staff(token,"store.approve","platform")
    if(!fresh||fresh.grant_id!==staff.grant_id)return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext(?))",
      [input.seller_id])
    const rows=await db.execute(`select r.organization_id,r.proposed_name,r.proposed_handle
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
        and s.name=r.old_name and s.handle=r.old_handle
      where r.id=? and r.seller_id=? and r.status='approving'
        and r.risk_version=? and r.risk_acknowledged_at is not null
      for share of r`,[input.request_id,input.seller_id,STORE_RENAME_RISK_VERSION])
    if(rows.length!==1||
       !(await platformApprovedSellerIds(db,rows[0].organization_id)).includes(input.seller_id)||
       !validStoreName(rows[0].proposed_name)||
       !validStoreHandle(rows[0].proposed_handle))return null
    return execute({name:rows[0].proposed_name as string,
      handle:rows[0].proposed_handle as string},context)
  }

  /** Finalize only after the native Seller already has BOTH approved values.
   * If finalization fails, the durable 'approving' claim remains locked rather
   * than silently releasing the vacated name, URL or proposed new name.
   */
  async personalRecordStoreRenameApproval(token:string,input:{
    request_id:string;seller_id:string
  },context:Context={}){
    if(!/^dasrn_[a-f0-9]{32}$/.test(input.request_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const sessions=new IdentitySessions(db)
    const staff=await sessions.staff(token,"store.approve","platform")
    if(!staff)return null
    const grant=await db.execute(`select id from da_platform_staff_grant
      where id=? and person_id=? and task='store.approve' and resource='platform'
        and revoked_at is null and (expires_at is null or expires_at>clock_timestamp())
      for share`,[staff.grant_id,staff.person_id])
    if(grant.length!==1||grant[0].id!==staff.grant_id)return null
    const rows=await db.execute(`select r.organization_id,r.old_name,r.old_handle,
      r.proposed_name,r.proposed_handle
      from da_store_rename_request r
      join da_organization d on d.id=r.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=r.seller_id and s.deleted_at is null
        and s.status in ('open','suspended') and s.approved_at is not null
        and s.name=r.proposed_name and s.handle=r.proposed_handle
      join da_audit_event e on e.id=r.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.action='organization.store_rename_requested'
        and e.organization_id=r.organization_id and e.target_id=r.seller_id
        and e.actor_person_id=r.requested_by_person_id
      where r.id=? and r.seller_id=? and r.status='approving'
        and r.risk_version=? and r.risk_acknowledged_at is not null
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
      for update of r`,[input.request_id,input.seller_id,STORE_RENAME_RISK_VERSION])
    if(rows.length!==1)return {status:"conflict" as const}
    const r=rows[0],org=r.organization_id as string
    if(!(await platformApprovedSellerIds(db,org)).includes(input.seller_id))
      return null
    const hashes=await db.execute(`select
      encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(?,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex') as old_hash`,[r.old_name])
    const oldHash=hashes[0]?.old_hash
    if(hashes.length!==1||typeof oldHash!=="string"||
       !/^[a-f0-9]{64}$/.test(oldHash))throw new IdentityAccessDenied()
    // Do not rewrite the original application name, ID or fingerprint:
    // only its time-bounded *claim* can expire. Subsequent renames rely
    // on the preceding approved request as their preserved name history.
    const original=await db.execute(`select id from da_store_application
      where seller_id=? and store_name_hash=? and name_claim_released_at is null
      for update`,[input.seller_id,oldHash])
    if(original.length>1)throw new IdentityAccessDenied()
    if(!original.length){
      // The same prior name can appear in several valid historical cycles.
      // Check the last COMPLETED name+URL, not the number of matching rows.
      const previous=await db.execute(`select proposed_handle,
        encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(proposed_name,NFKC)),
          '[[:space:]]+',' ','g')),'UTF8')),'hex') as approved_name_hash
        from da_store_rename_request
        where seller_id=? and id<>? and status='approved'
          and approved_at is not null
        order by approved_at desc,id desc limit 1`,
        [input.seller_id,input.request_id])
      if(previous.length!==1||previous[0].approved_name_hash!==oldHash||
         previous[0].proposed_handle!==r.old_handle){
        const assigned=await db.execute(`select 1 from da_store_name_transfer
          where source_seller_id=? and source_organization_id=? and
            old_handle=? and name_hash=? and status='assigned' limit 2`,
          [input.seller_id,org,r.old_handle,oldHash])
        if(assigned.length!==1)return null
      }
    }
    const approved=await db.execute(`update da_store_rename_request
      set status='approved',approved_at=clock_timestamp(),updated_at=clock_timestamp()
      where id=? and seller_id=? and status='approving'
      returning approved_at`,[input.request_id,input.seller_id])
    if(approved.length!==1||!approved[0].approved_at)throw new IdentityAccessDenied()
    if(original.length){
      // PostgreSQL retains sub-millisecond timestamp precision that a JS
      // Date round-trip can lose. Derive the exact 30-day boundary entirely
      // from the persisted approval timestamp in this same SQL transaction.
      const released=await db.execute(`update da_store_application
        set name_claim_released_at=(
          select approved_at + interval '30 days' from da_store_rename_request
          where id=? and seller_id=? and status='approved'),
          updated_at=clock_timestamp()
        where id=? and seller_id=? and name_claim_released_at is null
        returning id`,[input.request_id,input.seller_id,original[0].id,input.seller_id])
      if(released.length!==1)throw new IdentityAccessDenied()
    }
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:staff.person_id,actor_type:staff.actor_type,
      actor_id:staff.actor_id,role_context:"platform_staff",
      organization_id:org,
      action:"organization.store_rename_approved",
      module:DOGRUADRES_AUDIT_MODULE,
      resource:"store-rename-request",target_id:input.seller_id,
      new_values:{request_id:input.request_id,status:"approved",
        staff_grant_id:staff.grant_id},
      occurred_at:new Date()
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    return {status:"approved" as const,request_id:input.request_id,
      seller_id:input.seller_id}
  }

  /** A real Owner may submit a review request, NOT mutate Seller.name/handle.
   * No name is claimed here. Staff approval must recheck every uniqueness and
   * ownership invariant immediately before a separate native update workflow.
   */
}
