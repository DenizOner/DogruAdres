import type {MedusaRequest,MedusaResponse} from "@medusajs/framework/http"
import {z} from "@medusajs/framework/zod"
import {access,enabled,sessionToken} from "../../../infrastructure/http/security"
import {verifiedEmailForActorContext} from "../../../modules/dogruadres-access/authorization/actor-email"
import {DOGRUADRES_JOB_BOARD_MODULE} from "../../../modules/dogruadres-job-board"
import JobBoardModuleService,{JobBoardError} from "../../../modules/dogruadres-job-board/service"
export const AUTHENTICATE=false
export const GET=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store")
 if(!enabled())return res.status(503).json({message:"Unavailable"})
 const p=z.object({q:z.string().trim().max(120).optional()}).strict().safeParse(req.query)
 if(!p.success)return res.status(400).json({message:"Invalid input"})
 try{
  const s=await access(req).personalSession(sessionToken(req))
  if(!s)return res.status(401).json({message:"Access denied"})
  const verified=await verifiedEmailForActorContext(req,{
   actor_type:s.actor_type,actor_id:s.actor_id,auth_identity_id:s.auth_identity_id,auth_provider:"emailpass",user_metadata:{},
  })
  if(!verified)return res.status(403).json({message:"E-posta doğrulaması gerekli"})
  const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
  const listings=await service.candidatePreviews(s.person_id,p.data.q)
  return res.status(200).json({listings,access_level:"preview"})
 }catch(e){return res.status(e instanceof JobBoardError&&e.code==="ACCESS_DENIED"?403:503).json({message:"Job Board data unavailable"})}
}
