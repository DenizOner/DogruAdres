import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { SessionPolicyContractError } from "../../../modules/dogruadres-access/sessions/session-policy"

const updateSchema = z.object({
  idle_timeout_seconds: z.number().int().min(300).max(3600),
  expected_version: z.number().int().min(0).max(2147483646),
}).strict()

export const AUTHENTICATE = false

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (req.headers["x-seller-id"] !== undefined) return res.status(400).json({ message: "Invalid input" })
  try {
    const policy = await access(req).personalSessionPolicy(sessionToken(req))
    return policy ? res.status(200).json(policy) : res.status(403).json({ message: "Access denied" })
  } catch {
    return res.status(503).json({ message: "Unavailable" })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  let valid = false
  try { valid = await csrf(req) } catch {}
  if (!valid || req.headers["x-seller-id"] !== undefined) {
    return res.status(403).json({ message: "Access denied" })
  }
  const parsed = updateSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  try {
    const outcome = await access(req).updatePersonalSessionPolicy(
      sessionToken(req),
      parsed.data.idle_timeout_seconds,
      parsed.data.expected_version
    )
    if (!outcome) return res.status(403).json({ message: "Access denied" })
    if (outcome.status === "conflict") {
      return res.status(409).json({ message: "Changed by another operator; reload" })
    }
    return res.status(200).json(outcome)
  } catch (e) {
    if (e instanceof SessionPolicyContractError) return res.status(400).json({ message: "Invalid input" })
    if (e instanceof IdentityAccessDenied) return res.status(403).json({ message: "Access denied" })
    return res.status(503).json({ message: "Outcome uncertain; reload before retrying" })
  }
}
