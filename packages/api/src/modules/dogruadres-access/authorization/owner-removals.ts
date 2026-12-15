import { randomUUID } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { organizationActionAllowed } from "./role-action-policy"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { insertNotificationReceipt, queueDigestIfEligible } from "../notifications/notification-preferences"

/** DR-01 (#780, #253 5 Kasım 2026): protected-Owner removal 10+20 process.
 * - Initiation: only a current protected Owner (sensitive session), never
 *   self-removal, never the last active protected Owner. Seniority <30d
 *   additionally requires the sensitive-session proof (already required
 *   for every initiation) and targets are notified immediately either way.
 * - Days 0-10: target may object from their own personal session; objection
 *   terminates the case (state objected).
 * - Day 10: effect executes (lazy execution on initiate/list plus explicit
 *   execute): target demoted to ordinary member in the same transaction as
 *   audit+outbox; sole-owner guard re-checked at execution time.
 * - Days 10-30: target may request platform review from their personal
 *   account; a platform staff member holding organization.review decides
 *   uphold (demotion stands) or reverse (protected Owner restored if the
 *   membership is still active). No review request possible after day 30.
 * Ordinary membership routes still refuse protected demotion outright;
 * only this process (and its execution) performs the transition. */

const ORG_RE = /^daorg_[A-Za-z0-9_-]{1,80}$/
const MEMBERSHIP_RE = /^[A-Za-z0-9_-]{1,128}$/
const REMOVAL_RE = /^[A-Za-z0-9_-]{1,128}$/
const DAY_MS = 24 * 3600 * 1000

export class OwnerRemovalOperations {
  constructor(
    private svc: any,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], ctx: Context) => Promise<any[]>,
  ) { void this.svc }

  private async requireProtectedOwner(db: SecuritySql, token: string, org: string) {
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const decision = await sessions.organizations(token, org, false)
    if (!decision || decision.person_id !== current.person_id || decision.organizations.length !== 1) return null
    const entry = decision.organizations[0]
    if (entry.role !== "owner") return null
    const protectedOwner = await isCurrentProtectedOwner(db, current.person_id, org)
    if (!organizationActionAllowed("owner", "membership.manage", protectedOwner, false)) return null
    return current
  }

  private async lockOrg(db: SecuritySql, org: string) {
    await db.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'), hashtext(?))`, [org])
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

  private async notifyTarget(db: SecuritySql, personId: string, org: string, auditId: string, action: string, summaryKey: string) {
    await insertNotificationReceipt(db, personId, auditId)
    await queueDigestIfEligible(db, {
      person_id: personId, organization_id: org,
      category: "organization_membership", event_action: action,
      audit_event_id: auditId, summary_key: summaryKey,
    })
  }

  private async protectedOwnerCount(db: SecuritySql, org: string): Promise<number> {
    const rows = await db.execute(
      `select count(*)::int as n from da_organization_membership
       where organization_id = ? and role = 'owner' and protected_owner = true
         and status = 'active' and deleted_at is null`,
      [org],
    )
    return Number(rows?.[0]?.n ?? 0)
  }

  private async actorMapping(db: SecuritySql, personId: string) {
    const rows = await db.execute(
      `select actor_type, actor_id from da_actor_mapping
       where person_id = ? and deleted_at is null order by created_at limit 1`,
      [personId],
    )
    if (rows.length === 1 && typeof rows[0].actor_type === "string" && typeof rows[0].actor_id === "string") {
      return { actor_type: rows[0].actor_type, actor_id: rows[0].actor_id }
    }
    return { actor_type: "user", actor_id: "user_" + personId }
  }

  /** Lazy day-10 execution for due pending removals in one Organization.
   * Runs inside the caller's transaction; failures abort the whole call
   * (fail closed) rather than executing partially. */
  private async executeDue(db: SecuritySql, ctx: Context, org: string) {
    const due = await db.execute(
      `select id, target_membership_id, target_person_id, initiated_by_person_id, version
       from da_organization_owner_removal
       where organization_id = ? and state = 'pending_objection'
         and effective_at <= clock_timestamp() and deleted_at is null
       order by effective_at, id for update`,
      [org],
    )
    for (const row of due) {
      await this.executeOne(db, ctx, org, row)
    }
  }

  private async executeOne(db: SecuritySql, ctx: Context, org: string, row: any) {
    const count = await this.protectedOwnerCount(db, org)
    if (count < 2) throw new IdentityAccessDenied() // last-owner guard at execution time
    const demoted = await db.execute(
      `update da_organization_membership
       set role = 'member', protected_owner = false, updated_at = clock_timestamp()
       where id = ? and organization_id = ? and role = 'owner' and protected_owner = true
         and status = 'active' and deleted_at is null
       returning id, person_id`,
      [row.target_membership_id, org],
    )
    if (demoted.length !== 1) throw new IdentityAccessDenied()
    const mapping = await this.actorMapping(db, row.initiated_by_person_id)
    const audit = await this.audit(db, ctx, {
      actor_person_id: row.initiated_by_person_id,
      actor_type: mapping.actor_type,
      actor_id: mapping.actor_id,
      role_context: "owner",
      organization_id: org,
      action: "organization.owner_removal_executed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "owner-removal",
      target_id: row.target_membership_id,
      previous_values: { removal_id: row.id, role: "owner", protected_owner: true },
      new_values: { removal_id: row.id, role: "member", protected_owner: false, state: "executed" },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_organization_owner_removal
       set state = 'executed', executed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
       where id = ? and state = 'pending_objection' and deleted_at is null returning id`,
      [row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.notifyTarget(db, row.target_person_id, org, audit.id, "organization.owner_removal_executed", "owner_removal_executed")
  }

  async personalInitiateOwnerRemoval(
    token: string,
    input: { organization_id: string; membership_id: string; reason: string },
    ctx: Context = {},
  ) {
    if (!ORG_RE.test(input.organization_id) || !MEMBERSHIP_RE.test(input.membership_id)) {
      throw new IdentityAccessDenied()
    }
    const reason = typeof input.reason === "string" ? input.reason.trim() : ""
    if (!reason || reason.length > 500) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const actor = await this.requireProtectedOwner(db, token, input.organization_id)
    if (!actor) return null
    await this.lockOrg(db, input.organization_id)
    await this.executeDue(db, ctx, input.organization_id)
    const targets = await db.execute(
      `select m.id, m.person_id, m.role, m.protected_owner, m.status, m.created_at
       from da_organization_membership m
       where m.id = ? and m.organization_id = ? and m.deleted_at is null for update`,
      [input.membership_id, input.organization_id],
    )
    if (targets.length !== 1) throw new IdentityAccessDenied()
    const target = targets[0]
    if (target.role !== "owner" || target.protected_owner !== true || target.status !== "active") {
      throw new IdentityAccessDenied()
    }
    if (target.person_id === actor.person_id) throw new IdentityAccessDenied()
    if ((await this.protectedOwnerCount(db, input.organization_id)) < 2) {
      throw new IdentityAccessDenied()
    }
    const live = await db.execute(
      `select id from da_organization_owner_removal
       where target_membership_id = ? and state in ('pending_objection','executed','review_requested') and deleted_at is null`,
      [input.membership_id],
    )
    if (live.length) throw new IdentityAccessDenied()
    const createdAt = new Date(target.created_at).getTime()
    const seniorityDays = Number.isFinite(createdAt) ? Math.max(0, Math.floor((Date.now() - createdAt) / DAY_MS)) : 0
    const effectiveAt = new Date(Date.now() + 10 * DAY_MS)
    const id = "daownrem_" + randomUUID()
    const audit = await this.audit(db, ctx, {
      actor_person_id: actor.person_id,
      actor_type: actor.actor_type,
      actor_id: actor.actor_id,
      role_context: "owner",
      organization_id: input.organization_id,
      action: "organization.owner_removal_initiated",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "owner-removal",
      target_id: target.person_id,
      new_values: {
        removal_id: id, membership_id: input.membership_id, person_id: target.person_id,
        seniority_days: seniorityDays, effective_at: effectiveAt.toISOString(), reason,
      },
      occurred_at: new Date(),
    })
    try {
      const rows = await db.execute(
        `insert into da_organization_owner_removal
           (id, organization_id, target_membership_id, target_person_id, initiated_by_person_id,
            reason, seniority_days_at_initiation, state, effective_at, version)
         values (?, ?, ?, ?, ?, ?, ?, 'pending_objection', ?, 1) returning id`,
        [id, input.organization_id, input.membership_id, target.person_id, actor.person_id, reason, seniorityDays, effectiveAt.toISOString()],
      )
      if (rows.length !== 1) throw new IdentityAccessDenied()
    } catch {
      throw new IdentityAccessDenied()
    }
    await this.notifyTarget(db, target.person_id, input.organization_id, audit.id, "organization.owner_removal_initiated", "owner_removal_initiated")
    return { id, membership_id: input.membership_id, person_id: target.person_id, seniority_days: seniorityDays, effective_at: effectiveAt.toISOString(), state: "pending_objection" }
  }

  async personalObjectOwnerRemoval(
    token: string,
    input: { removal_id: string },
    ctx: Context = {},
  ) {
    if (!REMOVAL_RE.test(input.removal_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, organization_id, target_person_id, initiated_by_person_id, state, effective_at, version
       from da_organization_owner_removal where id = ? and deleted_at is null for update`,
      [input.removal_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.target_person_id !== current.person_id) throw new IdentityAccessDenied()
    if (row.state !== "pending_objection") throw new IdentityAccessDenied()
    if (Date.now() >= new Date(row.effective_at).getTime()) throw new IdentityAccessDenied()
    const audit = await this.audit(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "owner",
      organization_id: row.organization_id,
      action: "organization.owner_removal_objected",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "owner-removal",
      target_id: row.target_person_id,
      previous_values: { removal_id: row.id, state: row.state },
      new_values: { removal_id: row.id, state: "objected" },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_organization_owner_removal
       set state = 'objected', version = version + 1, updated_at = clock_timestamp()
       where id = ? and state = 'pending_objection' and deleted_at is null returning id`,
      [row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    if (row.initiated_by_person_id !== current.person_id) {
      await this.notifyTarget(db, row.initiated_by_person_id, row.organization_id, audit.id, "organization.owner_removal_objected", "owner_removal_objected")
    }
    return { id: row.id, state: "objected" }
  }

  async personalExecuteOwnerRemoval(
    token: string,
    input: { removal_id: string },
    ctx: Context = {},
  ) {
    if (!REMOVAL_RE.test(input.removal_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const rows0 = await db.execute(
      `select organization_id from da_organization_owner_removal where id = ? and deleted_at is null`,
      [input.removal_id],
    )
    if (rows0.length !== 1) throw new IdentityAccessDenied()
    const org = rows0[0].organization_id
    const actor = await this.requireProtectedOwner(db, token, org)
    if (!actor) return null
    await this.lockOrg(db, org)
    const rows = await db.execute(
      `select id, target_membership_id, target_person_id, initiated_by_person_id, state, effective_at
       from da_organization_owner_removal where id = ? and deleted_at is null for update`,
      [input.removal_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.state !== "pending_objection") throw new IdentityAccessDenied()
    if (Date.now() < new Date(row.effective_at).getTime()) throw new IdentityAccessDenied()
    await this.executeOne(db, ctx, org, row)
    return { id: row.id, state: "executed" }
  }

  async personalRequestOwnerRemovalReview(
    token: string,
    input: { removal_id: string; reason?: string },
    ctx: Context = {},
  ) {
    if (!REMOVAL_RE.test(input.removal_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, organization_id, target_person_id, state, executed_at, version
       from da_organization_owner_removal where id = ? and deleted_at is null for update`,
      [input.removal_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.target_person_id !== current.person_id) throw new IdentityAccessDenied()
    if (row.state !== "executed" || !row.executed_at) throw new IdentityAccessDenied()
    if (Date.now() > new Date(row.executed_at).getTime() + 20 * DAY_MS) throw new IdentityAccessDenied()
    const audit = await this.audit(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "owner",
      organization_id: row.organization_id,
      action: "organization.owner_removal_review_requested",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "owner-removal",
      target_id: row.target_person_id,
      previous_values: { removal_id: row.id, state: row.state },
      new_values: { removal_id: row.id, state: "review_requested", reason: typeof input.reason === "string" ? input.reason.slice(0, 500) : null },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_organization_owner_removal
       set state = 'review_requested', review_requested_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp()
       where id = ? and state = 'executed' and deleted_at is null returning id`,
      [row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: row.id, state: "review_requested" }
  }

  async personalDecideOwnerRemovalReview(
    token: string,
    input: { removal_id: string; outcome: "upheld" | "reversed"; reason?: string },
    ctx: Context = {},
  ) {
    if (!REMOVAL_RE.test(input.removal_id) || !["upheld", "reversed"].includes(input.outcome)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const staff = await sessions.staff(token, "organization.review", "platform")
    if (!staff) return null
    const rows = await db.execute(
      `select id, organization_id, target_membership_id, target_person_id, state, version
       from da_organization_owner_removal where id = ? and deleted_at is null for update`,
      [input.removal_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.state !== "review_requested") throw new IdentityAccessDenied()
    await this.lockOrg(db, row.organization_id)
    if (input.outcome === "reversed") {
      const restored = await db.execute(
        `update da_organization_membership
         set role = 'owner', protected_owner = true, updated_at = clock_timestamp()
         where id = ? and organization_id = ? and status = 'active' and role = 'member'
           and protected_owner = false and deleted_at is null returning id`,
        [row.target_membership_id, row.organization_id],
      )
      if (restored.length !== 1) throw new IdentityAccessDenied()
    }
    const audit = await this.audit(db, ctx, {
      actor_person_id: staff.person_id,
      actor_type: staff.actor_type,
      actor_id: staff.actor_id,
      role_context: "platform_staff",
      organization_id: row.organization_id,
      action: input.outcome === "reversed" ? "organization.owner_removal_review_reversed" : "organization.owner_removal_review_upheld",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "owner-removal",
      target_id: row.target_person_id,
      previous_values: { removal_id: row.id, state: row.state },
      new_values: { removal_id: row.id, outcome: input.outcome, reason: typeof input.reason === "string" ? input.reason.slice(0, 500) : null },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_organization_owner_removal
       set state = ?, review_decided_at = clock_timestamp(), review_decided_by_person_id = ?,
           review_outcome = ?, version = version + 1, updated_at = clock_timestamp()
       where id = ? and state = 'review_requested' and deleted_at is null returning id`,
      [input.outcome === "reversed" ? "review_reversed" : "review_upheld", staff.person_id, input.outcome, row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.notifyTarget(db, row.target_person_id, row.organization_id, audit.id, audit.action, "owner_removal_review_decided")
    return { id: row.id, outcome: input.outcome, state: input.outcome === "reversed" ? "review_reversed" : "review_upheld" }
  }

  async personalListOwnerRemovals(token: string, org: string, ctx: Context = {}) {
    if (!ORG_RE.test(org)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    // DR-01 review path (Denetçi FND-07 A2): after execution the target is
    // demoted to ordinary member, so a protected-Owner-only list gate
    // would hide their own executed row and make the +20d review request
    // undiscoverable. The target may list ONLY rows where they are the
    // target; the protected Owner sees the full organization list and
    // triggers lazy due-execution (viewing must not mutate for targets).
    const actor = await this.requireProtectedOwner(db, token, org)
    let targetPersonId: string | null = null
    let isProtectedOwner = false
    if (actor) {
      isProtectedOwner = true
    } else {
      const sessions = new IdentitySessions(db)
      const current = await sessions.current(token, false)
      if (!current) return null
      const decision = await sessions.organizations(token, org, false)
      if (!decision || decision.person_id !== current.person_id || decision.organizations.length !== 1) return null
      targetPersonId = current.person_id
    }
    if (isProtectedOwner) {
      await this.lockOrg(db, org)
      await this.executeDue(db, ctx, org)
    }
    const rows = targetPersonId
      ? await db.execute(
          `select id, target_membership_id, target_person_id, initiated_by_person_id, reason,
                  seniority_days_at_initiation, state, effective_at, executed_at,
                  review_requested_at, review_decided_at, review_outcome, version
           from da_organization_owner_removal
           where organization_id = ? and target_person_id = ? and deleted_at is null
           order by created_at desc, id desc limit 200`,
          [org, targetPersonId],
        )
      : await db.execute(
          `select id, target_membership_id, target_person_id, initiated_by_person_id, reason,
                  seniority_days_at_initiation, state, effective_at, executed_at,
                  review_requested_at, review_decided_at, review_outcome, version
           from da_organization_owner_removal
           where organization_id = ? and deleted_at is null
           order by created_at desc, id desc limit 200`,
          [org],
        )
    return rows.map((r: any) => ({
      id: r.id,
      target_membership_id: r.target_membership_id,
      target_person_id: r.target_person_id,
      initiated_by_person_id: r.initiated_by_person_id,
      reason: r.reason,
      seniority_days: Number(r.seniority_days_at_initiation),
      state: r.state,
      effective_at: r.effective_at,
      executed_at: r.executed_at ?? null,
      review_requested_at: r.review_requested_at ?? null,
      review_decided_at: r.review_decided_at ?? null,
      review_outcome: r.review_outcome ?? null,
      version: Number(r.version),
    }))
  }
}
