import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { verifiedEmailForActorContext } from "../../../../modules/dogruadres-access/authorization/actor-email"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../../../modules/dogruadres-job-board"
import JobBoardModuleService, { JobBoardError } from "../../../../modules/dogruadres-job-board/service"

export const AUTHENTICATE = false
const id = z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/)

async function candidateSession(req: MedusaRequest) {
  const session = await access(req).personalSession(sessionToken(req))
  if (!session) return null
  const emailVerified = await verifiedEmailForActorContext(req,{
    actor_type:session.actor_type,actor_id:session.actor_id,
    auth_identity_id:session.auth_identity_id,auth_provider:"emailpass",user_metadata:{},
  })
  return emailVerified ? session : null
}

function statusFor(error: unknown) {
  if (error instanceof JobBoardError) {
    if (error.code === "ACCESS_DENIED" || error.code === "REAL_PERSON_IDENTITY_REQUIRED") return 403
    if (error.code === "NOT_FOUND") return 404
    if (error.code === "CONFLICT") return 409
    if (error.code === "PROFILE_INCOMPLETE" || error.code === "PHONE_REQUIRED") return 409
    if (error.code === "INVALID_INPUT") return 400
  }
  return 503
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  const parsed = id.safeParse(req.params.id)
  if (!parsed.success || Object.keys(req.query ?? {}).length) return res.status(400).json({message:"Invalid input"})
  try {
    const session = await candidateSession(req)
    if (!session) return res.status(403).json({message:"E-posta doğrulaması gerekli"})
    const service = req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    const listing = await service.fullListing(session.person_id,parsed.data)
    return res.status(200).json({listing,access_level:"full"})
  } catch (error) {
    const status = statusFor(error)
    return res.status(status).json({message:status===403?"Gerçek kişi kimliği doğrulanmadan tam ilan içeriği açılamaz.":status===404?"Not found":"Job detail unavailable"})
  }
}

export const POST = async (_req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  return res.status(503).json({
    message:"Başvuru kaydı, gerçek kişi kimliği doğrulaması ve kişisel veri saklama/silme politikası etkinleştirilene kadar kapalıdır.",
    code:"JOB_APPLICATION_RETENTION_POLICY_REQUIRED",
  })
}
