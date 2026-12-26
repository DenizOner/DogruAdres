import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { createHash, randomBytes } from "node:crypto"
import {
  Quote,
  QuoteVersion,
  QuoteOrgSettings,
  QuoteAuditEvent,
  QuoteAuditOutbox,
  QuoteSend,
  QuoteIdempotency,
} from "./models"
import {
  approveQuoteSchema,
  createQuoteSchema,
  updateQuoteSchema,
  transitionQuoteSchema,
  recordSendSchema,
  idempotencyKeySchema,
  updateSettingsSchema,
  normalizeQuoteItems,
  companySnapshotSchema,
  quoteVehicleSnapshotSchema,
  missingQuoteCompanyFields,
  type QuoteVehicleSnapshotInput,
} from "./validation"
import { renderQuotePdf, renderQuoteJpgAsync } from "./document-renderer"
import { addBusinessDaysIstanbul, istanbulCalendarYear, isQuoteExpired } from "./business-days"
import { projectQuoteAudit } from "./audit-envelope"
import { QUOTE_SOURCE } from "./constants"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"

export type VerifiedQuoteMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
  /** Set ONLY by the Policy-A route adapter after a fresh KM-02/KM-03
   * effective-permission read proved a group/personal grant for
   * quote.approve/quote.delete/quote.settings. Never client-supplied. */
  grantedViaPermissionGroups?: boolean
}
export type QuoteOperation =
  | "create"
  | "update"
  | "delete"
  | "export"
  | "settings"
  | "approve"
  | "send"
  | "clone"
export type QuoteAuthorizationAdapter = (
  operation: QuoteOperation,
  organizationId: string,
  context?: Context
) => Promise<VerifiedQuoteMutation>
export type QuoteMutationContext = Context
/** Request-scoped PostgreSQL connection used by route-driven keyset reads. */
export type QuotePageConnection = {
  raw?: (sql: string, params: unknown[]) => Promise<any>
}

/** Resolve the SQL executor used by contact quote history.
 * Kept as a pure adapter so each Medusa/MikroORM fallback can be tested
 * without invoking the @InjectTransactionManager method decorator.
 */
export function resolveQuoteHistoryExecutor_(
  sharedContext: any,
  moduleConnection: { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined,
  baseRepository: any,
  injected?: (sql: string, params: unknown[]) => Promise<any>,
) {
  type PgExecutor = { execute: (sql: string, params: unknown[]) => Promise<any> }
  if (injected) return { execute: injected } as PgExecutor
  const tm = sharedContext?.transactionManager as PgExecutor | undefined
  if (tm && typeof tm.execute === "function") return { execute: (sql: string, params: unknown[]) => tm.execute(sql, params) } as PgExecutor
  // Runtime fallback: @InjectTransactionManager normally injects a
  // transactionManager (baseRepository_.transaction), but a caller
  // that passes an explicit context object WITHOUT one skips that
  // branch, and some scope setups never reach the decorator at all.
  // Fall back to the Medusa module connection (same ? dialect as
  // __pg_connection__.raw, proven in this repo), then the driver
  // connection's execute(). NOTE: MikroORM v6's EntityManager has NO
  // execute() method at all (verified in @mikro-orm/core 6.6.17
  // EntityManager.js — em.execute is dead code); raw SQL belongs on
  // AbstractSqlConnection.execute(queryOrKnex, params, 'all', ctx)
  // reached via em.getConnection(). Concrete ordering is
  // tm -> __pg_connection__ -> connection.execute.
  if (moduleConnection && typeof moduleConnection.raw === "function") {
    return {
      execute: async (sql: string, params: unknown[]) => (await moduleConnection.raw!(sql, params))?.rows ?? [],
    } as PgExecutor
  }
  const em = baseRepository?.__em__ as any
  const conn = typeof em?.getConnection === "function" ? em.getConnection() : undefined
  if (conn && typeof conn.execute === "function") {
    return { execute: (sql: string, params: unknown[]) => conn.execute(sql, params) } as PgExecutor
  }
  const repoConn = baseRepository?.getConnection?.() as any
  if (repoConn && typeof repoConn.execute === "function") {
    return { execute: (sql: string, params: unknown[]) => repoConn.execute(sql, params) } as PgExecutor
  }
  return {
    execute: async () => {
      throw new Error("QUOTE_HISTORY_PG_UNAVAILABLE")
    },
  } as PgExecutor
}

const QuoteBaseService = MedusaService({
  Quote,
  QuoteVersion,
  QuoteOrgSettings,
  QuoteAuditEvent,
  QuoteAuditOutbox,
  QuoteSend,
  QuoteIdempotency,
}) as unknown as {
  new (...args: any[]): any
}

/** Canonical JSON keeps idempotency fingerprints stable across object key order. */
function stableQuotePayloadJson_(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map(stableQuotePayloadJson_).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left < right ? -1 : 1)
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableQuotePayloadJson_(entry)}`).join(",")}}`
}

/** SHA-256 fingerprint for a normalized create/clone request payload. */
export function quoteIdempotencyHash_(payload: unknown): string {
  return createHash("sha256").update(stableQuotePayloadJson_(payload)).digest("hex")
}

/**
 * Strict status transition matrix (#779 owner decision 2026-12-11):
 * draft -> approved (approveQuote only) -> sent (recordSend only)
 * -> accepted | rejected | expired | cancelled.
 * Pre-send cancel/expire is allowed from draft/approved.
 * No backwards transitions; editing creates a new draft version.
 */
export const QUOTE_TRANSITIONS: Record<string, readonly string[]> = Object.freeze({
  draft: Object.freeze(["cancelled", "expired"]),
  approved: Object.freeze(["cancelled", "expired"]),
  sent: Object.freeze(["accepted", "rejected", "expired", "cancelled"]),
  accepted: Object.freeze([]),
  rejected: Object.freeze([]),
  expired: Object.freeze([]),
  cancelled: Object.freeze([]),
})

export type QuoteCompanySnapshot = {
  legal_name: string | null
  tax_identifier: string | null
  phone: string | null
  address: string | null
}

/**
 * Main quote-list keyset query. The cursor timestamp is emitted directly
 * by PostgreSQL at microsecond precision; normalizing it through JS Date
 * would collapse rows created within the same millisecond.
 *
 * Optional vehicle/target filters are paired parameters so every query
 * keeps one stable placeholder contract. The tuple predicate is DESC:
 * rows strictly older than the cursor are returned, with id as a
 * deterministic tie-breaker for identical created_at timestamps.
 */
const QUOTE_LIVE_PAGE_SQL = `
  SELECT q.*,
    to_char(q."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursor_created_at"
  FROM "da_quote" q
  WHERE q."organization_id" = ?
    AND q."deleted_at" IS NULL
    AND (?::text IS NULL OR q."vehicle_id" = ?::text)
    AND (?::text IS NULL OR q."target_contact_id" = ?::text)
    AND (
      ?::timestamptz IS NULL
      OR (q."created_at", q."id") < (?::timestamptz, ?::text)
    )
  ORDER BY q."created_at" DESC, q."id" DESC
  LIMIT ?;
`

/**
 * Time-derived quote status shared by the main list and Rehber history.
 * Never persist this projection: the append-only lifecycle/audit record
 * remains the source of truth for what happened to the quote.
 */
function effectiveQuoteStatus_(row: any, observedAt: Date): string {
  const persistedStatus = String(row?.status ?? "")
  const expiryApplies = persistedStatus === "draft" || persistedStatus === "approved" || persistedStatus === "sent"
  return expiryApplies && isQuoteExpired(row?.valid_until, observedAt) ? "expired" : persistedStatus
}

/**
 * #779 G04 (DA-QUOTE-REPAIR): DB-level keyset history query.
 * Placeholder style is `?` because this codebase's executors
 * (transactionManager.execute / __pg_connection__.raw) are MikroORM
 * connection executors, not pg-style $n binders — claimQuoteAuditOutbox
 * above uses the same convention. The (created_at, id) tuple comparison
 * implements the cursor predicate inside the database; LIMIT ? is the
 * page size + 1 has_more probe. Sends are fetched separately for page
 * ids only; the sends query uses a dynamically expanded IN (?,…) list
 * (QUOTE_CONTACT_HISTORY_SENDS_PREFIX) because MikroORM's formatQuery
 * expands a JS array parameter into a comma-separated literal list,
 * which is incompatible with ANY(?::text[]) array binding.
 */
const QUOTE_CONTACT_HISTORY_PAGE_SQL = `
  WITH page AS (
    SELECT q."id", q."created_at",
      to_char(q."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursor_created_at",
      EXISTS (
        SELECT 1 FROM "da_quote_send" s
        WHERE s."organization_id" = q."organization_id"
          AND s."quote_id" = q."id"
          AND s."recipient_contact_id" = ?
          AND s."deleted_at" IS NULL
      ) AS "is_recipient"
    FROM "da_quote" q
    WHERE q."organization_id" = ?
      AND q."deleted_at" IS NULL
      AND (
        q."target_contact_id" = ?
        OR EXISTS (
          SELECT 1 FROM "da_quote_send" s
          WHERE s."organization_id" = q."organization_id"
            AND s."quote_id" = q."id"
            AND s."recipient_contact_id" = ?
            AND s."deleted_at" IS NULL
        )
      )
      AND (?::timestamptz IS NULL OR (q."created_at", q."id") < (?::timestamptz, ?))
    ORDER BY q."created_at" DESC, q."id" DESC
    LIMIT ?
  )
  SELECT q.*, p."_cursor_created_at", COALESCE(p."is_recipient", false) AS "_is_recipient"
  FROM page p
  JOIN "da_quote" q ON q."id" = p."id" AND q."organization_id" = ?
  ORDER BY q."created_at" DESC, q."id" DESC;
`

const QUOTE_CONTACT_HISTORY_SENDS_PREFIX = `
  SELECT * FROM "da_quote_send"
  WHERE "organization_id" = ?
    AND "deleted_at" IS NULL
    AND "recipient_contact_id" = ?
    AND "quote_id" IN (`
export type QuoteVehicleSnapshot = QuoteVehicleSnapshotInput

/**
 * #779 legacy-target repair (DA-QUOTE-REPAIR-AND-CLOSURE-01): a quote row
 * whose original commercial target cannot be proven from pre-send evidence
 * carries `target_legacy_unknown=true`. For such rows the legacy
 * `recipient_*` columns hold the LAST SEND recipient (old recordSend used
 * to overwrite them), never a proven target, so readers must not fall back
 * to them. Only `target_*` itself is trusted.
 */
export function quoteHasUnknownLegacyTarget_(row: any): boolean {
  return Boolean(row?.target_legacy_unknown)
}

/** Trusted target pair of a quote row (null when unknown/legacy). */
export function trustedQuoteTarget_(row: any): { contactId: string | null; name: string | null } {
  if (!row || quoteHasUnknownLegacyTarget_(row)) return { contactId: null, name: null }
  return {
    contactId: row.target_contact_id ?? null,
    name: row.target_name ?? null,
  }
}

/**
 * Trusted target pair of a VERSION row. Target provenance is version-scoped:
 * only this version's target_* snapshot is evidence of its commercial target.
 * The recipient_* mirror is mutable legacy send-recipient data and must never
 * be promoted to a historical target based on the current quote's flag.
 *
 * The optional quote argument is retained for call-site compatibility only;
 * a later explicit target selection cannot retroactively prove an older row.
 */
export function trustedVersionTarget_(
  versionRow: any,
  _quoteRow?: any
): { contactId: string | null; name: string | null } {
  if (!versionRow) return { contactId: null, name: null }
  return {
    contactId: versionRow.target_contact_id ?? null,
    name: versionRow.target_name ?? null,
  }
}


export default class QuoteModuleService extends QuoteBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  private async authorizeMutation_(
    operation: QuoteOperation,
    organizationId: string,
    adapter?: QuoteAuthorizationAdapter,
    context?: QuoteMutationContext
  ): Promise<VerifiedQuoteMutation> {
    if (typeof adapter !== "function") {
      throw new Error("QUOTE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    }
    return adapter(operation, organizationId, context)
  }

  private assertActor_(actor: VerifiedQuoteMutation, organizationId: string, operation: QuoteOperation) {
    if (
      actor.organizationId !== organizationId ||
      !actor.personId ||
      !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role) ||
      ((operation === "delete" || operation === "settings" || operation === "approve") && actor.role !== "owner" && actor.grantedViaPermissionGroups !== true)
    ) {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
  }

  private assertNotExpired_(validUntil: unknown) {
    if (isQuoteExpired(validUntil as Date | string | null | undefined)) {
      throw new Error("QUOTE_EXPIRED")
    }
  }

  /** items_json may arrive as a parsed array (MikroORM) or as raw JSON
   * text (Bun raw SQL in PG harness). Normalize both to an array. */
  private coerceItemsJson_(value: unknown): any[] {
    if (Array.isArray(value)) return value
    if (typeof value === "string" && value.trim().length > 0) {
      try {
        const parsed = JSON.parse(value)
        if (Array.isArray(parsed)) return parsed
      } catch {
        return []
      }
    }
    return []
  }

  private async findIdempotentQuote_(
    organizationId: string,
    actorPersonId: string,
    operation: "create" | "clone",
    key: string | undefined,
    payloadHash: string | undefined,
    sharedContext: QuoteMutationContext
  ): Promise<any | null> {
    if (!key) return null
    const rows = await this.listQuoteIdempotencies(
      {
        organization_id: organizationId,
        actor_person_id: actorPersonId,
        operation,
        idempotency_key: key,
      },
      { take: 2 },
      sharedContext
    )
    const hit = (rows || []).find((r: any) => !r.deleted_at)
    if (!hit) return null
    // A reused key is a replay only when its normalized request fingerprint matches.
    // Legacy rows without a fingerprint are deliberately not guessed/replayed.
    if (!hit.quote_id || !payloadHash || hit.payload_hash !== payloadHash) {
      throw new Error("QUOTE_IDEMPOTENCY_CONFLICT")
    }
    const quotes = await this.listQuotes(
      { id: hit.quote_id, organization_id: organizationId },
      { take: 2 },
      sharedContext
    )
    const live = (quotes || []).find((r: any) => !r.deleted_at)
    if (!live) throw new Error("QUOTE_IDEMPOTENCY_CONFLICT")
    const versions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: live.id },
      { order: { version_number: "DESC" }, take: 1 },
      sharedContext
    )
    const latest = (versions || []).find((v: any) => !v.deleted_at)
    return { ...live, versions: latest ? [latest] : [] }
  }

  private async recordIdempotency_(
    organizationId: string,
    actorPersonId: string,
    operation: "create" | "clone",
    key: string | undefined,
    payloadHash: string | undefined,
    quoteId: string,
    sharedContext: QuoteMutationContext
  ) {
    if (!key) return
    if (!payloadHash) throw new Error("QUOTE_IDEMPOTENCY_CONFLICT")
    await this.createQuoteIdempotencies(
      {
        organization_id: organizationId,
        actor_person_id: actorPersonId,
        operation,
        idempotency_key: key,
        payload_hash: payloadHash,
        quote_id: quoteId,
      },
      sharedContext
    )
  }

  private async emitAudit_(
    organizationId: string,
    actor: VerifiedQuoteMutation,
    action:
      | "quote.created"
      | "quote.updated"
      | "quote.version_created"
      | "quote.cloned"
      | "quote.approved"
      | "quote.status_changed"
      | "quote.sent_recorded"
      | "quote.settings_updated"
      | "quote.exported"
      | "quote.deleted",
    resource: "quote" | "quote_settings",
    targetId: string,
    changedFields: string[],
    sharedContext: QuoteMutationContext
  ) {
    const audit = await this.createQuoteAuditEvents(
      {
        module: QUOTE_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action,
        resource,
        target_id: targetId,
        occurred_at: new Date(),
        changed_fields: { fields: changedFields },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== targetId || audit.organization_id !== organizationId) {
      throw new Error("QUOTE_AUDIT_CARDINALITY")
    }
    const outbox = await this.createQuoteAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: QUOTE_SOURCE,
        envelope_version: 1,
        envelope: projectQuoteAudit(audit),
        status: "pending",
        next_attempt_at: null,
      },
      sharedContext
    )
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("QUOTE_OUTBOX_CARDINALITY")
    }
  }

  async listLiveQuotes(
    organizationId: string,
    vehicleId?: string | null,
    options?: {
      limit?: number
      offset?: number
      cursor?: string | null
      useCursor?: boolean
      recipientContactId?: string | null
      targetContactId?: string | null
    },
    // Route-scoped Medusa connection is authoritative for this HTTP request.
    // Module service instances do not guarantee a __pg_connection__ property.
    pageConnection?: QuotePageConnection
  ) {
    const limit = Math.max(1, Math.min(100, Math.trunc(options?.limit ?? 100)))
    const offset = Math.max(0, Math.trunc(options?.offset ?? 0))
    const useCursor = options?.useCursor === true
    const cursor = useCursor ? decodeQuoteCursor(options?.cursor) : null
    const filters: Record<string, unknown> = { organization_id: organizationId, deleted_at: null }
    if (vehicleId) filters.vehicle_id = vehicleId
    // #779 G02: the contact filter selects quotes by commercial TARGET.
    // (Send-recipient history lives in listContactQuoteHistory.) The
    // recipientContactId option name is kept for wire compatibility.
    const targetFilter = options?.targetContactId ?? options?.recipientContactId
    if (targetFilter) filters.target_contact_id = targetFilter

    // DB-level total count remains compatible with the existing list API.
    // Cursor pages no longer use OFFSET for row retrieval.
    const countObj: any = await (this as any).listQuotes(filters, {
      order: { created_at: "DESC", id: "DESC" },
      take: 0,
      skip: 0,
    })
    let total: number
    if (Array.isArray(countObj) && Array.isArray(countObj[0]) && typeof countObj[1] === "number") {
      total = Number(countObj[1])
    } else if (Array.isArray(countObj) && countObj.length > 0 && countObj[0] && typeof countObj[0].count === "number") {
      total = Number(countObj[0].count)
    } else if (!Array.isArray(countObj) && typeof countObj?.count === "number") {
      total = Number(countObj.count)
    } else {
      // Adapter without count support: exact total requires a full scan.
      // Only reached with stubbed adapters; real Medusa registration
      // returns the count tuple above. Scan in bounded batches.
      let scanned = 0
      let scanSkip = 0
      while (true) {
        const batch: any = await this.listQuotes(filters, {
          order: { created_at: "DESC", id: "DESC" },
          take: 200,
          skip: scanSkip,
        })
        const rows: any[] = Array.isArray(batch?.[0]) ? batch[0] : batch || []
        if (!Array.isArray(rows) || rows.length === 0) break
        scanned += rows.filter((r: any) => !r.deleted_at).length
        if (rows.length < 200) break
        scanSkip += rows.length
      }
      total = scanned
    }

    let pageRows: any[] = []
    let hasMore = false
    let nextCursor: string | null = null
    if (useCursor) {
      const executor = resolveQuoteHistoryExecutor_(
        {},
        pageConnection ?? (this as any).__pg_connection__,
        (this as any).baseRepository_,
        (this as any).quoteListPgExecute_,
      )
      const cursorTime = cursor?.t ?? null
      const cursorId = cursor?.id ?? null
      const fetched: any[] = await executor.execute(QUOTE_LIVE_PAGE_SQL, [
        organizationId,
        vehicleId ?? null,
        vehicleId ?? null,
        targetFilter ?? null,
        targetFilter ?? null,
        cursorTime,
        cursorTime,
        cursorId,
        limit + 1,
      ])
      const liveFetched = (fetched || []).filter((row: any) => row && !row.deleted_at)
      hasMore = liveFetched.length > limit
      pageRows = liveFetched.slice(0, limit)
      const last = pageRows[pageRows.length - 1]
      const lastCursorTime = last && typeof last._cursor_created_at === "string" &&
        Number.isFinite(Date.parse(last._cursor_created_at))
        ? last._cursor_created_at
        : null
      // Never downgrade cursor precision to JavaScript Date milliseconds:
      // the SQL projection is the ordering authority for this page.
      if (hasMore && (!last || !lastCursorTime || !last.id)) {
        throw new Error("QUOTE_CURSOR_ROW_INVALID")
      }
      nextCursor = hasMore && last
        ? encodeQuoteCursor({ t: lastCursorTime!, id: String(last.id) })
        : null
    } else {
      // Backward-compatible offset path for older clients. New workspace
      // clients use the keyset path above so concurrent inserts cannot shift
      // an already-issued continuation page.
      const pageResult: any = await this.listQuotes(filters, {
        order: { created_at: "DESC", id: "DESC" },
        take: limit,
        skip: offset,
      })
      pageRows = (Array.isArray(pageResult?.[0]) ? pageResult[0] : pageResult) || []
      hasMore = offset + pageRows.filter((r: any) => !r.deleted_at).length < total
    }

    const livePage = pageRows.filter((r: any) => !r.deleted_at)
    const quoteIds = livePage.map((q: any) => q.id)
    const byQuote = await this.loadVersionsForPage_(organizationId, quoteIds)

    // Expiry is a time-derived presentation state, not a background write.
    // Keep the persisted lifecycle status unchanged so historical state,
    // append-only audit records and the transition matrix remain intact.
    const observedAt = new Date()

    return {
      quotes: livePage.map((q: any) => {
        // The private microsecond cursor value is used only to issue the next
        // page and must not leak into the workspace DTO.
        const { _cursor_created_at: _cursorCreatedAt, ...quote } = q
        return {
          ...quote,
          effective_status: effectiveQuoteStatus_(q, observedAt),
          versions: (byQuote.get(q.id) ?? []).map((version: any) => ({
            ...version,
            effective_status: effectiveQuoteStatus_(version, observedAt),
          })),
        }
      }),
      total,
      limit,
      offset: useCursor ? 0 : offset,
      has_more: hasMore,
      next_cursor: useCursor ? nextCursor : null,
    }
  }

  private async loadVersionsForPage_(organizationId: string, quoteIds: string[]): Promise<Map<string, any[]>> {
    const byQuote = new Map<string, any[]>()
    if (quoteIds.length === 0) return byQuote
    let vSkip = 0
    while (true) {
      const vBatch = await this.listQuoteVersions(
        { organization_id: organizationId, quote_id: quoteIds },
        { order: { version_number: "DESC" }, take: 200, skip: vSkip }
      )
      const rows: any[] = Array.isArray((vBatch as any)?.[0]) ? (vBatch as any)[0] : (vBatch as any) || []
      if (!Array.isArray(rows) || rows.length === 0) break
      for (const v of rows) {
        if (v.deleted_at) continue
        const arr = byQuote.get(v.quote_id) ?? []
        arr.push(v)
        byQuote.set(v.quote_id, arr)
      }
      if (rows.length < 200) break
      vSkip += rows.length
    }
    return byQuote
  }

  /**
   * #779 G04: append-only send history with cursor pagination over
   * (sent_at ASC, id ASC) via a DB-level keyset predicate
   * (sent_at,id) > cursor tuple, one bounded query per page, so large
   * histories are fully reachable without offset drift under
   * concurrent inserts (new rows land after the cursor in ASC order).
   */
  async listQuoteSendHistory(
    organizationId: string,
    quoteId: string,
    options?: { cursor?: string | null; limit?: number }
  ) {
    const limit = clampPageLimit_(options?.limit)
    const cursor = decodeQuoteCursor(options?.cursor)
    // Category B1 closure: DB-level keyset predicate over the
    // (sent_at, id) tuple — one bounded query per page (limit+1 to
    // detect has_more), stable under concurrent appends because new
    // ASC rows always land after the cursor.
    const filters: Record<string, unknown> = { organization_id: organizationId, quote_id: quoteId, deleted_at: null }
    if (cursor) {
      filters.$or = [
        { sent_at: { $gt: new Date(cursor.t) } },
        { sent_at: new Date(cursor.t), id: { $gt: cursor.id } },
      ]
    }
    const rows = await this.listQuoteSends(
      filters,
      { order: { sent_at: "ASC", id: "ASC" }, take: limit + 1 }
    )
    const fetched: any[] = (Array.isArray((rows as any)?.[0]) ? (rows as any)[0] : (rows as any) || [])
      .filter((r: any) => r && !r.deleted_at)
    const sends = fetched.slice(0, limit)
    const hasMore = fetched.length > limit
    const last = sends[sends.length - 1]
    return {
      sends,
      has_more: hasMore,
      next_cursor: hasMore && last ? encodeQuoteCursor({ t: cursorTimeOf(last.sent_at), id: String(last.id) }) : null,
    }
  }

  /**
   * #779 G02+G04: Rehber contact quote history as ONE card per quote.
   * A quote appears when the contact is its commercial TARGET and/or
   * a SEND RECIPIENT; `relation` distinguishes target/recipient/both
   * and `sends` carries this contact's send rows for the quote.
   * Cursor pagination over (created_at DESC, id DESC) at quote level.
   */
  @InjectTransactionManager()
  async listContactQuoteHistory(
    organizationId: string,
    contactId: string,
    options?: { cursor?: string | null; limit?: number },
    @MedusaContext() sharedContext?: QuoteMutationContext
  ) {
    const limit = clampPageLimit_(options?.limit)
    const cursor = decodeQuoteCursor(options?.cursor)
    const executor = resolveQuoteHistoryExecutor_(
      sharedContext,
      (this as any).__pg_connection__,
      (this as any).baseRepository_,
      (this as any).quoteHistoryPgExecute_,
    )
    const cursorT = cursor?.t ?? null
    const cursorId = cursor?.id ?? null
    // Placeholder order mirrors QUOTE_CONTACT_HISTORY_PAGE_SQL exactly:
    // EXISTS(recipient) / org / target / EXISTS(recipient) / cursor-null /
    // cursor-ts / cursor-id / limit+1 / outer-join org.
    const pageRows: any[] = await executor.execute(QUOTE_CONTACT_HISTORY_PAGE_SQL, [
      contactId,
      organizationId,
      contactId,
      contactId,
      cursorT,
      cursorT,
      cursorId,
      limit + 1,
      organizationId,
    ])
    const fetched = (Array.isArray(pageRows) ? pageRows : []).filter((r: any) => r && !r.deleted_at)
    const page = fetched.slice(0, limit)
    const hasMore = fetched.length > limit
    const last = page[page.length - 1]

    const quotes: any[] = []
    if (page.length > 0) {
      const pageIds = page.map((r: any) => String(r.id))
      // Dynamic IN (?,…) expansion: MikroORM formatQuery would expand a
      // JS array param into a comma list, breaking ANY(?::text[]).
      const sendsSql = QUOTE_CONTACT_HISTORY_SENDS_PREFIX +
        pageIds.map(() => "?").join(",") +
        `) ORDER BY "sent_at" ASC, "id" ASC;`
      const sendRows: any[] = await executor.execute(sendsSql, [
        organizationId,
        contactId,
        ...pageIds,
      ])
      const sendsByQuote = new Map<string, any[]>()
      for (const s of Array.isArray(sendRows) ? sendRows : []) {
        if (!s || s.deleted_at) continue
        const arr = sendsByQuote.get(String(s.quote_id)) ?? []
        arr.push(s)
        sendsByQuote.set(String(s.quote_id), arr)
      }
      const observedAt = new Date()
      for (const r of page) {
        const { _is_recipient, ...q } = r
        const isTarget = q.target_contact_id != null && String(q.target_contact_id) === contactId
        const isRecipient = _is_recipient === true || _is_recipient === "t"
        quotes.push({
          ...q,
          effective_status: effectiveQuoteStatus_(q, observedAt),
          relation: isTarget && isRecipient ? "both" : isTarget ? "target" : "recipient",
          sends: sendsByQuote.get(String(q.id)) ?? [],
        })
      }
    }
    const lastCursorTime = last && typeof last._cursor_created_at === "string" &&
      Number.isFinite(Date.parse(last._cursor_created_at))
      ? last._cursor_created_at
      : last ? cursorTimeOf(last.created_at) : null
    return {
      quotes,
      has_more: hasMore,
      next_cursor: hasMore && last && lastCursorTime
        ? encodeQuoteCursor({ t: lastCursorTime, id: String(last.id) })
        : null,
    }
  }
  async getOrgSettings(organizationId: string) {
    const rows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 })
    const live = (rows || []).filter((r: any) => !r.deleted_at)
    if (live.length === 1) return live[0]
    return {
      organization_id: organizationId,
      default_validity_business_days: 7,
      default_draft_watermark: true,
      watermark_text: "TASLAK",
      next_sequence: 1,
    }
  }

  @InjectTransactionManager()
  async updateOrgSettings(
    organizationId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = updateSettingsSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_quote_org_settings'), hashtext(?))`,
      [organizationId]
    )
    await manager.execute(
      `SELECT id FROM da_quote_org_settings WHERE organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [organizationId]
    )
    const actor = await this.authorizeMutation_("settings", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "settings")
    const existingRows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (existingRows || []).find((r: any) => !r.deleted_at)
    const updated = existing
      ? await this.updateQuoteOrgSettings(
          {
            id: existing.id,
            default_validity_business_days: parsed.default_validity_business_days,
            default_draft_watermark: parsed.default_draft_watermark,
            watermark_text: parsed.watermark_text,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      : await this.createQuoteOrgSettings(
          {
            organization_id: organizationId,
            default_validity_business_days: parsed.default_validity_business_days,
            default_draft_watermark: parsed.default_draft_watermark,
            watermark_text: parsed.watermark_text,
            next_sequence: 1,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.settings_updated",
      "quote_settings",
      updated.id,
      ["default_validity_business_days", "default_draft_watermark", "watermark_text"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async createQuote(
    organizationId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    companySnapshot?: QuoteCompanySnapshot,
    vehicleSnapshot?: QuoteVehicleSnapshot
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = createQuoteSchema.parse(input)
    const snapshot = companySnapshotSchema.parse(companySnapshot ?? {})
    const vehicleSnap = quoteVehicleSnapshotSchema.parse(vehicleSnapshot ?? {})
    const targetContactId = parsed.target_contact_id ?? parsed.recipient_contact_id ?? null
    const targetName = parsed.recipient_name ?? null
    const totals = normalizeQuoteItems(parsed.items)
    const idempotencyPayloadHash = parsed.idempotency_key ? quoteIdempotencyHash_({
      vehicle_id: parsed.vehicle_id ?? null,
      title: parsed.title,
      items: totals.items,
      validity_business_days: parsed.validity_business_days ?? null,
      draft_watermark_enabled: parsed.draft_watermark_enabled ?? null,
      watermark_text: parsed.watermark_text ?? null,
      target_contact_id: targetContactId,
      recipient_name: targetName,
      notes: parsed.notes ?? null,
    }) : undefined
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "create")
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_quote_org_settings'), hashtext(?))`,
      [organizationId]
    )
    await manager.execute(
      `SELECT id FROM da_quote_org_settings WHERE organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [organizationId]
    )
    const actor = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "create")

    if (parsed.idempotency_key) {
      const existing = await this.findIdempotentQuote_(organizationId, actor.personId, "create", parsed.idempotency_key, idempotencyPayloadHash, sharedContext)
      if (existing) return existing
    }

    const settingsRows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 }, sharedContext)
    const settings = (settingsRows || []).find((r: any) => !r.deleted_at)
    const seq = settings ? Number(settings.next_sequence || 1) : 1
    if (settings) {
      await this.updateQuoteOrgSettings({ id: settings.id, next_sequence: seq + 1 }, sharedContext)
    } else {
      await this.createQuoteOrgSettings(
        {
          organization_id: organizationId,
          default_validity_business_days: 7,
          default_draft_watermark: true,
          watermark_text: "TASLAK",
          next_sequence: 2,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
    }

    const validityDays = parsed.validity_business_days ?? settings?.default_validity_business_days ?? 7
    const draftWatermark = parsed.draft_watermark_enabled ?? settings?.default_draft_watermark ?? true
    const watermarkText = parsed.watermark_text ?? settings?.watermark_text ?? "TASLAK"
    const validUntil = addBusinessDaysIstanbul(new Date(), validityDays)
    const year = istanbulCalendarYear(new Date())
    const quoteNumber = `TKL-${year}-${String(seq).padStart(4, "0")}`

    const quote = await this.createQuotes(
      {
        organization_id: organizationId,
        vehicle_id: parsed.vehicle_id ?? null,
        quote_number: quoteNumber,
        title: parsed.title,
        status: "draft",
        currency: "TRY",
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        validity_business_days: validityDays,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: targetName,
        recipient_contact_id: targetContactId,
        target_contact_id: targetContactId,
        target_name: targetName,
        target_legacy_unknown: false,
        recipient_channel: null,
        approved_by_person_id: null,
        approved_at: null,
        approved_version: null,
        sent_at: null,
        sent_by_person_id: null,
        cloned_from_quote_id: null,
        active_version: 1,
        created_by_person_id: actor.personId,
        notes: parsed.notes ?? null,
      },
      sharedContext
    )

    const version = await this.createQuoteVersions(
      {
        organization_id: organizationId,
        quote_id: quote.id,
        version_number: 1,
        status: "draft",
        title: parsed.title,
        items_json: totals.items,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: targetName,
        recipient_contact_id: targetContactId,
        target_contact_id: targetContactId,
        target_name: targetName,
        vehicle_id: parsed.vehicle_id ?? null,
        vehicle_plate: vehicleSnap.plate ?? null,
        vehicle_vin: vehicleSnap.vin ?? null,
        vehicle_make: vehicleSnap.make ?? null,
        vehicle_model: vehicleSnap.model ?? null,
        vehicle_model_year: vehicleSnap.model_year ?? null,
        vehicle_label: vehicleSnap.label ?? null,
        approved_by_person_id: null,
        approved_at: null,
        approved_version: null,
        sent_at: null,
        sent_by_person_id: null,
        recipient_channel: null,
        company_legal_name: snapshot.legal_name ?? null,
        company_tax_identifier: snapshot.tax_identifier ?? null,
        company_phone: snapshot.phone ?? null,
        company_address: snapshot.address ?? null,
        notes: parsed.notes ?? null,
        created_by_person_id: actor.personId,
      },
      sharedContext
    )

    await this.recordIdempotency_(organizationId, actor.personId, "create", parsed.idempotency_key, idempotencyPayloadHash, quote.id, sharedContext)

    await this.emitAudit_(
      organizationId,
      actor,
      "quote.created",
      "quote",
      quote.id,
      ["title", "items", "valid_until", "draft_watermark_enabled"],
      sharedContext
    )

    return { ...quote, versions: [version] }
  }

  @InjectTransactionManager()
  async updateQuoteVersion(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    companySnapshot?: QuoteCompanySnapshot,
    vehicleSnapshot?: QuoteVehicleSnapshot
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = updateQuoteSchema.parse(input)
    const snapshotProvided = companySnapshot !== undefined
    const snapshot = companySnapshotSchema.parse(companySnapshot ?? {})
    const vehicleSnap = quoteVehicleSnapshotSchema.parse(vehicleSnapshot ?? {})
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    // #761/GAP-FND-INT-03: pre-lock authorization — never disclose existence,
    // version or validation state to unauthorized callers. L-point below stays.
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")

    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }

    const existingVersions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId },
      { order: { version_number: "DESC" }, take: 5 },
      sharedContext
    )
    const latestVersion = (existingVersions || []).find((v: any) => !v.deleted_at)
    if (!latestVersion) throw new Error("QUOTE_VERSION_NOT_FOUND")
    const totals = parsed.items
      ? normalizeQuoteItems(parsed.items)
      : {
          items: this.coerceItemsJson_(latestVersion.items_json),
          subtotal_kurus: latestVersion.subtotal_kurus ?? existing.subtotal_kurus,
          tax_kurus: latestVersion.tax_kurus ?? existing.tax_kurus,
          total_kurus: latestVersion.total_kurus ?? existing.total_kurus,
        }
    if (!Array.isArray(totals.items) || totals.items.length === 0) {
      throw new Error("QUOTE_ITEMS_REQUIRED")
    }
    const nextVersionNumber = Number(existing.active_version || 1) + 1
    const validityDays = parsed.validity_business_days ?? existing.validity_business_days
    // A genuinely changed day-count recalculates from now. Re-sending the
    // existing value is not a renewal: same-count renewal requires the explicit
    // flag so API clients cannot extend expiry by echoing an unchanged form field.
    const validityDaysChanged = parsed.validity_business_days !== undefined &&
      Number(parsed.validity_business_days) !== Number(existing.validity_business_days)
    const shouldRenewValidity = validityDaysChanged || parsed.renew_validity === true
    const validUntil = shouldRenewValidity
      ? addBusinessDaysIstanbul(new Date(), validityDays)
      : existing.valid_until
    const draftWatermark = parsed.draft_watermark_enabled ?? existing.draft_watermark_enabled
    const watermarkText = parsed.watermark_text ?? existing.watermark_text
    const title = parsed.title ?? existing.title
    const notes = parsed.notes !== undefined ? parsed.notes : existing.notes

    const targetContactProvided = parsed.target_contact_id !== undefined || parsed.recipient_contact_id !== undefined
    const existingUnknown = quoteHasUnknownLegacyTarget_(existing)
    const trustedExisting = trustedQuoteTarget_(existing)
    const nextContactId = targetContactProvided
      ? (parsed.target_contact_id ?? parsed.recipient_contact_id ?? null)
      : trustedExisting.contactId
    const nextTargetName =
      parsed.recipient_name !== undefined
        ? parsed.recipient_name
        : targetContactProvided
          ? null
          : trustedExisting.name
    // Unknown stays unknown until this version has an actual contact ID.
    // Sending target_contact_id:null only clears the contact; it is not proof
    // of the historical recipient mirror and must not unlock old versions.
    const nextLegacyUnknown = existingUnknown && !nextContactId
    const nextVehicleId =
      parsed.vehicle_id !== undefined ? parsed.vehicle_id : existing.vehicle_id
    if (!nextVehicleId && !nextContactId) {
      throw new Error("QUOTE_TARGET_REQUIRED")
    }
    // #779 G01: vehicle snapshot for the new version. An explicit
    // vehicle change takes the freshly resolved snapshot; an unchanged
    // vehicle carries the previous version's snapshot verbatim (never
    // re-read from the live vehicle row).
    const vehicleChanged = parsed.vehicle_id !== undefined && parsed.vehicle_id !== (existing.vehicle_id ?? null)
    // #779 G01 (Denetçi A4): a pre-G01 quote edited for the first time
    // carries an all-null vehicle snapshot. The new version must capture
    // the route-verified snapshot even when the vehicle itself is
    // unchanged — otherwise every later version stays vehicle-less.
    // (Older versions keep their nulls; render never falls back live.)
    const previousHasNoVehicleSnapshot = !latestVersion.vehicle_plate && !latestVersion.vehicle_vin
      && !latestVersion.vehicle_make && !latestVersion.vehicle_model
      && latestVersion.vehicle_model_year == null && !latestVersion.vehicle_label
    const captureVehicleSnapshot = vehicleChanged || (Boolean(nextVehicleId) && previousHasNoVehicleSnapshot)
    const nextVehicleSnapshot = captureVehicleSnapshot
      ? {
          vehicle_plate: nextVehicleId ? (vehicleSnap.plate ?? null) : null,
          vehicle_vin: nextVehicleId ? (vehicleSnap.vin ?? null) : null,
          vehicle_make: nextVehicleId ? (vehicleSnap.make ?? null) : null,
          vehicle_model: nextVehicleId ? (vehicleSnap.model ?? null) : null,
          vehicle_model_year: nextVehicleId ? (vehicleSnap.model_year ?? null) : null,
          vehicle_label: nextVehicleId ? (vehicleSnap.label ?? null) : null,
        }
      : {
          vehicle_plate: latestVersion.vehicle_plate ?? null,
          vehicle_vin: latestVersion.vehicle_vin ?? null,
          vehicle_make: latestVersion.vehicle_make ?? null,
          vehicle_model: latestVersion.vehicle_model ?? null,
          vehicle_model_year: latestVersion.vehicle_model_year ?? null,
          vehicle_label: latestVersion.vehicle_label ?? null,
        }
    // #779 G03: a route-provided snapshot is authoritative for the new
    // version (nulls included); per-field fallback to the previous
    // version only applies to service-direct calls without a snapshot.
    const nextCompanySnapshot = snapshotProvided
      ? {
          company_legal_name: snapshot.legal_name ?? null,
          company_tax_identifier: snapshot.tax_identifier ?? null,
          company_phone: snapshot.phone ?? null,
          company_address: snapshot.address ?? null,
        }
      : {
          company_legal_name: snapshot.legal_name ?? latestVersion.company_legal_name ?? null,
          company_tax_identifier: snapshot.tax_identifier ?? latestVersion.company_tax_identifier ?? null,
          company_phone: snapshot.phone ?? latestVersion.company_phone ?? null,
          company_address: snapshot.address ?? latestVersion.company_address ?? null,
        }
    const resetToDraft = existing.status !== "draft"

    const updated = await this.updateQuotes(
      {
        id: existing.id,
        ...(resetToDraft
          ? {
              status: "draft",
              approved_by_person_id: null,
              approved_at: null,
              approved_version: null,
              sent_at: null,
              sent_by_person_id: null,
              recipient_channel: null,
            }
          : {}),
        title,
        vehicle_id: nextVehicleId,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        validity_business_days: validityDays,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: nextTargetName,
        recipient_contact_id: nextContactId,
        target_contact_id: nextContactId,
        target_name: nextTargetName,
        target_legacy_unknown: nextLegacyUnknown,
        notes,
        active_version: nextVersionNumber,
      },
      sharedContext
    )

    const newVersion = await this.createQuoteVersions(
      {
        organization_id: organizationId,
        quote_id: existing.id,
        version_number: nextVersionNumber,
        status: "draft",
        title,
        items_json: totals.items,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: nextTargetName,
        recipient_contact_id: nextContactId,
        target_contact_id: nextContactId,
        target_name: nextTargetName,
        vehicle_id: nextVehicleId,
        ...nextVehicleSnapshot,
        approved_by_person_id: null,
        approved_at: null,
        approved_version: null,
        sent_at: null,
        sent_by_person_id: null,
        recipient_channel: null,
        ...nextCompanySnapshot,
        notes,
        created_by_person_id: actor.personId,
      },
      sharedContext
    )

    await this.emitAudit_(
      organizationId,
      actor,
      "quote.version_created",
      "quote",
      existing.id,
      // DA-QUOTE-REPAIR Denetçi A1: when the edit carries an explicit
      // target choice, name it in changed_fields so the forward repair
      // migration (Migration20261215000001 explicit CTE) can tell a
      // deliberate re-target from a send-overwritten legacy backfill.
      // Historically this list was hardcoded without the field, which
      // made the repair's explicit-choice protection vacuous in
      // production (only PG16 seeds injected it).
      [
        "active_version",
        "title",
        "items",
        "total_kurus",
        ...(parsed.validity_business_days !== undefined ? ["validity_business_days"] : []),
        ...(shouldRenewValidity ? ["valid_until"] : []),
        ...(targetContactProvided ? ["recipient_contact_id"] : []),
      ],
      sharedContext
    )
    return { ...updated, latest_version: newVersion }
  }

  @InjectTransactionManager()
  async cloneQuote(
    organizationId: string,
    sourceQuoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    options?: { idempotencyKey?: string; companySnapshot?: QuoteCompanySnapshot }
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    // #779/N2: pre-lock authorization before any read (existence oracle fix).
    const preAuth = await this.authorizeMutation_("clone", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "clone")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [sourceQuoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: sourceQuoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const source = (rows || []).find((r: any) => !r.deleted_at)
    if (!source) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("clone", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "clone")
    const idempotencyKey = options?.idempotencyKey === undefined
      ? undefined
      : idempotencyKeySchema.parse(options.idempotencyKey)
    const idempotencyPayloadHash = idempotencyKey
      ? quoteIdempotencyHash_({ source_quote_id: sourceQuoteId })
      : undefined

    if (idempotencyKey) {
      // Serialize competing clone requests that reuse the same key, even
      // when they target different source quote rows.
      await manager.execute(
        `SELECT pg_advisory_xact_lock(hashtext('da_quote_idempotency'), hashtext(?))`,
        [`${organizationId}:${actor.personId}:clone:${idempotencyKey}`]
      )
      const existing = await this.findIdempotentQuote_(
        organizationId,
        actor.personId,
        "clone",
        idempotencyKey,
        idempotencyPayloadHash,
        sharedContext
      )
      if (existing) return existing
    }

    const versions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: sourceQuoteId },
      { order: { version_number: "DESC" }, take: 5 },
      sharedContext
    )
    const latest = (versions || []).find((v: any) => !v.deleted_at)
    if (!latest || this.coerceItemsJson_(latest.items_json).length === 0) {
      throw new Error("QUOTE_ITEMS_REQUIRED")
    }
    const baseTitle = String(source.title ?? "").slice(0, 152).trimEnd() || "Teklif"
    if (!source.vehicle_id && quoteHasUnknownLegacyTarget_(source)) {
      throw new Error("QUOTE_TARGET_REQUIRED")
    }
    const sourceTarget = trustedQuoteTarget_(source)
    const cloned = await this.createQuote(
      organizationId,
      {
        vehicle_id: source.vehicle_id ?? null,
        title: `${baseTitle} (Kopya)`,
        items: this.coerceItemsJson_(latest.items_json).map((it: any) => ({
          description: it.description,
          part_code: it.part_code ?? null,
          quantity: it.quantity,
          unit_price_kurus: it.unit_price_kurus,
          tax_rate_bps: it.tax_rate_bps ?? 2000,
        })),
        recipient_name: sourceTarget.name,
        recipient_contact_id: sourceTarget.contactId,
        notes: source.notes ?? null,
      },
      adapter,
      sharedContext,
      options?.companySnapshot,
      // #779 G01/G02: clone carries the source latest version's vehicle
      // snapshot and target (never a send recipient, never live vehicle).
      {
        plate: latest.vehicle_plate ?? null,
        vin: latest.vehicle_vin ?? null,
        make: latest.vehicle_make ?? null,
        model: latest.vehicle_model ?? null,
        model_year: latest.vehicle_model_year ?? null,
        label: latest.vehicle_label ?? null,
      }
    )
    const updatedClone = await this.updateQuotes(
      { id: cloned.id, cloned_from_quote_id: source.id },
      sharedContext
    )
    await this.recordIdempotency_(organizationId, actor.personId, "clone", idempotencyKey, idempotencyPayloadHash, cloned.id, sharedContext)
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.cloned",
      "quote",
      cloned.id,
      ["cloned_from_quote_id"],
      sharedContext
    )
    return { ...updatedClone, versions: cloned.versions }
  }

  @InjectTransactionManager()
  async approveQuote(
    organizationId: string,
    quoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    input?: unknown
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = approveQuoteSchema.parse(input ?? {})
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("approve", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "approve")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("approve", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "approve")
    if (Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    if (existing.status !== "draft") {
      throw new Error("QUOTE_APPROVAL_INVALID_STATE")
    }
    // #779 owner decision: four-eyes approval.
    if (actor.personId === existing.created_by_person_id) {
      throw new Error("QUOTE_SELF_APPROVAL_FORBIDDEN")
    }
    this.assertNotExpired_(existing.valid_until)
    // #779 G03: official approval requires a complete company snapshot
    // on the version being approved. Drafts stay editable meanwhile.
    const activeVersions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId, version_number: Number(existing.active_version || 1) },
      { take: 2 },
      sharedContext
    )
    const activeVersionRow = (activeVersions || []).find((v: any) => !v.deleted_at)
    if (!activeVersionRow) throw new Error("QUOTE_VERSION_NOT_FOUND")
    assertQuoteCompanyComplete_(activeVersionRow)
    const updated = await this.updateQuotes(
      {
        id: existing.id,
        status: "approved",
        target_legacy_unknown: quoteHasUnknownLegacyTarget_(existing)
          ? true
          : (existing.target_legacy_unknown ?? false),
        approved_by_person_id: actor.personId,
        approved_at: new Date(),
        approved_version: Number(existing.active_version || 1),
      },
      sharedContext
    )
    await this.syncActiveVersion_(
      organizationId,
      existing.id,
      Number(existing.active_version || 1),
      { status: "approved", approved_by_person_id: actor.personId, approved_at: new Date(), approved_version: Number(existing.active_version || 1) },
      sharedContext
    )
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.approved",
      "quote",
      existing.id,
      ["status", "approved_by_person_id", "approved_at", "approved_version"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async transitionStatus(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = transitionQuoteSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    // Strict matrix (#779): transitionStatus can never set sent/approved/draft.
    const allowed = QUOTE_TRANSITIONS[String(existing.status)] ?? []
    if (!allowed.includes(parsed.status)) {
      throw new Error("QUOTE_INVALID_TRANSITION")
    }
    // Accepted/rejected are commercial responses to a still-valid offer.
    // The read projection alone is not a security boundary: enforce expiry
    // here as well so direct API calls cannot accept/reject an expired quote.
    if ((parsed.status === "accepted" || parsed.status === "rejected") && isQuoteExpired(existing.valid_until)) {
      throw new Error("QUOTE_EXPIRED")
    }
    // Post-send cancel requires Owner/Admin (#779 decision).
    if (parsed.status === "cancelled" && existing.status === "sent" && actor.role === "member") {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
    const updated = await this.updateQuotes(
      { id: existing.id, status: parsed.status },
      sharedContext
    )
    await this.syncActiveVersion_(organizationId, existing.id, Number(existing.active_version || 1), { status: parsed.status }, sharedContext)
    await this.emitAudit_(organizationId, actor, "quote.status_changed", "quote", existing.id, ["status"], sharedContext)
    return updated
  }

  private async syncActiveVersion_(
    organizationId: string,
    quoteId: string,
    versionNumber: number,
    // #779 G02: version patches may carry lifecycle state only.
    // Target and vehicle snapshot fields are immutable once written.
    patch: {
      status?: string
      recipient_channel?: string | null
      approved_by_person_id?: string | null
      approved_at?: Date | null
      approved_version?: number | null
      sent_at?: Date | null
      sent_by_person_id?: string | null
    },
    sharedContext: QuoteMutationContext
  ) {
    const rows = await this.listQuoteVersions(
      { quote_id: quoteId, organization_id: organizationId, version_number: versionNumber },
      { take: 2 },
      sharedContext
    )
    const activeVer = (rows || []).find((v: any) => !v.deleted_at)
    if (activeVer?.id) {
      await this.updateQuoteVersions({ id: activeVer.id, ...patch }, sharedContext)
    }
  }

  @InjectTransactionManager()
  async recordSend(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = recordSendSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("send", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "send")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("send", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "send")
    if (Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    if (existing.status !== "approved" && existing.status !== "sent") {
      throw new Error("QUOTE_APPROVAL_REQUIRED")
    }
    this.assertNotExpired_(existing.valid_until)
    // #779 G02: the send recipient is recorded ONLY on the append-only
    // QuoteSend row. It never rewrites the quote/version target
    // (target_* or legacy recipient_* mirror columns).
    const sendRecipientContactId =
      parsed.recipient_contact_id !== undefined ? parsed.recipient_contact_id : null
    const targetContactId = trustedQuoteTarget_(existing).contactId
    if (!existing.vehicle_id && !targetContactId && !sendRecipientContactId) {
      throw new Error("QUOTE_TARGET_REQUIRED")
    }
    // #779 G03: an official send requires a complete company snapshot
    // on the active version.
    const activeVersions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId, version_number: Number(existing.active_version || 1) },
      { take: 2 },
      sharedContext
    )
    const activeVersionRow = (activeVersions || []).find((v: any) => !v.deleted_at)
    if (!activeVersionRow) throw new Error("QUOTE_VERSION_NOT_FOUND")
    assertQuoteCompanyComplete_(activeVersionRow)
    // #779 G02 idempotency: a replay with the same key returns the
    // current quote without appending a duplicate send row. (The
    // per-quote row lock above serializes concurrent replays; the
    // partial unique index is the storage backstop.)
    if (parsed.idempotency_key) {
      const priorSends = await this.listQuoteSends(
        { organization_id: organizationId, quote_id: existing.id, idempotency_key: parsed.idempotency_key },
        { take: 2 },
        sharedContext
      )
      const prior = (priorSends || []).find((s: any) => !s.deleted_at)
      if (prior) {
        // Category B2 closure: same key with a DIFFERENT payload is a
        // client key-reuse bug, surfaced as conflict instead of silently
        // returning the prior send's quote state.
        const samePayload =
          (prior.recipient_contact_id ?? null) === (sendRecipientContactId ?? null) &&
          (prior.recipient_channel ?? null) === (parsed.recipient_channel ?? null) &&
          (prior.recipient_name ?? null) === (parsed.recipient_name ?? null) &&
          // Replay after the quote moved to a new version is also a
          // conflict: the stored send pins its own version_number.
          Number(prior.version_number ?? 0) === Number(existing.active_version || 1)
        if (!samePayload) throw new Error("QUOTE_SEND_IDEMPOTENCY_CONFLICT")
        return existing
      }
    }
    const sentAt = new Date()
    await this.createQuoteSends(
      {
        organization_id: organizationId,
        quote_id: existing.id,
        version_number: Number(existing.active_version || 1),
        recipient_name: parsed.recipient_name,
        recipient_contact_id: sendRecipientContactId,
        recipient_channel: parsed.recipient_channel,
        sent_at: sentAt,
        sent_by_person_id: actor.personId,
        idempotency_key: parsed.idempotency_key ?? null,
      },
      sharedContext
    )
    const updated = await this.updateQuotes(
      {
        id: existing.id,
        status: "sent",
        recipient_channel: parsed.recipient_channel,
        sent_at: sentAt,
        sent_by_person_id: actor.personId,
      },
      sharedContext
    )
    await this.syncActiveVersion_(
      organizationId,
      existing.id,
      Number(existing.active_version || 1),
      {
        status: "sent",
        recipient_channel: parsed.recipient_channel,
        sent_at: sentAt,
        sent_by_person_id: actor.personId,
      },
      sharedContext
    )
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.sent_recorded",
      "quote",
      existing.id,
      ["status", "recipient_channel", "sent_at", "send_recipient_contact_id"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async exportQuoteDocument(
    organizationId: string,
    quoteId: string,
    format: "pdf" | "jpg",
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    options?: { versionNumber?: number }
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const actor = await this.authorizeMutation_("export", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "export")
    // #779/Q29: advisory lock serializes renders per quote (bounded concurrency).
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_quote_export'), hashtext(?))`,
      [`${organizationId}:${quoteId}`]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const quote = (rows || []).find((r: any) => !r.deleted_at)
    if (!quote) throw new Error("QUOTE_NOT_FOUND")
    const targetVersion = options?.versionNumber ?? Number(quote.active_version || 1)
    const versions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId, version_number: targetVersion },
      { take: 2 },
      sharedContext
    )
    const versionRow = (versions || []).find((v: any) => !v.deleted_at)
    if (!versionRow) throw new Error("QUOTE_NOT_FOUND")
    const isActive = targetVersion === Number(quote.active_version || 1)
    const renderStatus = isActive ? quote.status : (versionRow.status ?? "draft")
    // #779 G03: official (non-draft) documents require a complete
    // company snapshot on THIS version; drafts render with whatever
    // fields exist (missing fields are skipped, never invented).
    if (renderStatus !== "draft") {
      assertQuoteCompanyComplete_(versionRow)
    }
    const renderInput = {
      quote_number: quote.quote_number,
      title: versionRow.title ?? quote.title,
      status: renderStatus,
      currency: quote.currency,
      active_version: targetVersion,
      subtotal_kurus: versionRow.subtotal_kurus ?? quote.subtotal_kurus,
      tax_kurus: versionRow.tax_kurus ?? quote.tax_kurus,
      total_kurus: versionRow.total_kurus ?? quote.total_kurus,
      valid_until: versionRow.valid_until ?? quote.valid_until,
      draft_watermark_enabled: versionRow.draft_watermark_enabled ?? quote.draft_watermark_enabled,
      watermark_text: versionRow.watermark_text ?? quote.watermark_text,
      // #779 G01: vehicle block comes solely from this version's
      // snapshot; live vehicle rows are never consulted at export.
      vehicle_id: versionRow.vehicle_id ?? null,
      vehicle_plate: versionRow.vehicle_plate ?? null,
      vehicle_vin: versionRow.vehicle_vin ?? null,
      vehicle_make: versionRow.vehicle_make ?? null,
      vehicle_model: versionRow.vehicle_model ?? null,
      vehicle_model_year: versionRow.vehicle_model_year ?? null,
      vehicle_label: versionRow.vehicle_label ?? null,
      // Document addressee is the version's commercial TARGET. Legacy
      // rows flagged unknown never print the last send recipient; an
      // as-yet-unknown target on the ACTIVE version prints nothing too
      // (the legacy mirror is only trusted for proven rows).
      recipient_name: trustedVersionTarget_(versionRow, quote).name,
      notes: versionRow.notes ?? null,
      items: this.coerceItemsJson_(versionRow.items_json) as any[],
      company_legal_name: versionRow.company_legal_name ?? null,
      company_tax_identifier: versionRow.company_tax_identifier ?? null,
      company_phone: versionRow.company_phone ?? null,
      company_address: versionRow.company_address ?? null,
    }
    const buffer = format === "pdf" ? renderQuotePdf(renderInput) : await renderQuoteJpgAsync(renderInput)
    if (buffer.length > 20 * 1024 * 1024) throw new Error("QUOTE_EXPORT_TOO_LARGE")
    await this.emitAudit_(organizationId, actor, "quote.exported", "quote", quote.id, [`export_${format}_v${targetVersion}`], sharedContext)
    return {
      buffer,
      contentType: format === "pdf" ? "application/pdf" : "image/jpeg",
      filename: `${quote.quote_number}-v${targetVersion}.${format}`,
    }
  }

  @InjectTransactionManager()
  async deleteQuote(
    organizationId: string,
    quoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("delete", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "delete")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("delete", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "delete")
    // #779 delete policy: only drafts may be deleted; approved/sent
    // quotes are cancelled instead (history preserved).
    if (existing.status !== "draft") {
      throw new Error("QUOTE_DELETE_FORBIDDEN")
    }
    await this.softDeleteQuotes(existing.id, {}, sharedContext)
    await this.emitAudit_(organizationId, actor, "quote.deleted", "quote", existing.id, ["deleted_at"], sharedContext)
    return existing
  }

  // Outbox relay contract (ADR-0006)
  private auditDeliveryManager_(context: Context): { execute(sql: string, params?: unknown[]): Promise<any[]> } {
    if (!context.transactionManager) throw new Error("QUOTE_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as { execute(sql: string, params?: unknown[]): Promise<any[]> }
  }

  @InjectTransactionManager()
  async claimQuoteAuditOutbox(@MedusaContext() context: Context = {}): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_quote_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_quote_audit_outbox" o
       SET "attempt_count" = LEAST(o."attempt_count" + 1, 5),
           "lease_token" = ?,
           "lease_expires_at" = now() + interval '60 seconds',
           "updated_at" = now()
       FROM candidate c
       WHERE o."id" = c."id"
       RETURNING o."id", o."attempt_count", c."previous_attempt"`,
      [token]
    )
    if (!rows?.length) return null
    const attempt = Number(rows[0].attempt_count)
    const previousAttempt = Number(rows[0].previous_attempt)
    return { id: String(rows[0].id), leaseToken: token, attempt, reconcileOnly: previousAttempt >= 5 }
  }

  @InjectTransactionManager()
  async readClaimedQuoteAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_quote_audit_outbox" o
       LEFT JOIN "da_quote_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeQuoteAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}

// #779 G03/G04 helpers live at module end (function declarations hoist);
// see assertQuoteCompanyComplete_/cursor pagination call sites above.
/** #779 G03 gate: throws QUOTE_COMPANY_INCOMPLETE:<fields> when any of
 * the four official company fields is missing from a version snapshot. */
export function assertQuoteCompanyComplete_(snapshot: any) {
  const missing = missingQuoteCompanyFields(
    snapshot
      ? {
          legal_name: snapshot.legal_name ?? snapshot.company_legal_name ?? null,
          tax_identifier: snapshot.tax_identifier ?? snapshot.company_tax_identifier ?? null,
          phone: snapshot.phone ?? snapshot.company_phone ?? null,
          address: snapshot.address ?? snapshot.company_address ?? null,
        }
      : null
  )
  if (missing.length > 0) {
    throw new Error(`QUOTE_COMPANY_INCOMPLETE:${missing.join(",")}`)
  }
}

export type QuoteCursorKey = { t: string; id: string }

function cursorTimeOf(value: unknown): string {
  const d = value instanceof Date ? value : new Date(String(value ?? ""))
  return Number.isFinite(d.getTime()) ? d.toISOString() : String(value ?? "")
}

/** #779 G04: opaque cursor over (timestamp, id) ordering tuples. */
export function encodeQuoteCursor(key: QuoteCursorKey): string {
  return Buffer.from(JSON.stringify(key), "utf8").toString("base64url")
}

export function decodeQuoteCursor(raw: unknown): QuoteCursorKey | null {
  if (raw === undefined || raw === null || raw === "") return null
  try {
    const decoded = Buffer.from(String(raw), "base64url").toString("utf8")
    if (Buffer.from(decoded, "utf8").toString("base64url") !== String(raw)) throw new Error("bad cursor")
    const item = JSON.parse(decoded)
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("bad cursor")
    const keys = Object.keys(item).sort().join(",")
    if (keys !== "id,t" || typeof item.t !== "string" || typeof item.id !== "string") throw new Error("bad cursor")
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(item.id) || !Number.isFinite(Date.parse(item.t))) throw new Error("bad cursor")
    // Preserve exact cursor text. Contact-history timestamps are emitted by
    // PostgreSQL with microsecond precision; normalizing through Date would
    // truncate them to milliseconds and can skip same-transaction rows.
    return { t: item.t, id: item.id }
  } catch {
    throw new Error("QUOTE_CURSOR_INVALID")
  }
}

function clampPageLimit_(limit: unknown): number {
  const n = Number(limit ?? 100)
  if (!Number.isInteger(n) || n < 1) return 100
  return Math.min(100, n)
}