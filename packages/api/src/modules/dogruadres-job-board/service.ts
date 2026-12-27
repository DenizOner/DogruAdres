import { randomUUID } from "node:crypto"
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { retryDelaySeconds, type DeliveryErrorCode, type OutboxClaim } from "../dogruadres-audit-index/delivery-policy"
import { projectJobBoardAudit } from "./audit-envelope"
import { JobApplication, JobBoardAuditEvent, JobBoardAuditOutbox, JobCandidateEmployment, JobCandidateProfile, JobCandidateProfileVersion, JobListing, JobRealPersonProof } from "./models"
import { JOB_APPLICATION_RETENTION_CLASS, JOB_BOARD_PLATFORM_SCOPE, JOB_BOARD_SOURCE, JOB_PROFILE_RETENTION_CLASS } from "./constants"
import { authorizedJobOrganizationAction, type JobPermission } from "../dogruadres-access/commerce/job/job-permission"
import type { SecuritySql } from "../dogruadres-access/sessions/identity-session"

type JobSql = { execute(sql:string,params?:unknown[]):Promise<Record<string, unknown>[]> }

export type JobActor = {
  organizationId:string; personId:string; actorType:"user"|"member"|"customer";
  actorId:string; role:"owner"|"admin"|"member"
}
export type JobCandidateActor = {personId:string;actorType:"user"|"member"|"customer";actorId:string}
export type JobModeratorActor = JobCandidateActor & {role:"platform_staff"}
export type JobEmploymentInput = {employer_name:string;position_title:string;start_date:string;end_date:string|null;description?:string|null}
export type JobProfileInput = {summary:string|null;no_prior_experience:boolean;employment_history:JobEmploymentInput[];expected_version:number}
export type JobListingInput = {
  title:string;summary:string;description:string;
  employment_type:"full_time"|"part_time"|"contract"|"temporary"|"internship";
  workplace_type:"on_site"|"hybrid"|"remote";location:string
}
const id=(p:string)=>p+"_"+randomUUID().replace(/-/g,"")
const PERSON_RE=/^daprs_[A-Za-z0-9_-]{1,80}$/
const ORG_RE=/^daorg_[A-Za-z0-9_-]{1,80}$/
const LISTING_RE=/^dajob_[A-Za-z0-9_-]{1,80}$/
const APP_RE=/^dajapp_[A-Za-z0-9_-]{1,80}$/
const text=(v:unknown,max:number)=>typeof v==="string"&&v.trim().length<=max?v.trim():""
const isoDate=(v:string)=>v+"T00:00:00.000Z"
export const isValidJobDateOnly=(value:unknown):value is string=>{
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
  const date=new Date(value+"T00:00:00.000Z")
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value
}

export class JobBoardError extends Error {
  constructor(readonly code:string){super(code);this.name="JobBoardError"}
}
const bad=()=>new JobBoardError("INVALID_INPUT")
const denied=()=>new JobBoardError("ACCESS_DENIED")
const missing=()=>new JobBoardError("NOT_FOUND")
const conflict=()=>new JobBoardError("CONFLICT")
const identityRequired=()=>new JobBoardError("REAL_PERSON_IDENTITY_REQUIRED")
const profileRequired=()=>new JobBoardError("PROFILE_INCOMPLETE")
const phoneRequired=()=>new JobBoardError("PHONE_REQUIRED")

export function validateJobListingInput(input:JobListingInput):JobListingInput {
  const title=text(input?.title,160),summary=text(input?.summary,500),description=text(input?.description,12000),location=text(input?.location,160)
  const types=["full_time","part_time","contract","temporary","internship"]
  const modes=["on_site","hybrid","remote"]
  if(!title||!summary||!description||!location||!types.includes(input?.employment_type)||!modes.includes(input?.workplace_type))throw bad()
  return {title,summary,description,location,employment_type:input.employment_type,workplace_type:input.workplace_type}
}

export default class JobBoardModuleService extends MedusaService({
  JobListing,JobApplication,JobCandidateProfile,JobCandidateProfileVersion,JobCandidateEmployment,JobRealPersonProof,JobBoardAuditEvent,JobBoardAuditOutbox,
}) {
  private db(ctx:Context):JobSql {
    const manager = ctx?.transactionManager as JobSql | undefined
    if(!manager || typeof manager.execute !== "function")throw new JobBoardError("TRANSACTION_REQUIRED")
    return manager
  }

  /** Revalidate the live Organization and exact central Access action
   * in this business transaction. The advisory locks use the same namespace
   * and order as Access permission and membership mutation operations. */
  private async assertOrganization(
    db:JobSql,actor:JobActor,organizationId:string,actions:readonly JobPermission[],
  ) {
    if(!ORG_RE.test(organizationId)||actor.organizationId!==organizationId||
      !PERSON_RE.test(actor.personId)||!actor.actorId||
      !["user","member","customer"].includes(actor.actorType)||
      !["owner","admin","member"].includes(actor.role))throw denied()
    const rows=await db.execute(
      `with organization_permission_lock as materialized (
         select pg_advisory_xact_lock(hashtext('da-permission-group'),hashtext(?))
       ), membership_permission_lock as materialized (
         select pg_advisory_xact_lock(hashtext('dogruadres-membership'),hashtext(?))
         from organization_permission_lock
       )
       select o.id,m.id as membership_id,m.role
       from membership_permission_lock
       cross join da_organization o
       join da_organization_membership m on m.organization_id=o.id and m.person_id=?
        and m.status='active' and m.revoked_at is null and m.deleted_at is null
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
       limit 2 for share of o,m`,
      [organizationId,JSON.stringify([actor.personId,organizationId]),actor.personId,organizationId],
    ) as Array<{id:string;membership_id:string;role:string}>
    if(rows.length!==1||rows[0].id!==organizationId||rows[0].role!==actor.role||!rows[0].membership_id)throw denied()
    for(const action of actions){
      const allowed=await authorizedJobOrganizationAction(
        db as unknown as SecuritySql,rows[0].membership_id,actor.personId,organizationId,actor.role,action,
      )
      if(!allowed)throw denied()
    }
  }

  private async assertCandidate(db:JobSql,personId:string) {
    if(!PERSON_RE.test(personId))throw denied()
    const rows=await db.execute("select id from da_person where id=? and disabled_at is null and deleted_at is null limit 2 for share",[personId])
    if(rows.length!==1)throw denied()
  }

  private async assertModerator(db:JobSql,moderator:JobModeratorActor) {
    if(moderator.role!=="platform_staff"||!PERSON_RE.test(moderator.personId)||!moderator.actorId||
       !["user","member","customer"].includes(moderator.actorType))throw denied()
    // The route has already checked the live session and recent strong auth.
    // Lock the exact task grant again in this transaction, so a concurrent
    // revoke/expiry cannot slip between the route decision and moderation.
    const grants=await db.execute(
      `select g.id from da_platform_staff_grant g
       join da_person p on p.id=g.person_id and p.disabled_at is null and p.deleted_at is null
       where g.person_id=? and g.task='job.moderate' and g.resource='platform'
         and g.revoked_at is null
         and (g.expires_at is null or g.expires_at>clock_timestamp())
       order by g.created_at desc,g.id desc limit 2 for share of g,p`,
      [moderator.personId],
    )
    if(grants.length!==1)throw denied()
  }


  /** Only a trusted identity-provider adapter may write this proof. */
  private async assertRealPersonIdentity(db:JobSql,personId:string) {
    const rows=await db.execute(
      `select id from da_job_real_person_proof where person_id=? and deleted_at is null
       and revoked_at is null and verified_at<=clock_timestamp() order by verified_at desc limit 1 for share`,
      [personId],
    )
    if(rows.length!==1)throw identityRequired()
  }

  /** Module-owned append-only audit source + durable relay outbox. The
   * public timeline is populated only after the central relay validates and
   * projects this source event; private change fields are never copied. */
  private async audit(db:JobSql,actor:JobCandidateActor & {role:string},organizationId:string|null,
    action:string,resource:"job_listing"|"job_application"|"job_candidate_profile",targetId:string,newValues:Record<string,unknown>) {
    const eventId=id("dajbe")
    const eventRows=await db.execute(
      `insert into da_job_board_audit_event
       (id,module,organization_id,actor_person_id,actor_type,actor_id,role_context,action,resource,target_id,occurred_at,changed_fields)
       values(?,?,?,?,?,?,?,?,?,?,clock_timestamp(),?::jsonb) returning *`,
      [eventId,JOB_BOARD_SOURCE,organizationId??JOB_BOARD_PLATFORM_SCOPE,actor.personId,actor.actorType,
        actor.actorId,actor.role,action,resource,targetId,JSON.stringify(newValues)],
    ) as Array<Record<string,unknown>>
    if(eventRows.length!==1)throw new JobBoardError("AUDIT_SOURCE_CARDINALITY")
    const envelope=projectJobBoardAudit(eventRows[0])
    const outboxRows=await db.execute(
      `insert into da_job_board_audit_outbox
       (id,source_audit_event_id,source_module,envelope_version,envelope,status)
       values(?,?,?,1,?::jsonb,'pending') returning id,source_audit_event_id`,
      [id("dajbo"),eventId,JOB_BOARD_SOURCE,JSON.stringify(envelope)],
    ) as Array<{id:string;source_audit_event_id:string}>
    if(outboxRows.length!==1||outboxRows[0].source_audit_event_id!==eventId)
      throw new JobBoardError("AUDIT_OUTBOX_CARDINALITY")
  }

  @InjectTransactionManager()
  async organizationListings(actor:JobActor,organizationId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.listings.manage"])
    return db.execute(
      `select id,title,summary,description,employment_type,workplace_type,location,status,version,
       created_at,updated_at,submitted_at,published_at,closed_at,moderation_reason
       from da_job_listing where organization_id=? and deleted_at is null order by created_at desc,id desc limit 100`,
      [organizationId],
    )
  }

  @InjectTransactionManager()
  async createListing(actor:JobActor,organizationId:string,input:JobListingInput,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.listings.manage"])
    const v=validateJobListingInput(input),listingId=id("dajob")
    await db.execute(
      `insert into da_job_listing(id,organization_id,title,summary,description,employment_type,workplace_type,location,status,version,created_by_person_id,updated_by_person_id)
       values(?,?,?,?,?,?,?,?,'draft',1,?,?)`,
      [listingId,organizationId,v.title,v.summary,v.description,v.employment_type,v.workplace_type,v.location,actor.personId,actor.personId],
    )
    await this.audit(db,actor,organizationId,"listing.created","job_listing",listingId,{status:"draft",title:v.title})
    return {id:listingId,status:"draft",version:1}
  }

  @InjectTransactionManager()
  async updateListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,input:JobListingInput,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.listings.manage"])
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const v=validateJobListingInput(input)
    const old=await db.execute("select status,version from da_job_listing where id=? and organization_id=? and deleted_at is null for update",[listingId,organizationId]) as Array<{status:string;version:number}>
    if(old.length!==1)throw missing()
    if(Number(old[0].version)!==expectedVersion)throw conflict()
    if(!["draft","rejected","published","closed"].includes(old[0].status))throw conflict()
    const next=old[0].status==="published"?"pending_review":old[0].status
    const rows=await db.execute(
      `update da_job_listing set title=?,summary=?,description=?,employment_type=?,workplace_type=?,location=?,status=?,
       submitted_at=case when ?='pending_review' then clock_timestamp() else submitted_at end,
       published_at=case when ?='pending_review' then null else published_at end,
       version=version+1,updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? returning version,status`,
      [v.title,v.summary,v.description,v.employment_type,v.workplace_type,v.location,next,next,next,
        actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{version:number;status:string}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"listing.updated","job_listing",listingId,{status:next,version:rows[0].version})
    return {id:listingId,status:rows[0].status,version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async submitListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.listings.manage"])
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const rows=await db.execute(
      `update da_job_listing set status='pending_review',submitted_at=clock_timestamp(),moderation_reason=null,closed_at=null,
       version=version+1,updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status in ('draft','rejected','closed')
       and length(btrim(title))>0 and length(btrim(summary))>0 and length(btrim(description))>0 and length(btrim(location))>0 returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"listing.submitted","job_listing",listingId,{status:"pending_review"})
    return {id:listingId,status:"pending_review",version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async closeListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.listings.manage"])
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const rows=await db.execute(
      `update da_job_listing set status='closed',closed_at=clock_timestamp(),version=version+1,
       updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status='published' returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"listing.closed","job_listing",listingId,{status:"closed"})
    return {id:listingId,status:"closed",version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async moderationQueue(moderator:JobModeratorActor,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertModerator(db,moderator)
    return db.execute(
      `select l.id,l.organization_id,o.name as organization_name,l.title,l.summary,l.description,
       l.employment_type,l.workplace_type,l.location,l.status,l.version,l.submitted_at
       from da_job_listing l join da_organization o on o.id=l.organization_id and o.status='active'
       where l.status in ('pending_review','published','suspended','closed') and l.deleted_at is null and o.deleted_at is null
       order by case l.status when 'pending_review' then 0 when 'published' then 1 when 'suspended' then 2 else 3 end,l.submitted_at asc,l.id asc limit 100`,
    )
  }

  @InjectTransactionManager()
  async moderateListing(moderator:JobModeratorActor,listingId:string,decision:"approve"|"reject"|"suspend"|"remove",
    expectedVersion:number,reason:string|null,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx)
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw denied()
    if(["reject","suspend","remove"].includes(decision)&&(!reason||reason.trim().length<5||reason.trim().length>500))throw bad()
    await this.assertModerator(db,moderator)
    const rows=await db.execute("select organization_id,status,version from da_job_listing where id=? and deleted_at is null for update",[listingId]) as Array<{organization_id:string;status:string;version:number}>
    if(rows.length!==1)throw missing()
    if(Number(rows[0].version)!==expectedVersion)throw conflict()
    const allowed:Record<string,string[]>={approve:["pending_review"],reject:["pending_review"],suspend:["published"],remove:["published","suspended","closed"]}
    if(!allowed[decision].includes(rows[0].status))throw conflict()
    const status=decision==="approve"?"published":decision==="reject"?"rejected":decision==="suspend"?"suspended":"removed"
    const updated=await db.execute(
      `update da_job_listing set status=?,published_at=case when ?='published' then clock_timestamp() else null end,
       moderated_by_person_id=?,moderated_at=clock_timestamp(),moderation_reason=?,version=version+1,updated_at=clock_timestamp()
       where id=? and version=? returning version`,
      [status,status,moderator.personId,reason?.trim()??null,listingId,expectedVersion],
    ) as Array<{version:number}>
    if(updated.length!==1)throw conflict()
    const auditAction = decision==="approve"?"listing.approved":decision==="reject"?"listing.rejected":decision==="suspend"?"listing.suspended":"listing.removed"
    await this.audit(db,{...moderator,role:"platform_staff"},rows[0].organization_id,auditAction,"job_listing",listingId,{status,reason:reason?.trim()??null})
    return {id:listingId,status,version:Number(updated[0].version)}
  }

  @InjectTransactionManager()
  async candidatePreviews(personId:string,query:string|undefined,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    const q=text(query,120)
    // Explicit allow-list: full description, internal moderation fields,
    // contacts, and applications are excluded from this preview projection.
    return db.execute(
      `select l.id,l.title,l.summary,l.employment_type,l.workplace_type,l.location,l.published_at
       from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.status='published' and l.deleted_at is null
       and (?='' or l.title ilike '%'||?||'%' or l.summary ilike '%'||?||'%' or l.location ilike '%'||?||'%')
       order by l.published_at desc,l.id desc limit 50`,
      [q,q,q,q],
    )
  }

  @InjectTransactionManager()
  async fullListing(personId:string,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId);await this.assertRealPersonIdentity(db,personId)
    if(!LISTING_RE.test(listingId))throw bad()
    const rows=await db.execute(
      `select l.id,l.title,l.summary,l.description,l.employment_type,l.workplace_type,l.location,l.published_at
       from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.id=? and l.status='published' and l.deleted_at is null
       for share of l,o`,
      [listingId],
    )
    if(rows.length!==1)throw missing()
    return rows[0]
  }

  @InjectTransactionManager()
  async candidateProfile(personId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    const profiles=await db.execute("select id,summary,no_prior_experience,profile_completed_at,version from da_job_candidate_profile where person_id=? and deleted_at is null",[personId])
    if(profiles.length>1)throw denied()
    const profile=profiles[0]??null
    if(!profile)return {profile:null,employment_history:[]}
    const employment=await db.execute(
      `select id,employer_name,position_title,start_date,end_date,description,sort_order
       from da_job_candidate_employment
       where person_id=? and profile_id=? and profile_version=? and deleted_at is null
       order by sort_order asc,start_date desc,id asc`,
      [personId,profile.id,profile.version],
    )
    return {profile,employment_history:employment}
  }

  @InjectTransactionManager()
  async saveCandidateProfile(personId:string,actor:JobCandidateActor,input:JobProfileInput,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    if(actor.personId!==personId||!Number.isSafeInteger(input.expected_version)||input.expected_version<0||input.expected_version>2147483646||
       typeof input.no_prior_experience!=="boolean"||!Array.isArray(input.employment_history)||input.employment_history.length>30)throw bad()
    const summary=input.summary===null?null:text(input.summary,2000)
    if(input.summary!==null&&!summary)throw bad()
    if(input.no_prior_experience&&input.employment_history.length!==0)throw bad()
    if(!input.no_prior_experience&&input.employment_history.length===0)throw profileRequired()
    const employment=input.employment_history.map((e,i)=>{
      const employer=text(e.employer_name,160),position=text(e.position_title,160),description=e.description==null?null:text(e.description,1000)
      if(!employer||!position||!isValidJobDateOnly(e.start_date)||
        (e.end_date!==null&&(!isValidJobDateOnly(e.end_date)||e.end_date<e.start_date)))throw bad()
      return {employer,position,start:e.start_date,end:e.end_date,description,sort:i}
    })
    const existing=await db.execute("select id,version from da_job_candidate_profile where person_id=? and deleted_at is null for update",[personId]) as Array<{id:string;version:number}>
    let profileId:string,version:number
    if(existing.length===0){
      if(input.expected_version!==0)throw conflict()
      profileId=id("dajcp")
      let rows:Array<{version:number}>
      try {
        rows=await db.execute(
          "insert into da_job_candidate_profile(id,person_id,summary,no_prior_experience,profile_completed_at,version,retention_class) values(?,?,?, ?,clock_timestamp(),1,?) returning version",
          [profileId,personId,summary,input.no_prior_experience,JOB_PROFILE_RETENTION_CLASS],
        ) as Array<{version:number}>
      } catch(error) {
        // Two first-time profile writes can race before either row exists to
        // lock. The live-Person unique index is the backstop; report its
        // expected loser as an optimistic conflict, not an infrastructure 503.
        const code=(error as {code?:unknown})?.code
        const message=String((error as {message?:unknown})?.message??error)
        if(code==="23505"||/23505|duplicate key|unique constraint/i.test(message))throw conflict()
        throw error
      }
      if(rows.length!==1||!Number.isSafeInteger(Number(rows[0].version)))throw conflict()
      version=Number(rows[0].version)
    }else{
      if(existing.length!==1||Number(existing[0].version)!==input.expected_version)throw conflict()
      profileId=existing[0].id
      const rows=await db.execute(
        "update da_job_candidate_profile set summary=?,no_prior_experience=?,profile_completed_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() where id=? and person_id=? and version=? returning version",
        [summary,input.no_prior_experience,profileId,personId,input.expected_version],
      ) as Array<{version:number}>
      if(rows.length!==1)throw conflict()
      version=Number(rows[0].version)
    }

    // Persist a new immutable Person-owned version before its employment rows.
    // Applications reference this version; later edits never rewrite a prior
    // application view or copy the profile into Organization-owned data.
    const versionRows=await db.execute(
      `insert into da_job_candidate_profile_version
        (id,profile_id,person_id,version,summary,no_prior_experience,profile_completed_at,retention_class)
       values(?,?,?,?,?,?,clock_timestamp(),?) returning id`,
      [id("dajcpv"),profileId,personId,version,summary,input.no_prior_experience,JOB_PROFILE_RETENTION_CLASS],
    ) as Array<{id:string}>
    if(versionRows.length!==1||!versionRows[0].id)throw new JobBoardError("PROFILE_VERSION_SNAPSHOT_CARDINALITY")

    for(const e of employment)await db.execute(
      `insert into da_job_candidate_employment(id,profile_id,person_id,profile_version,employer_name,position_title,start_date,end_date,description,sort_order)
       values(?,?,?,?,?,?,?::timestamptz,?::timestamptz,?,?)`,
      [id("dajce"),profileId,personId,version,e.employer,e.position,isoDate(e.start),e.end?isoDate(e.end):null,e.description,e.sort],
    )
    await this.audit(db,{...actor,role:"candidate"},null,"candidate_profile.updated","job_candidate_profile",profileId,{version})
    return {id:profileId,version,profile_completed:true}
  }

  @InjectTransactionManager()
  async apply(personId:string,actor:JobCandidateActor,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    if(actor.personId!==personId||!LISTING_RE.test(listingId))throw denied()
    await this.assertRealPersonIdentity(db,personId)
    const people=await db.execute("select mobile_phone from da_person where id=? and disabled_at is null and deleted_at is null for share",[personId]) as Array<{mobile_phone:string|null}>
    if(people.length!==1||typeof people[0].mobile_phone!=="string"||!/^\+?[0-9]{6,20}$/.test(people[0].mobile_phone))throw phoneRequired()
    const profiles=await db.execute("select id,version,no_prior_experience from da_job_candidate_profile where person_id=? and profile_completed_at is not null and deleted_at is null for share",[personId]) as Array<{id:string;version:number;no_prior_experience:boolean}>
    if(profiles.length!==1)throw profileRequired()
    const history=await db.execute("select id from da_job_candidate_employment where person_id=? and profile_id=? and deleted_at is null limit 1",[personId,profiles[0].id])
    if(!profiles[0].no_prior_experience&&history.length===0)throw profileRequired()
    const listings=await db.execute(
      `select l.id,l.organization_id from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.id=? and l.status='published' and l.deleted_at is null`,
      [listingId],
    ) as Array<{id:string;organization_id:string}>
    if(listings.length!==1)throw missing()
    const appId=id("dajapp")
    try{
      await db.execute(
        `insert into da_job_application(id,listing_id,organization_id,person_id,candidate_profile_id,status,submitted_at,profile_version_at_submission,version,retention_class)
         values(?,?,?,?,?,'submitted',clock_timestamp(),?,1,?)`,
        [appId,listingId,listings[0].organization_id,personId,profiles[0].id,profiles[0].version,JOB_APPLICATION_RETENTION_CLASS],
      )
    }catch(e){if(/23505|duplicate key|unique constraint/i.test(String((e as { message?: unknown })?.message ?? e)))throw conflict();throw e}
    await this.audit(db,{...actor,role:"candidate"},listings[0].organization_id,"application.submitted","job_application",appId,{listing_id:listingId,profile_version:profiles[0].version})
    return {id:appId,status:"submitted"}
  }

  @InjectTransactionManager()
  async organizationApplications(actor:JobActor,organizationId:string,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.applications.read"])
    if(!LISTING_RE.test(listingId))throw bad()
    return db.execute(
      `select a.id,a.listing_id,a.status,a.submitted_at,a.version,p.display_name as candidate_name,
       p.mobile_phone as candidate_phone,false as phone_verified,pv.summary as candidate_summary,
       pv.no_prior_experience,pv.version as profile_version,
       coalesce((select json_agg(json_build_object('employer_name',e.employer_name,'position_title',e.position_title,
          'start_date',e.start_date,'end_date',e.end_date,'description',e.description) order by e.sort_order,e.start_date desc)
        from da_job_candidate_employment e
        where e.person_id=a.person_id and e.profile_id=pv.profile_id
          and e.profile_version=pv.version and e.deleted_at is null),'[]'::json) as employment_history
       from da_job_application a join da_job_listing l on l.id=a.listing_id and l.organization_id=a.organization_id and l.deleted_at is null
       join da_person p on p.id=a.person_id and p.disabled_at is null and p.deleted_at is null
       join da_job_candidate_profile_version pv on pv.profile_id=a.candidate_profile_id
        and pv.person_id=a.person_id and pv.version=a.profile_version_at_submission and pv.deleted_at is null
       join da_job_candidate_profile cp on cp.id=pv.profile_id and cp.person_id=a.person_id and cp.deleted_at is null
       where a.organization_id=? and a.listing_id=? and a.deleted_at is null
       order by a.submitted_at desc,a.id desc limit 100`,
      [organizationId,listingId],
    )
  }

  @InjectTransactionManager()
  async organizationApplicationInbox(actor:JobActor,organizationId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.applications.read"])
    return db.execute(
      `select a.id,a.listing_id,l.title as listing_title,a.status,a.submitted_at,a.version,
       p.display_name as candidate_name,p.mobile_phone as candidate_phone,false as phone_verified,
       pv.summary as candidate_summary,pv.no_prior_experience,pv.version as profile_version,
       coalesce((select json_agg(json_build_object('employer_name',e.employer_name,'position_title',e.position_title,
          'start_date',e.start_date,'end_date',e.end_date,'description',e.description) order by e.sort_order,e.start_date desc)
        from da_job_candidate_employment e
        where e.person_id=a.person_id and e.profile_id=pv.profile_id
          and e.profile_version=pv.version and e.deleted_at is null),'[]'::json) as employment_history
       from da_job_application a
       join da_job_listing l on l.id=a.listing_id and l.organization_id=a.organization_id and l.deleted_at is null
       join da_person p on p.id=a.person_id and p.disabled_at is null and p.deleted_at is null
       join da_job_candidate_profile_version pv on pv.profile_id=a.candidate_profile_id
        and pv.person_id=a.person_id and pv.version=a.profile_version_at_submission and pv.deleted_at is null
       join da_job_candidate_profile cp on cp.id=pv.profile_id and cp.person_id=a.person_id and cp.deleted_at is null
       where a.organization_id=? and a.deleted_at is null
       order by a.submitted_at desc,a.id desc limit 200`,
      [organizationId],
    )
  }

  @InjectTransactionManager()
  async updateApplicationStatus(actor:JobActor,organizationId:string,applicationId:string,expectedVersion:number,
    status:"reviewing"|"accepted"|"rejected",@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId,["job.applications.read","job.applications.manage"])
    if(!APP_RE.test(applicationId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const current=await db.execute("select status,version from da_job_application where id=? and organization_id=? and deleted_at is null for update",[applicationId,organizationId]) as Array<{status:string;version:number}>
    if(current.length!==1)throw missing()
    if(Number(current[0].version)!==expectedVersion)throw conflict()
    const transitions:Record<string,string[]>={submitted:["reviewing","accepted","rejected"],reviewing:["accepted","rejected"]}
    if(!transitions[current[0].status]?.includes(status))throw conflict()
    const rows=await db.execute("update da_job_application set status=?,version=version+1,updated_at=clock_timestamp() where id=? and organization_id=? and version=? returning version",[status,applicationId,organizationId,expectedVersion]) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"application."+status,"job_application",applicationId,{status})
    return {id:applicationId,status,version:Number(rows[0].version)}
  }

  // Durable audit relay ports. These are internal service methods only; no
  // HTTP endpoint accepts or fabricates source events.
  @InjectTransactionManager()
  async claimJobBoardAuditOutbox(@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx),token=randomUUID().replace(/-/g,"")
    const rows=await db.execute(
      `with candidate as (
         select id,attempt_count as previous_attempt from da_job_board_audit_outbox
         where status='pending' and deleted_at is null
           and (next_attempt_at is null or next_attempt_at<=now())
           and (lease_expires_at is null or lease_expires_at<=now())
         order by created_at asc,id asc limit 1 for update skip locked
       )
       update da_job_board_audit_outbox o
       set attempt_count=least(o.attempt_count+1,5),lease_token=?,
         lease_expires_at=now()+interval '60 seconds',updated_at=now()
       from candidate c where o.id=c.id
       returning o.id,o.attempt_count,c.previous_attempt`,
      [token],
    ) as Array<{id:string;attempt_count:number;previous_attempt:number}>
    if(rows.length!==1)return null
    return {id:rows[0].id,leaseToken:token,attempt:Number(rows[0].attempt_count),reconcileOnly:Number(rows[0].previous_attempt)>=5} satisfies OutboxClaim
  }

  @InjectTransactionManager()
  async readClaimedJobBoardAudit(claim:OutboxClaim,@MedusaContext() ctx:Context={}) {
    const rows=await this.db(ctx).execute(
      `select o.source_audit_event_id,e.* from da_job_board_audit_outbox o
       left join da_job_board_audit_event e on e.id=o.source_audit_event_id
       where o.id=? and o.status='pending' and o.lease_token=? and o.lease_expires_at>now()`,
      [claim.id,claim.leaseToken],
    ) as Array<Record<string,unknown>>
    if(rows.length!==1)return {state:"lost" as const}
    if(!rows[0].id||rows[0].deleted_at!=null)return {state:"invalid" as const}
    return {state:"valid" as const,event:rows[0]}
  }

  @InjectTransactionManager()
  async acknowledgeJobBoardAudit(claim:OutboxClaim,@MedusaContext() ctx:Context={}) {
    const rows=await this.db(ctx).execute(
      `update da_job_board_audit_outbox set status='delivered',delivered_at=now(),
       lease_token=null,lease_expires_at=null,next_attempt_at=null,last_error_code=null,updated_at=now()
       where id=? and status='pending' and lease_token=? and lease_expires_at>now() returning id`,
      [claim.id,claim.leaseToken],
    )
    return rows.length===1
  }

  @InjectTransactionManager()
  async deferJobBoardAudit(claim:OutboxClaim,code:DeliveryErrorCode,@MedusaContext() ctx:Context={}) {
    const rows=await this.db(ctx).execute(
      `update da_job_board_audit_outbox set lease_token=null,lease_expires_at=null,
       next_attempt_at=now()+(? * interval '1 second'),last_error_code=?,updated_at=now()
       where id=? and status='pending' and lease_token=? and lease_expires_at>now() returning id`,
      [retryDelaySeconds(claim.attempt),code,claim.id,claim.leaseToken],
    )
    return rows.length===1
  }

  @InjectTransactionManager()
  async quarantineJobBoardAudit(claim:OutboxClaim,code:DeliveryErrorCode,@MedusaContext() ctx:Context={}) {
    const rows=await this.db(ctx).execute(
      `update da_job_board_audit_outbox set status='quarantined',lease_token=null,
       lease_expires_at=null,next_attempt_at=null,last_error_code=?,updated_at=now()
       where id=? and status='pending' and lease_token=? and lease_expires_at>now() returning id`,
      [code,claim.id,claim.leaseToken],
    )
    return rows.length===1
  }
}
