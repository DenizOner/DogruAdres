import { randomBytes } from "node:crypto"
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { retryDelaySeconds, type DeliveryErrorCode, type OutboxClaim } from "../dogruadres-audit-index/delivery-policy"
import {
  HrAuditEvent, HrAuditOutbox, HrCompensation, HrDepartment, HrDocument,
  HrDocumentVersion, HrEmployee, HrEmploymentPeriod, HrLeaveBalanceEntry,
  HrLeaveRequest, HrLeaveType, HrNotificationReceipt, HrTitle,
} from "./models"
import { HR_SOURCE } from "./constants"
import { projectHrAudit, type HrAction } from "./audit-envelope"
import {
  HrInputError, assertRange, computeLeaveBalanceMinutes, isRecord, leaveQuantity,
  optText, parseDateOnly, parseDateTime, rangesOverlap, reqEnum, reqInt, reqText,
  toDateValue, validateCompensationInput, validateSha256, validateSizeBytes,
} from "./validation"

/**
 * HR module service (product-owner approved scope, 2026-12-13).
 * Boundaries: employee cards link to the shared Rehber OrgContact and never
 * create Person/login/membership rows; User Management keeps membership and
 * permission-group ownership (DR-11 offboarding terminates the linked
 * membership through the route-supplied port inside the HR transaction —
 * see closePeriod; the membership lifecycle itself runs through UM).
 * Every mutation is adapter-authorized, org-scoped, and writes its audit
 * event + outbox in the same transaction (ADR-0006 pattern).
 */

export type VerifiedHrActor = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}

export type HrOperation =
  | "employees.read" | "employees.create" | "employees.update" | "employees.link"
  | "periods.manage" | "departments.manage" | "titles.manage"
  | "compensation.read" | "compensation.manage"
  | "leave.read" | "leave.create" | "leave.create.self" | "leave.decide"
  | "leave.balance" | "leave.config" | "documents.read" | "documents.manage"
  | "audit.read"

export const HR_OPERATION_ACTIONS: Record<HrOperation, string> = {
  "employees.read": "hr.employees.read",
  "employees.create": "hr.employees.create",
  "employees.update": "hr.employees.update",
  "employees.link": "hr.employees.update",
  "periods.manage": "hr.periods.manage",
  "departments.manage": "hr.departments.manage",
  "titles.manage": "hr.titles.manage",
  "compensation.read": "hr.compensation.read",
  "compensation.manage": "hr.compensation.manage",
  "leave.read": "hr.leave.read",
  "leave.create": "hr.leave.create",
  "leave.create.self": "hr.leave.create",
  "leave.decide": "hr.leave.decide",
  "leave.balance": "hr.leave.balance",
  "leave.config": "hr.config.manage",
  "documents.read": "hr.documents.read",
  "documents.manage": "hr.documents.manage",
  "audit.read": "hr.audit.read",
}

export type HrAuthorizationAdapter = (
  operation: HrOperation,
  organizationId: string,
  context?: Context,
) => Promise<VerifiedHrActor>

export type HrContactResolver = (
  organizationId: string,
  contactId: string,
  context?: Context,
) => Promise<boolean>

/** Retention data class for HR personnel documents (DR-09 class-based
 * retention, #827 HR-REM-04). Classification only: the #589 retention
 * engine does not exist yet, so NO automatic deletion/anonymisation runs
 * from this constant; archive/restore stays manual and audited. */
export const HR_DOCUMENT_RETENTION_CLASS = "hr-sensitive-personnel-documents"
export const HR_COMPENSATION_RETENTION_CLASS = "hr-sensitive-compensation"
export const HR_LEAVE_RETENTION_CLASS = "hr-leave-records"
export const HR_PERIOD_RETENTION_CLASS = "hr-employment-history"

/** Workplace Store link port (HR-REM-05): the route supplies a server-side
 * resolver proving the seller/store belongs to this Organization through
 * the canonical platform-approved ownership read. HR never trusts a
 * client-asserted store id. */
export type HrStoreResolver = (
  organizationId: string,
  sellerId: string,
  context?: Context,
) => Promise<boolean>

/** DR-11 offboarding port (Discussion #563): the route supplies a server-side
 * adapter that resolves the employee's canonical User Management membership
 * (exact person + organization) and terminates it through the canonical
 * changeMembership operation — inside the caller's transaction when the
 * context carries one. HR never writes membership rows itself and never
 * accepts a client-asserted membership id as authority. */
export type HrOffboardingPort = (input: {
  organizationId: string
  personId: string
  membershipId: string | null
  actor: VerifiedHrActor
  context: Context
}) => Promise<{ membershipId: string; alreadyRevoked: boolean }>

type SharedCtx = Context & { transactionManager?: any }

const HrBaseService = MedusaService({
  HrEmployee, HrEmploymentPeriod, HrDepartment, HrTitle, HrCompensation,
  HrLeaveType, HrLeaveRequest, HrLeaveBalanceEntry, HrDocument,
  HrDocumentVersion, HrAuditEvent, HrAuditOutbox, HrNotificationReceipt,
}) as unknown as { new (...args: any[]): any }

const ORG_RE = /^daorg_[A-Za-z0-9_-]{1,80}$/

export default class HrModuleService extends HrBaseService {
  // INT-05 boundary: generated CRUD is an internal persistence primitive of
  // adapter-guarded custom mutations only; routes never call it directly.

  private manager_(ctx: SharedCtx) {
    if (!ctx?.transactionManager) throw new Error("HR_TRANSACTION_REQUIRED")
    return ctx.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
  }

  private async authorize_(
    operation: HrOperation, organizationId: string,
    adapter: HrAuthorizationAdapter | undefined, ctx: SharedCtx,
  ): Promise<VerifiedHrActor> {
    if (typeof adapter !== "function") throw new Error("HR_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    if (!ORG_RE.test(organizationId)) throw new Error("HR_ACCESS_DENIED")
    let actor: VerifiedHrActor
    try {
      actor = await adapter(operation, organizationId, ctx)
    } catch {
      throw new Error("HR_ACCESS_DENIED")
    }
    if (!actor || actor.organizationId !== organizationId || !actor.personId || !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)) {
      throw new Error("HR_ACCESS_DENIED")
    }
    return actor
  }

  private async audit_(
    actor: VerifiedHrActor, action: HrAction, resource: string, targetId: string,
    changedFields: Record<string, unknown>, ctx: SharedCtx,
  ): Promise<any> {
    const audit = await this.createHrAuditEvents({
      module: HR_SOURCE,
      organization_id: actor.organizationId,
      actor_person_id: actor.personId,
      actor_type: actor.actorType,
      actor_id: actor.actorId,
      role_context: actor.role,
      action,
      resource,
      target_id: targetId,
      occurred_at: new Date(),
      changed_fields: changedFields,
    }, ctx)
    if (!audit?.id || audit.target_id !== targetId || audit.organization_id !== actor.organizationId) {
      throw new Error("HR_AUDIT_CARDINALITY")
    }
    const outbox = await this.createHrAuditOutboxes({
      source_audit_event_id: audit.id,
      source_module: HR_SOURCE,
      envelope_version: 1,
      envelope: projectHrAudit(audit),
      status: "pending",
    }, ctx)
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("HR_OUTBOX_CARDINALITY")
    }
    return audit
  }

  /** HR-REM-06 notification delivery, in-transaction with the audited
   * mutation: one HR-owned receipt per recipient (dedup-unique, retries
   * never duplicate) plus a daily-digest queue entry when the recipient's
   * organization_membership email preference is daily_digest (mirrors the
   * Foundation queueDigestIfEligible guard discipline; missing tables are
   * a no-op). Notification content is only the event action — never
   * amounts, reasons or document content. */
  private async notifyHr_(
    ctx: SharedCtx, organizationId: string, auditRow: any | null,
    eventAction: string, recipientPersonIds: string[], dedupBase: string,
  ): Promise<number> {
    const manager = this.manager_(ctx)
    const seen = new Set<string>()
    let inserted = 0
    for (const rawId of recipientPersonIds) {
      const personId = typeof rawId === "string" ? rawId : ""
      if (!/^daprs_[A-Za-z0-9_-]{1,80}$/.test(personId) || seen.has(personId)) continue
      seen.add(personId)
      const dedupKey = `${dedupBase}:${personId}`
      // INSERT ... ON CONFLICT is executed against real PG16 in
      // hr-module.pg16.test.ts.
      const insertedRows = await manager.execute(
        `insert into da_hr_notification_receipt
           (id, organization_id, person_id, hr_audit_event_id, event_action, dedup_key)
         values (?, ?, ?, ?, ?, ?)
         on conflict (dedup_key) do nothing returning id`,
        [`dahnt_${randomBytes(16).toString("hex")}`, organizationId, personId,
          auditRow?.id ?? null, eventAction, dedupKey],
      ) as any[]
      if (Array.isArray(insertedRows) && insertedRows.length === 1 && !!insertedRows[0]?.id) {
        inserted++
        // A caught PostgreSQL statement error still aborts its transaction.
        // Isolate this optional digest write so it can genuinely fail best-effort
        // without rolling back the audited HR mutation and its required receipt.
        await manager.execute("savepoint hr_rem06_digest_best_effort", [])
        try {
          const prefPresent = await manager.execute(
            `select to_regclass('public.da_person_notification_preference') is not null as present`, []) as any[]
          if (prefPresent.length === 1 && prefPresent[0]?.present === true) {
            const rows = await manager.execute(
              `select preferences from da_person_notification_preference where person_id = ?`, [personId]) as any[]
            const email = rows.length === 1 ? rows[0].preferences?.organization_membership?.email : undefined
            if (email === "daily_digest") {
              await manager.execute(
                `insert into da_notification_digest_queue
                   (id, person_id, organization_id, category, event_action, audit_event_id, summary_key)
                 values (?, ?, ?, 'organization_membership', ?, ?, ?)
                 on conflict (person_id, audit_event_id) do nothing`,
                [`dadig_${randomBytes(16).toString("hex")}`, personId, organizationId,
                  eventAction, auditRow?.id ?? dedupKey, `hr.${eventAction}`],
              )
            }
          }
          await manager.execute("release savepoint hr_rem06_digest_best_effort", [])
        } catch {
          await manager.execute("rollback to savepoint hr_rem06_digest_best_effort", [])
          await manager.execute("release savepoint hr_rem06_digest_best_effort", [])
        }
      }
    }
    return inserted
  }

  private async protectedOwnerIds_(organizationId: string, ctx: SharedCtx): Promise<string[]> {
    const manager = this.manager_(ctx)
    // Missing membership schema is a fail-safe no-owner capability state.
    const present = await manager.execute(
      `select to_regclass('public.da_organization_membership') is not null as present`, []) as any[]
    if (present.length !== 1 || present[0]?.present !== true) return []
    // Resolve only current, non-revoked protected Owners in this Organization.
    const rows = await manager.execute(
      `select person_id from da_organization_membership
        where organization_id = ? and role = 'owner' and protected_owner = true
          and status = 'active' and revoked_at is null and deleted_at is null`,
      [organizationId],
    ) as any[]
    return rows.map(r => String(r.person_id)).filter(id => /^daprs_[A-Za-z0-9_-]{1,80}$/.test(id))
  }

  private linkedPersonOf_(employee: any): string[] {
    return employee?.linked_person_id ? [String(employee.linked_person_id)] : []
  }

  private async lockEmployee_(organizationId: string, employeeId: string, ctx: SharedCtx): Promise<any> {
    const manager = this.manager_(ctx)
    await manager.execute(
      "SELECT id FROM da_hr_employee WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [employeeId, organizationId],
    )
    const rows = await this.listHrEmployees({ id: employeeId, organization_id: organizationId }, { take: 2 }, ctx)
    if (rows.length !== 1 || rows[0].deleted_at) throw new HrInputError("HR_EMPLOYEE_NOT_FOUND")
    return rows[0]
  }

  private async findOne_(list: (f: any, o: any, c: any) => Promise<any[]>, filter: any, ctx: SharedCtx): Promise<any | null> {
    const rows = await list(filter, { take: 2 }, ctx)
    return rows.length === 1 && !rows[0].deleted_at ? rows[0] : null
  }

  /** Pages a generated list until exhausted (no silent 500-row truncation
   * in overlap/balance computations), ordered deterministically by
   * (created_at, id) per inventory/rehber precedent. Bounded at 10000 rows
   * fail-closed; exactly 10000 rows succeeds via the final empty probe. */
  private async fetchAll_(list: (f: any, o: any, c: any) => Promise<any[]>, filter: any, ctx: SharedCtx): Promise<any[]> {
    const out: any[] = []
    for (let skip = 0; ; skip += 500) {
      const batch = await list(filter, { take: 500, skip, order: { created_at: "ASC", id: "ASC" } }, ctx)
      out.push(...batch)
      if (batch.length < 500) return out
      if (skip >= 10000) throw new Error("HR_LIST_TOO_LARGE")
    }
  }

  // ---------- Employees ----------

  @InjectTransactionManager()
  async createEmployee(
    organizationId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
    contactResolver?: HrContactResolver,
  ) {
    const actor = await this.authorize_("employees.create", organizationId, adapter, sharedContext)
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_EMPLOYEE")
    const orgContactId = reqText(input.org_contact_id, "HR_INVALID_ORG_CONTACT_ID", 128)
    const employeeNumber = reqText(input.employee_number, "HR_INVALID_EMPLOYEE_NUMBER", 64)
    const notes = optText(input.notes, "HR_INVALID_NOTES", 1000)
    const clientMutationId = optText(input.client_mutation_id, "HR_INVALID_CLIENT_MUTATION_ID", 128)

    if (clientMutationId) {
      const prior = await this.findOne_(this.listHrEmployees.bind(this),
        { organization_id: organizationId, client_mutation_id: clientMutationId }, sharedContext)
      if (prior) {
        // Idempotent replay only for the SAME payload; a reused mutation id
        // with different content is a conflict, never a silent alias.
        if (prior.org_contact_id !== orgContactId || prior.employee_number !== employeeNumber ||
          (prior.notes ?? null) !== notes) {
          throw new HrInputError("HR_CLIENT_MUTATION_CONFLICT")
        }
        return prior
      }
    }
    const dupNumber = await this.findOne_(this.listHrEmployees.bind(this),
      { organization_id: organizationId, employee_number: employeeNumber }, sharedContext)
    if (dupNumber) throw new HrInputError("HR_DUPLICATE_EMPLOYEE_NUMBER")
    const dupContact = await this.findOne_(this.listHrEmployees.bind(this),
      { organization_id: organizationId, org_contact_id: orgContactId }, sharedContext)
    if (dupContact) throw new HrInputError("HR_DUPLICATE_EMPLOYEE_FOR_CONTACT")
    // Contact-existence proof is mandatory (same fail-closed posture as the
    // authorization adapter): the route always supplies the Rehber resolver.
    if (typeof contactResolver !== "function") throw new Error("HR_CONTACT_RESOLVER_NOT_IMPLEMENTED")
    const contactOk = await contactResolver(organizationId, orgContactId, sharedContext)
    if (!contactOk) throw new HrInputError("HR_CONTACT_NOT_FOUND")
    // Deliberately NO Person/login/membership creation: accountless employees
    // are first-class (product-owner decision). Linking happens only via
    // linkEmployeePerson with a verified actor proof.
    const employee = await this.createHrEmployees({
      organization_id: organizationId,
      org_contact_id: orgContactId,
      employee_number: employeeNumber,
      status: "active",
      notes,
      client_mutation_id: clientMutationId,
      created_by_person_id: actor.personId,
      updated_by_person_id: actor.personId,
    }, sharedContext)
    await this.audit_(actor, "employee.created", "hr_employee", employee.id,
      { fields: ["org_contact_id", "employee_number"] }, sharedContext)
    return employee
  }

  @InjectTransactionManager()
  async linkEmployeePerson(
    organizationId: string, employeeId: string, personId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
    membershipId?: string | null,
  ) {
    const actor = await this.authorize_("employees.link", organizationId, adapter, sharedContext)
    // The route adapter proves the SESSION actor is the target person; the
    // service re-checks so an adapter bug cannot link someone else's account.
    if (actor.personId !== personId) throw new Error("HR_ACCESS_DENIED")
    // DR-11: the membership link is server-resolved by the route (verified
    // active membership of this same person in this organization); the
    // service only shape-checks it. A missing link stays resolvable at
    // close time through the offboarding port.
    let resolvedMembershipId: string | null = null
    if (membershipId !== undefined && membershipId !== null) {
      if (!/^daomem_[A-Za-z0-9_-]{1,80}$/.test(membershipId)) {
        throw new HrInputError("HR_INVALID_MEMBERSHIP_ID")
      }
      resolvedMembershipId = membershipId
    }
    const employee = await this.lockEmployee_(organizationId, employeeId, sharedContext)
    if (employee.linked_person_id && employee.linked_person_id !== personId) {
      throw new HrInputError("HR_EMPLOYEE_ALREADY_LINKED")
    }
    const otherCard = await this.findOne_(this.listHrEmployees.bind(this),
      { organization_id: organizationId, linked_person_id: personId }, sharedContext)
    if (otherCard && otherCard.id !== employee.id) {
      throw new HrInputError("HR_PERSON_ALREADY_LINKED")
    }
    const patch: Record<string, unknown> = {
      id: employee.id, linked_person_id: personId, updated_by_person_id: actor.personId,
    }
    // Same-person relink may refresh the membership link (e.g. after a fresh
    // invite created a new membership row); a revoked membership row is
    // never reactivated by HR — UM owns that lifecycle.
    if (resolvedMembershipId) patch.linked_membership_id = resolvedMembershipId
    const updated = await this.updateHrEmployees(patch, sharedContext)
    const linkAudit = await this.audit_(actor, "employee.person_linked", "hr_employee", employee.id,
      { fields: ["linked_person_id", ...(resolvedMembershipId ? ["linked_membership_id"] : [])] }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, linkAudit, "employee.person_linked", [personId], `audit:${linkAudit.id}`)
    return updated
  }

  /**
   * HR-REM-02 (#65/#253): directory projection + DB-level keyset pagination.
   * One read-only SQL query joins the HR-owned card to the canonical sources
   * (Rehber OrgContact company fields, live Person name/phone, the accepted
   * invitation email, and the effective membership alias/status) — HR writes
   * none of those tables. Linked + active employees prefer live Person data;
   * accountless employees use the company contact record; separated ("left")
   * employees use ONLY the company's last-known snapshot fields (no live
   * Person fallback in display or search) so later global Person edits never
   * rewrite — or remain searchable in — the former employer's view (#65).
   * Alias ownership is singular: Membership.company_alias when linked,
   * OrgContact.company_alias when accountless. Search covers only fields
   * this same employees.read gate may display (never IDs beyond cursor
   * mechanics, never compensation/document data).
   */
  @InjectTransactionManager()
  async listEmployees(
    organizationId: string,
    opts: { search?: string | null; cursor?: string | null; limit?: number } = {},
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    await this.authorize_("employees.read", organizationId, adapter, sharedContext)
    const limit = Math.min(Math.max(Math.floor(opts.limit ?? 50) || 50, 1), 100)
    const cursor = typeof opts.cursor === "string" && /^dahem_[A-Za-z0-9_-]{1,80}$/.test(opts.cursor) ? opts.cursor : ""
    const params: unknown[] = [organizationId, cursor, cursor]
    let where = "e.organization_id = ? and e.deleted_at is null and (? = '' or e.id > ?)"
    if (opts.search) {
      const pattern = `%${opts.search.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%`
      where += ` and (
        lower(btrim(e.employee_number)) like lower(?) escape '\\'
        or lower(btrim(coalesce(c.display_name,''))) like lower(?) escape '\\'
        or lower(btrim(coalesce(m.company_alias, fm.company_alias,''))) like lower(?) escape '\\'
        or lower(btrim(coalesce(c.company_alias,''))) like lower(?) escape '\\'
        or lower(btrim(coalesce(c.business_email,''))) like lower(?) escape '\\'
        or lower(btrim(coalesce(c.business_phone,''))) like lower(?) escape '\\'
        or (e.status <> 'left' and (
          lower(btrim(coalesce(p.display_name,''))) like lower(?) escape '\\'
          or lower(btrim(coalesce(inv.recipient_email,''))) like lower(?) escape '\\'
          or lower(btrim(coalesce(p.mobile_phone,''))) like lower(?) escape '\\'
        ))
      )`
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern)
    }
    params.push(limit + 1)
    const manager = this.manager_(sharedContext)
    const rows: any[] = await manager.execute(
      `SELECT e.id, e.org_contact_id, e.employee_number, e.status, e.linked_person_id,
         c.display_name AS contact_name, c.business_email, c.business_phone, c.company_alias AS contact_alias,
         p.display_name AS person_name,
         CASE WHEN p.mobile_phone ~ '^[+]{0,1}[0-9]{6,20}$' THEN p.mobile_phone ELSE NULL END AS person_phone,
         coalesce(m.status, fm.status) AS membership_status,
         coalesce(m.company_alias, fm.company_alias) AS membership_alias,
         inv.recipient_email AS invitation_email,
         dep.name AS department_name, tit.name AS title_name
       FROM da_hr_employee e
       LEFT JOIN da_org_contact c
         ON c.id = e.org_contact_id AND c.organization_id = e.organization_id AND c.deleted_at IS NULL
       LEFT JOIN da_person p
         ON p.id = e.linked_person_id AND p.disabled_at IS NULL AND p.deleted_at IS NULL
       LEFT JOIN da_organization_membership m
         ON m.id = e.linked_membership_id AND m.organization_id = e.organization_id AND m.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT mm.status, mm.company_alias FROM da_organization_membership mm
         WHERE m.id IS NULL AND e.linked_person_id IS NOT NULL
           AND mm.person_id = e.linked_person_id AND mm.organization_id = e.organization_id
           AND mm.deleted_at IS NULL
         ORDER BY mm.id LIMIT 1
       ) fm ON TRUE
       LEFT JOIN LATERAL (
         SELECT i.recipient_email FROM da_organization_invitation i
         WHERE i.organization_id = e.organization_id AND i.accepted_by_person_id = e.linked_person_id
           AND i.status = 'accepted' AND i.role = 'member' AND i.deleted_at IS NULL
         ORDER BY i.accepted_at DESC NULLS LAST, i.id DESC LIMIT 1
       ) inv ON TRUE
       LEFT JOIN LATERAL (
         SELECT per.department_id, per.title_id FROM da_hr_employment_period per
         WHERE per.employee_id = e.id AND per.organization_id = e.organization_id AND per.deleted_at IS NULL
         ORDER BY (per.end_date IS NULL) DESC, per.start_date DESC, per.id DESC LIMIT 1
       ) lp ON TRUE
       LEFT JOIN da_hr_department dep ON dep.id = lp.department_id AND dep.organization_id = e.organization_id AND dep.deleted_at IS NULL
       LEFT JOIN da_hr_title tit ON tit.id = lp.title_id AND tit.organization_id = e.organization_id AND tit.deleted_at IS NULL
       WHERE ${where}
       ORDER BY e.id LIMIT ?`,
      params,
    ) as any[]
    const cleanText = (v: unknown, max: number) =>
      typeof v === "string" && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null
    const pick = (max: number, ...vals: unknown[]) => {
      for (const v of vals) { const c = cleanText(v, max); if (c) return c }
      return null
    }
    const hasMore = rows.length > limit
    const employees = rows.slice(0, limit).map((r: any) => {
      const left = r.status === "left"
      const linked = r.linked_person_id != null
      return {
        id: r.id,
        org_contact_id: r.org_contact_id,
        employee_number: r.employee_number,
        status: r.status,
        has_account_link: linked,
        membership_status: typeof r.membership_status === "string" ? r.membership_status : null,
        display_name: left
          ? pick(160, r.contact_name)
          : pick(160, r.person_name, r.contact_name),
        company_alias: linked
          ? (left ? pick(80, r.contact_alias, r.membership_alias) : pick(80, r.membership_alias, r.contact_alias))
          : pick(80, r.contact_alias),
        email: left ? pick(254, r.business_email) : pick(254, r.invitation_email, r.business_email),
        phone: left ? pick(40, r.business_phone) : pick(40, r.person_phone, r.business_phone),
        department_name: cleanText(r.department_name, 160),
        title_name: cleanText(r.title_name, 160),
      }
    })
    return {
      employees,
      has_more: hasMore,
      next_cursor: hasMore && employees.length ? employees[employees.length - 1].id : null,
    }
  }

  private async periodsWithNames_(organizationId: string, employeeId: string, ctx: SharedCtx) {
    const periods: any[] = await this.fetchAll_(this.listHrEmploymentPeriods.bind(this), { organization_id: organizationId, employee_id: employeeId }, ctx)
    const live = periods.filter(p => !p.deleted_at)
    const names = new Map<string, string>()
    const deptIds = [...new Set(live.map(p => p.department_id).filter(Boolean))]
    const titleIds = [...new Set(live.map(p => p.title_id).filter(Boolean))]
    for (const id of deptIds) {
      const d = await this.findOne_(this.listHrDepartments.bind(this), { id, organization_id: organizationId }, ctx)
      if (d) names.set(id, d.name)
    }
    for (const id of titleIds) {
      const t = await this.findOne_(this.listHrTitles.bind(this), { id, organization_id: organizationId }, ctx)
      if (t) names.set(id, t.name)
    }
    return live.map(p => ({
      id: p.id, employee_id: p.employee_id,
      department_id: p.department_id ?? null, department_name: p.department_id ? names.get(p.department_id) ?? null : null,
      title_id: p.title_id ?? null, title_name: p.title_id ? names.get(p.title_id) ?? null : null,
      work_type: p.work_type ?? null, store_id: p.store_id ?? null,
      start_date: p.start_date, end_date: p.end_date ?? null, end_reason: p.end_reason ?? null,
      is_open: p.end_date == null,
      retention_class: HR_PERIOD_RETENTION_CLASS,
    }))
  }

  @InjectTransactionManager()
  async getEmployeeDetail(
    organizationId: string, employeeId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    await this.authorize_("employees.read", organizationId, adapter, sharedContext)
    const employee = await this.lockEmployee_(organizationId, employeeId, sharedContext)
    const periods = await this.periodsWithNames_(organizationId, employeeId, sharedContext)
    const detail: any = {
      id: employee.id, org_contact_id: employee.org_contact_id,
      linked_person_id: employee.linked_person_id ?? null,
      employee_number: employee.employee_number, status: employee.status,
      notes: employee.notes ?? null, periods,
      compensation: null, documents: null,
    }
    // Sensitive sections only with their own explicit permission; a denied
    // sensitive read omits the section instead of failing the whole detail.
    try {
      await this.authorize_("compensation.read", organizationId, adapter, sharedContext)
      const comp: any[] = await this.fetchAll_(this.listHrCompensations.bind(this), { organization_id: organizationId, employee_id: employeeId }, sharedContext)
      detail.compensation = comp.filter(c => !c.deleted_at).map(c => ({
        id: c.id, kind: c.kind, basis: c.basis ?? null, amount_minor: c.amount_minor, currency: c.currency,
        retention_class: HR_COMPENSATION_RETENTION_CLASS,
        effective_from: c.effective_from, effective_to: c.effective_to ?? null,
      }))
    } catch { detail.compensation = null }
    try {
      await this.authorize_("documents.read", organizationId, adapter, sharedContext)
      const docs: any[] = await this.fetchAll_(this.listHrDocuments.bind(this), { organization_id: organizationId, employee_id: employeeId }, sharedContext)
      const live = docs.filter(d => !d.deleted_at)
      const versionRows: any[] = live.length
        ? await this.fetchAll_(this.listHrDocumentVersions.bind(this), { organization_id: organizationId }, sharedContext)
        : []
      const versionsByDoc = new Map<string, any[]>()
      for (const v of versionRows) {
        if (v.deleted_at) continue
        const list = versionsByDoc.get(v.document_id) ?? []
        list.push(v)
        versionsByDoc.set(v.document_id, list)
      }
      detail.documents = live.map(d => ({
        id: d.id, category: d.category, title: d.title, status: d.status,
        valid_from: d.valid_from ?? null, valid_to: d.valid_to ?? null,
        current_version_number: d.current_version_number, employment_period_id: d.employment_period_id ?? null,
        retention_class: HR_DOCUMENT_RETENTION_CLASS,
        versions: (versionsByDoc.get(d.id) ?? [])
          .sort((a, b) => Number(a.version_number) - Number(b.version_number))
          .map(v => ({
            version_number: v.version_number, content_type: v.content_type ?? null,
            size_bytes: v.size_bytes ?? null, sha256: v.sha256 ?? null,
            scanned: v.scanned_clamav_identity != null,
            uploaded_by_person_id: v.uploaded_by_person_id,
          })),
      }))
    } catch { detail.documents = null }
    return detail
  }

  // ---------- Employment periods ----------

  @InjectTransactionManager()
  async openPeriod(
    organizationId: string, employeeId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
    storeResolver?: HrStoreResolver,
  ) {
    const actor = await this.authorize_("periods.manage", organizationId, adapter, sharedContext)
    const employee = await this.lockEmployee_(organizationId, employeeId, sharedContext)
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_PERIOD")
    const start = parseDateOnly(input.start_date, "HR_INVALID_START_DATE")
    const endRaw = input.end_date ?? null
    const end = endRaw === null ? null : parseDateOnly(endRaw, "HR_INVALID_END_DATE")
    assertRange(start, end)
    const departmentId = optText(input.department_id, "HR_INVALID_DEPARTMENT_ID", 128)
    const titleId = optText(input.title_id, "HR_INVALID_TITLE_ID", 128)
    const workType = optText(input.work_type, "HR_INVALID_WORK_TYPE", 80)
    const storeId = optText(input.store_id, "HR_INVALID_STORE_ID", 128)
    if (storeId !== null) {
      if (!/^sel_[A-Za-z0-9_-]{1,80}$/.test(storeId)) throw new HrInputError("HR_INVALID_STORE_ID")
      if (typeof storeResolver !== "function" ||
        !(await storeResolver(organizationId, storeId, sharedContext))) {
        throw new HrInputError("HR_STORE_NOT_OWNED")
      }
    }
    if (departmentId) {
      const d = await this.findOne_(this.listHrDepartments.bind(this), { id: departmentId, organization_id: organizationId }, sharedContext)
      if (!d || d.status !== "active") throw new HrInputError("HR_DEPARTMENT_NOT_FOUND")
    }
    if (titleId) {
      const t = await this.findOne_(this.listHrTitles.bind(this), { id: titleId, organization_id: organizationId }, sharedContext)
      if (!t || t.status !== "active") throw new HrInputError("HR_TITLE_NOT_FOUND")
    }
    const existing: any[] = await this.fetchAll_(this.listHrEmploymentPeriods.bind(this), { organization_id: organizationId, employee_id: employeeId }, sharedContext)
    for (const p of existing.filter(x => !x.deleted_at)) {
      if (rangesOverlap(start, end, toDateValue(new Date(p.start_date)), p.end_date ? toDateValue(new Date(p.end_date)) : null)) {
        throw new HrInputError("HR_PERIOD_OVERLAP")
      }
    }
    const period = await this.createHrEmploymentPeriods({
      organization_id: organizationId, employee_id: employeeId,
      department_id: departmentId, title_id: titleId, work_type: workType, store_id: storeId,
      start_date: start, end_date: end, end_reason: null,
      created_by_person_id: actor.personId, updated_by_person_id: actor.personId,
    }, sharedContext)
    if (employee.status !== "active") {
      await this.updateHrEmployees({ id: employee.id, status: "active", updated_by_person_id: actor.personId }, sharedContext)
    }
    const openAudit = await this.audit_(actor, "employment_period.opened", "hr_employment_period", period.id,
      { fields: ["start_date", "end_date", "department_id", "title_id", "work_type", "store_id"], employee_id: employeeId }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, openAudit, "employment_period.opened", this.linkedPersonOf_(employee), `audit:${openAudit.id}`)
    return period
  }

  @InjectTransactionManager()
  async closePeriod(
    organizationId: string, periodId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
    offboardingPort?: HrOffboardingPort,
  ) {
    const actor = await this.authorize_("periods.manage", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_employment_period WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [periodId, organizationId])
    const period = await this.findOne_(this.listHrEmploymentPeriods.bind(this), { id: periodId, organization_id: organizationId }, sharedContext)
    if (!period) throw new HrInputError("HR_PERIOD_NOT_FOUND")
    if (period.end_date != null) throw new HrInputError("HR_PERIOD_ALREADY_CLOSED")
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_CLOSE")
    const end = parseDateOnly(input.end_date, "HR_INVALID_END_DATE")
    const reason = optText(input.end_reason, "HR_INVALID_END_REASON", 500)
    assertRange(toDateValue(new Date(period.start_date)), end)
    // Serialize the last-open-period decision on the employee row: concurrent
    // closes of different periods cannot both skip or double-fire the
    // membership termination below.
    const employee = await this.lockEmployee_(organizationId, period.employee_id, sharedContext)
    const periods: any[] = await this.fetchAll_(this.listHrEmploymentPeriods.bind(this), { organization_id: organizationId, employee_id: employee.id }, sharedContext)
    const otherOpen = periods.some(p => !p.deleted_at && p.id !== period.id && p.end_date == null)
    // DR-11 (#563): closing the LAST open period of a linked employee
    // terminates exactly that person's membership in THIS organization via
    // User Management (route port, same transaction). Accountless employees
    // never touch memberships; a linked employee without the port fails
    // closed instead of silently claiming offboarding. A port failure
    // (e.g. protected-Owner safety workflow, missing UM permission) aborts
    // the close — the period stays open and no false success is reported.
    let termination = "not-linked"
    if (!otherOpen && employee.linked_person_id) {
      if (typeof offboardingPort !== "function") throw new Error("HR_OFFBOARDING_PORT_REQUIRED")
      let result: { membershipId: string; alreadyRevoked: boolean }
      try {
        result = await offboardingPort({
          organizationId,
          personId: employee.linked_person_id,
          membershipId: employee.linked_membership_id ?? null,
          actor,
          context: sharedContext,
        })
      } catch {
        throw new HrInputError("HR_OFFBOARDING_FAILED")
      }
      const storedMembershipId: string | null = employee.linked_membership_id ?? null
      if (storedMembershipId && result.membershipId !== storedMembershipId) {
        throw new HrInputError("HR_OFFBOARDING_MEMBERSHIP_MISMATCH")
      }
      termination = result.alreadyRevoked ? "already-revoked" : "completed"
    } else if (otherOpen) {
      termination = "other-open-periods"
    }
    const updated = await this.updateHrEmploymentPeriods(
      { id: period.id, end_date: end, end_reason: reason, updated_by_person_id: actor.personId }, sharedContext)
    if (!otherOpen && employee.status !== "left") {
      await this.updateHrEmployees({ id: employee.id, status: "left", updated_by_person_id: actor.personId }, sharedContext)
    }
    const closeAudit = await this.audit_(actor, "employment_period.closed", "hr_employment_period", period.id,
      { fields: ["end_date", "end_reason"], employee_id: employee.id, membership_termination: termination }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, closeAudit, "employment_period.closed", this.linkedPersonOf_(employee), `audit:${closeAudit.id}`)
    return updated
  }

  // ---------- Departments & titles (flat lists) ----------

  private async upsertNamedList_(
    kind: "department" | "title", organizationId: string, input: unknown,
    adapter: HrAuthorizationAdapter | undefined, ctx: SharedCtx,
  ) {
    const actor = await this.authorize_(kind === "department" ? "departments.manage" : "titles.manage", organizationId, adapter, ctx)
    if (!isRecord(input)) throw new HrInputError(kind === "department" ? "HR_INVALID_DEPARTMENT" : "HR_INVALID_TITLE")
    const name = reqText(input.name, kind === "department" ? "HR_INVALID_DEPARTMENT_NAME" : "HR_INVALID_TITLE_NAME", 120)
    const list = kind === "department" ? this.listHrDepartments.bind(this) : this.listHrTitles.bind(this)
    const create = kind === "department" ? this.createHrDepartments.bind(this) : this.createHrTitles.bind(this)
    const dup = await this.findOne_(list, { organization_id: organizationId, name }, ctx)
    if (dup) throw new HrInputError(kind === "department" ? "HR_DUPLICATE_DEPARTMENT" : "HR_DUPLICATE_TITLE")
    const row = await create({
      organization_id: organizationId, name, status: "active",
      created_by_person_id: actor.personId, updated_by_person_id: actor.personId,
    }, ctx)
    await this.audit_(actor, (kind === "department" ? "department.created" : "title.created") as HrAction,
      kind === "department" ? "hr_department" : "hr_title", row.id, { fields: ["name"] }, ctx)
    return row
  }

  private async archiveNamedList_(
    kind: "department" | "title", organizationId: string, idValue: string,
    adapter: HrAuthorizationAdapter | undefined, ctx: SharedCtx,
  ) {
    const actor = await this.authorize_(kind === "department" ? "departments.manage" : "titles.manage", organizationId, adapter, ctx)
    const list = kind === "department" ? this.listHrDepartments.bind(this) : this.listHrTitles.bind(this)
    const update = kind === "department" ? this.updateHrDepartments.bind(this) : this.updateHrTitles.bind(this)
    const row = await this.findOne_(list, { id: idValue, organization_id: organizationId }, ctx)
    if (!row) throw new HrInputError(kind === "department" ? "HR_DEPARTMENT_NOT_FOUND" : "HR_TITLE_NOT_FOUND")
    const updated = await update({ id: row.id, status: "archived", updated_by_person_id: actor.personId }, ctx)
    await this.audit_(actor, (kind === "department" ? "department.archived" : "title.archived") as HrAction,
      kind === "department" ? "hr_department" : "hr_title", row.id, { fields: ["status"] }, ctx)
    return updated
  }

  /** Safe rename: in-place name change with live-duplicate rejection.
   * Historical periods keep pointing at the same row and read the current
   * name (flat lists have no snapshot semantics). Audit: *.updated. */
  private async renameNamedList_(
    kind: "department" | "title", organizationId: string, input: unknown,
    adapter: HrAuthorizationAdapter | undefined, ctx: SharedCtx,
  ) {
    const actor = await this.authorize_(kind === "department" ? "departments.manage" : "titles.manage", organizationId, adapter, ctx)
    if (!isRecord(input)) throw new HrInputError(kind === "department" ? "HR_INVALID_DEPARTMENT" : "HR_INVALID_TITLE")
    const idValue = reqText(input.id, kind === "department" ? "HR_INVALID_DEPARTMENT_ID" : "HR_INVALID_TITLE_ID", 128)
    const name = reqText(input.name, kind === "department" ? "HR_INVALID_DEPARTMENT_NAME" : "HR_INVALID_TITLE_NAME", 120)
    const list = kind === "department" ? this.listHrDepartments.bind(this) : this.listHrTitles.bind(this)
    const update = kind === "department" ? this.updateHrDepartments.bind(this) : this.updateHrTitles.bind(this)
    const row = await this.findOne_(list, { id: idValue, organization_id: organizationId }, ctx)
    if (!row || row.deleted_at) throw new HrInputError(kind === "department" ? "HR_DEPARTMENT_NOT_FOUND" : "HR_TITLE_NOT_FOUND")
    const dup = await this.findOne_(list, { organization_id: organizationId, name }, ctx)
    if (dup && dup.id !== row.id) throw new HrInputError(kind === "department" ? "HR_DUPLICATE_DEPARTMENT" : "HR_DUPLICATE_TITLE")
    const updated = await update({ id: row.id, name, updated_by_person_id: actor.personId }, ctx)
    await this.audit_(actor, (kind === "department" ? "department.updated" : "title.updated") as HrAction,
      kind === "department" ? "hr_department" : "hr_title", row.id, { fields: ["name"] }, ctx)
    return updated
  }

  @InjectTransactionManager()
  async createDepartment(organizationId: string, input: unknown, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.upsertNamedList_("department", organizationId, input, adapter, ctx)
  }
  @InjectTransactionManager()
  async archiveDepartment(organizationId: string, idValue: string, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.archiveNamedList_("department", organizationId, idValue, adapter, ctx)
  }
  @InjectTransactionManager()
  async renameDepartment(organizationId: string, input: unknown, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.renameNamedList_("department", organizationId, input, adapter, ctx)
  }
  @InjectTransactionManager()
  async createTitle(organizationId: string, input: unknown, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.upsertNamedList_("title", organizationId, input, adapter, ctx)
  }
  @InjectTransactionManager()
  async renameTitle(organizationId: string, input: unknown, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.renameNamedList_("title", organizationId, input, adapter, ctx)
  }
  @InjectTransactionManager()
  async archiveTitle(organizationId: string, idValue: string, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    return this.archiveNamedList_("title", organizationId, idValue, adapter, ctx)
  }

  @InjectTransactionManager()
  async listDepartmentsAndTitles(organizationId: string, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    await this.authorize_("employees.read", organizationId, adapter, ctx)
    const departments: any[] = await this.fetchAll_(this.listHrDepartments.bind(this), { organization_id: organizationId }, ctx)
    const titles: any[] = await this.fetchAll_(this.listHrTitles.bind(this), { organization_id: organizationId }, ctx)
    return {
      departments: departments.filter(d => !d.deleted_at).map(d => ({ id: d.id, name: d.name, status: d.status })),
      titles: titles.filter(t => !t.deleted_at).map(t => ({ id: t.id, name: t.name, status: t.status })),
    }
  }

  // ---------- Compensation (sensitive; history only, never payroll) ----------

  // Semantics decision (recorded, tested): compensation/leave corrections
  // for an employee whose latest period is closed ("left") are intentionally
  // allowed — HR history corrections after exit are a legitimate retention
  // operation; no active-period gate is imposed. Forward-looking abuse is
  // bounded by overlap/exclusion rules and audit, not by status.
  @InjectTransactionManager()
  async createCompensation(
    organizationId: string, employeeId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("compensation.manage", organizationId, adapter, sharedContext)
    await this.lockEmployee_(organizationId, employeeId, sharedContext)
    const v = validateCompensationInput(input)
    const existing: any[] = await this.fetchAll_(this.listHrCompensations.bind(this), { organization_id: organizationId, employee_id: employeeId }, sharedContext)
    const live = existing.filter(c => !c.deleted_at && c.kind === v.kind)
    // Supersede open prior records of the same kind that start before the
    // new record: close them the day before the new effective_from (history
    // preserved, never overwritten). Only then check remaining overlaps —
    // a future-dated or back-dated record still conflicts and is rejected.
    for (const c of live.filter(x => x.effective_to == null && new Date(x.effective_from) < v.effective_from)) {
      const priorEnd = new Date(v.effective_from.getTime() - 86400000)
      await this.updateHrCompensations({ id: c.id, effective_to: priorEnd, updated_by_person_id: actor.personId }, sharedContext)
      c.effective_to = priorEnd
    }
    for (const c of live) {
      if (rangesOverlap(v.effective_from, v.effective_to, toDateValue(new Date(c.effective_from)), c.effective_to ? toDateValue(new Date(c.effective_to)) : null)) {
        throw new HrInputError("HR_COMPENSATION_OVERLAP")
      }
    }
    const row = await this.createHrCompensations({
      organization_id: organizationId, employee_id: employeeId, kind: v.kind, basis: v.basis,
      amount_minor: v.amount_minor, currency: v.currency,
      effective_from: v.effective_from, effective_to: v.effective_to,
      created_by_person_id: actor.personId, updated_by_person_id: actor.personId,
    }, sharedContext)
    // Audit carries NO amount: existence + kind + basis + currency range only.
    await this.audit_(actor, "compensation.created", "hr_compensation", row.id,
      { fields: ["kind", "basis", "currency", "effective_range"], kind: v.kind }, sharedContext)
    return row
  }

  // ---------- Leave ----------

  @InjectTransactionManager()
  async createLeaveType(organizationId: string, input: unknown, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    const actor = await this.authorize_("leave.config", organizationId, adapter, ctx)
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_LEAVE_TYPE")
    const name = reqText(input.name, "HR_INVALID_LEAVE_TYPE_NAME", 120)
    const unit = input.unit === undefined ? "days" : reqEnum(input.unit, ["days", "hours"] as const, "HR_INVALID_LEAVE_UNIT")
    const paid = input.paid === undefined ? true : input.paid === true
    if (input.paid !== undefined && typeof input.paid !== "boolean") throw new HrInputError("HR_INVALID_LEAVE_PAID")
    // Day conversion factor is an explicit company setting per type —
    // required for day types, forbidden for hour types (no silent default).
    let minutesPerDay: number | null = null
    if (unit === "days") {
      minutesPerDay = reqInt(input.minutes_per_day, "HR_INVALID_MINUTES_PER_DAY", { min: 1, max: 1440 })
    } else if (input.minutes_per_day !== undefined && input.minutes_per_day !== null) {
      throw new HrInputError("HR_INVALID_MINUTES_PER_DAY")
    }
    const dup = await this.findOne_(this.listHrLeaveTypes.bind(this), { organization_id: organizationId, name }, ctx)
    if (dup) throw new HrInputError("HR_DUPLICATE_LEAVE_TYPE")
    const row = await this.createHrLeaveTypes({
      organization_id: organizationId, name, unit, minutes_per_day: minutesPerDay, paid, active: true,
      created_by_person_id: actor.personId, updated_by_person_id: actor.personId,
    }, ctx)
    await this.audit_(actor, "leave_type.created", "hr_leave_type", row.id, { fields: ["name", "unit", "paid", "minutes_per_day"] }, ctx)
    return row
  }

  @InjectTransactionManager()
  async listLeaveTypes(organizationId: string, adapter?: HrAuthorizationAdapter, @MedusaContext() ctx: SharedCtx = {}) {
    await this.authorize_("leave.read", organizationId, adapter, ctx)
    const rows: any[] = await this.fetchAll_(this.listHrLeaveTypes.bind(this), { organization_id: organizationId }, ctx)
    return rows.filter(r => !r.deleted_at).map(r => ({ id: r.id, name: r.name, unit: r.unit, minutes_per_day: r.minutes_per_day == null ? null : Number(r.minutes_per_day), paid: r.paid, active: r.active }))
  }

  /** Creates a pending request. `selfPersonId` mode (self-service) requires
   * the actor to be the employee's verified linked person. */
  @InjectTransactionManager()
  async createLeaveRequest(
    organizationId: string, employeeId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
    selfPersonId?: string,
  ) {
    const actor = await this.authorize_(selfPersonId ? "leave.create.self" : "leave.create", organizationId, adapter, sharedContext)
    const employee = await this.lockEmployee_(organizationId, employeeId, sharedContext)
    if (selfPersonId && (actor.personId !== selfPersonId || employee.linked_person_id !== selfPersonId)) {
      throw new Error("HR_ACCESS_DENIED")
    }
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_LEAVE_REQUEST")
    const leaveTypeId = reqText(input.leave_type_id, "HR_INVALID_LEAVE_TYPE_ID", 128)
    const type = await this.findOne_(this.listHrLeaveTypes.bind(this), { id: leaveTypeId, organization_id: organizationId }, sharedContext)
    if (!type || type.active !== true) throw new HrInputError("HR_LEAVE_TYPE_NOT_FOUND")
    const startsAt = parseDateTime(input.starts_at, "HR_INVALID_STARTS_AT")
    const endsAt = parseDateTime(input.ends_at, "HR_INVALID_ENDS_AT")
    // The leave TYPE owns the unit: a mismatched client unit is rejected
    // rather than silently converting between day and hour balances.
    const typeUnit = type.unit === "hours" ? "hour" : "day"
    if (input.unit !== undefined && input.unit !== typeUnit) {
      throw new HrInputError("HR_INVALID_LEAVE_UNIT")
    }
    const unit = typeUnit
    const halfDay = input.half_day === undefined || input.half_day === null ? null
      : reqEnum(input.half_day, ["first", "second"] as const, "HR_INVALID_HALF_DAY")
    const minutesPerDay = unit === "day" ? (type.minutes_per_day == null ? null : Number(type.minutes_per_day)) : null
    const quantity = leaveQuantity({ startsAt, endsAt, unit, halfDay, minutes: typeof input.minutes === "number" ? input.minutes : undefined, minutesPerDay })
    const existingRequests: any[] = await this.fetchAll_(this.listHrLeaveRequests.bind(this),
      { organization_id: organizationId, employee_id: employeeId }, sharedContext)
    for (const r of existingRequests.filter(x => !x.deleted_at && (x.status === "pending" || x.status === "approved"))) {
      const rStart = new Date(r.starts_at), rEnd = new Date(r.ends_at)
      if (startsAt <= rEnd && rStart <= endsAt) throw new HrInputError("HR_LEAVE_OVERLAP")
    }
    const row = await this.createHrLeaveRequests({
      organization_id: organizationId, employee_id: employeeId, leave_type_id: leaveTypeId,
      starts_at: startsAt, ends_at: endsAt, unit: quantity.unit, quantity_minutes: quantity.minutes,
      minutes_per_day_snapshot: unit === "day" ? minutesPerDay : null,
      reason: optText(input.reason, "HR_INVALID_LEAVE_REASON", 1000),
      status: "pending", created_by_person_id: actor.personId,
    }, sharedContext)
    const reqAudit = await this.audit_(actor, "leave.requested", "hr_leave_request", row.id,
      { fields: ["leave_type_id", "starts_at", "ends_at", "quantity_minutes"], employee_id: employeeId }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, reqAudit, "leave.requested",
      [...this.linkedPersonOf_(employee), ...(await this.protectedOwnerIds_(organizationId, sharedContext))],
      `audit:${reqAudit.id}`)
    return row
  }

  private async balanceMinutes_(organizationId: string, employeeId: string, leaveTypeId: string, ctx: SharedCtx): Promise<number> {
    const rows: any[] = await this.fetchAll_(this.listHrLeaveBalanceEntries.bind(this),
      { organization_id: organizationId, employee_id: employeeId, leave_type_id: leaveTypeId }, ctx)
    return computeLeaveBalanceMinutes(rows.filter(r => !r.deleted_at))
  }

  @InjectTransactionManager()
  async decideLeave(
    organizationId: string, requestId: string, decision: "approve" | "reject", reason: string | null,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("leave.decide", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_leave_request WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [requestId, organizationId])
    const request = await this.findOne_(this.listHrLeaveRequests.bind(this), { id: requestId, organization_id: organizationId }, sharedContext)
    if (!request) throw new HrInputError("HR_LEAVE_REQUEST_NOT_FOUND")
    if (request.status !== "pending") throw new HrInputError("HR_LEAVE_ALREADY_DECIDED")
    // Serialize balance reads/writes on the employee row: concurrent approvals
    // of DIFFERENT requests must not both pass the balance check (READ
    // COMMITTED would otherwise let both commit and overdraw the ledger).
    const employee = await this.lockEmployee_(organizationId, request.employee_id, sharedContext)
    if (employee.linked_person_id && employee.linked_person_id === actor.personId) {
      throw new Error("HR_ACCESS_DENIED") // no self-approval
    }
    if (decision === "approve") {
      const balance = await this.balanceMinutes_(organizationId, request.employee_id, request.leave_type_id, sharedContext)
      if (balance - Number(request.quantity_minutes) < 0) throw new HrInputError("HR_LEAVE_INSUFFICIENT_BALANCE")
      await this.createHrLeaveBalanceEntries({
        organization_id: organizationId, employee_id: request.employee_id, leave_type_id: request.leave_type_id,
        kind: "use", amount_minutes: -Number(request.quantity_minutes),
        source_request_id: request.id, reason: null, created_by_person_id: actor.personId,
      }, sharedContext)
    }
    const updated = await this.updateHrLeaveRequests({
      id: request.id, status: decision === "approve" ? "approved" : "rejected",
      decided_by_person_id: actor.personId, decided_at: new Date(),
      decision_reason: reason ? reason.slice(0, 1000) : null,
    }, sharedContext)
    const decideAction = decision === "approve" ? "leave.approved" : "leave.rejected"
    const decideAudit = await this.audit_(actor, decideAction,
      "hr_leave_request", request.id, { fields: ["status"], employee_id: request.employee_id }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, decideAudit, decideAction,
      this.linkedPersonOf_(employee), `audit:${decideAudit.id}`)
    return updated
  }

  @InjectTransactionManager()
  async cancelLeave(
    organizationId: string, requestId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("leave.decide", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_leave_request WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [requestId, organizationId])
    const request = await this.findOne_(this.listHrLeaveRequests.bind(this), { id: requestId, organization_id: organizationId }, sharedContext)
    if (!request) throw new HrInputError("HR_LEAVE_REQUEST_NOT_FOUND")
    if (request.status === "cancelled" || request.status === "rejected") throw new HrInputError("HR_LEAVE_NOT_CANCELLABLE")
    const employee = await this.lockEmployee_(organizationId, request.employee_id, sharedContext)
    if (employee.linked_person_id && employee.linked_person_id === actor.personId) {
      throw new Error("HR_ACCESS_DENIED") // no self-cancel (symmetric with decide)
    }
    if (request.status === "approved") {
      const existingUse: any[] = await this.listHrLeaveBalanceEntries(
        { organization_id: organizationId, source_request_id: request.id, kind: "use" }, { take: 2 }, sharedContext)
      if (existingUse.some(r => !r.deleted_at)) {
        const existingReversal: any[] = await this.listHrLeaveBalanceEntries(
          { organization_id: organizationId, source_request_id: request.id, kind: "reversal" }, { take: 2 }, sharedContext)
        if (!existingReversal.some(r => !r.deleted_at)) {
          await this.createHrLeaveBalanceEntries({
            organization_id: organizationId, employee_id: request.employee_id, leave_type_id: request.leave_type_id,
            kind: "reversal", amount_minutes: Number(request.quantity_minutes),
            source_request_id: request.id, reason: "cancelled approved leave", created_by_person_id: actor.personId,
          }, sharedContext)
        }
      }
    }
    const updated = await this.updateHrLeaveRequests({ id: request.id, status: "cancelled" }, sharedContext)
    const cancelAudit = await this.audit_(actor, "leave.cancelled", "hr_leave_request", request.id,
      { fields: ["status"], employee_id: request.employee_id }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, cancelAudit, "leave.cancelled",
      this.linkedPersonOf_(employee), `audit:${cancelAudit.id}`)
    return updated
  }

  @InjectTransactionManager()
  async adjustLeaveBalance(
    organizationId: string, employeeId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("leave.balance", organizationId, adapter, sharedContext)
    await this.lockEmployee_(organizationId, employeeId, sharedContext)
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_BALANCE_ADJUSTMENT")
    const leaveTypeId = reqText(input.leave_type_id, "HR_INVALID_LEAVE_TYPE_ID", 128)
    const kind = reqEnum(input.kind, ["grant", "adjustment"] as const, "HR_INVALID_BALANCE_KIND")
    const amount = reqInt(input.amount_minutes, "HR_INVALID_BALANCE_AMOUNT", { min: -999999, max: 999999 })
    if (amount === 0) throw new HrInputError("HR_INVALID_BALANCE_AMOUNT")
    if (kind === "grant" && amount < 0) throw new HrInputError("HR_INVALID_BALANCE_AMOUNT")
    const reason = reqText(input.reason, "HR_INVALID_BALANCE_REASON", 1000)
    const type = await this.findOne_(this.listHrLeaveTypes.bind(this), { id: leaveTypeId, organization_id: organizationId }, sharedContext)
    if (!type || type.active !== true) throw new HrInputError("HR_LEAVE_TYPE_NOT_FOUND")
    const row = await this.createHrLeaveBalanceEntries({
      organization_id: organizationId, employee_id: employeeId, leave_type_id: leaveTypeId,
      kind, amount_minutes: amount, source_request_id: null, reason,
      created_by_person_id: actor.personId,
    }, sharedContext)
    await this.audit_(actor, "leave.balance_adjusted", "hr_leave_balance_entry", row.id,
      { fields: ["kind", "amount_minutes"], employee_id: employeeId }, sharedContext)
    return row
  }

  @InjectTransactionManager()
  async getLeaveOverview(
    organizationId: string, employeeId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    await this.authorize_("leave.read", organizationId, adapter, sharedContext)
    await this.lockEmployee_(organizationId, employeeId, sharedContext)
    const types: any[] = await this.fetchAll_(this.listHrLeaveTypes.bind(this), { organization_id: organizationId }, sharedContext)
    const requests: any[] = await this.fetchAll_(this.listHrLeaveRequests.bind(this), { organization_id: organizationId, employee_id: employeeId }, sharedContext)
    const balances: any[] = []
    for (const t of types.filter(x => !x.deleted_at)) {
      balances.push({
        leave_type_id: t.id, leave_type_name: t.name,
        unit: t.unit === "hours" ? "hour" : "day",
        minutes_per_day: t.minutes_per_day == null ? null : Number(t.minutes_per_day),
        balance_minutes: await this.balanceMinutes_(organizationId, employeeId, t.id, sharedContext),
      })
    }
    return {
      balances,
      requests: requests.filter(r => !r.deleted_at).map(r => ({
        id: r.id, leave_type_id: r.leave_type_id, starts_at: r.starts_at, ends_at: r.ends_at,
        unit: r.unit, quantity_minutes: r.quantity_minutes, status: r.status,
        decided_by_person_id: r.decided_by_person_id ?? null, decided_at: r.decided_at ?? null,
      })),
    }
  }

  // ---------- Documents (metadata + versions; no bulk export anywhere) ----------

  /** HR-REM-04: route-prepared upload metadata (server-computed from the
   * actual bytes). Legacy partial metadata (no scan identity) remains
   * storable for internal flows but is never downloadable. A scanned
   * version must be complete: private-store UUID key, allowlisted content
   * type, original size + SHA-256, compression mode and stored length —
   * exactly the record shape the private store restore requires. */
  private validateFileMeta(input: Record<string, unknown>) {
    const storageKey = optText(input.storage_key, "HR_INVALID_STORAGE_KEY", 500)
    const scannedIdentity = optText(input.scanned_clamav_identity, "HR_INVALID_SCAN_IDENTITY", 120)
    const compression = optText(input.compression, "HR_INVALID_COMPRESSION", 16)
    const contentType = optText(input.content_type, "HR_INVALID_CONTENT_TYPE", 120)
    const sizeBytes = validateSizeBytes(input.size_bytes)
    const sha256 = validateSha256(input.sha256)
    let storedByteLength: number | null = null
    if (input.stored_byte_length !== undefined && input.stored_byte_length !== null) {
      storedByteLength = validateSizeBytes(input.stored_byte_length)
      if (storedByteLength === null || storedByteLength < 1 || storedByteLength > 10485760) {
        throw new HrInputError("HR_INVALID_STORED_BYTE_LENGTH")
      }
    }
    if (scannedIdentity !== null) {
      if (!/^[A-Za-z0-9_.+-]{1,40}\/[1-9][0-9]*\/[0-9]{13}$/.test(scannedIdentity)) {
        throw new HrInputError("HR_INVALID_SCAN_IDENTITY")
      }
      if (!storageKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(storageKey) ||
        !contentType || !["application/pdf", "image/jpeg", "image/png"].includes(contentType) ||
        sizeBytes === null || sizeBytes < 8 || sizeBytes > 10485760 ||
        !sha256 || !compression || !["gzip", "none"].includes(compression) || storedByteLength === null) {
        throw new HrInputError("HR_INVALID_SCANNED_UPLOAD")
      }
    } else if (storageKey !== null && (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(storageKey) || storageKey.includes(".."))) {
      throw new HrInputError("HR_INVALID_STORAGE_KEY")
    }
    return {
      storage_key: storageKey,
      content_type: contentType,
      size_bytes: sizeBytes,
      sha256,
      scanned_clamav_identity: scannedIdentity,
      compression,
      stored_byte_length: storedByteLength,
    }
  }

  @InjectTransactionManager()
  async createDocument(
    organizationId: string, employeeId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("documents.manage", organizationId, adapter, sharedContext)
    await this.lockEmployee_(organizationId, employeeId, sharedContext)
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_DOCUMENT")
    const title = reqText(input.title, "HR_INVALID_DOCUMENT_TITLE", 200)
    const category = input.category === undefined ? "other"
      : reqEnum(input.category, ["contract", "certificate", "policy_ack", "other"] as const, "HR_INVALID_DOCUMENT_CATEGORY")
    const periodId = optText(input.employment_period_id, "HR_INVALID_PERIOD_ID", 128)
    if (periodId) {
      const p = await this.findOne_(this.listHrEmploymentPeriods.bind(this), { id: periodId, organization_id: organizationId, employee_id: employeeId }, sharedContext)
      if (!p) throw new HrInputError("HR_PERIOD_NOT_FOUND")
    }
    const validFromRaw = input.valid_from ?? null
    const validToRaw = input.valid_to ?? null
    const validFrom = validFromRaw === null ? null : parseDateOnly(validFromRaw, "HR_INVALID_VALID_FROM")
    const validTo = validToRaw === null ? null : parseDateOnly(validToRaw, "HR_INVALID_VALID_TO")
    if (validFrom && validTo && validTo < validFrom) throw new HrInputError("HR_INVALID_VALIDITY_RANGE")
    const meta = this.validateFileMeta(input)
    const doc = await this.createHrDocuments({
      organization_id: organizationId, employee_id: employeeId, employment_period_id: periodId,
      category, title, valid_from: validFrom, valid_to: validTo,
      status: "active", current_version_number: 1,
      created_by_person_id: actor.personId, updated_by_person_id: actor.personId,
    }, sharedContext)
    await this.createHrDocumentVersions({
      organization_id: organizationId, document_id: doc.id, version_number: 1,
      storage_key: meta.storage_key, content_type: meta.content_type,
      size_bytes: meta.size_bytes, sha256: meta.sha256,
      scanned_clamav_identity: meta.scanned_clamav_identity,
      compression: meta.compression, stored_byte_length: meta.stored_byte_length,
      uploaded_by_person_id: actor.personId,
    }, sharedContext)
    const docAudit = await this.audit_(actor, "document.created", "hr_document", doc.id,
      { fields: ["category", "title", "version_number", "valid_from", "valid_to"], employee_id: employeeId }, sharedContext)
    const docEmployee = await this.findOne_(this.listHrEmployees.bind(this), { id: employeeId, organization_id: organizationId }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, docAudit, "document.created",
      this.linkedPersonOf_(docEmployee), `audit:${docAudit.id}`)
    return doc
  }

  @InjectTransactionManager()
  async addDocumentVersion(
    organizationId: string, documentId: string, input: unknown,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("documents.manage", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_document WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [documentId, organizationId])
    const doc = await this.findOne_(this.listHrDocuments.bind(this), { id: documentId, organization_id: organizationId }, sharedContext)
    if (!doc || doc.status !== "active") throw new HrInputError("HR_DOCUMENT_NOT_FOUND")
    if (!isRecord(input)) throw new HrInputError("HR_INVALID_DOCUMENT_VERSION")
    const meta = this.validateFileMeta(input)
    const next = Number(doc.current_version_number ?? 0) + 1
    const version = await this.createHrDocumentVersions({
      organization_id: organizationId, document_id: doc.id, version_number: next,
      storage_key: meta.storage_key, content_type: meta.content_type,
      size_bytes: meta.size_bytes, sha256: meta.sha256,
      scanned_clamav_identity: meta.scanned_clamav_identity,
      compression: meta.compression, stored_byte_length: meta.stored_byte_length,
      uploaded_by_person_id: actor.personId,
    }, sharedContext)
    await this.updateHrDocuments({ id: doc.id, current_version_number: next, updated_by_person_id: actor.personId }, sharedContext)
    const versionAudit = await this.audit_(actor, "document.version_added", "hr_document", doc.id,
      { fields: ["version_number"], employee_id: doc.employee_id }, sharedContext)
    const versionEmployee = await this.findOne_(this.listHrEmployees.bind(this), { id: doc.employee_id, organization_id: organizationId }, sharedContext)
    await this.notifyHr_(sharedContext, organizationId, versionAudit, "document.version_added",
      this.linkedPersonOf_(versionEmployee), `audit:${versionAudit.id}`)
    return version
  }

  @InjectTransactionManager()
  async archiveDocument(
    organizationId: string, documentId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("documents.manage", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_document WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [documentId, organizationId])
    const doc = await this.findOne_(this.listHrDocuments.bind(this), { id: documentId, organization_id: organizationId }, sharedContext)
    if (!doc) throw new HrInputError("HR_DOCUMENT_NOT_FOUND")
    if (doc.status === "archived") return doc // idempotent: no duplicate audit
    const updated = await this.updateHrDocuments(
      { id: doc.id, status: "archived", updated_by_person_id: actor.personId }, sharedContext)
    await this.audit_(actor, "document.archived", "hr_document", doc.id,
      { fields: ["status"], employee_id: doc.employee_id }, sharedContext)
    return updated
  }

  /**
   * Retention lifecycle (#589 pending platform engine; durations are a
   * recorded configuration requirement, never invented here): archived HR
   * documents can be restored to active. Authorization is decided FRESH on
   * every call — restore never resurrects a revoked grant, and version
   * history is append-only across archive/restore cycles.
   */
  @InjectTransactionManager()
  async restoreDocument(
    organizationId: string, documentId: string,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    const actor = await this.authorize_("documents.manage", organizationId, adapter, sharedContext)
    const manager = this.manager_(sharedContext)
    await manager.execute(
      "SELECT id FROM da_hr_document WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [documentId, organizationId])
    const doc = await this.findOne_(this.listHrDocuments.bind(this), { id: documentId, organization_id: organizationId }, sharedContext)
    if (!doc) throw new HrInputError("HR_DOCUMENT_NOT_FOUND")
    if (doc.status === "active") return doc // idempotent: no duplicate audit
    const updated = await this.updateHrDocuments(
      { id: doc.id, status: "active", updated_by_person_id: actor.personId }, sharedContext)
    await this.audit_(actor, "document.restored", "hr_document", doc.id,
      { fields: ["status"], employee_id: doc.employee_id }, sharedContext)
    return updated
  }

  /**
   * HR-REM-04 download authorization record: fresh documents.read decision,
   * org-scoped document+version resolution, and ONLY scanned private-store
   * versions are content-readable (legacy metadata-only rows fail closed).
   * Returns the private-store record shape; the route reads bytes through
   * the platform store and re-verifies SHA-256 before serving. Archived
   * documents stay readable by documents.read holders (archive is a
   * retention hold, not a secrecy state); revocation of the permission
   * itself ends access on the very next request.
   */
  @InjectTransactionManager()
  async getDocumentContent(
    organizationId: string, documentId: string, versionNumber: number | null,
    adapter?: HrAuthorizationAdapter,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    await this.authorize_("documents.read", organizationId, adapter, sharedContext)
    const doc = await this.findOne_(this.listHrDocuments.bind(this), { id: documentId, organization_id: organizationId }, sharedContext)
    if (!doc || doc.deleted_at) throw new HrInputError("HR_DOCUMENT_NOT_FOUND")
    const allVersions: any[] = await this.fetchAll_(this.listHrDocumentVersions.bind(this),
      { organization_id: organizationId, document_id: doc.id }, sharedContext)
    const live = allVersions.filter(v => !v.deleted_at)
    const version = versionNumber === null
      ? live.find(v => Number(v.version_number) === Number(doc.current_version_number))
      : live.find(v => Number(v.version_number) === versionNumber)
    if (!version) throw new HrInputError("HR_DOCUMENT_VERSION_NOT_FOUND")
    const ext = version.content_type === "application/pdf" ? "pdf"
      : version.content_type === "image/jpeg" ? "jpg"
      : version.content_type === "image/png" ? "png" : null
    if (!ext || !version.scanned_clamav_identity || !version.storage_key ||
      !version.compression || version.stored_byte_length == null || !version.sha256) {
      throw new HrInputError("HR_DOCUMENT_CONTENT_UNAVAILABLE")
    }
    return {
      document_id: doc.id,
      employee_id: doc.employee_id,
      title: doc.title,
      version_number: Number(version.version_number),
      record: {
        storageKey: version.storage_key,
        internalName: `${version.storage_key}.${ext}`,
        mimeType: version.content_type,
        compression: version.compression,
        originalByteLength: Number(version.size_bytes),
        originalSha256: version.sha256,
        storedByteLength: Number(version.stored_byte_length),
      },
    }
  }

  /** HR-REM-06 expiry warnings: active documents whose validity ends
   * within the next 30 days notify the linked employee (when account
   * linked) and the organization's protected Owners. Deduped per
   * (document, valid_to date, recipient) so daily job runs are idempotent
   * and no audit event is fabricated. System/job entry — no actor. */
  @InjectTransactionManager()
  async queueDocumentExpiryNotifications(
    now: Date | undefined,
    @MedusaContext() sharedContext: SharedCtx,
  ): Promise<{ queued: number }> {
    // The Medusa transaction decorator injects the required context. Keep
    // optional scheduling time normalization in executable method code so
    // the default path is testable without fabricating an undefined context.
    const effectiveNow = now ?? new Date()
    const manager = this.manager_(sharedContext)
    const fromIso = effectiveNow.toISOString()
    const toIso = new Date(effectiveNow.getTime() + 30 * 86400000).toISOString()
    // Keyset pagination on (valid_to, id) so documents beyond the first 500
    // are never starved by a capped scan. Each page processes up to 500
    // eligible documents; the loop continues until no more rows match.
    let lastValidTo: string | null = null
    let lastId: string | null = null
    let queued = 0
    for (;;) {
      const docs = await manager.execute(
        `select d.id, d.organization_id, d.employee_id, d.valid_to
           from da_hr_document d
          where d.status = 'active' and d.deleted_at is null
            and d.valid_to is not null and d.valid_to > ? and d.valid_to <= ?
            ${lastValidTo !== null
              ? `and (d.valid_to > ? or (d.valid_to = ? and d.id > ?))`
              : ``}
         order by d.valid_to, d.id limit 501`,
        lastValidTo !== null
          ? [fromIso, toIso, lastValidTo, lastValidTo, lastId]
          : [fromIso, toIso],
      ) as any[]
      // 501st row signals more pages; only process the first 500.
      const page = docs.slice(0, 500)
      if (page.length === 0) break
      for (const doc of page) {
        const employee = await this.findOne_(this.listHrEmployees.bind(this),
          { id: doc.employee_id, organization_id: doc.organization_id }, sharedContext)
        // Medusa/PostgreSQL may hydrate timestamptz as Date. Normalize
        // both Date and ISO-string values to one UTC day key; String(Date)
        // loses the year (e.g. "Mon Dec 21") and can collide across years.
        const validToDate = (doc.valid_to instanceof Date
          ? doc.valid_to
          : new Date(String(doc.valid_to))).toISOString().slice(0, 10)
        queued += await this.notifyHr_(sharedContext, doc.organization_id, null, "document.expiring",
          [...this.linkedPersonOf_(employee), ...(await this.protectedOwnerIds_(doc.organization_id, sharedContext))],
          `expiry:${doc.id}:${validToDate}`)
      }
      if (docs.length <= 500) break
      const last = page[page.length - 1]
      lastValidTo = last.valid_to
      lastId = last.id
    }
    return { queued }
  }

  // ---------- Self-service (verified linked person only) ----------

  @InjectTransactionManager()
  async getSelfService(
    organizationId: string, actor: VerifiedHrActor | undefined,
    @MedusaContext() sharedContext: SharedCtx = {},
  ) {
    // The route must pass the verified ACTIVE-membership actor for this org
    // (personalVerifiedHrMembership); a bare personId is never trusted —
    // a revoked member keeps a valid session via another org but must lose
    // self-service access to this org immediately.
    if (!actor || actor.organizationId !== organizationId || !/^daprs_[A-Za-z0-9_-]+$/.test(actor.personId) ||
      !actor.actorId || !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)) {
      throw new Error("HR_ACCESS_DENIED")
    }
    const personId = actor.personId
    const employee = await this.findOne_(this.listHrEmployees.bind(this),
      { organization_id: organizationId, linked_person_id: personId }, sharedContext)
    if (!employee) throw new HrInputError("HR_EMPLOYEE_NOT_FOUND")
    const periods = await this.periodsWithNames_(organizationId, employee.id, sharedContext)
    // DR-11 defense in depth (route already proves active membership): a
    // separated employee loses self-service even if a stale membership row
    // survived elsewhere. Separated = HR status "left", or recorded periods
    // with none open. An employee linked before any period exists keeps
    // access (no employment relation recorded yet to contradict it).
    if (employee.status === "left" || (periods.length > 0 && !periods.some((p: any) => p.is_open))) {
      throw new Error("HR_ACCESS_DENIED")
    }
    const types: any[] = await this.fetchAll_(this.listHrLeaveTypes.bind(this), { organization_id: organizationId }, sharedContext)
    const requests: any[] = await this.fetchAll_(this.listHrLeaveRequests.bind(this), { organization_id: organizationId, employee_id: employee.id }, sharedContext)
    const balances: any[] = []
    for (const t of types.filter(x => !x.deleted_at)) {
      balances.push({
        leave_type_id: t.id, leave_type_name: t.name,
        unit: t.unit === "hours" ? "hour" : "day",
        minutes_per_day: t.minutes_per_day ?? null,
        balance_minutes: await this.balanceMinutes_(organizationId, employee.id, t.id, sharedContext),
        retention_class: HR_LEAVE_RETENTION_CLASS,
      })
    }
    return {
      employee: {
        id: employee.id, employee_number: employee.employee_number, status: employee.status,
        periods,
      },
      // No compensation and no documents in self-service: sensitive reads
      // require their own explicit HR permissions (least privilege).
      leave: {
        balances,
        types: types.filter(x => !x.deleted_at && x.active === true).map(t => ({
          id: t.id, name: t.name, unit: t.unit === "hours" ? "hour" : "day",
          minutes_per_day: t.minutes_per_day == null ? null : Number(t.minutes_per_day), paid: t.paid,
        })),
        requests: requests.filter(r => !r.deleted_at).map(r => ({
          id: r.id, leave_type_id: r.leave_type_id, starts_at: r.starts_at, ends_at: r.ends_at,
          unit: r.unit, quantity_minutes: r.quantity_minutes,
          minutes_per_day_snapshot: r.minutes_per_day_snapshot ?? null,
          reason: r.reason ?? null, decision_reason: r.decision_reason ?? null, status: r.status,
          retention_class: HR_LEAVE_RETENTION_CLASS,
        })),
      },
    }
  }

  // ---------- Audit relay delivery (ADR-0006 derived index feed) ----------
  // Narrow lease/ack ports consumed by dogruadres-audit-relay; mirroring the
  // Rehber delivery contract exactly (60s lease, attempt cap, reconcile-only).

  private deliveryManager_(ctx: SharedCtx) {
    return this.manager_(ctx)
  }

  @InjectTransactionManager()
  async claimHrAuditOutbox(
    @MedusaContext() context: SharedCtx = {},
  ): Promise<OutboxClaim | null> {
    const manager = this.deliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_hr_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_hr_audit_outbox" o
       SET "attempt_count" = LEAST(o."attempt_count" + 1, 5),
           "lease_token" = ?,
           "lease_expires_at" = now() + interval '60 seconds',
           "updated_at" = now()
       FROM candidate c
       WHERE o."id" = c."id"
       RETURNING o."id", o."attempt_count", c."previous_attempt"`,
      [token],
    ) as any[]
    if (!rows?.length) return null
    return {
      id: String(rows[0].id),
      leaseToken: token,
      attempt: Number(rows[0].attempt_count),
      reconcileOnly: Number(rows[0].previous_attempt) >= 5,
    }
  }

  @InjectTransactionManager()
  async readClaimedHrAudit(
    claim: OutboxClaim,
    @MedusaContext() context: SharedCtx = {},
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.deliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_hr_audit_outbox" o
       LEFT JOIN "da_hr_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken],
    ) as any[]
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeHrAudit(
    claim: OutboxClaim,
    @MedusaContext() context: SharedCtx = {},
  ): Promise<boolean> {
    const manager = this.deliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_hr_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferHrAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: SharedCtx = {},
  ): Promise<boolean> {
    const manager = this.deliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_hr_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineHrAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: SharedCtx = {},
  ): Promise<boolean> {
    const manager = this.deliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_hr_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken],
    ) as any[]
    return Boolean(rows?.length)
  }
}
