import { createHash, randomUUID } from "node:crypto"

import { IdentityAccessDenied, IdentitySessions, type SecuritySql } from "../../sessions/identity-session"
import { InvalidTaxCertificate, TAX_CERTIFICATE_MAX_BYTES, prepareTaxCertificate, type TaxCertificateFormat } from "../documents/tax-certificate-policy"
import { readPrivateTaxCertificate, writePrivateTaxCertificate } from "../documents/private-tax-certificate-store"
import { prepareScannedTaxCertificatePreview, TAX_CERTIFICATE_PREVIEW_RENDERER_REVISION } from "../documents/tax-certificate-safe-preview"
import { currentClamdSignatureIdentity } from "../documents/tax-certificate-scanner"

import { uploadDocumentPayload, submitApplicationPayload } from "./schemas"

const draftId = /^daorgapp_[0-9a-f]{32}$/

export async function saveOrganizationDocument(
  db:SecuritySql,
  token:string,
  value:unknown,
  overrideRoot?:string
) {
  const parsed=uploadDocumentPayload.safeParse(value)
  if(!parsed.success)throw new IdentityAccessDenied()
  const input=parsed.data
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null

  // Authorize the exact Person/application BEFORE processing untrusted
  // document bytes. Foreign/removed drafts must not consume gzip CPU.
  // Serialize application writes
  await db.execute(`select pg_advisory_xact_lock(hashtext('da-org-draft'),hashtext(?))`,
    [input.application_id])

  const rows=await db.execute(`select applicant_person_id,status,version
    from da_organization_application where id=? for update`,[input.application_id])
  if(rows.length>1)throw new IdentityAccessDenied()
  if(rows.length!==1||rows[0].applicant_person_id!==session.person_id)return null
  if(!["draft","correction_requested"].includes(rows[0].status))return {conflict:true as const}
  if(Number(rows[0].version)!==input.expected_version)return {conflict:true as const}

  // Only the confirmed draft owner may spend CPU/memory decoding and gzipping.
  if(input.file_base64.length>Math.ceil(TAX_CERTIFICATE_MAX_BYTES*4/3)+64){
    throw new InvalidTaxCertificate()
  }
  const fileBytes=Buffer.from(input.file_base64,"base64")
  if(fileBytes.length<8||fileBytes.length>TAX_CERTIFICATE_MAX_BYTES){
    throw new InvalidTaxCertificate()
  }
  const prepared=prepareTaxCertificate(input.filename,fileBytes)
  if(rows[0].status==="correction_requested"){
    // A renamed upload of identical bytes is not a new review correction.
    // Compare only the private SHA-256 while holding the application lock.
    const prior=await db.execute(
      `select original_sha256 from da_organization_application_document
       where application_id=? and is_current=true`,[input.application_id])
    if(prior.length>1)throw new IdentityAccessDenied()
    if(prior.length===1&&prior[0].original_sha256===prepared.originalSha256)
      return {conflict:true as const}
  }

  // This is the only admission path: authorize first, then scan the original
  // and isolated PNG with the genuine local ClamAV signatures before storage.
  // Unavailable/unsafe scanning fails the entire upload and never marks it clean.
  const scanned=await prepareScannedTaxCertificatePreview(fileBytes,prepared.mimeType)
  const previewSha256=createHash("sha256").update(scanned.png).digest("hex")
  if(await currentClamdSignatureIdentity()!==scanned.scanIdentity)
    throw new TaxCertificateReviewUnavailable()

  // Persist to private directory outside checkout and public static
  const rootDir=overrideRoot??process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  if(!rootDir)throw new InvalidTaxCertificate()
  const stored=await writePrivateTaxCertificate(rootDir,prepared)

  // Find max document version
  const docVerRows=await db.execute(
    `select coalesce(max(version), 0) as max_v from da_organization_application_document where application_id=?`,
    [input.application_id]
  )
  const nextDocVer=Number(docVerRows[0]?.max_v??0)+1

  // Mark all previous documents for this application as not current (preserves historical versions)
  await db.execute(
    `update da_organization_application_document set is_current=false, updated_at=clock_timestamp() where application_id=? and is_current=true`,
    [input.application_id]
  )

  // Insert new document record
  const docId="da_doc_"+randomUUID().replaceAll("-","")
  await db.execute(
    `insert into da_organization_application_document
      (id, application_id, applicant_person_id, storage_key, internal_name,
       mime_type, compression, original_byte_length, original_sha256,
       stored_byte_length, version, is_current,
       scanned_clamav_identity, preview_renderer_revision,
       safe_preview_png, safe_preview_sha256, scanned_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, true, ?, ?, ?, ?, clock_timestamp())`,
    [
      docId,
      input.application_id,
      session.person_id,
      stored.storageKey,
      stored.internalName,
      stored.mimeType,
      stored.compression,
      stored.originalByteLength,
      stored.originalSha256,
      stored.storedByteLength,
      nextDocVer,
      scanned.scanIdentity,
      TAX_CERTIFICATE_PREVIEW_RENDERER_REVISION,
      scanned.png,
      previewSha256,
    ]
  )

  // Bump application version
  const updated=await db.execute(
    `update da_organization_application
      set status='draft',version=version+1, updated_at=clock_timestamp()
      where id=? and applicant_person_id=? and status in ('draft','correction_requested') and version=?
      returning version`,
    [input.application_id, session.person_id, input.expected_version]
  )
  if(updated.length!==1)return {conflict:true as const}

  const auditId="daaud_"+randomUUID()
  await db.execute(
    `insert into da_audit_event
      (id, actor_person_id, actor_type, actor_id, action, module, resource, target_id, occurred_at, created_at, updated_at)
      values (?,?,?,?,'organization.application_document_uploaded','dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
    [auditId,session.person_id,session.actor_type,session.actor_id,input.application_id]
  )
  await db.execute(
    `insert into da_security_outbox(id, audit_event_id, created_at) values(?,?,now())`,
    [randomUUID(), auditId]
  )

  return {
    conflict:false as const,
    application_id:input.application_id,
    status:"draft" as const,
    version:Number(updated[0].version),
    document:{
      mime_type:stored.mimeType,
      original_byte_length:stored.originalByteLength,
      original_sha256:stored.originalSha256,
      version:nextDocVer,
    }
  }
}

/**
 * Submit the application for platform review.
 * Requires mandatory completed fields, valid tax identifier (VKN/TCKN) and at least one verified stored document.
 * Transition to 'submitted' locks the draft against further client modification.
 * Duplicate VKN/TCKN is marked for confidential admin review without leaking existence to applicant.
 */
export async function submitOrganizationApplication(
  db:SecuritySql,
  token:string,
  value:unknown,
  overrideRoot?:string
) {
  const parsed=submitApplicationPayload.safeParse(value)
  if(!parsed.success)throw new IdentityAccessDenied()
  const input=parsed.data
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null

  await db.execute(`select pg_advisory_xact_lock(hashtext('da-org-draft'),hashtext(?))`,
    [input.application_id])

  const rows=await db.execute(`select applicant_person_id, status, version,
      business_kind, legal_name, landline_phone, tax_identifier, declared_activities, primary_activity
    from da_organization_application where id=? for update`,[input.application_id])
  if(rows.length>1)throw new IdentityAccessDenied()
  if(rows.length!==1||rows[0].applicant_person_id!==session.person_id)return null
  if(rows[0].status!=="draft")return {conflict:true as const, missing_document:false as const, missing_tax_identifier:false as const}
  if(Number(rows[0].version)!==input.expected_version)return {conflict:true as const, missing_document:false as const, missing_tax_identifier:false as const}

  const app=rows[0]
  // 1. Mandatory Türkiye tax identifier (10-digit VKN or 11-digit TCKN per #44/#252)
  if(!app.tax_identifier||!/^[0-9]{10,11}$/.test(app.tax_identifier)){
    return {conflict:false as const, missing_document:false as const, missing_tax_identifier:true as const}
  }
  if(app.business_kind==="legal_company"&&app.tax_identifier.length!==10){
    return {conflict:false as const, missing_document:false as const, missing_tax_identifier:true as const}
  }

  // Prevent duplicate-tax-identifier race conditions across concurrent submissions (#44)
  await db.execute(
    `select pg_advisory_xact_lock(hashtext('da-org-tax-id'), hashtext(?))`,
    [app.tax_identifier]
  )

  // 2. Verify current document metadata
  const docRows=await db.execute(
    `select storage_key, internal_name, mime_type, compression, original_byte_length, original_sha256, stored_byte_length, version
     from da_organization_application_document where application_id=? and is_current=true`,
    [input.application_id]
  )
  if(docRows.length!==1){
    return {missing_document:true as const, missing_tax_identifier:false as const, conflict:false as const}
  }
  const doc=docRows[0]

  // 3. Fail-closed verification of actual immutable private file, size, gzip restoration and SHA-256
  const rootDir=overrideRoot??process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  if(!rootDir){
    return {missing_document:true as const, missing_tax_identifier:false as const, conflict:false as const}
  }
  try{
    const verified=await readPrivateTaxCertificate(rootDir,{
      storageKey:doc.storage_key,
      internalName:doc.internal_name,
      mimeType:doc.mime_type,
      compression:doc.compression,
      originalByteLength:Number(doc.original_byte_length),
      originalSha256:doc.original_sha256,
      storedByteLength:Number(doc.stored_byte_length),
    })
    if(!verified||verified.length!==Number(doc.original_byte_length)){
      return {missing_document:true as const, missing_tax_identifier:false as const, conflict:false as const}
    }
  }catch{
    return {missing_document:true as const, missing_tax_identifier:false as const, conflict:false as const}
  }

  // 4. Confidential duplicate review check (#44)
  const duplicateApps=await db.execute(
    `select id from da_organization_application
     where tax_identifier=? and status in ('submitted','in_review','approved') and id<>?`,
    [app.tax_identifier, input.application_id]
  )
  const duplicateOrgs=await db.execute(
    `select id from da_organization
     where tax_identifier=? and status='active' and deleted_at is null`,
    [app.tax_identifier]
  )
  const duplicateReviewRequired = duplicateApps.length > 0 || duplicateOrgs.length > 0

  // 5. Update status to 'submitted'
  const updated=await db.execute(
    `update da_organization_application
      set status='submitted', duplicate_review_required=?, version=version+1, updated_at=clock_timestamp()
      where id=? and applicant_person_id=? and status='draft' and version=?
      returning version`,
    [duplicateReviewRequired, input.application_id, session.person_id, input.expected_version]
  )
  if(updated.length!==1)return {conflict:true as const, missing_document:false as const, missing_tax_identifier:false as const}

  const auditId="daaud_"+randomUUID()
  await db.execute(
    `insert into da_audit_event
      (id, actor_person_id, actor_type, actor_id, action, module, resource, target_id, occurred_at, created_at, updated_at)
      values (?,?,?,?,'organization.application_submitted','dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
    [auditId,session.person_id,session.actor_type,session.actor_id,input.application_id]
  )
  await db.execute(
    `insert into da_security_outbox(id, audit_event_id, created_at) values(?,?,now())`,
    [randomUUID(), auditId]
  )

  return {
    conflict:false as const,
    missing_document:false as const,
    missing_tax_identifier:false as const,
    application_id:input.application_id,
    status:"submitted" as const,
    version:Number(updated[0].version)
  }
}

/**
 * A real, current server-side malware scan AND safe document-viewing path are
 * not configured or validated. Do not allow a staff download to become the
 * scan/preview mechanism. This is not a scan verdict.
 */
export class TaxCertificateReviewUnavailable extends Error {
  constructor(){super("Private tax certificate safety review is unavailable")}
}

/**
 * Read the current tax certificate document for an application.
 * Permitted only to the authorized applicant Person OR platform Admin with explicit organization.review staff grant.
 */
export async function readOrganizationApplicationDocument(
  db:SecuritySql,
  token:string,
  applicationId:string,
  overrideRoot?:string
) {
  if(typeof applicationId!=="string"||!draftId.test(applicationId))return null
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null

  // Fetch application
  const appRows=await db.execute(
    `select applicant_person_id, status from da_organization_application where id=?`,
    [applicationId]
  )
  if(appRows.length!==1)return null

  const isApplicant=appRows[0].applicant_person_id===session.person_id
  if(!isApplicant){
    // A reviewer is authorized only once the applicant actually submits.
    // Pre-submission, correction and terminal private documents remain applicant-only.
    if(!["submitted","in_review"].includes(appRows[0].status))return null
    const staff=await new IdentitySessions(db).staff(token,"organization.review","platform")
    if(!staff)return null
    // Fail closed for every submitted PDF/JPEG/PNG until both a genuine server
    // scan and safe staff-viewing mechanism are proven. No filename, storage
    // metadata or file bytes may reach an unverified staff document client.
    throw new TaxCertificateReviewUnavailable()
  }

  // Fetch current document record
  const docRows=await db.execute(
    `select storage_key, internal_name, mime_type, compression, original_byte_length, original_sha256, stored_byte_length, version
     from da_organization_application_document where application_id=? and is_current=true`,
    [applicationId]
  )
  if(docRows.length!==1)return null
  const doc=docRows[0]

  const rootDir=overrideRoot??process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  if(!rootDir)throw new InvalidTaxCertificate()

  const restored=await readPrivateTaxCertificate(rootDir,{
    storageKey:doc.storage_key,
    internalName:doc.internal_name,
    mimeType:doc.mime_type,
    compression:doc.compression,
    originalByteLength:Number(doc.original_byte_length),
    originalSha256:doc.original_sha256,
    storedByteLength:Number(doc.stored_byte_length),
  })

  const extension=doc.mime_type==="application/pdf"?"pdf":
                  doc.mime_type==="image/png"?"png":"jpg"
  return {
    content:restored,
    mimeType:doc.mime_type as TaxCertificateFormat["mimeType"],
    filename:`vergi-levhasi-${doc.version}.${extension}`,
    version:Number(doc.version),
  }
}


/**
 * Authorize a platform reviewer of an already submitted OTHER person's
 * application. Only a rasterized, locally ClamAV-scanned PNG can leave this
 * server. PostgreSQL locks the exact document version while the safe
 * preview is produced; approval independently repeats this check.
 */
