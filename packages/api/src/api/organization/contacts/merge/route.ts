import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../../modules/dogruadres-rehber/validation"
import { mapContactResponse } from "../route"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)

const mergeBodySchema = z
  .object({
    organization_id: orgIdSchema,
    canonical_contact_id: z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/),
    source_contact_id: z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/),
    reason: z.string().max(500).nullable().optional(),
    preserved_fields: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

const unmergeBodySchema = z
  .object({
    organization_id: orgIdSchema,
    merge_id: z.string().regex(/^dacmrg_[A-Za-z0-9_-]{1,80}$/),
  })
  .strict()

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): RehberAuthorizationAdapter {
  return async (_operation, orgId) => {
    let decision: Awaited<ReturnType<typeof accessSvc.personalAuthorizedRehberDecision>>
    try {
      decision = await accessSvc.personalAuthorizedRehberDecision(token, orgParam, "contacts.merge")
    } catch {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    if (!decision || decision.organization_id !== orgId) throw new Error("REHBER_ACCESS_DENIED")
    const actorType = decision.actor_type ?? ""
    const actorId = decision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("REHBER_ACCESS_DENIED")
    return {
      organizationId: decision.organization_id,
      personId: decision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: decision.role as "owner" | "admin" | "member",
    }
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }
  const token = sessionToken(req)
  const svc = access(req)
  let decision: Awaited<ReturnType<typeof svc.personalAuthorizedRehberDecision>>
  try {
    decision = await svc.personalAuthorizedRehberDecision(token, orgParam, "contacts.read")
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!decision) return res.status(403).json({ message: "Access denied" })
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const groups = await rehberService.listDuplicateCandidates(decision.organization_id)
  return res.json({
    candidates: groups.map((group: any[]) => ({ contacts: group.map((c: any) => mapContactResponse(c)) })),
  })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }
  const token = sessionToken(req)
  const svc = access(req)
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const action = (req.body as any)?.action

  if (action === "unmerge") {
    const parsed = unmergeBodySchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
    const { organization_id: orgId, merge_id } = parsed.data
    try {
      const result = await rehberService.unmergeContacts(
        orgId,
        merge_id,
        buildPolicyAAdapter(svc, token, orgId)
      )
      return res.json({ merge: result.merge })
    } catch (error: any) {
      if (error instanceof RehberInputError) return res.status(400).json({ message: error.message })
      if (error?.message === "REHBER_MERGE_NOT_FOUND" || error?.message === "REHBER_CONTACT_NOT_FOUND") {
        return res.status(404).json({ message: "Not found" })
      }
      if (error?.message === "REHBER_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
      throw error
    }
  }

  const parsed = mergeBodySchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const { organization_id: orgId, canonical_contact_id, source_contact_id, reason, preserved_fields } = parsed.data
  try {
    const result = await rehberService.mergeContacts(
      orgId,
      canonical_contact_id,
      source_contact_id,
      { reason: reason ?? null, preserved_fields: preserved_fields ?? {} },
      buildPolicyAAdapter(svc, token, orgId)
    )
    return res.json({
      merge: result.merge,
      canonical: mapContactResponse(result.canonical),
      source: mapContactResponse(result.source),
    })
  } catch (error: any) {
    if (error instanceof RehberInputError) return res.status(400).json({ message: error.message })
    if (error?.message === "REHBER_CONTACT_NOT_FOUND") return res.status(404).json({ message: "Not found" })
    if (error?.message === "REHBER_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    throw error
  }
}
