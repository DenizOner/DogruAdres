import { createHash, randomUUID } from "node:crypto"
import { z } from "@medusajs/framework/zod"
import { IdentityAccessDenied, IdentitySessions, type SecuritySql } from "../../sessions/identity-session"
import { insertNotificationReceipt, queueDigestIfEligible } from "../../notifications/notification-preferences"

import { readPrivateTaxCertificate } from "../documents/private-tax-certificate-store"
import { prepareScannedTaxCertificatePreview, rescanTaxCertificateAndPreview, TAX_CERTIFICATE_PREVIEW_MAX_BYTES, TAX_CERTIFICATE_PREVIEW_RENDERER_REVISION } from "../documents/tax-certificate-safe-preview"
import { currentClamdSignatureIdentity } from "../documents/tax-certificate-scanner"

import { type OrganizationDraftCursor } from "./schemas"
import { TaxCertificateReviewUnavailable } from "./documents"

const draftId = /^daorgapp_[0-9a-f]{32}$/
const cursorTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export async function readOrganizationApplicationReviewPreview(
  db: SecuritySql, token: string, applicationId: string, overrideRoot?: string
) {
  if(typeof applicationId!=="string"||!draftId.test(applicationId))return null
  const staff=await new IdentitySessions(db).staff(token,"organization.review","platform")
  if(!staff)return null
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null

  // The current application is authorized on EVERY access, before any scanner
  // or expensive decoder work. Same lock order as owner upload and approval.
  const rows=await db.execute(
    `select applicant_person_id,status,version from da_organization_application
     where id=? for share`,[applicationId])
  if(rows.length!==1||!["submitted","in_review"].includes(rows[0].status)||
     rows[0].applicant_person_id===session.person_id)return null
  // Exclusive per-document lock prevents two simultaneous staff previews
  // repeating the same ClamAV update; this is the existing PG16 transaction.
  const docs=await db.execute(
    `select id,storage_key,internal_name,mime_type,compression,original_byte_length,
       original_sha256,stored_byte_length,version,scanned_clamav_identity,
       preview_renderer_revision,safe_preview_png,safe_preview_sha256
     from da_organization_application_document
     where application_id=? and is_current=true for update`,[applicationId])
  if(docs.length!==1)throw new TaxCertificateReviewUnavailable()
  const doc=docs[0]
  const rootDir=overrideRoot??process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  if(!rootDir)throw new TaxCertificateReviewUnavailable()

  // A positive historical scan is never authorization or a substitute for
  // verifying the exact original bytes on disk (existing SHA-256 guard).
  const original=await readPrivateTaxCertificate(rootDir,{
    storageKey:doc.storage_key,internalName:doc.internal_name,
    mimeType:doc.mime_type,compression:doc.compression,
    originalByteLength:Number(doc.original_byte_length),
    originalSha256:doc.original_sha256,
    storedByteLength:Number(doc.stored_byte_length),
  })
  const activeIdentity=await currentClamdSignatureIdentity()
  const cached=Buffer.isBuffer(doc.safe_preview_png)?doc.safe_preview_png:null
  const validCache=cached!==null&&cached.length>=64&&
    cached.length<=TAX_CERTIFICATE_PREVIEW_MAX_BYTES&&
    typeof doc.safe_preview_sha256==="string"&&
    /^[0-9a-f]{64}$/.test(doc.safe_preview_sha256)&&
    createHash("sha256").update(cached).digest("hex")===doc.safe_preview_sha256&&
    doc.preview_renderer_revision===TAX_CERTIFICATE_PREVIEW_RENDERER_REVISION
  let preview:Buffer
  if(validCache&&cached!==null&&doc.scanned_clamav_identity===activeIdentity){
    // No INSTREAM and no renderer when the exact immutable document, PNG and
    // actual loaded ClamAV engine/signature generation are unchanged.
    preview=cached
  }else{
    let scanIdentity:string
    if(validCache&&cached!==null){
      // Signature-only update: scan original and cached PNG, not the PDF
      // renderer. Missing identity or invalid verdict fails closed.
      scanIdentity=await rescanTaxCertificateAndPreview(original,cached)
      preview=cached
    }else{
      // Historical NULL evidence, a broken cache, or new renderer policy:
      // fresh scan and isolated all-page rendering are mandatory.
      const generated=await prepareScannedTaxCertificatePreview(original,doc.mime_type)
      scanIdentity=generated.scanIdentity
      preview=generated.png
    }
    if(scanIdentity!==activeIdentity)throw new TaxCertificateReviewUnavailable()
    const updated=await db.execute(
      `update da_organization_application_document
       set scanned_clamav_identity=?,preview_renderer_revision=?,
           safe_preview_png=?,safe_preview_sha256=?,
           scanned_at=clock_timestamp(),updated_at=clock_timestamp()
       where id=? and is_current=true and version=? returning id`,
      [scanIdentity,TAX_CERTIFICATE_PREVIEW_RENDERER_REVISION,
       preview,createHash("sha256").update(preview).digest("hex"),
       doc.id,doc.version])
    if(updated.length!==1)throw new TaxCertificateReviewUnavailable()
  }
  // A scan database reload during this transaction cannot silently reuse
  // the prior result. The next access will re-scan if the database changed.
  if(await currentClamdSignatureIdentity()!==activeIdentity)
    throw new TaxCertificateReviewUnavailable()
  return {content:preview,mimeType:"image/png" as const,
    applicationVersion:Number(rows[0].version),documentVersion:Number(doc.version)}
}

export type ReviewQueueTab = "active" | "processed"

/**
 * List submitted applications queue for authorized platform review staff.
 * Permitted only with active organization.review grant on platform scope.
 */
export async function listSubmittedOrganizationApplications(
  db:SecuritySql,
  token:string,
  cursor?:OrganizationDraftCursor,
  tab:ReviewQueueTab="active"
) {
  const staff=await new IdentitySessions(db).staff(token,"organization.review","platform")
  if(!staff)return null

  const statusFilter = tab === "processed"
    ? "status in ('approved','rejected','withdrawn','correction_requested')"
    : "status in ('submitted','in_review')"

  const rows=await db.execute(
    `select id,applicant_person_id,business_kind,legal_name,landline_phone,tax_identifier,requested_slug,
       declared_activities,primary_activity,status,version,duplicate_review_required,
       created_at,updated_at,
       to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_time,
       (select mime_type from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_mime,
       (select original_byte_length from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_bytes,
       (select original_sha256 from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_sha256,
       (select version from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_version
     from da_organization_application
     where ${statusFilter}
     ${cursor?"and (updated_at < ?::timestamptz or (updated_at = ?::timestamptz and id > ?))":""}
     order by updated_at desc, id asc limit 101`,
    cursor?[cursor.updatedAt,cursor.updatedAt,cursor.id]:[]
  )
  if(!Array.isArray(rows)||rows.length>101)throw new IdentityAccessDenied()
  const page=rows.slice(0,100)
  const last=page[page.length-1]
  if(rows.length>100 && (!last||!draftId.test(last.id)||
      typeof last.cursor_time!=="string"||!cursorTime.test(last.cursor_time)))
    throw new IdentityAccessDenied()
  const next_cursor=rows.length>100
    ? Buffer.from(JSON.stringify({t:last.cursor_time,id:last.id}),"utf8").toString("base64url")
    : null

  return {
    applications:page.map(r=>({
      id:r.id,
      applicant_person_id:r.applicant_person_id,
      business_kind:r.business_kind,
      legal_name:r.legal_name,
      landline_phone:r.landline_phone,
      tax_identifier:r.tax_identifier??null,
      requested_slug:r.requested_slug??null,
      declared_activities:r.declared_activities,
      primary_activity:r.primary_activity,
      status:r.status,
      version:Number(r.version),
      duplicate_review_required:Boolean(r.duplicate_review_required),
      created_at:r.created_at,
      updated_at:r.updated_at,
      has_document: r.doc_mime !== null && r.doc_mime !== undefined,
      document: (r.doc_mime !== null && r.doc_mime !== undefined) ? {
        mime_type: r.doc_mime,
        original_byte_length: Number(r.doc_bytes),
        original_sha256: r.doc_sha256,
        version: Number(r.doc_version),
      } : undefined
    })),
    next_cursor
  }
}

export const reviewApplicationPayload = z.object({
  action: z.literal("review_decision"),
  application_id: z.string().regex(/^daorgapp_[0-9a-f]{32}$/),
  expected_version: z.number().int().positive(),
  decision: z.enum(["start_review", "request_correction", "reject", "approve"]),
  notes: z.string().trim().min(2).max(1000).optional(),
}).strict()
export type ReviewApplicationPayload = z.infer<typeof reviewApplicationPayload>

/**
 * Only the authorized, already-submitted B22 application may invoke this
 * Foundation-owned provisioner. It must reuse native Organization/Owner
 * creation, current verified actor proofs, and the existing transaction.
 */
export type ApprovedApplicationProvisioner = (request:Readonly<{
  applicationId:string
  applicantPersonId:string
  legalName:string
  requestedSlug?:string|null
  taxIdentifier:string
  landlinePhone?:string|null
  reviewerPersonId:string
  reviewerActorType:string
  reviewerActorId:string
  reviewerGrantId:string
}>)=>Promise<{organizationId:string}>

/**
 * Perform an authorized review decision on a submitted application.
 * Permitted exclusively to platform review staff with 'organization.review' grant.
 * 'request_correction': requests edits from applicant with mandatory review notes.
 * 'reject': final rejection with mandatory review notes.
 * 'approve': creates da_organization and assigns applicant as protected owner in da_organization_membership.
 * Records complete audit events and security outbox entries in the Foundation transaction.
 */
export async function reviewOrganizationApplication(
  db: SecuritySql,
  token: string,
  value: unknown,
  provisionApproved?:ApprovedApplicationProvisioner
) {
  const parsed = reviewApplicationPayload.safeParse(value)
  if (!parsed.success) throw new IdentityAccessDenied()
  const input = parsed.data

  const staff = await new IdentitySessions(db).staff(token, "organization.review", "platform")
  if (!staff) return null

  await db.execute(
    `select pg_advisory_xact_lock(hashtext('da-org-draft'), hashtext(?))`,
    [input.application_id]
  )

  const rows = await db.execute(
    `select id, applicant_person_id, business_kind, legal_name, landline_phone, tax_identifier, requested_slug,
            declared_activities, primary_activity, status, version, duplicate_review_required
     from da_organization_application where id=? for update`,
    [input.application_id]
  )
  if (rows.length !== 1) return null
  const app = rows[0]

  if (!["submitted","in_review"].includes(app.status)) {
    return { conflict: true as const }
  }
  if (Number(app.version) !== input.expected_version) {
    return { conflict: true as const }
  }

  const staffSession = await new IdentitySessions(db).current(token, false, false)
  if (!staffSession) return null
  // A platform reviewer must never decide their own application.
  if (staffSession.person_id === app.applicant_person_id) return null

  if (input.decision === "start_review") {
    // This is a status transition by authorized platform staff, never an
    // automatic Organization/Owner approval.
    if(app.status!=="submitted")return {conflict:true as const}
    const updated=await db.execute(
      `update da_organization_application
       set status='in_review',reviewed_by_person_id=?,reviewed_at=clock_timestamp(),
           version=version+1,updated_at=clock_timestamp()
       where id=? and status='submitted' and version=? returning version`,
      [staffSession.person_id,input.application_id,input.expected_version]
    )
    if(updated.length!==1)return {conflict:true as const}
    const auditId="daaud_"+randomUUID()
    await db.execute(
      `insert into da_audit_event
       (id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,
        occurred_at,created_at,updated_at)
       values(?,?,?,?,'organization.application_in_review','dogruadres-access',
              'organization-application',?,clock_timestamp(),now(),now())`,
      [auditId,staffSession.person_id,staffSession.actor_type,staffSession.actor_id,input.application_id]
    )
    await db.execute(
      `insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,now())`,
      [randomUUID(),auditId]
    )
    // #800: proactive applicant notification in the decision transaction.
    await insertNotificationReceipt(db, app.applicant_person_id, auditId)
    await queueDigestIfEligible(db, {person_id: app.applicant_person_id, organization_id: null, category: "store_operations", event_action: "organization.application_in_review", audit_event_id: auditId, summary_key: "organization.application_in_review"})
    return {conflict:false as const,application_id:input.application_id,
      status:"in_review" as const,version:Number(updated[0].version)}
  }

  if (input.decision === "request_correction") {
    if (!input.notes) throw new IdentityAccessDenied()
    const updated = await db.execute(
      `update da_organization_application
       set status='correction_requested', review_notes=?, reviewed_by_person_id=?, reviewed_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       where id=? and status in ('submitted','in_review') and version=?
       returning version`,
      [input.notes, staffSession.person_id, input.application_id, input.expected_version]
    )
    if (updated.length !== 1) return { conflict: true as const }

    const auditId = "daaud_" + randomUUID()
    await db.execute(
      `insert into da_audit_event
        (id, actor_person_id, actor_type, actor_id, action, module, resource, target_id, occurred_at, created_at, updated_at)
        values (?,?,?,?,'organization.application_correction_requested','dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
      [auditId, staffSession.person_id, staffSession.actor_type, staffSession.actor_id, input.application_id]
    )
    await db.execute(
      `insert into da_security_outbox(id, audit_event_id, created_at) values(?,?,now())`,
      [randomUUID(), auditId]
    )
    // #800: proactive applicant notification in the decision transaction.
    await insertNotificationReceipt(db, app.applicant_person_id, auditId)
    await queueDigestIfEligible(db, {person_id: app.applicant_person_id, organization_id: null, category: "store_operations", event_action: "organization.application_correction_requested", audit_event_id: auditId, summary_key: "organization.application_correction_requested"})
    return {
      conflict: false as const,
      application_id: input.application_id,
      status: "correction_requested" as const,
      version: Number(updated[0].version)
    }
  }

  if (input.decision === "reject") {
    if (!input.notes) throw new IdentityAccessDenied()
    const updated = await db.execute(
      `update da_organization_application
       set status='rejected', review_notes=?, reviewed_by_person_id=?, reviewed_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       where id=? and status in ('submitted','in_review') and version=?
       returning version`,
      [input.notes, staffSession.person_id, input.application_id, input.expected_version]
    )
    if (updated.length !== 1) return { conflict: true as const }

    const auditId = "daaud_" + randomUUID()
    await db.execute(
      `insert into da_audit_event
        (id, actor_person_id, actor_type, actor_id, action, module, resource, target_id, occurred_at, created_at, updated_at)
        values (?,?,?,?,'organization.application_rejected','dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
      [auditId, staffSession.person_id, staffSession.actor_type, staffSession.actor_id, input.application_id]
    )
    await db.execute(
      `insert into da_security_outbox(id, audit_event_id, created_at) values(?,?,now())`,
      [randomUUID(), auditId]
    )
    // #800: proactive applicant notification in the decision transaction.
    await insertNotificationReceipt(db, app.applicant_person_id, auditId)
    await queueDigestIfEligible(db, {person_id: app.applicant_person_id, organization_id: null, category: "store_operations", event_action: "organization.application_rejected", audit_event_id: auditId, summary_key: "organization.application_rejected"})
    return {
      conflict: false as const,
      application_id: input.application_id,
      status: "rejected" as const,
      version: Number(updated[0].version)
    }
  }

  if (input.decision === "approve") {
    if(!provisionApproved)throw new IdentityAccessDenied()
    if(typeof app.tax_identifier!=="string"||!/^[0-9]{10,11}$/.test(app.tax_identifier)||
      typeof app.legal_name!=="string"||!app.legal_name.trim())throw new IdentityAccessDenied()

    // Submission and approval use the SAME tax-identifier lock, so two
    // reviewers cannot independently activate the same registered business.
    // A matching existing Organization remains in confidential manual review;
    // never disclose its name, owner, document, or even its existence to applicants.
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('da-org-tax-id'),hashtext(?))`,
      [app.tax_identifier]
    )
    const existing=await db.execute(
      `select id from da_organization where tax_identifier=?
       and status='active' and deleted_at is null limit 1`,
      [app.tax_identifier]
    )
    if(existing.length)return {conflict:true as const}

    // The callback MUST revalidate the intact current private document and
    // the applicant's canonical verified native actor before native creation.
    // No PostgreSQL/file transaction pretends to be a single ACID commit.
    const provisioned=await provisionApproved({
      applicationId:input.application_id,
      applicantPersonId:app.applicant_person_id,
      legalName:app.legal_name,
      requestedSlug:app.requested_slug??null,
      taxIdentifier:app.tax_identifier,
      landlinePhone:app.landline_phone??null,
      reviewerPersonId:staffSession.person_id,
      reviewerActorType:staffSession.actor_type,
      reviewerActorId:staffSession.actor_id,
      reviewerGrantId:staff.grant_id,
    })
    if(!provisioned||!/^daorg_[A-Za-z0-9_-]+$/.test(provisioned.organizationId))
      throw new IdentityAccessDenied()
    const orgId=provisioned.organizationId

    const updated=await db.execute(
      `update da_organization_application
       set status='approved', organization_id=?, review_notes=?,
           reviewed_by_person_id=?, reviewed_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       where id=? and status in ('submitted','in_review') and version=?
       returning version`,
      [orgId,input.notes??null,staffSession.person_id,input.application_id,input.expected_version]
    )
    // The native Organization/Owner writes already occurred in the same
    // Foundation transaction; never commit them if this CAS fails.
    if(updated.length!==1)throw new IdentityAccessDenied()

    const auditIdApprove="daaud_"+randomUUID()
    await db.execute(
      `insert into da_audit_event
       (id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,organization_id,
        occurred_at,created_at,updated_at)
       values(?,?,?,?,'organization.application_approved','dogruadres-access',
              'organization-application',?,?,clock_timestamp(),now(),now())`,
      [auditIdApprove,staffSession.person_id,staffSession.actor_type,staffSession.actor_id,
       input.application_id,orgId]
    )
    await db.execute(
      `insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,now())`,
      [randomUUID(),auditIdApprove]
    )
    // #800: proactive applicant notification in the decision transaction.
    await insertNotificationReceipt(db, app.applicant_person_id, auditIdApprove)
    await queueDigestIfEligible(db, {person_id: app.applicant_person_id, organization_id: orgId, category: "store_operations", event_action: "organization.application_approved", audit_event_id: auditIdApprove, summary_key: "organization.application_approved"})
    return {conflict:false as const,application_id:input.application_id,
      status:"approved" as const,version:Number(updated[0].version),
      organization_id:orgId}
  }
  throw new IdentityAccessDenied()
}

