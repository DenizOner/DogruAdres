import { randomBytes, randomUUID } from "node:crypto"
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
type JobBoardSql = { execute(sql:string,parameters?:unknown[]):Promise<any[]> }
function jobBoardSql(manager:unknown):JobBoardSql {
  if(!manager||typeof manager!=="object"||!("execute" in manager)||typeof manager.execute!=="function")throw new JobBoardError("ACCESS_DENIED")
  const execute=manager.execute.bind(manager)
  return {execute:async(sql,parameters)=>{
    const rows=await execute(sql,parameters)
    if(!Array.isArray(rows))throw new JobBoardError("ACCESS_DENIED")
    return rows
  }}
}
import {
  JobApplication, JobAuditEvent, JobAuditOutbox, JobCandidateEmployment,
  JobCandidateProfile, JobListing, JobRealPersonProof,
} from "./models"
import { JOB_APPLICATION_RETENTION_CLASS, JOB_BOARD_SOURCE, JOB_PROFILE_RETENTION_CLASS } from "./constants"
import { retryDelaySeconds, type DeliveryErrorCode, type OutboxClaim } from "../dogruadres-audit-index/delivery-policy"

export type JobActor = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}
export type JobCandidateActor = {
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
}
export type JobModeratorActor = JobCandidateActor & { role: "platform_staff" }
export type JobEmploymentInput = {
  employer_name: string
  position_title: string
  start_date: string
  end_date: string | null
  description?: string | null
}
export type JobProfileInput = {
  summary: string | null
  no_prior_experience: boolean
  employment_history: JobEmploymentInput[]
  expected_version: number
}
export type JobListingInput = {
  title: string
  summary: string
  description: string
  employment_type: "full_time" | "part_time" | "contract" | "temporary" | "internship"
  workplace_type: "on_site" | "hybrid" | "remote"
  location: string
}

const id = (prefix: string) => prefix + "_" + randomUUID().replace(/-/g, "")
const PERSON_RE = /^daprs_[A-Za-z0-9_-]{1,80}$/
const ORG_RE = /^daorg_[A-Za-z0-9_-]{1,80}$/
const LISTING_RE = /^dajob_[A-Za-z0-9_-]{1,80}$/
const APP_RE = /^dajapp_[A-Za-z0-9_-]{1,80}$/

export class JobBoardError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "JobBoardError"
  }
}
const invalid = () => new JobBoardError("INVALID_INPUT")
const denied = () => new JobBoardError("ACCESS_DENIED")
const notFound = () => new JobBoardError("NOT_FOUND")
const conflict = () => new JobBoardError("CONFLICT")
const identityRequired = () => new JobBoardError("REAL_PERSON_IDENTITY_REQUIRED")
const profileRequired = () => new JobBoardError("PROFILE_INCOMPLETE")
const phoneRequired = () => new JobBoardError("PHONE_REQUIRED")

const asText = (value: unknown, max: number) => {
  if (typeof value !== "string") return ""
  const normalized = value.trim()
  // Reject overlong values instead of silently truncating persisted content.
  return normalized.length <= max ? normalized : ""
}
const dateValue = (value: string) => value + "T00:00:00.000Z"
const validDateOnly = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(dateValue(value))
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}

export default class JobBoardModuleService extends MedusaService({
  JobListing, JobApplication, JobCandidateProfile, JobCandidateEmployment,
  JobRealPersonProof, JobAuditEvent, JobAuditOutbox,
}) {
  private db(context: Context): JobBoardSql {
    return jobBoardSql(context.transactionManager)
  }

  /**
   * An Organization is eligible only while active and backed by the canonical
   * platform-provisioning audit + its transactional outbox. Seller/store
   * approval is deliberately not used as a proxy for Organization approval.
   */
  private async assertOrganization(db: JobBoardSql, actor: JobActor, organizationId: string) {
    if (!ORG_RE.test(organizationId) || actor.organizationId !== organizationId || !PERSON_RE.test(actor.personId)) {
      throw denied()
    }
    const rows = await db.execute(
      `select o.id, m.role, m.protected_owner
       from da_organization o
       join da_person p on p.id=? and p.disabled_at is null and p.deleted_at is null
       join da_organization_membership m
         on m.organization_id=o.id and m.person_id=p.id and m.status='active' and m.revoked_at is null and m.deleted_at is null
       where o.id=? and o.status='active' and o.deleted_at is null
         and exists (
           select 1 from da_audit_event e
           join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         )
       limit 2`,
      [actor.personId, organizationId],
    ) as Array<{ id: string; role: string; protected_owner: boolean }>
    if (rows.length !== 1 || rows[0].id !== organizationId || rows[0].role !== actor.role) {
      throw denied()
    }
    // The request boundary has already passed the central Access permission
    // decision. Recheck the current Organization and membership here without
    // importing another domain module into the Job Board.
    if (rows[0].role === "owner" && rows[0].protected_owner !== true) throw denied()
    return rows[0]
  }

  private async assertCandidate(db: JobBoardSql, personId: string) {
    if (!PERSON_RE.test(personId)) throw denied()
    const rows = await db.execute(
      "select id from da_person where id=? and deleted_at is null and disabled_at is null limit 1",
      [personId],
    )
    if (rows.length !== 1) throw denied()
  }

  /** Only a future approved provider adapter may write the proof ledger. */
  private async assertRealPersonIdentity(db: JobBoardSql, personId: string) {
    const rows = await db.execute(
      `select id from da_job_real_person_proof
       where person_id=? and deleted_at is null and revoked_at is null
         and verified_at <= clock_timestamp()
       order by verified_at desc limit 1`,
      [personId],
    )
    if (rows.length !== 1) throw identityRequired()
  }

  private async audit(
    db: JobBoardSql,
    actor: JobCandidateActor & { role: string },
    organizationId: string | null,
    action: string,
    resource: string,
    targetId: string,
    changedFields: string[],
  ) {
    const eventId = id("dajev")
    const occurredAt = new Date().toISOString()
    const envelope = {
      version: 1, source_module: JOB_BOARD_SOURCE, source_event_id: eventId,
      organization_id: organizationId ?? "personal", person_id: actor.personId,
      actor_type: actor.actorType, actor_id: actor.actorId, role_context: actor.role,
      action, resource, target_id: targetId, occurred_at: occurredAt,
    }
    await db.execute(
      `insert into da_job_audit_event
       (id,organization_id,actor_person_id,actor_type,actor_id,role_context,action,resource,target_id,changed_fields,occurred_at)
       values (?,?,?,?,?,?,?,?,?,?::jsonb,?::timestamptz)`,
      [eventId, organizationId, actor.personId, actor.actorType, actor.actorId,
        actor.role, action, resource, targetId, JSON.stringify(changedFields), occurredAt],
    )
    await db.execute(
      `insert into da_job_audit_outbox
       (id,source_audit_event_id,source_module,envelope_version,envelope,status,attempt_count)
       values (?,?,?,1,?::jsonb,'pending',0)`,
      [id("dajobx"), eventId, JOB_BOARD_SOURCE, JSON.stringify(envelope)],
    )
  }

  @InjectTransactionManager()
  async organizationListings(actor: JobActor, organizationId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db, actor, organizationId)
    return await db.execute(
      `select id,title,summary,description,employment_type,workplace_type,location,status,
        version,created_at,updated_at,submitted_at,published_at,closed_at,moderation_reason
       from da_job_listing where organization_id=? and deleted_at is null
       order by created_at desc,id desc limit 100`,
      [organizationId],
    )
  }

  @InjectTransactionManager()
  async createListing(actor: JobActor, organizationId: string, input: JobListingInput, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db, actor, organizationId)
    const values = this.validateListing(input)
    const listingId = id("dajob")
    await db.execute(
      `insert into da_job_listing
       (id,organization_id,title,summary,description,employment_type,workplace_type,location,status,version,created_by_person_id,updated_by_person_id)
       values (?,?,?,?,?,?,?,?,'draft',1,?,?)`,
      [listingId, organizationId, values.title, values.summary, values.description,
        values.employment_type, values.workplace_type, values.location, actor.personId, actor.personId],
    )
    await this.audit(db, actor, organizationId, "job.listing_created", "listing", listingId,
      ["title","summary","description","employment_type","workplace_type","location","status"])
    return { id: listingId, status: "draft", version: 1 }
  }

  private validateListing(input: JobListingInput): JobListingInput {
    const title = asText(input?.title, 160)
    const summary = asText(input?.summary, 500)
    const description = asText(input?.description, 12000)
    const location = asText(input?.location, 160)
    const types = ["full_time","part_time","contract","temporary","internship"]
    const modes = ["on_site","hybrid","remote"]
    if (!title || !summary || !description || !location ||
        !types.includes(input?.employment_type) || !modes.includes(input?.workplace_type)) throw invalid()
    return { title, summary, description, location,
      employment_type: input.employment_type, workplace_type: input.workplace_type }
  }

  @InjectTransactionManager()
  async updateListing(
    actor: JobActor, organizationId: string, listingId: string,
    expectedVersion: number, input: JobListingInput, @MedusaContext() context: Context = {},
  ) {
    const db = this.db(context)
    await this.assertOrganization(db, actor, organizationId)
    if (!LISTING_RE.test(listingId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid()
    const v = this.validateListing(input)
    const old = await db.execute(
      "select status,version from da_job_listing where id=? and organization_id=? and deleted_at is null for update",
      [listingId, organizationId],
    ) as Array<{ status: string; version: number }>
    if (old.length !== 1) throw notFound()
    if (Number(old[0].version) !== expectedVersion) throw conflict()
    if (!["draft","rejected","published","closed"].includes(old[0].status)) throw conflict()
    // A published listing is hidden immediately while material edits await
    // moderation again; an edit never silently republishes.
    const nextStatus = old[0].status === "published" ? "pending_review" : old[0].status
    const updated = await db.execute(
      `update da_job_listing set title=?,summary=?,description=?,employment_type=?,workplace_type=?,location=?,
       status=?,submitted_at=case when ?='pending_review' then clock_timestamp() else submitted_at end,
       published_at=case when ?='pending_review' then null else published_at end,
       version=version+1,updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? returning version,status`,
      [v.title,v.summary,v.description,v.employment_type,v.workplace_type,v.location,
       nextStatus,nextStatus,nextStatus,actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{ version: number; status: string }>
    if (updated.length !== 1) throw conflict()
    await this.audit(db, actor, organizationId, "job.listing_updated", "listing", listingId,
      ["title","summary","description","employment_type","workplace_type","location","status"])
    return { id: listingId, status: updated[0].status, version: Number(updated[0].version) }
  }

  @InjectTransactionManager()
  async submitListing(actor: JobActor, organizationId: string, listingId: string, expectedVersion: number, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db, actor, organizationId)
    if (!LISTING_RE.test(listingId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid()
    const rows = await db.execute(
      `update da_job_listing set status='pending_review',submitted_at=clock_timestamp(),
       moderation_reason=null,version=version+1,updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status in ('draft','rejected','closed')
         and length(btrim(title))>0 and length(btrim(summary))>0 and length(btrim(description))>0
         and length(btrim(location))>0 returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{ version: number }>
    if (rows.length !== 1) throw conflict()
    await this.audit(db, actor, organizationId, "job.listing_submitted", "listing", listingId, ["status","submitted_at"])
    return { id: listingId, status: "pending_review", version: Number(rows[0].version) }
  }

  @InjectTransactionManager()
  async closeListing(actor: JobActor, organizationId: string, listingId: string, expectedVersion: number, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db, actor, organizationId)
    if (!LISTING_RE.test(listingId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid()
    const rows = await db.execute(
      `update da_job_listing set status='closed',closed_at=clock_timestamp(),version=version+1,
       updated_by_person_id=?,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? and status='published' returning version`,
      [actor.personId,listingId,organizationId,expectedVersion],
    ) as Array<{ version: number }>
    if (rows.length !== 1) throw conflict()
    await this.audit(db, actor, organizationId, "job.listing_closed", "listing", listingId, ["status","closed_at"])
    return { id: listingId, status: "closed", version: Number(rows[0].version) }
  }

  @InjectTransactionManager()
  async moderationQueue(moderator: JobModeratorActor, @MedusaContext() context: Context = {}) {
    if (!PERSON_RE.test(moderator.personId)) throw denied()
    return await this.db(context).execute(
      `select l.id,l.organization_id,o.name as organization_name,l.title,l.summary,l.description,
        l.employment_type,l.workplace_type,l.location,l.status,l.version,l.submitted_at
       from da_job_listing l join da_organization o on o.id=l.organization_id
       where l.status in ('pending_review','published','suspended','closed')
         and l.deleted_at is null and o.deleted_at is null
         and ((l.status='pending_review' and o.status='active')
           or l.status in ('published','suspended','closed'))
         and exists (
           select 1 from da_audit_event e join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         )
       order by case l.status when 'pending_review' then 0 when 'published' then 1 when 'suspended' then 2 else 3 end,
         l.submitted_at asc,l.id asc limit 100`,
    )
  }

  @InjectTransactionManager()
  async moderateListing(
    moderator: JobModeratorActor, listingId: string,
    decision: "approve" | "reject" | "suspend" | "remove",
    expectedVersion: number, reason: string | null,
    @MedusaContext() context: Context = {},
  ) {
    const db = this.db(context)
    if (!PERSON_RE.test(moderator.personId) || !LISTING_RE.test(listingId) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid()
    if (["reject","suspend","remove"].includes(decision) && (!reason || reason.trim().length < 5 || reason.trim().length > 500)) throw invalid()
    const current = await db.execute(
      `select l.id,l.organization_id,l.status,l.version,o.status as organization_status,
         exists (
           select 1 from da_audit_event e
           join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         ) as platform_approved
       from da_job_listing l
       left join da_organization o on o.id=l.organization_id
       where l.id=? and l.deleted_at is null for update of l`,
      [listingId],
    ) as Array<{id:string;organization_id:string;status:string;version:number;organization_status:string|null;platform_approved:boolean}>
    if (current.length !== 1) throw notFound()
    const row = current[0]
    if (Number(row.version) !== expectedVersion) throw conflict()
    // A moderator may only act on a listing from a canonical platform-approved
    // Organization. Approval additionally requires that the Organization is live.
    if (row.platform_approved !== true) throw denied()
    if (decision === "approve" && row.organization_status !== "active") throw denied()
    const transitions: Record<string,string[]> = {
      approve: ["pending_review"], reject: ["pending_review"],
      suspend: ["published"], remove: ["published","suspended","closed"],
    }
    if (!transitions[decision].includes(row.status)) throw conflict()
    const next = decision === "approve" ? "published" :
      decision === "reject" ? "rejected" :
      decision === "suspend" ? "suspended" : "removed"
    const rows = await db.execute(
      `update da_job_listing set status=?,published_at=case when ?='published' then clock_timestamp() else null end,
       moderated_by_person_id=?,moderated_at=clock_timestamp(),moderation_reason=?,
       version=version+1,updated_at=clock_timestamp()
       where id=? and version=? returning version`,
      [next,next,moderator.personId,reason?.trim() ?? null,listingId,expectedVersion],
    ) as Array<{version:number}>
    if (rows.length !== 1) throw conflict()
    const actor = { ...moderator, role: "platform_staff" }
    await this.audit(db, actor, row.organization_id, "job.listing_" + decision, "listing", listingId,
      ["status","moderated_by_person_id","moderated_at","moderation_reason"])
    return { id: listingId, status: next, version: Number(rows[0].version) }
  }

  @InjectTransactionManager()
  async candidatePreviews(personId: string, query: string | undefined, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertCandidate(db, personId)
    const q = asText(query, 120)
    const rows = await db.execute(
      `select l.id,l.title,l.summary,l.employment_type,l.workplace_type,l.location,l.published_at
       from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.status='published' and l.deleted_at is null
         and exists (
           select 1 from da_audit_event e join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         )
         and (?='' or l.title ilike '%'||?||'%' or l.summary ilike '%'||?||'%' or l.location ilike '%'||?||'%')
       order by l.published_at desc,l.id desc limit 50`,
      [q,q,q,q],
    )
    // Explicit allow-list: no description, contact data, Organization-private
    // moderation data, internal status reason, or application information.
    return rows
  }

  @InjectTransactionManager()
  async fullListing(personId: string, listingId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertCandidate(db, personId)
    await this.assertRealPersonIdentity(db, personId)
    if (!LISTING_RE.test(listingId)) throw invalid()
    const rows = await db.execute(
      `select l.id,l.title,l.summary,l.description,l.employment_type,l.workplace_type,l.location,l.published_at
       from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.id=? and l.status='published' and l.deleted_at is null
         and exists (
           select 1 from da_audit_event e join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         )`,
      [listingId],
    )
    if (rows.length !== 1) throw notFound()
    return rows[0]
  }

  @InjectTransactionManager()
  async candidateProfile(personId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertCandidate(db, personId)
    const profiles = await db.execute(
      "select id,summary,no_prior_experience,profile_completed_at,version from da_job_candidate_profile where person_id=? and deleted_at is null",
      [personId],
    )
    if (profiles.length > 1) throw denied()
    const profile = profiles[0] ?? null
    if (!profile) return { profile: null, employment_history: [] }
    const employment = await db.execute(
      `select id,employer_name,position_title,start_date,end_date,description,sort_order
       from da_job_candidate_employment where profile_id=? and person_id=? and deleted_at is null
       order by sort_order asc,start_date desc,id asc`,
      [profile.id,personId],
    )
    return { profile, employment_history: employment }
  }

  @InjectTransactionManager()
  async saveCandidateProfile(personId: string, actor: JobCandidateActor, input: JobProfileInput, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertCandidate(db, personId)
    if (actor.personId !== personId || !Number.isSafeInteger(input.expected_version) ||
        input.expected_version < 0 || typeof input.no_prior_experience !== "boolean" ||
        !Array.isArray(input.employment_history) || input.employment_history.length > 30) throw invalid()
    const summary = input.summary === null ? null : asText(input.summary, 2000)
    if (input.summary !== null && !summary) throw invalid()
    if (input.no_prior_experience && input.employment_history.length !== 0) throw invalid()
    if (!input.no_prior_experience && input.employment_history.length === 0) throw profileRequired()
    const parsed = input.employment_history.map((item,index) => {
      const employer = asText(item.employer_name,160)
      const position = asText(item.position_title,160)
      if (item.description != null &&
          (typeof item.description !== "string" || item.description.trim().length > 1000)) throw invalid()
      const description = item.description == null ? null : asText(item.description,1000)
      const start = item.start_date
      const end = item.end_date
      if (!employer || !position || !validDateOnly(start) ||
          (end !== null && (!validDateOnly(end) || end < start))) throw invalid()
      return { employer,position,start,end,description,sortOrder:index }
    })
    const existing = await db.execute(
      "select id,version from da_job_candidate_profile where person_id=? and deleted_at is null for update",
      [personId],
    ) as Array<{id:string;version:number}>
    let profileId: string
    let version: number
    if (existing.length === 0) {
      if (input.expected_version !== 0) throw conflict()
      profileId = id("dajcp")
      let inserted: Array<{version:number}>
      try {
        inserted = await db.execute(
          `insert into da_job_candidate_profile
           (id,person_id,summary,no_prior_experience,profile_completed_at,version,retention_class)
           values (?,?,?,?,clock_timestamp(),1,?) returning version`,
          [profileId,personId,summary,input.no_prior_experience,JOB_PROFILE_RETENTION_CLASS],
        ) as Array<{version:number}>
      } catch (error) {
        // A concurrent first writer may win the Person's unique live-profile
        // index after this transaction observed no row. Surface an optimistic
        // conflict so the caller can reload; do not leak a raw PostgreSQL error.
        const code = (error as {code?:unknown})?.code
        const message = String((error as {message?:unknown})?.message ?? error)
        if (code === "23505" || /23505|duplicate key|unique constraint/i.test(message)) throw conflict()
        throw error
      }
      if (inserted.length !== 1 || !Number.isSafeInteger(Number(inserted[0]?.version)) || Number(inserted[0].version) < 1) {
        throw conflict()
      }
      version = Number(inserted[0].version)
    } else {
      if (existing.length !== 1 || Number(existing[0].version) !== input.expected_version) throw conflict()
      profileId = existing[0].id
      const updated = await db.execute(
        `update da_job_candidate_profile set summary=?,no_prior_experience=?,
         profile_completed_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp()
         where id=? and person_id=? and version=? returning version`,
        [summary,input.no_prior_experience,profileId,personId,input.expected_version],
      ) as Array<{version:number}>
      if (updated.length !== 1) throw conflict()
      version = Number(updated[0].version)
      // Soft replace rather than irreversible deletion. #589 will own the
      // eventual retention/anonymisation lifecycle when approved and built.
      await db.execute(
        "update da_job_candidate_employment set deleted_at=clock_timestamp(),updated_at=clock_timestamp() where profile_id=? and person_id=? and deleted_at is null",
        [profileId,personId],
      )
    }
    for (const item of parsed) {
      await db.execute(
        `insert into da_job_candidate_employment
         (id,profile_id,person_id,employer_name,position_title,start_date,end_date,description,sort_order)
         values (?,?,?,?,?,?::timestamptz,?::timestamptz,?,?)`,
        [id("dajce"),profileId,personId,item.employer,item.position,dateValue(item.start),
         item.end ? dateValue(item.end) : null,item.description,item.sortOrder],
      )
    }
    await this.audit(db,{...actor,role:"candidate"},null,"job.candidate_profile_updated","candidate-profile",profileId,
      ["summary","no_prior_experience","employment_history"])
    return { id: profileId, version, profile_completed: true }
  }

  @InjectTransactionManager()
  async apply(personId: string, actor: JobCandidateActor, listingId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertCandidate(db, personId)
    if (actor.personId !== personId || !LISTING_RE.test(listingId)) throw denied()
    await this.assertRealPersonIdentity(db, personId)
    const people = await db.execute(
      "select mobile_phone from da_person where id=? and deleted_at is null and disabled_at is null",
      [personId],
    ) as Array<{mobile_phone:string|null}>
    if (people.length !== 1 || typeof people[0].mobile_phone !== "string" ||
        !/^\+?[0-9]{6,20}$/.test(people[0].mobile_phone)) throw phoneRequired()
    const profiles = await db.execute(
      `select id,version,no_prior_experience from da_job_candidate_profile
       where person_id=? and deleted_at is null and profile_completed_at is not null`,
      [personId],
    ) as Array<{id:string;version:number;no_prior_experience:boolean}>
    if (profiles.length !== 1) throw profileRequired()
    const experience = await db.execute(
      "select id from da_job_candidate_employment where profile_id=? and person_id=? and deleted_at is null limit 1",
      [profiles[0].id,personId],
    )
    if (!profiles[0].no_prior_experience && experience.length === 0) throw profileRequired()
    const listings = await db.execute(
      `select l.id,l.organization_id from da_job_listing l
       join da_organization o on o.id=l.organization_id and o.status='active' and o.deleted_at is null
       where l.id=? and l.status='published' and l.deleted_at is null
         and exists (
           select 1 from da_audit_event e join da_security_outbox so on so.audit_event_id=e.id
           where e.organization_id=o.id and e.module='dogruadres-access'
             and e.action='organization.provisioned'
             and e.role_context='platform_staff' and e.deleted_at is null
         )`,
      [listingId],
    ) as Array<{id:string;organization_id:string}>
    if (listings.length !== 1) throw notFound()
    const applicationId = id("dajapp")
    try {
      await db.execute(
        `insert into da_job_application
         (id,listing_id,organization_id,person_id,status,submitted_at,profile_version_at_submission,version,retention_class)
         values (?,?,?,?,'submitted',clock_timestamp(),?,1,?)`,
        [applicationId,listingId,listings[0].organization_id,personId,profiles[0].version,JOB_APPLICATION_RETENTION_CLASS],
      )
    } catch (error) {
      if ((error as any)?.code === "23505" || /23505|duplicate key|unique constraint/i.test(String((error as any)?.message ?? error))) throw conflict()
      throw error
    }
    await this.audit(db,{...actor,role:"candidate"},listings[0].organization_id,
      "job.application_submitted","application",applicationId,["listing_id","person_id","profile_version_at_submission"])
    return { id: applicationId, status: "submitted", submitted_at: new Date().toISOString() }
  }

  @InjectTransactionManager()
  async organizationApplications(actor: JobActor, organizationId: string, listingId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db,actor,organizationId)
    if (!LISTING_RE.test(listingId)) throw invalid()
    return await db.execute(
      `select a.id,a.listing_id,a.status,a.submitted_at,a.version,
        p.display_name as candidate_name,p.mobile_phone as candidate_phone,
        cp.summary as candidate_summary,cp.no_prior_experience,cp.version as profile_version,
        coalesce((
          select json_agg(json_build_object(
            'employer_name',e.employer_name,'position_title',e.position_title,
            'start_date',e.start_date,'end_date',e.end_date,'description',e.description
          ) order by e.sort_order,e.start_date desc)
          from da_job_candidate_employment e
          where e.person_id=a.person_id and e.profile_id=cp.id and e.deleted_at is null
        ),'[]'::json) as employment_history
       from da_job_application a
       join da_job_listing l on l.id=a.listing_id and l.organization_id=a.organization_id and l.deleted_at is null
       join da_person p on p.id=a.person_id and p.deleted_at is null and p.disabled_at is null
       join da_job_candidate_profile cp on cp.person_id=a.person_id and cp.deleted_at is null
       where a.organization_id=? and a.listing_id=? and a.deleted_at is null
       order by a.submitted_at desc,a.id desc limit 100`,
      [organizationId,listingId],
    )
  }

  @InjectTransactionManager()
  async organizationApplicationInbox(actor: JobActor, organizationId: string, @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db,actor,organizationId)
    return await db.execute(
      `select a.id,a.listing_id,l.title as listing_title,a.status,a.submitted_at,a.version,
        p.display_name as candidate_name,p.mobile_phone as candidate_phone,
        cp.summary as candidate_summary,cp.no_prior_experience,cp.version as profile_version,
        coalesce((
          select json_agg(json_build_object(
            'employer_name',e.employer_name,'position_title',e.position_title,
            'start_date',e.start_date,'end_date',e.end_date,'description',e.description
          ) order by e.sort_order,e.start_date desc)
          from da_job_candidate_employment e
          where e.person_id=a.person_id and e.profile_id=cp.id and e.deleted_at is null
        ),'[]'::json) as employment_history
       from da_job_application a
       join da_job_listing l on l.id=a.listing_id and l.organization_id=a.organization_id and l.deleted_at is null
       join da_person p on p.id=a.person_id and p.deleted_at is null and p.disabled_at is null
       join da_job_candidate_profile cp on cp.person_id=a.person_id and cp.deleted_at is null
       where a.organization_id=? and a.deleted_at is null
       order by a.submitted_at desc,a.id desc limit 200`,
      [organizationId],
    )
  }

  @InjectTransactionManager()
  async updateApplicationStatus(actor: JobActor, organizationId: string, applicationId: string, expectedVersion: number,
    status: "reviewing" | "accepted" | "rejected", @MedusaContext() context: Context = {}) {
    const db = this.db(context)
    await this.assertOrganization(db,actor,organizationId)
    if (!APP_RE.test(applicationId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid()
    const current = await db.execute(
      "select status,version from da_job_application where id=? and organization_id=? and deleted_at is null for update",
      [applicationId,organizationId],
    ) as Array<{status:string;version:number}>
    if (current.length !== 1) throw notFound()
    if (Number(current[0].version) !== expectedVersion) throw conflict()
    const allowed: Record<string,string[]> = {
      submitted:["reviewing","accepted","rejected"],
      reviewing:["accepted","rejected"],
    }
    if (!allowed[current[0].status]?.includes(status)) throw conflict()
    const updated = await db.execute(
      `update da_job_application set status=?,version=version+1,updated_at=clock_timestamp()
       where id=? and organization_id=? and version=? returning version,listing_id,person_id`,
      [status,applicationId,organizationId,expectedVersion],
    ) as Array<{version:number;listing_id:string;person_id:string}>
    if (updated.length !== 1) throw conflict()
    await this.audit(db,actor,organizationId,"job.application_" + status,"application",applicationId,["status"])
    return { id: applicationId, status, version: Number(updated[0].version) }
  }

  // Durable outbox delivery ports consumed by the shared central audit relay.
  private deliveryManager_(context: Context) {
    return this.db(context)
  }

  @InjectTransactionManager()
  async claimJobBoardAuditOutbox(@MedusaContext() context: Context = {}): Promise<OutboxClaim | null> {
    const manager = this.deliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_job_audit_outbox"
         WHERE "status"='pending' AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at"<=now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at"<=now())
         ORDER BY "created_at" ASC,"id" ASC
         LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_job_audit_outbox" o
       SET "attempt_count"=LEAST(o."attempt_count"+1,5),
           "lease_token"=?,"lease_expires_at"=now()+interval '60 seconds',"updated_at"=now()
       FROM candidate c WHERE o."id"=c."id"
       RETURNING o."id",o."attempt_count",c."previous_attempt"`,
      [token],
    ) as any[]
    if (!rows?.length) return null
    return {
      id:String(rows[0].id), leaseToken:token,
      attempt:Number(rows[0].attempt_count),
      reconcileOnly:Number(rows[0].previous_attempt)>=5,
    }
  }

  @InjectTransactionManager()
  async readClaimedJobBoardAudit(
    claim: OutboxClaim, @MedusaContext() context: Context = {},
  ): Promise<{state:"lost"|"invalid"}|{state:"valid";event:Record<string,unknown>}> {
    const rows = await this.deliveryManager_(context).execute(
      `SELECT o."source_audit_event_id",e.*
       FROM "da_job_audit_outbox" o
       LEFT JOIN "da_job_audit_event" e ON e."id"=o."source_audit_event_id"
       WHERE o."id"=? AND o."status"='pending' AND o."lease_token"=? AND o."lease_expires_at">now()`,
      [claim.id,claim.leaseToken],
    ) as any[]
    if (!rows?.length) return {state:"lost"}
    const row=rows[0]
    if (!row.id || row.deleted_at!=null) return {state:"invalid"}
    return {state:"valid",event:row}
  }

  @InjectTransactionManager()
  async acknowledgeJobBoardAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<boolean> {
    const rows = await this.deliveryManager_(context).execute(
      `UPDATE "da_job_audit_outbox"
       SET "status"='delivered',"delivered_at"=now(),"lease_token"=NULL,"lease_expires_at"=NULL,
           "next_attempt_at"=NULL,"last_error_code"=NULL,"updated_at"=now()
       WHERE "id"=? AND "status"='pending' AND "lease_token"=? AND "lease_expires_at">now()
       RETURNING "id"`,
      [claim.id,claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferJobBoardAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const rows = await this.deliveryManager_(context).execute(
      `UPDATE "da_job_audit_outbox"
       SET "lease_token"=NULL,"lease_expires_at"=NULL,
           "next_attempt_at"=now()+(?*interval '1 second'),"last_error_code"=?,"updated_at"=now()
       WHERE "id"=? AND "status"='pending' AND "lease_token"=? AND "lease_expires_at">now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt),code,claim.id,claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineJobBoardAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const rows = await this.deliveryManager_(context).execute(
      `UPDATE "da_job_audit_outbox"
       SET "status"='quarantined',"lease_token"=NULL,"lease_expires_at"=NULL,
           "next_attempt_at"=NULL,"last_error_code"=?,"updated_at"=now()
       WHERE "id"=? AND "status"='pending' AND "lease_token"=? AND "lease_expires_at">now()
       RETURNING "id"`,
      [code,claim.id,claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }

}
