import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { PLATFORM_STAFF_TASKS } from "../../../modules/dogruadres-access/platform/staff-grants"

// KM-17 (#780): platform staff-grant lifecycle API. Every operation still
// requires the caller's own live security.mfa.manage staff grant with
// recent strong auth (enforced in the service). KM-16 Person directory
// lives under ?view=persons with the organization.review task gate.

export const AUTHENTICATE = false

const personId = z.string().regex(/^daprs_[A-Za-z0-9_-]+$/)
const task = z.enum(PLATFORM_STAFF_TASKS as unknown as [string, ...string[]])

const assignBody = z.object({
  action: z.literal("assign"),
  person_id: personId,
  task,
  expires_at: z.string().datetime().optional().nullable(),
  reason: z.string().trim().min(1).max(500),
}).strict()

const revokeBody = z.object({
  action: z.literal("revoke"),
  grant_id: z.string().min(1).max(128),
  reason: z.string().trim().max(500).optional(),
}).strict()

// DR-04 (#780): account suspension / reactivation / deletion processing.
// Caller must hold the platform.account.suspend task grant (service gate).
const suspendBody = z.object({
  action: z.literal("suspend_account"),
  person_id: personId,
  reason: z.string().trim().min(1).max(500),
}).strict()

const reactivateBody = z.object({
  action: z.literal("reactivate_account"),
  person_id: personId,
  reason: z.string().trim().min(1).max(500),
}).strict()

const processDeletionBody = z.object({
  action: z.literal("process_deletion"),
  request_id: z.string().min(1).max(128),
}).strict()

// DR-03 (#780): exceptional-recovery review decision (organization.review gate in service).
const decideRecoveryBody = z.object({
  action: z.literal("decide_exceptional_recovery"),
  request_id: z.string().min(1).max(128),
  outcome: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(500).optional(),
}).strict()

const postBody = z.union([assignBody, revokeBody, suspendBody, reactivateBody, processDeletionBody, decideRecoveryBody])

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
  const view = typeof req.query.view === "string" ? req.query.view : ""
  try {
    if (view === "persons") {
      const parsed = z.object({
        view: z.literal("persons"),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).max(100000).optional(),
        q: z.string().trim().min(1).max(120).optional(),
      }).strict().safeParse(req.query)
      if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
      const result = await access(req).personalListPersons(sessionToken(req), {
        limit: parsed.data.limit ?? 50,
        offset: parsed.data.offset ?? 0,
        q: parsed.data.q,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json(result)
    }
    if (view !== "" && view !== "grants" && view !== "deletions" && view !== "recoveries") return res.status(400).json({ message: "Invalid input" })
    if (view === "deletions") {
      const deletions = await access(req).personalListAccountDeletions(sessionToken(req))
      if (!deletions) return res.status(403).json({ message: "Access denied" })
      return res.json({ deletions })
    }
    if (view === "recoveries") {
      const recoveries = await access(req).personalListExceptionalRecoveries(sessionToken(req))
      if (!recoveries) return res.status(403).json({ message: "Access denied" })
      return res.json({ recoveries })
    }
    const grants = await access(req).personalListStaffGrants(sessionToken(req))
    if (!grants) return res.status(403).json({ message: "Access denied" })
    return res.json({ grants })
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
    const data = parsed.data
    if (data.action === "assign") {
      const grant = await access(req).personalAssignStaffGrant(sessionToken(req), {
        person_id: data.person_id,
        task: data.task as never,
        expires_at: data.expires_at ?? null,
        reason: data.reason,
      })
      if (!grant) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ grant })
    }
    if (data.action === "suspend_account") {
      const result = await access(req).personalSuspendAccount(sessionToken(req), {
        person_id: data.person_id,
        reason: data.reason,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "reactivate_account") {
      const result = await access(req).personalReactivateAccount(sessionToken(req), {
        person_id: data.person_id,
        reason: data.reason,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "process_deletion") {
      const result = await access(req).personalProcessAccountDeletion(sessionToken(req), {
        request_id: data.request_id,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    if (data.action === "decide_exceptional_recovery") {
      const result = await access(req).personalDecideExceptionalRecovery(sessionToken(req), {
        request_id: data.request_id,
        outcome: data.outcome,
        reason: data.reason,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    const result = await access(req).personalRevokeStaffGrant(sessionToken(req), {
      grant_id: data.grant_id,
      reason: data.reason,
    })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
