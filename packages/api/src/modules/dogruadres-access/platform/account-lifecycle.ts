import { randomUUID } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { insertNotificationReceipt, queueDigestIfEligible } from "../notifications/notification-preferences"

/** DR-04 (#780): account suspension (temporary, reversible) and permanent
 * deletion (request -> retention assessment -> anonymize only when no
 * retained class remains). Suspension uses the existing Person.disabled_at
 * enforcement (login/session/staff joins all fail closed on it) plus an
 * epoch bump so live sessions die immediately. Only platform staff with
 * the `platform.account.suspend` task may suspend/reactivate/process;
 * nobody can suspend themselves. Company Owners cannot suspend another
 * person's whole DoğruAdres account (org membership is their only scope).
 * Physical deletion never happens here: eligible anonymization rewrites
 * personal fields, revokes bindings/mappings, bumps epoch, and leaves a
 * minimal audit proof. Retained classes (memberships incl. revoked,
 * accepted invitations, org contacts, HR employee links, orders) block
 * anonymization with a recorded blocked_retention outcome. */

export const ACCOUNT_SUSPEND_TASK = "platform.account.suspend" as const

const PERSON_RE = /^daprs_[A-Za-z0-9_-]+$/
const REQUEST_RE = /^[A-Za-z0-9_-]{1,128}$/

export class AccountLifecycleOperations {
  constructor(
    _svc: any,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], ctx: Context) => Promise<any[]>,
  ) { void _svc }

  private async requireSuspendStaff(db: SecuritySql, token: string) {
    return new IdentitySessions(db).staff(token, ACCOUNT_SUSPEND_TASK, "platform")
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

  private async bumpEpoch(db: SecuritySql, personId: string) {
    const rows = await db.execute(
      `insert into da_person_security(person_id,epoch) values (?,1)
       on conflict (person_id) do update set epoch=da_person_security.epoch+1 returning epoch`,
      [personId],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    return Number(rows[0].epoch)
  }

  private async notify(db: SecuritySql, personId: string, org: string | null, auditId: string, action: string, summaryKey: string) {
    await insertNotificationReceipt(db, personId, auditId)
    await queueDigestIfEligible(db, {
      person_id: personId, organization_id: org,
      category: "organization_membership", event_action: action,
      audit_event_id: auditId, summary_key: summaryKey,
    })
  }

  private cleanReason(reason: unknown): string {
    if (typeof reason !== "string" || !reason.trim() || reason.length > 500) {
      throw new IdentityAccessDenied()
    }
    return reason.trim()
  }

  async personalSuspendAccount(
    token: string,
    input: { person_id: string; reason: string },
    ctx: Context = {},
  ) {
    if (!PERSON_RE.test(input.person_id)) throw new IdentityAccessDenied()
    const reason = this.cleanReason(input.reason)
    const db = securitySql(ctx.transactionManager)
    const staff = await this.requireSuspendStaff(db, token)
    if (!staff) return null
    if (staff.person_id === input.person_id) throw new IdentityAccessDenied()
    const rows = await db.execute(
      `select id, display_name, disabled_at from da_person
       where id = ? and deleted_at is null for update`,
      [input.person_id],
    )
    if (rows.length !== 1 || rows[0].disabled_at !== null) throw new IdentityAccessDenied()
    const epoch = await this.bumpEpoch(db, input.person_id)
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: staff.person_id,
      actor_type: staff.actor_type,
      actor_id: staff.actor_id,
      role_context: "platform_staff",
      action: "platform.account_suspended",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person",
      target_id: input.person_id,
      previous_values: { disabled_at: null },
      new_values: { disabled_at: "now", epoch, reason },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_person set disabled_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = ? and disabled_at is null and deleted_at is null returning id`,
      [input.person_id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.notify(db, input.person_id, null, audit.id, "platform.account_suspended", "account_suspended")
    return { person_id: input.person_id, disabled: true, epoch }
  }

  async personalReactivateAccount(
    token: string,
    input: { person_id: string; reason: string },
    ctx: Context = {},
  ) {
    if (!PERSON_RE.test(input.person_id)) throw new IdentityAccessDenied()
    const reason = this.cleanReason(input.reason)
    const db = securitySql(ctx.transactionManager)
    const staff = await this.requireSuspendStaff(db, token)
    if (!staff) return null
    const rows = await db.execute(
      `select id, disabled_at from da_person
       where id = ? and deleted_at is null for update`,
      [input.person_id],
    )
    if (rows.length !== 1 || rows[0].disabled_at === null) throw new IdentityAccessDenied()
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: staff.person_id,
      actor_type: staff.actor_type,
      actor_id: staff.actor_id,
      role_context: "platform_staff",
      action: "platform.account_reactivated",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person",
      target_id: input.person_id,
      previous_values: { disabled_at: "set" },
      new_values: { disabled_at: null, reason },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_person set disabled_at = null, updated_at = clock_timestamp()
       where id = ? and disabled_at is not null and deleted_at is null returning id`,
      [input.person_id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.notify(db, input.person_id, null, audit.id, "platform.account_reactivated", "account_reactivated")
    return { person_id: input.person_id, disabled: false }
  }

  async personalRequestAccountDeletion(
    token: string,
    input: { reason?: string },
    ctx: Context = {},
  ) {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const reason = typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim().slice(0, 500)
      : null
    const id = "dapdel_" + randomUUID()
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.deletion_requested",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-deletion-request",
      target_id: current.person_id,
      new_values: { request_id: id, state: "requested" },
      occurred_at: new Date(),
    })
    void audit
    try {
      const rows = await db.execute(
        `insert into da_person_deletion_request
           (id, person_id, requested_by_person_id, reason, state, version)
         values (?, ?, ?, ?, 'requested', 1) returning id`,
        [id, current.person_id, current.person_id, reason],
      )
      if (rows.length !== 1) throw new IdentityAccessDenied()
    } catch {
      // Unique live-request index: duplicate live request fails closed.
      throw new IdentityAccessDenied()
    }
    return { id, person_id: current.person_id, state: "requested" }
  }

  async personalCancelAccountDeletion(
    token: string,
    input: { request_id: string },
    ctx: Context = {},
  ) {
    if (!REQUEST_RE.test(input.request_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, person_id, state from da_person_deletion_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1 || rows[0].person_id !== current.person_id || rows[0].state !== "requested") {
      throw new IdentityAccessDenied()
    }
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.deletion_cancelled",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-deletion-request",
      target_id: current.person_id,
      previous_values: { request_id: input.request_id, state: "requested" },
      new_values: { request_id: input.request_id, state: "cancelled" },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_person_deletion_request set state='cancelled', version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'requested' and deleted_at is null returning id`,
      [input.request_id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: input.request_id, state: "cancelled" }
  }

  /** Guarded retained-class count: only counts when table+column exist. */
  private async countIfPresent(db: SecuritySql, table: string, column: string, value: string): Promise<number> {
    const cols = await db.execute(
      `select 1 as ok from information_schema.columns
       where table_schema='public' and table_name=? and column_name=? limit 1`,
      [table, column],
    )
    if (!cols.length) return 0
    const ident = (s: string) => '"' + s.replace(/"/g, "") + '"'
    const rows = await db.execute(
      `select count(*)::int as n from ${ident(table)} where ${ident(column)} = ?`,
      [value],
    )
    return Number(rows?.[0]?.n ?? 0)
  }

  async personalProcessAccountDeletion(
    token: string,
    input: { request_id: string },
    ctx: Context = {},
  ) {
    if (!REQUEST_RE.test(input.request_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const staff = await this.requireSuspendStaff(db, token)
    if (!staff) return null
    const rows = await db.execute(
      `select id, person_id, state, version from da_person_deletion_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1 || rows[0].state !== "requested") throw new IdentityAccessDenied()
    const request = rows[0]
    const personId = request.person_id as string
    const person = await db.execute(
      `select id, deleted_at from da_person where id = ? for share`,
      [personId],
    )
    if (person.length !== 1 || person[0].deleted_at !== null) throw new IdentityAccessDenied()

    // Retention assessment: any retained class blocks anonymization.
    const counts: Record<string, number> = {}
    counts.memberships = await this.countIfPresent(db, "da_organization_membership", "person_id", personId)
    counts.accepted_invitations = await this.countIfPresent(db, "da_organization_invitation", "accepted_by_person_id", personId)
    counts.org_contacts = await this.countIfPresent(db, "da_org_contact", "person_id", personId)
    counts.hr_employee_links = await this.countIfPresent(db, "da_hr_employee", "linked_person_id", personId)
    counts.organization_applications = await this.countIfPresent(db, "da_organization_application", "applicant_person_id", personId)
    // Orders: count by the person's customer actor ids when core table exists.
    let orderCount = 0
    const hasOrders = await db.execute(
      `select to_regclass('public."order"') is not null as present`,
    )
    if (hasOrders?.[0]?.present === true) {
      const actors = await db.execute(
        `select actor_id from da_actor_mapping where person_id = ? and actor_type = 'customer' and deleted_at is null`,
        [personId],
      )
      for (const a of actors) {
        orderCount += await this.countIfPresent(db, "order", "customer_id", String(a.actor_id))
      }
    }
    counts.orders = orderCount
    const blocking = Object.entries(counts).filter(([, n]) => n > 0)
    const assessment = { counts, assessed_at: new Date().toISOString() }

    if (blocking.length) {
      const audit = await this.auditAndFlush(db, ctx, {
        actor_person_id: staff.person_id,
        actor_type: staff.actor_type,
        actor_id: staff.actor_id,
        role_context: "platform_staff",
        action: "person.deletion_blocked_retention",
        module: DOGRUADRES_AUDIT_MODULE,
        resource: "person-deletion-request",
        target_id: personId,
        previous_values: { request_id: request.id, state: "requested" },
        new_values: { request_id: request.id, state: "blocked_retention", assessment },
        occurred_at: new Date(),
      })
      void audit
      const updated = await db.execute(
        `update da_person_deletion_request
         set state='blocked_retention', assessment=?::jsonb, assessed_by_person_id=?, assessed_at=clock_timestamp(),
             version=version+1, updated_at=clock_timestamp()
         where id = ? and state = 'requested' and deleted_at is null returning id`,
        [JSON.stringify(assessment), staff.person_id, request.id],
      )
      if (updated.length !== 1) throw new IdentityAccessDenied()
      return { id: request.id, state: "blocked_retention", assessment }
    }

    const epoch = await this.bumpEpoch(db, personId)
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: staff.person_id,
      actor_type: staff.actor_type,
      actor_id: staff.actor_id,
      role_context: "platform_staff",
      action: "person.deletion_anonymized",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-deletion-request",
      target_id: personId,
      previous_values: { request_id: request.id, state: "requested" },
      new_values: { request_id: request.id, state: "anonymized", epoch, assessment },
      occurred_at: new Date(),
    })
    const anonymized = await db.execute(
      `update da_person
       set display_name = 'Silinmiş Kullanıcı', mobile_phone = null,
           mobile_version = mobile_version + 1,
           disabled_at = coalesce(disabled_at, clock_timestamp()),
           updated_at = clock_timestamp()
       where id = ? and deleted_at is null returning id`,
      [personId],
    )
    if (anonymized.length !== 1) throw new IdentityAccessDenied()
    await db.execute(
      `update da_login_binding set revoked_at = clock_timestamp()
       where person_id = ? and revoked_at is null`,
      [personId],
    )
    await db.execute(
      `update da_actor_mapping set deleted_at = clock_timestamp()
       where person_id = ? and deleted_at is null`,
      [personId],
    )
    const updated = await db.execute(
      `update da_person_deletion_request
       set state='anonymized', assessment=?::jsonb, assessed_by_person_id=?, assessed_at=clock_timestamp(),
           executed_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'requested' and deleted_at is null returning id`,
      [JSON.stringify(assessment), staff.person_id, request.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    void audit
    return { id: request.id, state: "anonymized", assessment }
  }

  async personalListAccountDeletions(token: string, ctx: Context = {}) {
    const db = securitySql(ctx.transactionManager)
    const staff = await this.requireSuspendStaff(db, token)
    if (!staff) return null
    const rows = await db.execute(
      `select id, person_id, requested_by_person_id, reason, state, assessment,
              assessed_by_person_id, assessed_at, executed_at, version, created_at
       from da_person_deletion_request where deleted_at is null
       order by created_at desc, id desc limit 200`,
      [],
    )
    return rows.map((r: any) => ({
      id: r.id,
      person_id: r.person_id,
      requested_by_person_id: r.requested_by_person_id,
      reason: r.reason ?? null,
      state: r.state,
      assessment: r.assessment ?? null,
      assessed_by_person_id: r.assessed_by_person_id ?? null,
      assessed_at: r.assessed_at ?? null,
      executed_at: r.executed_at ?? null,
      version: Number(r.version),
      created_at: r.created_at,
    }))
  }
}
