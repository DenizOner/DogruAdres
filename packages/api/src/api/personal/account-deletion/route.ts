import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// DR-04 (#780): the Person requests permanent deletion of their own
// account (sensitive session required in the service). Processing is a
// platform-staff action on /platform/staff-grants (process_deletion).

export const AUTHENTICATE = false

const requestBody = z.object({
  action: z.literal("request_deletion"),
  reason: z.string().trim().max(500).optional(),
}).strict()

const cancelBody = z.object({
  action: z.literal("cancel_deletion"),
  request_id: z.string().min(1).max(128),
}).strict()

const postBody = z.union([requestBody, cancelBody])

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
    const deletions = await access(req).personalListOwnAccountDeletions(sessionToken(req))
    if (!deletions) return res.status(401).json({ message: "Access denied" })
    return res.json({ deletions })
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
  const data = parsed.data
  try {
    if (data.action === "request_deletion") {
      const request = await access(req).personalRequestAccountDeletion(sessionToken(req), { reason: data.reason })
      if (!request) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ request })
    }
    const result = await access(req).personalCancelAccountDeletion(sessionToken(req), { request_id: data.request_id })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
