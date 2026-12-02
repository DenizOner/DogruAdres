import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../personal/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/identity-session"
import { organizationActionAllowed } from "../../../modules/dogruadres-access/role-action-policy"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../modules/dogruadres-rehber/validation"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const contactTypeSchema = z.enum(["customer", "supplier", "employee", "other"])
const statusSchema = z.enum(["active", "archived"])

const createContactRequestSchema = z
  .object({
    organization_id: orgIdSchema,
    display_name: z.string(),
    contact_type: contactTypeSchema.optional(),
    person_id: z.string().regex(/^daprs_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
    linked_membership_id: z.string().regex(/^daom_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
    business_email: z.string().nullable().optional(),
    business_phone: z.string().nullable().optional(),
    tax_office: z.string().nullable().optional(),
    tax_number: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  })
  .strict()

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): RehberAuthorizationAdapter {
  return async (_operation, orgId) => {
    let orgDecision: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
    try {
      orgDecision = await accessSvc.personalOrganizations(token, orgParam)
    } catch {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    const activeOrg = orgDecision.organizations[0]
    if (orgId !== activeOrg.id) throw new Error("REHBER_ACCESS_DENIED")
    const actorType = orgDecision.actor_type ?? ""
    const actorId = orgDecision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("REHBER_ACCESS_DENIED")
    const isOwner = activeOrg.role === "owner"
    if (
      !organizationActionAllowed(
        activeOrg.role,
        "contacts.manage",
        isOwner,
        activeOrg.role === "member" || activeOrg.role === "admin"
      )
    ) {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    return {
      organizationId: activeOrg.id,
      personId: orgDecision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: activeOrg.role as "owner" | "admin" | "member",
    }
  }
}

export function mapContactResponse(c: any) {
  return {
    id: c.id,
    organization_id: c.organization_id,
    person_id: c.person_id ?? null,
    linked_membership_id: c.linked_membership_id ?? null,
    contact_type: c.contact_type,
    display_name: c.display_name,
    business_email: c.business_email ?? null,
    business_phone: c.business_phone ?? null,
    tax_office: c.tax_office ?? null,
    tax_number: c.tax_number ?? null,
    notes: c.notes ?? null,
    status: c.status,
    departed_at: c.departed_at ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const typeParam = req.query.contact_type
  if (typeParam !== undefined && (typeof typeParam !== "string" || !contactTypeSchema.safeParse(typeParam).success)) {
    return res.status(400).json({ message: "Invalid contact_type" })
  }
  const statusParam = req.query.status
  if (statusParam !== undefined && (typeof statusParam !== "string" || !statusSchema.safeParse(statusParam).success)) {
    return res.status(400).json({ message: "Invalid status" })
  }

  const token = sessionToken(req)
  const svc = access(req)
  let orgDecision: Awaited<ReturnType<typeof svc.personalOrganizations>>
  try {
    orgDecision = await svc.personalOrganizations(token, orgParam)
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (
    !organizationActionAllowed(
      activeOrg.role,
      "contacts.read",
      activeOrg.role === "owner",
      activeOrg.role === "member" || activeOrg.role === "admin"
    )
  ) {
    return res.status(403).json({ message: "Access denied" })
  }

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const contacts = await rehberService.listLiveContacts(activeOrg.id, {
    contact_type: typeParam,
    status: statusParam,
  })
  return res.json({ contacts: contacts.map(mapContactResponse) })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const parsed = createContactRequestSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, ...contactPayload } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)

  // If linking to a canonical Person, verify that Person is currently an active member
  // of THIS Organization (prevents probing or binding foreign Persons).
  if (contactPayload.person_id) {
    try {
      const memberships = await svc.personalMemberships(token, orgId)
      const matching = memberships.find(
        (m: any) =>
          m.person_id === contactPayload.person_id &&
          m.status === "active" &&
          (!contactPayload.linked_membership_id || m.id === contactPayload.linked_membership_id)
      )
      if (!matching) {
        return res.status(403).json({ message: "Person is not an active member of this organization" })
      }
      if (!contactPayload.linked_membership_id) {
        contactPayload.linked_membership_id = matching.id
      }
    } catch (error) {
      if (error instanceof IdentityAccessDenied) {
        return res.status(403).json({ message: "Access denied" })
      }
      throw error
    }
  }

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  try {
    const contact = await rehberService.createContact(
      orgId,
      contactPayload,
      buildPolicyAAdapter(svc, token, orgId)
    )
    return res.status(201).json({ contact: mapContactResponse(contact) })
  } catch (error: any) {
    if (error instanceof RehberInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "REHBER_PERSON_ALREADY_LINKED") {
      return res.status(409).json({
        message: "Bu kişi için kuruluş rehberinde zaten bir kart mevcut",
      })
    }
    if (error?.message === "REHBER_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
