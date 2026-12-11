import { IdentityAccessDenied, type SecuritySql } from "../sessions/identity-session"
import {
  isDelegableOrganizationAction,
  type OrganizationAction,
  type PersonalPermissionDecision,
} from "./role-action-policy"

/**
 * #778 Slice 2: audited permission-group and personal-override evidence.
 * Every positive proof must join its canonical audit event AND outbox row;
 * a bare table row never authorizes (same discipline as buyer/product grants).
 */

function assertIds(personId: string, organizationId: string) {
  if (!/^daprs_[A-Za-z0-9_-]+$/.test(personId) ||
      !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)) throw new IdentityAccessDenied()
}

/**
 * Live-membership gate for Slice 2 proofs (#778 review A3): group/override
 * rows are keyed by (person, organization), but only a currently ACTIVE
 * membership may consume them. A revoked-then-reinvited membership must
 * start from a clean slate — old group actions and personal allows must
 * never silently resurrect.
 */
async function hasLiveMembership(db: SecuritySql, personId: string, organizationId: string): Promise<boolean> {
  const rows = await db.execute(
    `select id from da_organization_membership
     where person_id=? and organization_id=? and status='active'
       and revoked_at is null and deleted_at is null limit 2`,
    [personId, organizationId]) as { id: unknown }[]
  if (rows.length > 1 || rows.some(r => typeof r.id !== "string")) throw new IdentityAccessDenied()
  return rows.length === 1
}

/** OR across all groups the Person belongs to in this Organization. */
export async function verifiedGroupActionGrant(
  db: SecuritySql, personId: string, organizationId: string, action: OrganizationAction
): Promise<boolean> {
  assertIds(personId, organizationId)
  if (!isDelegableOrganizationAction(action)) return false
  if (!await hasLiveMembership(db, personId, organizationId)) return false
  const rows = await db.execute(`select a.id from da_permission_group_member gm
    join da_permission_group grp on grp.id=gm.group_id and grp.deleted_at is null
      and grp.organization_id=gm.organization_id
    join da_permission_group_action a on a.group_id=grp.id and a.deleted_at is null
      and a.organization_id=gm.organization_id and a.action=?
    join da_audit_event e on e.id=a.source_audit_event_id
      and e.deleted_at is null and e.module='dogruadres-access'
      and e.organization_id=a.organization_id and e.target_id=a.group_id
      and e.action='organization.permission_group_action_assigned'
      and e.resource='permission-group-action'
      and e.new_values->>'group_id'=a.group_id
      and e.new_values->>'action'=a.action
    where gm.person_id=? and gm.organization_id=? and gm.deleted_at is null
      and exists (select 1 from da_audit_outbox x
        where x.source_audit_event_id=e.id
          and x.source_module='dogruadres-access' and x.deleted_at is null)`,
    [action, personId, organizationId]) as { id: unknown }[]
  if (rows.length > 200 || rows.some(r => typeof r.id !== "string" || !/^dapgra_[A-Za-z0-9_-]+$/.test(r.id as string))) {
    throw new IdentityAccessDenied()
  }
  return rows.length >= 1
}

/** Personal three-state decision for one action. No row/delete => inherit. */
export async function verifiedPersonalOverride(
  db: SecuritySql, personId: string, organizationId: string, action: OrganizationAction
): Promise<PersonalPermissionDecision> {
  assertIds(personId, organizationId)
  if (!isDelegableOrganizationAction(action)) return "inherit"
  if (!await hasLiveMembership(db, personId, organizationId)) return "inherit"
  const rows = await db.execute(`select o.decision from da_personal_permission_override o
    join da_audit_event e on e.id=o.source_audit_event_id
      and e.deleted_at is null and e.module='dogruadres-access'
      and e.organization_id=o.organization_id and e.target_id=o.person_id
      and e.action in ('organization.personal_permission_allowed','organization.personal_permission_denied')
      and e.resource='personal-permission-override'
      and e.new_values->>'person_id'=o.person_id
      and e.new_values->>'action'=o.action
      and e.new_values->>'decision'=o.decision
    where o.person_id=? and o.organization_id=? and o.action=? and o.deleted_at is null
      and exists (select 1 from da_audit_outbox x
        where x.source_audit_event_id=e.id
          and x.source_module='dogruadres-access' and x.deleted_at is null)`,
    [personId, organizationId, action]) as { decision: unknown }[]
  if (rows.length > 1 || rows.some(r => r.decision !== "allow" && r.decision !== "deny")) {
    throw new IdentityAccessDenied()
  }
  return rows.length === 1 ? (rows[0].decision as PersonalPermissionDecision) : "inherit"
}
