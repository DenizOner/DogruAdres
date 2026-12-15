import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter } from "../../../../modules/dogruadres-rehber/service"
import { CONTACT_OPERATION_ACTIONS, mapRehberUniqueViolation } from "../../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../../modules/dogruadres-rehber/validation"
import { mapContactResponse, mapRelationshipResponse, mapChannelResponse } from "../route"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const contactIdSchema = z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/)

const updateOrDepartSchema = z
  .object({
    organization_id: orgIdSchema,
    action: z.enum(["update", "depart", "archive", "restore", "restore_deleted"]).optional(),
    display_name: z.string().optional(),
    card_kind: z.enum(["person", "company", "unknown"]).optional(),
    first_name: z.string().nullable().optional(),
    last_name: z.string().nullable().optional(),
    legal_name: z.string().nullable().optional(),
    contact_type: z.enum(["customer", "supplier", "employee", "other"]).optional(),
    business_email: z.string().nullable().optional(),
    business_phone: z.string().nullable().optional(),
    company_alias: z.string().nullable().optional(),
    tax_office: z.string().nullable().optional(),
    tax_number: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    status: z.enum(["active", "archived"]).optional(),
  })
  .strict()

const linkPersonBodySchema = z
  .object({
    organization_id: orgIdSchema,
    action: z.literal("link_person"),
    person_id: z.string().regex(/^daprs_[A-Za-z0-9_-]{1,80}$/),
    linked_membership_id: z.string().regex(/^daomem_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
  })
  .strict()

const unlinkPersonBodySchema = z
  .object({
    organization_id: orgIdSchema,
    action: z.literal("unlink_person"),
  })
  .strict()

const relationshipsBodySchema = z
  .object({
    // S6a/A2: POST dispatches on body.subresource; strict schema must accept it.
    subresource: z.literal("relationships"),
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
    subresource: z.literal("channels"),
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
  return async (operation, orgId) => {
    let decision: Awaited<ReturnType<typeof accessSvc.personalAuthorizedRehberDecision>>
    try {
      const action = (CONTACT_OPERATION_ACTIONS[operation] ?? "contacts.update") as Parameters<ReturnType<typeof access>[ "personalAuthorizedRehberDecision"]>[2]
      decision = await accessSvc.personalAuthorizedRehberDecision(token, orgParam, action)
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
  let rehberDecision: Awaited<ReturnType<typeof svc.personalAuthorizedRehberDecision>>
  try {
    rehberDecision = await svc.personalAuthorizedRehberDecision(token, orgParam, "contacts.read")
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!rehberDecision) {
    return res.status(403).json({ message: "Access denied" })
  }

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const contact = await rehberService.getLiveContact(rehberDecision.organization_id, contactId)
  if (!contact) {
    return res.status(404).json({ message: "Not found" })
  }
  const subresource = req.query.subresource
  if (subresource === "relationships" || subresource === "channels") {
    if (subresource === "relationships") {
      const relationships = await rehberService.listContactRelationships(
        rehberDecision.organization_id,
        contactId
      )
      return res.json({ relationships: relationships.map(mapRelationshipResponse) })
    }
    const channels = await rehberService.listContactChannels(rehberDecision.organization_id, contactId)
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

  // REH-044 (#770): controlled Person link/unlink for an EXISTING card.
  // Both actions require the explicit contacts.identity.link grant via
  // the Policy A adapter; membership re-verification happens at the L
  // point inside the service transaction.
  if (subresource === undefined) {
    const actionPeek = (req.body as any)?.action
    if (actionPeek === "link_person" || actionPeek === "unlink_person") {
      const schema = actionPeek === "link_person" ? linkPersonBodySchema : unlinkPersonBodySchema
      const parsedLink = schema.safeParse(req.body)
      if (!parsedLink.success) {
        return res.status(400).json({ message: "Invalid input" })
      }
      const linkOrgId = (parsedLink.data as any).organization_id as string
      try {
        const contact =
          actionPeek === "link_person"
            ? await rehberService.linkPersonToContact(
                linkOrgId,
                contactId,
                {
                  person_id: (parsedLink.data as any).person_id,
                  linked_membership_id: (parsedLink.data as any).linked_membership_id ?? null,
                },
                buildPolicyAAdapter(svc, token, linkOrgId)
              )
            : await rehberService.unlinkPersonFromContact(linkOrgId, contactId, buildPolicyAAdapter(svc, token, linkOrgId))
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
        if (error?.message === "REHBER_PERSON_NOT_ACTIVE_MEMBER") {
          return res.status(403).json({ message: "Person bu kuruluşun aktif üyesi değil" })
        }
        if (
          error?.message === "REHBER_PERSON_ALREADY_LINKED" ||
          error?.message === "REHBER_PERSON_ALREADY_LINKED_CARD"
        ) {
          return res.status(409).json({ message: "Bu kişi kuruluş rehberinde zaten bir karta bağlı" })
        }
        if (mapRehberUniqueViolation(error)) {
          return res.status(409).json({ message: "Bu kişi kuruluş rehberinde zaten bir karta bağlı" })
        }
        throw error
      }
    }
  }

  const parsed = updateOrDepartSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, action, ...payload } = parsed.data

  try {
    const adapter = buildPolicyAAdapter(svc, token, orgId)
    const contact =
      action === "depart"
        ? await rehberService.markContactDeparted(orgId, contactId, adapter)
        : action === "archive"
          ? await rehberService.archiveContact(orgId, contactId, adapter)
          : action === "restore"
            ? await rehberService.restoreContact(orgId, contactId, adapter)
            : action === "restore_deleted"
              ? await rehberService.restoreDeletedContact(orgId, contactId, adapter)
              : await rehberService.updateContact(orgId, contactId, payload, adapter)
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
    if (mapRehberUniqueViolation(error)) {
      // restore_deleted live-replacement collision (person/mutation keys).
      return res.status(409).json({ message: "Restorasyon çakışması: aynı kişiye/işleme bağlı canlı kart var" })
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
    if (error?.message === "REHBER_CONTACT_HAS_BUSINESS_REFS") {
      return res.status(409).json({ message: "İlişkili iş kaydı bulunan kart silinemez" })
    }
    if (error?.message === "REHBER_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
