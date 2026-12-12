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

  let vehicleLinks: any[] = []
  try {
    const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
    if (vehicleSvc && typeof vehicleSvc.listVehicleContactLinks === "function") {
      // Vehicle module lists links by vehicle; fetch org links and filter.
      const all = await (vehicleSvc as any).listVehicleContactLinks(orgId, undefined, false).catch(() => [])
      vehicleLinks = Array.isArray(all)
        ? all.filter((l: any) => l && l.contact_id === contactId)
        : []
    }
  } catch {
    vehicleLinks = []
  }

  let quoteHistory: any[] = []
  try {
    const quoteSvc = req.scope.resolve<QuoteModuleService>(DOGRUADRES_QUOTE_MODULE)
    if (quoteSvc && typeof (quoteSvc as any).listQuotes === "function") {
      const quotes = await (quoteSvc as any).listQuotes(
        { organization_id: orgId, recipient_contact_id: contactId },
        { take: 100, order: { created_at: "DESC" } }
      )
      quoteHistory = Array.isArray(quotes)
        ? quotes.map((q: any) => ({
            id: q.id,
            quote_number: q.quote_number,
            title: q.title,
            status: q.status,
            total_kurus: q.total_kurus,
            currency: q.currency,
            recipient_name: q.recipient_name ?? null,
            created_at: q.created_at,
            sent_at: q.sent_at ?? null,
          }))
        : []
    }
  } catch {
    quoteHistory = []
  }

  return res.json({
    contact: mapContactResponse(contact),
    vehicle_links: vehicleLinks,
    quote_history: quoteHistory,
  })
}
