import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import {
  authorizeOrganizationAccess,
  type OrganizationAuthorizationResolver,
} from "./organization-authorization"
import type DogruAdresAccessModuleService from "../../modules/dogruadres-access/service"
import { DOGRUADRES_ACCESS_MODULE } from "../../modules/dogruadres-access/constants"
import { organizationActionAllowed } from "../../modules/dogruadres-access/authorization/role-action-policy"
import { enabled, sessionToken } from "./security"

export type DogruAdresOrganizationAction =
  | "organization.read"
  | "membership.list"
  | "membership.manage"
  | "invitation.manage"
  | "audit.timeline.read"
  | "vehicle.read"
  | "vehicle.create"
  | "vehicle.update"
  | "vehicle.delete"

export async function requireOrganizationAccess(
  req: AuthenticatedMedusaRequest,
  organizationId: string,
  action: DogruAdresOrganizationAction
) {
  const principal = {
    actorId: req.auth_context.actor_id,
    actorType: req.auth_context.actor_type,
  }
  let service: DogruAdresAccessModuleService
  try {
    service = req.scope.resolve<DogruAdresAccessModuleService>(DOGRUADRES_ACCESS_MODULE)
  } catch {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization access denied")
  }
  const resolver: OrganizationAuthorizationResolver = {
    resolvePrincipalIdentity: async ({ actorId, actorType }) => {
      const person = await service.resolvePersonForActor({ actor_id: actorId, actor_type: actorType })
      return person ? { actorId, actorType, personId: person.id } : null
    },
    resolveMembership: async (personId, selectedOrganizationId) => {
      const membership = await service.getActiveMembership(personId, selectedOrganizationId)
      return membership
        ? {
            organizationId: selectedOrganizationId,
            personId,
            status: membership.status,
            role: membership.role,
            protectedOwner: membership.protected_owner,
          }
        : null
    },
    resolveResourceOrganization: async (resourceId) => {
      const organization = await service.getOrganization(resourceId)
      return organization?.status === "active" ? organization.id : null
    },
    resolvePolicy: async ({ personId, organizationId: orgId, action: requestedAction }) => {
      const membership = await service.getActiveMembership(personId, orgId)
      if (!membership || membership.status !== "active") return false
      if (requestedAction === "organization.read") {
        // Ordinary active Member/Admin keep the existing scoped read.
        // A protected Owner additionally requires the centrally adjustable
        // Owner action; role label alone must never bypass a narrowed policy.
        if (membership.role === "member" || membership.role === "admin") return true
        return membership.role === "owner" && membership.protected_owner === true &&
          organizationActionAllowed("owner","organization.read",
            await service.currentProtectedOwner(personId,orgId),false)
      }
      if (requestedAction === "invitation.manage" || requestedAction === "membership.manage" || requestedAction === "membership.list" || requestedAction === "audit.timeline.read") {
        // Without a current, audited non-Owner action grant, role-only Admin
        // cannot read private audit/membership or mutate membership/invitations.
        return membership.role === "owner" && membership.protected_owner === true &&
          organizationActionAllowed("owner",requestedAction,
            await service.currentProtectedOwner(personId,orgId),false)
      }
      if (
        requestedAction === "vehicle.read" ||
        requestedAction === "vehicle.create" ||
        requestedAction === "vehicle.update"
      ) {
        // KM-04 (#780): central catalog baseline. Active member/admin may
        // read/create/update own-org vehicles; delete is Owner-only below.
        if (membership.role === "member" || membership.role === "admin") return true
        if (membership.role === "owner") {
          return membership.protected_owner === true
        }
        return false
      }
      if (requestedAction === "vehicle.delete") {
        // Legacy company "admin" has no inherent privilege (KM-07). A
        // current protected Owner may delete; a non-Owner needs an
        // explicit KM-02/KM-03 group/personal grant proven by a fresh
        // live effective-permission read (F3, #780) — never the label.
        if (membership.role === "owner") {
          return membership.protected_owner === true
        }
        try {
          return await service.personalEffectivePermission(membership.id, "vehicle.delete")
        } catch {
          return false
        }
      }
      return false
    },
  }

  const decision = await authorizeOrganizationAccess({
    principal,
    organizationId,
    action,
    operation: "read",
    resourceId: organizationId,
  }, resolver)
  if (!decision.allowed) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization access denied")
  }
  const activeMembership = await service.getActiveMembership(decision.personId, decision.organizationId)
  if (!activeMembership || activeMembership.status !== "active") {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization access denied")
  }
  return {
    personId: decision.personId,
    organizationId: decision.organizationId,
    role: activeMembership.role,
    service,
  }
}

export async function requirePlatformAdministrator(req: AuthenticatedMedusaRequest) {
  if (!enabled()) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "Platform administrator authentication is required")
  }
  const service = req.scope.resolve<DogruAdresAccessModuleService>(DOGRUADRES_ACCESS_MODULE)
  const staff = await service.personalStaff(sessionToken(req),"organization.provision","platform")
  if (!staff) throw new MedusaError(MedusaError.Types.FORBIDDEN,"Platform staff grant and strong authentication required")
  return { actor_id: staff.actor_id, actor_type: staff.actor_type }
}
