import type {MedusaRequest,MedusaResponse} from "@medusajs/framework/http"
import {z} from "@medusajs/framework/zod"
import {access,csrf,enabled,sessionToken} from "../../../infrastructure/http/security"
import {DOGRUADRES_JOB_BOARD_MODULE} from "../../../modules/dogruadres-job-board"
import JobBoardModuleService,{JobBoardError,type JobModeratorActor} from "../../../modules/dogruadres-job-board/service"
export const AUTHENTICATE=false
const form=z.object({action:z.enum(["approve","reject","suspend","remove"]),listing_id:z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/),expected_version:z.number().int().min(1),reason:z.string().trim().min(5).max(500).nullable().optional()}).strict()
async function actor(req:MedusaRequest):Promise<JobModeratorActor|null>{
 const token=sessionToken(req),grant=await access(req).personalStaff(token,"job.moderate","platform")
 if(!grant)return null
 const s=await access(req).personalSession(token);if(!s||!s.actor_id)return null
 return {personId:s.person_id,actorType:s.actor_type as "user"|"member"|"customer",actorId:s.actor_id,role:"platform_staff"}
}
function status(e:unknown){if(e instanceof JobBoardError)return e.code==="INVALID_INPUT"?400:e.code==="NOT_FOUND"?404:e.code==="CONFLICT"?409:e.code==="ACCESS_DENIED"?403:503;return 503}
export const GET=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 if(Object.keys(req.query??{}).length)return res.status(400).json({message:"Invalid input"})
 try{const a=await actor(req);if(!a)return res.status(403).json({message:"Access denied"});const svc=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService;return res.status(200).json({listings:await svc.moderationQueue(a)})}
 catch{return res.status(503).json({message:"Moderation queue unavailable"})}
}
export const POST=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store");if(!enabled())return res.status(503).json({message:"Unavailable"})
 let ok=false;try{ok=await csrf(req)}catch{ /* Missing or failing CSRF verification must fail closed below. */ };if(!ok)return res.status(403).json({message:"Access denied"})
 const p=form.safeParse(req.body);if(!p.success)return res.status(400).json({message:"Invalid input"})
 try{const a=await actor(req);if(!a)return res.status(403).json({message:"Access denied"});const svc=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService;return res.status(200).json(await svc.moderateListing(a,p.data.listing_id,p.data.action,p.data.expected_version,p.data.reason??null))}
 catch(e){const s=status(e);return res.status(s).json({message:s===403?"Access denied":s===409?"Conflict":s===400?"Invalid input":"Moderation unavailable"})}
}
