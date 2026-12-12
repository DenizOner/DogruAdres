import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_QUOTE_MODULE } from "../../../modules/dogruadres-quote"
import type QuoteModuleService from "../../../modules/dogruadres-quote/service"
import type { QuoteAuthorizationAdapter } from "../../../modules/dogruadres-quote/service"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../modules/dogruadres-vehicle/service"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"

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
    // F3 (#780) + #779 approve grant: sensitive quote actions are
    // Owner-only unless this membership holds an effective KM-02/KM-03
    // group/personal grant, proven by a FRESH live read here (the
    // service-layer assertActor_ backstop still requires Owner OR this
    // adapter-proven grant flag on the returned actor). quote.approve
    // is delegable in the central catalog (MEMBER_BASELINE), quote.delete
    // and quote.settings are group-grant-only.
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
    const res = await pg.raw(
      "SELECT name, tax_identifier FROM da_organization WHERE id = ? AND deleted_at IS NULL LIMIT 1",
      [orgParam]
    )
    const row = res?.rows?.[0]
    return {
      legal_name: row?.name ? String(row.name) : null,
      tax_identifier: row?.tax_identifier ? String(row.tax_identifier) : null,
      phone: null,
      address: null,
    }
  } catch {
    return { legal_name: null, tax_identifier: null, phone: null, address: null }
  }
}

async function verifyTargets(
  req: MedusaRequest,
  orgParam: string,
  vehicleId: string | null | undefined,
  contactId: string | null | undefined
): Promise<{ status: number; message: string } | null> {
  if (typeof vehicleId === "string" && vehicleId.length > 0) {
    const parsedVeh = vehicleIdSchema.safeParse(vehicleId)
    if (!parsedVeh.success) return { status: 400, message: "Geçerli araç kimliği gerekli" }
    const vehicleSvc = req.scope.resolve(DOGRUADRES_VEHICLE_MODULE) as VehicleModuleService
    const vehicles = await vehicleSvc.listVehicles({ id: parsedVeh.data, organization_id: orgParam }, { take: 2 })
    if (!(vehicles || []).some((v: any) => !v.deleted_at)) {
      return { status: 404, message: "Araç bu kuruluşta bulunamadı" }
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
      return { status: 404, message: "Rehber kişisi bu kuruluşta bulunamadı" }
    }
    if (contacts[0].status !== "active") {
      return { status: 409, message: "Arşivlenen rehber kişisi teklife bağlanamaz" }
    }
  }
  return null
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

  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  const limitRaw = req.query?.limit !== undefined ? Number(req.query.limit) : 100
  const offsetRaw = req.query?.offset !== undefined ? Number(req.query.offset) : 0
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 || !Number.isInteger(offsetRaw) || offsetRaw < 0) {
    return res.status(400).json({ message: "Geçersiz sayfalama parametresi" })
  }
  let contactId: string | null = null
  if (req.query?.recipient_contact_id !== undefined && req.query.recipient_contact_id !== "") {
    const v = String(req.query.recipient_contact_id)
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(v)) return res.status(400).json({ message: "Geçerli rehber kişi kimliği gerekli" })
    contactId = v
  }
  const [page, settings, names] = await Promise.all([
    quoteSvc.listLiveQuotes(activeOrg.id, vehicleId, { limit: limitRaw, offset: offsetRaw, recipientContactId: contactId }),
    quoteSvc.getOrgSettings(activeOrg.id),
    resolveDisplayNames(req, orgParam),
  ])
  // #779 Slice 2: append-only send history read surface. Requested per
  // quote via ?quote_id=..&sends=1; sender person ids are never exposed
  // (display names only, same redaction as sanitizeQuoteForClient).
  const sendsByQuote: Record<string, unknown[]> = {}
  const wantSends = new Set<string>()
  if (req.query?.sends === "1" && req.query?.quote_id) {
    const ids = String(req.query.quote_id).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100)
    for (const id of ids) if (/^daqt_[A-Za-z0-9_-]{1,80}$/.test(id)) wantSends.add(id)
  }
  await Promise.all(
    [...wantSends].map(async (id) => {
      const rows = await quoteSvc.listQuoteSendHistory(activeOrg.id, id)
      sendsByQuote[id] = (rows || []).map((r: any) => ({
        version_number: r.version_number,
        recipient_name: r.recipient_name,
        recipient_contact_id: r.recipient_contact_id ?? null,
        recipient_channel: r.recipient_channel,
        sent_at: r.sent_at,
        sent_by_display_name: names.get(String(r.sent_by_person_id)) || "Yetkili Gönderici",
      }))
    })
  )
  return res.status(200).json({
    organization_id: activeOrg.id,
    role: activeOrg.role,
    settings,
    quotes: page.quotes.map((q: any) => ({ ...sanitizeQuoteForClient(q, names), sends: sendsByQuote[String(q.id)] ?? [] })),
    quote_sends: sendsByQuote,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.has_more,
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
      const srcRows = await quoteSvc.listQuotes({ id: parsedSource.data, organization_id: orgParam }, { take: 1 })
      const src = (srcRows || []).find((r: any) => !r.deleted_at)
      if (!src) return res.status(404).json({ message: "Teklif bulunamadı" })
      const srcTargetErr = await verifyTargets(req, orgParam, src.vehicle_id, src.recipient_contact_id)
      if (srcTargetErr) return res.status(srcTargetErr.status).json({ message: srcTargetErr.message })
      const [quote, names] = await Promise.all([
        quoteSvc.cloneQuote(orgParam, parsedSource.data, adapter, {}, {
          idempotencyKey: typeof body.idempotency_key === "string" ? body.idempotency_key : undefined,
          companySnapshot: await resolveCompanySnapshot(req, orgParam),
        }),
        resolveDisplayNames(req, orgParam),
      ])
      return res.status(201).json({ quote: sanitizeQuoteForClient(quote, names) })
    }
    const { action: _a, ...rest } = body
    const targetErr = await verifyTargets(
      req,
      orgParam,
      typeof rest.vehicle_id === "string" ? rest.vehicle_id : null,
      typeof rest.recipient_contact_id === "string" ? rest.recipient_contact_id : null
    )
    if (targetErr) return res.status(targetErr.status).json({ message: targetErr.message })
    const [quote, names] = await Promise.all([
      quoteSvc.createQuote(orgParam, rest, adapter, {}, await resolveCompanySnapshot(req, orgParam)),
      resolveDisplayNames(req, orgParam),
    ])
    return res.status(201).json({ quote: sanitizeQuoteForClient(quote, names) })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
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
      const nextContactId = rest.recipient_contact_id !== undefined ? (rest.recipient_contact_id as string | null) : existing.recipient_contact_id
      const targetErr = await verifyTargets(req, orgParam, existing.vehicle_id, nextContactId)
      if (targetErr) return res.status(targetErr.status).json({ message: targetErr.message })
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
    const nextContactId = rest.recipient_contact_id !== undefined ? (rest.recipient_contact_id as string | null) : existing.recipient_contact_id
    const nextVehicleId = rest.vehicle_id !== undefined ? (rest.vehicle_id as string | null) : existing.vehicle_id
    const targetErr = await verifyTargets(req, orgParam, nextVehicleId, nextContactId)
    if (targetErr) return res.status(targetErr.status).json({ message: targetErr.message })
    const [quote, names] = await Promise.all([
      quoteSvc.updateQuoteVersion(orgParam, quoteId, rest, adapter, {}, await resolveCompanySnapshot(req, orgParam)),
      resolveDisplayNames(req, orgParam),
    ])
    return res.status(200).json({ quote: sanitizeQuoteForClient(quote, names) })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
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
