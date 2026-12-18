import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// KM-20 (#780): canonical appearance preferences (server-authoritative
// after login; cookie remains a pre-login helper only).

export const AUTHENTICATE = false

const postBody = z.object({
  ui_locale: z.enum(["tr", "en", "ar"]).optional(),
  display_currency: z.enum(["TRY", "USD", "EUR"]).optional(),
  navigation_country: z.string().trim().length(2).optional(),
  theme_mode: z.enum(["system", "light", "dark"]).optional(),
}).strict()

function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) return { status: 403, message: "Access denied" }
  if (error instanceof MedusaError) {
    if (error.type === MedusaError.Types.FORBIDDEN || error.type === MedusaError.Types.UNAUTHORIZED) return { status: 403, message: "Access denied" }
    if (error.type === MedusaError.Types.NOT_FOUND) return { status: 404, message: "Not found" }
    if (error.type === MedusaError.Types.INVALID_DATA) return { status: 400, message: "Invalid input" }
  }
  return { status: 503, message: "Unavailable" }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  try {
    const preferences = await access(req).personalAppearance(sessionToken(req))
    if (!preferences) return res.status(403).json({ message: "Access denied" })
    return res.json({ preferences })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) return res.status(403).json({ message: "Access denied" })
  const parsed = postBody.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  try {
    const current = await access(req).personalAppearance(sessionToken(req))
    if (!current) return res.status(403).json({ message: "Access denied" })
    const merged = { ...current, ...parsed.data }
    const saved = await access(req).personalSaveAppearance(sessionToken(req), merged)
    if (!saved) return res.status(403).json({ message: "Access denied" })
    return res.json({ preferences: saved })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
