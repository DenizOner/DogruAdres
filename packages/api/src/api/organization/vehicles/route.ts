import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../modules/dogruadres-vehicle/service"
import type { VehicleAuthorizationAdapter } from "../../../modules/dogruadres-vehicle/service"
import { VehicleInputError } from "../../../modules/dogruadres-vehicle/validation"
import { organizationActionAllowed, type OrganizationAction } from "../../../modules/dogruadres-access/authorization/role-action-policy"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const vehicleIdSchema = z.string().regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)

/**
 * Policy A adapter factory (ADR-0007, #35).
 *
 * Returns a VehicleAuthorizationAdapter that makes a FRESH personalOrganizations() call
 * AFTER the Vehicle FOR UPDATE lock — this is the authoritative L-point per ADR-0007.
 *
 * The closure captures only the Foundation access service reference, the session token,
 * and the validated org param. No pre-lock snapshot data is captured or replayed.
 * The fresh call runs inside authorizeMutation_() which is invoked after SELECT…FOR UPDATE
 * and before the first domain write, satisfying ADR-0007's "no cached/replayed grant" rule.
 *
 * Concurrency note: VehicleModuleService is a Medusa singleton (asValue in Awilix root
 * container). The adapter is passed as a call parameter, not stored on the service instance,
 * eliminating any shared mutable field across concurrent requests.
 */
function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): VehicleAuthorizationAdapter {
  return async (operation, orgId) => {
    // Post-lock L-point: fresh READ COMMITTED Foundation SELECT (ADR-0007).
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
    // KM-04 (DA-KM-04/#780): the central catalog is the decision. The role
    // label alone never grants vehicle.delete (legacy admin included); a
    // non-Owner needs an effective group/personal permission for it, which
    // is evaluated by the membership service boundary — here the adapter
    // fails closed for every non-baseline action it cannot prove.
    const action = (`vehicle.${operation}`) as OrganizationAction
    const protectedOwner = activeOrg.role === "owner" && (activeOrg as any).protected_owner === true
    if (activeOrg.role === "owner") {
      if (!protectedOwner) throw new Error("VEHICLE_ACCESS_DENIED")
      if (!organizationActionAllowed("owner", action, true, false)) throw new Error("VEHICLE_ACCESS_DENIED")
    } else if (activeOrg.role === "member" || activeOrg.role === "admin") {
      // Baseline actions (read/create/update) are member entitlements.
      // vehicle.delete is non-delegable by role: only a protected Owner
      // (handled above) or an explicit KM-03 group/personal grant may do
      // it. F3 (#780): consult the fresh live effective decision for the
      // caller's membership; fail closed on any doubt.
      if (!organizationActionAllowed(activeOrg.role, action, false, false)) {
        const membershipId = (activeOrg as any).membership_id ?? (activeOrg as any).id
        let granted = false
        try {
          granted = typeof membershipId === "string" &&
            await accessSvc.personalEffectivePermission(membershipId, action)
        } catch {
          granted = false
        }
        if (!granted) throw new Error("VEHICLE_ACCESS_DENIED")
      }
    } else {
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
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const svc = access(req)
  const orgDecision = await svc.personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  // Active-status enforcement: personalOrganizations() SQL (identity-session.ts:244,247) enforces
  //   o.status='active' AND m.status='active' as immutable WHERE conditions.
  // Inactive org/member rows are excluded at the query level and never reach this handler.
  // 'status' is NOT included in the SELECT list (identity-session.ts:236) — an application-layer
  // field check would read 'undefined' and would incorrectly block all valid users.
  // SQL contract reference: packages/api/src/modules/dogruadres-access/sessions/identity-session.ts:232-249

  // Project the caller's current delete capability from the same live
  // permission-group evaluation used by the Policy A mutation adapter.
  // The UI consumes this result only for affordance visibility; DELETE
  // independently repeats the authoritative post-lock decision.
  let canDeleteVehicle = false
  // personalOrganizations() already returned the active membership ID from
  // the same live session/membership SQL decision. Reuse it instead of
  // issuing a second membership lookup; the effective-permission service
  // still re-checks active status and grant state before projecting true.
  const membershipId = (activeOrg as any).membership_id
  if (typeof membershipId === "string") {
    try {
      canDeleteVehicle = await svc.personalEffectivePermission(membershipId, "vehicle.delete")
    } catch {
      canDeleteVehicle = false
    }
  }

  const includeDeleted = req.query?.include_deleted === "true" || req.query?.include_deleted === "1"
  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const vehicles = includeDeleted
    ? await vehicleService.listAllVehicles(activeOrg.id)
    : await vehicleService.listLiveVehicles(activeOrg.id)
  return res.json({
    permissions: { vehicle_delete: canDeleteVehicle },
    vehicles: vehicles.map((v: any) => ({
      id: v.id,
      organization_id: v.organization_id,
      plate: v.plate,
      plate_key: v.plate_key,
      vin: v.vin,
      vin_key: v.vin_key,
      label: v.label,
      make: v.make,
      model: v.model,
      model_year: v.model_year,
      created_at: v.created_at,
      updated_at: v.updated_at,
      deleted_at: v.deleted_at ?? null,
    })),
  })
}

function mapVehicleResponse(v: any) {
  return {
    id: v.id,
    organization_id: v.organization_id,
    plate: v.plate,
    plate_key: v.plate_key,
    vin: v.vin,
    vin_key: v.vin_key,
    label: v.label,
    make: v.make,
    model: v.model,
    model_year: v.model_year,
    created_at: v.created_at,
    updated_at: v.updated_at,
  }
}

/**
 * POST /organization/vehicles — Foundation Policy A entegrasyonu (ADR-0007, #35, #221)
 *
 * Two personalOrganizations() calls per request (ADR-0007 §"no cached/replayed grant"):
 *   1. Pre-lock fail-closed gate in this handler (early 403, NOT the authoritative decision).
 *   2. Fresh post-lock L-point inside the adapter, invoked by authorizeMutation_()
 *      AFTER SELECT…FOR UPDATE and BEFORE the first domain write.
 *
 * Concurrency note: VehicleModuleService is a Medusa singleton (asValue in Awilix root
 * container). The adapter is passed as a call parameter — not stored on the service instance —
 * eliminating any shared mutable field across concurrent requests.
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const orgParam = req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "Access denied" })

  const token = sessionToken(req)
  const accessSvc = access(req)

  // Pre-lock fail-closed gate: reject if not an active member.
  // IdentityAccessDenied (missing/malformed session cookie) is caught → 403.
  try {
    const earlyCheck = await accessSvc.personalOrganizations(token, orgParam)
    if (!earlyCheck || !earlyCheck.organizations || earlyCheck.organizations.length === 0) {
      return res.status(403).json({ message: "Access denied" })
    }
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }

  // Policy A adapter: authoritative L-point runs AFTER Vehicle FOR UPDATE lock.
  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)

  try {
    const vehicle = await vehicleService.createVehicle(orgParam, req.body, adapter)
    return res.status(201).json({ vehicle: mapVehicleResponse(vehicle) })
  } catch (err: any) {
    if (err instanceof VehicleInputError || err?.code === "INVALID_VEHICLE_INPUT") {
      return res.status(400).json({ message: "Invalid vehicle input", code: err.code ?? "INVALID_VEHICLE_INPUT" })
    }
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    // PostgreSQL unique constraint violation (plate/VIN duplicate within org): code 23505
    if (err?.code === "23505" || (typeof err?.message === "string" && err.message.toLowerCase().includes("unique"))) {
      return res.status(409).json({ message: "Duplicate plate or VIN", code: "VEHICLE_CONFLICT" })
    }
    throw err
  }
}

/**
 * PATCH /organization/vehicles — Foundation Policy A entegrasyonu (ADR-0007, #35, #221)
 *
 * Vehicle ID is passed as `vehicle_id` query param (single-endpoint design; no nested :id route).
 * See POST for two-call L-point flow and concurrency notes.
 */
export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const orgParam = req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const vehicleIdParam = req.query.vehicle_id
  if (typeof vehicleIdParam !== "string" || !vehicleIdSchema.safeParse(vehicleIdParam).success) {
    return res.status(400).json({ message: "Invalid vehicle ID" })
  }

  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "Access denied" })

  const token = sessionToken(req)
  const accessSvc = access(req)

  try {
    const earlyCheck = await accessSvc.personalOrganizations(token, orgParam)
    if (!earlyCheck || !earlyCheck.organizations || earlyCheck.organizations.length === 0) {
      return res.status(403).json({ message: "Access denied" })
    }
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }

  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)

  try {
    const vehicle = await vehicleService.updateVehicle(orgParam, vehicleIdParam, req.body, adapter)
    return res.status(200).json({ vehicle: mapVehicleResponse(vehicle) })
  } catch (err: any) {
    if (err instanceof VehicleInputError || err?.code === "INVALID_VEHICLE_INPUT") {
      return res.status(400).json({ message: "Invalid vehicle input", code: err.code ?? "INVALID_VEHICLE_INPUT" })
    }
    if (err?.message === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    // PostgreSQL unique constraint violation (plate/VIN duplicate within org): code 23505
    if (err?.code === "23505" || (typeof err?.message === "string" && err.message.toLowerCase().includes("unique"))) {
      return res.status(409).json({ message: "Duplicate plate or VIN", code: "VEHICLE_CONFLICT" })
    }
    throw err
  }
}

/**
 * DELETE /organization/vehicles — Foundation Policy A entegrasyonu (ADR-0007, #35, #221)
 *
 * Flow: same as PATCH, then deleteVehicle → 204.
 * The Policy A L-point allows a protected Owner or a current explicit
 * permission-group grant; role labels alone never authorize deletion.
 * The domain service trusts this verified decision and does not re-apply
 * legacy role-only restrictions.
 */
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const orgParam = req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const vehicleIdParam = req.query.vehicle_id
  if (typeof vehicleIdParam !== "string" || !vehicleIdSchema.safeParse(vehicleIdParam).success) {
    return res.status(400).json({ message: "Invalid vehicle ID" })
  }

  let csrfValid = false
  try { csrfValid = await csrf(req) } catch {}
  if (!csrfValid) return res.status(403).json({ message: "Access denied" })

  const token = sessionToken(req)
  const accessSvc = access(req)

  try {
    const earlyCheck = await accessSvc.personalOrganizations(token, orgParam)
    if (!earlyCheck || !earlyCheck.organizations || earlyCheck.organizations.length === 0) {
      return res.status(403).json({ message: "Access denied" })
    }
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }

  const adapter = buildPolicyAAdapter(accessSvc, token, orgParam)
  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)

  try {
    await vehicleService.deleteVehicle(orgParam, vehicleIdParam, adapter)
    return res.status(204).end()
  } catch (err: any) {
    if (err?.message === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    throw err
  }
}
