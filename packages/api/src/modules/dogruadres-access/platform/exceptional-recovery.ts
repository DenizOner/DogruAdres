import { randomBytes, createHash } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { insertNotificationReceipt, queueDigestIfEligible } from "../notifications/notification-preferences"

/** DR-03 (#780): exceptional access recovery (separate from standard
 * password recovery, which stays the native path from #795).
 * Two independent proofs are mandatory:
 *  (1) session_proof — a LIVE sensitive canonical session of the SAME
 *      Person (recent strong auth inside the platform at request time);
 *  (2) secondary_proof — a verified secondary actor binding
 *      (da_verified_actor_binding) whose externally-verified proof
 *      fingerprint matches this request's one-time nonce challenge.
 * Name, phone, email equality, or any account ID alone are NEVER proof.
 * A platform reviewer holding `organization.review` then approves or
 * rejects; approval issues a single-use recovery credential the USER
 * redeems to set their own new password (staff never see/set it).
 * Denied/expired/consumed states fail closed. Audit binds request,
 * proofs (kinds + hashes only), reviewer, and outcome. */

const REQUEST_RE = /^[A-Za-z0-9_-]{1,128}$/
const TTL_MS = 72 * 3600 * 1000
const hashOf = (v: string) => createHash("sha256").update(v).digest("hex")

export type RecoveryProofKind = "session_proof" | "secondary_actor_proof"

export class ExceptionalRecoveryOperations {
  constructor(
    _svc: any,
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], ctx: Context) => Promise<any[]>,
  ) { void _svc }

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

  private async notify(db: SecuritySql, personId: string, auditId: string, action: string) {
    await insertNotificationReceipt(db, personId, auditId)
    await queueDigestIfEligible(db, {
      person_id: personId, organization_id: null,
      category: "organization_membership", event_action: action,
      audit_event_id: auditId, summary_key: "exceptional_recovery",
    })
  }

  /** Step 1: open a request. Requires a sensitive session (proof 1 is
   * recorded at this moment) — the requester IS the live session holder;
   * a stranger cannot open a request for another Person. */
  async personalRequestExceptionalRecovery(
    token: string,
    ctx: Context = {},
  ) {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('da-exceptional-recovery'), hashtext(?))`,
      [current.person_id],
    )
    const live = await db.execute(
      `select id from da_person_recovery_request
       where person_id = ? and state in ('pending_proof','pending_review','approved') and deleted_at is null`,
      [current.person_id],
    )
    if (live.length) throw new IdentityAccessDenied()
    const id = "daprec_" + randomBytes(8).toString("hex")
    const sessionHash = hashOf(current.id)
    const expiresAt = new Date(Date.now() + TTL_MS)
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.exceptional_recovery_requested",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-recovery-request",
      target_id: current.person_id,
      new_values: { request_id: id, proof_kinds: ["session_proof"], session_hash: sessionHash },
      occurred_at: new Date(),
    })
    void audit
    try {
      const rows = await db.execute(
        `insert into da_person_recovery_request
           (id, person_id, requested_by_person_id, state, proof_kinds, proof_session_hash, expires_at, version)
         values (?, ?, ?, 'pending_proof', '["session_proof"]'::jsonb, ?, ?, 1) returning id`,
        [id, current.person_id, current.person_id, sessionHash, expiresAt.toISOString()],
      )
      if (rows.length !== 1) throw new IdentityAccessDenied()
    } catch {
      throw new IdentityAccessDenied()
    }
    return { id, state: "pending_proof" as const, expires_at: expiresAt.toISOString() }
  }

  /** Step 2: second independent proof via the EXISTING dual-proof
   * actor-linking flow (unchanged from #217): the caller completes the
   * standard links begin/complete ceremony with their secondary actor
   * (server-side HMAC fingerprint, never client-presented), which
   * consumes a link intent and creates a verified binding for THIS
   * Person. We then require a consumed intent for this session+Person
   * (created after this recovery request) plus a live verified binding
   * for that actor. No client ever presents a fingerprint. */
  async personalProveExceptionalRecovery(
    token: string,
    input: { request_id: string },
    ctx: Context = {},
  ) {
    if (!REQUEST_RE.test(input.request_id)) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, person_id, state, expires_at, created_at from da_person_recovery_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.person_id !== current.person_id || row.state !== "pending_proof") {
      throw new IdentityAccessDenied()
    }
    if (Date.now() > new Date(row.expires_at).getTime()) {
      // Terminalize the expired row, then deny WITHOUT throwing: a throw
      // would roll back this transaction (and the expiry with it),
      // permanently occupying the single-live slot (Denetci F3-class).
      await db.execute(
        `update da_person_recovery_request set state='expired', version=version+1, updated_at=clock_timestamp()
         where id = ? and state = 'pending_proof' and deleted_at is null`,
        [row.id],
      )
      return null
    }
    // Proof 2 = a link intent consumed BY THIS SESSION after the request
    // was opened (consumed_at >= request created_at), whose actor is now
    // actively bound to this Person. Intent creation may precede the
    // recovery request (the linking ceremony can be prepared earlier);
    // what matters is that consumption/proof completed after opening.
    const intents = await db.execute(
      `select i.id, i.actor_type, i.actor_id from da_actor_link_intent i
       where i.session_id = ? and i.person_id = ? and i.consumed_at is not null
         and i.verified_at is not null and i.consumed_at >= ?
       order by i.consumed_at desc limit 1 for update of i`,
      [current.id, current.person_id, row.created_at],
    )
    if (intents.length !== 1) throw new IdentityAccessDenied()
    const intent = intents[0]
    const bindings = await db.execute(
      `select id from da_verified_actor_binding
       where person_id = ? and actor_type = ? and actor_id = ? and revoked_at is null`,
      [current.person_id, intent.actor_type, intent.actor_id],
    )
    if (bindings.length !== 1) throw new IdentityAccessDenied()
    const secondaryHash = hashOf(intent.id)
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.exceptional_recovery_proven",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-recovery-request",
      target_id: current.person_id,
      previous_values: { request_id: row.id, state: "pending_proof" },
      new_values: { request_id: row.id, state: "pending_review", proof_kinds: ["session_proof", "secondary_actor_proof"], secondary_hash: secondaryHash },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_person_recovery_request
       set state='pending_review', proof_kinds='["session_proof","secondary_actor_proof"]'::jsonb,
           proof_secondary_hash=?, version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'pending_proof' and deleted_at is null returning id`,
      [secondaryHash, row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: row.id, state: "pending_review" as const }
  }

  /** Step 3: platform review. Reviewer needs organization.review grant;
   * cannot review their own request. Approval arms single-use consume. */
  async personalDecideExceptionalRecovery(
    token: string,
    input: { request_id: string; outcome: "approved" | "rejected"; reason?: string },
    ctx: Context = {},
  ) {
    if (!REQUEST_RE.test(input.request_id) || !["approved", "rejected"].includes(input.outcome)) {
      throw new IdentityAccessDenied()
    }
    const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim().slice(0, 500) : null
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const staff = await sessions.staff(token, "organization.review", "platform")
    if (!staff) return null
    const rows = await db.execute(
      `select id, person_id, state, expires_at, version from da_person_recovery_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.state !== "pending_review") throw new IdentityAccessDenied()
    if (Date.now() > new Date(row.expires_at).getTime()) throw new IdentityAccessDenied()
    if (row.person_id === staff.person_id) throw new IdentityAccessDenied()
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: staff.person_id,
      actor_type: staff.actor_type,
      actor_id: staff.actor_id,
      role_context: "platform_staff",
      action: input.outcome === "approved" ? "person.exceptional_recovery_approved" : "person.exceptional_recovery_rejected",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-recovery-request",
      target_id: row.person_id,
      previous_values: { request_id: row.id, state: "pending_review" },
      new_values: { request_id: row.id, state: input.outcome, reason },
      occurred_at: new Date(),
    })
    const updated = await db.execute(
      `update da_person_recovery_request
       set state=?, decided_by_person_id=?, decision_reason=?, decided_at=clock_timestamp(),
           version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'pending_review' and deleted_at is null returning id`,
      [input.outcome, staff.person_id, reason, row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.notify(db, row.person_id, audit.id, audit.action)
    return { id: row.id, state: input.outcome as "approved" | "rejected" }
  }

  /** Step 4: consume. Requires the approved state + a fresh sensitive
   * session of the same Person. Marks consumed in one guarded update;
   * the actual password is set by the user through the native update
   * flow afterwards — staff never see or set it (DR-03). */
  async personalConsumeExceptionalRecovery(
    token: string,
    input: { request_id: string },
    ctx: Context = {},
    container?: any,
  ) {
    if (!REQUEST_RE.test(input.request_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, person_id, state, expires_at from da_person_recovery_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.person_id !== current.person_id || row.state !== "approved") throw new IdentityAccessDenied()
    if (Date.now() > new Date(row.expires_at).getTime()) throw new IdentityAccessDenied()
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.exceptional_recovery_consumed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-recovery-request",
      target_id: current.person_id,
      previous_values: { request_id: row.id, state: "approved" },
      new_values: { request_id: row.id, state: "consumed" },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_person_recovery_request
       set state='consumed', consumed_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'approved' and deleted_at is null returning id`,
      [row.id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    // Notify via the old contact channels when reachable (best-effort);
    // the credential itself is issued natively by the user-driven flow.
    if (container) {
      try {
        const notifications = container.resolve(Modules.NOTIFICATION)
        const email = await this.emailOfIdentity(db, current.auth_identity_id)
        if (email) {
          await notifications.createNotifications({
            to: email,
            channel: "email",
            template: "exceptional-recovery-consumed",
            data: {},
          })
        }
      } catch {
        // Best-effort; audit remains authoritative.
      }
    }
    return { id: row.id, state: "consumed" as const, native_password_reset_required: true }
  }

  private async emailOfIdentity(db: SecuritySql, authIdentityId: string): Promise<string | null> {
    try {
      const rows = await db.execute(
        `select entity_id from provider_identity
         where auth_identity_id = ? and provider = 'emailpass' and deleted_at is null limit 1`,
        [authIdentityId],
      )
      const v = rows?.[0]?.entity_id
      return typeof v === "string" && v ? v : null
    } catch {
      return null
    }
  }

  async personalCancelExceptionalRecovery(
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
      `select id, person_id, state from da_person_recovery_request
       where id = ? and deleted_at is null for update`,
      [input.request_id],
    )
    if (rows.length !== 1 || rows[0].person_id !== current.person_id) throw new IdentityAccessDenied()
    if (!["pending_proof", "pending_review", "approved"].includes(rows[0].state)) throw new IdentityAccessDenied()
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.exceptional_recovery_cancelled",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-recovery-request",
      target_id: current.person_id,
      previous_values: { request_id: input.request_id, state: rows[0].state },
      new_values: { request_id: input.request_id, state: "cancelled" },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_person_recovery_request set state='cancelled', version=version+1, updated_at=clock_timestamp()
       where id = ? and state in ('pending_proof','pending_review','approved') and deleted_at is null returning id`,
      [input.request_id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: input.request_id, state: "cancelled" as const }
  }

  /** Reviewer queue (organization.review staff only). */
  async personalListExceptionalRecoveries(token: string, ctx: Context = {}) {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const staff = await sessions.staff(token, "organization.review", "platform")
    if (!staff) return null
    const rows = await db.execute(
      `select id, person_id, requested_by_person_id, state, proof_kinds, proof_session_hash,
              proof_secondary_hash, decided_by_person_id, decision_reason, decided_at,
              expires_at, consumed_at, version, created_at
       from da_person_recovery_request where deleted_at is null
       order by created_at desc, id desc limit 200`,
      [],
    )
    return rows.map((r: any) => ({
      id: r.id,
      person_id: r.person_id,
      requested_by_person_id: r.requested_by_person_id,
      state: r.state,
      proof_kinds: Array.isArray(r.proof_kinds) ? r.proof_kinds : [],
      proof_session_hash: r.proof_session_hash ?? null,
      proof_secondary_hash: r.proof_secondary_hash ?? null,
      decided_by_person_id: r.decided_by_person_id ?? null,
      decision_reason: r.decision_reason ?? null,
      decided_at: r.decided_at ?? null,
      expires_at: r.expires_at,
      consumed_at: r.consumed_at ?? null,
      version: Number(r.version),
      created_at: r.created_at,
    }))
  }
}
