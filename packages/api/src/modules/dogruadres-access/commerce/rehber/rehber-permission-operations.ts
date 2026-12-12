import { randomUUID } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../sessions/identity-session"
import { organizationActionAllowed } from "../../authorization/role-action-policy"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../../foundation-types"
import { isRehberPermission, verifiedRehberGrant, type RehberPermission } from "./rehber-permission"

/** REH-K11 (Slice 2, #772): Owner-managed granular Rehber permissions.
 * Mirrors BuyerOperations.personalChangeBuyerPermission: protected Owner
 * issuer, advisory lock per (organization,person), canonical audit+outbox,
 * membership-scoped revoke. Rehber routes evaluate these grants through
 * organizationActionAllowed(..., auditedMemberGrant).
 */
export class RehberPermissionOperations {
  constructor(
    _db: SecuritySql,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    _sharedContext: Context
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  async personalChangeRehberPermission(
    token: string,
    input: { action: "grant" | "revoke"; organization_id: string; membership_id: string; permission: RehberPermission },
    context: Context = {}
  ) {
    if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(input.organization_id) ||
       !/^[A-Za-z0-9_-]{1,128}$/.test(input.membership_id) ||
       !["grant", "revoke"].includes(input.action) ||
       !isRehberPermission(input.permission)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager), sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const owner = await sessions.organizations(token, input.organization_id, false)
    if (!owner || owner.person_id !== current.person_id || owner.organizations.length !== 1 ||
       owner.organizations[0].role !== "owner") return null
    // Role-only ownership never grants authority to edit member permissions.
    if (!organizationActionAllowed("owner", "membership.manage",
       await isCurrentProtectedOwner(db, current.person_id, input.organization_id), false)) return null
    const target = (await db.execute(`select m.person_id from da_organization_membership m
      join da_person p on p.id=m.person_id
      where m.id=? and m.organization_id=? and m.deleted_at is null
        and p.deleted_at is null and p.disabled_at is null
        ${input.action === "grant" ? "and m.status='active'" : ""}
      for share of m,p`, [input.membership_id, input.organization_id])) as { person_id: unknown }[]
    if (target.length !== 1 || typeof target[0].person_id !== "string" ||
       !/^daprs_[A-Za-z0-9_-]+$/.test(target[0].person_id)) return null
    const personId = target[0].person_id as string
    await db.execute(`select pg_advisory_xact_lock(
      hashtext('b22-rehber-permission'),hashtext(?))`,
      [input.organization_id + ":" + personId + ":" + input.permission])
    // Recheck issuer after locks; never rely on an earlier UI role label.
    const currentOwner = await sessions.organizations(token, input.organization_id, false)
    if (!currentOwner || currentOwner.person_id !== current.person_id ||
       currentOwner.organizations.length !== 1 ||
       currentOwner.organizations[0].role !== "owner") return null
    const active = (await db.execute(`select id from da_organization_rehber_permission
      where person_id=? and organization_id=? and permission=?
        and revoked_at is null for update`, [personId, input.organization_id, input.permission])) as { id: unknown }[]
    if (active.length > 1) throw new IdentityAccessDenied()
    if (input.action === "grant") {
      if (active.length) {
        if (!await verifiedRehberGrant(db, personId, input.organization_id, input.permission))
          throw new IdentityAccessDenied()
        return { status: "active" as const, grant_id: active[0].id as string }
      }
      const grantId = "darpg_" + randomUUID()
      const [audit] = await this.persistAuditEventsWithOutbox_([{
        actor_person_id: current.person_id, actor_type: current.actor_type, actor_id: current.actor_id,
        role_context: "owner", organization_id: input.organization_id,
        action: "organization.rehber_permission_granted", module: DOGRUADRES_AUDIT_MODULE,
        resource: "rehber-permission", target_id: personId,
        new_values: { grant_id: grantId, person_id: personId, permission: input.permission },
        occurred_at: new Date()
      }], context)
      await (context.transactionManager as { flush(): Promise<void> }).flush()
      await db.execute(`insert into da_organization_rehber_permission
        (id,person_id,organization_id,permission,issued_by_person_id,source_audit_event_id)
        values (?,?,?,?,?,?)`,
        [grantId, personId, input.organization_id, input.permission, current.person_id, audit.id])
      return { status: "active" as const, grant_id: grantId }
    }
    if (active.length === 0) return { status: "revoked" as const, grant_id: null }
    const grantId = active[0].id as string
    const [audit] = await this.persistAuditEventsWithOutbox_([{
      actor_person_id: current.person_id, actor_type: current.actor_type, actor_id: current.actor_id,
      role_context: "owner", organization_id: input.organization_id,
      action: "organization.rehber_permission_revoked", module: DOGRUADRES_AUDIT_MODULE,
      resource: "rehber-permission", target_id: personId,
      previous_values: { grant_id: grantId, person_id: personId, permission: input.permission },
      new_values: { grant_id: grantId, status: "revoked" },
      occurred_at: new Date()
    }], context)
    await (context.transactionManager as { flush(): Promise<void> }).flush()
    const changed = await db.execute(`update da_organization_rehber_permission
      set revoked_at=clock_timestamp()
      where id=? and revoked_at is null returning id`, [grantId])
    if (changed.length !== 1 || !audit.id) throw new IdentityAccessDenied()
    return { status: "revoked" as const, grant_id: grantId }
  }

  async personalListRehberPermissions(
    token: string,
    organizationId: string,
    context: Context = {}
  ) {
    if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager), session = new IdentitySessions(db)
    const current = await session.organizations(token, organizationId, false)
    if (!current || current.organizations.length !== 1 ||
       current.organizations[0].role !== "owner" ||
       !organizationActionAllowed("owner", "membership.list",
         await isCurrentProtectedOwner(db, current.person_id, organizationId), false)) return null
    const rows = (await db.execute(`select g.id,g.person_id,g.permission
      from da_organization_rehber_permission g
      join da_audit_event e on e.id=g.source_audit_event_id
        and e.deleted_at is null and e.module='dogruadres-access'
        and e.actor_person_id=g.issued_by_person_id
        and e.organization_id=g.organization_id and e.target_id=g.person_id
        and e.action='organization.rehber_permission_granted'
        and e.resource='rehber-permission'
        and e.new_values->>'grant_id'=g.id
        and e.new_values->>'person_id'=g.person_id
        and e.new_values->>'permission'=g.permission
      where g.organization_id=?
        and g.revoked_at is null
        and (g.expires_at is null or g.expires_at>statement_timestamp())
        and exists(select 1 from da_audit_outbox x
          where x.source_audit_event_id=e.id
            and x.source_module='dogruadres-access' and x.deleted_at is null)
      order by g.id limit 101`, [organizationId])) as { id: unknown; person_id: unknown; permission: unknown }[]
    if (rows.length > 100 || rows.some((g) => typeof g.id !== "string" ||
       !/^darpg_[A-Za-z0-9_-]+$/.test(g.id) ||
       typeof g.person_id !== "string" || !/^daprs_[A-Za-z0-9_-]+$/.test(g.person_id) ||
       !isRehberPermission(g.permission)))
      throw new IdentityAccessDenied()
    return rows as Array<{ id: string; person_id: string; permission: RehberPermission }>
  }
}
