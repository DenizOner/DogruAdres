import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../../modules/dogruadres-job-board"
import JobBoardModuleService,{JobBoardError,type JobActor,type JobBoardAction,type JobListingInput} from "../../../modules/dogruadres-job-board/service"
export const AUTHENTICATE=false
const org=z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const listing=z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/)
const app=z.string().regex(/^dajapp_[A-Za-z0-9_-]{1,80}$/)
const fields={
 title:z.string().trim().min(1).max(160),summary:z.string().trim().min(1).max(500),
 description:z.string().trim().min(1).max(12000),
 employment_type:z.enum(["full_time","part_time","contract","temporary","internship"]),
 workplace_type:z.enum(["on_site","hybrid","remote"]),location:z.string().trim().min(1).max(160),
}
const body=z.discriminatedUnion("action",[
 z.object({action:z.literal("create_listing"),organization_id:org,...fields}).strict(),
 z.object({action:z.literal("update_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1),...fields}).strict(),
 z.object({action:z.literal("submit_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1)}).strict(),
 z.object({action:z.literal("close_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1)}).strict(),
 z.object({action:z.literal("update_application"),organization_id:org,application_id:app,expected_version:z.number().int().min(1),status:z.enum(["reviewing","accepted","rejected"])}).strict(),
])
function statusFor(e:unknown){
 if(e instanceof JobBoardError)return e.code==="INVALID_INPUT"?400:e.code==="NOT_FOUND"?404:e.code==="CONFLICT"||e.code==="PROFILE_INCOMPLETE"||e.code==="PHONE_REQUIRED"?409:e.code==="ACCESS_DENIED"||e.code==="REAL_PERSON_IDENTITY_REQUIRED"?403:503
 if(e instanceof IdentityAccessDenied)return 403
 return 503
}
async function actorFor(req:MedusaRequest,organizationId:string,action:JobBoardAction):Promise<JobActor|null>{
 const accessService=access(req)
 const token=sessionToken(req)
 const d=await accessService.personalAuthorizedJobDecision(token,organizationId,action)
 if(!d||d.organization_id!==organizationId||!["user","member","customer"].includes(d.actor_type)||
   !["owner","admin","member"].includes(d.role)||!d.actor_id||!d.membership_id)return null

  // These callbacks are passed into the Job Board service but remain owned by
  // Access. The service supplies its injected transaction manager, ensuring
  // both the advisory locks and the exact permission recheck share the write/read tx.
  const samePrincipal=(current:typeof d|null|undefined)=>Boolean(
    current&&current.person_id===d.person_id&&current.organization_id===d.organization_id&&
    current.actor_type===d.actor_type&&current.actor_id===d.actor_id&&
    current.role===d.role&&current.membership_id===d.membership_id
  )
  return {
    organizationId,personId:d.person_id,actorType:d.actor_type as JobActor["actorType"],
    actorId:d.actor_id,role:d.role as JobActor["role"],
    lockAuthorizationScope:async(transactionManager:unknown)=>Boolean(
      await accessService.personalLockJobAuthorizationScope(d.person_id,organizationId,
        {transactionManager} as never)
    ),
    authorizeAction:async(requiredAction:JobBoardAction,transactionManager:unknown)=>{
      const current=await accessService.personalAuthorizedJobDecision(
        token,organizationId,requiredAction,{transactionManager} as never
      )
      return samePrincipal(current)
    },
  }
}
export const GET=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store")
 if(!enabled())return res.status(503).json({message:"Unavailable"})
 const p=z.object({organization_id:org,view:z.enum(["listings","applications"]).optional(),listing_id:listing.optional()}).strict().safeParse(req.query)
 if(!p.success)return res.status(400).json({message:"Invalid input"})
 if(p.data.view!=="applications"&&p.data.listing_id)return res.status(400).json({message:"Invalid input"})
 try{
  const view=p.data.view??"listings"
  // Read and manage are separate grants. Managing a candidate decision
  // never bypasses the explicit application-read permission.
  const listingActor=await actorFor(req,p.data.organization_id,"job.listings.manage")
  const applicationReadActor=await actorFor(req,p.data.organization_id,"job.applications.read")
  const applicationManageActor=await actorFor(req,p.data.organization_id,"job.applications.manage")
  const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
  if(view==="applications") {
   if(!applicationReadActor)return res.status(403).json({message:"Access denied"})
   const applications=p.data.listing_id
    ?await service.organizationApplications(applicationReadActor,p.data.organization_id,p.data.listing_id)
    :await service.organizationApplicationInbox(applicationReadActor,p.data.organization_id)
   return res.status(200).json({
    applications,
    can_manage_applications:Boolean(applicationReadActor&&applicationManageActor),
    application_scope:p.data.listing_id?"listing":"organization",
   })
  }
  // An application-only member sees the Organization-scoped inbox, not the
  // listing management index. No listing or application data is returned
  // without its dedicated read capability.
  if(!listingActor){
   if(!applicationReadActor)return res.status(403).json({message:"Access denied"})
   return res.status(200).json({
    listings:[],applications:await service.organizationApplicationInbox(applicationReadActor,p.data.organization_id),
    access_level:"applications",can_manage_applications:Boolean(applicationReadActor&&applicationManageActor),
   })
  }
  return res.status(200).json({
   listings:await service.organizationListings(listingActor,p.data.organization_id),
   can_manage_listings:true,
   can_read_applications:Boolean(applicationReadActor),
   can_manage_applications:Boolean(applicationReadActor&&applicationManageActor),
  })
 }catch(e){const s=statusFor(e);return res.status(s).json({message:s===403?"Access denied":"Job Board data unavailable"})}
}
export const POST=async(req:MedusaRequest,res:MedusaResponse)=>{
 res.setHeader("Cache-Control","no-store")
 if(!enabled())return res.status(503).json({message:"Unavailable"})
 let allowed=false;try{allowed=await csrf(req)}catch{ /* Missing or failing CSRF verification must fail closed below. */ }
 if(!allowed)return res.status(403).json({message:"Access denied"})
 const p=body.safeParse(req.body);if(!p.success)return res.status(400).json({message:"Invalid input"})
 try{
  const v=p.data
  let actor:JobActor|null=null
  if(v.action==="update_application"){
   const reader=await actorFor(req,v.organization_id,"job.applications.read")
   const manager=await actorFor(req,v.organization_id,"job.applications.manage")
   if(!reader||!manager)return res.status(403).json({message:"Access denied"})
   actor=manager
  }else{
   actor=await actorFor(req,v.organization_id,"job.listings.manage")
   if(!actor)return res.status(403).json({message:"Access denied"})
  }
  const service=req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
  // Return each discriminated action directly. This keeps the handler's
  // control flow exhaustive and avoids an uninitialized result sentinel.
  if(v.action==="create_listing")return res.status(200).json(await service.createListing(actor,v.organization_id,v as JobListingInput))
  if(v.action==="update_listing")return res.status(200).json(await service.updateListing(actor,v.organization_id,v.listing_id,v.expected_version,v as JobListingInput))
  if(v.action==="submit_listing")return res.status(200).json(await service.submitListing(actor,v.organization_id,v.listing_id,v.expected_version))
  if(v.action==="close_listing")return res.status(200).json(await service.closeListing(actor,v.organization_id,v.listing_id,v.expected_version))
  return res.status(200).json(await service.updateApplicationStatus(actor,v.organization_id,v.application_id,v.expected_version,v.status))
 }catch(e){const s=statusFor(e);return res.status(s).json({message:s===403?"Access denied":s===409?"Conflict":s===400?"Invalid input":"Job Board operation unavailable"})}
}
