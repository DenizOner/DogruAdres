import { randomUUID } from "node:crypto"
import { MedusaError } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { organizationActionAllowed, isDelegableOrganizationAction, DELEGABLE_ORGANIZATION_ACTIONS, type OrganizationAction } from "../authorization/role-action-policy"
import { verifiedGroupActionGrant, verifiedPersonalOverride } from "../authorization/permission-groups"
import { verifiedBuyerPurchaseGrant } from "../commerce/buyer/buyer-permission"
import { verifiedStoreDraftGrant } from "../commerce/stores/applications/store-application-draft"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { queueDigestIfEligible } from "../notifications/notification-preferences"

/**
 * #778 Slice 2: protected-Owner-managed permission groups and three-state
 * personal overrides. Every mutation is Owner-gated (membership.manage),
 * serialized on the owner-change advisory lock, and written with
 * module-owned audit+outbox in one transaction. Group NAMES never grant;
 * only audited action assignments do. The virtual protected Owner group
 * has no rows here and cannot be edited through this surface.
 */
export class PermissionGroupOperations {
  constructor(
    private svc: any,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
  ) {}

  private async requireManager_(db: SecuritySql, token: string, org: string) {
    const sessions = new IdentitySessions(db)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (
      !identity || !decision || decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role, "membership.manage",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(db, identity.person_id, org), false)
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    return { identity, role: decision.organizations[0].role }
  }

  private lock_(db: SecuritySql, org: string) {
    return db.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'),hashtext(?))`, [org])
  }

  private audit_(
    identity: { actor_id: string; actor_type: string; person_id: string },
    roleContext: string,
    org: string,
    action: string,
    resource: string,
    targetId: string,
    previousValues: Record<string, unknown> | null,
    newValues: Record<string, unknown> | null,
    context: Context,
  ) {
    return this.persistAuditEventsWithOutbox([{
      actor_id: identity.actor_id, actor_type: identity.actor_type,
      actor_person_id: identity.person_id, role_context: roleContext,
      organization_id: org, action, module: DOGRUADRES_AUDIT_MODULE,
      resource, target_id: targetId,
      previous_values: previousValues, new_values: newValues,
      occurred_at: new Date(),
    }], context)
  }

  private async securityOutbox_(auditId: string, context: Context) {
    await securitySql(context.transactionManager).execute(
      `insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,clock_timestamp())`,
      [`security_${auditId}`, auditId],
    )
  }

  /** #778 Slice 3: notify the affected member about a permission change. */
  private async notifyMember_(db: SecuritySql, personId: string, org: string, auditId: string, auditAction: string, context: Context) {
    await db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id)
      values (?,?,?)`, [`danot_${randomUUID()}`, personId, auditId])
    await queueDigestIfEligible(db, {
      person_id: personId, organization_id: org,
      category: "organization_membership", event_action: auditAction,
      audit_event_id: auditId, summary_key: "permission_change",
    })
  }

  async personalListPermissionGroups(token: string, org: string, context: Context = {}) {
    if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(org)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager)
    await this.requireManager_(db, token, org)
    const groups = await db.execute(
      `select g.id, g.name,
        (select count(*)::int from da_permission_group_member m where m.group_id=g.id and m.deleted_at is null) as member_count
       from da_permission_group g
       where g.organization_id=? and g.deleted_at is null
       order by lower(g.name), g.id`, [org])
    const result: any[] = []
    for (const g of groups as any[]) {
      if (typeof g.id !== "string" || !/^dapgrp_[A-Za-z0-9_-]+$/.test(g.id) || typeof g.name !== "string") {
        throw new IdentityAccessDenied()
      }
      const actions = await db.execute(
        `select action from da_permission_group_action
         where group_id=? and organization_id=? and deleted_at is null order by action`, [g.id, org])
      result.push({
        id: g.id, name: g.name,
        member_count: typeof g.member_count === "number" ? g.member_count : 0,
        actions: (actions as any[]).map((a) => a.action).filter((a) => typeof a === "string"),
      })
    }
    return { groups: result, delegable_actions: [...DELEGABLE_ORGANIZATION_ACTIONS] }
  }

  async personalCreatePermissionGroup(token: string, org: string, name: string, context: Context = {}) {
    const normalized = name.trim()
    if (normalized.length < 2 || normalized.length > 80 || /[\u0000-\u001f\u007f]/.test(normalized)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid group name")
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const clash = await db.execute(
      `select id from da_permission_group where organization_id=? and lower(btrim(name))=lower(?) and deleted_at is null limit 2`,
      [org, normalized])
    if ((clash as any[]).length > 0) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Group name already exists")
    const groupId = `dapgrp_${randomUUID()}`
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_created",
      "permission-group", groupId, null, { group_id: groupId, name: normalized }, context)
    await this.securityOutbox_(audit.id, context)
    const created = await this.svc.createPermissionGroups([{
      id: groupId, organization_id: org, name: normalized,
      created_by_person_id: identity.person_id, source_audit_event_id: audit.id,
    }], context)
    return { id: created[0].id, name: normalized }
  }

  async personalRenamePermissionGroup(token: string, org: string, groupId: string, name: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId)) throw new IdentityAccessDenied()
    const normalized = name.trim()
    if (normalized.length < 2 || normalized.length > 80 || /[\u0000-\u001f\u007f]/.test(normalized)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid group name")
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const existing = await db.execute(
      `select id, name from da_permission_group where id=? and organization_id=? and deleted_at is null for update`,
      [groupId, org]) as any[]
    if (existing.length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Permission group not found")
    const clash = await db.execute(
      `select id from da_permission_group where organization_id=? and lower(btrim(name))=lower(?) and deleted_at is null and id<>? limit 2`,
      [org, normalized, groupId])
    if ((clash as any[]).length > 0) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Group name already exists")
    await this.svc.updatePermissionGroups({ id: groupId, name: normalized }, context)
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_renamed",
      "permission-group", groupId, { group_id: groupId, name: existing[0].name }, { group_id: groupId, name: normalized }, context)
    await this.securityOutbox_(audit.id, context)
    return { id: groupId, name: normalized }
  }

  async personalAssignGroupAction(token: string, org: string, groupId: string, action: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId) || !isDelegableOrganizationAction(action)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid group action assignment")
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const group = await db.execute(
      `select id from da_permission_group where id=? and organization_id=? and deleted_at is null for update`,
      [groupId, org])
    if ((group as any[]).length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Permission group not found")
    const duplicate = await db.execute(
      `select id from da_permission_group_action where group_id=? and action=? and deleted_at is null limit 2`,
      [groupId, action])
    if ((duplicate as any[]).length > 0) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Action already assigned to group")
    const actionId = `dapgra_${randomUUID()}`
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_action_assigned",
      "permission-group-action", groupId, null, { group_id: groupId, action_id: actionId, action }, context)
    await this.securityOutbox_(audit.id, context)
    await this.svc.createPermissionGroupActions([{
      id: actionId, group_id: groupId, organization_id: org, action,
      assigned_by_person_id: identity.person_id, source_audit_event_id: audit.id,
    }], context)
    return { id: actionId, group_id: groupId, action }
  }

  async personalUnassignGroupAction(token: string, org: string, groupId: string, action: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId) || !isDelegableOrganizationAction(action)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid group action assignment")
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const rows = await db.execute(
      `select id from da_permission_group_action where group_id=? and organization_id=? and action=? and deleted_at is null for update`,
      [groupId, org, action]) as any[]
    if (rows.length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Group action assignment not found")
    const actionRowId = rows[0].id
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_action_unassigned",
      "permission-group-action", groupId, { group_id: groupId, action_id: actionRowId, action }, { group_id: groupId, action_id: actionRowId, action, status: "unassigned" }, context)
    await this.securityOutbox_(audit.id, context)
    await db.execute(`update da_permission_group_action set deleted_at=clock_timestamp() where id=? and deleted_at is null`, [actionRowId])
    return { id: actionRowId, group_id: groupId, action, status: "unassigned" }
  }

  async personalAddGroupMember(token: string, org: string, groupId: string, membershipId: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId) || !/^[A-Za-z0-9_-]{1,128}$/.test(membershipId)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const group = await db.execute(
      `select id from da_permission_group where id=? and organization_id=? and deleted_at is null for share`,
      [groupId, org])
    if ((group as any[]).length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Permission group not found")
    const target = await this.svc.getMembershipInOrganization(membershipId, org, context)
    if (!target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    if (target.status !== "active" || target.protected_owner || target.role === "owner") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Only active ordinary members can join permission groups")
    }
    const duplicate = await db.execute(
      `select id from da_permission_group_member where group_id=? and membership_id=? and deleted_at is null limit 2`,
      [groupId, membershipId])
    if ((duplicate as any[]).length > 0) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Membership already in group")
    const memberId = `dapgrm_${randomUUID()}`
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_member_added",
      "permission-group-member", membershipId, null,
      { group_id: groupId, membership_id: membershipId, person_id: target.person_id }, context)
    await this.securityOutbox_(audit.id, context)
    await this.svc.createPermissionGroupMembers([{
      id: memberId, group_id: groupId, organization_id: org,
      membership_id: membershipId, person_id: target.person_id,
      added_by_person_id: identity.person_id, source_audit_event_id: audit.id,
    }], context)
    await this.notifyMember_(db, target.person_id, org, audit.id, audit.action, context)
    return { id: memberId, group_id: groupId, membership_id: membershipId }
  }

  async personalRemoveGroupMember(token: string, org: string, groupId: string, membershipId: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId) || !/^[A-Za-z0-9_-]{1,128}$/.test(membershipId)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const rows = await db.execute(
      `select id, person_id from da_permission_group_member where group_id=? and organization_id=? and membership_id=? and deleted_at is null for update`,
      [groupId, org, membershipId]) as any[]
    if (rows.length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Group membership not found")
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_member_removed",
      "permission-group-member", membershipId,
      { group_id: groupId, membership_id: membershipId, person_id: rows[0].person_id },
      { group_id: groupId, membership_id: membershipId, status: "removed" }, context)
    await this.securityOutbox_(audit.id, context)
    await db.execute(`update da_permission_group_member set deleted_at=clock_timestamp() where id=? and deleted_at is null`, [rows[0].id])
    await this.notifyMember_(db, rows[0].person_id, org, audit.id, audit.action, context)
    return { id: rows[0].id, group_id: groupId, membership_id: membershipId, status: "removed" }
  }

  async personalDeletePermissionGroup(token: string, org: string, groupId: string, context: Context = {}) {
    if (!/^dapgrp_[A-Za-z0-9_-]+$/.test(groupId)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const group = await db.execute(
      `select id, name from da_permission_group where id=? and organization_id=? and deleted_at is null for update`,
      [groupId, org]) as any[]
    if (group.length !== 1) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Permission group not found")
    const [audit] = await this.audit_(identity, role, org, "organization.permission_group_deleted",
      "permission-group", groupId, { group_id: groupId, name: group[0].name }, { group_id: groupId, status: "deleted" }, context)
    await this.securityOutbox_(audit.id, context)
    await db.execute(`update da_permission_group_member set deleted_at=clock_timestamp() where group_id=? and deleted_at is null`, [groupId])
    await db.execute(`update da_permission_group_action set deleted_at=clock_timestamp() where group_id=? and deleted_at is null`, [groupId])
    await db.execute(`update da_permission_group set deleted_at=clock_timestamp() where id=? and deleted_at is null`, [groupId])
    return { id: groupId, status: "deleted" }
  }

  /**
   * Set/clear one person's three-state override for a delegable action.
   * "inherit" (null) soft-deletes the row so the group result applies again.
   * Protected Owners and foreign memberships are rejected fail-closed.
   */
  async personalSetPersonalOverride(
    token: string, org: string, membershipId: string, action: string,
    decision: "allow" | "deny" | null, context: Context = {},
  ) {
    if (!isDelegableOrganizationAction(action) || !/^[A-Za-z0-9_-]{1,128}$/.test(membershipId)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid personal permission override")
    }
    const db = securitySql(context.transactionManager)
    await this.lock_(db, org)
    const { identity, role } = await this.requireManager_(db, token, org)
    const target = await this.svc.getMembershipInOrganization(membershipId, org, context)
    if (!target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    if (target.protected_owner || target.role === "owner") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Protected Owner permissions cannot be overridden")
    }
    if (target.status !== "active") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Overrides require an active membership")
    }
    const existing = await db.execute(
      `select id, decision from da_personal_permission_override
       where person_id=? and organization_id=? and action=? and deleted_at is null for update`,
      [target.person_id, org, action]) as any[]
    if (existing.length > 1) throw new IdentityAccessDenied()
    const previous = existing.length === 1 ? existing[0] : null
    if (decision === null) {
      if (!previous) return { membership_id: membershipId, action, decision: "inherit" }
      const [audit] = await this.audit_(identity, role, org, "organization.personal_permission_inherited",
        "personal-permission-override", target.person_id,
        { person_id: target.person_id, action, decision: previous.decision },
        { person_id: target.person_id, action, decision: "inherit" }, context)
      await this.securityOutbox_(audit.id, context)
      await db.execute(`update da_personal_permission_override set deleted_at=clock_timestamp() where id=? and deleted_at is null`, [previous.id])
      await this.notifyMember_(db, target.person_id, org, audit.id, audit.action, context)
      return { membership_id: membershipId, action, decision: "inherit" }
    }
    const auditAction = decision === "allow"
      ? "organization.personal_permission_allowed" : "organization.personal_permission_denied"
    const [audit] = await this.audit_(identity, role, org, auditAction,
      "personal-permission-override", target.person_id,
      previous ? { person_id: target.person_id, action, decision: previous.decision } : null,
      { person_id: target.person_id, action, decision }, context)
    await this.securityOutbox_(audit.id, context)
    if (previous) {
      await db.execute(`update da_personal_permission_override set decision=?, issued_by_person_id=?, source_audit_event_id=? where id=?`,
        [decision, identity.person_id, audit.id, previous.id])
      await this.notifyMember_(db, target.person_id, org, audit.id, audit.action, context)
      return { id: previous.id, membership_id: membershipId, action, decision }
    }
    const overrideId = `dappo_${randomUUID()}`
    await this.svc.createPersonalPermissionOverrides([{
      id: overrideId, organization_id: org, person_id: target.person_id,
      membership_id: membershipId, action, decision,
      issued_by_person_id: identity.person_id, source_audit_event_id: audit.id,
    }], context)
    await this.notifyMember_(db, target.person_id, org, audit.id, audit.action, context)
    return { id: overrideId, membership_id: membershipId, action, decision }
  }

  /** Owner-visible effective permission projection for one member. */
  async personalEffectivePermissions(token: string, org: string, membershipId: string, context: Context = {}) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(membershipId)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager)
    await this.requireManager_(db, token, org)
    const target = await this.svc.getMembershipInOrganization(membershipId, org, context)
    if (!target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    const groupRows = await db.execute(
      `select distinct gm.group_id, grp.name from da_permission_group_member gm
       join da_permission_group grp on grp.id=gm.group_id and grp.deleted_at is null
       where gm.membership_id=? and gm.organization_id=? and gm.deleted_at is null
       order by grp.name`, [membershipId, org]) as any[]
    const groups = groupRows.map((g) => ({ id: g.group_id, name: g.name }))
    const effective: Record<string, { allowed: boolean; source: string }> = {}
    for (const action of DELEGABLE_ORGANIZATION_ACTIONS as readonly OrganizationAction[]) {
      const [personalDecision, groupGrant, legacy] = await Promise.all([
        verifiedPersonalOverride(db, target.person_id, org, action),
        target.protected_owner || target.role === "owner" ? Promise.resolve(false)
          : verifiedGroupActionGrant(db, target.person_id, org, action),
        this.legacyGrant_(db, target.person_id, org, action, membershipId),
      ])
      let allowed = false
      let source = "none"
      if (target.role === "owner" && target.protected_owner) {
        allowed = true
        source = "protected_owner"
      } else if (target.role === "owner") {
        // Non-protected owner label: real decision paths reject personal/
        // group evidence for owners, so the projection must not claim it.
        allowed = false
        source = "none"
      } else if (personalDecision === "deny") {
        allowed = false
        source = "personal_deny"
      } else if (personalDecision === "allow") {
        allowed = true
        source = "personal_allow"
      } else if (groupGrant) {
        allowed = true
        source = "group"
      } else if (legacy) {
        allowed = true
        source = "legacy_grant"
      }
      effective[action] = { allowed, source }
    }
    return {
      membership_id: membershipId,
      person_id: target.person_id,
      role: target.role,
      protected_owner: !!target.protected_owner,
      groups,
      has_groups: groups.length > 0,
      effective,
    }
  }

  private async legacyGrant_(db: SecuritySql, personId: string, org: string, action: OrganizationAction, membershipId: string): Promise<boolean> {
    // #778 review A2: the projection must use the same audited evidence the
    // real decision paths require — never a bare row count.
    try {
      if (action === "buyer.purchase") return await verifiedBuyerPurchaseGrant(db, personId, org)
      if (action === "store.application.draft.manage") {
        return await verifiedStoreDraftGrant(db, personId, org, membershipId)
      }
    } catch {
      return false
    }
    return false
  }
}
