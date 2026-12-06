import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { DOGRUADRES_QUOTE_MODULE } from "../../../../modules/dogruadres-quote"
import type QuoteModuleService from "../../../../modules/dogruadres-quote/service"
import type { QuoteAuthorizationAdapter } from "../../../../modules/dogruadres-quote/service"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../../modules/dogruadres-vehicle/service"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const quoteIdSchema = z.string().regex(/^daqt_[A-Za-z0-9_-]{1,80}$/)
const formatSchema = z.enum(["pdf", "jpg"])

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
    const activeOrg = orgDecision?.organizations?.[0]
    if (!orgDecision || !activeOrg || orgId !== activeOrg.id) throw new Error("QUOTE_ACCESS_DENIED")
    const actorType = orgDecision.actor_type ?? ""
    const actorId = orgDecision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType) || !actorId) {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
    if (!["owner", "admin", "member"].includes(activeOrg.role)) {
      throw new Error("QUOTE_ACCESS_DENIED")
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

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("X-Content-Type-Options", "nosniff")
  if (!enabled()) return res.status(404).json({ message: "Not found" })

  const parsedOrg = orgIdSchema.safeParse(req.query?.organization)
  const parsedQuote = quoteIdSchema.safeParse(req.query?.quote_id)
  const parsedFmt = formatSchema.safeParse(req.query?.format ?? "pdf")
  const rawVer = req.query?.version
  const parsedVer = rawVer !== undefined && rawVer !== "" ? z.coerce.number().int().min(1).max(2147483647).safeParse(rawVer) : { success: true as const, data: undefined }
  if (!parsedOrg.success || !parsedQuote.success || !parsedFmt.success || !parsedVer.success) {
    return res.status(400).json({ message: "Geçerli kuruluş, teklif kimliği ve format (pdf|jpg) gerekli" })
  }

  const token = sessionToken(req)
  if (!token) return res.status(401).json({ message: "Oturum gerekli" })

  const accessSvc = access(req)
  let preCheck: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
  try {
    preCheck = await accessSvc.personalOrganizations(token, parsedOrg.data)
  } catch {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  if (!preCheck?.organizations?.[0] || preCheck.organizations[0].id !== parsedOrg.data) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }

  const adapter = buildPolicyAAdapter(accessSvc, token, parsedOrg.data)
  const quoteSvc = req.scope.resolve(DOGRUADRES_QUOTE_MODULE) as QuoteModuleService
  let vehicleLabel: string | null = null
  try {
    const qRows = await quoteSvc.listQuotes({ id: parsedQuote.data, organization_id: parsedOrg.data }, { take: 1 })
    const vid = qRows?.[0]?.vehicle_id
    if (vid) {
      const vehicleSvc = req.scope.resolve(DOGRUADRES_VEHICLE_MODULE) as VehicleModuleService
      const vRows = await vehicleSvc.listVehicles({ id: vid, organization_id: parsedOrg.data }, { withDeleted: true, take: 1 })
      const v = vRows?.[0]
      if (v) vehicleLabel = [v.plate || v.vin || v.id, v.make, v.model].filter(Boolean).join(" — ")
    }
  } catch {}

  try {
    const { buffer, contentType, filename } = await quoteSvc.exportQuoteDocument(
      parsedOrg.data,
      parsedQuote.data,
      parsedFmt.data,
      adapter,
      {},
      { versionNumber: parsedVer.data, vehicleLabel }
    )
    res.setHeader("Content-Type", contentType)
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`)
    return res.status(200).send(buffer)
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    if (msg === "QUOTE_ACCESS_DENIED") return res.status(403).json({ message: "Yetkisiz erişim" })
    if (msg === "QUOTE_NOT_FOUND") return res.status(404).json({ message: "Teklif bulunamadı" })
    return res.status(500).json({ message: "Belge oluşturulamadı" })
  }
}
