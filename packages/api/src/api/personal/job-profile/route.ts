import type {MedusaRequest,MedusaResponse} from "@medusajs/framework/http"
import {z} from "@medusajs/framework/zod"
import {access,csrf,enabled,sessionToken} from "../../../infrastructure/http/security"
import {verifiedEmailForActorContext} from "../../../modules/dogruadres-access/authorization/actor-email"
import {DOGRUADRES_JOB_BOARD_MODULE} from "../../../modules/dogruadres-job-board"
import JobBoardModuleService,{JobBoardError} from "../../../modules/dogruadres-job-board/service"
export const AUTHENTICATE=false
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const form=z.object({
 summary:z.string().trim().max(2000).nullable(),no_prior_experience:z.boolean(),
 expected_version:z.number().int().min(0).max(2147483646),
 employment_history:z.array(z.object({
  employer_name:z.string().trim().min(1).max(160),position_title:z.string().trim().min(1).max(160),
  start_date:date,end_date:date.nullable(),description:z.string().trim().max(1000).nullable().optional(),
 }).strict()).max(30),
}).strict()
async function session(req:MedusaRequest){
 const s=await access(req).personalSession(sessionToken(req));if(!s)return null
 const ok=await verifiedEmailForActorContext(req,{actor_type:s.actor_type,actor_id:s.actor_id,auth_identity_id:s.auth_identity_id,auth_provider:"emailpass",user_metadata:{}})
 return ok?s:null
}
function statusFor(e:unknown){if(e instanceof JobBoardError)return e.code==="INVALID_INPUT"?400:e.code==="CONFLICT"||e.code==="PROFILE_INCOMPLETE"?409:e.code==="ACCESS_DENIED"?403:503;return 503}
export const GET=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 if(Object.keys(req.query??{}).length)return res.status(400).json({message:"Invalid input"})
 try{const s=await session(req);if(!s)return res.status(403).json({message:"E-posta doğrulaması gerekli"});const svc=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService;return res.status(200).json(await svc.candidateProfile(s.person_id))}
 catch(e){const status=statusFor(e);return res.status(status).json({message:"Profile unavailable"})}
}
export const POST=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 let ok=false;try{ok=await csrf(req)}catch{};if(!ok)return res.status(403).json({message:"Access denied"})
 if(Object.keys(req.query??{}).length)return res.status(400).json({message:"Invalid input"})
 const p=form.safeParse(req.body);if(!p.success)return res.status(400).json({message:"Invalid input"})
 try{const s=await session(req);if(!s)return res.status(403).json({message:"E-posta doğrulaması gerekli"});const svc=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService;return res.status(200).json(await svc.saveCandidateProfile(s.person_id,{personId:s.person_id,actorType:s.actor_type as "user"|"member"|"customer",actorId:s.actor_id},p.data))}
 catch(e){const status=statusFor(e);return res.status(status).json({message:status===403?"Access denied":status===409?"Conflict":"Profile update unavailable"})}
}
