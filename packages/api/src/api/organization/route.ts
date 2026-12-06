import { randomBytes } from "node:crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { enabled } from "../../infrastructure/http/security"
import { renderOrganizationConsole } from "../../workspaces/shared/composition/console-view"

export const AUTHENTICATE = false

export const GET = async (_req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("Referrer-Policy", "no-referrer")
  res.setHeader("X-Content-Type-Options", "nosniff")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const nonce = randomBytes(16).toString("base64")
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  )
  return res.type("html").send(renderOrganizationConsole(nonce))
}
