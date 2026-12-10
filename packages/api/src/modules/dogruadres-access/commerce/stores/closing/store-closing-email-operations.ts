import { createHash } from "node:crypto"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../../../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../../../foundation-types"

export class StoreClosingEmailOperations {
  constructor(
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>,
    private ownerPauseScopeFn: (context: Context, db: SecuritySql, token: string, organizationId: string, sellerId: string) => Promise<any>,
    private platformClosingRowFn: (db: SecuritySql, sellerId: string) => Promise<any>
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  /**
   * B22 mandatory Owner mail preflight (read only).
   * Resolves current protected Owner Persons against the canonical initial
   * closure audit event and its private receipts, not a caller-supplied email.
   * Actual SMTP dispatch and mailbox delivery are NOT authorized by this
   * check and may never start the 10+20-day clock.
   */
  async personalPlatformStoreClosingEmailAudience(
    token: string,
    organizationId: string,
    sellerId: string,
    context: Context = {}
  ) {
    if (
      !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId) ||
      !/^sel_[A-Za-z0-9_-]+$/.test(sellerId)
    ) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(context.transactionManager)
    const staff = await new IdentitySessions(db).staff(token, "store.closing.manage", "platform")
    if (!staff) return null
    const grant = await db.execute(
      `select id from da_platform_staff_grant
      where id=? and person_id=? and task='store.closing.manage'
        and resource='platform' and revoked_at is null
        and (expires_at is null or expires_at>clock_timestamp())
      for share`,
      [staff.grant_id, staff.person_id]
    )
    if (grant.length !== 1) return null
    const closure = await this.platformClosingRowFn(db, sellerId)
    if (!closure || closure.organization_id !== organizationId) return null
    const owners = await db.execute(
      `select m.person_id,n.id as receipt_id,
      case when map.person_id is not null then b.auth_identity_id end as auth_identity_id,
      case when map.person_id is not null then b.actor_type end as actor_type,
      case when map.person_id is not null then b.actor_id end as actor_id
      from da_organization_membership m
      join da_person p on p.id=m.person_id and p.disabled_at is null
        and p.deleted_at is null
      left join da_notification_receipt n on n.person_id=m.person_id
        and n.audit_event_id=?
      left join da_login_binding b on b.person_id=m.person_id
        and b.revoked_at is null and b.verified_at is not null
      left join da_actor_mapping map on map.person_id=m.person_id
        and map.actor_type=b.actor_type and map.actor_id=b.actor_id
        and map.deleted_at is null
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.revoked_at is null
        and m.deleted_at is null order by m.person_id`,
      [closure.source_audit_event_id, organizationId]
    )
    if (
      !Array.isArray(owners) ||
      owners.length > 100 ||
      owners.some(
        (row) =>
          typeof row.person_id !== "string" ||
          (row.receipt_id !== null && typeof row.receipt_id !== "string")
      )
    ) {
      throw new IdentityAccessDenied()
    }
    return owners.map((row) => ({
      person_id: row.person_id as string,
      receipt_id: row.receipt_id as string | null,
      actor_type: row.actor_type as string | null,
      actor_id: row.actor_id as string | null,
      auth_identity_id: row.auth_identity_id as string | null,
    }))
  }

  /** Scoped staff-only progress. The output is status metadata only; email,
   * Person ID, private reason and native auth IDs stay server-side. */
  async personalPlatformStoreClosingEmailProgress(
    token: string,
    organizationId: string,
    sellerId: string,
    context: Context = {}
  ) {
    const audience = await this.personalPlatformStoreClosingEmailAudience(
      token,
      organizationId,
      sellerId,
      context
    )
    if (!audience) return null
    const db = securitySql(context.transactionManager)
    const closure = await this.platformClosingRowFn(db, sellerId)
    if (!closure || closure.organization_id !== organizationId) return null
    const rows = await db.execute(
      `select d.person_id,d.attempts,d.last_result,
      d.message_id,d.last_attempt_at,d.next_attempt_at,d.delivered_at,
      d.delivery_source,d.email_link_visited_at,d.account_viewed_at
      from da_store_platform_closing_email d
      where d.seller_id=? order by d.person_id`,
      [sellerId]
    )
    const byPerson = new Map(rows.map((row) => [row.person_id as string, row]))
    const unique = [...new Set(audience.map((row) => row.person_id))].sort()
    const owners = unique.map((personId, index) => {
      const row = byPerson.get(personId)
      return {
        label: `Owner ${index + 1}`,
        attempts: row ? Number(row.attempts) : 0,
        // A proven SMTP 250 is independent from later link delivery.
        // The message ID itself remains private to the server.
        smtp_accepted: typeof row?.message_id === "string" && row.message_id.length > 0,
        status: row?.delivered_at ? "delivered" : row?.last_result ?? "pending",
        last_attempt_at: row?.last_attempt_at ? new Date(row.last_attempt_at).toISOString() : null,
        next_attempt_at:
          row && Number(row.attempts) < 4 && !row.delivered_at
            ? new Date(row.next_attempt_at).toISOString()
            : null,
        delivered_at: row?.delivered_at ? new Date(row.delivered_at).toISOString() : null,
        link_visited_at: row?.email_link_visited_at
          ? new Date(row.email_link_visited_at).toISOString()
          : null,
        account_viewed_at: row?.account_viewed_at
          ? new Date(row.account_viewed_at).toISOString()
          : null,
      }
    })
    const started = closure.deadline_started_at
      ? new Date(closure.deadline_started_at).toISOString()
      : null
    const ticks = await db.execute("select clock_timestamp() as now_at")
    if (ticks.length !== 1) throw new IdentityAccessDenied()
    const now = new Date(ticks[0].now_at).getTime()
    if (!Number.isFinite(now)) throw new IdentityAccessDenied()
    const appealWindowElapsed = started !== null && now >= new Date(started).getTime() + 2592000000
    const appealReviewPending =
      closure.review_decision === null &&
      (closure.appeal_request_id !== null || closure.final_review_request_id !== null)
    return {
      owners,
      deadline_started_at: started,
      terminal_preflight: {
        appeal_window_elapsed: appealWindowElapsed,
        appeal_review_pending: appealReviewPending,
        appeal_accepted: closure.review_decision === "accepted",
        notification_exception_review_required: closure.deadline_basis === "admin_alert",
        financial_legal_clearance_verified: false,
        permanent_finalization_enabled: false,
      },
      deadline_basis: closure.deadline_basis ?? null,
      admin_alert_at: closure.admin_alert_at
        ? new Date(closure.admin_alert_at).toISOString()
        : null,
      // No mailbox verification is inferred from SMTP acceptance.
      delivery_verified_count: owners.filter((o) => o.delivered_at !== null).length,
      delivered_evidence_available: owners.some((o) => o.delivered_at !== null),
    }
  }

  /** A deliberate authenticated Owner visit to a link from their mail.
   * Link fetches and scanner GETs must NEVER mutate the clock. A SHA-256
   * digest and exact current protected-Owner authority are both required. */
  async personalPlatformStoreClosingEmailLinkVisit(
    token: string,
    linkToken: string,
    context: Context = {}
  ) {
    if (!/^[a-f0-9]{64}$/.test(linkToken)) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager)
    const current = await new IdentitySessions(db).current(token, true, false)
    if (!current) return null
    const digest = createHash("sha256").update(linkToken).digest("hex")
    const choices = await db.execute(
      `select l.seller_id,l.person_id,c.organization_id
      from da_store_platform_closing_email_link l
      join da_store_platform_closing c on c.seller_id=l.seller_id
      where l.token_sha256=? and l.issued_at>
        clock_timestamp()-interval '30 days'
      limit 2`,
      [digest]
    )
    if (choices.length !== 1 || choices[0].person_id !== current.person_id) return null
    const { seller_id: sellerId, organization_id: orgId } = choices[0]
    await db.execute("select pg_advisory_xact_lock(hashtext('b22-owner-pause'),hashtext(?))", [
      sellerId,
    ])
    const owner = await this.ownerPauseScopeFn(context, db, token, orgId, sellerId)
    if (!owner || owner.actor.person_id !== current.person_id) return null
    const locks = await db.execute(
      `select l.seller_id,l.person_id,l.issued_at,
      d.delivered_at,c.deadline_started_at,c.reason
      from da_store_platform_closing_email_link l
      join da_store_platform_closing_email d on d.seller_id=l.seller_id
        and d.person_id=l.person_id
      join da_store_platform_closing c on c.seller_id=l.seller_id
        and c.organization_id=?
      where l.token_sha256=? and l.person_id=?
        and l.issued_at>clock_timestamp()-interval '30 days'
      for update of l,d,c`,
      [orgId, digest, current.person_id]
    )
    if (locks.length !== 1 || locks[0].seller_id !== sellerId) return null
    // Single server-clock event; a repeated click never resets any timestamp.
    const tick = await db.execute("select clock_timestamp() as at")
    if (tick.length !== 1) throw new IdentityAccessDenied()
    const at = new Date(tick[0].at).toISOString()
    await db.execute(
      `update da_store_platform_closing_email_link
      set visited_at=coalesce(visited_at,?::timestamptz)
      where token_sha256=? and person_id=?`,
      [at, digest, current.person_id]
    )
    await db.execute(
      `update da_store_platform_closing_email
      set delivered_at=coalesce(delivered_at,?::timestamptz),
        delivery_source='authenticated_owner',
        email_link_visited_at=coalesce(email_link_visited_at,?::timestamptz),
        account_viewed_at=coalesce(account_viewed_at,?::timestamptz),
        last_result='delivered',claim_id=null,lease_until=null,
        updated_at=clock_timestamp()
      where seller_id=? and person_id=?`,
      [at, at, at, sellerId, current.person_id]
    )
    // Audit and clock share the same physical Foundation transaction. A
    // repeated Owner visit must not create a second deadline audit/outbox.
    if (locks[0].deadline_started_at === null) {
      const [deadlineAudit] = await this.persistAuditEventsWithOutbox_(
        [
          {
            actor_person_id: owner.actor.person_id,
            actor_type: owner.actor.actor_type,
            actor_id: owner.actor.actor_id,
            role_context: "owner",
            organization_id: orgId,
            action: "organization.store_platform_closing_deadline_started",
            module: DOGRUADRES_AUDIT_MODULE,
            resource: "store-platform-closing",
            target_id: sellerId,
            new_values: {
              basis: "owner_delivery",
              deadline_started_at: at,
              evidence: "authenticated_owner_link",
            },
            occurred_at: new Date(at),
          },
        ],
        context
      )
      if (!deadlineAudit?.id) throw new IdentityAccessDenied()
      await (context.transactionManager as { flush(): Promise<void> }).flush()
      const started = await db.execute(
        `update da_store_platform_closing
        set deadline_started_at=?::timestamptz,deadline_basis='owner_delivery',
          deadline_audit_event_id=?,updated_at=clock_timestamp()
        where seller_id=? and organization_id=? and deadline_started_at is null
        returning seller_id`,
        [at, deadlineAudit.id, sellerId, orgId]
      )
      if (started.length !== 1) throw new IdentityAccessDenied()
    }
    return {
      viewed: true,
      reason: String(locks[0].reason),
      deadline_started: true,
    }
  }
}
