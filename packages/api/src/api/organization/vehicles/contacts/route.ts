import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { organizationActionAllowed } from "../../../../modules/dogruadres-access/authorization/role-action-policy"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../../modules/dogruadres-vehicle/service"
import type { VehicleAuthorizationAdapter } from "../../../../modules/dogruadres-vehicle/service"
import { DOGRUADRES_REHBER_MODULE } from "../../../../modules/dogruadres-rehber"
import type RehberModuleService from "../../../../modules/dogruadres-rehber/service"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const vehicleIdSchema = z.string().regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)
const contactIdSchema = z.string().regex(/^dacnt_[A-Za-z0-9_-]{1,80}$/)
const roleLabelSchema = z.enum(["driver", "owner", "manager", "contact"])

const linkBodySchema = z
  .object({
    organization_id: orgIdSchema,
    vehicle_id: vehicleIdSchema,
    contact_id: contactIdSchema,
    role_label: roleLabelSchema.default("contact"),
    notes: z.string().max(300).nullable().optional(),
  })
  .strict()

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): VehicleAuthorizationAdapter {
  return async (_operation, orgId) => {
    let orgDecision: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
    try {
      orgDecision = await accessSvc.personalOrganizations(token, orgParam)
    } catch {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }
    if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }
    const activeOrg = orgDecision.organizations[0]
    if (orgId !== activeOrg.id) throw new Error("VEHICLE_ACCESS_DENIED")
    const actorType = orgDecision.actor_type ?? ""
    const actorId = orgDecision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("VEHICLE_ACCESS_DENIED")
    if (!organizationActionAllowed(activeOrg.role, "contacts.manage", activeOrg.role === "owner", false)) {
      throw new Error("VEHICLE_ACCESS_DENIED")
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

  const token = sessionToken(req)
  const orgParam = req.query.organization
  const vehicleParam = req.query.vehicle_id
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }
  if (typeof vehicleParam !== "string" || !vehicleIdSchema.safeParse(vehicleParam).success) {
    return res.status(400).json({ message: "Invalid vehicle ID" })
  }

  const svc = access(req)
  const orgDecision = await svc.personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (!organizationActionAllowed(activeOrg.role, "contacts.read", activeOrg.role === "owner", false)) {
    return res.status(403).json({ message: "Access denied" })
  }

  const includeHistory = req.query.include_history === "true"
  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const vehicle =
    includeHistory && typeof vehicleSvc.listVehicles === "function"
      ? (await vehicleSvc.listVehicles({ id: vehicleParam, organization_id: activeOrg.id }, { withDeleted: true, take: 1 }))[0] ?? null
      : await vehicleSvc.getLiveVehicle(activeOrg.id, vehicleParam)
  if (!vehicle) return res.status(404).json({ message: "Vehicle not found" })

  const links = await vehicleSvc.listVehicleContactLinks(activeOrg.id, vehicleParam, includeHistory)

  const rehberSvc = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const contactIds = Array.from(new Set(links.map((l: any) => String(l.contact_id)).filter(Boolean)))
  const orgContacts = contactIds.length
    ? await rehberSvc.listOrgContacts(
        { id: contactIds, organization_id: activeOrg.id },
        { take: contactIds.length }
      )
    : []
  const contactById = new Map<string, any>()
  for (const c of orgContacts) contactById.set(c.id, c)

  const contacts = links.map((link: any) => {
    const c = contactById.get(link.contact_id)
    return {
      link_id: link.id,
      vehicle_id: link.vehicle_id,
      contact_id: link.contact_id,
      role_label: link.role_label,
      notes: link.notes ?? null,
      unlinked_at: link.unlinked_at ?? null,
      created_at: link.created_at,
      contact: c
        ? {
            id: c.id,
            display_name: c.display_name,
            contact_type: c.contact_type,
            business_email: c.business_email ?? null,
            business_phone: c.business_phone ?? null,
            status: c.status,
          }
        : null,
    }
  })

  return res.status(200).json({ organization_id: activeOrg.id, vehicle_id: vehicleParam, contacts })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!(await csrf(req))) return res.status(403).json({ message: "Invalid CSRF token" })

  const parsed = linkBodySchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid link payload" })
  const { organization_id, vehicle_id, contact_id, role_label, notes } = parsed.data

  const token = sessionToken(req)
  const svc = access(req)
  const orgDecision = await svc.personalOrganizations(token, organization_id)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (!organizationActionAllowed(activeOrg.role, "contacts.manage", activeOrg.role === "owner", false)) {
    return res.status(403).json({ message: "Access denied" })
  }

  const rehberSvc = req.scope.resolve<RehberModuleService>(DOGRUADRES_REHBER_MODULE)
  const foundContacts = await rehberSvc.listOrgContacts({
    id: contact_id,
    organization_id: activeOrg.id,
    deleted_at: null,
  })
  const policyAdapter = buildPolicyAAdapter(svc, token, organization_id)
  if (foundContacts.length !== 1) {
    try { await policyAdapter("update", activeOrg.id) } catch { return res.status(403).json({ message: "Access denied" }) }
    return res.status(404).json({ message: "Contact not found in organization" })
  }
  if (foundContacts[0].status !== "active") {
    try { await policyAdapter("update", activeOrg.id) } catch { return res.status(403).json({ message: "Access denied" }) }
    return res.status(409).json({ message: "Archived contact cannot be newly linked" })
  }

  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  try {
    const link = await vehicleSvc.linkContactToVehicle(
      activeOrg.id,
      vehicle_id,
      contact_id,
      role_label,
      notes ?? null,
      policyAdapter
    )
    let afterContacts: any[] = []
    let afterCheckFailed = false
    try {
      afterContacts = await rehberSvc.listOrgContacts({
        id: contact_id,
        organization_id: activeOrg.id,
        deleted_at: null,
      })
    } catch {
      afterCheckFailed = true
    }
    if (afterCheckFailed || afterContacts.length !== 1 || afterContacts[0].status !== "active") {
      let compStatus: "reverted" | "failed" | "unverified" = "failed"
      try {
        const reverted = await vehicleSvc.unlinkContactFromVehicle(
          activeOrg.id,
          vehicle_id,
          contact_id,
          policyAdapter,
          {},
          link?.id
        )
        compStatus = reverted && reverted.unlinked_at ? "reverted" : "unverified"
      } catch {
        compStatus = "failed"
      }
      if (compStatus === "reverted") {
        return res.status(afterCheckFailed ? 503 : 409).json({
          message: afterCheckFailed
            ? "Contact status could not be verified after linking; vehicle link was reverted"
            : "Contact was archived or deleted concurrently; vehicle link was reverted",
          compensation_status: "reverted",
          compensated: true,
          link_id: link?.id ?? null,
        })
      }
      let liveLinkPresent: boolean | "unknown" = "unknown"
      if (typeof vehicleSvc.listVehicleContactLinks === "function") {
        try {
          const liveLinks = await vehicleSvc.listVehicleContactLinks(activeOrg.id, vehicle_id, false)
          liveLinkPresent = Array.isArray(liveLinks)
            ? liveLinks.some((l: any) => l && (link?.id ? l.id === link.id : l.contact_id === contact_id) && !l.unlinked_at)
            : "unknown"
        } catch {
          liveLinkPresent = "unknown"
        }
      }
      return res.status(500).json({
        message: afterCheckFailed
          ? "Contact status could not be verified and automatic link rollback could not be completed"
          : "Contact was archived or deleted concurrently and automatic link rollback could not be completed",
        compensation_status: compStatus,
        compensated: false,
        live_link_present: liveLinkPresent,
        link_id: link?.id ?? null,
      })
    }
    return res.status(201).json({ link })
  } catch (err: any) {
    if (err?.message === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    return res.status(500).json({ message: "Failed to link contact" })
  }
}

export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!(await csrf(req))) return res.status(403).json({ message: "Invalid CSRF token" })

  const orgParam = req.query.organization
  const vehicleParam = req.query.vehicle_id
  const contactParam = req.query.contact_id
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }
  if (typeof vehicleParam !== "string" || !vehicleIdSchema.safeParse(vehicleParam).success) {
    return res.status(400).json({ message: "Invalid vehicle ID" })
  }
  if (typeof contactParam !== "string" || !contactIdSchema.safeParse(contactParam).success) {
    return res.status(400).json({ message: "Invalid contact ID" })
  }

  const token = sessionToken(req)
  const svc = access(req)
  const orgDecision = await svc.personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (!organizationActionAllowed(activeOrg.role, "contacts.manage", activeOrg.role === "owner", false)) {
    return res.status(403).json({ message: "Access denied" })
  }

  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  try {
    const link = await vehicleSvc.unlinkContactFromVehicle(
      activeOrg.id,
      vehicleParam,
      contactParam,
      buildPolicyAAdapter(svc, token, orgParam)
    )
    return res.status(200).json({ unlinked: true, link })
  } catch (err: any) {
    if (err?.message === "VEHICLE_NOT_FOUND" || err?.message === "VEHICLE_CONTACT_LINK_NOT_FOUND") {
      return res.status(404).json({ message: "Link not found" })
    }
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    return res.status(500).json({ message: "Failed to unlink contact" })
  }
}
