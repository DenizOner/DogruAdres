/// <reference lib="es2022.intl" />
import { createHash } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../../sessions/identity-session"
import { platformApprovedSellerIds } from "../ownership/legal-store-ownership"

import type { FoundationAuditInput } from "../../../foundation-types"
import { DOGRUADRES_AUDIT_MODULE } from "../../../foundation-types"


export class StoreClosingAppealOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context,
    private ownerPauseScopeHook?: (db: SecuritySql, token: string, organizationId: string, sellerId: string, personFirst?: boolean) => Promise<any>,
    private platformClosingRowHook?: (db: SecuritySql, sellerId: string, lock?: boolean) => Promise<any>,
    private ownerPauseSessionPrelockHook?: (db: SecuritySql, token: string) => Promise<any>
  ) {}

  private ownerPauseSessionPrelock_(db: SecuritySql, token: string) {
    if (!this.ownerPauseSessionPrelockHook) throw new Error("ownerPauseSessionPrelockHook not wired")
    return this.ownerPauseSessionPrelockHook(db, token)
  }

  private ownerPauseScope_(db: SecuritySql, token: string, organizationId: string, sellerId: string, personFirst = false) {
    if (!this.ownerPauseScopeHook) throw new Error("ownerPauseScopeHook not wired")
    return this.ownerPauseScopeHook(db, token, organizationId, sellerId, personFirst)
  }

  private platformClosingRow_(db: SecuritySql, sellerId: string, lock = false) {
    if (!this.platformClosingRowHook) throw new Error("platformClosingRowHook not wired")
    return this.platformClosingRowHook(db, sellerId, lock)
  }

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  async personalPlatformStoreClosingState(token:string,organizationId:string,
    sellerId:string,context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^sel_[A-Za-z0-9_-]+$/.test(sellerId))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const owner=await this.ownerPauseScope_(db,token,organizationId,sellerId)
    if(!owner)return null
    const row=await this.platformClosingRow_(db,sellerId)
    if(row&&row.organization_id!==organizationId)throw new IdentityAccessDenied()
    const windows=await db.execute(`select
      (x.started_at is null or x.now_at <
        x.started_at + interval '240 hours') as first_window,
      (x.started_at is not null and x.now_at >=
        x.started_at + interval '240 hours' and x.now_at <
        x.started_at + interval '720 hours') as second_window
      from (select ?::timestamptz as started_at,
        clock_timestamp() as now_at) x`,[row?.deadline_started_at??null])
    if(windows.length!==1||
       typeof windows[0].first_window!=="boolean"||
       typeof windows[0].second_window!=="boolean")
      throw new IdentityAccessDenied()
    return {organization_id:organizationId,seller_id:sellerId,
      state:row?.state??"none",version:row?Number(row.version):0,
      first_appeal_open:row?.state==="notification_unverified"&&
        windows[0].first_window&&row?.final_review_request_id==null,
      final_review_open:row?.state==="notification_unverified"&&
        windows[0].second_window&&row?.final_review_request_id==null,
      final_review_requested:row?.final_review_request_id!=null,
      final_review_requested_at:row?.final_review_requested_at?
        new Date(row.final_review_requested_at).toISOString():null,
      final_review_reason:row?.final_review_reason??null,
      review_decision:row?.review_decision??null,
      review_decision_reason:row?.review_decision_reason??null,
      review_decided_at:row?.review_decided_at?
        new Date(row.review_decided_at).toISOString():null,
      reason:row?.reason??null,started_at:row?
        new Date(row.started_at).toISOString():null,
      appeal_reason:row?.appeal_reason??null,
      // Owner sees the real server-owned 10+20 clock, never a browser clock
      // used as authority. Sale denial was effective at initial Staff decision.
      mandatory_email_verified:row?.deadline_basis==="owner_delivery",
      deadline_started:!!row?.deadline_started_at,
      deadline_started_at:row?.deadline_started_at?
        new Date(row.deadline_started_at).toISOString():null,
      first_appeal_until:row?.deadline_started_at?
        new Date(new Date(row.deadline_started_at).getTime()+864000000).toISOString():null,
      final_review_until:row?.deadline_started_at?
        new Date(new Date(row.deadline_started_at).getTime()+2592000000).toISOString():null,
      deadline_basis:row?.deadline_basis??null,
      permanent_finalization_enabled:false}
  }

  async personalAppealPlatformStoreClosing(token:string,input:{
    organization_id:string;seller_id:string;request_id:string;
    expected_version:number;reason:string
  },context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !/^dapa_[a-f0-9]{32}$/.test(input.request_id)||
       input.expected_version!==1||
       typeof input.reason!=="string"||input.reason.trim()!==input.reason||
       input.reason.length<10||input.reason.length>500)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    // #307 P2: Person SHARE -> live session/security -> Seller advisory.
    // Preliminary identity is NOT Owner authority; ownerPauseScope_ rechecks
    // protected Owner, Organization, native Member/Seller and current origin
    // under the serialized Seller lock before any write.
    if(!await this.ownerPauseSessionPrelock_(db,token))
      return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))",
      [input.seller_id])
    const owner=await this.ownerPauseScope_(db,token,input.organization_id,input.seller_id)
    if(!owner)return null
    const row=await this.platformClosingRow_(db,input.seller_id,true)
    if(!row||row.organization_id!==input.organization_id)
      return {status:"conflict" as const}
    if(row.state==="appealed"){
      if(row.appeal_request_id===input.request_id&&row.appeal_reason===input.reason)
        return {status:"appealed" as const,version:2,replayed:true}
      return {status:"conflict" as const}
    }
    if(row.state!=="notification_unverified"||Number(row.version)!==1)
      return {status:"conflict" as const}
    // Existing accepted appeal replays are handled above. For a new first
    // appeal, the canonical 10-day window is enforced by the PG16 clock,
    // never by the browser. A pre-clock appeal remains allowed.
    // Compare native timestamptz values in PostgreSQL at microsecond
    // precision. 240 hours matches the existing UTC 10*24h contract;
    // converting the cutoff to JS milliseconds could shift its last instant.
    const clock=await db.execute(`select t.now_at,
      coalesce(t.now_at >= (?::timestamptz + interval '240 hours'),false)
        as first_appeal_expired
      from (select clock_timestamp() as now_at) t`,[row.deadline_started_at])
    if(clock.length!==1||
       !Number.isFinite(new Date(clock[0].now_at).getTime())||
       typeof clock[0].first_appeal_expired!=="boolean")
      throw new IdentityAccessDenied()
    if(clock[0].first_appeal_expired)
      return {status:"conflict" as const}
    const history=await db.execute(`select id from da_audit_event
      where module='dogruadres-access' and resource='store-platform-closing'
        and target_id=? and new_values->>'request_id'=?
        and deleted_at is null limit 2`,[input.seller_id,input.request_id])
    if(history.length)throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:owner.actor.person_id,actor_type:owner.actor.actor_type,
      actor_id:owner.actor.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:"organization.store_platform_closing_appealed",
      module:DOGRUADRES_AUDIT_MODULE,resource:"store-platform-closing",
      target_id:input.seller_id,
      new_values:{request_id:input.request_id,
        appeal_reason_sha256:createHash("sha256").update(input.reason).digest("hex")},
      occurred_at:new Date(clock[0].now_at)
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const changed=await db.execute(`update da_store_platform_closing
      set state='appealed',version=2,appeal_request_id=?,appeal_reason=?,
        appeal_audit_event_id=?,appealed_at=?,updated_at=clock_timestamp()
      where seller_id=? and organization_id=? and version=1
        and state='notification_unverified' returning seller_id`,
      [input.request_id,input.reason,audit.id,new Date(clock[0].now_at).toISOString(),
       input.seller_id,input.organization_id])
    if(changed.length!==1)throw new IdentityAccessDenied()
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      select 'danot_'||gen_random_uuid()::text,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict (audit_event_id,person_id) do nothing`,
      [audit.id,input.organization_id])
    return {status:"appealed" as const,version:2,replayed:false}
  }

  /** A protected Owner may request independent platform review only
   * in the second (10–30 day) window when no first appeal was filed.
   * This is a durable pending request, NOT a Staff decision or finalizer.
   */
  async personalRequestPlatformStoreClosingFinalReview(token:string,input:{
    organization_id:string;seller_id:string;request_id:string;
    expected_version:number;reason:string
  },context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !/^dasfr_[a-f0-9]{32}$/.test(input.request_id)||
       input.expected_version!==1||
       typeof input.reason!=="string"||input.reason.trim()!==input.reason||
       input.reason.length<10||input.reason.length>500)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    // #307 P2: Person SHARE -> live session/security -> Seller advisory.
    // Preliminary identity is NOT Owner authority; ownerPauseScope_ rechecks
    // protected Owner, Organization, native Member/Seller and current origin
    // under the serialized Seller lock before any write.
    if(!await this.ownerPauseSessionPrelock_(db,token))
      return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))",
      [input.seller_id])
    const owner=await this.ownerPauseScope_(db,token,input.organization_id,input.seller_id)
    if(!owner)return null
    const row=await this.platformClosingRow_(db,input.seller_id,true)
    if(!row||row.organization_id!==input.organization_id)
      return {status:"conflict" as const}
    // Replay is limited to the same currently authorized Owner and content.
    if(row.final_review_request_id!==null){
      if(row.final_review_request_id===input.request_id&&
         row.final_review_reason===input.reason&&
         row.final_review_requested_by_person_id===owner.actor.person_id)
        return {status:"review_requested" as const,replayed:true}
      return {status:"conflict" as const}
    }
    if(row.state!=="notification_unverified"||Number(row.version)!==1||
       row.deadline_started_at===null)
      return {status:"conflict" as const}
    const clock=await db.execute(`select x.now_at,
      (x.now_at >= (?::timestamptz + interval '240 hours') and
       x.now_at < (?::timestamptz + interval '720 hours'))
        as second_window
      from (select clock_timestamp() as now_at) x`,
      [row.deadline_started_at,row.deadline_started_at])
    if(clock.length!==1||
       !Number.isFinite(new Date(clock[0].now_at).getTime())||
       typeof clock[0].second_window!=="boolean")
      throw new IdentityAccessDenied()
    if(!clock[0].second_window)return {status:"conflict" as const}
    const duplicate=await db.execute(`select id from da_audit_event
      where module='dogruadres-access' and resource='store-platform-closing'
        and target_id=? and new_values->>'request_id'=?
        and deleted_at is null limit 2`,
      [input.seller_id,input.request_id])
    if(duplicate.length)throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:owner.actor.person_id,actor_type:owner.actor.actor_type,
      actor_id:owner.actor.actor_id,role_context:"owner",
      organization_id:input.organization_id,
      action:"organization.store_platform_closing_final_review_requested",
      module:DOGRUADRES_AUDIT_MODULE,resource:"store-platform-closing",
      target_id:input.seller_id,
      new_values:{request_id:input.request_id,stage:"second_review",
        reason_sha256:createHash("sha256").update(input.reason).digest("hex")},
      occurred_at:new Date(clock[0].now_at)
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const changed=await db.execute(`update da_store_platform_closing
      set final_review_request_id=?,final_review_reason=?,
        final_review_audit_event_id=?,
        final_review_requested_by_person_id=?,
        -- Keep the persisted cutoff timestamp at PostgreSQL microsecond
        -- precision, not a lossy JavaScript Date millisecond conversion.
        final_review_requested_at=clock_timestamp(),
        updated_at=clock_timestamp()
      where seller_id=? and organization_id=? and version=1
        and state='notification_unverified'
        and final_review_request_id is null
      returning seller_id`,[
      input.request_id,input.reason,audit.id,owner.actor.person_id,
      input.seller_id,input.organization_id])
    if(changed.length!==1)throw new IdentityAccessDenied()
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      select 'danot_'||gen_random_uuid()::text,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict (audit_event_id,person_id) do nothing`,
      [audit.id,input.organization_id])
    return {status:"review_requested" as const,replayed:false}
  }

  /**
   * Independent Staff queue. The initiating closing Staff has NO implicit
   * review authority. A separate explicit strong platform grant is required.
   * Only verified source-backed Owner submissions are displayed.
   */
  async personalReviewablePlatformClosingAppeals(token:string,page=0,
    context:Context={}){
    if(!Number.isSafeInteger(page)||page<0||page>1000)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(db).staff(token,"store.closing.review","platform")
    if(!staff)return null
    const rows=await db.execute(`select c.seller_id,c.organization_id,
      d.name organization_name,s.name store_name,
      src.actor_person_id closing_staff_person_id
      from da_store_platform_closing c
      join da_organization d on d.id=c.organization_id
        and d.status='active' and d.deleted_at is null
      join seller s on s.id=c.seller_id and s.deleted_at is null
        and s.approved_at is not null
      join da_organization_seller_ownership o
        on o.organization_id=c.organization_id and o.seller_id=c.seller_id
        and o.revoked_at is null
      join da_audit_event src on src.id=c.source_audit_event_id
        and src.deleted_at is null and src.module='dogruadres-access'
        and src.action='organization.store_platform_closing_started'
        and src.resource='store-platform-closing'
        and src.organization_id=c.organization_id and src.target_id=c.seller_id
      where (c.appeal_request_id is not null or
             c.final_review_request_id is not null)
        and c.review_decision_request_id is null
        and src.actor_person_id<>?
      order by coalesce(c.final_review_requested_at,c.appealed_at),c.seller_id
      limit 31 offset ?`,[staff.person_id,page*30])
    if(rows.length>31)throw new IdentityAccessDenied()
    const result:Array<{
      seller_id:string;organization_id:string;organization_name:string;
      store_name:string;stage:string;source_request_id:string;request_reason:string
    }>=[]
    for(const item of rows.slice(0,30)){
      if(!(await platformApprovedSellerIds(db,item.organization_id)).includes(item.seller_id))
        throw new IdentityAccessDenied()
      const row=await this.platformClosingRow_(db,item.seller_id)
      if(!row||row.organization_id!==item.organization_id||
         row.review_decision_request_id!==null||
         (row.appeal_request_id===null&&row.final_review_request_id===null))
        throw new IdentityAccessDenied()
      result.push({
        seller_id:item.seller_id as string,
        organization_id:item.organization_id as string,
        organization_name:item.organization_name as string,
        store_name:item.store_name as string,
        stage:row.appeal_request_id!==null?"first_appeal":"second_review",
        source_request_id:(row.appeal_request_id??row.final_review_request_id) as string,
        request_reason:(row.appeal_reason??row.final_review_reason) as string
      })
    }
    // Source reads can span many statements: a Staff task may be revoked
    // while this private queue is assembled. Revalidate the same session,
    // Person and grant immediately before release, then hold the live grant
    // FOR SHARE until the read transaction commits. Concurrent revocation
    // must commit before this check (403), or wait for this read to finish.
    const fresh=await new IdentitySessions(db).staff(token,"store.closing.review","platform")
    if(!fresh||fresh.person_id!==staff.person_id||
       fresh.grant_id!==staff.grant_id)return null
    const grant=await db.execute(`select g.id from da_platform_staff_grant g
      where g.id=? and g.person_id=? and g.task='store.closing.review'
        and g.resource='platform' and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>clock_timestamp())
      for share`,[fresh.grant_id,fresh.person_id])
    if(grant.length!==1)return null
    return {candidates:result,page,has_more:rows.length>30}
  }

  /**
   * Single, reasoned review decision, NOT the irreversible finalizer.
   * Accepted requests preserve the closure sale block pending a separate
   * authorized reopening; rejected requests preserve it likewise.
   */
  async personalDecidePlatformClosingAppeal(token:string,input:{
    organization_id:string;seller_id:string;source_request_id:string;
    request_id:string;decision:"accepted"|"rejected";reason:string
  },context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !/^(dapa_|dasfr_)[a-f0-9]{32}$/.test(input.source_request_id)||
       !/^dasdr_[a-f0-9]{32}$/.test(input.request_id)||
       !["accepted","rejected"].includes(input.decision)||
       typeof input.reason!=="string"||input.reason.trim()!==input.reason||
       input.reason.length<10||input.reason.length>500)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(db).staff(token,"store.closing.review","platform")
    if(!staff)return null
    const grant=await db.execute(`select g.id from da_platform_staff_grant g
      where g.id=? and g.person_id=? and g.task='store.closing.review'
        and g.resource='platform' and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>clock_timestamp())
      for share`,[staff.grant_id,staff.person_id])
    if(grant.length!==1)return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))",
      [input.seller_id])
    const row=await this.platformClosingRow_(db,input.seller_id,true)
    if(!row||row.organization_id!==input.organization_id)
      return {status:"conflict" as const}
    // A historical closure audit is not a current Organization/Store grant.
    // Revalidate the canonical approved native Seller relationship at write.
    if(!(await platformApprovedSellerIds(db,input.organization_id)).includes(input.seller_id))
      return null
    const sourceId=row.appeal_request_id??row.final_review_request_id
    if(sourceId!==input.source_request_id||sourceId===null)
      return {status:"conflict" as const}
    const initial=await db.execute(`select actor_person_id from da_audit_event
      where id=? and action='organization.store_platform_closing_started'
        and role_context='platform_staff' and organization_id=?
        and target_id=? and deleted_at is null limit 2`,
      [row.source_audit_event_id,input.organization_id,input.seller_id])
    if(initial.length!==1||initial[0].actor_person_id===staff.person_id||
       await isCurrentProtectedOwner(db,staff.person_id,input.organization_id))
      return null
    if(row.review_decision_request_id!==null){
      if(row.review_decision_request_id===input.request_id&&
         row.review_decision===input.decision&&
         row.review_decision_reason===input.reason&&
         row.review_decided_by_person_id===staff.person_id)
        return {status:"decided" as const,replayed:true,
          decision:row.review_decision as "accepted"|"rejected"}
      return {status:"conflict" as const}
    }
    const duplicate=await db.execute(`select id from da_audit_event
      where module='dogruadres-access' and resource='store-platform-closing'
        and target_id=? and new_values->>'request_id'=?
        and deleted_at is null limit 2`,[input.seller_id,input.request_id])
    if(duplicate.length)throw new IdentityAccessDenied()
    const clock=await db.execute("select clock_timestamp() as at")
    if(clock.length!==1||
       !Number.isFinite(new Date(clock[0].at).getTime()))
      throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:staff.person_id,actor_type:staff.actor_type,
      actor_id:staff.actor_id,role_context:"platform_staff",
      organization_id:input.organization_id,
      action:"organization.store_platform_closing_review_decided",
      module:DOGRUADRES_AUDIT_MODULE,resource:"store-platform-closing",
      target_id:input.seller_id,
      new_values:{request_id:input.request_id,
        source_request_id:sourceId,decision:input.decision,
        reason_sha256:createHash("sha256").update(input.reason).digest("hex")},
      occurred_at:new Date(clock[0].at)
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const changed=await db.execute(`update da_store_platform_closing
      set review_decision_request_id=?,review_decision=?,
        review_decision_reason=?,review_decision_source_request_id=?,
        review_decision_audit_event_id=?,review_decided_by_person_id=?,
        review_decided_at=clock_timestamp(),updated_at=clock_timestamp()
      where seller_id=? and organization_id=?
        and review_decision_request_id is null
      returning seller_id`,[
      input.request_id,input.decision,input.reason,sourceId,
      audit.id,staff.person_id,input.seller_id,input.organization_id])
    if(changed.length!==1)throw new IdentityAccessDenied()
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      select 'danot_'||gen_random_uuid()::text,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict(audit_event_id,person_id) do nothing`,
      [audit.id,input.organization_id])
    return {status:"decided" as const,replayed:false,
      decision:input.decision}
  }

  // B22 product draft: Foundation-owned intent ledger, not another product
  // service. Never interpret a reserved/uncertain native outcome as retryable.
  
}
