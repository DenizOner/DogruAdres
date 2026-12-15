import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// DR-03 (#780): exceptional (supervised) access recovery.
// request/prove/consume are self-service (sensitive session required);
// decide/list live on /platform/staff-grants under organization.review.

export const AUTHENTICATE = false

const requestBody = z.object({ action: z.literal("request") }).strict()
const proveBody = z.object({
  action: z.literal("prove"),
  request_id: z.string().min(1).max(128),
  secondary_proof_fingerprint: z.string().min(1).max(512),
}).strict()
const consumeBody = z.object({
  action: z.literal("consume"),
  request_id: z.string().min(1).max(128),
}).strict()
const cancelBody = z.object({
  action: z.literal("cancel"),
  request_id: z.string().min(1).max(128),
}).strict()

const postBody = z.union([requestBody, proveBody, consumeBody, cancelBody])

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
      const pending = await service.personalRequestExceptionalRecovery(token)
      if (!pending) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ pending })
    }
    if (data.action === "prove") {
      const result = await service.personalProveExceptionalRecovery(token, {
        request_id: data.request_id,
        secondary_proof_fingerprint: data.secondary_proof_fingerprint,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "consume") {
      const result = await service.personalConsumeExceptionalRecovery(token, { request_id: data.request_id }, {}, req.scope)
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    const result = await service.personalCancelExceptionalRecovery(token, { request_id: data.request_id })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
