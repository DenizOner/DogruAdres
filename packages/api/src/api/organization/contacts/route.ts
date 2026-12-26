import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../modules/dogruadres-rehber/service"
import type { RehberAuthorizationAdapter, RehberMutationContext } from "../../../modules/dogruadres-rehber/service"
import { CONTACT_OPERATION_ACTIONS, mapRehberUniqueViolation } from "../../../modules/dogruadres-rehber/service"
import { RehberInputError } from "../../../modules/dogruadres-rehber/validation"
import { contactsRateAllow } from "./rate-limit"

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
    company_alias: z.string().nullable().optional(),
    tax_office: z.string().nullable().optional(),
    tax_number: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    relationships: z.array(relationshipRequestSchema).max(50).optional(),
    channels: z.array(channelRequestSchema).max(100).optional(),
    client_mutation_id: z.string().max(128).optional(),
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
      // Fresh Policy A decision at call time (pre-lock and L-point in service).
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

export function mapContactResponse(c: any, person?: { display_name?: string | null; mobile_phone?: string | null } | null) {
  return {
    id: c.id,
    organization_id: c.organization_id,
    person_id: c.person_id ?? null,
    linked_membership_id: c.linked_membership_id ?? null,
    // KM-05 (#780): canonical Person projection for linked cards. The
    // card's own display_name/business_* remain the company-private
    // fields; canonical_name/canonical_mobile_phone are read live from
    // da_person (never copied into the card, slow-drifting or linkable
    // by email/phone equality). Owners may VIEW canonical fields
    // read-only; writes stay on the company card only (#253).
    canonical_display_name: person?.display_name ?? null,
    canonical_mobile_phone: person?.mobile_phone ?? null,
    card_kind: c.card_kind ?? "unknown",
    first_name: c.first_name ?? null,
    last_name: c.last_name ?? null,
    legal_name: c.legal_name ?? null,
    needs_reconciliation: c.needs_reconciliation ?? c.card_kind === "unknown",
    contact_type: c.contact_type,
    display_name: c.display_name,
    business_email: c.business_email ?? null,
    business_phone: c.business_phone ?? null,
    company_alias: c.company_alias ?? null,
    tax_office: c.tax_office ?? null,
    tax_number: c.tax_number ?? null,
    notes: c.notes ?? null,
    status: c.status,
    departed_at: c.departed_at ?? null,
    // S6b/A5: relationship-state projection attached by listContactsPage
    // (absent on single-card reads; consumers fall back to legacy fields).
    active_relationship_types: Array.isArray(c.active_relationship_types) ? c.active_relationship_types : null,
    employee_relationship_ended: c.employee_relationship_ended ?? null,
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
  // REH-049 (#770): bounded server-side pagination + search. limit is
  // clamped in the service (max 100); cursor is an opaque keyset token.
  const limitParam = req.query.limit
  let limitValue: number | undefined
  if (limitParam !== undefined) {
    if (typeof limitParam !== "string" || !/^\d+$/.test(limitParam)) {
      return res.status(400).json({ message: "Invalid limit" })
    }
    limitValue = Number(limitParam)
  }
  const cursorParam = req.query.cursor
  if (cursorParam !== undefined && (typeof cursorParam !== "string" || cursorParam.length > 512)) {
    return res.status(400).json({ message: "Invalid cursor" })
  }
  const qParam = req.query.q
  if (qParam !== undefined && (typeof qParam !== "string" || qParam.length > 100)) {
    return res.status(400).json({ message: "Invalid search" })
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
  // F4 (#770): bounded list/search rate per organization+person.
  if (!contactsRateAllow(`list:${rehberDecision.organization_id}:${rehberDecision.person_id}`, 240)) {
    return res.status(429).json({ message: "Çok fazla istek; biraz bekleyin" })
  }

  const rehberService = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  // Some Medusa module-service instances do not expose __pg_connection__ or
  // baseRepository_ on the generated service object. Resolve the request's
  // already-registered PostgreSQL connection explicitly so keyset paging
  // uses the same real DB connection as the surrounding Organization routes.
  const pageContext: RehberMutationContext | undefined = (() => {
    try {
      const pgConnection = req.scope.resolve("__pg_connection__") as { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined
      return pgConnection && typeof pgConnection.raw === "function"
        ? { rehberPageConnection: pgConnection }
        : undefined
    } catch {
      // Preserve the service's own transaction/repository fallback. If no
      // executor exists there either, listContactsPage fails closed with 503.
      return undefined
    }
  })()
  let page: Awaited<ReturnType<RehberModuleService["listContactsPage"]>>
  try {
    page = await rehberService.listContactsPage(rehberDecision.organization_id, {
      contact_type: typeParam,
      status: statusParam,
      limit: limitValue,
      cursor: (cursorParam as string | undefined) ?? null,
      q: (qParam as string | undefined) ?? null,
    }, pageContext)
  } catch (error: any) {
    if (error?.message === "REHBER_CURSOR_INVALID") {
      return res.status(400).json({ message: "Invalid cursor" })
    }
    if (error?.message === "REHBER_CURSOR_PG_UNAVAILABLE" || error?.message === "REHBER_CURSOR_ROW_INVALID") {
      return res.status(503).json({ message: "Contact pagination is temporarily unavailable" })
    }
    throw error
  }
  const contacts = page.contacts as any[]
  // REH-042 (#770): canonical Person display fields (name/mobile) are
  // GLOBAL Person data. They are projected only for the verified
  // protected Owner of THIS Organization; a plain contacts.read member
  // (or an audited non-owner grant holder) never receives them through
  // this route. UI hiding alone is not the control.
  const isProtectedOwnerLike = Boolean((rehberDecision as any).is_protected_owner)
  const personIds = [...new Set(contacts.map((c: any) => c.person_id).filter(Boolean))]
  const personsById = new Map<string, { display_name: string | null; mobile_phone: string | null }>()
  if (personIds.length && isProtectedOwnerLike) {
    const rows = await access(req).personalPersonDisplayFields(rehberDecision.organization_id, personIds)
    for (const r of rows) personsById.set(r.id, { display_name: r.display_name, mobile_phone: r.mobile_phone })
  }
  return res.json({
    contacts: contacts.map((c: any) => mapContactResponse(c, c.person_id && isProtectedOwnerLike ? personsById.get(c.person_id) ?? null : null)),
    page: { limit: page.limit, has_more: page.has_more, next_cursor: page.next_cursor },
  })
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
  // A membership id alone never proves a Person link (REH-K06): without an
  // explicit person_id there is nothing to verify, so reject the binding.
  if (!contactPayload.person_id && contactPayload.linked_membership_id) {
    return res.status(400).json({ message: "linked_membership_id requires person_id" })
  }
  if (contactPayload.person_id) {
    // REH-K11: binding a verified Person identity additionally requires the
    // explicit contacts.identity.link grant (Owner included via catalog).
    let linkDecision: Awaited<ReturnType<typeof svc.personalAuthorizedRehberDecision>>
    try {
      linkDecision = await svc.personalAuthorizedRehberDecision(token, orgId, "contacts.identity.link")
    } catch (error) {
      if (error instanceof IdentityAccessDenied) {
        return res.status(403).json({ message: "Access denied" })
      }
      throw error
    }
    if (!linkDecision) {
      return res.status(403).json({ message: "Access denied" })
    }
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
    if (error?.message === "REHBER_IDEMPOTENCY_CONFLICT") {
      return res.status(409).json({ message: "Aynı işlem kimliği farklı içerikle gönderildi" })
    }
    if (error?.message === "REHBER_PERSON_ALREADY_LINKED") {
      return res.status(409).json({
        message: "Bu kişi için kuruluş rehberinde zaten bir kart mevcut",
      })
    }
    if (error?.message === "REHBER_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    if (mapRehberUniqueViolation(error)) {
      // F5: concurrent loser of the unique partial indexes -> 409, never 5xx.
      return res.status(409).json({ message: "Aynı işlem kimliği farklı içerikle gönderildi" })
    }
    throw error
  }
}
