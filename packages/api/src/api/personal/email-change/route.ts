import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// DR-05 (#780): two-step email change. Request requires sensitive
// session; apply requires sensitive session + the single-use token
// emailed to the new address AND that verified address echoed back
// (hash-checked server-side). Canonical email never changes before
// verification; collisions fail closed without existence disclosure.

export const AUTHENTICATE = false

const requestBody = z.object({
  action: z.literal("request"),
  new_email: z.string().trim().min(3).max(254),
}).strict()

const applyBody = z.object({
  action: z.literal("apply"),
  change_id: z.string().min(1).max(128),
  verify_token: z.string().min(1).max(512),
  verified_email: z.string().trim().min(3).max(254),
}).strict()

const cancelBody = z.object({
  action: z.literal("cancel"),
  change_id: z.string().min(1).max(128),
}).strict()

const postBody = z.union([requestBody, applyBody, cancelBody])

function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) return { status: 403, message: "Access denied" }
  if (error instanceof MedusaError) {
    if (error.type === MedusaError.Types.FORBIDDEN || error.type === MedusaError.Types.UNAUTHORIZED) return { status: 403, message: "Access denied" }
    if (error.type === MedusaError.Types.NOT_FOUND) return { status: 404, message: "Not found" }
    if (error.type === MedusaError.Types.INVALID_DATA) return { status: 400, message: "Invalid input" }
  }
  return { status: 503, message: "Unavailable" }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) return res.status(403).json({ message: "Access denied" })
  const parsed = postBody.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const service = access(req)
  const token = sessionToken(req)
  const data = parsed.data
  try {
    if (data.action === "request") {
      const pending = await service.personalRequestEmailChange(token, { new_email: data.new_email }, {}, req.scope)
      if (!pending) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ pending })
    }
    if (data.action === "apply") {
      const result = await service.personalApplyEmailChange(token, {
        change_id: data.change_id,
        verify_token: data.verify_token,
        verified_email: data.verified_email,
      }, {}, req.scope)
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    const result = await service.personalCancelEmailChange(token, { change_id: data.change_id })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
