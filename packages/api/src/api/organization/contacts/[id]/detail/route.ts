import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, enabled, sessionToken } from "../../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../../modules/dogruadres-rehber/service"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../../../modules/dogruadres-vehicle/service"
import { DOGRUADRES_QUOTE_MODULE } from "../../../../../modules/dogruadres-quote"
import type QuoteModuleService from "../../../../../modules/dogruadres-quote/service"
import { mapContactResponse } from "../../route"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const contactIdSchema = z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/)

/** Slice 6 (REH-K09/K12): card-centric read aggregate.
 * Returns the Rehber card plus, when the owning modules are actually
 * available, its vehicle links and quote history (read-only projections;
 * no partner data is copied into Rehber tables). Cross-organization and
 * unauthorized access fail closed with the same 403/404 discipline as the
 * base card routes.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const contactId = req.params.id
  if (!contactIdSchema.safeParse(contactId).success) {
    return res.status(400).json({ message: "Invalid contact ID" })
  }
  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }
  const token = sessionToken(req)
  const svc = access(req)
  let decision: Awaited<ReturnType<typeof svc.personalAuthorizedRehberDecision>>
  try {
    decision = await svc.personalAuthorizedRehberDecision(token, orgParam, "contacts.read")
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!decision) return res.status(403).json({ message: "Access denied" })
  const orgId = decision.organization_id

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const contact = await rehberService.getLiveContact(orgId, contactId)
  if (!contact) return res.status(404).json({ message: "Not found" })

  // #779 G04: dependency failures surface as 502 degradations and are
  // never masked as empty lists. Empty means genuinely no data.
  let vehicleLinks: any[] = []
  try {
    const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
    if (vehicleSvc && typeof vehicleSvc.listVehicleContactLinks === "function") {
      // Vehicle module lists links by vehicle; fetch org links and filter.
      const all = await (vehicleSvc as any).listVehicleContactLinks(orgId, undefined, false)
      vehicleLinks = Array.isArray(all)
        ? all.filter((l: any) => l && l.contact_id === contactId)
        : []
    }
  } catch {
    return res.status(502).json({ message: "Araç bağlantıları yüklenemedi", code: "VEHICLE_LINKS_UNAVAILABLE" })
  }

  const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : 100
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
    return res.status(400).json({ message: "Geçersiz sayfalama parametresi" })
  }
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : null

  // Sender display names (person ids never leave the server), mirroring
  // the quotes route redaction practice. REH-042 (#770): sender names are
  // approximations of GLOBAL Person data — only the verified protected
  // Owner receives them; every other contacts.read caller gets the
  // generic label only (no cross-member directory disclosure).
  const canSeeSenderNames = Boolean((decision as any).is_protected_owner)
  const senderNames = new Map<string, string>()
  if (canSeeSenderNames) {
    try {
      const pg = req.scope.resolve("__pg_connection__") as { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined
      if (pg && typeof pg.raw === "function") {
        const res2 = await pg.raw(
          "SELECT m.person_id, p.display_name FROM da_organization_membership m JOIN da_person p ON p.id = m.person_id WHERE m.organization_id = ? AND m.deleted_at IS NULL AND m.revoked_at IS NULL AND m.status = 'active'",
          [orgId]
        )
        for (const row of res2?.rows ?? []) {
          if (row?.person_id && row?.display_name) senderNames.set(String(row.person_id), String(row.display_name))
        }
      }
    } catch {
      return res.status(502).json({ message: "Teklif geçmişi yüklenemedi", code: "QUOTE_HISTORY_UNAVAILABLE" })
    }
  }

  let quoteHistory: any[] = []
  let quoteHistoryPage: { next_cursor: string | null; has_more: boolean } = { next_cursor: null, has_more: false }
  try {
    const quoteSvc = req.scope.resolve<QuoteModuleService>(DOGRUADRES_QUOTE_MODULE)
    if (!quoteSvc || typeof (quoteSvc as any).listContactQuoteHistory !== "function") {
      throw new Error("QUOTE_HISTORY_UNAVAILABLE")
    }
    // #779 G02+G04: one entry per quote for target and/or send-recipient
    // relations, cursor-paged beyond the former silent 100-row cap.
    const page = await (quoteSvc as any).listContactQuoteHistory(orgId, contactId, { cursor, limit: limitRaw })
    quoteHistoryPage = { next_cursor: page.next_cursor ?? null, has_more: Boolean(page.has_more) }
    quoteHistory = (page.quotes ?? []).map((q: any) => ({
      id: q.id,
      quote_number: q.quote_number,
      title: q.title,
      // The route's status field is the current display projection;
      // persisted lifecycle history is left unchanged in the quote module.
      status: q.effective_status ?? q.status,
      total_kurus: q.total_kurus,
      currency: q.currency,
      target_contact_id: q.target_contact_id ?? null,
      target_name: q.target_name ?? null,
      relation: q.relation,
      sends: (q.sends ?? []).map((s: any) => ({
        version_number: s.version_number,
        recipient_name: s.recipient_name,
        recipient_channel: s.recipient_channel,
        sent_at: s.sent_at,
        sent_by_display_name: s.sent_by_person_id
          ? senderNames.get(String(s.sent_by_person_id)) ?? "Yetkili Gönderici"
          : null,
      })),
      created_at: q.created_at,
      sent_at: q.sent_at ?? null,
    }))
  } catch (error: any) {
    if (String(error?.message ?? "") === "QUOTE_CURSOR_INVALID") {
      return res.status(400).json({ message: "Geçersiz geçmiş imleci" })
    }
    return res.status(502).json({ message: "Teklif geçmişi yüklenemedi", code: "QUOTE_HISTORY_UNAVAILABLE" })
  }

  // S6a/A5: canonical Person projection on the same protected-Owner rule
  // as the list route (REH-042); non-owners keep nulls.
  let personProjection: { display_name: string | null; mobile_phone: string | null } | null = null
  if (canSeeSenderNames && (contact as any).person_id) {
    try {
      const rows = await svc.personalPersonDisplayFields(orgId, [(contact as any).person_id])
      const row = rows?.[0]
      if (row) personProjection = { display_name: row.display_name, mobile_phone: row.mobile_phone }
    } catch {
      return res.status(502).json({ message: "Kişi ayrıntısı yüklenemedi", code: "PERSON_PROJECTION_UNAVAILABLE" })
    }
  }

  return res.json({
    contact: mapContactResponse(contact, personProjection),
    vehicle_links: vehicleLinks,
    quote_history: quoteHistory,
    quote_history_page: quoteHistoryPage,
  })
}
