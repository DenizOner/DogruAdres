import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { access, enabled, sessionToken } from "../../../infrastructure/http/security"
export const AUTHENTICATE = false
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  const id = req.query.id
  // Scope is established by the server-held session; no client-provided role,
  // actor, Organization override or implicit Query option is accepted.
  if (Object.keys(req.query).some(key => key !== "id") ||
      (id !== undefined && (typeof id !== "string" || !(id.length <= 60 && (/^daorg_[A-Za-z0-9_-]{1,80}$/.test(id) || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))))))
    return res.status(400).json({message:"Invalid input"})
  const result = req.headers['x-da-observe'] === '1'
    ? await access(req).observePersonalOrganizations(sessionToken(req),id)
    : await access(req).personalOrganizations(sessionToken(req),id)
  return result ? res.json(result) : res.status(403).json({message:"Access denied"})
}
