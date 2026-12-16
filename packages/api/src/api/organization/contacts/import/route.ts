import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { createHash } from "node:crypto"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../../modules/dogruadres-rehber/validation"
import {
  assertImportWithinLimits,
  IMPORT_MAX_BYTES,
  parseCsvWithDelimiter,
  validateImportRows,
  type ImportColumnMap,
} from "../../../../modules/dogruadres-rehber/import-csv"
import { parseXlsxToRows } from "../../../../modules/dogruadres-rehber/import-xlsx"
import { contactsRateAllow } from "../rate-limit"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)

const columnMapSchema = z
  .object({
    display_name: z.string().max(80).optional(),
    first_name: z.string().max(80).optional(),
    last_name: z.string().max(80).optional(),
    legal_name: z.string().max(80).optional(),
    contact_type: z.string().max(80).optional(),
    business_email: z.string().max(80).optional(),
    business_phone: z.string().max(80).optional(),
    company_alias: z.string().max(80).optional(),
    tax_office: z.string().max(80).optional(),
    tax_number: z.string().max(80).optional(),
    notes: z.string().max(80).optional(),
  })
  .strict()

const previewBodySchema = z
  .object({
    // POST dispatches preview vs confirm on body.action; the strict schemas
    // must accept the discriminator or confirm is unreachable over HTTP.
    action: z.literal("preview").optional(),
    organization_id: orgIdSchema,
    format: z.enum(["csv", "xlsx"]).default("csv"),
    content_base64: z.string().max(2_000_000).optional(),
    content_text: z.string().max(2_000_000).optional(),
    column_map: columnMapSchema,
  })
  .strict()
  .refine((b) => Boolean(b.content_base64 || b.content_text), { message: "content required" })

const confirmBodySchema = z
  .object({
    action: z.literal("confirm").optional(),
    organization_id: orgIdSchema,
    format: z.enum(["csv", "xlsx"]).default("csv"),
    content_base64: z.string().max(2_000_000).optional(),
    content_text: z.string().max(2_000_000).optional(),
    column_map: columnMapSchema,
    import_id: z.string().min(1).max(128),
    // REH-050 (#770): preview binds the exact file bytes; confirm MUST
    // present that hash — a confirm with different/omitted content fails
    // closed (409 on mismatch, 400 on omission) before any create.
    content_hash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .refine((b) => Boolean(b.content_base64 || b.content_text), { message: "content required" })

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): RehberAuthorizationAdapter {
  return async (_operation, orgId) => {
    let decision: Awaited<ReturnType<typeof accessSvc.personalAuthorizedRehberDecision>>
    try {
      decision = await accessSvc.personalAuthorizedRehberDecision(token, orgParam, "contacts.import")
    } catch {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    if (!decision || decision.organization_id !== orgId) throw new Error("REHBER_ACCESS_DENIED")
    const actorType = decision.actor_type ?? ""
    const actorId = decision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("REHBER_ACCESS_DENIED")
    return {
      organizationId: decision.organization_id,
      personId: decision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: decision.role as "owner" | "admin" | "member",
    }
  }
}

function decodeContent(body: { content_base64?: string; content_text?: string }): { buffer: Buffer; byteLength: number; contentHash: string } {
  if (body.content_base64) {
    const buf = Buffer.from(body.content_base64, "base64")
    return { buffer: buf, byteLength: buf.length, contentHash: createHash("sha256").update(buf).digest("hex") }
  }
  const buf = Buffer.from(body.content_text ?? "", "utf8")
  return { buffer: buf, byteLength: buf.length, contentHash: createHash("sha256").update(buf).digest("hex") }
}

async function runImport(
  req: MedusaRequest,
  res: MedusaResponse,
  mode: "preview" | "confirm"
) {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }
  const schema = mode === "preview" ? previewBodySchema : confirmBodySchema
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const body = parsed.data as any
  // REH-K11 fail-closed org authorization BEFORE any organization read:
  // preview duplicate markers must never become a cross-organization
  // existence oracle, and an all-invalid confirm must not succeed unaudited.
  const token = sessionToken(req)
  const svc = access(req)
  const orgId: string = body.organization_id
  let importDecision: Awaited<ReturnType<typeof svc.personalAuthorizedRehberDecision>>
  try {
    importDecision = await svc.personalAuthorizedRehberDecision(token, orgId, "contacts.import")
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!importDecision) {
    return res.status(403).json({ message: "Access denied" })
  }
  // F4 (#770): bounded import/preview rate per organization+person.
  if (!contactsRateAllow(`import:${orgId}:${importDecision.person_id}`, 30)) {
    return res.status(429).json({ message: "Çok fazla istek; biraz bekleyin" })
  }
  const { buffer, byteLength, contentHash } = decodeContent(body)
  if (byteLength > IMPORT_MAX_BYTES) {
    return res.status(413).json({ message: "Dosya boyutu çok büyük" })
  }
  if (mode === "confirm" && body.content_hash !== contentHash) {
    return res.status(409).json({ message: "İçe aktarma içeriği değişti; önizlemeyi yeniden oluşturun" })
  }
  let rows: string[][]
  if (body.format === "xlsx") {
    if (!body.content_base64) {
      return res.status(400).json({ message: "XLSX içeriği base64 olarak gönderilmelidir" })
    }
    try {
      rows = parseXlsxToRows(buffer)
    } catch (e: any) {
      const code = String(e?.message ?? "")
      if (code === "IMPORT_XLSX_TOO_LARGE" || code === "IMPORT_TOO_MANY_ROWS" || code === "IMPORT_TOO_MANY_COLUMNS") {
        return res.status(413).json({ message: "Dosya boyutu veya satır sayısı çok büyük" })
      }
      return res.status(400).json({
        message:
          code === "IMPORT_XLSX_FORMULA"
            ? "Formül içeren XLSX dosyaları içe aktarılamaz"
            : code === "IMPORT_XLSX_MACRO"
              ? "Makro içeren dosyalar içe aktarılamaz"
              : "Geçersiz XLSX dosyası",
      })
    }
  } else {
    const text = buffer.toString("utf8")
    // Reject obvious binary payloads masquerading as csv.
    if (text.includes("\u0000")) {
      return res.status(400).json({ message: "Geçersiz dosya içeriği" })
    }
    try {
      rows = parseCsvWithDelimiter(text).rows
    } catch {
      return res.status(400).json({ message: "Geçersiz CSV dosyası" })
    }
  }
  try {
    assertImportWithinLimits(byteLength, rows.length)
  } catch (e: any) {
    return res.status(413).json({ message: e.message })
  }
  const columnMap = body.column_map as ImportColumnMap
  let validated: ReturnType<typeof validateImportRows>
  try {
    validated = validateImportRows(rows, columnMap)
  } catch (e: any) {
    return res.status(400).json({ message: e.message })
  }

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)

  // Duplicate candidates against existing org contacts (same-org only).
  const existing = await rehberService.listLiveContacts(orgId, {})
  const norm = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "")
  const existingKeys = new Set<string>()
  for (const c of existing) {
    if (norm(c.display_name)) existingKeys.add(`name:${norm(c.display_name)}`)
    if (norm(c.business_email)) existingKeys.add(`email:${norm(c.business_email)}`)
    const phone = norm(c.business_phone).replace(/[^0-9+]/g, "")
    if (phone.length >= 7) existingKeys.add(`phone:${phone}`)
  }

  const previewRows = validated.results.map((r) => {
    if (r.status !== "valid") {
      return { line: r.line, status: r.status, errors: r.errors }
    }
    const v = r.values
    const keys = [
      v.display_name ? `name:${norm(v.display_name)}` : "",
      v.business_email ? `email:${norm(v.business_email)}` : "",
      v.business_phone ? `phone:${norm(v.business_phone).replace(/[^0-9+]/g, "")}` : "",
    ].filter(Boolean)
    const duplicate = keys.some((k) => existingKeys.has(k))
    return {
      line: r.line,
      status: duplicate ? "duplicate_candidate" : "valid",
      values: v,
    }
  })

  if (mode === "preview") {
    return res.json({ headers: validated.headers, rows: previewRows, content_hash: contentHash })
  }

  // Confirm: create only valid, non-duplicate-candidate rows. Idempotent via
  // import_id folded into client_mutation_id per line.
  const importId: string = body.import_id
  const created: Array<{ line: number; id: string }> = []
  const skipped: Array<{ line: number; reason: string }> = []
  const adapter = buildPolicyAAdapter(svc, token, orgId)
  for (const row of previewRows) {
    if (row.status === "duplicate_candidate") {
      skipped.push({ line: row.line, reason: "duplicate_candidate" })
      continue
    }
    if (row.status !== "valid") {
      skipped.push({ line: row.line, reason: row.status })
      continue
    }
    const v = (row as any).values
    try {
      const contact = await rehberService.createContact(
        orgId,
        { ...v, client_mutation_id: `import-${importId}-${row.line}` },
        adapter
      )
      created.push({ line: row.line, id: contact.id })
    } catch (error: any) {
      if (error instanceof RehberInputError) {
        skipped.push({ line: row.line, reason: "invalid" })
        continue
      }
      if (error?.message === "REHBER_ACCESS_DENIED") {
        return res.status(403).json({ message: "Access denied" })
      }
      if (error?.message === "REHBER_PERSON_ALREADY_LINKED") {
        skipped.push({ line: row.line, reason: "duplicate_candidate" })
        continue
      }
      if (error?.message === "REHBER_IDEMPOTENCY_CONFLICT") {
        // REH-050 (#770): same import_id + line with different content is an
        // explicit conflict, never a silent replay or a second create.
        skipped.push({ line: row.line, reason: "idempotency_conflict" })
        continue
      }
      throw error
    }
  }
  return res.json({ created, skipped, total: previewRows.length })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  const action = (req.body as any)?.action
  if (action === "confirm") return runImport(req, res, "confirm")
  return runImport(req, res, "preview")
}
