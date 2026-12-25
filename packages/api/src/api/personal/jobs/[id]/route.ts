import type {MedusaRequest,MedusaResponse} from "@medusajs/framework/http"
import {z} from "@medusajs/framework/zod"
import {access,csrf,enabled,sessionToken} from "../../../../infrastructure/http/security"
import {verifiedEmailForActorContext} from "../../../../modules/dogruadres-access/authorization/actor-email"
import {DOGRUADRES_JOB_BOARD_MODULE} from "../../../../modules/dogruadres-job-board"
import JobBoardModuleService,{JobBoardError} from "../../../../modules/dogruadres-job-board/service"
export const AUTHENTICATE=false
const listingId=z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/)
async function session(req:MedusaRequest){
 const s=await access(req).personalSession(sessionToken(req));if(!s)return null
 const ok=await verifiedEmailForActorContext(req,{actor_type:s.actor_type,actor_id:s.actor_id,auth_identity_id:s.auth_identity_id,auth_provider:"emailpass",user_metadata:{}})
 return ok?s:null
}
function statusFor(e:unknown){if(e instanceof JobBoardError)return e.code==="INVALID_INPUT"?400:e.code==="NOT_FOUND"?404:e.code==="CONFLICT"||e.code==="PROFILE_INCOMPLETE"||e.code==="PHONE_REQUIRED"?409:e.code==="ACCESS_DENIED"||e.code==="REAL_PERSON_IDENTITY_REQUIRED"?403:503;return 503}
export const GET=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 const id=listingId.safeParse(req.params.id);if(!id.success||Object.keys(req.query??{}).length)return res.status(400).json({message:"Invalid input"})
 try{
  const s=await session(req);if(!s)return res.status(403).json({message:"E-posta doğrulaması gerekli"})
  const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
  return res.status(200).json({listing:await service.fullListing(s.person_id,id.data),access_level:"full"})
 }catch(e){const status=statusFor(e);return res.status(status).json({message:status===403?"Gerçek kişi kimliği doğrulanmadan tam ilan içeriği açılamaz.":status===404?"Not found":"Job detail unavailable"})}
}
export const POST=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 let allowed=false;try{allowed=await csrf(req)}catch{};if(!allowed)return res.status(403).json({message:"Access denied"})
 const id=listingId.safeParse(req.params.id),body=z.object({}).strict().safeParse(req.body??{})
 if(!id.success||!body.success||Object.keys(req.query??{}).length)return res.status(400).json({message:"Invalid input"})
 try{
  const s=await session(req);if(!s)return res.status(403).json({message:"E-posta doğrulaması gerekli"})
  const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
  const result=await service.apply(s.person_id,{personId:s.person_id,actorType:s.actor_type as "user"|"member"|"customer",actorId:s.actor_id},id.data)
  return res.status(201).json(result)
 }catch(e){
  const status=statusFor(e),message=e instanceof JobBoardError&&e.code==="REAL_PERSON_IDENTITY_REQUIRED"?"Başvuru için gerçek kişi kimliği doğrulaması gerekli.":e instanceof JobBoardError&&e.code==="PHONE_REQUIRED"?"Başvuru için Kişisel Profil bölümüne cep telefonu eklemelisiniz.":e instanceof JobBoardError&&e.code==="PROFILE_INCOMPLETE"?"Başvuru öncesinde iş geçmişi profilinizi tamamlamalısınız.":status===409?"Bu ilana daha önce başvurdunuz.":status===403?"Access denied":"Application unavailable"
  return res.status(status).json({message})
 }
}
