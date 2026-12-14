import { IdentityAccessDenied, IdentitySessions, isCurrentProtectedOwner, type SecuritySql } from "../../sessions/identity-session"
import { organizationActionAllowed, type OrganizationAction } from "../../authorization/role-action-policy"

/** REH-K11 granular Rehber permissions (Slice 2, #772).
 * Explicit Person×Organization grants with canonical audit/outbox provenance,
 * mirroring the buyer-permission design. `contacts.export` never exists
 * (REH-K14). These grants only authorize Rehber route actions evaluated
 * through organizationActionAllowed(..., auditedMemberGrant).
 */
export const REHBER_PERMISSIONS = [
  "contacts.read",
  "contacts.create",
  "contacts.update",
  "contacts.archive",
  "contacts.delete",
  "contacts.merge",
  "contacts.identity.link",
  "contacts.sensitive.read",
  "contacts.sensitive.manage",
  "contacts.import",
] as const
export type RehberPermission = (typeof REHBER_PERMISSIONS)[number]

export function isRehberPermission(value: unknown): value is RehberPermission {
  return typeof value === "string" && (REHBER_PERMISSIONS as readonly string[]).includes(value)
}

export async function verifiedRehberGrant(
  db: SecuritySql,
  personId: string,
  organizationId: string,
  permission: RehberPermission
): Promise<boolean> {
  if (!/^daprs_[A-Za-z0-9_-]+$/.test(personId) ||
     !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId) ||
     !isRehberPermission(permission)) throw new IdentityAccessDenied()
  const rows = (await db.execute(`select g.id from da_organization_rehber_permission g
    join da_audit_event e on e.id=g.source_audit_event_id
      and e.deleted_at is null and e.module='dogruadres-access'
      and e.actor_person_id=g.issued_by_person_id
      and e.organization_id=g.organization_id
      and e.target_id=g.person_id
      and e.action='organization.rehber_permission_granted'
      and e.resource='rehber-permission'
      and e.new_values->>'grant_id'=g.id
      and e.new_values->>'person_id'=g.person_id
      and e.new_values->>'permission'=g.permission
    where g.person_id=? and g.organization_id=?
      and g.permission=? and g.revoked_at is null
      and (g.expires_at is null or g.expires_at>statement_timestamp())
      and exists(select 1 from da_audit_outbox x
         where x.source_audit_event_id=e.id
           and x.source_module='dogruadres-access' and x.deleted_at is null)`,
    [personId, organizationId, permission])) as { id: unknown }[]
  if (rows.length > 1 || rows.some((row) => typeof row.id !== "string" ||
     !/^darpg_[A-Za-z0-9_-]+$/.test(row.id as string))) throw new IdentityAccessDenied()
  return rows.length === 1
}

/** Single fresh decision for a Rehber route action (REH-K11, Slice 2).
 * Protected Owner follows the shared role policy; a non-Owner member needs
 * an explicit current audited Rehber grant for the exact action. Returns the
 * verified actor context or null (fail closed). Used by organization contacts
 * routes instead of a constant `auditedMemberGrant=false`.
 */
export async function authorizedRehberOrganizationDecision(
  db: SecuritySql,
  token: string,
  organizationId: string,
  action: OrganizationAction
): Promise<{ person_id: string; organization_id: string; actor_type: string; actor_id: string; role: string; is_protected_owner: boolean } | null> {
  if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)) throw new IdentityAccessDenied()
  if (!(isRehberPermission(action) || action === "contacts.manage")) throw new IdentityAccessDenied()
  const membership = await new IdentitySessions(db).organizations(token, organizationId, false)
  if (!membership || membership.organizations.length !== 1 ||
     membership.organizations[0].id !== organizationId) return null
  const activeOrg = membership.organizations[0]
  const role = activeOrg.role
  const owner = role === "owner" && (await isCurrentProtectedOwner(db, membership.person_id, organizationId))
  // Rehber read/manage legacy actions map to granular grants for members.
  const grantAction: RehberPermission =
    action === "contacts.manage" ? "contacts.update" : (action as RehberPermission)
  const grant = role === "owner" ? false :
    await verifiedRehberGrant(db, membership.person_id, organizationId, grantAction)
  if (!organizationActionAllowed(role, action, owner, grant)) return null
  return {
    person_id: membership.person_id,
    organization_id: organizationId,
    actor_type: membership.actor_type ?? "",
    actor_id: membership.actor_id ?? "",
    role,
    // REH-042 (#770): routes use this to gate GLOBAL Person projections;
    // only the verified protected Owner may see canonical Person fields.
    is_protected_owner: owner,
  }
}
