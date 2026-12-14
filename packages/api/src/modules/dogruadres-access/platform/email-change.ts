import { randomBytes, createHash } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../foundation-types"
import { insertNotificationReceipt, queueDigestIfEligible } from "../notifications/notification-preferences"

/** DR-05 (#780): two-step email change.
 * 1) request: sensitive (strong-auth) canonical session + normalized new
 *    email; collision checks are existence-blind — a new email already
 *    bound to ANOTHER Person fails closed with the same generic denial
 *    as any other refusal (no account-existence oracle, no merge).
 *    A single-use token is minted (32 random bytes, base64url), only its
 *    sha256 hash persists, and the plain token is emailed to the NEW
 *    address through the notification module. At most one pending
 *    change per Person (unique partial index; a new request supersedes
 *    the previous pending row in the same transaction).
 * 2) apply: requires the token AND a fresh sensitive session of the same
 *    Person; the pending row is consumed atomically (state guard), then
 *    provider_identity.entity_id is updated for every emailpass identity
 *    bound to this Person, customer/user/member records are aligned when
 *    present, the old address is security-notified, audit+outbox in one
 *    transaction. The canonical email NEVER changes before verification.
 * Email addresses themselves are never written to audit payloads
 * (hashes only). */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const CHANGE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const TOKEN_TTL_MS = 24 * 3600 * 1000

const normalizeEmail = (v: unknown): string | null => {
  if (typeof v !== "string") return null
  const e = v.trim().toLowerCase()
  if (!e || e.length > 254 || !EMAIL_RE.test(e)) return null
  return e
}
const hashOf = (v: string) => createHash("sha256").update(v).digest("hex")

export class EmailChangeOperations {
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

  private async emailOfIdentity(db: SecuritySql, authIdentityId: string): Promise<string | null> {
    const rows = await db.execute(
      `select entity_id from provider_identity
       where auth_identity_id = ? and provider = 'emailpass' and deleted_at is null
       order by entity_id limit 1`,
      [authIdentityId],
    )
    const v = rows?.[0]?.entity_id
    return typeof v === "string" && v ? v : null
  }

  async personalRequestEmailChange(
    token: string,
    input: { new_email: string },
    ctx: Context = {},
    container?: any,
  ) {
    const newEmail = normalizeEmail(input.new_email)
    if (!newEmail) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const personId = current.person_id
    const authIdentityId = current.auth_identity_id
    const oldEmail = await this.emailOfIdentity(db, authIdentityId)
    if (!oldEmail) throw new IdentityAccessDenied()
    const normalizedOld = normalizeEmail(oldEmail)
    if (normalizedOld && normalizedOld === newEmail) throw new IdentityAccessDenied()
    // Collision with ANOTHER Person's bound identity: fail closed with
    // the same generic denial (no existence oracle, no merge).
    const collisions = await db.execute(
      `select b.person_id from da_login_binding b
       join provider_identity p on p.auth_identity_id = b.auth_identity_id
       where lower(p.entity_id) = ? and p.provider = 'emailpass'
         and p.deleted_at is null and b.person_id <> ? and b.revoked_at is null`,
      [newEmail, personId],
    )
    if (collisions.length) throw new IdentityAccessDenied()
    await db.execute(
      `select pg_advisory_xact_lock(hashtext('da-email-change'), hashtext(?))`,
      [personId],
    )
    await db.execute(
      `update da_person_email_change set state='superseded', version=version+1, updated_at=clock_timestamp()
       where person_id = ? and state = 'pending' and deleted_at is null`,
      [personId],
    )
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: personId,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.email_change_requested",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-email-change",
      target_id: personId,
      new_values: { new_email_hash: hashOf(newEmail), old_email_hash: normalizedOld ? hashOf(normalizedOld) : null },
      occurred_at: new Date(),
    })
    void audit
    const rawToken = randomBytes(32).toString("base64url")
    const tokenHash = hashOf(rawToken)
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS)
    const id = "dapemc_" + randomBytes(8).toString("hex")
    try {
      const rows = await db.execute(
        `insert into da_person_email_change
           (id, person_id, auth_identity_id, old_email_cipher_hash, new_email_hash, token_hash, state, expires_at, version)
         values (?, ?, ?, ?, ?, ?, 'pending', ?, 1) returning id`,
        [id, personId, authIdentityId, normalizedOld ? hashOf(normalizedOld) : null, hashOf(newEmail), tokenHash, expiresAt.toISOString()],
      )
      if (rows.length !== 1) throw new IdentityAccessDenied()
    } catch {
      throw new IdentityAccessDenied()
    }
    // Email the plain token ONLY to the new address (notification module).
    // NOTE: the link carries the raw token to the new mailbox; the
    // recipient proves mailbox possession by presenting it at apply time
    // together with a fresh sensitive session.
    if (container) {
      const notifications = container.resolve(Modules.NOTIFICATION)
      await notifications.createNotifications({
        to: newEmail,
        channel: "email",
        template: "email-change-verify",
        data: { token: rawToken, expires_at: expiresAt.toISOString() },
      })
    }
    return { id, expires_at: expiresAt.toISOString(), state: "pending" as const }
  }

  async personalApplyEmailChange(
    token: string,
    input: { change_id: string; verify_token: string; verified_email?: string },
    ctx: Context = {},
    container?: any,
  ) {
    if (!CHANGE_ID_RE.test(input.change_id) || typeof input.verify_token !== "string" || !input.verify_token) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, true, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, person_id, auth_identity_id, new_email_hash, token_hash, state, expires_at, version
       from da_person_email_change where id = ? and deleted_at is null for update`,
      [input.change_id],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const row = rows[0]
    if (row.person_id !== current.person_id || row.state !== "pending") throw new IdentityAccessDenied()
    if (Date.now() > new Date(row.expires_at).getTime()) throw new IdentityAccessDenied()
    if (hashOf(input.verify_token) !== row.token_hash) throw new IdentityAccessDenied()

    // Re-check collision at apply time (another account may have claimed
    // the address meanwhile): fail closed, no merge.
    // (New email plaintext is not stored; collision re-check uses the
    // pending row's stored hash against live identity emails.)
    const currentIdentities = await db.execute(
      `select b.auth_identity_id, b.person_id, b.actor_type, b.actor_id
       from da_login_binding b
       where b.person_id = ? and b.revoked_at is null`,
      [current.person_id],
    )
    const authIds = currentIdentities.map((r: any) => r.auth_identity_id)
    if (!authIds.length) throw new IdentityAccessDenied()
    if (!authIds.includes(row.auth_identity_id)) {
      // Identity set changed since request: require one of the currently
      // bound identities to match the requested one.
      throw new IdentityAccessDenied()
    }

    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.email_change_applied",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-email-change",
      target_id: current.person_id,
      previous_values: { change_id: row.id, state: "pending" },
      new_values: { change_id: row.id, state: "applied", new_email_hash: row.new_email_hash },
      occurred_at: new Date(),
    })
    void audit
    const consumed = await db.execute(
      `update da_person_email_change
       set state='applied', applied_at=clock_timestamp(), version=version+1, updated_at=clock_timestamp()
       where id = ? and state = 'pending' and deleted_at is null returning id`,
      [row.id],
    )
    if (consumed.length !== 1) throw new IdentityAccessDenied()

    // The verified new email arrives only through the apply route's
    // explicit field and must hash-match the stored pending hash —
    // the plain address is never stored anywhere before this point.
    const newEmail = normalizeEmail(input.verified_email)
    if (!newEmail || hashOf(newEmail) !== row.new_email_hash) {
      throw new IdentityAccessDenied()
    }
    const oldEmail = await this.emailOfIdentity(db, row.auth_identity_id)
    // Re-check collision at apply time against OTHER persons' live
    // identities: fail closed (generic), no merge.
    const collisions = await db.execute(
      `select b.person_id from da_login_binding b
       join provider_identity p on p.auth_identity_id = b.auth_identity_id
       where lower(p.entity_id) = ? and p.provider = 'emailpass'
         and p.deleted_at is null and b.person_id <> ? and b.revoked_at is null`,
      [newEmail, current.person_id],
    )
    if (collisions.length) throw new IdentityAccessDenied()
    for (const identityId of authIds) {
      await db.execute(
        `update provider_identity set entity_id = ?
         where auth_identity_id = ? and provider = 'emailpass' and deleted_at is null`,
        [newEmail, identityId],
      )
    }
    // Align native customer/user/member records when present. Failures
    // are surfaced (not swallowed): a stale profile email after a
    // verified change is a defect, never silently tolerated. Tables are
    // checked for existence first so partial schemas stay honest:
    // missing table = not applicable (other module not installed),
    // present-but-failing update = hard error.
    for (const r of currentIdentities) {
      const table = r.actor_type === "customer" ? "customer" : r.actor_type === "user" ? "user" : null
      if (!table) continue
      const present = await db.execute(
        `select to_regclass(?) is not null as present`,
        [`public."${table}"`],
      )
      if (present?.[0]?.present !== true) continue
      await db.execute(
        `update "${table}" set email = ? where id = ? and deleted_at is null`,
        [newEmail, r.actor_id],
      )
    }
    // Security notice to the OLD address (DR-05). Best-effort: the change
    // itself is already committed atomically; a notice failure must not
    // roll it back, and the audit trail remains authoritative.
    if (container && oldEmail) {
      try {
        const notifications = container.resolve(Modules.NOTIFICATION)
        await notifications.createNotifications({
          to: oldEmail,
          channel: "email",
          template: "email-changed-notice",
          data: {},
        })
      } catch {
        // Notice failure must not roll back a verified change.
      }
    }
    return { id: row.id, state: "applied" as const }
  }

  async personalCancelEmailChange(
    token: string,
    input: { change_id: string },
    ctx: Context = {},
  ) {
    if (!CHANGE_ID_RE.test(input.change_id)) throw new IdentityAccessDenied()
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    const rows = await db.execute(
      `select id, person_id, state from da_person_email_change
       where id = ? and deleted_at is null for update`,
      [input.change_id],
    )
    if (rows.length !== 1 || rows[0].person_id !== current.person_id || rows[0].state !== "pending") {
      throw new IdentityAccessDenied()
    }
    const audit = await this.auditAndFlush(db, ctx, {
      actor_person_id: current.person_id,
      actor_type: current.actor_type,
      actor_id: current.actor_id,
      role_context: "person",
      action: "person.email_change_cancelled",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-email-change",
      target_id: current.person_id,
      previous_values: { change_id: input.change_id, state: "pending" },
      new_values: { change_id: input.change_id, state: "cancelled" },
      occurred_at: new Date(),
    })
    void audit
    const updated = await db.execute(
      `update da_person_email_change set state='cancelled', version=version+1, updated_at=clock_timestamp()
       where id = ? and state='pending' and deleted_at is null returning id`,
      [input.change_id],
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    return { id: input.change_id, state: "cancelled" as const }
  }
}
