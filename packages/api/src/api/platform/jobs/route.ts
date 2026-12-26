import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../../modules/dogruadres-job-board"
import JobBoardModuleService, { JobBoardError, type JobModeratorActor } from "../../../modules/dogruadres-job-board/service"

export const AUTHENTICATE = false
const body = z.object({
  action:z.enum(["approve","reject","suspend","remove"]),
  listing_id:z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/),
  expected_version:z.number().int().min(1),
  reason:z.string().trim().min(5).max(500).nullable().optional(),
}).strict()

async function moderator(req: MedusaRequest): Promise<JobModeratorActor | null> {
  const token=sessionToken(req)
  const staff=await access(req).personalStaff(token,"job.moderate","platform")
  if (!staff) return null
  const session=await access(req).personalSession(token)
  if (!session || !["user","member","customer"].includes(session.actor_type) || !session.actor_id) return null
  return {
    personId:session.person_id,
    actorType:session.actor_type as "user"|"member"|"customer",
    actorId:session.actor_id,
    role:"platform_staff",
  }
}
function statusFor(error: unknown) {
  if (error instanceof JobBoardError) {
    if (error.code==="INVALID_INPUT") return 400
    if (error.code==="NOT_FOUND") return 404
    if (error.code==="CONFLICT") return 409
    if (error.code==="ACCESS_DENIED") return 403
  }
  return 503
}

export const GET = async (req: MedusaRequest,res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  if (Object.keys(req.query ?? {}).length) return res.status(400).json({message:"Invalid input"})
  try {
    const actor=await moderator(req)
    if (!actor) return res.status(403).json({message:"Access denied"})
    const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    const listings=await service.moderationQueue(actor)
    return res.status(200).json({listings})
  } catch {
    return res.status(503).json({message:"Moderation queue unavailable"})
  }
}

export const POST = async (req: MedusaRequest,res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  let allowed=false
  try { allowed=await csrf(req) } catch {}
  if (!allowed) return res.status(403).json({message:"Access denied"})
  if (Object.keys(req.query ?? {}).length) return res.status(400).json({message:"Invalid input"})
  const parsed=body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({message:"Invalid input"})
  try {
    const actor=await moderator(req)
    if (!actor) return res.status(403).json({message:"Access denied"})
    const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    const result=await service.moderateListing(actor,parsed.data.listing_id,parsed.data.action,
      parsed.data.expected_version,parsed.data.reason ?? null)
    return res.status(200).json(result)
  } catch(error) {
    const status=statusFor(error)
    return res.status(status).json({message:status===403?"Access denied":status===409?"Conflict":status===400?"Invalid input":"Moderation unavailable"})
  }
}
