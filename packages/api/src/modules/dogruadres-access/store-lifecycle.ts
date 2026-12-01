/// <reference lib="es2022.intl" />
import { createHash } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  
  IdentityAccessDenied,
  type SecuritySql,
} from "./identity-session"


import type { FoundationAuditInput } from "./service"
import { DOGRUADRES_AUDIT_MODULE } from "./service"

import { StoreOwnerLifecycleOperations } from "./store-owner-lifecycle"
import { StoreClosingAppealOperations } from "./store-closing-appeals"

export class StoreLifecycleOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context,
    private ownerPauseSessionPrelockHook?: (db: SecuritySql, token: string) => Promise<any>,
    private ownerPauseScopeHook?: (db: SecuritySql, token: string, organizationId: string, sellerId: string, personFirst?: boolean) => Promise<any>
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  private ownerLifecycle_(context: Context = {}) {
    return new StoreOwnerLifecycleOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox,
      context,
      this.ownerPauseSessionPrelockHook,
      this.ownerPauseScopeHook,
      (db, sellerId, lock) => this.platformClosingRow_(db, sellerId, lock)
    )
  }
  private appeals_(context: Context = {}) {
    return new StoreClosingAppealOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox,
      context,
      (db, token, orgId, sellerId, personFirst) => this.ownerLifecycle_(context).ownerPauseScope_(db, token, orgId, sellerId, personFirst),
      (db, sellerId, lock) => this.platformClosingRow_(db, sellerId, lock),
      (db, token) => this.ownerLifecycle_(context).ownerPauseSessionPrelock_(db, token)
    )
  }
  personalOwnerStorePauseState(token: string, organizationId: string, sellerId: string, context: Context = {}) {
    return this.ownerLifecycle_(context).personalOwnerStorePauseState(token, organizationId, sellerId, context)
  }
  personalOwnerStorePauseChange(token: string, input: any, context: Context = {}) {
    return this.ownerLifecycle_(context).personalOwnerStorePauseChange(token, input, context)
  }
  storeOwnerPauseAcceptingOrders(...args: Parameters<StoreOwnerLifecycleOperations["storeOwnerPauseAcceptingOrders"]>) {
    return this.ownerLifecycle_(args[1]).storeOwnerPauseAcceptingOrders(...args)
  }
  personalOwnerClosingState(token: string, organizationId: string, sellerId: string, context: Context = {}) {
    return this.ownerLifecycle_(context).personalOwnerClosingState(token, organizationId, sellerId, context)
  }
  personalOwnerClosingChange(token: string, input: any, context: Context = {}) {
    return this.ownerLifecycle_(context).personalOwnerClosingChange(token, input, context)
  }
  personalPlatformStoreClosingState(token: string, organizationId: string, sellerId: string, context: Context = {}) {
    return this.appeals_(context).personalPlatformStoreClosingState(token, organizationId, sellerId, context)
  }
  personalAppealPlatformStoreClosing(token: string, input: any, context: Context = {}) {
    return this.appeals_(context).personalAppealPlatformStoreClosing(token, input, context)
  }
  personalRequestPlatformStoreClosingFinalReview(token: string, input: any, context: Context = {}) {
    return this.appeals_(context).personalRequestPlatformStoreClosingFinalReview(token, input, context)
  }
  personalReviewablePlatformClosingAppeals(token: string, page?: number, context: Context = {}) {
    return this.appeals_(context).personalReviewablePlatformClosingAppeals(token, page, context)
  }
  personalDecidePlatformClosingAppeal(token: string, input: any, context: Context = {}) {
    return this.appeals_(context).personalDecidePlatformClosingAppeal(token, input, context)
  }

  private async platformClosingRow_(db:SecuritySql,sellerId:string,lock=false){
    const rows=await db.execute(`select c.*,
      exists(select 1 from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where e.id=c.source_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access' and e.role_context='platform_staff'
          and e.resource='store-platform-closing'
          and e.action='organization.store_platform_closing_started'
          and e.organization_id=c.organization_id and e.target_id=c.seller_id
          and e.new_values->>'request_id'=c.request_id
          and e.new_values->>'state'='notification_unverified'
          and e.new_values->>'reason_sha256'=
            encode(sha256(convert_to(c.reason,'UTF8')),'hex')) as start_proof,
      (c.appeal_audit_event_id is null or exists(
        select 1 from da_audit_event a
        join da_audit_outbox x on x.source_audit_event_id=a.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where a.id=c.appeal_audit_event_id and a.deleted_at is null
          and a.module='dogruadres-access' and a.role_context='owner'
          and a.resource='store-platform-closing'
          and a.action='organization.store_platform_closing_appealed'
          and a.organization_id=c.organization_id and a.target_id=c.seller_id
          and a.new_values->>'request_id'=c.appeal_request_id
          and a.new_values->>'appeal_reason_sha256'=
            encode(sha256(convert_to(c.appeal_reason,'UTF8')),'hex')
      )) as appeal_proof,
      (c.final_review_audit_event_id is null or exists (
        select 1 from da_audit_event a
        join da_audit_outbox x on x.source_audit_event_id=a.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where a.id=c.final_review_audit_event_id and a.deleted_at is null
          and a.module='dogruadres-access' and a.role_context='owner'
          and a.actor_person_id=c.final_review_requested_by_person_id
          and a.resource='store-platform-closing'
          and a.action='organization.store_platform_closing_final_review_requested'
          and a.organization_id=c.organization_id and a.target_id=c.seller_id
          and a.new_values->>'request_id'=c.final_review_request_id
          and a.new_values->>'stage'='second_review'
          and a.new_values->>'reason_sha256'=
            encode(sha256(convert_to(c.final_review_reason,'UTF8')),'hex')
      )) as final_review_proof,
      (c.review_decision_audit_event_id is null or exists (
        select 1 from da_audit_event a
        join da_audit_outbox x on x.source_audit_event_id=a.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where a.id=c.review_decision_audit_event_id and a.deleted_at is null
          and a.module='dogruadres-access' and a.role_context='platform_staff'
          and a.actor_person_id=c.review_decided_by_person_id
          and a.resource='store-platform-closing'
          and a.action='organization.store_platform_closing_review_decided'
          and a.organization_id=c.organization_id and a.target_id=c.seller_id
          and a.new_values->>'request_id'=c.review_decision_request_id
          and a.new_values->>'source_request_id'=c.review_decision_source_request_id
          and a.new_values->>'decision'=c.review_decision
          and a.new_values->>'reason_sha256'=
            encode(sha256(convert_to(c.review_decision_reason,'UTF8')),'hex')
      )) as review_decision_proof,
      (c.deadline_started_at is null or exists (
        select 1 from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
          and x.source_module='dogruadres-access' and x.deleted_at is null
        where e.id=c.deadline_audit_event_id and e.deleted_at is null
          and e.module='dogruadres-access' and e.organization_id=c.organization_id
          and e.target_id=c.seller_id and e.resource='store-platform-closing'
          and e.action='organization.store_platform_closing_deadline_started'
          and e.role_context=(case when c.deadline_basis='owner_delivery'
            then 'owner' else 'platform_automation' end)
          and e.new_values->>'basis'=c.deadline_basis
          and (e.new_values->>'deadline_started_at')::timestamptz=c.deadline_started_at
      )) as deadline_proof
      from da_store_platform_closing c where c.seller_id=?
      ${lock?'for update of c':''}`,[sellerId])
    if(rows.length>1||rows.some(row=>
      row.seller_id!==sellerId||row.start_proof!==true||
      row.appeal_proof!==true||row.deadline_proof!==true||
      row.final_review_proof!==true||row.review_decision_proof!==true||
      (row.review_decision_request_id===null?
        row.review_decision!==null||row.review_decision_reason!==null||
        row.review_decision_source_request_id!==null||
        row.review_decision_audit_event_id!==null||
        row.review_decided_by_person_id!==null||row.review_decided_at!==null:
        !/^dasdr_[a-f0-9]{32}$/.test(String(row.review_decision_request_id))||
        !["accepted","rejected"].includes(row.review_decision)||
        typeof row.review_decision_reason!=="string"||
        row.review_decision_reason.length<10||row.review_decision_reason.length>500||
        row.review_decision_source_request_id!==
          (row.appeal_request_id??row.final_review_request_id)||
        !Number.isFinite(new Date(row.review_decided_at).getTime()))||
      (row.final_review_request_id===null?
        row.final_review_reason!==null||
        row.final_review_audit_event_id!==null||
        row.final_review_requested_by_person_id!==null||
        row.final_review_requested_at!==null:
        !/^dasfr_[a-f0-9]{32}$/.test(String(row.final_review_request_id))||
        typeof row.final_review_reason!=="string"||
        row.final_review_reason.length<10||
        row.final_review_reason.length>500||
        !/^daprs_[A-Za-z0-9_-]+$/.test(String(row.final_review_requested_by_person_id))||
        !Number.isFinite(new Date(row.final_review_requested_at).getTime())||
        row.state!=="notification_unverified")||
      !["notification_unverified","appealed"].includes(row.state)||
      !/^dascp_[a-f0-9]{32}$/.test(String(row.request_id))||
      !Number.isFinite(new Date(row.started_at).getTime())||
      (row.state==="notification_unverified"?
        Number(row.version)!==1||row.appeal_audit_event_id!==null:
        Number(row.version)!==2||
        !/^dapa_[a-f0-9]{32}$/.test(String(row.appeal_request_id))||
        !Number.isFinite(new Date(row.appealed_at).getTime()))))
      throw new IdentityAccessDenied()
    return rows.length===1?rows[0]:null
  }

  /** Dedicated platform task; store.approve MUST NOT imply closing power. */
  async personalReviewablePlatformStoreClosings(token:string,page=0,
    context:Context={},
    target?:{organization_id:string;seller_id:string}){
    if(!Number.isSafeInteger(page)||page<0||page>1000)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(db).staff(token,"store.closing.manage","platform")
    if(!staff)return null
    // Both current audited Store Origins are valid: a new application or a
    // historically approved association. Never infer ownership from Seller
    // status alone; require the unrevoked Origin and canonical audit/outbox.
    const rows=await db.execute(`select o.organization_id,o.seller_id,
      d.name organization_name,s.name store_name,s.status store_status
      from da_organization_seller_ownership o
      join da_organization d on d.id=o.organization_id
        and d.status='active' and d.deleted_at is null
      join da_audit_event e on e.id=o.verification_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.organization_id=o.organization_id and e.target_id=o.seller_id
        and (
          (e.action='organization.store_application_created'
           and e.resource='store-application'
           and exists(select 1 from da_store_application a
             where a.id=(e.new_values->>'application_id')
               and a.organization_id=o.organization_id
               and a.seller_id=o.seller_id and a.status='created'
               and a.person_id=e.actor_person_id))
          or (e.action='organization.store_association_approved'
              and e.resource='store-association')
        )
      join seller s on s.id=o.seller_id and s.deleted_at is null
        and s.approved_at is not null and s.status in ('open','suspended')
      where o.revoked_at is null and o.verified_at is not null
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id and x.source_module='dogruadres-access'
            and x.deleted_at is null)
        ${target?'and o.organization_id=? and o.seller_id=?':''}
        and not exists(select 1 from da_store_owner_closing c
          where c.seller_id=s.id and c.state='closing')
      order by o.verified_at desc,o.id desc
      limit ${target?2:31} offset ${target?0:page*30}`,
      target?[target.organization_id,target.seller_id]:[])
    if(!Array.isArray(rows)||rows.length>(target?1:31)||
       rows.some(x=>!/^sel_[A-Za-z0-9_-]+$/.test(x.seller_id)||
         !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(x.organization_id)))
      throw new IdentityAccessDenied()
    return (target?rows:rows.slice(0,30)).map(x=>({
      organization_id:x.organization_id as string,seller_id:x.seller_id as string,
      organization_name:x.organization_name as string,
      store_name:x.store_name as string,store_status:x.store_status as string
    }))
  }

  async personalStartPlatformStoreClosing(token:string,input:{
    organization_id:string;seller_id:string;request_id:string;reason:string
  },context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id)||
       !/^sel_[A-Za-z0-9_-]+$/.test(input.seller_id)||
       !/^dascp_[a-f0-9]{32}$/.test(input.request_id)||
       typeof input.reason!=="string"||input.reason.trim()!==input.reason||
       input.reason.length<10||input.reason.length>500)
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager),sessions=new IdentitySessions(db)
    const staff=await sessions.staff(token,"store.closing.manage","platform")
    if(!staff)return null
    const grant=await db.execute(`select id from da_platform_staff_grant
      where id=? and person_id=? and task='store.closing.manage'
        and resource='platform' and revoked_at is null
        and (expires_at is null or expires_at>clock_timestamp())
      for share`,[staff.grant_id,staff.person_id])
    if(grant.length!==1)return null
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))",
      [input.seller_id])
    const targets=await this.personalReviewablePlatformStoreClosings(
      token,0,context,{organization_id:input.organization_id,seller_id:input.seller_id})
    if(!targets||targets.length!==1)return null
    const current=await this.platformClosingRow_(db,input.seller_id,true)
    if(current){
      if(current.organization_id!==input.organization_id)
        throw new IdentityAccessDenied()
      if(current.request_id===input.request_id&&current.reason===input.reason)
        return {status:current.state,version:Number(current.version),replayed:true}
      return {status:"conflict" as const}
    }
    const reasonSha=createHash("sha256").update(input.reason).digest("hex")
    const clock=await db.execute("select clock_timestamp() as now_at")
    if(clock.length!==1)throw new IdentityAccessDenied()
    const [audit]=await this.persistAuditEventsWithOutbox_([{
      actor_person_id:staff.person_id,actor_type:staff.actor_type,
      actor_id:staff.actor_id,role_context:"platform_staff",
      organization_id:input.organization_id,
      action:"organization.store_platform_closing_started",
      module:DOGRUADRES_AUDIT_MODULE,resource:"store-platform-closing",
      target_id:input.seller_id,
      new_values:{request_id:input.request_id,
        state:"notification_unverified",reason_sha256:reasonSha},
      occurred_at:new Date(clock[0].now_at)
    }],context)
    if(!audit?.id)throw new IdentityAccessDenied()
    await (context.transactionManager as {flush():Promise<void>}).flush()
    const inserted=await db.execute(`insert into da_store_platform_closing
      (seller_id,organization_id,state,version,request_id,reason,
       source_audit_event_id,started_at)
      values (?,?,'notification_unverified',1,?,?,?,?) returning seller_id`,
      [input.seller_id,input.organization_id,input.request_id,input.reason,
       audit.id,new Date(clock[0].now_at).toISOString()])
    if(inserted.length!==1)throw new IdentityAccessDenied()
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      select 'danot_'||gen_random_uuid()::text,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict (audit_event_id,person_id) do nothing`,
      [audit.id,input.organization_id])
    // Durable first-attempt queue is born with the sale-blocking decision.
    // One per current protected Owner; no e-mail is sent inside the transaction.
    await db.execute(`insert into da_store_platform_closing_email
      (seller_id,person_id,next_attempt_at)
      select ?,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict (seller_id,person_id) do nothing`,
      [input.seller_id,new Date(clock[0].now_at).toISOString(),input.organization_id])
    return {status:"notification_unverified" as const,version:1,replayed:false}
  }


  /**
   * Scheduled B22 fallback. Admin notification and 10+20 clock are one
   * atomic Foundation operation with a canonical audit/outbox. An SMTP
   * acceptance or expired lease NEVER counts as delivery proof. The initial
   * authorized Staff is the audit attribution; the deadline is explicitly
   * marked as platform automation, not a new Staff decision.
   */
  async settlePlatformClosingAdminFallback(context:Context={}){
    const db=securitySql(context.transactionManager)
    const candidates=await db.execute(`select c.seller_id,c.organization_id,
      c.source_audit_event_id
      from da_store_platform_closing c
      where c.deadline_started_at is null
        and c.started_at<=clock_timestamp()-interval '72 hours'
        and exists (
          select 1 from da_organization_membership m
          join da_person p on p.id=m.person_id and p.deleted_at is null
            and p.disabled_at is null
          where m.organization_id=c.organization_id and m.role='owner'
            and m.protected_owner=true and m.status='active'
            and m.revoked_at is null and m.deleted_at is null
        )
        and not exists (
          select 1 from da_store_platform_closing_email d
          join da_organization_membership m on m.person_id=d.person_id
            and m.organization_id=c.organization_id and m.status='active'
            and m.role='owner' and m.protected_owner=true
            and m.revoked_at is null and m.deleted_at is null
          join da_person p on p.id=m.person_id and p.deleted_at is null
            and p.disabled_at is null
          where d.seller_id=c.seller_id
            -- Only recipients of the original closure may hold its 72h
            -- fallback clock. Later Owners keep their own separate notice.
            and d.late_notice_id is null and (
            d.attempts<4 or d.lease_until is not null
            or d.last_result='inflight' or d.delivered_at is not null)
        )
        and not exists (
          select 1 from da_organization_membership m
          join da_person p on p.id=m.person_id
            and p.disabled_at is null and p.deleted_at is null
          where m.organization_id=c.organization_id and m.status='active'
            and m.role='owner' and m.protected_owner=true
            and m.revoked_at is null and m.deleted_at is null
            and exists(select 1 from da_notification_receipt n
              where n.audit_event_id=c.source_audit_event_id
                and n.person_id=m.person_id)
            and not exists(select 1 from da_store_platform_closing_email d
              where d.seller_id=c.seller_id and d.person_id=m.person_id
                and d.late_notice_id is null)
        )
      order by c.started_at,c.seller_id
      for update of c skip locked limit 5`)
    let started=0
    for(const candidate of candidates){
      const sellerId=String(candidate.seller_id)
      const organizationId=String(candidate.organization_id)
      const closure=await this.platformClosingRow_(db,sellerId,true)
      if(!closure||closure.organization_id!==organizationId||
         closure.deadline_started_at!==null||
         closure.source_audit_event_id!==candidate.source_audit_event_id)
        throw new IdentityAccessDenied()
      const recipients=await db.execute(`select distinct g.person_id
        from da_platform_staff_grant g
        join da_person p on p.id=g.person_id and p.disabled_at is null
          and p.deleted_at is null
        where g.task='store.closing.manage' and g.resource='platform'
          and g.revoked_at is null
          and (g.expires_at is null or g.expires_at>clock_timestamp())
        limit 101`)
      if(!recipients.length)continue
      if(recipients.length>100)throw new IdentityAccessDenied()
      await db.execute(`insert into da_store_platform_closing_admin_notice
        (id,seller_id,person_id)
        select 'danal_'||replace(gen_random_uuid()::text,'-',''),?,g.person_id
        from da_platform_staff_grant g
        join da_person p on p.id=g.person_id and p.disabled_at is null
          and p.deleted_at is null
        where g.task='store.closing.manage' and g.resource='platform'
          and g.revoked_at is null
          and (g.expires_at is null or g.expires_at>clock_timestamp())
        on conflict (seller_id,person_id) do nothing`,[sellerId])
      const noticed=await db.execute(`select count(*)::int as n
        from da_store_platform_closing_admin_notice n
        join da_platform_staff_grant g on g.person_id=n.person_id
          and g.task='store.closing.manage' and g.resource='platform'
          and g.revoked_at is null
          and (g.expires_at is null or g.expires_at>clock_timestamp())
        join da_person p on p.id=g.person_id and p.disabled_at is null
          and p.deleted_at is null where n.seller_id=?`,[sellerId])
      if(!Number(noticed[0]?.n))throw new IdentityAccessDenied()
      const actor=await db.execute(`select e.actor_person_id,e.actor_type,e.actor_id
        from da_audit_event e where e.id=? and e.module='dogruadres-access'
          and e.action='organization.store_platform_closing_started'
          and e.resource='store-platform-closing' and e.role_context='platform_staff'
          and e.organization_id=? and e.target_id=? and e.deleted_at is null
        limit 2`,[closure.source_audit_event_id,organizationId,sellerId])
      if(actor.length!==1)throw new IdentityAccessDenied()
      const clock=await db.execute("select clock_timestamp() as at")
      if(clock.length!==1)throw new IdentityAccessDenied()
      const at=new Date(clock[0].at).toISOString()
      const [deadlineAudit]=await this.persistAuditEventsWithOutbox_([{
        actor_person_id:actor[0].actor_person_id,
        actor_type:actor[0].actor_type,actor_id:actor[0].actor_id,
        role_context:"platform_automation",organization_id:organizationId,
        action:"organization.store_platform_closing_deadline_started",
        module:DOGRUADRES_AUDIT_MODULE,resource:"store-platform-closing",
        target_id:sellerId,
        new_values:{basis:"admin_alert",deadline_started_at:at,
          evidence:"four_scheduled_attempts_without_verified_delivery"},
        occurred_at:new Date(at)
      }],context)
      if(!deadlineAudit?.id)throw new IdentityAccessDenied()
      await (context.transactionManager as {flush():Promise<void>}).flush()
      const updated=await db.execute(`update da_store_platform_closing
        set deadline_started_at=?::timestamptz,deadline_basis='admin_alert',
          admin_alert_at=?::timestamptz,deadline_audit_event_id=?,
          updated_at=clock_timestamp()
        where seller_id=? and organization_id=? and deadline_started_at is null
        returning seller_id`,[at,at,deadlineAudit.id,sellerId,organizationId])
      if(updated.length!==1)throw new IdentityAccessDenied()
      started++
    }
    return started
  }

  /**
   * B22 mandatory Owner mail preflight (read only).
   * Resolves current protected Owner Persons against the canonical initial
   * closure audit event and its private receipts, not a caller-supplied email.
   * Actual SMTP dispatch and mailbox delivery are NOT authorized by this
   * check and may never start the 10+20-day clock.
   */
  async personalPlatformStoreClosingEmailAudience(token:string,organizationId:string,
    sellerId:string,context:Context={}){
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)||
       !/^sel_[A-Za-z0-9_-]+$/.test(sellerId))
      throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(db).staff(token,"store.closing.manage","platform")
    if(!staff)return null
    const grant=await db.execute(`select id from da_platform_staff_grant
      where id=? and person_id=? and task='store.closing.manage'
        and resource='platform' and revoked_at is null
        and (expires_at is null or expires_at>clock_timestamp())
      for share`,[staff.grant_id,staff.person_id])
    if(grant.length!==1)return null
    const closure=await this.platformClosingRow_(db,sellerId)
    if(!closure||closure.organization_id!==organizationId)return null
    const owners=await db.execute(`select m.person_id,n.id as receipt_id,
      case when map.person_id is not null then b.auth_identity_id end as auth_identity_id,
      case when map.person_id is not null then b.actor_type end as actor_type,
      case when map.person_id is not null then b.actor_id end as actor_id
      from da_organization_membership m
      join da_person p on p.id=m.person_id and p.disabled_at is null
        and p.deleted_at is null
      left join da_notification_receipt n on n.person_id=m.person_id
        and n.audit_event_id=?
      left join da_login_binding b on b.person_id=m.person_id
        and b.revoked_at is null and b.verified_at is not null
      left join da_actor_mapping map on map.person_id=m.person_id
        and map.actor_type=b.actor_type and map.actor_id=b.actor_id
        and map.deleted_at is null
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null
        and m.deleted_at is null order by m.person_id`,
      [closure.source_audit_event_id,organizationId])
    if(!Array.isArray(owners)||owners.length>100||
       owners.some(row=>typeof row.person_id!=="string"||
         (row.receipt_id!==null&&typeof row.receipt_id!=="string")))
      throw new IdentityAccessDenied()
    return owners.map(row=>({
      person_id:row.person_id as string,
      receipt_id:row.receipt_id as string|null,
      actor_type:row.actor_type as string|null,
      actor_id:row.actor_id as string|null,
      auth_identity_id:row.auth_identity_id as string|null
    }))
  }

  /** Scoped staff-only progress. The output is status metadata only; email,
   * Person ID, private reason and native auth IDs stay server-side. */
  async personalPlatformStoreClosingEmailProgress(token:string,organizationId:string,
    sellerId:string,context:Context={}){
    const audience=await this.personalPlatformStoreClosingEmailAudience(
      token,organizationId,sellerId,context)
    if(!audience)return null
    const db=securitySql(context.transactionManager)
    const closure=await this.platformClosingRow_(db,sellerId)
    if(!closure||closure.organization_id!==organizationId)return null
    const rows=await db.execute(`select d.person_id,d.attempts,d.last_result,
      d.message_id,d.last_attempt_at,d.next_attempt_at,d.delivered_at,
      d.delivery_source,d.email_link_visited_at,d.account_viewed_at
      from da_store_platform_closing_email d
      where d.seller_id=? order by d.person_id`,[sellerId])
    const byPerson=new Map(rows.map(row=>[row.person_id as string,row]))
    const unique=[...new Set(audience.map(row=>row.person_id))].sort()
    const owners=unique.map((personId,index)=>{
      const row=byPerson.get(personId)
      return {
        label:`Owner ${index+1}`,attempts:row?Number(row.attempts):0,
        // A proven SMTP 250 is independent from later link delivery.
        // The message ID itself remains private to the server.
        smtp_accepted:typeof row?.message_id==="string"&&row.message_id.length>0,
        status:row?.delivered_at?'delivered':row?.last_result??'pending',
        last_attempt_at:row?.last_attempt_at?
          new Date(row.last_attempt_at).toISOString():null,
        next_attempt_at:row&&Number(row.attempts)<4&& !row.delivered_at?
          new Date(row.next_attempt_at).toISOString():null,
        delivered_at:row?.delivered_at?
          new Date(row.delivered_at).toISOString():null,
        link_visited_at:row?.email_link_visited_at?
          new Date(row.email_link_visited_at).toISOString():null,
        account_viewed_at:row?.account_viewed_at?
          new Date(row.account_viewed_at).toISOString():null
      }
    })
    const started=closure.deadline_started_at?
      new Date(closure.deadline_started_at).toISOString():null
    // Advisory-only closure blockers for the authorized Staff view. The
    // canonical PostgreSQL clock controls the appeal-window calculation;
    // none of these flags authorizes a native Seller termination or name
    // release. Finance/legal verification is not integrated and must be
    // represented as unknown rather than inferred from absence of orders.
    const ticks=await db.execute("select clock_timestamp() as now_at")
    if(ticks.length!==1)throw new IdentityAccessDenied()
    const now=new Date(ticks[0].now_at).getTime()
    if(!Number.isFinite(now))throw new IdentityAccessDenied()
    const appealWindowElapsed=started!==null&&
      now>=new Date(started).getTime()+2592000000
    const appealReviewPending=closure.review_decision===null&&
      (closure.appeal_request_id!==null||
       closure.final_review_request_id!==null)
    return {
      owners,deadline_started_at:started,
      terminal_preflight:{
        appeal_window_elapsed:appealWindowElapsed,
        appeal_review_pending:appealReviewPending,
        appeal_accepted:closure.review_decision==="accepted",
        notification_exception_review_required:
          closure.deadline_basis==="admin_alert",
        financial_legal_clearance_verified:false,
        permanent_finalization_enabled:false
      },
      deadline_basis:closure.deadline_basis??null,
      admin_alert_at:closure.admin_alert_at?
        new Date(closure.admin_alert_at).toISOString():null,
      // No mailbox verification is inferred from SMTP acceptance.
      delivery_verified_count:owners.filter(o=>o.delivered_at!==null).length,
      delivered_evidence_available:owners.some(o=>o.delivered_at!==null)
    }
  }

  /** A deliberate authenticated Owner visit to a link from their mail.
   * Link fetches and scanner GETs must NEVER mutate the clock. A SHA-256
   * digest and exact current protected-Owner authority are both required. */
  async personalPlatformStoreClosingEmailLinkVisit(
    token:string,linkToken:string,context:Context={}
  ){
    if(!/^[a-f0-9]{64}$/.test(linkToken))throw new IdentityAccessDenied()
    const db=securitySql(context.transactionManager)
    const current=await new IdentitySessions(db).current(token,true,false)
    if(!current)return null
    const digest=createHash("sha256").update(linkToken).digest("hex")
    const choices=await db.execute(`select l.seller_id,l.person_id,c.organization_id
      from da_store_platform_closing_email_link l
      join da_store_platform_closing c on c.seller_id=l.seller_id
      where l.token_sha256=? and l.issued_at>
        clock_timestamp()-interval '30 days'
      limit 2`,[digest])
    if(choices.length!==1||choices[0].person_id!==current.person_id)
      return null
    const {seller_id:sellerId,organization_id:orgId}=choices[0]
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))",
      [sellerId])
    const owner=await this.ownerLifecycle_(context).ownerPauseScope_(db,token,orgId,sellerId)
    if(!owner||owner.actor.person_id!==current.person_id)return null
    const locks=await db.execute(`select l.seller_id,l.person_id,l.issued_at,
      d.delivered_at,c.deadline_started_at,c.reason
      from da_store_platform_closing_email_link l
      join da_store_platform_closing_email d on d.seller_id=l.seller_id
        and d.person_id=l.person_id
      join da_store_platform_closing c on c.seller_id=l.seller_id
        and c.organization_id=?
      where l.token_sha256=? and l.person_id=?
        and l.issued_at>clock_timestamp()-interval '30 days'
      for update of l,d,c`,[orgId,digest,current.person_id])
    if(locks.length!==1||locks[0].seller_id!==sellerId)return null
    // Single server-clock event; a repeated click never resets any timestamp.
    const tick=await db.execute("select clock_timestamp() as at")
    if(tick.length!==1)throw new IdentityAccessDenied()
    const at=new Date(tick[0].at).toISOString()
    await db.execute(`update da_store_platform_closing_email_link
      set visited_at=coalesce(visited_at,?::timestamptz)
      where token_sha256=? and person_id=?`,[at,digest,current.person_id])
    await db.execute(`update da_store_platform_closing_email
      set delivered_at=coalesce(delivered_at,?::timestamptz),
        delivery_source='authenticated_owner',
        email_link_visited_at=coalesce(email_link_visited_at,?::timestamptz),
        account_viewed_at=coalesce(account_viewed_at,?::timestamptz),
        last_result='delivered',claim_id=null,lease_until=null,
        updated_at=clock_timestamp()
      where seller_id=? and person_id=?`,
      [at,at,at,sellerId,current.person_id])
    // Audit and clock share the same physical Foundation transaction. A
    // repeated Owner visit must not create a second deadline audit/outbox.
    if(locks[0].deadline_started_at===null){
      const [deadlineAudit]=await this.persistAuditEventsWithOutbox_([{
        actor_person_id:owner.actor.person_id,
        actor_type:owner.actor.actor_type,actor_id:owner.actor.actor_id,
        role_context:"owner",organization_id:orgId,
        action:"organization.store_platform_closing_deadline_started",
        module:DOGRUADRES_AUDIT_MODULE,
        resource:"store-platform-closing",target_id:sellerId,
        new_values:{basis:"owner_delivery",deadline_started_at:at,
          evidence:"authenticated_owner_link"},
        occurred_at:new Date(at)
      }],context)
      if(!deadlineAudit?.id)throw new IdentityAccessDenied()
      await (context.transactionManager as {flush():Promise<void>}).flush()
      const started=await db.execute(`update da_store_platform_closing
        set deadline_started_at=?::timestamptz,deadline_basis='owner_delivery',
          deadline_audit_event_id=?,updated_at=clock_timestamp()
        where seller_id=? and organization_id=? and deadline_started_at is null
        returning seller_id`,[at,deadlineAudit.id,sellerId,orgId])
      if(started.length!==1)throw new IdentityAccessDenied()
    }
    return {viewed:true,reason:String(locks[0].reason),
      deadline_started:true}
  }

}
