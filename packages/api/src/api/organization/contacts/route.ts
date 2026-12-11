import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { organizationActionAllowed } from "../../../modules/dogruadres-access/authorization/role-action-policy"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../modules/dogruadres-rehber/validation"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const contactTypeSchema = z.enum(["customer", "supplier", "employee", "other"])
const statusSchema = z.enum(["active", "archived"])

const relationshipRequestSchema = z
  .object({
    relationship_type: z.enum(["customer", "supplier", "employee", "representative", "other"]).optional(),
    related_contact_id: z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
    role_label: z.string().nullable().optional(),
    starts_at: z.string().nullable().optional(),
    ends_at: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  })
  .strict()

const channelRequestSchema = z
  .object({
    channel_kind: z.enum(["phone", "email", "address"]).optional(),
    label: z.string().nullable().optional(),
    purpose: z.enum(["general", "billing", "shipping", "warehouse", "headquarters"]).optional(),
    value: z.string(),
    is_default: z.boolean().optional(),
  })
  .strict()

const createContactRequestSchema = z
  .object({
    organization_id: orgIdSchema,
    display_name: z.string().optional(),
    card_kind: z.enum(["person", "company", "unknown"]).optional(),
    first_name: z.string().nullable().optional(),
    last_name: z.string().nullable().optional(),
    legal_name: z.string().nullable().optional(),
    contact_type: contactTypeSchema.optional(),
    person_id: z.string().regex(/^daprs_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
    linked_membership_id: z.string().regex(/^daomem_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
    business_email: z.string().nullable().optional(),
    business_phone: z.string().nullable().optional(),
    tax_office: z.string().nullable().optional(),
    tax_number: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    relationships: z.array(relationshipRequestSchema).max(50).optional(),
    channels: z.array(channelRequestSchema).max(100).optional(),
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
        false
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
    card_kind: c.card_kind ?? "unknown",
    first_name: c.first_name ?? null,
    last_name: c.last_name ?? null,
    legal_name: c.legal_name ?? null,
    needs_reconciliation: c.needs_reconciliation ?? c.card_kind === "unknown",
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

export function mapRelationshipResponse(r: any) {
  return {
    id: r.id,
    organization_id: r.organization_id,
    contact_id: r.contact_id,
    relationship_type: r.relationship_type,
    related_contact_id: r.related_contact_id ?? null,
    role_label: r.role_label ?? null,
    starts_at: r.starts_at ?? null,
    ends_at: r.ends_at ?? null,
    notes: r.notes ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }
}

export function mapChannelResponse(ch: any) {
  return {
    id: ch.id,
    organization_id: ch.organization_id,
    contact_id: ch.contact_id,
    channel_kind: ch.channel_kind,
    label: ch.label ?? null,
    purpose: ch.purpose,
    value: ch.value,
    is_default: ch.is_default ?? false,
    created_at: ch.created_at,
    updated_at: ch.updated_at,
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
      false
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
