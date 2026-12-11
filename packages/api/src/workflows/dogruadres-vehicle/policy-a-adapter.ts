import type { MedusaContainer } from "@medusajs/framework/types"
import { DOGRUADRES_ACCESS_MODULE } from "../../modules/dogruadres-access/constants"
import type DogruAdresAccessModuleService from "../../modules/dogruadres-access/service"
import type { VehicleAuthorizationAdapter } from "../../modules/dogruadres-vehicle/service"
import { organizationActionAllowed, type OrganizationAction } from "../../modules/dogruadres-access/authorization/role-action-policy"

export type WorkflowPolicyAInput = Readonly<{
  organization_id: string
  actor_type: "user" | "member" | "customer"
  actor_id: string
}>

/**
 * Policy A adapter factory for Medusa vehicle workflows (ADR-0007, #35).
 *
 * Executes a fresh post-lock (L-point) authorization check inside
 * VehicleModuleService.mutateVehicle_ after SELECT ... FOR UPDATE.
 */
export function buildWorkflowPolicyAAdapter(
  container: MedusaContainer,
  input: WorkflowPolicyAInput
): VehicleAuthorizationAdapter {
  return async (operation, organizationId) => {
    if (organizationId !== input.organization_id) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    let accessService: DogruAdresAccessModuleService
    try {
      accessService = container.resolve<DogruAdresAccessModuleService>(DOGRUADRES_ACCESS_MODULE)
    } catch {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    const person = await accessService.resolvePersonForActor({
      actor_id: input.actor_id,
      actor_type: input.actor_type,
    })
    if (!person) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    const organization = await accessService.getOrganization(organizationId)
    if (!organization || organization.status !== "active") {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    const membership = await accessService.getActiveMembership(person.id, organizationId)
    if (!membership || membership.status !== "active") {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    const role = membership.role
    // KM-04 (#780): single central catalog decision. This adapter is only
    // the post-lock (L-point) invocation seam; the decision itself is the
    // shared Foundation policy — never a local role shortcut. Legacy
    // company "admin" grants nothing by label (KM-07); vehicle.delete
    // requires a protected Owner (or an explicit KM-03 grant proven by the
    // caller boundary, auditedMemberGrant=false here denies it).
    const action = (`vehicle.${operation}`) as OrganizationAction
    if (role === "owner") {
      if (membership.protected_owner !== true) {
        throw new Error("VEHICLE_ACCESS_DENIED")
      }
      if (!organizationActionAllowed("owner", action, true, false)) {
        throw new Error("VEHICLE_ACCESS_DENIED")
      }
    } else if (role === "member" || role === "admin") {
      if (!organizationActionAllowed(role, action, false, false)) {
        // F3 (#780): non-baseline actions (vehicle.delete) may still be
        // granted to this membership via KM-02/KM-03 group/personal rows.
        // Consult the fresh live effective-permission decision — never a
        // cached or role-label grant — and fail closed on any doubt.
        let granted = false
        try {
          granted = await accessService.personalEffectivePermission(membership.id, action)
        } catch {
          granted = false
        }
        if (!granted) throw new Error("VEHICLE_ACCESS_DENIED")
      }
    } else {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }

    return {
      organizationId,
      personId: person.id,
      actorType: input.actor_type,
      actorId: input.actor_id,
      role: role as "owner" | "admin" | "member",
    }
  }
}
