import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../personal/security"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../modules/dogruadres-vehicle/service"
import type { Operation, VerifiedMutation } from "../../../modules/dogruadres-vehicle/service"
import { VehicleInputError } from "../../../modules/dogruadres-vehicle/validation"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const vehicleIdSchema = z.string().regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)

/**
 * Resolves the Foundation Policy A authorization decision from the already-verified
 * personalOrganizations() result. Called by the VehicleAuthorizationAdapter after the
 * Vehicle lock/read (FOR UPDATE), immediately before the Vehicle domain write.
 *
 * Policy A (ADR-0007): L is snapshot acquisition of the final SELECT after the required
 * Vehicle lock/read and before the first Vehicle write. The adapter carries the already-
 * obtained L-point decision; no second Foundation round-trip is needed.
 */
function buildPolicyAAdapter(
  activeOrg: { id: string; role: string },
  personId: string,
  actorType: string,
  actorId: string
) {
  return async (_operation: Operation, orgId: string): Promise<VerifiedMutation> => {
    // Cross-org mutation guard: adapter is scoped to the verified org only.
    if (orgId !== activeOrg.id) throw new Error("VEHICLE_ACCESS_DENIED")
    if (!["user", "member", "customer"].includes(actorType)) throw new Error("VEHICLE_ACCESS_DENIED")
    if (!["owner", "admin", "member"].includes(activeOrg.role)) throw new Error("VEHICLE_ACCESS_DENIED")
    return {
      organizationId: activeOrg.id,
      personId,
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
  // SQL contract reference: packages/api/src/modules/dogruadres-access/identity-session.ts:232-249

  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const vehicles = await vehicleService.listLiveVehicles(activeOrg.id)
  return res.json({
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
 * Flow: enabled() → org param validate → csrf() → personalOrganizations() [L-point] →
 *       fail-closed 403 → build Policy A adapter → setAuthorizationAdapter →
 *       createVehicle (FOR UPDATE lock → adapter() → audit+outbox in one txn) → 201
 *
 * Policy A L-point: personalOrganizations() is called in the route handler (before the
 * Vehicle FOR UPDATE lock). The adapter closure carries this pre-verified decision and
 * delivers it to authorizeMutation_() which runs AFTER the lock — no second Foundation
 * round-trip is made. The closure captures and replays only the already-obtained snapshot.
 *
 * Concurrency note: req.scope.resolve() returns a request-scoped container child on every
 * HTTP request. The authorizationAdapter_ field set here is therefore per-request and
 * cannot be shared across concurrent requests.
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
  const orgDecision = await access(req).personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  const actorType = orgDecision.actor_type ?? ""
  const actorId = orgDecision.actor_id ?? ""

  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  vehicleService.setAuthorizationAdapter(buildPolicyAAdapter(activeOrg, orgDecision.person_id, actorType, actorId))

  try {
    const vehicle = await vehicleService.createVehicle(activeOrg.id, req.body)
    return res.status(201).json({ vehicle: mapVehicleResponse(vehicle) })
  } catch (err: any) {
    if (err instanceof VehicleInputError || err?.code === "INVALID_VEHICLE_INPUT") {
      return res.status(400).json({ message: "Invalid vehicle input", code: err.code ?? "INVALID_VEHICLE_INPUT" })
    }
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    // Plate/VIN uniqueness violation (IDX_da_vehicle_org_plate_live / IDX_da_vehicle_org_vin_live)
    if (err?.code === "P2002" || (typeof err?.message === "string" && err.message.includes("unique constraint"))) {
      return res.status(409).json({ message: "Duplicate plate or VIN", code: "VEHICLE_CONFLICT" })
    }
    throw err
  }
}

/**
 * PATCH /organization/vehicles — Foundation Policy A entegrasyonu (ADR-0007, #35, #221)
 *
 * Vehicle ID is passed as `vehicle_id` query param (single-endpoint design; no nested :id route).
 * See POST for concurrency and L-point notes.
 * Flow: same as POST, then updateVehicle → 200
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
  const orgDecision = await access(req).personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  const actorType = orgDecision.actor_type ?? ""
  const actorId = orgDecision.actor_id ?? ""

  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  vehicleService.setAuthorizationAdapter(buildPolicyAAdapter(activeOrg, orgDecision.person_id, actorType, actorId))

  try {
    const vehicle = await vehicleService.updateVehicle(activeOrg.id, vehicleIdParam, req.body)
    return res.status(200).json({ vehicle: mapVehicleResponse(vehicle) })
  } catch (err: any) {
    if (err instanceof VehicleInputError || err?.code === "INVALID_VEHICLE_INPUT") {
      return res.status(400).json({ message: "Invalid vehicle input", code: err.code ?? "INVALID_VEHICLE_INPUT" })
    }
    if (err?.message === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    // Plate/VIN uniqueness violation (IDX_da_vehicle_org_plate_live / IDX_da_vehicle_org_vin_live)
    if (err?.code === "P2002" || (typeof err?.message === "string" && err.message.includes("unique constraint"))) {
      return res.status(409).json({ message: "Duplicate plate or VIN", code: "VEHICLE_CONFLICT" })
    }
    throw err
  }
}

/**
 * DELETE /organization/vehicles — Foundation Policy A entegrasyonu (ADR-0007, #35, #221)
 *
 * Flow: same as PATCH, then deleteVehicle → 204
 * Only Owner role may delete; member deletion is rejected by the service layer (VEHICLE_ACCESS_DENIED).
 * See POST for concurrency and L-point notes.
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
  const orgDecision = await access(req).personalOrganizations(token, orgParam)
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  const actorType = orgDecision.actor_type ?? ""
  const actorId = orgDecision.actor_id ?? ""

  const vehicleService = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  vehicleService.setAuthorizationAdapter(buildPolicyAAdapter(activeOrg, orgDecision.person_id, actorType, actorId))

  try {
    await vehicleService.deleteVehicle(activeOrg.id, vehicleIdParam)
    return res.status(204).end()
  } catch (err: any) {
    if (err?.message === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (err?.message === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    throw err
  }
}
