import { randomUUID } from "node:crypto"

import { IdentityAccessDenied, IdentitySessions, type SecuritySql } from "../../sessions/identity-session"





import { draftPayload, withdrawDraftPayload, type OrganizationDraftCursor } from "./schemas"
import { isValidOrganizationSlug } from "../organization-slug"

const draftId = /^daorgapp_[0-9a-f]{32}$/
const cursorTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export async function listOrganizationDrafts(
  db:SecuritySql,token:string,cursor?:OrganizationDraftCursor
) {
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null
  // Stable keyset: newest first, IDs break equal-timestamp ties.
  // PostgreSQL microseconds must not be truncated to JS Date milliseconds.
  const rows=await db.execute(`select id,business_kind,legal_name,landline_phone,tax_identifier,requested_slug,
      declared_activities,primary_activity,status,version,review_notes,organization_id,created_at,updated_at,
      to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_time,
      (select mime_type from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_mime,
      (select original_byte_length from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_bytes,
      (select original_sha256 from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_sha256,
      (select version from da_organization_application_document where application_id=da_organization_application.id and is_current=true limit 1) as doc_version
    from da_organization_application
    where applicant_person_id=? and status in ('draft','withdrawn','submitted','in_review','correction_requested','rejected','approved')
    ${cursor?"and (updated_at < ?::timestamptz or (updated_at = ?::timestamptz and id > ?))":""}
    order by updated_at desc,id asc limit 101`,
    cursor?[session.person_id,cursor.updatedAt,cursor.updatedAt,cursor.id]:
      [session.person_id])
  if(!Array.isArray(rows)||rows.length>101)throw new IdentityAccessDenied()
  const page=rows.slice(0,100)
  const last=page[page.length-1]
  if(rows.length>100 && (!last||!draftId.test(last.id)||
      typeof last.cursor_time!=="string"||!cursorTime.test(last.cursor_time)))
    throw new IdentityAccessDenied()
  const next_cursor=rows.length>100
    ? Buffer.from(JSON.stringify({t:last.cursor_time,id:last.id}),"utf8").toString("base64url")
    : null
  return {drafts:page.map(r=>({
      id:r.id,business_kind:r.business_kind,
      legal_name:r.legal_name,landline_phone:r.landline_phone,
      tax_identifier:r.tax_identifier??null,
      requested_slug:r.requested_slug??null,
      declared_activities:r.declared_activities,primary_activity:r.primary_activity,status:r.status,
      version:Number(r.version),
      review_notes:r.review_notes??null,
      organization_id:r.organization_id??null,
      created_at:r.created_at,updated_at:r.updated_at,
      has_document: r.doc_mime !== null && r.doc_mime !== undefined,
      document: (r.doc_mime !== null && r.doc_mime !== undefined) ? {
        mime_type: r.doc_mime,
        original_byte_length: Number(r.doc_bytes),
        original_sha256: r.doc_sha256,
        version: Number(r.doc_version),
      } : undefined
    })),next_cursor}
}

export async function saveOrganizationDraft(db:SecuritySql,token:string,value:unknown) {
  const validated=draftPayload.safeParse(value)
  if(!validated.success)throw new IdentityAccessDenied()
  const input=validated.data
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null
  await db.execute(`select pg_advisory_xact_lock(hashtext('da-org-draft'),hashtext(?))`,
    [input.application_id])
  const found=await db.execute(`select applicant_person_id,status,version
    from da_organization_application where id=? for update`,[input.application_id])
  if(found.length>1)throw new IdentityAccessDenied()
  if(found.length && found[0].applicant_person_id!==session.person_id)return null
  if(found.length && !["draft","correction_requested"].includes(found[0].status))return {conflict:true as const}
  if(!found.length){
    if(input.expected_version!==0)return {conflict:true as const}
    await db.execute(`insert into da_organization_application
      (id,applicant_person_id,business_kind,legal_name,landline_phone,tax_identifier,requested_slug,
       declared_activities,primary_activity,status,version)
      values(?,?,?,?,?,?,?,?::jsonb,?,'draft',1)`,
      [input.application_id,session.person_id,input.business_kind,
        input.legal_name,input.landline_phone,input.tax_identifier??null,input.requested_slug??null,
        JSON.stringify(input.declared_activities),input.primary_activity])
  }else{
    if(Number(found[0].version)!==input.expected_version)return {conflict:true as const}
    const updated=await db.execute(`update da_organization_application
      set business_kind=?,legal_name=?,landline_phone=?,tax_identifier=?,requested_slug=?,
        declared_activities=?::jsonb,primary_activity=?,status='draft',
        version=version+1,updated_at=clock_timestamp()
      where id=? and applicant_person_id=? and status in ('draft','correction_requested') and version=?
        and (status='draft' or
          ROW(business_kind,legal_name,landline_phone,tax_identifier,requested_slug,primary_activity)
            IS DISTINCT FROM ROW(?,?,?,?,?,?)
          or NOT (declared_activities @> ?::jsonb and declared_activities <@ ?::jsonb))
      returning id`,
      [input.business_kind,input.legal_name,input.landline_phone,input.tax_identifier??null,input.requested_slug??null,
        JSON.stringify(input.declared_activities),input.primary_activity,
        input.application_id,session.person_id,input.expected_version,
        input.business_kind,input.legal_name,input.landline_phone,input.tax_identifier??null,input.requested_slug??null,
        input.primary_activity,JSON.stringify(input.declared_activities),JSON.stringify(input.declared_activities)])
    if(updated.length!==1)return {conflict:true as const}
  }
  // Save only actor+draft identity in the same Foundation transaction.
  // Never include applicant contact, tax identifiers or documents in audit.
  const auditId="daaud_"+randomUUID()
  await db.execute(`insert into da_audit_event
    (id,actor_person_id,actor_type,actor_id,action,module,resource,
      target_id,occurred_at,created_at,updated_at)
    values (?,?,?,?,'organization.application_draft_saved',
      'dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
    [auditId,session.person_id,session.actor_type,session.actor_id,input.application_id])
  await db.execute(`insert into da_security_outbox(id,audit_event_id,created_at)
    values(?,?,now())`,[randomUUID(),auditId])
  return {conflict:false as const,application_id:input.application_id,
    status:"draft" as const,version:input.expected_version+1}
}

/** Withdraw only this Person's pre-decision application; retain every document and audit.
 * Caller runs this within the same Foundation transaction as the audit/outbox.
 * A withdrawal never creates a commercial Organization or any Owner rights.
 */
export async function withdrawOrganizationDraft(
  db:SecuritySql,token:string,value:unknown
) {
  const parsed=withdrawDraftPayload.safeParse(value)
  if(!parsed.success)throw new IdentityAccessDenied()
  const input=parsed.data
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null
  // Serialize against draft save, submit, staff review and another withdrawal.
  await db.execute(`select pg_advisory_xact_lock(hashtext('da-org-draft'),hashtext(?))`,
    [input.application_id])
  const rows=await db.execute(`select applicant_person_id,status,version
    from da_organization_application where id=? for update`,[input.application_id])
  if(rows.length>1)throw new IdentityAccessDenied()
  // Do not disclose existence or status of another Person's application.
  if(rows.length!==1||rows[0].applicant_person_id!==session.person_id)return null
  if(!["draft","submitted","in_review","correction_requested"].includes(rows[0].status)||
     Number(rows[0].version)!==input.expected_version)
    return {conflict:true as const}
  const updated=await db.execute(`update da_organization_application
    set status='withdrawn',version=version+1,updated_at=clock_timestamp()
    where id=? and applicant_person_id=? and status in ('draft','submitted','in_review','correction_requested') and version=?
    returning version`,[input.application_id,session.person_id,input.expected_version])
  if(updated.length!==1) return {conflict:true as const}
  const auditId="daaud_"+randomUUID()
  const auditAction=rows[0].status==="draft"
    ?"organization.application_draft_withdrawn"
    :"organization.application_withdrawn"
  await db.execute(`insert into da_audit_event
    (id,actor_person_id,actor_type,actor_id,action,module,resource,
      target_id,occurred_at,created_at,updated_at)
    values (?,?,?,?,?,'dogruadres-access','organization-application',?,clock_timestamp(),now(),now())`,
    [auditId,session.person_id,session.actor_type,session.actor_id,auditAction,input.application_id])
  await db.execute(`insert into da_security_outbox(id,audit_event_id,created_at)
    values(?,?,now())`,[randomUUID(),auditId])
  return {conflict:false as const,application_id:input.application_id,
    status:"withdrawn" as const,version:Number(updated[0].version)}
}

/**
 * Advisory availability for an applicant-chosen Organization slug. Exact
 * issued slugs are always taken; another Person's live application claim is
 * also taken. The caller's own drafts never block the caller. Approval
 * re-resolves under the global slug lock, so a race to approval suffixes
 * instead of failing — this check only guides the form.
 */
export async function organizationSlugAvailability(
  db:SecuritySql,token:string,slug:string,applicationId?:string
) {
  const session=await new IdentitySessions(db).current(token,false,false)
  if(!session)return null
  if(!isValidOrganizationSlug(slug))return {available:false as const}
  const issued=await db.execute(`select 1 from da_organization where slug=? limit 1`,[slug])
  if(issued.length)return {available:false as const}
  const claims=await db.execute(`select 1 from da_organization_application
      where requested_slug=? and applicant_person_id<>?
        and status in ('draft','submitted','in_review','correction_requested')
        ${applicationId?"and id<>?":""} limit 1`,
    applicationId?[slug,session.person_id,applicationId]:[slug,session.person_id])
  return claims.length?{available:false as const}:{available:true as const}
}

/**
 * Upload and link a tax certificate document to an active Person draft.
 * Actual file bytes are written exclusively to the durable private directory.
 * Metadata and version lineage are linked atomically in the Foundation transaction.
 */
