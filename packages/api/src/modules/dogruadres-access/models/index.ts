export { Person } from "./person"
export { ActorMapping } from "./actor-mapping"
export { Organization } from "./organization"
export { Membership } from "./membership"
export { PermissionGroup } from "./permission-group"
export { PermissionGroupMembership } from "./permission-group-membership"
export { PersonalPermission } from "./personal-permission"
export { OwnerRemoval } from "./owner-removal"
export { PersonDeletionRequest } from "./person-deletion-request"
export { PersonEmailChange } from "./person-email-change"
export { PersonRecoveryRequest } from "./person-recovery-request"
export { PersonAppearance } from "./person-appearance"
export { Invitation } from "./invitation"
export { AuditEvent } from "./audit-event"
export { AuditOutbox } from "./audit-outbox"

/**
 * Fail module registration immediately when a required Medusa model export is
 * missing. Medusa model.define() returns a model-definition object rather
 * than a JavaScript constructor, so only null/undefined are invalid.
 */
export function requireRegisteredModel<T>(name: string, model: T): T {
  if (model === null || model === undefined) {
    throw new Error(`DOGRUADRES_MODEL_REGISTRATION_INVALID:${name}`)
  }
  return model
}
