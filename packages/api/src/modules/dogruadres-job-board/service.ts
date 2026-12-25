import { randomUUID } from "node:crypto"
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { securitySql, type SecuritySql } from "../dogruadres-access/sessions/identity-session"
import { JobApplication, JobCandidateEmployment, JobCandidateProfile, JobListing, JobRealPersonProof } from "./models"
import { JOB_APPLICATION_RETENTION_CLASS, JOB_BOARD_SOURCE, JOB_PROFILE_RETENTION_CLASS } from "./constants"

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
const text=(v:unknown,max:number)=>typeof v==="string"?v.trim().slice(0,max):""
const isoDate=(v:string)=>v+"T00:00:00.000Z"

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
  JobListing,JobApplication,JobCandidateProfile,JobCandidateEmployment,JobRealPersonProof,
}) {
  private db(ctx:Context):SecuritySql {
    if(!ctx?.transactionManager)throw new JobBoardError("TRANSACTION_REQUIRED")
    return securitySql(ctx.transactionManager)
  }

  /** Platform approval is the canonical provisioning audit/outbox pair.
   * HR activation and Store/Seller approval are deliberately irrelevant. */
  private async assertOrganization(db:SecuritySql,actor:JobActor,organizationId:string) {
    if(!ORG_RE.test(organizationId)||actor.organizationId!==organizationId||!PERSON_RE.test(actor.personId))throw denied()
    const rows=await db.execute(
      `select o.id,m.role from da_organization o
       join da_organization_membership m on m.organization_id=o.id and m.person_id=?
        and m.status='active' and m.deleted_at is null
       where o.id=? and o.status='active' and o.deleted_at is null
       and exists(select 1 from da_audit_event e join da_security_outbox so on so.audit_event_id=e.id
         where e.organization_id=o.id and e.action in ('organization.provisioned','organization.owner_assigned')
           and e.deleted_at is null)
       limit 2`,
      [actor.personId,organizationId],
    ) as Array<{id:string;role:string}>
    if(rows.length!==1||rows[0].id!==organizationId||rows[0].role!==actor.role)throw denied()
  }

  private async assertCandidate(db:SecuritySql,personId:string) {
    if(!PERSON_RE.test(personId))throw denied()
    const rows=await db.execute("select id from da_person where id=? and disabled_at is null and deleted_at is null limit 2",[personId])
    if(rows.length!==1)throw denied()
  }

  /** Only a trusted identity-provider adapter may write this proof. */
  private async assertRealPersonIdentity(db:SecuritySql,personId:string) {
    const rows=await db.execute(
      `select id from da_job_real_person_proof where person_id=? and deleted_at is null
       and revoked_at is null and verified_at<=clock_timestamp() order by verified_at desc limit 1`,
      [personId],
    )
    if(rows.length!==1)throw identityRequired()
  }

  /** Append-only source event + central audit outbox in the same transaction. */
  private async audit(db:SecuritySql,actor:JobCandidateActor & {role:string},organizationId:string|null,
    action:string,resource:string,targetId:string,newValues:Record<string,unknown>) {
    const eventId=id("daa")
    await db.execute(
      `insert into da_audit_event
       (id,actor_person_id,actor_type,actor_id,role_context,organization_id,action,module,resource,target_id,new_values,occurred_at)
       values (?,?,?,?,?,?,?,?,?,?,?::jsonb,clock_timestamp())`,
      [eventId,actor.personId,actor.actorType,actor.actorId,actor.role,organizationId,action,
        JOB_BOARD_SOURCE,resource,targetId,JSON.stringify(newValues)],
    )
    await db.execute(
      "insert into da_security_outbox(id,audit_event_id,created_at) values (?,?,clock_timestamp())",
      [id("security"),eventId],
    )
  }

  @InjectTransactionManager()
  async organizationListings(actor:JobActor,organizationId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    return db.execute(
      `select id,title,summary,description,employment_type,workplace_type,location,status,version,
       created_at,updated_at,submitted_at,published_at,closed_at,moderation_reason
       from da_job_listing where organization_id=? and deleted_at is null order by created_at desc,id desc limit 100`,
      [organizationId],
    )
  }

  @InjectTransactionManager()
  async createListing(actor:JobActor,organizationId:string,input:JobListingInput,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    const v=validateJobListingInput(input),listingId=id("dajob")
    await db.execute(
      `insert into da_job_listing(id,organization_id,title,summary,description,employment_type,workplace_type,location,status,version,created_by_person_id,updated_by_person_id)
       values(?,?,?,?,?,?,?,?,'draft',1,?,?)`,
      [listingId,organizationId,v.title,v.summary,v.description,v.employment_type,v.workplace_type,v.location,actor.personId,actor.personId],
    )
    await this.audit(db,actor,organizationId,"job.listing_created","listing",listingId,{status:"draft",title:v.title})
    return {id:listingId,status:"draft",version:1}
  }

  @InjectTransactionManager()
  async updateListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,input:JobListingInput,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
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
    await this.audit(db,actor,organizationId,"job.listing_updated","listing",listingId,{status:next,version:rows[0].version})
    return {id:listingId,status:rows[0].status,version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async submitListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const rows=await db.execute(
      `update da_job_listing set status='pending_review',submitted_at=clock_timestamp(),moderation_reason=null,
       version=version+1,updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status in ('draft','rejected','closed')
       and length(btrim(title))>0 and length(btrim(summary))>0 and length(btrim(description))>0 and length(btrim(location))>0 returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"job.listing_submitted","listing",listingId,{status:"pending_review"})
    return {id:listingId,status:"pending_review",version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async closeListing(actor:JobActor,organizationId:string,listingId:string,expectedVersion:number,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    if(!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const rows=await db.execute(
      `update da_job_listing set status='closed',closed_at=clock_timestamp(),version=version+1,
       updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status='published' returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"job.listing_closed","listing",listingId,{status:"closed"})
    return {id:listingId,status:"closed",version:Number(rows[0].version)}
  }

  @InjectTransactionManager()
  async moderationQueue(moderator:JobModeratorActor,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);if(!PERSON_RE.test(moderator.personId))throw denied()
    return db.execute(
      `select l.id,l.organization_id,o.name as organization_name,l.title,l.summary,l.description,
       l.employment_type,l.workplace_type,l.location,l.status,l.version,l.submitted_at
       from da_job_listing l join da_organization o on o.id=l.organization_id and o.status='active'
       where l.status in ('pending_review','published','suspended') and l.deleted_at is null and o.deleted_at is null
       order by case l.status when 'pending_review' then 0 when 'published' then 1 else 2 end,l.submitted_at asc,l.id asc limit 100`,
    )
  }

  @InjectTransactionManager()
  async moderateListing(moderator:JobModeratorActor,listingId:string,decision:"approve"|"reject"|"suspend"|"remove",
    expectedVersion:number,reason:string|null,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx)
    if(!PERSON_RE.test(moderator.personId)||!LISTING_RE.test(listingId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    if(["reject","suspend","remove"].includes(decision)&&(!reason||reason.trim().length<5||reason.trim().length>500))throw bad()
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
    await this.audit(db,{...moderator,role:"platform_staff"},rows[0].organization_id,"job.listing_"+decision,"listing",listingId,{status,reason:reason?.trim()??null})
    return {id:listingId,status,version:Number(updated[0].version)}
  }

  @InjectTransactionManager()
  async candidatePreviews(personId:string,query:string|undefined,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    const q=text(query,120)
    // Explicit allow-list: full description, internal moderation fields,
    // contacts, and applications are excluded from this preview projection.
    return db.execute(
      `select id,title,summary,employment_type,workplace_type,location,published_at
       from da_job_listing where status='published' and deleted_at is null
       and (?='' or title ilike '%'||?||'%' or summary ilike '%'||?||'%' or location ilike '%'||?||'%')
       order by published_at desc,id desc limit 50`,
      [q,q,q,q],
    )
  }

  @InjectTransactionManager()
  async fullListing(personId:string,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId);await this.assertRealPersonIdentity(db,personId)
    if(!LISTING_RE.test(listingId))throw bad()
    const rows=await db.execute(
      "select id,title,summary,description,employment_type,workplace_type,location,published_at from da_job_listing where id=? and status='published' and deleted_at is null",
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
       from da_job_candidate_employment where person_id=? and profile_id=? and deleted_at is null
       order by sort_order asc,start_date desc,id asc`,
      [personId,profile.id],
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
      if(!employer||!position||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(e.start_date)||
        (e.end_date!==null&&(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(e.end_date)||e.end_date<e.start_date)))throw bad()
      return {employer,position,start:e.start_date,end:e.end_date,description,sort:i}
    })
    const existing=await db.execute("select id,version from da_job_candidate_profile where person_id=? and deleted_at is null for update",[personId]) as Array<{id:string;version:number}>
    let profileId:string,version:number
    if(existing.length===0){
      if(input.expected_version!==0)throw conflict()
      profileId=id("dajcp")
      const rows=await db.execute(
        "insert into da_job_candidate_profile(id,person_id,summary,no_prior_experience,profile_completed_at,version,retention_class) values(?,?,?, ?,clock_timestamp(),1,?) returning version",
        [profileId,personId,summary,input.no_prior_experience,JOB_PROFILE_RETENTION_CLASS],
      ) as Array<{version:number}>
      version=Number(rows[0]?.version??0)
    }else{
      if(existing.length!==1||Number(existing[0].version)!==input.expected_version)throw conflict()
      profileId=existing[0].id
      const rows=await db.execute(
        "update da_job_candidate_profile set summary=?,no_prior_experience=?,profile_completed_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() where id=? and person_id=? and version=? returning version",
        [summary,input.no_prior_experience,profileId,personId,input.expected_version],
      ) as Array<{version:number}>
      if(rows.length!==1)throw conflict()
      version=Number(rows[0].version)
      await db.execute("update da_job_candidate_employment set deleted_at=clock_timestamp(),updated_at=clock_timestamp() where profile_id=? and person_id=? and deleted_at is null",[profileId,personId])
    }
    for(const e of employment)await db.execute(
      `insert into da_job_candidate_employment(id,profile_id,person_id,employer_name,position_title,start_date,end_date,description,sort_order)
       values(?,?,?,?,?,?::date,?::date,?,?)`,
      [id("dajce"),profileId,personId,e.employer,e.position,isoDate(e.start),e.end?isoDate(e.end):null,e.description,e.sort],
    )
    await this.audit(db,{...actor,role:"candidate"},null,"job.candidate_profile_updated","candidate-profile",profileId,{version})
    return {id:profileId,version,profile_completed:true}
  }

  @InjectTransactionManager()
  async apply(personId:string,actor:JobCandidateActor,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertCandidate(db,personId)
    if(actor.personId!==personId||!LISTING_RE.test(listingId))throw denied()
    await this.assertRealPersonIdentity(db,personId)
    const people=await db.execute("select mobile_phone from da_person where id=? and disabled_at is null and deleted_at is null",[personId]) as Array<{mobile_phone:string|null}>
    if(people.length!==1||typeof people[0].mobile_phone!=="string"||!/^\+?[0-9]{6,20}$/.test(people[0].mobile_phone))throw phoneRequired()
    const profiles=await db.execute("select id,version,no_prior_experience from da_job_candidate_profile where person_id=? and profile_completed_at is not null and deleted_at is null",[personId]) as Array<{id:string;version:number;no_prior_experience:boolean}>
    if(profiles.length!==1)throw profileRequired()
    const history=await db.execute("select id from da_job_candidate_employment where person_id=? and profile_id=? and deleted_at is null limit 1",[personId,profiles[0].id])
    if(!profiles[0].no_prior_experience&&history.length===0)throw profileRequired()
    const listings=await db.execute("select id,organization_id from da_job_listing where id=? and status='published' and deleted_at is null",[listingId]) as Array<{id:string;organization_id:string}>
    if(listings.length!==1)throw missing()
    const appId=id("dajapp")
    try{
      await db.execute(
        `insert into da_job_application(id,listing_id,organization_id,person_id,status,submitted_at,profile_version_at_submission,version,retention_class)
         values(?,?,?,?,'submitted',clock_timestamp(),?,1,?)`,
        [appId,listingId,listings[0].organization_id,personId,profiles[0].version,JOB_APPLICATION_RETENTION_CLASS],
      )
    }catch(e){if(/23505|duplicate key|unique constraint/i.test(String((e as any)?.message??e)))throw conflict();throw e}
    await this.audit(db,{...actor,role:"candidate"},listings[0].organization_id,"job.application_submitted","application",appId,{listing_id:listingId,profile_version:profiles[0].version})
    return {id:appId,status:"submitted"}
  }

  @InjectTransactionManager()
  async organizationApplications(actor:JobActor,organizationId:string,listingId:string,@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    if(!LISTING_RE.test(listingId))throw bad()
    return db.execute(
      `select a.id,a.listing_id,a.status,a.submitted_at,a.version,p.display_name as candidate_name,
       p.mobile_phone as candidate_phone,cp.summary as candidate_summary,cp.no_prior_experience,cp.version as profile_version,
       coalesce((select json_agg(json_build_object('employer_name',e.employer_name,'position_title',e.position_title,
          'start_date',e.start_date,'end_date',e.end_date,'description',e.description) order by e.sort_order,e.start_date desc)
        from da_job_candidate_employment e where e.person_id=a.person_id and e.profile_id=cp.id and e.deleted_at is null),'[]'::json) as employment_history
       from da_job_application a join da_job_listing l on l.id=a.listing_id and l.organization_id=a.organization_id and l.deleted_at is null
       join da_person p on p.id=a.person_id and p.disabled_at is null and p.deleted_at is null
       join da_job_candidate_profile cp on cp.person_id=a.person_id and cp.deleted_at is null
       where a.organization_id=? and a.listing_id=? and a.deleted_at is null
       order by a.submitted_at desc,a.id desc limit 100`,
      [organizationId,listingId],
    )
  }

  @InjectTransactionManager()
  async updateApplicationStatus(actor:JobActor,organizationId:string,applicationId:string,expectedVersion:number,
    status:"reviewing"|"accepted"|"rejected",@MedusaContext() ctx:Context={}) {
    const db=this.db(ctx);await this.assertOrganization(db,actor,organizationId)
    if(!APP_RE.test(applicationId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw bad()
    const current=await db.execute("select status,version from da_job_application where id=? and organization_id=? and deleted_at is null for update",[applicationId,organizationId]) as Array<{status:string;version:number}>
    if(current.length!==1)throw missing()
    if(Number(current[0].version)!==expectedVersion)throw conflict()
    const transitions:Record<string,string[]>={submitted:["reviewing","accepted","rejected"],reviewing:["accepted","rejected"]}
    if(!transitions[current[0].status]?.includes(status))throw conflict()
    const rows=await db.execute("update da_job_application set status=?,version=version+1,updated_at=clock_timestamp() where id=? and organization_id=? and version=? returning version",[status,applicationId,organizationId,expectedVersion]) as Array<{version:number}>
    if(rows.length!==1)throw conflict()
    await this.audit(db,actor,organizationId,"job.application_"+status,"application",applicationId,{status})
    return {id:applicationId,status,version:Number(rows[0].version)}
  }
}
