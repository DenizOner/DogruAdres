import type { Context } from "@medusajs/framework/types"
import { IdentitySessions, securitySql, IdentityAccessDenied } from "../../../sessions/identity-session"
import { DOGRUADRES_AUDIT_MODULE, type FoundationAuditInput } from "../../../foundation-types"

export class StoreApplicationReviewOperations {
  constructor(
    private persistAuditEventsWithOutbox: (input: FoundationAuditInput[], sharedContext: Context) => Promise<any[]>
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.persistAuditEventsWithOutbox(input, sharedContext)
  }

  /** Auditable staff decision after Mercur has actually terminated a PENDING
   * Seller; store the reason privately, never in the derived public index.
   * Failure after the native step stays uncertain and is never auto-retried.
   */
  async personalRecordStoreApplicationRejection(
    token: string,
    target: { application_id: string; seller_id: string; reason: string },
    context: Context = {}
  ) {
    if (
      !/^daapp_[0-9a-f]{32}$/.test(target.application_id) ||
      !/^sel_[A-Za-z0-9_-]+$/.test(target.seller_id) ||
      typeof target.reason !== "string" ||
      target.reason.trim() !== target.reason ||
      target.reason.length < 10 ||
      target.reason.length > 500
    ) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(context.transactionManager)
    const staff = await new IdentitySessions(db).staff(token, "store.approve", "platform")
    if (!staff) return null
    const matching = await this.personalReviewableStoreApplications(token, target, context)
    if (!matching || matching.length !== 1) return null
    const prior = await db.execute(
      `select id from da_audit_event
      where organization_id=? and resource='store-application'
        and action='organization.store_application_rejected'
        and target_id=? and deleted_at is null limit 2`,
      [matching[0].organization_id, target.seller_id]
    )
    if (prior.length) return { status: "conflict" as const }
    const [audit] = await this.persistAuditEventsWithOutbox_(
      [
        {
          actor_person_id: staff.person_id,
          actor_type: staff.actor_type,
          actor_id: staff.actor_id,
          role_context: "platform_staff",
          organization_id: matching[0].organization_id,
          action: "organization.store_application_rejected",
          module: DOGRUADRES_AUDIT_MODULE,
          resource: "store-application",
          target_id: target.seller_id,
          new_values: {
            application_id: target.application_id,
            status: "terminated",
            reason: target.reason,
            staff_grant_id: staff.grant_id,
          },
          occurred_at: new Date(),
        },
      ],
      context
    )
    if (!audit?.id) throw new IdentityAccessDenied()
    const manager = context.transactionManager
    if (
      !manager ||
      typeof manager !== "object" ||
      !("flush" in manager) ||
      typeof manager.flush !== "function"
    ) {
      throw new Error("Foundation transaction unavailable")
    }
    await manager.flush()
    // A private, redacted Owner notification: the precise free-text reason
    // stays in native Seller and canonical audit, not the notification list.
    await db.execute(
      `insert into da_notification_receipt(id,person_id,audit_event_id)
      select 'danot_'||gen_random_uuid()::text,m.person_id,?
      from da_organization_membership m join da_person p on p.id=m.person_id
      where m.organization_id=? and m.role='owner' and m.protected_owner=true
        and m.status='active' and m.deleted_at is null
        and p.disabled_at is null and p.deleted_at is null
      on conflict(audit_event_id,person_id) do nothing`,
      [audit.id, matching[0].organization_id]
    )
    return { status: "rejected" as const, organization_id: matching[0].organization_id }
  }

  async personalReviewableStoreApplications(
    token: string,
    target?: { application_id: string; seller_id: string },
    context: Context = {},
    page = 0
  ) {
    if (!Number.isSafeInteger(page) || page < 0 || page > 1000) throw new IdentityAccessDenied()
    const db = securitySql(context.transactionManager)
    const staff = await new IdentitySessions(db).staff(token, "store.approve", "platform")
    if (!staff) return null
    const rows = await db.execute(
      `select a.id application_id,a.seller_id,
        a.organization_id,d.name organization_name,
        d.store_application_enabled
      from da_store_application a
      join da_organization d on d.id=a.organization_id
        and d.status='active' and d.deleted_at is null
      join da_organization_seller_ownership o on o.organization_id=a.organization_id
        and o.seller_id=a.seller_id and o.revoked_at is null
      join da_audit_event e on e.id=o.verification_audit_event_id
        and e.module='dogruadres-access'
        and e.action='organization.store_application_created'
        and e.resource='store-application'
        and e.actor_person_id=a.person_id
        and e.organization_id=a.organization_id
        and e.target_id=a.seller_id
        and e.new_values->>'application_id'=a.id and e.deleted_at is null
      where a.status='created' and a.seller_id is not null
        and exists(select 1 from da_audit_outbox x where
          x.source_audit_event_id=e.id and x.source_module='dogruadres-access'
          and x.deleted_at is null)
        ${target ? "and a.id=? and a.seller_id=?" : ""}
      -- Stable id tie-break and bounded pages expose older pending records.
      -- Exact-target POST stays independent of list page.
      order by a.created_at desc,a.id desc limit ${target ? 1 : 31} offset ${target ? 0 : page * 30}`,
      target ? [target.application_id, target.seller_id] : []
    )
    if (
      !Array.isArray(rows) ||
      rows.length > (target ? 1 : 31) ||
      rows.some(
        (r) =>
          typeof r.application_id !== "string" ||
          !/^daapp_[0-9a-f]{32}$/.test(r.application_id) ||
          typeof r.seller_id !== "string" ||
          !/^sel_[A-Za-z0-9_-]+$/.test(r.seller_id) ||
          typeof r.organization_id !== "string" ||
          !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(r.organization_id) ||
          typeof r.organization_name !== "string" ||
          typeof r.store_application_enabled !== "boolean"
      ) ||
      new Set(rows.map((r) => r.seller_id)).size !== rows.length
    ) {
      throw new IdentityAccessDenied()
    }
    return (target ? rows : rows.slice(0, 30)).map((r) => ({
      application_id: r.application_id as string,
      seller_id: r.seller_id as string,
      organization_id: r.organization_id as string,
      organization_name: r.organization_name as string,
      on_hold: r.store_application_enabled === false,
    }))
  }
}
