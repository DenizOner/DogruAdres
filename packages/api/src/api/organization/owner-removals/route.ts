import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// DR-01 (#780): protected-Owner removal 10+20 process API.
// Actions: initiate (protected Owner) | object (target) | execute
// (protected Owner, after day 10) | request_review (target, +20d) |
// decide_review (platform organization.review staff).

export const AUTHENTICATE = false

const org = z.string().regex(/^daorg_[A-Za-z0-9_-]+$/)
const id = z.string().min(1).max(255)
const reason = z.string().trim().min(1).max(500)

const initiate = z.object({
  action: z.literal("initiate"),
  organization_id: org,
  membership_id: id,
  reason,
}).strict()
const object = z.object({ action: z.literal("object"), removal_id: id }).strict()
const execute = z.object({ action: z.literal("execute"), removal_id: id }).strict()
const requestReview = z.object({
  action: z.literal("request_review"),
  removal_id: id,
  reason: z.string().trim().max(500).optional(),
}).strict()
const decideReview = z.object({
  action: z.literal("decide_review"),
  removal_id: id,
  outcome: z.enum(["upheld", "reversed"]),
  reason: z.string().trim().max(500).optional(),
}).strict()

const input = z.union([initiate, object, execute, requestReview, decideReview])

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
  const parsed = z.object({ organization: org }).strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  try {
    const removals = await access(req).personalListOwnerRemovals(sessionToken(req), parsed.data.organization)
    if (!removals) return res.status(403).json({ message: "Access denied" })
    return res.json({ removals })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) return res.status(403).json({ message: "Access denied" })
  const parsed = input.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const service = access(req)
  const token = sessionToken(req)
  try {
    const data = parsed.data
    if (data.action === "initiate") {
      const removal = await service.personalInitiateOwnerRemoval(token, {
        organization_id: data.organization_id,
        membership_id: data.membership_id,
        reason: data.reason,
      })
      if (!removal) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ removal })
    }
    if (data.action === "object") {
      const result = await service.personalObjectOwnerRemoval(token, { removal_id: data.removal_id })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "execute") {
      const result = await service.personalExecuteOwnerRemoval(token, { removal_id: data.removal_id })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "request_review") {
      const result = await service.personalRequestOwnerRemovalReview(token, { removal_id: data.removal_id, reason: data.reason })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    const result = await service.personalDecideOwnerRemovalReview(token, {
      removal_id: data.removal_id,
      outcome: data.outcome,
      reason: data.reason,
    })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
