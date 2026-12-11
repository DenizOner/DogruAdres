import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { organizationActionAllowed } from "../../../../modules/dogruadres-access/authorization/role-action-policy"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../../modules/dogruadres-rehber/validation"
import { mapContactResponse, mapRelationshipResponse, mapChannelResponse } from "../route"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const contactIdSchema = z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/)

const updateOrDepartSchema = z
  .object({
    organization_id: orgIdSchema,
    action: z.enum(["update", "depart"]).optional(),
    display_name: z.string().optional(),
    card_kind: z.enum(["person", "company", "unknown"]).optional(),
    first_name: z.string().nullable().optional(),
    last_name: z.string().nullable().optional(),
    legal_name: z.string().nullable().optional(),
    contact_type: z.enum(["customer", "supplier", "employee", "other"]).optional(),
    business_email: z.string().nullable().optional(),
    business_phone: z.string().nullable().optional(),
    tax_office: z.string().nullable().optional(),
    tax_number: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    status: z.enum(["active", "archived"]).optional(),
  })
  .strict()

const relationshipsBodySchema = z
  .object({
    organization_id: orgIdSchema,
    relationships: z
      .array(
        z
          .object({
            relationship_type: z.enum(["customer", "supplier", "employee", "representative", "other"]).optional(),
            related_contact_id: z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
            role_label: z.string().nullable().optional(),
            starts_at: z.string().nullable().optional(),
            ends_at: z.string().nullable().optional(),
            notes: z.string().nullable().optional(),
          })
          .strict()
      )
      .max(50),
  })
  .strict()

const channelsBodySchema = z
  .object({
    organization_id: orgIdSchema,
    channels: z
      .array(
        z
          .object({
            channel_kind: z.enum(["phone", "email", "address"]).optional(),
            label: z.string().nullable().optional(),
            purpose: z.enum(["general", "billing", "shipping", "warehouse", "headquarters"]).optional(),
            value: z.string(),
            is_default: z.boolean().optional(),
          })
          .strict()
      )
      .max(100),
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
    if (
      !organizationActionAllowed(
        activeOrg.role,
        "contacts.manage",
        activeOrg.role === "owner",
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

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const contactId = req.params.id
  if (!contactIdSchema.safeParse(contactId).success) {
    return res.status(400).json({ message: "Invalid contact ID" })
  }
  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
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
  const contact = await rehberService.getLiveContact(activeOrg.id, contactId)
  if (!contact) {
    return res.status(404).json({ message: "Not found" })
  }
  const subresource = req.query.subresource
  if (subresource === "relationships" || subresource === "channels") {
    const filter = (col: string, includeHistory: unknown) =>
      includeHistory === "true"
        ? { organization_id: activeOrg.id, contact_id: contactId }
        : { organization_id: activeOrg.id, contact_id: contactId, deleted_at: null }
    if (subresource === "relationships") {
      const relationships = await rehberService.listContactRelationships(
        activeOrg.id,
        contactId
      )
      return res.json({ relationships: relationships.map(mapRelationshipResponse) })
    }
    const channels = await rehberService.listContactChannels(activeOrg.id, contactId)
    return res.json({ channels: channels.map(mapChannelResponse) })
  }
  return res.json({ contact: mapContactResponse(contact) })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const contactId = req.params.id
  if (!contactIdSchema.safeParse(contactId).success) {
    return res.status(400).json({ message: "Invalid contact ID" })
  }
  const subresource = (req.body as any)?.subresource
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const token = sessionToken(req)
  const svc = access(req)

  if (subresource === "relationships" || subresource === "channels") {
    const schema = subresource === "relationships" ? relationshipsBodySchema : channelsBodySchema
    const parsedSub = schema.safeParse(req.body)
    if (!parsedSub.success) {
      return res.status(400).json({ message: "Invalid input" })
    }
    const orgId = (parsedSub.data as any).organization_id
    try {
      if (subresource === "relationships") {
        const rels = (parsedSub.data as any).relationships
        await rehberService.upsertContactRelationships(orgId, contactId, rels, buildPolicyAAdapter(svc, token, orgId))
        const relationships = await rehberService.listContactRelationships(orgId, contactId)
        return res.json({ relationships: relationships.map(mapRelationshipResponse) })
      }
      const chs = (parsedSub.data as any).channels
      await rehberService.upsertContactChannels(orgId, contactId, chs, buildPolicyAAdapter(svc, token, orgId))
      const channels = await rehberService.listContactChannels(orgId, contactId)
      return res.json({ channels: channels.map(mapChannelResponse) })
    } catch (error: any) {
      if (error instanceof RehberInputError) {
        return res.status(400).json({ message: error.message })
      }
      if (error?.message === "REHBER_CONTACT_NOT_FOUND") {
        return res.status(404).json({ message: "Not found" })
      }
      if (error?.message === "REHBER_ACCESS_DENIED") {
        return res.status(403).json({ message: "Access denied" })
      }
      throw error
    }
  }

  const parsed = updateOrDepartSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, action, ...payload } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)

  try {
    const contact =
      action === "depart"
        ? await rehberService.markContactDeparted(
            orgId,
            contactId,
            buildPolicyAAdapter(svc, token, orgId)
          )
        : await rehberService.updateContact(
            orgId,
            contactId,
            payload,
            buildPolicyAAdapter(svc, token, orgId)
          )
    return res.json({ contact: mapContactResponse(contact) })
  } catch (error: any) {
    if (error instanceof RehberInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "REHBER_CONTACT_NOT_FOUND") {
      return res.status(404).json({ message: "Not found" })
    }
    if (error?.message === "REHBER_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}

export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const contactId = req.params.id
  if (!contactIdSchema.safeParse(contactId).success) {
    return res.status(400).json({ message: "Invalid contact ID" })
  }
  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const token = sessionToken(req)
  const svc = access(req)
  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  try {
    await rehberService.deleteContact(
      orgParam,
      contactId,
      buildPolicyAAdapter(svc, token, orgParam)
    )
    return res.json({ deleted: true, id: contactId })
  } catch (error: any) {
    if (error?.message === "REHBER_CONTACT_NOT_FOUND") {
      return res.status(404).json({ message: "Not found" })
    }
    if (error?.message === "REHBER_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
