import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_QUOTE_MODULE } from "../../../modules/dogruadres-quote"
import type QuoteModuleService from "../../../modules/dogruadres-quote/service"
import {
  quoteHasUnknownLegacyTarget_,
  trustedQuoteTarget_,
  decodeQuoteCursor,
  type QuoteAuthorizationAdapter,
} from "../../../modules/dogruadres-quote/service"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../modules/dogruadres-vehicle/service"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"
import { idempotencyKeySchema, missingQuoteCompanyFields, type QuoteCompanyField } from "../../../modules/dogruadres-quote/validation"

export const QUOTE_COMPANY_FIELD_LABELS: Record<QuoteCompanyField, string> = {
  legal_name: "Resmî ticari unvan",
  tax_identifier: "Vergi numarası",
  phone: "Şirket telefonu",
  address: "Resmî şirket adresi",
}

export function parseQuoteCompanyIncomplete(msg: string): QuoteCompanyField[] | null {
  const match = msg.match(/^QUOTE_COMPANY_INCOMPLETE:([a-z_,]+)$/)
  if (!match) return null
  const fields = match[1].split(",").filter((f): f is QuoteCompanyField => f in QUOTE_COMPANY_FIELD_LABELS)
  return fields.length ? fields : null
}

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const vehicleIdSchema = z.string().regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)
const quoteIdSchema = z.string().regex(/^daqt_[A-Za-z0-9_-]{1,80}$/)

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): QuoteAuthorizationAdapter {
  return async (operation, orgId) => {
    let orgDecision: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
    try {
      orgDecision = await accessSvc.personalOrganizations(token, orgParam)
    } catch {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
    if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
    const activeOrg = orgDecision.organizations[0]
    if (orgId !== activeOrg.id) throw new Error("QUOTE_ACCESS_DENIED")
    const actorType = orgDecision.actor_type ?? ""
    const actorId = orgDecision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("QUOTE_ACCESS_DENIED")
    if (!["owner", "admin", "member"].includes(activeOrg.role)) throw new Error("QUOTE_ACCESS_DENIED")
    // Approval is deliberately separate from quote.update (#779). Non-Owners
    // must hold the current audited KM-02/KM-03 quote.approve grant; delete and
    // settings retain their own distinct permissions. The service repeats this gate.
    if (
      (operation === "delete" || operation === "settings" || operation === "approve") &&
      activeOrg.role !== "owner"
    ) {
      const membershipId = (activeOrg as any).membership_id ?? (activeOrg as any).id
      let granted = false
      try {
        granted = typeof membershipId === "string" &&
          await accessSvc.personalEffectivePermission(
            membershipId,
            operation === "delete" ? "quote.delete" : operation === "settings" ? "quote.settings" : "quote.approve",
          )
      } catch {
        granted = false
      }
      if (!granted) throw new Error("QUOTE_ACCESS_DENIED")
      return {
        organizationId: activeOrg.id,
        personId: orgDecision.person_id,
        actorType: actorType as "user" | "member" | "customer",
        actorId,
        role: activeOrg.role as "owner" | "admin" | "member",
        // Adapter-proven grant marker consumed by service assertActor_.
        ...( { grantedViaPermissionGroups: true } as object ),
      } as any
    }
    return {
      organizationId: activeOrg.id,
      personId: orgDecision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: activeOrg.role as "owner" | "admin" | "member",
    }
  }
}

async function resolveDisplayNames(
  req: MedusaRequest,
  orgParam: string
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const pg = req.scope.resolve("__pg_connection__") as { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined
  if (pg && typeof pg.raw === "function") {
    // #761/GAP-FND-INT-06: only CURRENT active memberships contribute display
    // names (revoked members excluded); failures surface as 503 instead of
    // silently degrading attribution.
    const res = await pg.raw(
      "SELECT m.person_id, p.display_name FROM da_organization_membership m JOIN da_person p ON p.id = m.person_id WHERE m.organization_id = ? AND m.deleted_at IS NULL AND m.revoked_at IS NULL AND m.status = 'active'",
      [orgParam]
    )
    for (const row of res?.rows ?? []) {
      if (row?.person_id && row?.display_name) map.set(String(row.person_id), String(row.display_name))
    }
  }
  return map
}

function sanitizeQuoteForClient(q: any, names: Map<string, string>) {
  if (!q || typeof q !== "object") return q
  const {
    created_by_person_id,
    approved_by_person_id,
    sent_by_person_id,
    versions,
    latest_version,
    ...rest
  } = q
  const sanitizeVer = (v: any) => {
    if (!v || typeof v !== "object") return v
    const { created_by_person_id: vCreator, ...vRest } = v
    return {
      ...vRest,
      created_by_display_name: vCreator ? names.get(String(vCreator)) ?? "Yetkili Üye" : null,
    }
  }
  return {
    ...rest,
    created_by_display_name: created_by_person_id ? names.get(String(created_by_person_id)) ?? "Yetkili Üye" : null,
    approved_by_display_name: approved_by_person_id ? names.get(String(approved_by_person_id)) ?? "Yetkili Onaylayıcı" : null,
    sent_by_display_name: sent_by_person_id ? names.get(String(sent_by_person_id)) ?? "Yetkili Gönderici" : null,
    ...(latest_version !== undefined ? { latest_version: sanitizeVer(latest_version) } : {}),
    ...(Array.isArray(versions) ? { versions: versions.map(sanitizeVer) } : {}),
  }
}

async function resolveCompanySnapshot(req: MedusaRequest, orgParam: string) {
  const pg = req.scope.resolve("__pg_connection__") as { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined
  if (!pg || typeof pg.raw !== "function") {
    return { legal_name: null, tax_identifier: null, phone: null, address: null }
  }
  try {
    // #779 G03: the four official fields come from the Organization
    // master record. Display `name` is never substituted as legal name.
    const res = await pg.raw(
      "SELECT legal_name, tax_identifier, company_phone, official_address FROM da_organization WHERE id = ? AND deleted_at IS NULL LIMIT 1",
      [orgParam]
    )
    const row = res?.rows?.[0]
    return {
      legal_name: row?.legal_name ? String(row.legal_name) : null,
      tax_identifier: row?.tax_identifier ? String(row.tax_identifier) : null,
      phone: row?.company_phone ? String(row.company_phone) : null,
      address: row?.official_address ? String(row.official_address) : null,
    }
  } catch (err) {
    // Category B4 closure: with a real pg handle present, a snapshot
    // read failure is an outage, not an incomplete profile — fail
    // closed (propagate) instead of freezing all-null fields onto a
    // new draft version. The pg-absent path above keeps test-stub
    // environments on the all-nulls convenience.
    throw err
  }
}

/** #779 G01: capture the vehicle snapshot from the live row verified
 * for this exact edit; the service freezes it onto the new version. */
async function resolveVehicleSnapshot(
  req: MedusaRequest,
  orgParam: string,
  vehicleId: string | null | undefined,
  // Category B5 closure: when verifyTargets already loaded the live
  // row for this exact request, reuse it instead of a second read.
  verifiedVehicle?: any
) {
  if (!vehicleId) return { plate: null, vin: null, make: null, model: null, model_year: null, label: null }
  let v = verifiedVehicle ?? null
  if (!v) {
    const vehicleSvc = req.scope.resolve(DOGRUADRES_VEHICLE_MODULE) as VehicleModuleService
    const rows = await vehicleSvc.listVehicles({ id: vehicleId, organization_id: orgParam }, { take: 1 })
    v = (rows || []).find((r: any) => !r.deleted_at)
  }
  if (!v) return { plate: null, vin: null, make: null, model: null, model_year: null, label: null }
  const label = [v.plate || v.vin || v.id, v.make, v.model].filter(Boolean).join(" — ")
  return {
    plate: v.plate ?? null,
    vin: v.vin ?? null,
    make: v.make ?? null,
    model: v.model ?? null,
    model_year: typeof v.model_year === "number" ? v.model_year : null,
    label: label || null,
  }
}

async function verifyTargets(
  req: MedusaRequest,
  orgParam: string,
  vehicleId: string | null | undefined,
  contactId: string | null | undefined
): Promise<{ error: { status: number; message: string } | null; vehicle: any | null }> {
  let vehicle: any | null = null
  if (typeof vehicleId === "string" && vehicleId.length > 0) {
    const parsedVeh = vehicleIdSchema.safeParse(vehicleId)
    if (!parsedVeh.success) return { error: { status: 400, message: "Geçerli araç kimliği gerekli" }, vehicle: null }
    const vehicleSvc = req.scope.resolve(DOGRUADRES_VEHICLE_MODULE) as VehicleModuleService
    const vehicles = await vehicleSvc.listVehicles({ id: parsedVeh.data, organization_id: orgParam }, { take: 2 })
    vehicle = (vehicles || []).find((v: any) => !v.deleted_at) ?? null
    if (!vehicle) {
      return { error: { status: 404, message: "Araç bu kuruluşta bulunamadı" }, vehicle: null }
    }
  }
  if (typeof contactId === "string" && contactId.length > 0) {
    const rehberSvc = req.scope.resolve(DOGRUADRES_REHBER_MODULE) as RehberModuleService
    const contacts = await rehberSvc.listOrgContacts({
      id: contactId,
      organization_id: orgParam,
      deleted_at: null,
    })
    if (!contacts || contacts.length !== 1) {
      return { error: { status: 404, message: "Rehber kişisi bu kuruluşta bulunamadı" }, vehicle }
    }
    if (contacts[0].status !== "active") {
      return { error: { status: 409, message: "Arşivlenen rehber kişisi teklife bağlanamaz" }, vehicle }
    }
  }
  return { error: null, vehicle }
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(404).json({ message: "Not found" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization)
  if (!parsedOrg.success) return res.status(400).json({ message: "Geçerli kuruluş kimliği gerekli" })
  const orgParam = parsedOrg.data

  let vehicleId: string | null = null
  if (req.query?.vehicle_id !== undefined && req.query.vehicle_id !== "") {
    const parsedVeh = vehicleIdSchema.safeParse(req.query.vehicle_id)
    if (!parsedVeh.success) return res.status(400).json({ message: "Geçerli araç kimliği gerekli" })
    vehicleId = parsedVeh.data
  }

  const token = sessionToken(req)
  if (!token) return res.status(401).json({ message: "Oturum gerekli" })

  const accessSvc = access(req)
  let orgDecision: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
  try {
    orgDecision = await accessSvc.personalOrganizations(token, orgParam)
  } catch {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  const activeOrg = orgDecision?.organizations?.[0]
  if (!activeOrg || activeOrg.id !== orgParam) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }

  // The UI may only offer approval to an active protected Owner or a
  // non-Owner whose current audited group/personal quote.approve grant
  // is effective. Mutation routes still re-check the permission at write time.
  let canApprove = activeOrg.role === "owner"
  if (!canApprove) {
    const membershipId = (activeOrg as any).membership_id
    try {
      canApprove = typeof membershipId === "string" &&
        await accessSvc.personalEffectivePermission(membershipId, "quote.approve")
    } catch {
      canApprove = false
    }
  }

  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  const limitRaw = req.query?.limit !== undefined ? Number(req.query.limit) : 100
  const offsetRaw = req.query?.offset !== undefined ? Number(req.query.offset) : 0
  const cursorRaw = req.query?.cursor
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 || !Number.isInteger(offsetRaw) || offsetRaw < 0) {
    return res.status(400).json({ message: "Geçersiz sayfalama parametresi" })
  }
  if (cursorRaw !== undefined && (typeof cursorRaw !== "string" || cursorRaw.length > 512)) {
    return res.status(400).json({ message: "Geçersiz teklif listesi imleci" })
  }
  try {
    decodeQuoteCursor(cursorRaw)
  } catch {
    return res.status(400).json({ message: "Geçersiz teklif listesi imleci" })
  }
  // New clients without an explicit offset use stable keyset pagination.
  // Supplying offset keeps the previous API contract available.
  const useCursor = cursorRaw !== undefined || req.query?.offset === undefined
  let contactId: string | null = null
  // #779 G02: recipient_contact_id query name is kept for compatibility
  // but now selects by commercial TARGET; target_contact_id is the
  // explicit alias.
  const rawContactFilter = req.query?.target_contact_id ?? req.query?.recipient_contact_id
  if (rawContactFilter !== undefined && rawContactFilter !== "") {
    const v = String(rawContactFilter)
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(v)) return res.status(400).json({ message: "Geçerli rehber kişi kimliği gerekli" })
    contactId = v
  }
  // Initialize explicitly so the coverage report can attribute this
  // runtime binding; a type-only declaration emits no JavaScript statement.
  let page: Awaited<ReturnType<QuoteModuleService["listLiveQuotes"]>> = undefined as unknown as Awaited<ReturnType<QuoteModuleService["listLiveQuotes"]>>
  try {
    // The module service has no guaranteed request-scoped PostgreSQL handle.
    // Pass the same Medusa connection used by this route's other SQL reads so
    // keyset pagination works in the real HTTP/Chrome runtime, not only tests.
    const pageConnection = useCursor
      ? req.scope.resolve("__pg_connection__") as { raw?: (sql: string, params: unknown[]) => Promise<any> }
      : undefined
    page = await quoteSvc.listLiveQuotes(
      activeOrg.id,
      vehicleId,
      useCursor
        ? { limit: limitRaw, cursor: (cursorRaw as string | undefined) ?? null, useCursor: true, targetContactId: contactId }
        : { limit: limitRaw, offset: offsetRaw, targetContactId: contactId },
      pageConnection
    )
  } catch (err: any) {
    const message = String(err?.message ?? "")
    if (message === "QUOTE_CURSOR_INVALID") {
      return res.status(400).json({ message: "Geçersiz teklif listesi imleci" })
    }
    if (message === "QUOTE_HISTORY_PG_UNAVAILABLE" || message === "QUOTE_CURSOR_ROW_INVALID") {
      return res.status(503).json({ message: "Teklif listesi sayfalama hizmeti kullanılamıyor" })
    }
    throw err
  }
  const [settings, names, companySnapshot] = await Promise.all([
    quoteSvc.getOrgSettings(activeOrg.id),
    resolveDisplayNames(req, orgParam),
    resolveCompanySnapshot(req, orgParam),
  ])
  const companyProfile = {
    ...companySnapshot,
    missing_fields: missingQuoteCompanyFields(companySnapshot),
  }
  // #779 Slice 2: append-only send history read surface. Requested per
  // quote via ?quote_id=..&sends=1; sender person ids are never exposed
  // (display names only, same redaction as sanitizeQuoteForClient).
  const sendsByQuote: Record<string, unknown[]> = {}
  const wantSends = new Set<string>()
  if (req.query?.sends === "1" && req.query?.quote_id) {
    const ids = String(req.query.quote_id).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100)
    for (const id of ids) if (/^daqt_[A-Za-z0-9_-]{1,80}$/.test(id)) wantSends.add(id)
  }
  // #779 G04: send history is cursor-paged (?sends_limit=, ?sends_cursor=).
  // quote_sends[id] stays the requested page array for compatibility;
  // quote_sends_page[id] additionally carries next_cursor/has_more.
  const sendsPages: Record<string, { sends: unknown[]; next_cursor: string | null; has_more: boolean }> = {}
  const sendsLimitRaw = req.query?.sends_limit !== undefined ? Number(req.query.sends_limit) : 100
  const sendsCursor = typeof req.query?.sends_cursor === "string" ? req.query.sends_cursor : null
  if (!Number.isInteger(sendsLimitRaw) || sendsLimitRaw < 1 || sendsLimitRaw > 100) {
    return res.status(400).json({ message: "Geçersiz gönderim geçmişi sayfalama parametresi" })
  }
  try {
    await Promise.all(
      [...wantSends].map(async (id) => {
        const pageRows = await quoteSvc.listQuoteSendHistory(activeOrg.id, id, { cursor: sendsCursor, limit: sendsLimitRaw })
        const mapped = (pageRows.sends || []).map((r: any) => ({
          version_number: r.version_number,
          recipient_name: r.recipient_name,
          recipient_contact_id: r.recipient_contact_id ?? null,
          recipient_channel: r.recipient_channel,
          sent_at: r.sent_at,
          sent_by_display_name: names.get(String(r.sent_by_person_id)) || "Yetkili Gönderici",
        }))
        sendsByQuote[id] = mapped
        sendsPages[id] = { sends: mapped, next_cursor: pageRows.next_cursor, has_more: pageRows.has_more }
      })
    )
  } catch (err: any) {
    if (String(err?.message ?? "") === "QUOTE_CURSOR_INVALID") {
      return res.status(400).json({ message: "Geçersiz gönderim geçmişi imleci" })
    }
    throw err
  }
  return res.status(200).json({
    organization_id: activeOrg.id,
    role: activeOrg.role,
    permissions: { can_approve: canApprove },
    settings,
    company_profile: companyProfile,
    quotes: page.quotes.map((q: any) => ({
      ...sanitizeQuoteForClient(q, names),
      sends: sendsByQuote[String(q.id)] ?? [],
      // The four-eyes UI hint is derived without returning the creator's Person ID.
      can_approve: canApprove && typeof orgDecision?.person_id === "string" &&
        q.created_by_person_id !== orgDecision.person_id,
    })),
    quote_sends: sendsByQuote,
    quote_sends_page: sendsPages,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
    next_cursor: page.next_cursor ?? null,
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(404).json({ message: "Not found" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization)
  if (!parsedOrg.success) return res.status(400).json({ message: "Geçerli kuruluş kimliği gerekli" })
  const orgParam = parsedOrg.data

  const token = sessionToken(req)
  if (!token) return res.status(401).json({ message: "Oturum gerekli" })
  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "CSRF doğrulaması başarısız" })

  const accessSvc = access(req)
  let preCheck: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
  try {
    preCheck = await accessSvc.personalOrganizations(token, orgParam)
  } catch {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  if (!preCheck?.organizations?.[0] || preCheck.organizations[0].id !== orgParam) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }

  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  const body = (req.body ?? {}) as Record<string, unknown>

  try {
    if (body.action === "update_settings") {
      const { action: _a, ...rest } = body
      const settings = await quoteSvc.updateOrgSettings(orgParam, rest, adapter)
      return res.status(200).json({ settings })
    }
    if (body.action === "clone") {
      const parsedSource = quoteIdSchema.safeParse(body.source_quote_id)
      if (!parsedSource.success) return res.status(400).json({ message: "Geçerli kaynak teklif kimliği gerekli" })
      // Explicit initialization gives the guard a concrete executable statement
      // that remains visible in the strict line-coverage report.
      let cloneIdempotencyKey: string | undefined = undefined
      if (body.idempotency_key !== undefined) {
        const parsedIdempotencyKey = idempotencyKeySchema.safeParse(body.idempotency_key)
        if (!parsedIdempotencyKey.success) {
          return res.status(400).json({ message: "Geçerli işlem anahtarı gerekli" })
        }
        cloneIdempotencyKey = parsedIdempotencyKey.data
      }
      const srcRows = await quoteSvc.listQuotes({ id: parsedSource.data, organization_id: orgParam }, { take: 1 })
      const src = (srcRows || []).find((r: any) => !r.deleted_at)
      if (!src) return res.status(404).json({ message: "Teklif bulunamadı" })
      if (!src.vehicle_id && quoteHasUnknownLegacyTarget_(src)) {
        return res.status(400).json({ message: "Geçersiz teklif verisi" })
      }
      const srcTrusted = trustedQuoteTarget_(src)
      const srcTarget = await verifyTargets(
        req,
        orgParam,
        src.vehicle_id,
        quoteHasUnknownLegacyTarget_(src) ? null : srcTrusted.contactId
      )
      if (srcTarget.error) return res.status(srcTarget.error.status).json({ message: srcTarget.error.message })
      const [quote, names] = await Promise.all([
        quoteSvc.cloneQuote(orgParam, parsedSource.data, adapter, {}, {
          idempotencyKey: cloneIdempotencyKey,
          companySnapshot: await resolveCompanySnapshot(req, orgParam),
        }),
        resolveDisplayNames(req, orgParam),
      ])
      return res.status(201).json({ quote: sanitizeQuoteForClient(quote, names) })
    }
    const { action: _a, ...rest } = body
    const createTargetId =
      typeof rest.target_contact_id === "string"
        ? rest.target_contact_id
        : typeof rest.recipient_contact_id === "string"
          ? rest.recipient_contact_id
          : null
    const targetCheck = await verifyTargets(
      req,
      orgParam,
      typeof rest.vehicle_id === "string" ? rest.vehicle_id : null,
      createTargetId
    )
    if (targetCheck.error) return res.status(targetCheck.error.status).json({ message: targetCheck.error.message })
    const [quote, names] = await Promise.all([
      quoteSvc.createQuote(
        orgParam,
        rest,
        adapter,
        {},
        await resolveCompanySnapshot(req, orgParam),
        await resolveVehicleSnapshot(req, orgParam, typeof rest.vehicle_id === "string" ? rest.vehicle_id : null, targetCheck.vehicle ?? undefined)
      ),
      resolveDisplayNames(req, orgParam),
    ])
    return res.status(201).json({ quote: sanitizeQuoteForClient(quote, names) })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    if (msg === "QUOTE_IDEMPOTENCY_CONFLICT") {
      return res.status(409).json({
        message: "Bu işlem anahtarı farklı veya doğrulanamayan bir istekle kullanıldı; yeni bir anahtar kullanın",
        code: "QUOTE_IDEMPOTENCY_CONFLICT",
      })
    }
    if (msg === "QUOTE_ACCESS_DENIED") return res.status(403).json({ message: "Yetkisiz erişim" })
    if (msg === "QUOTE_NOT_FOUND") return res.status(404).json({ message: "Teklif bulunamadı" })
    if (msg === "QUOTE_TARGET_REQUIRED" || err?.name === "ZodError") {
      return res.status(400).json({ message: "Geçersiz teklif verisi" })
    }
    return res.status(500).json({ message: "Teklif işlemi tamamlanamadı" })
  }
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(404).json({ message: "Not found" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization)
  const parsedQuote = quoteIdSchema.safeParse(req.query?.quote_id)
  if (!parsedOrg.success || !parsedQuote.success) {
    return res.status(400).json({ message: "Geçerli kuruluş ve teklif kimliği gerekli" })
  }
  const orgParam = parsedOrg.data
  const quoteId = parsedQuote.data

  const token = sessionToken(req)
  if (!token) return res.status(401).json({ message: "Oturum gerekli" })
  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "CSRF doğrulaması başarısız" })

  const accessSvc = access(req)
  let preCheck: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
  try {
    preCheck = await accessSvc.personalOrganizations(token, orgParam)
  } catch {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  if (!preCheck?.organizations?.[0] || preCheck.organizations[0].id !== orgParam) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }

  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  const body = (req.body ?? {}) as Record<string, unknown>

  try {
    if (body.action === "approve") {
      const { action: _a, ...rest } = body
      const [quote, names] = await Promise.all([
        quoteSvc.approveQuote(orgParam, quoteId, adapter, {}, rest),
        resolveDisplayNames(req, orgParam),
      ])
      return res.status(200).json({ quote: sanitizeQuoteForClient(quote, names) })
    }
    if (body.action === "transition") {
      const { action: _a, ...rest } = body
      const [quote, names] = await Promise.all([
        quoteSvc.transitionStatus(orgParam, quoteId, rest, adapter),
        resolveDisplayNames(req, orgParam),
      ])
      return res.status(200).json({ quote: sanitizeQuoteForClient(quote, names) })
    }
    if (body.action === "record_send") {
      const { action: _a, ...rest } = body
      const existingRows = await quoteSvc.listQuotes({ id: quoteId, organization_id: orgParam }, { take: 1 })
      const existing = (existingRows || []).find((r: any) => !r.deleted_at)
      if (!existing) return res.status(404).json({ message: "Teklif bulunamadı" })
      // #779 G02: an omitted send recipient stays empty (name-only send);
      // it never silently defaults to the quote target again.
      const nextContactId = rest.recipient_contact_id !== undefined ? (rest.recipient_contact_id as string | null) : null
      const targetCheck = await verifyTargets(req, orgParam, null, nextContactId)
      if (targetCheck.error) return res.status(targetCheck.error.status).json({ message: targetCheck.error.message })
      const [quote, names] = await Promise.all([
        quoteSvc.recordSend(orgParam, quoteId, rest, adapter),
        resolveDisplayNames(req, orgParam),
      ])
      return res.status(200).json({ quote: sanitizeQuoteForClient(quote, names) })
    }
    const { action: _a, ...rest } = body
    const existingRows = await quoteSvc.listQuotes({ id: quoteId, organization_id: orgParam }, { take: 1 })
    const existing = (existingRows || []).find((r: any) => !r.deleted_at)
    if (!existing) return res.status(404).json({ message: "Teklif bulunamadı" })
    const nextContactId =
      rest.target_contact_id !== undefined
        ? (rest.target_contact_id as string | null)
        : rest.recipient_contact_id !== undefined
          ? (rest.recipient_contact_id as string | null)
          : trustedQuoteTarget_(existing).contactId
    const nextVehicleId = rest.vehicle_id !== undefined ? (rest.vehicle_id as string | null) : existing.vehicle_id
    const targetCheck = await verifyTargets(req, orgParam, nextVehicleId, nextContactId)
    if (targetCheck.error) return res.status(targetCheck.error.status).json({ message: targetCheck.error.message })
    // Always resolve the (already verifyTargets-checked) vehicle's
    // current snapshot fields; the service decides capture vs carry —
    // a legacy pre-G01 version with an unchanged vehicle must capture
    // now, while versions with a snapshot carry it verbatim and ignore
    // this input (#779 G01 Denetçi A4).
    const [quote, names] = await Promise.all([
      quoteSvc.updateQuoteVersion(
        orgParam,
        quoteId,
        rest,
        adapter,
        {},
        await resolveCompanySnapshot(req, orgParam),
        nextVehicleId ? await resolveVehicleSnapshot(req, orgParam, nextVehicleId, targetCheck.vehicle ?? undefined) : undefined
      ),
      resolveDisplayNames(req, orgParam),
    ])
    return res.status(200).json({ quote: sanitizeQuoteForClient(quote, names) })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    if (msg === "QUOTE_SEND_IDEMPOTENCY_CONFLICT") {
      return res.status(409).json({
        message: "Bu gönderim anahtarı farklı bir gönderimle kullanıldı; yeni gönderim için yeni anahtar kullanın",
        code: "QUOTE_SEND_IDEMPOTENCY_CONFLICT",
      })
    }
    const companyMissing = parseQuoteCompanyIncomplete(msg)
    if (companyMissing) {
      return res.status(409).json({
        message: `Kurumsal bilgiler eksik (${companyMissing.map((f) => QUOTE_COMPANY_FIELD_LABELS[f]).join(", ")}); şirket profilini tamamlayıp yeni sürüm oluşturun`,
        missing_fields: companyMissing,
        code: "QUOTE_COMPANY_INCOMPLETE",
      })
    }
    if (msg === "QUOTE_ACCESS_DENIED") return res.status(403).json({ message: "Yetkisiz erişim" })
    if (msg === "QUOTE_NOT_FOUND") return res.status(404).json({ message: "Teklif bulunamadı" })
    if (msg === "QUOTE_VERSION_CONFLICT") {
      return res.status(409).json({ message: "Teklif başka bir oturumda güncellendi; lütfen yenileyip tekrar deneyin" })
    }
    if (msg === "QUOTE_SELF_APPROVAL_FORBIDDEN") {
      return res.status(403).json({ message: "Teklifinizi kendiniz onaylayamazsınız; başka bir yetkili onayı gereklidir" })
    }
    if (msg === "QUOTE_EXPIRED") {
      return res.status(409).json({ message: "Teklifin geçerlilik süresi dolmuş; yeni sürüm oluşturup geçerliliği uzatın" })
    }
    if (msg === "QUOTE_INVALID_TRANSITION") {
      return res.status(409).json({ message: "Bu durum geçişi tanımlı değildir" })
    }
    if (msg === "QUOTE_ITEMS_REQUIRED" || msg === "QUOTE_VERSION_NOT_FOUND") {
      return res.status(409).json({ message: "Teklif sürümü eksik veya kalemsiz; işlem tamamlanamadı" })
    }
    if (msg === "QUOTE_APPROVAL_REQUIRED") {
      return res.status(409).json({ message: "Gönderim öncesi teklif onayı gereklidir" })
    }
    if (msg === "QUOTE_APPROVAL_INVALID_STATE") {
      return res.status(409).json({ message: "Yalnızca taslak durumundaki teklif onaylanabilir" })
    }
    if (msg === "QUOTE_TARGET_REQUIRED" || err?.name === "ZodError") {
      return res.status(400).json({ message: "Geçersiz teklif verisi" })
    }
    return res.status(500).json({ message: "Teklif güncellenemedi" })
  }
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(404).json({ message: "Not found" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization)
  const parsedQuote = quoteIdSchema.safeParse(req.query?.quote_id)
  if (!parsedOrg.success || !parsedQuote.success) {
    return res.status(400).json({ message: "Geçerli kuruluş ve teklif kimliği gerekli" })
  }
  const orgParam = parsedOrg.data
  const quoteId = parsedQuote.data

  const token = sessionToken(req)
  if (!token) return res.status(401).json({ message: "Oturum gerekli" })
  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "CSRF doğrulaması başarısız" })

  const accessSvc = access(req)
  let preCheck: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
  try {
    preCheck = await accessSvc.personalOrganizations(token, orgParam)
  } catch {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  if (!preCheck?.organizations?.[0] || preCheck.organizations[0].id !== orgParam) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }

  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  try {
    await quoteSvc.deleteQuote(orgParam, quoteId, adapter)
    return res.status(200).json({ deleted: true, quote_id: quoteId })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    if (msg === "QUOTE_ACCESS_DENIED") return res.status(403).json({ message: "Yetkisiz erişim" })
    if (msg === "QUOTE_NOT_FOUND") return res.status(404).json({ message: "Teklif bulunamadı" })
    if (msg === "QUOTE_DELETE_FORBIDDEN") {
      return res.status(409).json({ message: "Onaylanmış veya gönderilmiş teklif silinemez; iptal edin" })
    }
    return res.status(500).json({ message: "Teklif silinemedi" })
  }
}
