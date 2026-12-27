import { randomUUID } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import {
  PERMISSION_CATALOG,
  DEFAULT_OWNER_ACTIONS,
  organizationActionAllowed,
  effectiveGroupOrPersonalAllowed,
  type OrganizationAction,
  type PersonalPermissionMode,
} from "../authorization/role-action-policy"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { insertNotificationReceipt } from "../notifications/notification-preferences"

/** KM-01/KM-02/KM-03 (#780, #253/6669852606 A–F):
 * - Normal company permission groups are created/renamed/edited/deleted
 *   ONLY by a current protected Owner of the same Organization.
 * - The system "Owner" group is undeletable, non-renameable and immune to
 *   ordinary group edits; its full permission still goes through the
 *   central live check (no blind bypass, no cross-Organization authority).
 * - A user may belong to many normal groups at once; effective permission
 *   is the union (one group's silence never vetoes another's allow).
 * - Personal permission is exactly allow | deny | inherit ("Grup Yetkisi").
 *   "inherit" is REJECTED for a user with zero normal groups (rule D).
 *   Explicit deny overrides group allows; explicit allow is limited to
 *   delegable actions. No personal row ever narrows a protected Owner.
 * - Every mutation writes module-owned audit+outbox atomically and a
 *   notification receipt for the affected person when their own rows change.
 * Group NAMES never create authority. Mercur customer/price groups are
 * unrelated and untouched.
 */

const ORG_RE = /^daorg_[A-Za-z0-9_-]{1,80}$/
const MEMBERSHIP_RE = /^[A-Za-z0-9_-]{1,128}$/
const GROUP_RE = /^[A-Za-z0-9_-]{1,128}$/
const PERSON_RE = /^daprs_[A-Za-z0-9_-]+$/
const OWNER_GROUP_INSERT_SQL = "insert into da_organization_permission_group (id, organization_id, name, is_system_owner_group, actions, version, created_by_person_id, updated_by_person_id) values (?, ?, 'Owner', true, ?::text::jsonb, 1, ?, ?) on conflict do nothing"
const NORMAL_GROUP_INSERT_SQL = "insert into da_organization_permission_group (id, organization_id, name, is_system_owner_group, actions, version, created_by_person_id, updated_by_person_id) values (?, ?, ?, false, ?::text::jsonb, 1, ?, ?)"
const NORMAL_GROUP_UPDATE_SQL = "update da_organization_permission_group set name = ?, actions = ?::text::jsonb, version = version + 1, updated_by_person_id = ?, updated_at = clock_timestamp() where id = ? and deleted_at is null"

function assertOrg(v: string) {
  if (!ORG_RE.test(v)) throw new IdentityAccessDenied()
}
function assertActions(actions: unknown): OrganizationAction[] {
  if (!Array.isArray(actions)) throw new IdentityAccessDenied()
  const out: OrganizationAction[] = []
  for (const a of actions) {
    if (typeof a !== "string" || !PERMISSION_CATALOG[a as OrganizationAction]) {
      throw new IdentityAccessDenied()
    }
    if (!out.includes(a as OrganizationAction)) out.push(a as OrganizationAction)
  }
  return out
}

export class PermissionGroupOperations {
  constructor(
    // Retained for constructor symmetry with sibling operation classes;
    // all persistence here goes through raw SQL + the audit helper.
    _svc: unknown,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], ctx: Context) => Promise<Array<{ id: string }>>,
  ) { void _svc }

  private async requireProtectedOwner(db: SecuritySql, token: string, org: string, action: OrganizationAction) {
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const decision = await sessions.organizations(token, org, false)
    if (!decision || decision.person_id !== current.person_id || decision.organizations.length !== 1) return null
    const entry = decision.organizations[0]
    if (entry.role !== "owner") return null
    const protectedOwner = await isCurrentProtectedOwner(db, current.person_id, org)
    if (!organizationActionAllowed("owner", action, protectedOwner, false)) return null
    return { current, protectedOwner }
  }

  private async lockOrg(db: SecuritySql, org: string) {
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('da-permission-group'), hashtext(?))`,
      [org],
    )
  }

  private async lockMembership(db: SecuritySql, org: string, personId: string) {
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('dogruadres-membership'), hashtext(?))`,
      [JSON.stringify([personId, org])],
    )
  }

  private async resolveTargetMembership(db: SecuritySql, org: string, membershipId: string) {
    const rows = await db.execute(
      `select m.id, m.person_id, m.role, m.status, m.protected_owner
       from da_organization_membership m
       join da_person p on p.id = m.person_id
       where m.id = ? and m.organization_id = ? and m.deleted_at is null
         and p.deleted_at is null and p.disabled_at is null
       for share of m, p`,
      [membershipId, org],
    )
    if (rows.length !== 1 || typeof rows[0].person_id !== "string" || !PERSON_RE.test(rows[0].person_id)) {
      throw new IdentityAccessDenied()
    }
    return rows[0] as { id: string; person_id: string; role: string; status: string; protected_owner: boolean }
  }

  private async groupRow(db: SecuritySql, org: string, groupId: string, lock = false) {
    const rows = await db.execute(
      `select id, organization_id, name, is_system_owner_group, actions, version
       from da_organization_permission_group
       where id = ? and organization_id = ? and deleted_at is null ${lock ? "for update" : ""}`,
      [groupId, org],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    return rows[0]
  }

  private async systemGroup(db: SecuritySql, org: string, createIfMissingBy: string) {
    const rows = await db.execute(
      `select id, actions, version from da_organization_permission_group
       where organization_id = ? and is_system_owner_group = true and deleted_at is null`,
      [org],
    )
    if (rows.length === 1) return rows[0]
    if (rows.length > 1) throw new IdentityAccessDenied()
    // Migration backfills existing orgs; orgs provisioned after the
    // migration get their system group lazily under the org lock (the
    // unique partial index is the backstop against a race).
    const id = "daggrp_" + randomUUID()
    await db.execute(OWNER_GROUP_INSERT_SQL, [id, org, JSON.stringify([...DEFAULT_OWNER_ACTIONS]), createIfMissingBy, createIfMissingBy])
    const again = await db.execute(
      `select id, actions, version from da_organization_permission_group
       where organization_id = ? and is_system_owner_group = true and deleted_at is null`,
      [org],
    )
    if (again.length !== 1) throw new IdentityAccessDenied()
    return again[0]
  }

  private async audit(db: SecuritySql, ctx: Context, event: FoundationAuditInput) {
    const [created] = await this.persistAuditEventsWithOutbox([event], ctx)
    if (!created?.id) throw new IdentityAccessDenied()
    await (ctx.transactionManager as { flush(): Promise<void> }).flush()
    await db.execute(
      `insert into da_security_outbox(id, audit_event_id, created_at) values (?,?,clock_timestamp())`,
      ["security_" + created.id, created.id],
    )
    return created
  }

  private async notify(db: SecuritySql, personId: string, auditEventId: string) {
    // #778 ready-CI fix: guarded receipt (truncated-ledger harnesses).
    await insertNotificationReceipt(db, personId, auditEventId)
  }

  /**KM-01: list groups of one Organization (protected Owner only). */
  async personalListPermissionGroups(token: string, org: string, ctx: Context = {}) {
    assertOrg(org)
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, org, "membership.list")
    if (!owner) return null
    await this.lockOrg(db, org)
    const system = await this.systemGroup(db, org, owner.current.person_id)
    const rows = await db.execute(
      `select g.id, g.name, g.is_system_owner_group, g.actions, g.version,
         (select count(*)::int from da_organization_permission_group_member gm
           where gm.group_id = g.id and gm.deleted_at is null) as member_count,
         (select coalesce(array_agg(gm.membership_id order by gm.membership_id), '{}'::text[])
           from da_organization_permission_group_member gm
           where gm.group_id = g.id and gm.deleted_at is null) as member_membership_ids
       from da_organization_permission_group g
       where g.organization_id = ? and g.deleted_at is null
       order by g.is_system_owner_group desc, g.name, g.id`,
      [org],
    )
    return rows.map((r: Record<string, unknown>) => ({
      id: r.id,
      name: r.name,
      is_system_owner_group: r.is_system_owner_group === true,
      actions: Array.isArray(r.actions) ? r.actions : [],
      version: Number(r.version),
      member_count: Number(r.member_count ?? 0),
      member_membership_ids: Array.isArray(r.member_membership_ids)
        ? r.member_membership_ids.filter((v: unknown) => typeof v === "string")
        : [],
      system_group_id: system.id,
    }))
  }

  /** KM-01: create a normal group. System group rejected. */
  async personalCreatePermissionGroup(
    token: string,
    input: { organization_id: string; name: string; actions: OrganizationAction[] },
    ctx: Context = {},
  ) {
    assertOrg(input.organization_id)
    const name = typeof input.name === "string" ? input.name.trim() : ""
    if (!name || name.length > 120) throw new IdentityAccessDenied()
    const actions = assertActions(input.actions)
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, input.organization_id, "membership.manage")
    if (!owner) return null
    await this.lockOrg(db, input.organization_id)
    await this.systemGroup(db, input.organization_id, owner.current.person_id)
    const dup = await db.execute(
      `select id from da_organization_permission_group
       where organization_id = ? and lower(name) = lower(?) and deleted_at is null`,
      [input.organization_id, name],
    )
    if (dup.length) throw new IdentityAccessDenied()
    const id = "daggrp_" + randomUUID()
    const audit = await this.audit(db, ctx, {
      actor_person_id: owner.current.person_id,
      actor_type: owner.current.actor_type,
      actor_id: owner.current.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.permission_group_created",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "permission-group",
      target_id: id,
      new_values: { group_id: id, name, actions },
      occurred_at: new Date(),
    })
    await db.execute(NORMAL_GROUP_INSERT_SQL, [id, input.organization_id, name, JSON.stringify(actions), owner.current.person_id, owner.current.person_id])
    void audit
    return { id, name, is_system_owner_group: false, actions, version: 1 }
  }

  /** KM-01: rename/edit a NORMAL group. System group is immutable. */
  async personalUpdatePermissionGroup(
    token: string,
    input: { organization_id: string; group_id: string; name?: string; actions?: OrganizationAction[]; expected_version: number },
    ctx: Context = {},
  ) {
    assertOrg(input.organization_id)
    if (!GROUP_RE.test(input.group_id) || !Number.isSafeInteger(input.expected_version)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, input.organization_id, "membership.manage")
    if (!owner) return null
    await this.lockOrg(db, input.organization_id)
    const group = await this.groupRow(db, input.organization_id, input.group_id, true)
    if (group.is_system_owner_group === true) throw new IdentityAccessDenied()
    if (Number(group.version) !== input.expected_version) throw new IdentityAccessDenied()
    const nextName = input.name !== undefined ? String(input.name).trim() : group.name
    if (!nextName || nextName.length > 120) throw new IdentityAccessDenied()
    const nextActions = input.actions !== undefined ? assertActions(input.actions) : (Array.isArray(group.actions) ? group.actions : [])
    if (input.name !== undefined && nextName.toLowerCase() !== String(group.name).toLowerCase()) {
      const dup = await db.execute(
        `select id from da_organization_permission_group
         where organization_id = ? and lower(name) = lower(?) and deleted_at is null and id <> ?`,
        [input.organization_id, nextName, input.group_id],
      )
      if (dup.length) throw new IdentityAccessDenied()
    }
    const audit = await this.audit(db, ctx, {
      actor_person_id: owner.current.person_id,
      actor_type: owner.current.actor_type,
      actor_id: owner.current.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.permission_group_updated",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "permission-group",
      target_id: input.group_id,
      previous_values: { name: group.name, actions: group.actions, version: group.version },
      new_values: { group_id: input.group_id, name: nextName, actions: nextActions, version: Number(group.version) + 1 },
      occurred_at: new Date(),
    })
    await db.execute(NORMAL_GROUP_UPDATE_SQL, [nextName, JSON.stringify(nextActions), owner.current.person_id, input.group_id])
    void audit
    return { id: input.group_id, name: nextName, is_system_owner_group: false, actions: nextActions, version: Number(group.version) + 1 }
  }

  /** KM-01: delete a NORMAL group. Member rows cascade away; members keep
   * other groups, personal rows and history. System group undeletable. */
  async personalDeletePermissionGroup(
    token: string,
    input: { organization_id: string; group_id: string; expected_version: number },
    ctx: Context = {},
  ) {
    assertOrg(input.organization_id)
    if (!GROUP_RE.test(input.group_id) || !Number.isSafeInteger(input.expected_version)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, input.organization_id, "membership.manage")
    if (!owner) return null
    await this.lockOrg(db, input.organization_id)
    const group = await this.groupRow(db, input.organization_id, input.group_id, true)
    if (group.is_system_owner_group === true) throw new IdentityAccessDenied()
    if (Number(group.version) !== input.expected_version) throw new IdentityAccessDenied()
    const affected = await db.execute(
      `select distinct m.person_id from da_organization_permission_group_member gm
       join da_organization_membership m on m.id = gm.membership_id
       where gm.group_id = ? and gm.deleted_at is null`,
      [input.group_id],
    )
    const audit = await this.audit(db, ctx, {
      actor_person_id: owner.current.person_id,
      actor_type: owner.current.actor_type,
      actor_id: owner.current.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.permission_group_deleted",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "permission-group",
      target_id: input.group_id,
      previous_values: { name: group.name, actions: group.actions },
      new_values: { group_id: input.group_id, status: "deleted" },
      occurred_at: new Date(),
    })
    await db.execute(
      `update da_organization_permission_group set deleted_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = ? and deleted_at is null`,
      [input.group_id],
    )
    for (const row of affected) {
      if (row.person_id && row.person_id !== owner.current.person_id) {
        await this.notify(db, String(row.person_id), audit.id)
      }
    }
    return { id: input.group_id, deleted: true }
  }

  /** KM-02: add/remove ONE membership from ONE normal group (never bulk
   * by person/email; always the immutable membership_id). */
  async personalChangePermissionGroupMembership(
    token: string,
    input: { action: "add" | "remove"; organization_id: string; group_id: string; membership_id: string },
    ctx: Context = {},
  ) {
    assertOrg(input.organization_id)
    if (!GROUP_RE.test(input.group_id) || !MEMBERSHIP_RE.test(input.membership_id) || !["add", "remove"].includes(input.action)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, input.organization_id, "membership.manage")
    if (!owner) return null
    await this.lockOrg(db, input.organization_id)
    const group = await this.groupRow(db, input.organization_id, input.group_id, true)
    if (group.is_system_owner_group === true) throw new IdentityAccessDenied()
    const target = await this.resolveTargetMembership(db, input.organization_id, input.membership_id)
    await this.lockMembership(db, input.organization_id, target.person_id)
    if (input.action === "add") {
      if (target.status !== "active") throw new IdentityAccessDenied()
      const existing = await db.execute(
        `select id, deleted_at from da_organization_permission_group_member
         where group_id = ? and membership_id = ?`,
        [input.group_id, input.membership_id],
      )
      if (existing.length > 1) throw new IdentityAccessDenied()
      if (existing.length && existing[0].deleted_at === null) {
        return { status: "active" as const, group_id: input.group_id, membership_id: input.membership_id }
      }
      const audit = await this.audit(db, ctx, {
        actor_person_id: owner.current.person_id,
        actor_type: owner.current.actor_type,
        actor_id: owner.current.actor_id,
        role_context: "owner",
        organization_id: input.organization_id,
        action: "organization.permission_group_member_added",
        module: DOGRUADRES_AUDIT_MODULE,
        resource: "permission-group-member",
        target_id: target.person_id,
        new_values: { group_id: input.group_id, membership_id: input.membership_id, person_id: target.person_id },
        occurred_at: new Date(),
      })
      if (existing.length) {
        // F2 (#780): revive the soft-deleted row — the FULL unique
        // (group_id, membership_id) index would otherwise reject re-add.
        await db.execute(
          `update da_organization_permission_group_member
           set deleted_at = null, added_by_person_id = ?, updated_at = clock_timestamp()
           where id = ?`,
          [owner.current.person_id, existing[0].id],
        )
      } else {
        await db.execute(
          `insert into da_organization_permission_group_member (id, group_id, membership_id, added_by_person_id)
           values (?, ?, ?, ?)`,
          ["daggmem_" + randomUUID(), input.group_id, input.membership_id, owner.current.person_id],
        )
      }
      if (target.person_id !== owner.current.person_id) await this.notify(db, target.person_id, audit.id)
      return { status: "active" as const, group_id: input.group_id, membership_id: input.membership_id }
    }
    const existing = await db.execute(
      `select id from da_organization_permission_group_member
       where group_id = ? and membership_id = ? and deleted_at is null for update`,
      [input.group_id, input.membership_id],
    )
    if (!existing.length) return { status: "removed" as const, group_id: input.group_id, membership_id: input.membership_id }
    const audit = await this.audit(db, ctx, {
      actor_person_id: owner.current.person_id,
      actor_type: owner.current.actor_type,
      actor_id: owner.current.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.permission_group_member_removed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "permission-group-member",
      target_id: target.person_id,
      previous_values: { group_id: input.group_id, membership_id: input.membership_id, person_id: target.person_id },
      new_values: { status: "removed" },
      occurred_at: new Date(),
    })
    await db.execute(
      `update da_organization_permission_group_member set deleted_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = ? and deleted_at is null`,
      [existing[0].id],
    )
    if (target.person_id !== owner.current.person_id) await this.notify(db, target.person_id, audit.id)
    return { status: "removed" as const, group_id: input.group_id, membership_id: input.membership_id }
  }

  /** KM-03: set ONE person's personal mode for ONE action. Never touches
   * any other user's rows. "inherit" requires >=1 normal group (rule D). */
  async personalSetPersonalPermission(
    token: string,
    input: { organization_id: string; membership_id: string; action: OrganizationAction; mode: PersonalPermissionMode },
    ctx: Context = {},
  ) {
    assertOrg(input.organization_id)
    if (!MEMBERSHIP_RE.test(input.membership_id) || !PERMISSION_CATALOG[input.action] || !["allow", "deny", "inherit"].includes(input.mode)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, input.organization_id, "membership.manage")
    if (!owner) return null
    await this.lockOrg(db, input.organization_id)
    const target = await this.resolveTargetMembership(db, input.organization_id, input.membership_id)
    // Protected Owner permission is fixed by the catalog and can never be
    // narrowed by a personal row (rule A).
    if (target.role === "owner" && target.protected_owner === true) throw new IdentityAccessDenied()
    await this.lockMembership(db, input.organization_id, target.person_id)
    if (input.mode === "inherit") {
      const groups = await db.execute(
        `select count(*)::int as n from da_organization_permission_group_member gm
         join da_organization_permission_group g on g.id = gm.group_id and g.deleted_at is null and g.is_system_owner_group = false
         where gm.membership_id = ? and gm.deleted_at is null`,
        [input.membership_id],
      )
      if (!groups.length || Number(groups[0].n) < 1) throw new IdentityAccessDenied()
    }
    const existing = await db.execute(
      `select id, mode, version from da_organization_personal_permission
       where membership_id = ? and action = ? and deleted_at is null for update`,
      [input.membership_id, input.action],
    )
    if (existing.length > 1) throw new IdentityAccessDenied()
    const audit = await this.audit(db, ctx, {
      actor_person_id: owner.current.person_id,
      actor_type: owner.current.actor_type,
      actor_id: owner.current.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.personal_permission_changed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "personal-permission",
      target_id: target.person_id,
      previous_values: existing.length ? { permission_action: input.action, mode: existing[0].mode } : { permission_action: input.action, mode: null },
      new_values: { membership_id: input.membership_id, person_id: target.person_id, permission_action: input.action, mode: input.mode },
      occurred_at: new Date(),
    })
    if (existing.length) {
      await db.execute(
        `update da_organization_personal_permission
         set mode = ?, issued_by_person_id = ?, version = version + 1, updated_at = clock_timestamp()
         where id = ? and deleted_at is null`,
        [input.mode, owner.current.person_id, existing[0].id],
      )
    } else {
      await db.execute(
        `insert into da_organization_personal_permission (id, membership_id, action, mode, issued_by_person_id, version)
         values (?, ?, ?, ?, ?, 1)`,
        ["dappm_" + randomUUID(), input.membership_id, input.action, input.mode, owner.current.person_id],
      )
    }
    if (target.person_id !== owner.current.person_id) await this.notify(db, target.person_id, audit.id)
    return { membership_id: input.membership_id, action: input.action, mode: input.mode }
  }

  /** KM-02/KM-03 effective decision for ONE membership+action, read live
   * on every call (no cache): protected Owner via central catalog, else
   * deny > allow > group-union via effectiveGroupOrPersonalAllowed. */
  async personalEffectivePermission(
    db: SecuritySql,
    membershipId: string,
    action: OrganizationAction,
  ): Promise<boolean> {
    if (!PERMISSION_CATALOG[action]) return false
    const membership = await db.execute(
      `select m.id, m.organization_id, m.role, m.protected_owner, m.status
       from da_organization_membership m where m.id = ? and m.deleted_at is null`,
      [membershipId],
    )
    if (membership.length !== 1 || membership[0].status !== "active") return false
    const m = membership[0]
    if (m.role === "owner" && m.protected_owner === true) {
      return organizationActionAllowed("owner", action, true, false)
    }
    // Only current Member and legacy Admin memberships may reach audited
    // personal/group grants. Unknown or malformed roles fail closed before
    // loading any grant rows, so a synthetic role cannot self-authorize.
    if (m.role !== "member" && m.role !== "admin") return false
    const personal = await db.execute(
      `select mode from da_organization_personal_permission
       where membership_id = ? and action = ? and deleted_at is null`,
      [membershipId, action],
    )
    // Duplicate or malformed active rows are ambiguous security state. Fail
    // closed before group lookup instead of letting another source mask it.
    if (personal.length > 1) return false
    const modeValue = personal.length === 1 ? personal[0].mode : null
    if (modeValue !== null && modeValue !== "allow" && modeValue !== "deny" && modeValue !== "inherit") {
      return false
    }
    const mode = modeValue as PersonalPermissionMode | null
    if (mode === "deny") return false
    const groups = await db.execute(
      `select g.actions from da_organization_permission_group_member gm
       join da_organization_permission_group g on g.id = gm.group_id
       where gm.membership_id = ? and gm.deleted_at is null and g.deleted_at is null
         and g.is_system_owner_group = false`,
      [membershipId],
    )
    const groupActions: OrganizationAction[] = []
    for (const g of groups) {
      if (Array.isArray(g.actions)) {
        for (const a of g.actions) {
          if (typeof a === "string" && PERMISSION_CATALOG[a as OrganizationAction] && !groupActions.includes(a as OrganizationAction)) {
            groupActions.push(a as OrganizationAction)
          }
        }
      }
    }
    const auditedGrant = effectiveGroupOrPersonalAllowed({ action, personalMode: mode, groupActions })
    // Membership-based baseline permissions remain available when no
    // explicit personal/group grant exists. All delegated actions still
    // pass through the one central policy, including its non-delegable list.
    return organizationActionAllowed(m.role, action, m.protected_owner === true, auditedGrant)
  }

  /** HR-REM-03 (#253): per-action effective-permission breakdown for ONE
   * membership, derived live from the same central evaluation used by
   * personalEffectivePermission (protected Owner via catalog; else
   * deny > allow > normal-group union). Protected-Owner callers only;
   * read-only (no audit, no notification). Scope is the Organization —
   * the catalog has no per-Store dimension at this layer. HR actions are
   * reported because this surface is consumed by the HR panel; the
   * evaluation itself is catalog-wide. */
  async personalListEffectivePermissions(
    token: string,
    org: string,
    membershipId: string,
    ctx: Context = {},
  ) {
    assertOrg(org)
    if (!MEMBERSHIP_RE.test(membershipId)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const owner = await this.requireProtectedOwner(db, token, org, "membership.list")
    if (!owner) return null
    await this.lockOrg(db, org)
    await this.systemGroup(db, org, owner.current.person_id)
    const target = await this.resolveTargetMembership(db, org, membershipId)
    const workspaceActions = (Object.keys(PERMISSION_CATALOG) as OrganizationAction[])
      .filter((a) => a.startsWith("hr.") || a.startsWith("job."))
    const isProtectedOwner = target.role === "owner" && target.protected_owner === true
    const active = target.status === "active"
    type Row = { action: OrganizationAction; allowed: boolean; source: string; personal_mode: PersonalPermissionMode | null; via_groups: { id: string; name: string }[] }
    const permissions: Row[] = []
    if (isProtectedOwner) {
      for (const action of workspaceActions) {
        permissions.push({
          action,
          allowed: active && organizationActionAllowed("owner", action, true, false),
          source: "owner",
          personal_mode: null,
          via_groups: [],
        })
      }
    } else if (!active) {
      for (const action of workspaceActions) {
        permissions.push({ action, allowed: false, source: "inactive-membership", personal_mode: null, via_groups: [] })
      }
    } else {
      const personalRows = await db.execute(
        `select action, mode from da_organization_personal_permission
          where membership_id = ? and deleted_at is null`,
        [membershipId],
      )
      const personalByAction = new Map<string, PersonalPermissionMode>()
      for (const r of personalRows) {
        if (typeof r.action === "string" && ["allow", "deny", "inherit"].includes(r.mode)) {
          personalByAction.set(r.action, r.mode as PersonalPermissionMode)
        }
      }
      const groupRows = await db.execute(
        `select g.id, g.name, g.actions from da_organization_permission_group_member gm
          join da_organization_permission_group g on g.id = gm.group_id
          where gm.membership_id = ? and gm.deleted_at is null and g.deleted_at is null
            and g.is_system_owner_group = false`,
        [membershipId],
      )
      const groups = groupRows.map((g: Record<string, unknown>) => ({
        id: String(g.id),
        name: String(g.name),
        actions: (Array.isArray(g.actions) ? g.actions : []).filter(
          (a: unknown) => typeof a === "string" && PERMISSION_CATALOG[a as OrganizationAction],
        ) as OrganizationAction[],
      }))
      for (const action of workspaceActions) {
        const mode = personalByAction.get(action) ?? null
        const via = groups.filter((g) => g.actions.includes(action)).map((g) => ({ id: g.id, name: g.name }))
        const allowed = effectiveGroupOrPersonalAllowed({
          action, personalMode: mode, groupActions: groups.flatMap((g) => g.actions),
        })
        const source = mode === "deny" ? "personal-deny"
          : mode === "allow" ? "personal-allow"
          : via.length ? "group" : "none"
        permissions.push({ action, allowed, source, personal_mode: mode, via_groups: via })
      }
    }
    return {
      membership_id: target.id,
      person_id: target.person_id,
      organization_id: org,
      role: target.role,
      protected_owner: isProtectedOwner,
      status: target.status,
      scope: "organization",
      permissions,
    }
  }
}
