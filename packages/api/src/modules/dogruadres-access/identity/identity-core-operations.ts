import { randomUUID } from "node:crypto"
import { MedusaError } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import {
  IdentitySessions,
  securitySql,
  isCurrentProtectedOwner,
  type BrowserMfaPurpose,
  IdentityAccessDenied,
  mfaRuntimeEnforced,
} from "../sessions/identity-session"
import { MfaPersistence } from "../mfa/mfa-persistence"
import { resolveMfaPolicy } from "../mfa/mfa-policy"
import { organizationActionAllowed } from "../authorization/role-action-policy"
import {
  readOrganizationApplicationReviewPreview,
  TaxCertificateReviewUnavailable,
  reviewOrganizationApplication,
  type ReviewApplicationPayload,
} from "../organizations/applications/organization-application"
import {
  DOGRUADRES_AUDIT_MODULE,
  type ActorReference,
  type FoundationAuditInput,
} from "../foundation-types"

const acceptedInviteEmailPattern = "^[A-Za-z0-9_+%-]+([.][A-Za-z0-9_+%-]+)*@[A-Za-z0-9]+([-][A-Za-z0-9]+)*([.][A-Za-z0-9]+([-][A-Za-z0-9]+)*)*[.][A-Za-z]{2,}$"
function acceptedInviteSqlLabel(alias: string) {
  return `case when length(btrim(${alias}.recipient_email))<=254
    and btrim(${alias}.recipient_email) collate "C" ~ '${acceptedInviteEmailPattern}'
    then lower(btrim(${alias}.recipient_email) collate "C") else '' end`
}
function escapeLikeContains(value: string) {
  // Backslash first (literal backslash), then LIKE wildcards % and _.
  return `%${value.toLowerCase().replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%`
}

/** #779 G03 shared profile view: missing_fields uses quote-company field keys. */
function organizationProfileView_(row: any, role: string) {
  const missing_fields: string[] = []
  if (!String(row.legal_name ?? "").trim()) missing_fields.push("legal_name")
  if (!String(row.tax_identifier ?? "").trim()) missing_fields.push("tax_identifier")
  if (!String(row.company_phone ?? "").trim()) missing_fields.push("phone")
  if (!String(row.official_address ?? "").trim()) missing_fields.push("address")
  return {
    organization_id: String(row.id),
    name: row.name ?? null,
    legal_name: row.legal_name ?? null,
    tax_identifier: row.tax_identifier ?? null,
    phone: row.company_phone ?? null,
    address: row.official_address ?? null,
    missing_fields,
    role,
  }
}

export class IdentityCoreOperations {
  constructor(private svc: any) {}

  async persistAuditEventsWithOutbox(input: FoundationAuditInput[], sharedContext: Context) {
    if (!sharedContext.transactionManager || !input.length || input.some(event => event.module !== DOGRUADRES_AUDIT_MODULE)) {
      throw new Error("Foundation audit/outbox persistence requires an active transaction and Foundation events")
    }
    const events = await this.svc.createAuditEvents(input, sharedContext)
    if (events.length !== input.length || new Set(events.map((event: any) => event.id)).size !== input.length) {
      throw new Error("Canonical audit cardinality mismatch")
    }
    const outbox = await this.svc.createAuditOutboxes(events.map((event: any) => {
      if (!event.id || event.module !== DOGRUADRES_AUDIT_MODULE) throw new Error("Invalid canonical Foundation audit identity")
      return {
        source_audit_event_id: event.id,
        source_module: DOGRUADRES_AUDIT_MODULE,
        envelope_version: 1,
        status: "pending" as const,
        envelope: {
          version: 1,
          source_module: DOGRUADRES_AUDIT_MODULE,
          source_audit_event_id: event.id,
          organization_id: event.organization_id ?? null,
          actor: {
            person_id: event.actor_person_id,
            type: event.actor_type,
            id: event.actor_id,
            role_context: event.role_context ?? null,
          },
          action: event.action,
          resource: event.resource,
          target_id: event.target_id ?? null,
          occurred_at: new Date(event.occurred_at).toISOString(),
        },
      }
    }), sharedContext)
    const sourceIds = new Set(events.map((event: any) => event.id))
    if (
      outbox.length !== events.length ||
      new Set(outbox.map((row: any) => row.source_audit_event_id)).size !== events.length ||
      outbox.some((row: any) => row.source_module !== DOGRUADRES_AUDIT_MODULE || !sourceIds.has(row.source_audit_event_id))
    ) {
      throw new Error("Foundation audit/outbox cardinality mismatch")
    }
    return events
  }

  async personalActorLinks(token: string, context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    const s = await new IdentitySessions(sql).current(token)
    if (!s) return null
    return sql.execute(`select b.id,b.actor_type,b.actor_id,b.revoked_at,
      exists(select 1 from da_login_binding l
        where l.person_id=b.person_id and l.auth_identity_id=b.auth_identity_id
          and l.actor_type=b.actor_type and l.actor_id=b.actor_id
          and l.verified_at is not null and l.revoked_at is null) as is_primary
      from da_verified_actor_binding b where b.person_id=?
      order by b.verified_at`, [s.person_id])
  }

  async personalMemberships(token: string, org: string, context: Context = {}) {
    // F5 (#780): restore the pre-existing active-only contract of this
    // wrapper (it previously listed status:"active" only). Revoked rows
    // remain queryable ONLY through the paged endpoint's explicit
    // ?status=revoked filter.
    const page = await this.personalMembershipsPage(token, org, { limit: 100, offset: 0, status: "active" }, context)
    if (!page) throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    // Backward-compatible full list for internal callers: follow cursors.
    const all: any[] = [...page.memberships]
    let offset = page.memberships.length
    while (page.has_more && offset < 10000) {
      const next = await this.personalMembershipsPage(token, org, { limit: 100, offset, status: "active" }, context)
      if (!next || !next.memberships.length) break
      all.push(...next.memberships)
      offset += next.memberships.length
      if (!next.has_more) break
    }
    return all
  }

  /** KM-06 (#780): Owner-visible member directory. Projects canonical
   * Person name/phone + accepted-invitation email (never the current
   * login email — that requires a proven native binding) so an Owner can
   * distinguish same-name employees, while every mutation still uses the
   * immutable membership_id. Paginated/searchable; no export route. */
  /** KM-05 (#780): canonical Person display fields for Rehber-linked
   * cards. Org-scoped by construction: only persons with a membership
   * row in THIS Organization are returned (never email/phone equality,
   * never foreign persons). Caller authorization stays in the route. */
  async personalPersonDisplayFields(org: string, personIds: string[], context: Context = {}) {
    if (!Array.isArray(personIds) || personIds.length === 0 || personIds.length > 500) return []
    const db = securitySql(context.transactionManager)
    const rows = await db.execute(
      `select p.id, p.display_name, p.mobile_phone
       from da_person p
       where p.id = any(?::text[]) and p.deleted_at is null and p.disabled_at is null
         and exists (select 1 from da_organization_membership m
                      where m.person_id = p.id and m.organization_id = ?
                        and m.deleted_at is null and m.status = 'active')`,
      [personIds, org],
    )
    return rows.map((r: any) => ({
      id: r.id,
      display_name: typeof r.display_name === "string" ? r.display_name : null,
      mobile_phone: typeof r.mobile_phone === "string" ? r.mobile_phone : null,
    }))
  }

  async personalMembershipsPage(
    token: string,
    org: string,
    opts: { limit: number; offset: number; q?: string; status?: "active" | "revoked"; role?: "owner" | "admin" | "member" },
    context: Context = {}
  ) {
    const db = securitySql(context.transactionManager)
    const decision = await new IdentitySessions(db).organizations(token, org)
    if (
      !decision ||
      decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role,
        "membership.list",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(db, decision.person_id, org),
        false
      )
    ) {
      return null
    }
    const limit = Math.max(1, Math.min(100, Math.trunc(opts.limit || 50)))
    const offset = Math.max(0, Math.trunc(opts.offset || 0))
    const q = typeof opts.q === "string" ? opts.q.trim() : ""
    // F5 (#780): soft-deleted persons/memberships never leak PII into the
    // directory; disabled persons are excluded together with their phone.
    const where: string[] = [
      `m.organization_id = ?`,
      `m.deleted_at is null`,
      `p.deleted_at is null`,
      `p.disabled_at is null`,
    ]
    const params: unknown[] = [org]
    if (opts.status) { where.push(`m.status = ?`); params.push(opts.status) }
    if (opts.role) { where.push(`m.role = ?`); params.push(opts.role) }
    if (q) {
      where.push(`(p.display_name ilike ? or p.mobile_phone ilike ? or inv.recipient_email ilike ? or c.business_email ilike ? or c.display_name ilike ?)`)
      const like = `%${q}%`
      params.push(like, like, like, like, like)
    }
    const whereSql = where.join(" and ")
    const countRows = await db.execute(
      `select count(*)::int as total
       from da_organization_membership m
       join da_person p on p.id = m.person_id
       left join lateral (
         select recipient_email from da_organization_invitation i
         where i.accepted_by_person_id = m.person_id and i.organization_id = m.organization_id
           and i.status = 'accepted' and i.deleted_at is null
         order by i.accepted_at desc nulls last, i.id desc limit 1
       ) inv on true
       left join da_org_contact c on c.person_id = m.person_id and c.organization_id = m.organization_id and c.deleted_at is null
       where ${whereSql}`,
      params,
    )
    const total = Number(countRows?.[0]?.total ?? 0)
    const rows = await db.execute(
      `select m.id, m.person_id, m.role, m.status, m.protected_owner,
              p.display_name, p.mobile_phone,
              inv.recipient_email as invitation_email,
              c.display_name as contact_display_name, c.business_email as contact_business_email,
              c.business_phone as contact_business_phone, c.status as contact_status
       from da_organization_membership m
       join da_person p on p.id = m.person_id
       left join lateral (
         select recipient_email from da_organization_invitation i
         where i.accepted_by_person_id = m.person_id and i.organization_id = m.organization_id
           and i.status = 'accepted' and i.deleted_at is null
         order by i.accepted_at desc nulls last, i.id desc limit 1
       ) inv on true
       left join da_org_contact c on c.person_id = m.person_id and c.organization_id = m.organization_id and c.deleted_at is null
       where ${whereSql}
       order by coalesce(p.display_name, ''), m.id
       limit ? offset ?`,
      [...params, limit, offset],
    )
    const memberships = rows.map((r: any) => ({
      id: r.id,
      person_id: r.person_id,
      role: r.role,
      status: r.status,
      protected_owner: r.protected_owner === true,
      // KM-05/KM-06 namespacing (approved #253): canonical Person name is
      // authoritative; OrgContact fields are the company-private card.
      // invitation_email is the ACCEPTED invitation address — explicitly
      // NOT the current login email; current_verified_email stays null
      // until a proven native binding projection exists (never email-match).
      display_name: typeof r.display_name === "string" ? r.display_name : null,
      mobile_phone: typeof r.mobile_phone === "string" ? r.mobile_phone : null,
      invitation_email: typeof r.invitation_email === "string" ? r.invitation_email : null,
      current_verified_email: null as string | null,
      contact_display_name: typeof r.contact_display_name === "string" ? r.contact_display_name : null,
      contact_business_email: typeof r.contact_business_email === "string" ? r.contact_business_email : null,
      contact_business_phone: typeof r.contact_business_phone === "string" ? r.contact_business_phone : null,
      contact_status: typeof r.contact_status === "string" ? r.contact_status : null,
    }))
    return {
      memberships,
      total,
      limit,
      offset,
      has_more: offset + memberships.length < total,
    }
  }

  /**
   * #778 Slice 1: human-readable employee list for the Organization owner.
   * Same membership.list gate as personalMemberships, but returns canonical
   * Person display data plus the company-private alias and the historical
   * accepted-invitation email. Keyset pagination (limit+1 probe) keeps the
   * query bounded for 101+ employee organizations; search is parameter-safe.
   * The current native-actor email is resolved by the route layer from the
   * Foundation-owned actor mapping and is never labelled verified here.
   */
  async personalEmployeeList(
    token: string,
    org: string,
    opts: { search: string | null; cursor: string | null; limit: number; includeRevoked: boolean },
    context: Context = {}
  ) {
    const db = securitySql(context.transactionManager)
    const decision = await new IdentitySessions(db).organizations(token, org)
    if (
      !decision ||
      decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role,
        "membership.list",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(db, decision.person_id, org),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const limit = Math.min(100, Math.max(1, Math.floor(opts.limit) || 30))
    const cursor = opts.cursor ?? ""
    const searchPattern = opts.search ? escapeLikeContains(opts.search) : null
    const params: unknown[] = [org, cursor, cursor]
    // Status scope: active employees by default; revoked history only on request.
    const statusPredicate = opts.includeRevoked
      ? `m.deleted_at is null`
      : `m.status='active' and m.revoked_at is null and m.deleted_at is null`
    let searchPredicate = ""
    if (searchPattern !== null) {
      searchPredicate = ` and (lower(btrim(coalesce(p.display_name,''))) like ? escape '\\'
        or lower(btrim(coalesce(m.company_alias,''))) like ? escape '\\'
        or ${acceptedInviteSqlLabel("inv")} like ? escape '\\')`
      // Three positional placeholders; the same pattern is bound per slot.
      params.push(searchPattern, searchPattern, searchPattern)
    }
    params.push(limit + 1)
    const rows = await db.execute(`select m.id as membership_id, m.person_id,
        m.role, m.status, m.protected_owner, m.company_alias,
        p.display_name as member_name,
        case when p.mobile_phone ~ '^[+]{0,1}[0-9]{6,20}$' then p.mobile_phone else null end as mobile_phone,
        ${acceptedInviteSqlLabel("inv")} as invitation_email,
        am.actor_type, am.actor_id
      from da_organization_membership m
      join da_person p on p.id=m.person_id and p.disabled_at is null and p.deleted_at is null
      left join lateral (
        select i.recipient_email from da_organization_invitation i
        where i.organization_id=m.organization_id
          and i.accepted_by_person_id=m.person_id
          and i.status='accepted' and i.role='member'
          and i.deleted_at is null
        order by i.accepted_at desc nulls last,i.id desc limit 1
      ) inv on true
      left join lateral (
        select a.actor_type, a.actor_id from da_actor_mapping a
        where a.person_id=m.person_id and a.deleted_at is null
        order by case a.actor_type when 'user' then 0 when 'member' then 1 when 'customer' then 2 else 3 end, a.id limit 1
      ) am on true
      where m.organization_id=? and (${statusPredicate}) and (?='' or m.id>?)${searchPredicate}
      order by m.id limit ?`, params)
    if (rows.length > limit + 1 || rows.some((r: any) =>
      typeof r.membership_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(r.membership_id) ||
      typeof r.person_id !== "string" || !/^daprs_[A-Za-z0-9_-]+$/.test(r.person_id) ||
      typeof r.role !== "string" || !["owner", "admin", "member"].includes(r.role) ||
      typeof r.status !== "string" || !["active", "revoked"].includes(r.status) ||
      typeof r.protected_owner !== "boolean")) {
      throw new IdentityAccessDenied()
    }
    const hasMore = rows.length > limit
    const employees = rows.slice(0, limit).map((r: any) => ({
      membership_id: r.membership_id as string,
      person_id: r.person_id as string,
      role: r.role as string,
      status: r.status as string,
      protected_owner: r.protected_owner as boolean,
      display_name: typeof r.member_name === "string" && r.member_name.trim().length > 0 && r.member_name.trim().length <= 160 ? r.member_name.trim() : null,
      mobile_phone: typeof r.mobile_phone === "string" ? r.mobile_phone : null,
      company_alias: typeof r.company_alias === "string" && r.company_alias.trim().length > 0 && r.company_alias.trim().length <= 80 ? r.company_alias.trim() : null,
      invitation_email: typeof r.invitation_email === "string" && r.invitation_email.length > 0 ? r.invitation_email : null,
      actor_type: typeof r.actor_type === "string" ? r.actor_type : null,
      actor_id: typeof r.actor_id === "string" ? r.actor_id : null,
    }))
    return {
      employees,
      has_more: hasMore,
      next_cursor: hasMore && employees.length ? employees[employees.length - 1].membership_id : null,
    }
  }

  /**
   * #778 Slice 1: set/clear the company-private alias of one membership.
   * Owner-gated like role changes, serialized on the owner-change advisory
   * lock, and written with module-owned audit+outbox in the same transaction.
   * The alias value is display data only; it grants nothing.
   */
  async personalSetMembershipAlias(token: string, org: string, membership: string, alias: string | null, context: Context = {}) {
    const normalized = alias === null ? null : alias.trim()
    if (normalized !== null && (normalized.length < 1 || normalized.length > 80 || /[\u0000-\u001f\u007f]/.test(normalized))) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid alias")
    }
    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'),hashtext(?))`, [org])
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (
      !identity ||
      !decision ||
      decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role,
        "membership.manage",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(sql, identity.person_id, org),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const target = await this.svc.getMembershipInOrganization(membership, org, context)
    if (!target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    const previousAlias = typeof target.company_alias === "string" ? target.company_alias : null
    const updated = await this.svc.updateMemberships({ id: target.id, company_alias: normalized }, context)
    const [audit] = await this.persistAuditEventsWithOutbox([{
      actor_id: identity.actor_id,
      actor_type: identity.actor_type,
      actor_person_id: identity.person_id,
      role_context: decision.organizations[0].role,
      organization_id: org,
      action: "organization.membership_alias_changed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "membership",
      target_id: target.id,
      previous_values: { company_alias: previousAlias },
      new_values: { company_alias: normalized },
      occurred_at: new Date(),
    }], context)
    const auditManager = context.transactionManager as { flush(): Promise<void> }
    await auditManager.flush()
    await sql.execute(`insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,clock_timestamp())`, [`security_${audit.id}`, audit.id])
    return { id: updated.id, company_alias: normalized }
  }

  /** #779 G03: official company profile read for any active member. */
  async personalOrganizationProfile(token: string, org: string, context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (!identity || !decision || decision.organizations.length !== 1) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const rows = await sql.execute(
      `select id,name,legal_name,tax_identifier,company_phone,official_address
       from da_organization where id=? and deleted_at is null`, [org])
    if (rows.length !== 1) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Organization not found")
    }
    return organizationProfileView_(rows[0], decision.organizations[0].role)
  }

  /**
   * #779 G03: official company profile update — Owner only (the role
   * that owns protected company master data). Only provided keys are
   * written; null clears a field. Audit + outbox persist in the same
   * transaction as the update.
   */
  async personalUpdateOrganizationProfile(token: string, org: string, patch: Record<string, string | null>, context: Context = {}) {
    const columns: Record<string, string> = {
      legal_name: "legal_name",
      tax_identifier: "tax_identifier",
      company_phone: "company_phone",
      official_address: "official_address",
    }
    const provided = Object.keys(patch).filter((key) => key in columns)
    if (provided.length === 0 || provided.length !== Object.keys(patch).length) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid organization profile patch")
    }
    for (const key of provided) {
      const value = patch[key]
      if (value === null) continue
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid organization profile value")
      }
      if (key === "legal_name" && (value.trim().length < 2 || value.trim().length > 200 || /[\x00-\x1f\x7f]/.test(value))) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid legal_name")
      }
      if (key === "tax_identifier" && !/^[0-9]{10,11}$/.test(value.trim())) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid tax_identifier")
      }
      if (key === "company_phone" && (value.trim().length < 7 || value.trim().length > 40 || !/^[+0-9 ()-]+$/.test(value.trim()) || (value.match(/[0-9]/g) || []).length < 7)) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid company_phone")
      }
      if (key === "official_address" && value.trim().length > 500) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid official_address")
      }
    }

    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-org-profile'),hashtext(?))`, [org])
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (!identity || !decision || decision.organizations.length !== 1 || decision.organizations[0].role !== "owner") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const existingRows = await sql.execute(
      `select id,name,legal_name,tax_identifier,company_phone,official_address
       from da_organization where id=? and deleted_at is null for update`, [org])
    if (existingRows.length !== 1) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Organization not found")
    }
    const before = existingRows[0]
    const previous_values: Record<string, unknown> = {}
    const new_values: Record<string, unknown> = {}
    const sets: string[] = []
    const params: unknown[] = []
    for (const key of provided) {
      const column = columns[key]
      const value = patch[key] === null ? null : (patch[key] as string).trim() || null
      if (before[column] !== value) {
        previous_values[key] = before[column] ?? null
        new_values[key] = value
      }
      params.push(value)
      sets.push(`${column}=?`)
    }
    const updated = await sql.execute(
      `update da_organization set ${sets.join(",")},updated_at=clock_timestamp()
       where id=? returning id,name,legal_name,tax_identifier,company_phone,official_address`,
      [...params, org])
    if (updated.length !== 1) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Organization not found")
    }
    if (Object.keys(new_values).length > 0) {
      const [audit] = await this.persistAuditEventsWithOutbox([{
        actor_id: identity.actor_id,
        actor_type: identity.actor_type,
        actor_person_id: identity.person_id,
        role_context: decision.organizations[0].role,
        organization_id: org,
        action: "organization.profile_updated",
        module: DOGRUADRES_AUDIT_MODULE,
        resource: "organization",
        target_id: org,
        previous_values,
        new_values,
        occurred_at: new Date(),
      }], context)
      const auditManager = context.transactionManager as { flush(): Promise<void> }
      await auditManager.flush()
      await sql.execute(`insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,clock_timestamp())`, [`security_${audit.id}`, audit.id])
    }
    return organizationProfileView_(updated[0], decision.organizations[0].role)
  }

  async personalRevokeMembership(token: string, org: string, membership: string, context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'),hashtext(?))`, [org])
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (
      !identity ||
      !decision ||
      decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role,
        "membership.manage",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(sql, identity.person_id, org),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const result = await this.svc.changeMembership({
      organization_id: org,
      membership_id: membership,
      actor_person_id: identity.person_id,
      actor_type: identity.actor_type,
      actor_id: identity.actor_id,
      status: "revoked",
    }, context)
    return { id: result.id, status: result.status }
  }

  async personalChangeMembershipRole(token: string, org: string, membership: string, role: "member" | "admin", context: Context = {}) {
    if (role === "admin") throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    if (role !== "member") throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid role")
    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'),hashtext(?))`, [org])
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (
      !identity ||
      !decision ||
      decision.organizations.length !== 1 ||
      !organizationActionAllowed(
        decision.organizations[0].role,
        "membership.manage",
        decision.organizations[0].role === "owner" &&
          await isCurrentProtectedOwner(sql, identity.person_id, org),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    const target = await this.svc.getMembershipInOrganization(membership, org, context)
    if (!target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    if (target.protected_owner || target.role === "owner") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Protected Owner cannot be changed through ordinary role controls")
    }
    const result = await this.svc.changeMembership({
      organization_id: org,
      membership_id: membership,
      actor_person_id: identity.person_id,
      actor_type: identity.actor_type,
      actor_id: identity.actor_id,
      role,
    }, context)
    return { id: result.id, role: result.role, status: result.status }
  }

  async personalManageProtectedOwner(
    token: string,
    org: string,
    membership: string,
    role: "owner" | "admin",
    context: Context = {}
  ) {
    if (role !== "owner" && role !== "admin") {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid Owner operation")
    }
    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-owner-change'),hashtext(?))`, [org])
    const sessions = new IdentitySessions(sql)
    const identity = await sessions.current(token, true)
    const decision = identity ? await sessions.organizations(token, org) : null
    if (
      !identity ||
      decision?.organizations[0]?.role !== "owner" ||
      !organizationActionAllowed("owner", "membership.manage", await isCurrentProtectedOwner(sql, identity.person_id, org), false)
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
    }
    if (role === "admin") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Protected Owner reduction requires the approved safety workflow")
    }
    const target = await this.svc.getMembershipInOrganization(membership, org, context)
    if (!target) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    }
    if (target.status !== "active" || target.protected_owner || target.role === "owner") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Owner operation denied")
    }
    const result = await this.svc.changeMembership({
      organization_id: org,
      membership_id: membership,
      actor_person_id: identity.person_id,
      actor_type: identity.actor_type,
      actor_id: identity.actor_id,
      role,
    }, context)
    return { id: result.id, role: result.role, status: result.status, protected_owner: result.protected_owner }
  }

  async personalLoginAttempt(subjectHash: string, addressHash: string, context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    for (const [bucket, maximum] of [["subject:" + subjectHash, 10], ["address:" + addressHash, 60]] as const) {
      const [row] = await sql.execute(
        `insert into da_login_attempt(bucket,minute,attempts)
        values (?,floor(extract(epoch from clock_timestamp())/60),1)
        on conflict(bucket,minute) do update set attempts=da_login_attempt.attempts+1 returning attempts`,
        [bucket]
      )
      if (!row || row.attempts > maximum) return false
    }
    return true
  }

  async personalMfaRuntimeActivation(context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    const rows = await sql.execute(`select
      coalesce(to_jsonb(q)->>'mfa_activated','false') as mfa_activated
      from da_session_policy q where q.id='current' for share`)
    if (rows.length !== 1 || !["true", "false"].includes(rows[0].mfa_activated)) {
      throw new IdentityAccessDenied()
    }
    return rows[0].mfa_activated === "true"
  }

  async personalLoginMfaDecision(
    authIdentityId: string,
    nativeFactorState: "enabled" | "pending" | "not_enrolled",
    context: Context = {}
  ) {
    if (!mfaRuntimeEnforced()) throw new IdentityAccessDenied()
    const sql = securitySql(context.transactionManager)
    const bindings = await sql.execute(
      `select b.person_id from da_login_binding b
      join da_person p on p.id=b.person_id and p.disabled_at is null and p.deleted_at is null
      join da_actor_mapping a on a.person_id=p.id and a.actor_type=b.actor_type
        and a.actor_id=b.actor_id and a.deleted_at is null
      where b.auth_identity_id=? and b.revoked_at is null and b.verified_at is not null`,
      [authIdentityId]
    )
    if (bindings.length !== 1) throw new IdentityAccessDenied()
    const persistence = new MfaPersistence(sql)
    const [policy, personal] = await Promise.all([
      persistence.readPlatformPolicy(),
      persistence.readPersonPreference(bindings[0].person_id),
    ])
    if (!["enabled", "pending", "not_enrolled"].includes(nativeFactorState)) {
      throw new IdentityAccessDenied()
    }
    const decision = resolveMfaPolicy(policy.platform_mode, personal.user_enabled, nativeFactorState === "enabled")
    if (nativeFactorState === "enabled") throw new IdentityAccessDenied()
    if (nativeFactorState === "pending" && policy.platform_mode === "disabled") {
      throw new IdentityAccessDenied()
    }
    return {
      purpose: (nativeFactorState === "pending" || decision.required ? "mfa_enroll" : "full") as BrowserMfaPurpose,
      expectedRevision: { platform: policy.version, person: personal.version },
    }
  }

  async personalEnrollmentMfaSettings(token: string, context: Context = {}) {
    const sql = securitySql(context.transactionManager)
    const s = await new IdentitySessions(sql).enrollment(token)
    if (!s) return null
    const store = new MfaPersistence(sql)
    return {
      platform: await store.readPlatformPolicy(),
      personal: await store.readPersonPreference(s.person_id),
    }
  }

  async personalReviewOrganizationApplication(
    token: string,
    input: ReviewApplicationPayload,
    context: Context = {}
  ) {
    const sql = securitySql(context.transactionManager)
    return reviewOrganizationApplication(sql, token, input, async (request) => {
      const preview = await readOrganizationApplicationReviewPreview(sql, token, request.applicationId)
      if (!preview?.content?.length) throw new TaxCertificateReviewUnavailable()

      const candidates = await sql.execute(
        `select actor_type,actor_id
        from da_login_binding where person_id=?
        and verified_at is not null and revoked_at is null for share`,
        [request.applicantPersonId]
      )
      if (candidates.length !== 1) throw new IdentityAccessDenied()
      const ownerActor: ActorReference = {
        actor_type: candidates[0].actor_type,
        actor_id: candidates[0].actor_id,
      }
      const verified = await this.svc.verifyProvisionOwnerActors_(sql, [ownerActor])
      if (verified.size !== 1 || !verified.has(request.applicantPersonId)) {
        throw new IdentityAccessDenied()
      }

      const result = await this.svc.provisionOrganization({
        name: request.legalName,
        slug_preference: request.requestedSlug ?? undefined,
        initial_owners: [ownerActor],
        provisioned_by: {
          actor_type: request.reviewerActorType,
          actor_id: request.reviewerActorId,
        },
        staff_grant_id: request.reviewerGrantId,
        staff_task: "organization.review",
      }, context)
      const manager = context.transactionManager
      if (!manager || typeof manager !== "object" || !("flush" in manager) || typeof manager.flush !== "function") {
        throw new Error("Foundation transaction manager unavailable")
      }
      await manager.flush()
      // #779 G03: official company master data starts from the reviewed
      // application values in the same Foundation transaction.
      const updated = await sql.execute(
        `update da_organization
        set tax_identifier=?,legal_name=?,company_phone=?,updated_at=clock_timestamp()
        where id=? and tax_identifier is null returning id`,
        [request.taxIdentifier, request.legalName, request.landlinePhone ?? null, result.organization.id]
      )
      if (updated.length !== 1) throw new IdentityAccessDenied()

      await sql.execute(
        `insert into da_security_outbox(id,audit_event_id,created_at)
        select 'security_'||id,id,clock_timestamp() from da_audit_event
        where organization_id=? and action in
        ('organization.provisioned','organization.owner_assigned')
        on conflict(audit_event_id) do nothing`,
        [result.organization.id]
      )
      return { organizationId: result.organization.id }
    })
  }

  async personalRegisterCustomer(
    authIdentityId: string,
    customerId: string,
    mobile: string,
    displayName: string,
    context: Context = {}
  ) {
    if (
      !/^authid_[A-Za-z0-9_-]+$/.test(authIdentityId) ||
      !/^cus_[A-Za-z0-9_-]+$/.test(customerId) ||
      !/^\+?[0-9]{6,20}$/.test(mobile) ||
      typeof displayName !== "string" ||
      displayName.length > 101
    ) {
      throw new IdentityAccessDenied()
    }
    const sql = securitySql(context.transactionManager)
    await sql.execute(`select pg_advisory_xact_lock(hashtext('da-person-signup'),hashtext(?))`, [authIdentityId])
    const bindings = await sql.execute(
      `select person_id,actor_type,actor_id,revoked_at
      from da_login_binding where auth_identity_id=? for update`,
      [authIdentityId]
    )
    const links = await this.svc.listActorMappings({ actor_type: "customer", actor_id: customerId }, { take: 2 }, context)
    if (bindings.length || links.length) {
      if (
        bindings.length === 1 &&
        links.length === 1 &&
        bindings[0].revoked_at === null &&
        bindings[0].actor_type === "customer" &&
        bindings[0].actor_id === customerId &&
        bindings[0].person_id === links[0].person_id
      ) {
        const existing = await sql.execute(
          `select mobile_phone from da_person
          where id=? and disabled_at is null and deleted_at is null for update`,
          [bindings[0].person_id]
        )
        if (
          existing.length === 1 &&
          typeof existing[0].mobile_phone === "string" &&
          /^\+?[0-9]{6,20}$/.test(existing[0].mobile_phone)
        ) {
          const proofs = await sql.execute(
            `select person_id,auth_identity_id,actor_id,revoked_at
            from da_verified_actor_binding where person_id=? and actor_type='customer'
            for update`,
            [bindings[0].person_id]
          )
          if (
            proofs.length === 1 &&
            proofs[0].person_id === bindings[0].person_id &&
            proofs[0].auth_identity_id === authIdentityId &&
            proofs[0].actor_id === customerId &&
            proofs[0].revoked_at === null
          ) {
            return { created: false as const }
          }
        }
      }
      throw new IdentityAccessDenied()
    }
    // The Medusa generated createPeople path applies the model's default
    // mobile_version (0) even when this custom field is present in its input.
    // Initialize the first registered contact version through the same
    // transaction-bound SQL connection before publishing any login binding.
    const [person] = await this.svc.createPeople([{
      display_name: displayName,
      mobile_phone: mobile,
    }], context)
    if (!person?.id) throw new IdentityAccessDenied()
    await this.svc.createActorMappings([{
      actor_type: "customer",
      actor_id: customerId,
      person_id: person.id,
      created_by_actor_type: "customer",
      created_by_actor_id: customerId,
    }], context)
    const manager = context.transactionManager
    if (!manager || typeof manager !== "object" || !("flush" in manager) || typeof manager.flush !== "function") {
      throw new Error("Foundation transaction manager unavailable")
    }
    await manager.flush()
    // createPeople applies the model's default mobile_version (0) even when
    // this custom field is present in its input. Initialize the first
    // registered contact version only after the Person row is flushed, using
    // the same transaction-bound SQL connection before publishing bindings.
    const initializedMobileVersion = await sql.execute(
      `update da_person set mobile_version=1,updated_at=clock_timestamp()
       where id=? and mobile_phone=? and mobile_version=0
       returning mobile_version`,
      [person.id, mobile]
    )
    if (initializedMobileVersion.length !== 1 ||
        Number(initializedMobileVersion[0].mobile_version) !== 1) {
      throw new IdentityAccessDenied()
    }
    await sql.execute(
      `insert into da_login_binding
      (auth_identity_id,person_id,actor_type,actor_id,verified_at)
      values (?,?,'customer',?,clock_timestamp())`,
      [authIdentityId, person.id, customerId]
    )
    const proofReference = "native-email-verification"
    const bindingSql = "insert into da_verified_actor_binding (id,person_id,auth_identity_id,actor_type,actor_id,verified_at,proof_reference) values (?,?,?,'customer',?,clock_timestamp(),?)"
    const bindingParameters = ["dabind_" + randomUUID(), person.id, authIdentityId, customerId, proofReference]
    await sql.execute(bindingSql, bindingParameters)
    const registrationAuditValues = { contact_recorded: true, email_verification_claimed: true }
    const registrationAuditEvent = {} as FoundationAuditInput
    registrationAuditEvent.actor_person_id = person.id
    registrationAuditEvent.actor_type = "customer"
    registrationAuditEvent.actor_id = customerId
    registrationAuditEvent.action = "person.registered"
    registrationAuditEvent.module = DOGRUADRES_AUDIT_MODULE
    registrationAuditEvent.resource = "person-contact"
    registrationAuditEvent.target_id = person.id
    registrationAuditEvent.new_values = registrationAuditValues
    registrationAuditEvent.occurred_at = new Date()
    const [persistedRegistrationAudit] = await this.svc.persistAuditEventsWithOutbox_([registrationAuditEvent], context)
    if (!persistedRegistrationAudit?.id) throw new Error("Canonical registration audit identity unavailable")
    await manager.flush()
    await sql.execute("insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,clock_timestamp())", ["security_" + persistedRegistrationAudit.id, persistedRegistrationAudit.id])
    return { created: true as const }
  }

  async personalMobile(token: string, context: Context = {}) {
    const db = securitySql(context.transactionManager)
    const session = await new IdentitySessions(db).current(token, false, false)
    if (!session) return null
    const rows = await db.execute(
      `select mobile_phone,mobile_version from da_person
      where id=? and disabled_at is null and deleted_at is null`,
      [session.person_id]
    )
    if (rows.length !== 1 || !Number.isSafeInteger(rows[0].mobile_version)) {
      throw new IdentityAccessDenied()
    }
    return {
      mobile_phone: rows[0].mobile_phone as string | null,
      version: rows[0].mobile_version as number,
    }
  }

  async personalSaveMobile(token: string, mobile: string, expectedVersion: number, context: Context = {}) {
    // KM-12 (#780) single phone contract with registration:
    // optional "+", 6-20 digits, total <= 21 chars.
    if (
      typeof mobile !== "string" ||
      !/^\+?[0-9]{6,20}$/.test(mobile) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0 ||
      expectedVersion > 2147483646
    ) {
      throw new IdentityAccessDenied()
    }
    const db = securitySql(context.transactionManager)
    const session = await new IdentitySessions(db).currentForPersonWrite(token)
    if (!session) return null
    const rows = await db.execute(
      `select mobile_phone,mobile_version from da_person
      where id=? and disabled_at is null and deleted_at is null for update`,
      [session.person_id]
    )
    if (rows.length !== 1 || !Number.isSafeInteger(rows[0].mobile_version)) {
      throw new IdentityAccessDenied()
    }
    if (rows[0].mobile_version !== expectedVersion) return { conflict: true as const }
    if (rows[0].mobile_phone === mobile) {
      return { mobile_phone: mobile, version: expectedVersion }
    }
    const changed = await db.execute(
      `update da_person set mobile_phone=?,
      mobile_version=mobile_version+1,updated_at=clock_timestamp()
      where id=? and disabled_at is null and deleted_at is null and mobile_version=?
      returning mobile_phone,mobile_version`,
      [mobile, session.person_id, expectedVersion]
    )
    if (changed.length !== 1) throw new IdentityAccessDenied()
    await this.svc.persistAuditEventsWithOutbox_([{
      actor_person_id: session.person_id,
      actor_type: session.actor_type,
      actor_id: session.actor_id,
      action: "person.mobile_updated",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "person-contact",
      target_id: session.person_id,
      new_values: { contact_recorded: true },
      occurred_at: new Date(),
    }], context)
    return {
      mobile_phone: changed[0].mobile_phone as string,
      version: changed[0].mobile_version as number,
    }
  }
}
