import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import type { HrPermission } from "../../../modules/dogruadres-access/commerce/hr/hr-permission"
import { DOGRUADRES_HR_MODULE } from "../../../modules/dogruadres-hr"
import type HrModuleService from "../../../modules/dogruadres-hr/service"
import { HR_OPERATION_ACTIONS, type HrAuthorizationAdapter, type HrContactResolver, type HrOffboardingPort } from "../../../modules/dogruadres-hr/service"
import { HrInputError } from "../../../modules/dogruadres-hr/validation"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"
import { InvalidTaxCertificate, TAX_CERTIFICATE_MAX_BYTES, prepareTaxCertificate } from "../../../modules/dogruadres-access/organizations/documents/tax-certificate-policy"
import { TaxCertificateScannerUnavailable, verifyTaxCertificateWithClamd } from "../../../modules/dogruadres-access/organizations/documents/tax-certificate-scanner"
import { readPrivateTaxCertificate, writePrivateTaxCertificate } from "../../../modules/dogruadres-access/organizations/documents/private-tax-certificate-store"
import { platformApprovedSellerIds } from "../../../modules/dogruadres-access/commerce/stores/ownership/legal-store-ownership"
import { securitySql } from "../../../modules/dogruadres-access/sessions/identity-session"

// HR workspace API (product-owner approved scope). Every operation goes
// through a fresh Policy-A style HR decision in the access module and the
// adapter-guarded HR service; no bulk export endpoint exists by design.

export const AUTHENTICATE = false

const org = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const id128 = z.string().trim().min(1).max(128)
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const dateTime = z.string().min(1).max(64)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/).nullable().optional()

const createEmployee = z.object({
  action: z.literal("create_employee"), organization_id: org,
  org_contact_id: id128, employee_number: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(1000).nullable().optional(),
  client_mutation_id: z.string().trim().max(128).optional(),
}).strict()
const linkPerson = z.object({
  action: z.literal("link_person"), organization_id: org,
  employee_id: id128, person_id: z.string().regex(/^daprs_[A-Za-z0-9_-]{1,80}$/),
}).strict()
const openPeriod = z.object({
  action: z.literal("open_period"), organization_id: org, employee_id: id128,
  start_date: dateOnly, end_date: dateOnly.nullable().optional(),
  department_id: id128.nullable().optional(), title_id: id128.nullable().optional(),
  work_type: z.string().trim().min(1).max(80).nullable().optional(),
  store_id: z.string().trim().regex(/^sel_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
}).strict()
const closePeriod = z.object({
  action: z.literal("close_period"), organization_id: org, period_id: id128,
  end_date: dateOnly, end_reason: z.string().trim().max(500).nullable().optional(),
}).strict()
const createDepartment = z.object({
  action: z.literal("create_department"), organization_id: org, name: z.string().trim().min(1).max(120),
}).strict()
const archiveDepartment = z.object({
  action: z.literal("archive_department"), organization_id: org, department_id: id128,
}).strict()
const createTitle = z.object({
  action: z.literal("create_title"), organization_id: org, name: z.string().trim().min(1).max(120),
}).strict()
const archiveTitle = z.object({
  action: z.literal("archive_title"), organization_id: org, title_id: id128,
}).strict()
const renameDepartment = z.object({
  action: z.literal("rename_department"), organization_id: org, department_id: id128,
  name: z.string().trim().min(1).max(120),
}).strict()
const renameTitle = z.object({
  action: z.literal("rename_title"), organization_id: org, title_id: id128,
  name: z.string().trim().min(1).max(120),
}).strict()
const createCompensation = z.object({
  action: z.literal("create_compensation"), organization_id: org, employee_id: id128,
  kind: z.enum(["gross", "net"]),
  basis: z.enum(["hourly", "daily", "weekly", "monthly"]),
  amount_minor: z.number().int().min(1).max(2147483647),
  currency: z.string().trim().min(3).max(3), effective_from: dateOnly,
  effective_to: dateOnly.nullable().optional(),
}).strict()
const createLeaveType = z.object({
  action: z.literal("create_leave_type"), organization_id: org,
  name: z.string().trim().min(1).max(120),
  unit: z.enum(["days", "hours"]).optional(), paid: z.boolean().optional(),
  minutes_per_day: z.number().int().min(1).max(1440).nullable().optional(),
}).strict()
const leaveFields = {
  leave_type_id: id128, starts_at: dateTime, ends_at: dateTime,
  unit: z.enum(["day", "hour"]).optional(),
  half_day: z.enum(["first", "second"]).nullable().optional(),
  minutes: z.number().int().min(1).max(1440).optional(),
  reason: z.string().trim().max(1000).nullable().optional(),
}
const createLeaveRequest = z.object({
  action: z.literal("create_leave_request"), organization_id: org, employee_id: id128, ...leaveFields,
}).strict()
const createLeaveRequestSelf = z.object({
  action: z.literal("create_leave_request_self"), organization_id: org, ...leaveFields,
}).strict()
const decideLeave = z.object({
  action: z.literal("decide_leave"), organization_id: org, request_id: id128,
  decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(1000).nullable().optional(),
}).strict()
const cancelLeave = z.object({
  action: z.literal("cancel_leave"), organization_id: org, request_id: id128,
}).strict()
const adjustBalance = z.object({
  action: z.literal("adjust_balance"), organization_id: org, employee_id: id128, leave_type_id: id128,
  kind: z.enum(["grant", "adjustment"]), amount_minutes: z.number().int().min(-999999).max(999999),
  reason: z.string().trim().min(1).max(1000),
}).strict()
// HR-REM-04: real uploads only — the client sends bytes (base64 JSON, the
// platform pattern); storage key, hash, size and scan identity are always
// server-computed from the actual bytes, never client-asserted.
const documentUpload = {
  filename: z.string().trim().min(5).max(160),
  file_base64: z.string().min(16).max(Math.ceil(TAX_CERTIFICATE_MAX_BYTES * 4 / 3) + 64),
}
const createDocument = z.object({
  action: z.literal("create_document"), organization_id: org, employee_id: id128,
  title: z.string().trim().min(1).max(200),
  category: z.enum(["contract", "certificate", "policy_ack", "other"]).optional(),
  employment_period_id: id128.nullable().optional(),
  valid_from: dateOnly.nullable().optional(), valid_to: dateOnly.nullable().optional(),
  ...documentUpload,
}).strict()
const addDocumentVersion = z.object({
  action: z.literal("add_document_version"), organization_id: org, document_id: id128, ...documentUpload,
}).strict()
const archiveDocument = z.object({
  action: z.literal("archive_document"), organization_id: org, document_id: id128,
}).strict()
const restoreDocument = z.object({
  action: z.literal("restore_document"), organization_id: org, document_id: id128,
}).strict()

const input = z.union([
  createEmployee, linkPerson, openPeriod, closePeriod, createDepartment,
  archiveDepartment, createTitle, archiveTitle, renameDepartment, renameTitle, createCompensation,
  createLeaveType, createLeaveRequest, createLeaveRequestSelf, decideLeave,
  cancelLeave, adjustBalance, createDocument, addDocumentVersion, archiveDocument, restoreDocument,
])

function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) return { status: 403, message: "Access denied" }
  if (error instanceof InvalidTaxCertificate) return { status: 400, message: "Invalid input" }
  if (error instanceof TaxCertificateScannerUnavailable) return { status: 503, message: "Unavailable" }
  if (typeof (error as any)?.message === "string" && String((error as any).message).startsWith("HR_ACCESS_DENIED")) {
    return { status: 403, message: "Access denied" }
  }
  if (error instanceof HrInputError) {
    // Concurrent unique-key races (service pre-check passed, DB refused) are
    // conflicts, not server faults.
    if (/CONFLICT|DUPLICATE|OVERLAP|OFFBOARDING/i.test(error.code)) return { status: 409, message: "Conflict" }
    return { status: 400, message: "Invalid input" }
  }
  const message = typeof (error as any)?.message === "string" ? String((error as any).message) : ""
  if (/duplicate key|23505|unique constraint/i.test(message)) return { status: 409, message: "Conflict" }
  return { status: 503, message: "Unavailable" }
}

function buildHrAdapter(accessSvc: ReturnType<typeof access>, token: string, orgParam: string): HrAuthorizationAdapter {
  return async (operation, orgId) => {
    const action = HR_OPERATION_ACTIONS[operation] as HrPermission
    let decision: Awaited<ReturnType<typeof accessSvc.personalAuthorizedHrDecision>>
    try {
      decision = await accessSvc.personalAuthorizedHrDecision(token, orgParam, action)
    } catch {
      throw new Error("HR_ACCESS_DENIED")
    }
    if (!decision || decision.organization_id !== orgId) throw new Error("HR_ACCESS_DENIED")
    const actorType = decision.actor_type ?? ""
    const actorId = decision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("HR_ACCESS_DENIED")
    return {
      organizationId: decision.organization_id,
      personId: decision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: (["owner", "admin", "member"].includes(decision.role) ? decision.role : "member") as "owner" | "admin" | "member",
    }
  }
}

/** Self-service actor: permission-free ACTIVE membership proof in this org
 * (revoked members fail closed even with a valid session via another org). */
async function verifiedSelfActor(
  svc: ReturnType<typeof access>, token: string, orgId: string,
): Promise<{ organizationId: string; personId: string; actorType: "user" | "member" | "customer"; actorId: string; role: "owner" | "admin" | "member" } | null> {
  let verified: Awaited<ReturnType<typeof svc.personalVerifiedHrMembership>>
  try {
    verified = await svc.personalVerifiedHrMembership(token, orgId)
  } catch {
    return null
  }
  if (!verified || verified.organization_id !== orgId) return null
  const actorType = verified.actor_type ?? ""
  const actorId = verified.actor_id ?? ""
  if (!["user", "member", "customer"].includes(actorType) || !actorId) return null
  return {
    organizationId: verified.organization_id,
    personId: verified.person_id,
    actorType: actorType as "user" | "member" | "customer",
    actorId,
    role: (["owner", "admin", "member"].includes(verified.role) ? verified.role : "member") as "owner" | "admin" | "member",
  }
}

function hrService(req: MedusaRequest): HrModuleService {
  return req.scope.resolve<HrModuleService>(DOGRUADRES_HR_MODULE)
}

/** DR-11 termination port: resolves the target membership server-side under
 * a fresh hr.periods.manage decision, verifies it matches any stored link,
 * and revokes it through the canonical User Management operation in the HR
 * caller's transaction. Already-revoked is idempotent success; every other
 * failure (protected Owner safety workflow, missing membership.manage,
 * ambiguous rows) throws and aborts the HR close fail-closed. */
function buildOffboardingPort(req: MedusaRequest, token: string): HrOffboardingPort {
  return async ({ organizationId, personId, membershipId, actor, context }) => {
    const svc = access(req)
    const target = await svc.personalResolveHrTargetMembership(token, organizationId, personId, context)
    if (!target) throw new Error("HR_OFFBOARDING_MEMBERSHIP_NOT_FOUND")
    if (target.person_id !== personId || target.organization_id !== organizationId) {
      throw new Error("HR_OFFBOARDING_MEMBERSHIP_MISMATCH")
    }
    if (membershipId && target.membership_id !== membershipId) {
      throw new Error("HR_OFFBOARDING_MEMBERSHIP_MISMATCH")
    }
    if (target.status === "revoked") {
      return { membershipId: target.membership_id, alreadyRevoked: true }
    }
    if (target.status !== "active") throw new Error("HR_OFFBOARDING_MEMBERSHIP_NOT_FOUND")
    await svc.changeMembership({
      organization_id: organizationId,
      membership_id: target.membership_id,
      actor_person_id: actor.personId,
      actor_type: actor.actorType,
      actor_id: actor.actorId,
      status: "revoked",
    }, context)
    return { membershipId: target.membership_id, alreadyRevoked: false }
  }
}

/** HR-REM-04 upload preparation, reusing the Organization Application
 * private-store pipeline: authorize FIRST (no CPU on untrusted bytes for
 * unauthorized callers), bound-check base64 length, decode, structural
 * PDF/JPEG/PNG inspection, real ClamAV INSTREAM scan (fail-closed), then
 * private storage. Returns server-computed version metadata only — the
 * client never supplies storage keys, hashes or sizes. */
async function prepareHrUpload(
  req: MedusaRequest, token: string, organizationId: string,
  input: { filename: string; file_base64: string },
) {
  const decision = await access(req).personalAuthorizedHrDecision(token, organizationId, "hr.documents.manage")
    .catch(() => null)
  if (!decision || decision.organization_id !== organizationId) throw new Error("HR_ACCESS_DENIED")
  if (input.file_base64.length > Math.ceil(TAX_CERTIFICATE_MAX_BYTES * 4 / 3) + 64) {
    throw new InvalidTaxCertificate()
  }
  const bytes = Buffer.from(input.file_base64, "base64")
  const prepared = prepareTaxCertificate(input.filename, bytes)
  const scanIdentity = await verifyTaxCertificateWithClamd(bytes)
  const rootDir = process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  if (!rootDir) throw new Error("HR_DOCUMENT_STORE_UNAVAILABLE")
  const stored = await writePrivateTaxCertificate(rootDir, prepared)
  return {
    storage_key: stored.storageKey,
    content_type: stored.mimeType,
    size_bytes: stored.originalByteLength,
    sha256: stored.originalSha256,
    scanned_clamav_identity: scanIdentity,
    compression: stored.compression,
    stored_byte_length: stored.storedByteLength,
  }
}

function buildContactResolver(req: MedusaRequest): HrContactResolver {
  return async (organizationId, contactId) => {
    const rehber = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
    // REH-049 (#770): single-card org+id+active-status lookup; never a
    // full Rehber list scan to resolve one contact.
    const contact = await rehber.resolveActiveContact(organizationId, contactId)
    return Boolean(contact)
  }
}

const pick = (row: any, fields: string[]) =>
  Object.fromEntries(fields.filter(f => row?.[f] !== undefined).map(f => [f, row[f]]))

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsed = z.object({
    organization: org,
    mode: z.enum(["list", "detail", "lookups", "leave", "self", "document"]).optional(),
    employee_id: id128.optional(),
    document_id: id128.optional(),
    version: z.coerce.number().int().min(1).max(100000).optional(),
    search: z.string().trim().min(1).max(120).optional(),
    cursor: z.string().min(1).max(128).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }).strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const { organization: orgId, mode = "list", employee_id: employeeId } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const adapter = buildHrAdapter(svc, token, orgId)
  const hr = hrService(req)
  try {
    if (mode === "self") {
      const verified = await verifiedSelfActor(svc, token, orgId)
      if (!verified) return res.status(403).json({ message: "Access denied" })
      const self = await hr.getSelfService(orgId, verified)
      return res.json(self)
    }
    if (mode === "document") {
      if (!parsed.data.document_id) return res.status(400).json({ message: "Invalid input" })
      const content = await hr.getDocumentContent(orgId, parsed.data.document_id, parsed.data.version ?? null, adapter)
      const rootDir = process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
      if (!rootDir) return res.status(503).json({ message: "Unavailable" })
      let bytes: Buffer
      try {
        bytes = await readPrivateTaxCertificate(rootDir, content.record)
      } catch {
        return res.status(503).json({ message: "Unavailable" })
      }
      return res.json({
        document_id: content.document_id, title: content.title,
        version_number: content.version_number, mime_type: content.record.mimeType,
        content_base64: bytes.toString("base64"),
      })
    }
    if (mode === "detail") {
      if (!employeeId) return res.status(400).json({ message: "Invalid input" })
      return res.json(await hr.getEmployeeDetail(orgId, employeeId, adapter))
    }
    if (mode === "leave") {
      if (!employeeId) return res.status(400).json({ message: "Invalid input" })
      return res.json(await hr.getLeaveOverview(orgId, employeeId, adapter))
    }
    if (mode === "lookups") {
      const lookups = await hr.listDepartmentsAndTitles(orgId, adapter)
      let leaveTypes: unknown[] = []
      try { leaveTypes = await hr.listLeaveTypes(orgId, adapter) } catch { leaveTypes = [] }
      return res.json({ ...lookups, leaveTypes })
    }
    const result = await hr.listEmployees(orgId, {
      search: parsed.data.search ?? null, cursor: parsed.data.cursor ?? null, limit: parsed.data.limit ?? 50,
    }, adapter)
    return res.json(result)
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) return res.status(403).json({ message: "Access denied" })
  const parsed = input.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const data: any = parsed.data
  const orgId: string = data.organization_id
  const token = sessionToken(req)
  const svc = access(req)
  const adapter = buildHrAdapter(svc, token, orgId)
  const hr = hrService(req)
  try {
    switch (data.action) {
      case "create_employee": {
        const employee = await hr.createEmployee(orgId, data, adapter, {}, buildContactResolver(req))
        return res.json({ employee: pick(employee, ["id", "org_contact_id", "linked_person_id", "employee_number", "status"]) })
      }
      case "link_person": {
        // Linking additionally requires the session actor to BE the target
        // person; the service re-checks actor.personId === person_id.
        let decision: Awaited<ReturnType<typeof svc.personalAuthorizedHrDecision>>
        try {
          decision = await svc.personalAuthorizedHrDecision(token, orgId, "hr.employees.update")
        } catch { return res.status(403).json({ message: "Access denied" }) }
        if (!decision || decision.person_id !== data.person_id) return res.status(403).json({ message: "Access denied" })
        // Server-resolved membership link for DR-11 (actor is the target
        // person; verified active membership of the session actor).
        const selfMembership = await svc.personalVerifiedHrMembership(token, orgId).catch(() => null)
        const employee = await hr.linkEmployeePerson(orgId, data.employee_id, data.person_id, adapter, {}, selfMembership?.membership_id ?? null)
        return res.json({ employee: pick(employee, ["id", "linked_person_id", "status"]) })
      }
      case "open_period": {
        // Workplace Store link: ownership proven server-side via the
        // canonical platform-approved seller read in the HR transaction.
        const storeResolver = async (organizationId: string, sellerId: string, context: any) => {
          const ids = await platformApprovedSellerIds(securitySql(context.transactionManager), organizationId, [sellerId])
          return ids.includes(sellerId)
        }
        const period = await hr.openPeriod(orgId, data.employee_id, data, adapter, {}, storeResolver as any)
        return res.json({ period: pick(period, ["id", "employee_id", "department_id", "title_id", "work_type", "store_id", "start_date", "end_date"]) })
      }
      case "close_period": {
        const period = await hr.closePeriod(orgId, data.period_id, data, adapter, {}, buildOffboardingPort(req, token))
        return res.json({ period: pick(period, ["id", "employee_id", "start_date", "end_date", "end_reason"]) })
      }
      case "create_department": {
        const department = await hr.createDepartment(orgId, data, adapter)
        return res.json({ department: pick(department, ["id", "name", "status"]) })
      }
      case "archive_department": {
        const department = await hr.archiveDepartment(orgId, data.department_id, adapter)
        return res.json({ department: pick(department, ["id", "name", "status"]) })
      }
      case "create_title": {
        const title = await hr.createTitle(orgId, data, adapter)
        return res.json({ title: pick(title, ["id", "name", "status"]) })
      }
      case "archive_title": {
        const title = await hr.archiveTitle(orgId, data.title_id, adapter)
        return res.json({ title: pick(title, ["id", "name", "status"]) })
      }
      case "rename_department": {
        const department = await hr.renameDepartment(orgId, { id: data.department_id, name: data.name }, adapter)
        return res.json({ department: pick(department, ["id", "name", "status"]) })
      }
      case "rename_title": {
        const title = await hr.renameTitle(orgId, { id: data.title_id, name: data.name }, adapter)
        return res.json({ title: pick(title, ["id", "name", "status"]) })
      }
      case "create_compensation": {
        const compensation = await hr.createCompensation(orgId, data.employee_id, data, adapter)
        return res.json({ compensation: pick(compensation, ["id", "employee_id", "kind", "basis", "currency", "effective_from", "effective_to"]) })
      }
      case "create_leave_type": {
        const leaveType = await hr.createLeaveType(orgId, data, adapter)
        return res.json({ leaveType: pick(leaveType, ["id", "name", "unit", "paid", "active"]) })
      }
      case "create_leave_request": {
        const request = await hr.createLeaveRequest(orgId, data.employee_id, data, adapter)
        return res.json({ request: pick(request, ["id", "employee_id", "leave_type_id", "starts_at", "ends_at", "unit", "quantity_minutes", "status"]) })
      }
      case "create_leave_request_self": {
        const verified = await verifiedSelfActor(svc, token, orgId)
        if (!verified) return res.status(403).json({ message: "Access denied" })
        const personId = verified.personId
        const self: any = await hr.getSelfService(orgId, verified).catch(() => null)
        if (!self?.employee?.id) return res.status(403).json({ message: "Access denied" })
        const selfAdapter: HrAuthorizationAdapter = async () => verified
        const request = await hr.createLeaveRequest(orgId, self.employee.id, data, selfAdapter, {}, personId)
        return res.json({ request: pick(request, ["id", "employee_id", "leave_type_id", "starts_at", "ends_at", "unit", "quantity_minutes", "status"]) })
      }
      case "decide_leave": {
        const request = await hr.decideLeave(orgId, data.request_id, data.decision, data.reason ?? null, adapter)
        return res.json({ request: pick(request, ["id", "employee_id", "status", "decided_by_person_id", "decided_at"]) })
      }
      case "cancel_leave": {
        const request = await hr.cancelLeave(orgId, data.request_id, adapter)
        return res.json({ request: pick(request, ["id", "employee_id", "status"]) })
      }
      case "adjust_balance": {
        const entry = await hr.adjustLeaveBalance(orgId, data.employee_id, data, adapter)
        return res.json({ entry: pick(entry, ["id", "employee_id", "leave_type_id", "kind", "amount_minutes"]) })
      }
      case "create_document": {
        const meta = await prepareHrUpload(req, token, orgId, data)
        const document = await hr.createDocument(orgId, data.employee_id, { ...data, ...meta }, adapter)
        return res.json({ document: pick(document, ["id", "employee_id", "category", "title", "status", "current_version_number", "valid_from", "valid_to"]) })
      }
      case "add_document_version": {
        const meta = await prepareHrUpload(req, token, orgId, data)
        const version = await hr.addDocumentVersion(orgId, data.document_id, { ...data, ...meta }, adapter)
        return res.json({ version: pick(version, ["id", "document_id", "version_number", "content_type", "size_bytes"]) })
      }
      case "archive_document": {
        const document = await hr.archiveDocument(orgId, data.document_id, adapter)
        return res.json({ document: pick(document, ["id", "employee_id", "status"]) })
      }
      case "restore_document": {
        const document = await hr.restoreDocument(orgId, data.document_id, adapter)
        return res.json({ document: pick(document, ["id", "employee_id", "status"]) })
      }
      default:
        return res.status(400).json({ message: "Invalid input" })
    }
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
