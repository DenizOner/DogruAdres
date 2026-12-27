import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"

/** KM-17 (#780): platform staff-grant LIFECYCLE (assign / revoke / expire
 * / list). Enforcement already exists (IdentitySessions.staff: exact
 * task+resource, recent strong auth, unexpired/unrevoked, unique active
 * scope); what was missing is any production path that CREATES, REVOKES
 * or EXPIRES grants (only SQL seeds could). Rules:
 * - caller must hold the `security.mfa.manage` staff grant themselves
 *   (the existing platform-admin task) with recent strong auth;
 * - a grantor can NEVER grant to themselves (no self-elevation) and
 *   cannot grant the grant-management task itself (no privilege ladder);
 * - one active grant per (person, task, resource) — the unique partial
 *   index is the backstop; duplicate active assignment fails closed;
 * - revoke is a soft terminal (revoked_at) in the same transaction as
 *   its audit+outbox; expiry is enforced at read time by staff()
 *   (expires_at) — no sweeper needed for correctness;
 * - every mutation is module-owned audit+outbox atomic.
 * KM-16: task-scoped Person directory (list/detail) for platform staff
 * holding `organization.review` — canonical Person view + account
 * security state, never Org-private data by default. */

// Keep Job Board moderation as an executable catalog entry so the
// task definition is covered by the same runtime tests as other task policy.
function jobBoardModerationTask(): "job.moderate" {
  return "job.moderate"
}

export const PLATFORM_STAFF_TASKS = [
  "organization.review",
  "organization.provision",
  "store.approve",
  "store.closing.manage",
  "store.closing.review",
  "security.mfa.manage",
  "platform.smtp.manage",
  "platform.account.suspend",
  "store.application.policy.manage",
  "catalog.merge",
  jobBoardModerationTask(),
] as const
export type PlatformStaffTask = (typeof PLATFORM_STAFF_TASKS)[number]

const GRANT_MANAGE_TASK: PlatformStaffTask = "security.mfa.manage"
const PERSON_RE = /^daprs_[A-Za-z0-9_-]+$/
const GRANT_RE = /^[A-Za-z0-9_-]{1,128}$/

type PlatformStaffAuditWriter = (
  input: FoundationAuditInput[],
  ctx: Context,
) => Promise<Array<{ id: string }>>

/** Reject missing runtime wiring before a staff-grant mutation can begin. */
function requirePlatformStaffAuditWriter(writer: PlatformStaffAuditWriter): PlatformStaffAuditWriter {
  if (typeof writer !== "function") {
    throw new TypeError("PlatformStaffOperations requires the canonical audit writer")
  }
  return writer
}

export class PlatformStaffOperations {
  constructor(
    private persistAuditEventsWithOutbox: PlatformStaffAuditWriter,
  ) {
    this.persistAuditEventsWithOutbox = requirePlatformStaffAuditWriter(this.persistAuditEventsWithOutbox)
  }

  private async requireGrantManager(db: SecuritySql, token: string) {
    const sessions = new IdentitySessions(db)
    const grant = await sessions.staff(token, GRANT_MANAGE_TASK, "platform")
    if (!grant) return null
    return grant
  }

  private async auditAndFlush(db: SecuritySql, ctx: Context, event: FoundationAuditInput) {
    const [created] = await this.persistAuditEventsWithOutbox([event], ctx)
    if (!created?.id) throw new IdentityAccessDenied()
    await (ctx.transactionManager as { flush(): Promise<void> }).flush()
    await db.execute(
      `insert into da_security_outbox(id, audit_event_id, created_at) values (?,?,clock_timestamp())`,
      ["security_" + created.id, created.id],
    )
    return created
  }

  /** KM-17: assign a task-scoped staff grant. Returns null when the caller
   * lacks the management grant (fail closed, no rows written). */
  async personalAssignStaffGrant(
    token: string,
    input: { person_id: string; task: PlatformStaffTask; expires_at?: string | null; reason: string },
    ctx: Context = {},
  ) {
    if (!PERSON_RE.test(input.person_id) || !PLATFORM_STAFF_TASKS.includes(input.task)) {
      throw new IdentityAccessDenied()
    }
    if (typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 500) {
      throw new IdentityAccessDenied()
    }
    // No privilege ladder: the management task itself is never assignable
    // through this API (bootstrap stays external-authority by migration).
    if (input.task === GRANT_MANAGE_TASK) throw new IdentityAccessDenied()
    let expiresAt: string | null = null
    if (input.expires_at !== undefined && input.expires_at !== null) {
      const t = new Date(input.expires_at).getTime()
      if (!Number.isFinite(t) || t <= Date.now()) throw new IdentityAccessDenied()
      expiresAt = new Date(t).toISOString()
    }
    const db = securitySql(ctx.transactionManager)
    const manager = await this.requireGrantManager(db, token)
    if (!manager) return null
    // No self-elevation: a grantor can never mint grants for themselves.
    if (manager.person_id === input.person_id) throw new IdentityAccessDenied()
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('da-platform-staff-grant'), hashtext(?))`,
      [input.person_id],
    )
    const person = await db.execute(
      `select id from da_person where id = ? and deleted_at is null and disabled_at is null`,
      [input.person_id],
    )
    if (person.length !== 1) throw new IdentityAccessDenied()
    const active = await db.execute(
      `select id from da_platform_staff_grant
       where person_id = ? and task = ? and resource = 'platform' and revoked_at is null
         and (expires_at is null or expires_at > clock_timestamp())`,
      [input.person_id, input.task],
    )
    if (active.length) throw new IdentityAccessDenied()
    // A1 (#780 Denetci): an EXPIRED-unrevoked row still occupies the
    // unique partial index slot (revoked_at is null). Terminally revoke
    // expired rows for this scope first so re-assignment after natural
    // expiry works; the revoke is audited below via the assign audit's
    // previous_values note only when it actually happened (counted here).
    const expiredSettled = await db.execute(
      `update da_platform_staff_grant set revoked_at = clock_timestamp()
       where person_id = ? and task = ? and resource = 'platform' and revoked_at is null
         and expires_at is not null and expires_at <= clock_timestamp() returning id`,
      [input.person_id, input.task],
    )
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: manager.person_id,
      actor_type: manager.actor_type,
      actor_id: manager.actor_id,
      role_context: "platform_staff",
      action: "platform.staff_grant_assigned",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "staff-grant",
      target_id: input.person_id,
      previous_values: expiredSettled.length ? { settled_expired_grant_ids: expiredSettled.map((r: { id: string }) => r.id) } : undefined,
      new_values: { person_id: input.person_id, task: input.task, resource: "platform", expires_at: expiresAt, reason: input.reason.trim() },
      occurred_at: new Date(),
    })
    try {
      const rows = await db.execute(
        `insert into da_platform_staff_grant (id, person_id, task, resource, granted_by_person_id, reason, expires_at)
         values (?, ?, ?, 'platform', ?, ?, ?) returning id`,
        ["dastaff_" + manager.person_id.slice(-8) + "_" + audit.id.slice(-8), input.person_id, input.task, manager.person_id, input.reason.trim(), expiresAt],
      )
      if (rows.length !== 1) throw new IdentityAccessDenied()
      return { id: rows[0].id, person_id: input.person_id, task: input.task, resource: "platform", expires_at: expiresAt, revoked_at: null }
    } catch {
      throw new IdentityAccessDenied()
    }
  }

  /** KM-17: revoke (terminal soft-delete) one active grant by id. */
  async personalRevokeStaffGrant(
    token: string,
    input: { grant_id: string; reason?: string },
    ctx: Context = {},
  ) {
    if (!GRANT_RE.test(input.grant_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const manager = await this.requireGrantManager(db, token)
    if (!manager) return null
    const rows = await db.execute(
      `select id, person_id, task, resource, expires_at from da_platform_staff_grant
       where id = ? and revoked_at is null for update`,
      [input.grant_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const grant = rows[0]
    // Never revoke your own management grant through this path (avoid
    // self-lockout accidents); another manager must do it.
    if (grant.person_id === manager.person_id && grant.task === GRANT_MANAGE_TASK) {
      throw new IdentityAccessDenied()
    }
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: manager.person_id,
      actor_type: manager.actor_type,
      actor_id: manager.actor_id,
      role_context: "platform_staff",
      action: "platform.staff_grant_revoked",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "staff-grant",
      target_id: grant.person_id,
      previous_values: { grant_id: grant.id, task: grant.task, resource: grant.resource, expires_at: grant.expires_at },
      new_values: { grant_id: grant.id, status: "revoked", reason: typeof input.reason === "string" ? input.reason.slice(0, 500) : null },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_platform_staff_grant set revoked_at = clock_timestamp() where id = ? and revoked_at is null returning id`,
      [grant.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: grant.id, person_id: grant.person_id, task: grant.task, revoked: true }
  }

  /** KM-17: list grants (manager only), newest first, with expiry state. */
  async personalListStaffGrants(token: string, ctx: Context = {}) {
    const db = securitySql(ctx.transactionManager)
    const manager = await this.requireGrantManager(db, token)
    if (!manager) return null
    const rows = await db.execute(
      `select g.id, g.person_id, g.task, g.resource, g.granted_by_person_id, g.reason,
              g.created_at, g.revoked_at, g.expires_at,
              (g.revoked_at is not null) as is_revoked,
              (g.expires_at is not null and g.expires_at <= clock_timestamp()) as is_expired
       from da_platform_staff_grant g
       order by g.created_at desc, g.id desc
       limit 200`,
      [],
    )
    return rows.map((r: Record<string, unknown>) => ({
      id: r.id,
      person_id: r.person_id,
      task: r.task,
      resource: r.resource,
      granted_by_person_id: r.granted_by_person_id ?? null,
      reason: r.reason ?? null,
      created_at: r.created_at,
      revoked_at: r.revoked_at ?? null,
      expires_at: r.expires_at ?? null,
      status: r.is_revoked ? "revoked" : r.is_expired ? "expired" : "active",
    }))
  }

  /** KM-16: task-scoped canonical Person directory for platform staff
   * holding organization.review. Never exposes Org-private data. */
  async personalListPersons(
    token: string,
    opts: { limit: number; offset: number; q?: string },
    ctx: Context = {},
  ) {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const staff = await sessions.staff(token, "organization.review", "platform")
    if (!staff) return null
    const limit = Math.max(1, Math.min(100, Math.trunc(opts.limit || 50)))
    const offset = Math.max(0, Math.trunc(opts.offset || 0))
    const q = typeof opts.q === "string" ? opts.q.trim() : ""
    const where: string[] = [`p.deleted_at is null`]
    const params: unknown[] = []
    if (q) {
      where.push(`(p.display_name ilike ? or p.mobile_phone ilike ? or p.id ilike ?)`)
      const like = `%${q}%`
      params.push(like, like, like)
    }
    const whereSql = where.join(" and ")
    const countRows = await db.execute(
      `select count(*)::int as total from da_person p where ${whereSql}`,
      params,
    )
    const total = Number(countRows?.[0]?.total ?? 0)
    const rows = await db.execute(
      `select p.id, p.display_name, p.mobile_phone, p.disabled_at, p.created_at,
         (select count(*)::int from da_actor_mapping a
           where a.person_id = p.id and a.deleted_at is null) as actor_count
       from da_person p
       where ${whereSql}
       order by coalesce(p.display_name,''), p.id
       limit ? offset ?`,
      [...params, limit, offset],
    )
    return {
      persons: rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        display_name: typeof r.display_name === "string" ? r.display_name : null,
        mobile_phone: typeof r.mobile_phone === "string" ? r.mobile_phone : null,
        disabled: r.disabled_at !== null && r.disabled_at !== undefined,
        actor_count: Number(r.actor_count ?? 0),
        created_at: r.created_at,
      })),
      total,
      limit,
      offset,
      has_more: offset + rows.length < total,
    }
  }
}
