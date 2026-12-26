import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../../modules/dogruadres-job-board"
import JobBoardModuleService, { JobBoardError, type JobActor, type JobListingInput } from "../../../modules/dogruadres-job-board/service"

export const AUTHENTICATE = false
const org = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const listing = z.string().regex(/^dajob_[A-Za-z0-9_-]{1,80}$/)
const app = z.string().regex(/^dajapp_[A-Za-z0-9_-]{1,80}$/)
const listingFields = {
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(500),
  description: z.string().trim().min(1).max(12000),
  employment_type: z.enum(["full_time","part_time","contract","temporary","internship"]),
  workplace_type: z.enum(["on_site","hybrid","remote"]),
  location: z.string().trim().min(1).max(160),
}
const body = z.discriminatedUnion("action", [
  z.object({action:z.literal("create_listing"),organization_id:org,...listingFields}).strict(),
  z.object({action:z.literal("update_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1),...listingFields}).strict(),
  z.object({action:z.literal("submit_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1)}).strict(),
  z.object({action:z.literal("close_listing"),organization_id:org,listing_id:listing,expected_version:z.number().int().min(1)}).strict(),
  z.object({action:z.literal("update_application"),organization_id:org,application_id:app,expected_version:z.number().int().min(1),status:z.enum(["reviewing","accepted","rejected"])}).strict(),
])

function statusFor(error: unknown) {
  if (error instanceof JobBoardError) {
    if (error.code === "INVALID_INPUT") return 400
    if (error.code === "NOT_FOUND") return 404
    if (error.code === "CONFLICT") return 409
    if (error.code === "PROFILE_INCOMPLETE" || error.code === "PHONE_REQUIRED") return 409
    if (error.code === "ACCESS_DENIED" || error.code === "REAL_PERSON_IDENTITY_REQUIRED") return 403
  }
  if (error instanceof IdentityAccessDenied) return 403
  return 503
}

async function actorFor(req: MedusaRequest, organizationId: string, action: "job.listings.manage" | "job.applications.read" | "job.applications.manage"): Promise<JobActor | null> {
  const decision = await access(req).personalAuthorizedJobDecision(sessionToken(req),organizationId,action)
  if (!decision || decision.organization_id !== organizationId ||
      !["user","member","customer"].includes(decision.actor_type) ||
      !["owner","admin","member"].includes(decision.role) || !decision.actor_id) return null
  return {
    organizationId, personId:decision.person_id,
    actorType:decision.actor_type as JobActor["actorType"],
    actorId:decision.actor_id,
    role:decision.role as JobActor["role"],
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  const parsed = z.object({
    organization_id:org,
    view:z.enum(["listings","applications"]).optional(),
    listing_id:listing.optional(),
  }).strict().safeParse(req.query)
  if (!parsed.success || (parsed.data.view !== "applications" && parsed.data.listing_id)) {
    return res.status(400).json({message:"Invalid input"})
  }
  try {
    const service = req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    const organizationId = parsed.data.organization_id
    const view = parsed.data.view ?? "listings"
    if (view === "applications") {
      const actor = await actorFor(req,organizationId,"job.applications.read")
      if (!actor) return res.status(403).json({message:"Access denied"})
      const applications = parsed.data.listing_id
        ? await service.organizationApplications(actor,organizationId,parsed.data.listing_id)
        : await service.organizationApplicationInbox(actor,organizationId)
      const canManage = Boolean(await actorFor(req,organizationId,"job.applications.manage"))
      return res.status(200).json({applications,can_manage_applications:canManage})
    }
    const listingActor = await actorFor(req,organizationId,"job.listings.manage")
    if (listingActor) {
      const listings = await service.organizationListings(listingActor,organizationId)
      const canReadApplications = Boolean(await actorFor(req,organizationId,"job.applications.read"))
      const canManageApplications = canReadApplications &&
        Boolean(await actorFor(req,organizationId,"job.applications.manage"))
      return res.status(200).json({
        listings,access_level:"listings",
        can_read_applications:canReadApplications,
        can_manage_applications:canManageApplications,
      })
    }
    // An applications-only member can still use the Board to inspect their
    // Organization's candidate inbox without gaining listing-edit authority.
    const applicationActor = await actorFor(req,organizationId,"job.applications.read")
    if (!applicationActor) return res.status(403).json({message:"Access denied"})
    const applications = await service.organizationApplicationInbox(applicationActor,organizationId)
    const canManage = Boolean(await actorFor(req,organizationId,"job.applications.manage"))
    return res.status(200).json({listings:[],applications,access_level:"applications",can_manage_applications:canManage})
  } catch (error) {
    return res.status(statusFor(error)).json({message:statusFor(error)===403?"Access denied":"Unable to read Job Board data"})
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  let allowed = false
  try { allowed = await csrf(req) } catch {}
  if (!allowed) return res.status(403).json({message:"Access denied"})
  if (Object.keys(req.query ?? {}).length) return res.status(400).json({message:"Invalid input"})
  const parsed = body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({message:"Invalid input"})
  try {
    const input = parsed.data
    if (input.action === "update_application") {
      const reader = await actorFor(req,input.organization_id,"job.applications.read")
      const manager = await actorFor(req,input.organization_id,"job.applications.manage")
      if (!reader || !manager) return res.status(403).json({message:"Access denied"})
    }
    const permission = input.action === "update_application"
      ? "job.applications.manage" : "job.listings.manage"
    const actor = await actorFor(req,input.organization_id,permission)
    if (!actor) return res.status(403).json({message:"Access denied"})
    const service = req.scope.resolve(DOGRUADRES_JOB_BOARD_MODULE) as JobBoardModuleService
    let result: unknown
    if (input.action === "create_listing") {
      result = await service.createListing(actor,input.organization_id,input as JobListingInput)
    } else if (input.action === "update_listing") {
      result = await service.updateListing(actor,input.organization_id,input.listing_id,input.expected_version,input as JobListingInput)
    } else if (input.action === "submit_listing") {
      result = await service.submitListing(actor,input.organization_id,input.listing_id,input.expected_version)
    } else if (input.action === "close_listing") {
      result = await service.closeListing(actor,input.organization_id,input.listing_id,input.expected_version)
    } else {
      result = await service.updateApplicationStatus(actor,input.organization_id,input.application_id,input.expected_version,input.status)
    }
    return res.status(200).json(result)
  } catch (error) {
    const status = statusFor(error)
    return res.status(status).json({message:status===403?"Access denied":status===409?"Conflict":status===400?"Invalid input":"Job Board operation unavailable"})
  }
}
