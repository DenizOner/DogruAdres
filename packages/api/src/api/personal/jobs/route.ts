import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, enabled, sessionToken } from "../../../infrastructure/http/security"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../../modules/dogruadres-job-board"
import JobBoardModuleService, { JobBoardError } from "../../../modules/dogruadres-job-board/service"

export const AUTHENTICATE = false

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  const parsed = z.object({q:z.string().trim().max(120).optional()}).strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({message:"Invalid input"})
  try {
    const session = await access(req).personalSession(sessionToken(req))
    if (!session) return res.status(401).json({message:"Access denied"})
    const verified = await verifiedEmailForActorContext(req,{
      actor_type:session.actor_type,actor_id:session.actor_id,
      auth_identity_id:session.auth_identity_id,auth_provider:"emailpass",user_metadata:{},
    })
    if (!verified) return res.status(403).json({message:"E-posta doğrulaması gerekli"})
    const service = req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    const listings = await service.candidatePreviews(session.person_id,parsed.data.q)
    return res.status(200).json({listings,access_level:"preview"})
  } catch (error) {
    const denied = error instanceof JobBoardError && error.code === "ACCESS_DENIED"
    return res.status(denied?403:503).json({message:denied?"Access denied":"Job Board data unavailable"})
  }
}
