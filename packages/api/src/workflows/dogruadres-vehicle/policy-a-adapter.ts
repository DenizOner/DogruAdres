import type { MedusaContainer } from "@medusajs/framework/types"
import { DOGRUADRES_ACCESS_MODULE } from "../../modules/dogruadres-access/constants"
import type DogruAdresAccessModuleService from "../../modules/dogruadres-access/service"
import type { VehicleAuthorizationAdapter } from "../../modules/dogruadres-vehicle/service"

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
    if (role === "owner") {
      if (membership.protected_owner !== true) {
        throw new Error("VEHICLE_ACCESS_DENIED")
      }
    } else if (role === "admin") {
      // Admin allowed for create, update, and delete
    } else if (role === "member") {
      if (operation === "delete") {
        throw new Error("VEHICLE_ACCESS_DENIED")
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
