import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"
import { mapContactResponse } from "../route"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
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
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const groups = await rehberService.listDuplicateCandidates(decision.organization_id)
  return res.json({
    candidates: groups.map((group: any[]) => ({ contacts: group.map((c: any) => mapContactResponse(c)) })),
  })
}
