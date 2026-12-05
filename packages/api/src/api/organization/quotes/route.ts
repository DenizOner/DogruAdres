import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../personal/security"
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
  return async (_operation, orgId) => {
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
    return {
      organizationId: activeOrg.id,
      personId: orgDecision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: activeOrg.role as "owner" | "admin" | "member",
    }
  }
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
  const [page, settings] = await Promise.all([
    quoteSvc.listLiveQuotes(activeOrg.id, vehicleId, { limit: limitRaw, offset: offsetRaw }),
    quoteSvc.getOrgSettings(activeOrg.id),
  ])
  return res.status(200).json({
    organization_id: activeOrg.id,
    role: activeOrg.role,
    settings,
    quotes: page.quotes,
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
      const quote = await quoteSvc.cloneQuote(orgParam, parsedSource.data, adapter)
      return res.status(201).json({ quote })
    }
    const { action: _a, ...rest } = body
    if (typeof rest.vehicle_id === "string" && rest.vehicle_id.length > 0) {
      const parsedVeh = vehicleIdSchema.safeParse(rest.vehicle_id)
      if (!parsedVeh.success) return res.status(400).json({ message: "Geçerli araç kimliği gerekli" })
      const vehicleSvc = req.scope.resolve(DOGRUADRES_VEHICLE_MODULE) as VehicleModuleService
      const vehicles = await vehicleSvc.listVehicles({ id: parsedVeh.data, organization_id: orgParam }, { take: 2 })
      if (!(vehicles || []).some((v: any) => !v.deleted_at)) {
        return res.status(404).json({ message: "Araç bu kuruluşta bulunamadı" })
      }
    }
    if (typeof rest.recipient_contact_id === "string" && rest.recipient_contact_id.length > 0) {
      const rehberSvc = req.scope.resolve(DOGRUADRES_REHBER_MODULE) as RehberModuleService
      const contacts = await rehberSvc.listOrgContacts({
        id: rest.recipient_contact_id,
        organization_id: orgParam,
        deleted_at: null,
      })
      if (!contacts || contacts.length !== 1) {
        return res.status(404).json({ message: "Rehber kişisi bu kuruluşta bulunamadı" })
      }
      if (contacts[0].status !== "active") {
        return res.status(409).json({ message: "Arşivlenen rehber kişisi teklife bağlanamaz" })
      }
    }
    const quote = await quoteSvc.createQuote(orgParam, rest, adapter)
    return res.status(201).json({ quote })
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
      const quote = await quoteSvc.approveQuote(orgParam, quoteId, adapter)
      return res.status(200).json({ quote })
    }
    if (body.action === "transition") {
      const { action: _a, ...rest } = body
      const quote = await quoteSvc.transitionStatus(orgParam, quoteId, rest, adapter)
      return res.status(200).json({ quote })
    }
    if (body.action === "record_send") {
      const { action: _a, ...rest } = body
      if (typeof rest.recipient_contact_id === "string" && rest.recipient_contact_id.length > 0) {
        const rehberSvc = req.scope.resolve(DOGRUADRES_REHBER_MODULE) as RehberModuleService
        const contacts = await rehberSvc.listOrgContacts({
          id: rest.recipient_contact_id,
          organization_id: orgParam,
          deleted_at: null,
        })
        if (!contacts || contacts.length !== 1) {
          return res.status(404).json({ message: "Rehber kişisi bu kuruluşta bulunamadı" })
        }
        if (contacts[0].status !== "active") {
          return res.status(409).json({ message: "Arşivlenen rehber kişisi teklife bağlanamaz" })
        }
      }
      const quote = await quoteSvc.recordSend(orgParam, quoteId, rest, adapter)
      return res.status(200).json({ quote })
    }
    const { action: _a, ...rest } = body
    if (typeof rest.recipient_contact_id === "string" && rest.recipient_contact_id.length > 0) {
      const rehberSvc = req.scope.resolve(DOGRUADRES_REHBER_MODULE) as RehberModuleService
      const contacts = await rehberSvc.listOrgContacts({
        id: rest.recipient_contact_id,
        organization_id: orgParam,
        deleted_at: null,
      })
      if (!contacts || contacts.length !== 1) {
        return res.status(404).json({ message: "Rehber kişisi bu kuruluşta bulunamadı" })
      }
      if (contacts[0].status !== "active") {
        return res.status(409).json({ message: "Arşivlenen rehber kişisi teklife bağlanamaz" })
      }
    }
    const quote = await quoteSvc.updateQuoteVersion(orgParam, quoteId, rest, adapter)
    return res.status(200).json({ quote })
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    if (msg === "QUOTE_ACCESS_DENIED") return res.status(403).json({ message: "Yetkisiz erişim" })
    if (msg === "QUOTE_NOT_FOUND") return res.status(404).json({ message: "Teklif bulunamadı" })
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
    return res.status(500).json({ message: "Teklif silinemedi" })
  }
}
