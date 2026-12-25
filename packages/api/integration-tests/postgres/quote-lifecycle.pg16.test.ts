/**
 * Slice 4 (dogruadres-quote) PG16 acceptance:
 * - Migration20261205000001 + Migration20261205020000 schema, constraints, and triggers
 * - Real QuoteModuleService execution inside PG16 transactions (createQuote, updateQuoteVersion, recordSend, cloneQuote, outbox claim/read/ack)
 * - Policy A L-point rejection inside real QuoteModuleService transaction rolls back quote, version, settings, audit, and outbox atomically
 * - da_quote organization_id immutability & da_quote_audit_event append-only triggers
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Migration20261205000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261205000001"
import { Migration20261205030000 } from "../../src/modules/dogruadres-quote/migrations/Migration20261205030000"
import { Migration20261206000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261206000001"
import { Migration20261211000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261211000001"
import { Migration20261212120000 } from "../../src/modules/dogruadres-quote/migrations/Migration20261212120000"
import { Migration20261215000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261215000001"
import { Migration20261225000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261225000001"
import { Migration20261225000002 } from "../../src/modules/dogruadres-quote/migrations/Migration20261225000002"
import { Migration20261104090000 } from "../../src/modules/dogruadres-access/migrations/Migration20261104090000"
import { Migration20261212130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212130000"
import { Migration20261205020000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261205020000"
import QuoteModuleService from "../../src/modules/dogruadres-quote/service"

const url = new URL(process.env.PG_MFA_TEST_URL ?? "postgres://bad/invalid")
if (
  process.env.CI !== "true" ||
  process.env.PG_MFA_TEST_SENTINEL !== "mfa-pg16-disposable-ci-v1" ||
  url.protocol !== "postgres:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== "5432" ||
  url.username !== "mfa_test" ||
  url.pathname !== "/mfa_ci_ephemeral"
) {
  throw Error("REFUSED: only the task-owned disposable PG16 CI service is permitted")
}

const SQL = (globalThis as any).Bun?.SQL
if (typeof SQL !== "function") throw Error("Bun PostgreSQL driver unavailable")
const db = new SQL(url.toString())

type Query = { unsafe(sql: string, params?: readonly unknown[]): Promise<any[]> }

function bindQuoteServiceToTx(tx: Query) {
  const svc = new QuoteModuleService({} as any) as any
  const ctx = {
    transactionManager: {
      execute: (query: string, params: unknown[] = []) => {
        let n = 0
        const stmt = query.replace(/\?/g, () => "$" + ++n)
        return tx.unsafe(stmt, params)
      },
    },
  }
  // The main quote-list keyset path executes the exact production SQL via
  // the same PostgreSQL transaction used by the rest of this PG16 harness.
  svc.quoteListPgExecute_ = async (query: string, params: unknown[] = []) => {
    let n = 0
    const stmt = query.replace(/\?/g, () => "$" + ++n)
    return tx.unsafe(stmt, params)
  }

  svc.listQuoteOrgSettings = async (filter: Record<string, any>) => {
    return tx.unsafe(`SELECT * FROM "da_quote_org_settings" WHERE organization_id = $1 AND deleted_at IS NULL`, [
      filter.organization_id,
    ])
  }
  svc.createQuoteOrgSettings = async (data: Record<string, any>) => {
    const id = `daqos_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_org_settings" (id, organization_id, default_validity_business_days, default_draft_watermark, watermark_text, next_sequence, updated_by_person_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        id,
        data.organization_id,
        data.default_validity_business_days,
        data.default_draft_watermark,
        data.watermark_text,
        data.next_sequence,
        data.updated_by_person_id,
      ]
    )
    return rows[0]
  }
  svc.updateQuoteOrgSettings = async (data: Record<string, any>) => {
    const rows = await tx.unsafe(
      `UPDATE "da_quote_org_settings" SET next_sequence = COALESCE($2, next_sequence), updated_at = now() WHERE id = $1 RETURNING *`,
      [data.id, data.next_sequence ?? null]
    )
    return rows[0]
  }
  svc.listQuotes = async (filter: Record<string, any>) => {
    if (filter.id) {
      return tx.unsafe(`SELECT * FROM "da_quote" WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL`, [
        filter.id,
        filter.organization_id,
      ])
    }
    return tx.unsafe(`SELECT * FROM "da_quote" WHERE organization_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC`, [
      filter.organization_id,
    ])
  }
  svc.createQuotes = async (data: Record<string, any>) => {
    const id = `daqt_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote" (id, organization_id, vehicle_id, quote_number, title, status, currency, subtotal_kurus, tax_kurus, total_kurus, validity_business_days, valid_until, draft_watermark_enabled, watermark_text, recipient_name, recipient_contact_id, target_contact_id, target_name, target_legacy_unknown, recipient_channel, sent_at, sent_by_person_id, cloned_from_quote_id, active_version, created_by_person_id, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) RETURNING *`,
      [
        id,
        data.organization_id,
        data.vehicle_id,
        data.quote_number,
        data.title,
        data.status,
        data.currency,
        data.subtotal_kurus,
        data.tax_kurus,
        data.total_kurus,
        data.validity_business_days,
        data.valid_until instanceof Date ? data.valid_until.toISOString() : data.valid_until,
        data.draft_watermark_enabled,
        data.watermark_text,
        data.recipient_name,
        data.recipient_contact_id,
        data.target_contact_id ?? null,
        data.target_name ?? null,
        data.target_legacy_unknown ?? false,
        data.recipient_channel,
        data.sent_at,
        data.sent_by_person_id,
        data.cloned_from_quote_id,
        data.active_version,
        data.created_by_person_id,
        data.notes,
      ]
    )
    return rows[0]
  }
  svc.updateQuotes = async (data: Record<string, any>) => {
    const rows = await tx.unsafe(
      `UPDATE "da_quote"
       SET status = COALESCE($2, status),
           recipient_name = CASE WHEN $3::boolean THEN $4 ELSE recipient_name END,
           recipient_contact_id = CASE WHEN $5::boolean THEN $6 ELSE recipient_contact_id END,
           recipient_channel = CASE WHEN $7::boolean THEN $8 ELSE recipient_channel END,
           approved_by_person_id = CASE WHEN $9::boolean THEN $10 ELSE approved_by_person_id END,
           approved_at = CASE WHEN $11::boolean THEN $12::timestamptz ELSE approved_at END,
           approved_version = CASE WHEN $13::boolean THEN $14 ELSE approved_version END,
           sent_at = CASE WHEN $15::boolean THEN $16::timestamptz ELSE sent_at END,
           sent_by_person_id = CASE WHEN $17::boolean THEN $18 ELSE sent_by_person_id END,
           active_version = COALESCE($19, active_version),
           title = COALESCE($20, title),
           target_contact_id = CASE WHEN $21::boolean THEN $22 ELSE target_contact_id END,
           target_name = CASE WHEN $23::boolean THEN $24 ELSE target_name END,
           vehicle_id = CASE WHEN $25::boolean THEN $26 ELSE vehicle_id END,
           target_legacy_unknown = CASE WHEN $27::boolean THEN $28 ELSE target_legacy_unknown END,
           updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        data.id,
        data.status ?? null,
        "recipient_name" in data,
        data.recipient_name ?? null,
        "recipient_contact_id" in data,
        data.recipient_contact_id ?? null,
        "recipient_channel" in data,
        data.recipient_channel ?? null,
        "approved_by_person_id" in data,
        data.approved_by_person_id ?? null,
        "approved_at" in data,
        data.approved_at instanceof Date ? data.approved_at.toISOString() : (data.approved_at ?? null),
        "approved_version" in data,
        data.approved_version ?? null,
        "sent_at" in data,
        data.sent_at instanceof Date ? data.sent_at.toISOString() : (data.sent_at ?? null),
        "sent_by_person_id" in data,
        data.sent_by_person_id ?? null,
        data.active_version ?? null,
        data.title ?? null,
        "target_contact_id" in data,
        data.target_contact_id ?? null,
        "target_name" in data,
        data.target_name ?? null,
        "vehicle_id" in data,
        data.vehicle_id ?? null,
        "target_legacy_unknown" in data,
        data.target_legacy_unknown ?? false,
      ]
    )
    return rows[0]
  }
  svc.listQuoteVersions = async (filter: Record<string, any>) => {
    if (filter.version_number !== undefined) {
      return tx.unsafe(
        `SELECT * FROM "da_quote_version" WHERE organization_id = $1 AND quote_id = $2 AND version_number = $3 AND deleted_at IS NULL ORDER BY version_number DESC`,
        [filter.organization_id, filter.quote_id, filter.version_number]
      )
    }
    return tx.unsafe(
      `SELECT * FROM "da_quote_version" WHERE organization_id = $1 AND quote_id = $2 AND deleted_at IS NULL ORDER BY version_number DESC`,
      [filter.organization_id, filter.quote_id]
    )
  }
  svc.createQuoteVersions = async (data: Record<string, any>) => {
    const id = `daqtv_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_version" (id, organization_id, quote_id, version_number, status, title, items_json, subtotal_kurus, tax_kurus, total_kurus, valid_until, draft_watermark_enabled, watermark_text, recipient_name, recipient_contact_id, target_contact_id, target_name, vehicle_id, vehicle_plate, vehicle_vin, vehicle_make, vehicle_model, vehicle_model_year, vehicle_label, approved_by_person_id, approved_at, approved_version, sent_at, sent_by_person_id, recipient_channel, company_legal_name, company_tax_identifier, company_phone, company_address, notes, created_by_person_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36) RETURNING *`,
      [
        id,
        data.organization_id,
        data.quote_id,
        data.version_number,
        data.status ?? "draft",
        data.title,
        JSON.stringify(data.items_json),
        data.subtotal_kurus,
        data.tax_kurus,
        data.total_kurus,
        data.valid_until instanceof Date ? data.valid_until.toISOString() : data.valid_until,
        data.draft_watermark_enabled,
        data.watermark_text,
        data.recipient_name ?? null,
        data.recipient_contact_id ?? null,
        data.target_contact_id ?? null,
        data.target_name ?? null,
        data.vehicle_id ?? null,
        data.vehicle_plate ?? null,
        data.vehicle_vin ?? null,
        data.vehicle_make ?? null,
        data.vehicle_model ?? null,
        data.vehicle_model_year ?? null,
        data.vehicle_label ?? null,
        data.approved_by_person_id ?? null,
        data.approved_at instanceof Date ? data.approved_at.toISOString() : (data.approved_at ?? null),
        data.approved_version ?? null,
        data.sent_at instanceof Date ? data.sent_at.toISOString() : (data.sent_at ?? null),
        data.sent_by_person_id ?? null,
        data.recipient_channel ?? null,
        data.company_legal_name ?? null,
        data.company_tax_identifier ?? null,
        data.company_phone ?? null,
        data.company_address ?? null,
        data.notes,
        data.created_by_person_id,
      ]
    )
    return rows[0]
  }
  svc.updateQuoteVersions = async (data: Record<string, any>) => {
    const rows = await tx.unsafe(
      `UPDATE "da_quote_version"
       SET recipient_name = CASE WHEN $2::boolean THEN $3 ELSE recipient_name END,
           status = COALESCE($4, status),
           recipient_contact_id = CASE WHEN $5::boolean THEN $6 ELSE recipient_contact_id END,
           vehicle_id = CASE WHEN $7::boolean THEN $8 ELSE vehicle_id END,
           approved_by_person_id = CASE WHEN $9::boolean THEN $10 ELSE approved_by_person_id END,
           approved_at = CASE WHEN $11::boolean THEN $12::timestamptz ELSE approved_at END,
           approved_version = CASE WHEN $13::boolean THEN $14 ELSE approved_version END,
           sent_at = CASE WHEN $15::boolean THEN $16::timestamptz ELSE sent_at END,
           sent_by_person_id = CASE WHEN $17::boolean THEN $18 ELSE sent_by_person_id END,
           recipient_channel = CASE WHEN $19::boolean THEN $20 ELSE recipient_channel END,
           updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        data.id,
        "recipient_name" in data, data.recipient_name ?? null,
        data.status ?? null,
        "recipient_contact_id" in data, data.recipient_contact_id ?? null,
        "vehicle_id" in data, data.vehicle_id ?? null,
        "approved_by_person_id" in data, data.approved_by_person_id ?? null,
        "approved_at" in data, data.approved_at instanceof Date ? data.approved_at.toISOString() : (data.approved_at ?? null),
        "approved_version" in data, data.approved_version ?? null,
        "sent_at" in data, data.sent_at instanceof Date ? data.sent_at.toISOString() : (data.sent_at ?? null),
        "sent_by_person_id" in data, data.sent_by_person_id ?? null,
        "recipient_channel" in data, data.recipient_channel ?? null,
      ]
    )
    return rows[0]
  }
  svc.createQuoteAuditEvents = async (data: Record<string, any>) => {
    const id = `daqaud_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_audit_event" (id, module, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, changed_fields)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
      [
        id,
        data.module,
        data.organization_id,
        data.actor_person_id,
        data.actor_type,
        data.actor_id,
        data.role_context,
        data.action,
        data.resource,
        data.target_id,
        data.occurred_at instanceof Date ? data.occurred_at.toISOString() : data.occurred_at,
        JSON.stringify(data.changed_fields),
      ]
    )
    return rows[0]
  }
  svc.createQuoteAuditOutboxes = async (data: Record<string, any>) => {
    const id = `daqob_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_audit_outbox" (id, source_audit_event_id, source_module, envelope_version, envelope, status, next_attempt_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING *`,
      [
        id,
        data.source_audit_event_id,
        data.source_module,
        data.envelope_version,
        JSON.stringify(data.envelope),
        data.status,
        data.next_attempt_at,
      ]
    )
    return rows[0]
  }
  // #779 send-history + idempotency adapters (real PG tables, raw tx).
  svc.createQuoteSends = async (data: Record<string, any>) => {
    const id = `daqs_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_send" (id, organization_id, quote_id, version_number, recipient_name, recipient_contact_id, recipient_channel, sent_at, sent_by_person_id, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        id,
        data.organization_id,
        data.quote_id,
        data.version_number,
        data.recipient_name,
        data.recipient_contact_id ?? null,
        data.recipient_channel,
        data.sent_at instanceof Date ? data.sent_at.toISOString() : data.sent_at,
        data.sent_by_person_id,
        data.idempotency_key ?? null,
      ]
    )
    return rows[0]
  }
  svc.listQuoteSends = async (filter: Record<string, any>, cfg?: any) => {
    const limit = Math.max(1, Math.min(1000, Number(cfg?.take ?? 100)))
    const offset = Math.max(0, Number(cfg?.skip ?? 0))
    const where: string[] = [`organization_id = $1`, `deleted_at IS NULL`]
    const params: unknown[] = [filter.organization_id]
    if (filter.quote_id !== undefined) {
      params.push(filter.quote_id)
      where.push(Array.isArray(filter.quote_id) ? `quote_id = ANY($${params.length})` : `quote_id = $${params.length}`)
    }
    if (filter.recipient_contact_id !== undefined) {
      params.push(filter.recipient_contact_id)
      where.push(`recipient_contact_id = $${params.length}`)
    }
    if (filter.idempotency_key !== undefined) {
      params.push(filter.idempotency_key)
      where.push(`idempotency_key = $${params.length}`)
    }
    // Category B1 keyset predicate emulation: (sent_at, id) > cursor tuple.
    if (Array.isArray(filter.$or) && filter.$or.length === 2) {
      const gt = filter.$or[0].sent_at?.$gt
      const eq = filter.$or[1].sent_at
      const idGt = filter.$or[1].id?.$gt
      if (gt && eq && idGt) {
        params.push(gt instanceof Date ? gt.toISOString() : gt)
        params.push(eq instanceof Date ? eq.toISOString() : eq)
        params.push(idGt)
        const a = params.length - 2, b = params.length - 1, c = params.length
        where.push(`(sent_at > $${a} OR (sent_at = $${b} AND id > $${c}))`)
      }
    }
    params.push(limit, offset)
    return tx.unsafe(
      `SELECT * FROM "da_quote_send" WHERE ${where.join(" AND ")} ORDER BY sent_at ASC, id ASC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    )
  }
  svc.listQuoteIdempotencies = async (filter: Record<string, any>) => {
    return tx.unsafe(
      `SELECT * FROM "da_quote_idempotency" WHERE organization_id = $1 AND actor_person_id = $2 AND operation = $3 AND idempotency_key = $4 AND deleted_at IS NULL`,
      [filter.organization_id, filter.actor_person_id, filter.operation, filter.idempotency_key]
    )
  }
  svc.createQuoteIdempotencies = async (data: Record<string, any>) => {
    const id = `daqi_${randomUUID().slice(0, 12)}`
    const rows = await tx.unsafe(
      `INSERT INTO "da_quote_idempotency" (id, organization_id, actor_person_id, operation, idempotency_key, payload_hash, quote_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, data.organization_id, data.actor_person_id, data.operation, data.idempotency_key, data.payload_hash, data.quote_id]
    )
    return rows[0]
  }
  return { svc: svc as QuoteModuleService, ctx }
}

async function applyMigration(mig: { up(): Promise<void> }) {
  const stmts: string[] = []
  ;(mig as any).addSql = (s: string) => stmts.push(s)
  await mig.up()
  for (const s of stmts) {
    await db.unsafe(s)
  }
}


// Execute the production read-only impact-analysis SQL against synthetic PG16 fixtures.
// This is intentionally not an LCOV substitute: PostgreSQL parses and executes
// the exact checked-in SQL inside a read-only transaction, and only bucket counts
// (no person names, emails, phones or quote identifiers) may leave the query.
async function verifyLegacyTargetImpactAnalysisSql() {
  const bun = (globalThis as any).Bun
  const sql = readFileSync(resolve(__dirname, "../../src/modules/dogruadres-quote/migrations/legacy-target-impact-analysis.sql"), "utf8")
  const executableSql = sql.replace(/^\s*--.*$/gm, "").trim()
  assert.match(executableSql, /^WITH\s+explicit\s+AS\s*\(/i, "impact analysis must be a read-only CTE query")
  assert.match(executableSql, /SELECT\s+"bucket",\s*count\(\*\)::bigint\s+AS\s+"quote_count"/i)
  assert.match(executableSql, /"organization_id"\s+LIKE\s+\$1/i, "organization scope must remain parameterized")
  assert.doesNotMatch(executableSql, /\b(?:INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i, "impact analysis must not mutate data or schema")
  assert.doesNotMatch(executableSql, /\b(?:email|phone|recipient_name|target_name)\b/i, "impact analysis must not return or inspect contact PII")

  const suffix = randomUUID().replace(/-/g, "")
  const organizationId = `daorg_impact_${suffix}`
  const actorId = `daper_impact_${suffix}`
  const target = `dact_impact_${suffix}_target`
  const other = `dact_impact_${suffix}_other`

  const insertQuote = async (tx: Query, key: string, options: {
    targetContactId?: string | null
    recipientContactId?: string | null
    unknown?: boolean
    status?: string
    sentAt?: string | null
    activeVersion?: number
  } = {}) => {
    const id = `daqt_impact_${suffix}_${key}`
    await tx.unsafe(
      `INSERT INTO "da_quote"
        (id, organization_id, quote_number, title, status, valid_until, recipient_name, recipient_contact_id,
         target_contact_id, target_name, target_legacy_unknown, sent_at, active_version, created_by_person_id)
       VALUES ($1,$2,$3,$4,$5,now()+interval '7 days',$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        id, organizationId, `IMPACT-${key}`, `Synthetic impact ${key}`, options.status ?? "draft",
        options.recipientContactId ? "Synthetic recipient" : null, options.recipientContactId ?? null,
        options.targetContactId ?? null, options.targetContactId ? "Synthetic target" : null,
        options.unknown ?? false, options.sentAt ?? null, options.activeVersion ?? 1, actorId,
      ],
    )
    return id
  }

  const insertVersion = async (tx: Query, quoteId: string, version: number, recipientContactId: string, createdAt: string) => {
    await tx.unsafe(
      `INSERT INTO "da_quote_version"
        (id, organization_id, quote_id, version_number, title, items_json, subtotal_kurus, tax_kurus, total_kurus,
         valid_until, recipient_contact_id, created_by_person_id, created_at)
       VALUES ($1,$2,$3,$4,$5,'[]'::jsonb,0,0,0,now()+interval '7 days',$6,$7,$8::timestamptz)`,
      [`daqtv_impact_${suffix}_${quoteId.slice(-12)}_${version}`, organizationId, quoteId, version, `Synthetic v${version}`, recipientContactId, actorId, createdAt],
    )
  }

  const insertSend = async (tx: Query, quoteId: string, key: string, recipientContactId: string | null, backfill: boolean) => {
    await tx.unsafe(
      `INSERT INTO "da_quote_send"
        (id, organization_id, quote_id, version_number, recipient_name, recipient_contact_id, recipient_channel, sent_at, sent_by_person_id)
       VALUES ($1,$2,$3,1,'Synthetic recipient',$4,'email',now(),$5)`,
      [backfill ? `daqs_backfill_${suffix}_${key}` : `daqs_impact_${suffix}_${key}`, organizationId, quoteId, recipientContactId, actorId],
    )
  }

  const insertAudit = async (tx: Query, quoteId: string, key: string, action: string, occurredAt: string, fields: string[]) => {
    await tx.unsafe(
      `INSERT INTO "da_quote_audit_event"
        (id, module, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, changed_fields)
       VALUES ($1,'dogruadres-quote',$2,$3,'user',$3,'owner',$4,'quote',$5,$6::timestamptz,($7::text)::jsonb)`,
      [`daqaud_impact_${suffix}_${key}`, organizationId, actorId, action, quoteId, occurredAt, JSON.stringify({ fields })],
    )
  }

  await db.begin(async (tx: Query) => {
    // Bucket: definite_repair_direct — matching legacy quote target, no send row,
    // sent state and a pre-boundary sent audit.
    const direct = await insertQuote(tx, "direct", { targetContactId: target, recipientContactId: target, status: "sent", sentAt: "2026-12-11T10:00:00Z" })
    await insertAudit(tx, direct, "direct", "quote.sent_recorded", "2026-12-11T10:00:00Z", ["status", "sent_at"])

    // Bucket: definite_repair_earliest_version — active version mirrors the
    // backfilled recipient, while the earliest version predates the first send.
    const earliest = await insertQuote(tx, "earliest", { targetContactId: target, recipientContactId: target, status: "sent", sentAt: "2026-12-12T10:00:00Z" })
    await insertVersion(tx, earliest, 1, target, "2026-12-10T10:00:00Z")
    await insertSend(tx, earliest, "earliest", target, true)
    await insertAudit(tx, earliest, "earliest", "quote.sent_recorded", "2026-12-11T10:00:00Z", ["status", "sent_at"])

    // Bucket: suspect_manual_review — a backfill send matches, but the active
    // version does not carry that recipient, so the strict repair rule cannot pass.
    const suspect = await insertQuote(tx, "suspect", { targetContactId: target, recipientContactId: target, status: "sent", sentAt: "2026-12-12T10:00:00Z", activeVersion: 2 })
    await insertVersion(tx, suspect, 1, target, "2026-12-10T10:00:00Z")
    await insertVersion(tx, suspect, 2, other, "2026-12-12T00:00:00Z")
    await insertSend(tx, suspect, "suspect", target, true)
    await insertAudit(tx, suspect, "suspect", "quote.sent_recorded", "2026-12-13T00:00:00Z", ["status", "sent_at"])

    // Bucket: uncertain_stays_unknown — the quote has no trusted target but
    // does retain legacy-recipient and send evidence.
    const uncertain = await insertQuote(tx, "uncertain", { recipientContactId: target, unknown: true, status: "sent", sentAt: "2026-12-12T10:00:00Z" })
    await insertSend(tx, uncertain, "uncertain", target, false)

    // The repair migration also flags legacy rows that still have the default
    // unknown=false value. The analysis must count them in the same bucket,
    // rather than requiring the migration's postcondition to be pre-existing.
    const uncertainUnflagged = await insertQuote(tx, "uncertain-unflagged", { recipientContactId: target, unknown: false })
    await insertSend(tx, uncertainUnflagged, "uncertain-unflagged", target, false)

    // Bucket: already_correct_explicit — an auditable post-boundary target choice
    // takes precedence over the legacy heuristics.
    const explicit = await insertQuote(tx, "explicit", { targetContactId: other, recipientContactId: target })
    await insertAudit(tx, explicit, "explicit", "quote.version_created", "2026-12-14T10:00:00Z", ["active_version", "recipient_contact_id"])

    // Prove the synthetic audit evidence itself matches the production CTE predicate.
    const explicitAudit = await tx.unsafe(
      `SELECT module, action, occurred_at, changed_fields::text AS changed_fields_json,
              jsonb_typeof(changed_fields) AS changed_fields_type,
              changed_fields->'fields' AS fields
       FROM da_quote_audit_event WHERE target_id=$1 AND organization_id=$2`,
      [explicit, organizationId],
    )
    assert.equal(explicitAudit.length, 1)
    assert.equal(explicitAudit[0].module, "dogruadres-quote")
    assert.equal(explicitAudit[0].action, "quote.version_created")
    assert.equal(explicitAudit[0].changed_fields_type, "object")
    assert.deepEqual(explicitAudit[0].fields, ["active_version", "recipient_contact_id"])
    assert.ok(new Date(explicitAudit[0].occurred_at).getTime() > new Date("2026-12-13T15:49:00Z").getTime())
    assert.ok((explicitAudit[0].fields as unknown[]).includes("recipient_contact_id"))

    // Bucket: already_correct — a proven target with no matching backfill evidence.
    await insertQuote(tx, "correct", { targetContactId: other, recipientContactId: null })
  })

  const rows = await db.begin(async (tx: Query) => {
    // Enforce the same safety contract documented for the production script.
    await tx.unsafe("SET TRANSACTION READ ONLY")
    return tx.unsafe(sql, [organizationId])
  })
  const actual = rows.map((row: any) => [String(row.bucket), Number(row.quote_count)] as [string, number]).sort((a, b) => a[0].localeCompare(b[0]))
  const expected = [
    ["already_correct", 1],
    ["already_correct_explicit", 1],
    ["definite_repair_direct", 1],
    ["definite_repair_earliest_version", 1],
    ["suspect_manual_review", 1],
    ["uncertain_stays_unknown", 2],
  ] as [string, number][]
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    const diagnostic = await db.begin(async (tx: Query) => {
      await tx.unsafe("SET TRANSACTION READ ONLY")
      return tx.unsafe(`
        SELECT q.quote_number, q.target_contact_id IS NOT NULL AS has_target,
          q.recipient_contact_id IS NOT NULL AS has_legacy_recipient, q.target_legacy_unknown,
          q.active_version,
          (SELECT count(*)::int FROM da_quote_send s WHERE s.quote_id=q.id AND s.organization_id=q.organization_id AND s.deleted_at IS NULL AND s.id LIKE 'daqs_backfill_%') AS backfill_send_count,
          (SELECT count(*)::int FROM da_quote_version v WHERE v.quote_id=q.id AND v.organization_id=q.organization_id AND v.deleted_at IS NULL AND v.recipient_contact_id=q.target_contact_id AND v.version_number=q.active_version) AS active_version_match_count,
          (SELECT count(*)::int FROM da_quote_audit_event a WHERE a.target_id=q.id AND a.organization_id=q.organization_id AND a.module='dogruadres-quote' AND a.action='quote.version_created' AND a.deleted_at IS NULL AND a.occurred_at>'2026-12-13T15:49:00Z'::timestamptz AND a.changed_fields->'fields' @> '["recipient_contact_id"]'::jsonb) AS explicit_retarget_count,
          (SELECT jsonb_build_object('module',a.module,'action',a.action,'occurred_at',a.occurred_at,'fields',a.changed_fields->'fields') FROM da_quote_audit_event a WHERE a.target_id=q.id AND a.organization_id=q.organization_id ORDER BY a.occurred_at DESC LIMIT 1) AS latest_audit_evidence,
          (SELECT min(a.occurred_at) FROM da_quote_audit_event a WHERE a.target_id=q.id AND a.organization_id=q.organization_id AND a.module='dogruadres-quote' AND a.action='quote.sent_recorded' AND a.deleted_at IS NULL) AS first_sent_audit_at,
          (SELECT min(v.created_at) FROM da_quote_version v WHERE v.quote_id=q.id AND v.organization_id=q.organization_id AND v.deleted_at IS NULL) AS first_version_at
        FROM da_quote q WHERE q.organization_id=$1 ORDER BY q.quote_number
      `, [organizationId])
    })
    console.error("LEGACY_SQL_SYNTHETIC_DIAGNOSTIC " + JSON.stringify({ actual, expected, diagnostic }))
  }
  assert.deepEqual(actual, expected, "each synthetic quote must land in exactly its expected impact bucket; actual=" + JSON.stringify(actual))
  assert.deepEqual(Object.keys(rows[0]).sort(), ["bucket", "quote_count"], "SQL output must remain aggregate-only")
  console.log("PASS #779 legacy impact SQL executes on PG16 in READ ONLY mode (six synthetic buckets; aggregate-only output)")
}
async function run() {
  await applyMigration(new Migration20261205000001(null as any, null as any))
  await applyMigration(new Migration20261205030000(null as any, null as any))
  await applyMigration(new Migration20261206000001(null as any, null as any))
  await applyMigration(new Migration20261205020000(null as any, null as any))

  // #779 G02/G03 migration backfill proof on SEEDED legacy rows
  // (Denetçi A5): seed pre-G02-shaped data, then apply the G02/G03
  // migrations and assert the evidence-bound outcomes.
  const legSuffix = randomUUID().slice(0, 8)
  const legOrg = `daorg_leg_${legSuffix}`
  const legCreator = `daper_leg_${legSuffix}`
  const legValid = new Date(Date.now() + 7 * 86400000).toISOString()
  const t1 = "2026-11-01T10:00:00Z"
  const t2 = "2026-11-02T10:00:00Z"
  const t3 = "2026-11-03T10:00:00Z"
  const seedQuote = async (id: string, recipientId: string | null, recipientName: string | null, createdAt: string) => {
    await db.unsafe(
      `INSERT INTO "da_quote" (id, organization_id, quote_number, title, status, currency, valid_until, recipient_contact_id, recipient_name, active_version, created_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,'Legacy','draft','TRY',$4,$5,$6,1,$7,$8,$8)`,
      // Denetçi A6: full id embeds the a/b/c discriminator; never derive
      // quote_number from a shared suffix (unique index collision).
      [id, legOrg, `TKL-LEG-${id}`, legValid, recipientId, recipientName, legCreator, createdAt]
    )
  }
  const seedVersion = async (quoteId: string, recipientId: string | null, recipientName: string | null, createdAt: string) => {
    // Historical schema: da_quote_version.recipient_contact_id did not
    // exist until Migration20261211000001. Seed INSERTs therefore only
    // carry columns present at the time; the recipient values are
    // applied after the simulated overwrite step (see below).
    void recipientId
    await db.unsafe(
      `INSERT INTO "da_quote_version" (id, organization_id, quote_id, version_number, title, items_json, subtotal_kurus, tax_kurus, total_kurus, valid_until, recipient_name, created_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,1,'Legacy','[]'::jsonb,0,0,0,$4,$5,$6,$7,$7)`,
      [`daqtv_leg_${quoteId}`, legOrg, quoteId, legValid, recipientName, legCreator, createdAt]
    )
  }
  // DA-QUOTE-REPAIR (historical-order proof): the pre-12120000 schema had
  // NO da_quote_send table (created by Migration20261211000001) and the
  // active version row never carried recipient_contact_id. The old
  // recordSend (pre-#784) overwrote only the QUOTE row recipient_*;
  // the #784 recordSend (877569a8) ALSO overwrote the ACTIVE version
  // recipient_* in place via syncActiveVersion_ while appending a
  // da_quote_send row. These helpers replay that history directly:
  // quote-row first, version-row second — exactly the production order
  // the old code performed — so Migration20261211000001's
  // active-version backfill and partial daqs_backfill_* insert run on
  // post-send state, then Migration20261212120000 classifies targets
  // from it. Seeding AFTER 11100001 (the old harness) skipped both the
  // active-version overwrite and the incomplete-send skip, which is
  // why the original B scenario passed spuriously.
  const seedQuoteFull = async (
    id: string,
    recipientId: string | null,
    recipientName: string | null,
    createdAt: string,
    opts?: { status?: string; vehicleId?: string | null; sentAt?: string | null; sentBy?: string | null; channel?: string | null; activeVersion?: number }
  ) => {
    await db.unsafe(
      `INSERT INTO "da_quote" (id, organization_id, quote_number, title, status, currency, vehicle_id, valid_until, recipient_contact_id, recipient_name, recipient_channel, sent_at, sent_by_person_id, active_version, created_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,'Legacy',$4,'TRY',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)`,
      [
        id,
        legOrg,
        `TKL-LEG-${id}`,
        opts?.status ?? "draft",
        opts?.vehicleId ?? null,
        legValid,
        recipientId,
        recipientName,
        opts?.channel ?? null,
        opts?.sentAt ?? null,
        opts?.sentBy ?? null,
        opts?.activeVersion ?? 1,
        legCreator,
        createdAt,
      ]
    )
  }
  const seedVersionFull = async (
    quoteId: string,
    versionNumber: number,
    recipientId: string | null,
    recipientName: string | null,
    createdAt: string
  ) => {
    void recipientId
    await db.unsafe(
      `INSERT INTO "da_quote_version" (id, organization_id, quote_id, version_number, title, items_json, subtotal_kurus, tax_kurus, total_kurus, valid_until, recipient_name, created_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,'Legacy','[]'::jsonb,0,0,0,$5,$6,$7,$8,$8)`,
      [`daqtv_leg_${quoteId}_v${versionNumber}`, legOrg, quoteId, versionNumber, legValid, recipientName, legCreator, createdAt]
    )
  }
  // #784 recordSend overwrote the ACTIVE version's recipient_* in place.
  // The version recipient_contact_id column is added by
  // Migration20261211000001 itself, so the overwrite is applied right
  // before that migration runs (the column then exists); the VALUE the
  // migration backfills from the quote row is identical, which is
  // exactly the production semantics being proven. Registration order is
  // preserved: helpers are invoked at the "11100001 backfill" point.
  const pendingVersionOverwrites: Array<() => Promise<void>> = []
  const overwriteVersionRecipient = async (quoteId: string, versionNumber: number, recipientId: string | null, recipientName: string | null) => {
    pendingVersionOverwrites.push(async () => {
      await db.unsafe(
        `UPDATE "da_quote_version" SET recipient_contact_id=$3, recipient_name=$4, updated_at=$5 WHERE quote_id=$1 AND version_number=$2`,
        [quoteId, versionNumber, recipientId, recipientName, t2]
      )
    })
  }
  const seedAudit = async (
    quoteId: string,
    action: "quote.sent_recorded" | "quote.version_created",
    occurredAt: string,
    fields: string[]
  ) => {
    const id = `daqaud_leg_${quoteId}_${action}_${occurredAt.replace(/[^0-9]/g, "")}`
    await db.unsafe(
      `INSERT INTO "da_quote_audit_event" (id, module, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, changed_fields, created_at, updated_at)
       VALUES ($1,'dogruadres-quote',$2,$3,'customer','cus_leg','owner',$4,'quote',$5,$6,$7::jsonb,$6,$6)`,
      [id, legOrg, legCreator, action, quoteId, occurredAt, JSON.stringify({ fields })]
    )
  }
  // A: never sent -> recipient is provably the original target.
  await seedQuote(`daqt_leg_a_${legSuffix}`, "dact_leg_a1", "Ahmet Legacy", t1)
  await seedVersion(`daqt_leg_a_${legSuffix}`, "dact_leg_a1", "Ahmet Legacy", t1)
  // B (rewritten, historical order): created for Ahmet (v1 carries Ahmet);
  // the #784-era recordSend overwrote BOTH the quote row AND the active
  // version row with Veli, stamping sent_*; the audit proves the send.
  // After 11100001 the active version therefore reads Veli even though
  // its created_at predates the first send — 12120000 must NOT promote
  // Veli to target. Expectation flips to NULL + unknown (the old
  // harness asserted Ahmet here because it seeded after 11100001).
  await seedQuoteFull(`daqt_leg_b_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_b_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_b_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  await overwriteVersionRecipient(`daqt_leg_b_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy")
  await seedAudit(`daqt_leg_b_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // C: sent to Veli, complete legacy send fields; only version postdates
  // the first send -> original target unprovable -> NULL + unknown.
  // Unlike B, the version row was ALSO overwritten to Veli (active
  // version at send time), so no Ahmet evidence survives anywhere.
  await seedQuoteFull(`daqt_leg_c_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1, {
    status: "sent",
    sentAt: t2,
    sentBy: legCreator,
    channel: "manual",
  })
  await seedVersionFull(`daqt_leg_c_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy", t3)
  await seedAudit(`daqt_leg_c_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // D: sent to Veli but legacy send fields INCOMPLETE (sent_by missing):
  // 11100001 creates NO daqs_backfill_* row. Old code read "zero sends"
  // as never-sent and promoted Veli to target; the sent_recorded audit
  // disproves that. 12120000 still promotes (known defect #1 — the
  // repair migration must reset it; asserted after the repair below).
  await seedQuoteFull(`daqt_leg_d_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1, {
    status: "sent",
    sentAt: t2,
    sentBy: null,
    channel: "manual",
  })
  await seedVersionFull(`daqt_leg_d_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy", t1)
  await seedAudit(`daqt_leg_d_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // E: multi-send history — v1 created for Ahmet, sent to Veli (complete
  // fields -> backfill row), then NEW version v2 explicitly retargeted
  // to Mehmet by the user (version_created audit AFTER the boundary
  // with recipient_contact_id). 12120000 reads the earliest version
  // (v1, Veli) as target; the repair must PRESERVE Mehmet because the
  // explicit audit proves a deliberate post-migration choice.
  await seedQuoteFull(`daqt_leg_e_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_e_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_e_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  // #784 recordSend overwrote only the ACTIVE version at send time (v1).
  await overwriteVersionRecipient(`daqt_leg_e_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy")
  await seedVersionFull(`daqt_leg_e_${legSuffix}`, 2, "dact_mehmet_leg", "Mehmet Legacy", t3)
  await db.unsafe(
    `UPDATE "da_quote" SET recipient_contact_id=$2, recipient_name='Mehmet Legacy', updated_at=$3 WHERE id=$1`,
    [`daqt_leg_e_${legSuffix}`, "dact_mehmet_leg", t3]
  )
  await seedAudit(`daqt_leg_e_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  await seedAudit(`daqt_leg_e_${legSuffix}`, "quote.version_created", "2026-12-14T10:00:00Z", ["active_version", "title", "items", "total_kurus", "recipient_contact_id"])
  // F: sent, then edited to v2 (explicit new target Can). Earliest
  // version (v1) was overwritten to Veli at send time; 12120000 promotes
  // Veli. The post-boundary explicit-retarget audit protects Can.
  await seedQuoteFull(`daqt_leg_f_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_f_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_f_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  await overwriteVersionRecipient(`daqt_leg_f_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy")
  await seedVersionFull(`daqt_leg_f_${legSuffix}`, 2, "dact_can_leg", "Can Legacy", t3)
  await db.unsafe(
    `UPDATE "da_quote" SET recipient_contact_id=$2, recipient_name='Can Legacy', updated_at=$3 WHERE id=$1`,
    [`daqt_leg_f_${legSuffix}`, "dact_can_leg", t3]
  )
  await seedAudit(`daqt_leg_f_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  await seedAudit(`daqt_leg_f_${legSuffix}`, "quote.version_created", "2026-12-14T11:00:00Z", ["active_version", "title", "items", "total_kurus", "recipient_contact_id"])
  // G: vehicle-only, never sent, no contact target at all. Must stay
  // target NULL + unknown=false (vehicle target is valid on its own).
  await seedQuoteFull(`daqt_leg_g_${legSuffix}`, null, null, t1, { vehicleId: "daveh_leg_g" })
  await seedVersionFull(`daqt_leg_g_${legSuffix}`, 1, null, null, t1)
  // H: free-text name only, never sent, no contact id. 12120000 rule (1)
  // copies the name into target_name WITHOUT a contact id; the repair
  // must keep target_contact_id NULL (name-only legacy target).
  await seedQuoteFull(`daqt_leg_h_${legSuffix}`, null, "Serbest Metin", t1)
  await seedVersionFull(`daqt_leg_h_${legSuffix}`, 1, null, "Serbest Metin", t1)
  // I: vehicle + contact target, never sent. Proven target stays.
  await seedQuoteFull(`daqt_leg_i_${legSuffix}`, "dact_leg_i1", "Irem Legacy", t1, { vehicleId: "daveh_leg_i" })
  await seedVersionFull(`daqt_leg_i_${legSuffix}`, 1, "dact_leg_i1", "Irem Legacy", t1)
  // J: sent to Veli, then RE-sent to Mehmet (complete fields; the quote
  // row shows the LAST recipient Mehmet; only ONE backfill row at the
  // active version). Earliest version was overwritten to Veli at the
  // first send, then to Mehmet at the re-send (same active version).
  // 12120000 promotes Mehmet (earliest==active, backfilled); neither
  // Veli nor Mehmet is provably the original target (Ahmet evidence
  // destroyed) -> repair resets to NULL + unknown.
  await seedQuoteFull(`daqt_leg_j_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1, {
    status: "sent",
    sentAt: t2,
    sentBy: legCreator,
    channel: "manual",
  })
  await seedVersionFull(`daqt_leg_j_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET recipient_contact_id=$2, recipient_name='Mehmet Legacy', sent_at=$3, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_j_${legSuffix}`, "dact_mehmet_leg", t3]
  )
  await overwriteVersionRecipient(`daqt_leg_j_${legSuffix}`, 1, "dact_mehmet_leg", "Mehmet Legacy")
  await seedAudit(`daqt_leg_j_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  await seedAudit(`daqt_leg_j_${legSuffix}`, "quote.sent_recorded", t3, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // K: earliest version predates the first send by STRICT inequality
  // with a matching audit (t1 < t2): the ONLY case 12120000 got right —
  // v1 carries Ahmet with a NON-NULL recipient_contact_id because it was
  // never the active version at send time (v2 was), so neither the #784
  // overwrite nor the 11100001 backfill touched it. Both versions are
  // stamped explicitly here: v1 keeps Ahmet (genuine pre-send proof),
  // v2 carries the post-send overwrite (Veli).
  await seedQuoteFull(`daqt_leg_k_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_k_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_k_${legSuffix}`, 2, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_k_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  await overwriteVersionRecipient(`daqt_leg_k_${legSuffix}`, 2, "dact_veli_leg", "Veli Legacy")
  // v1 was never overwritten: stamp its pre-send recipient explicitly so
  // the 12120000 earliest-version rule has a real (non-NULL) value. The
  // column is added by the ALTER below, so the stamp rides the same
  // pre-11100001 flush queue as the overwrites.
  await overwriteVersionRecipient(`daqt_leg_k_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy")
  // E/F v2 explicit retargets: seedVersionFull intentionally drops the
  // contact id (column did not exist pre-11100001); the deliberate v2
  // recipient must be stamped explicitly, otherwise 12120000's version
  // backfill (recipient_contact_id IS NOT NULL) never fills target and
  // the explicit-v2 assertions below fail on NULL — which is exactly
  // what CI runs 49539785540/49564693405/49571599554 proved. The stamps
  // ride the same flush queue (executed just before 11100001).
  await overwriteVersionRecipient(`daqt_leg_e_${legSuffix}`, 2, "dact_mehmet_leg", "Mehmet Legacy")
  await overwriteVersionRecipient(`daqt_leg_f_${legSuffix}`, 2, "dact_can_leg", "Can Legacy")
  // N (Denetçi A2 regression): send back to the ORIGINAL target. v1
  // created for X at t1 and never active at send time (v2 was); v2 sent
  // to X again with complete fields. 12120000 rule 2 proves target=X
  // from v1 (genuine pre-send proof). The repair must PRESERVE X even
  // though target == backfilled send recipient — the strictly-pre-send
  // non-active earliest version cannot have been overwritten. Before
  // the A2 fix, rule 3 reset this quote to NULL+unknown.
  await seedQuoteFull(`daqt_leg_n_${legSuffix}`, "dact_nuri_leg", "Nuri Legacy", t1)
  await seedVersionFull(`daqt_leg_n_${legSuffix}`, 1, "dact_nuri_leg", "Nuri Legacy", t1)
  await seedVersionFull(`daqt_leg_n_${legSuffix}`, 2, "dact_nuri_leg", "Nuri Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Nuri Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_n_${legSuffix}`, "dact_nuri_leg", t2, legCreator]
  )
  await overwriteVersionRecipient(`daqt_leg_n_${legSuffix}`, 2, "dact_nuri_leg", "Nuri Legacy")
  await overwriteVersionRecipient(`daqt_leg_n_${legSuffix}`, 1, "dact_nuri_leg", "Nuri Legacy")
  await seedAudit(`daqt_leg_n_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  await seedAudit(`daqt_leg_k_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // L: EQUALITY case — first send audit timestamp == earliest version
  // created_at (both t1). Ordering cannot be proven, so the repair must
  // treat it as unproven even though 12120000's created_at < sent_at
  // comparison would have skipped it via the backfill... modelled with
  // a backfilled send whose sent_at equals the version created_at:
  // 12120000 rule (2) requires ev.created_at < min(sent_at) (strict),
  // so L stays NULL/unknown already; the repair must NOT resurrect it.
  await seedQuoteFull(`daqt_leg_l_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1, {
    status: "sent",
    sentAt: t1,
    sentBy: legCreator,
    channel: "manual",
  })
  await seedVersionFull(`daqt_leg_l_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy", t1)
  await seedAudit(`daqt_leg_l_${legSuffix}`, "quote.sent_recorded", t1, ["status", "recipient_name", "recipient_channel", "sent_at"])
  // M: post-send edit created v2 WITHOUT touching the target (explicit
  // audit has NO recipient_contact_id). Earliest v1 was overwritten to
  // Veli at send time; 12120000 promotes Veli; no explicit protection
  // exists -> repair resets to NULL + unknown.
  await seedQuoteFull(`daqt_leg_m_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_m_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_m_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  await overwriteVersionRecipient(`daqt_leg_m_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy")
  await seedVersionFull(`daqt_leg_m_${legSuffix}`, 2, "dact_veli_leg", "Veli Legacy", t3)
  await db.unsafe(
    `UPDATE "da_quote" SET recipient_contact_id=$2, recipient_name='Veli Legacy', updated_at=$3 WHERE id=$1`,
    [`daqt_leg_m_${legSuffix}`, "dact_veli_leg", t3]
  )
  await seedAudit(`daqt_leg_m_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])
  await seedAudit(`daqt_leg_m_${legSuffix}`, "quote.version_created", "2026-12-14T12:00:00Z", ["active_version", "title", "items", "total_kurus"])

  // O (Rule 4 quote-wide guard regression): v1 has target = recipient
  // (overwritten legacy target that must be cleared), v2 has target !=
  // recipient (deliberate version-level choice that must be preserved).
  // The quote qualifies for legacy-unknown treatment (no explicit
  // post-boundary audit). The Rule 4 NOT EXISTS guard previously used
  // to scan ALL quote versions and suppress clearing v1 merely because
  // v2 had a deliberate mismatch. After the fix each version is
  // evaluated independently: v1's target must be cleared, v2's must
  // survive.
  await seedQuoteFull(`daqt_leg_o_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedVersionFull(`daqt_leg_o_${legSuffix}`, 1, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await db.unsafe(
    `UPDATE "da_quote" SET status='sent', recipient_contact_id=$2, recipient_name='Veli Legacy', recipient_channel='manual', sent_at=$3, sent_by_person_id=$4, active_version=2, updated_at=$3 WHERE id=$1`,
    [`daqt_leg_o_${legSuffix}`, "dact_veli_leg", t2, legCreator]
  )
  // #784 recordSend overwrote the ACTIVE version at send time (v1).
  await overwriteVersionRecipient(`daqt_leg_o_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy")
  // v2 is a deliberate post-send choice with a NON-NULL target that
  // differs from its recipient. This is the sibling that must NOT
  // suppress clearing of v1.
  await seedVersionFull(`daqt_leg_o_${legSuffix}`, 2, "dact_mehmet_leg", "Mehmet Legacy", t3)
  // v2 target (Mehmet) DIFFERS from v2 recipient (Veli) — deliberate
  // per-version choice that must survive migration Rule 4.
  await overwriteVersionRecipient(`daqt_leg_o_${legSuffix}`, 2, "dact_veli_leg", "Veli Legacy")
  // No explicit quote.version_created audit — the quote-level target
  // must be reset by the repair, not preserved by Rule 1.
  await seedAudit(`daqt_leg_o_${legSuffix}`, "quote.sent_recorded", t2, ["status", "recipient_name", "recipient_channel", "sent_at"])

  // Historical order: 11100001 runs AFTER the legacy sends/edits above,
  // so its active-version backfill + partial daqs_backfill_* insert
  // operate on post-send state exactly as in production.
  // The version recipient_contact_id column is created BY 11100001, so
  // the queued #784 active-version overwrites are flushed right before
  // it (column must exist); the quote-row state they mirror is already
  // final, which is precisely the production backfill input.
  await db.unsafe(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "recipient_contact_id" text`)
  for (const flush of pendingVersionOverwrites) await flush()
  await applyMigration(new Migration20261211000001(null as any, null as any))
  // Insert the backfill send row AFTER Migration20261211000001 creates the
  // da_quote_send table, BEFORE Migration20261212120000's backfill reads it.
  await db.unsafe(
    `INSERT INTO "da_quote_send" (id, organization_id, quote_id, version_number, recipient_contact_id, recipient_name, recipient_channel, sent_at, sent_by_person_id, deleted_at)
     VALUES ($1,$2,$3,1,$4,$5,'manual',$6,$7,null)`,
    [`daqs_leg_o_${legSuffix}`, legOrg, `daqt_leg_o_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t2, legCreator]
  )
  await applyMigration(new Migration20261212120000(null as any, null as any))

  // The version target columns are created and the historical backfill is
  // complete at this point. Model the later explicit v2 choice only now;
  // v1 remains the pre-send overwritten legacy snapshot (target equals
  // recipient) and must be cleared by Rule 4.
  await db.unsafe(
    `UPDATE "da_quote_version" SET target_contact_id=$3, target_name=$4 WHERE quote_id=$1 AND version_number=$2`,
    [`daqt_leg_o_${legSuffix}`, 1, "dact_veli_leg", "Veli Legacy"]
  )
  await db.unsafe(
    `UPDATE "da_quote_version" SET target_contact_id=$3, target_name=$4 WHERE quote_id=$1 AND version_number=$2`,
    [`daqt_leg_o_${legSuffix}`, 2, "dact_mehmet_leg", "Mehmet Legacy"]
  )

  const [legA] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_a_${legSuffix}`])
  assert.equal(legA.target_contact_id, "dact_leg_a1", "never-sent quote target backfills from recipient")
  assert.equal(legA.target_legacy_unknown, false)
  // B: active version was overwritten to Veli at send time; 12120000
  // promotes Veli via rule (2) (created_at t1 < backfill sent_at t2).
  // This is the KNOWN DEFECT the repair migration must reset — asserted
  // as the pre-repair state here, then flipped after the repair below.
  const [legB] = await db.unsafe(`SELECT target_contact_id, target_name, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legB.target_contact_id, "dact_veli_leg", "12120000 defect: active-version overwrite masquerades as pre-send proof")
  assert.equal(legB.target_name, "Veli Legacy")
  assert.equal(legB.target_legacy_unknown, false)
  const [legC] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_c_${legSuffix}`])
  assert.equal(legC.target_contact_id, null, "unprovable legacy target stays NULL (never the last send recipient)")
  assert.equal(legC.target_legacy_unknown, true)
  const [legBv1] = await db.unsafe(`SELECT target_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legBv1.target_contact_id, "dact_veli_leg", "defect: version target snapshot copied the send-overwritten recipient")
  const [legCv1] = await db.unsafe(`SELECT target_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_c_${legSuffix}`])
  assert.equal(legCv1.target_contact_id, null)
  // D defect: incomplete legacy send fields -> NO backfill row ->
  // 12120000 rule (1) mistook it for never-sent and promoted Veli.
  const [legD] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_d_${legSuffix}`])
  assert.equal(legD.target_contact_id, "dact_veli_leg", "12120000 defect: missing backfill read as never-sent")
  assert.equal(legD.target_legacy_unknown, false)
  const [legDSends] = await db.unsafe(`SELECT count(*)::int AS n FROM "da_quote_send" WHERE quote_id=$1 AND deleted_at IS NULL`, [`daqt_leg_d_${legSuffix}`])
  assert.equal(Number(legDSends.n), 0, "incomplete legacy send must not produce a backfill row")
  // E/F defect: earliest overwritten v1 (Veli) promoted over the later
  // explicit user choice (Mehmet/Can) — repair must preserve the choice.
  const [legE] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_e_${legSuffix}`])
  assert.equal(legE.target_contact_id, "dact_veli_leg", "12120000 defect: earliest-version overwrite beats explicit later choice")
  const [legF] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_f_${legSuffix}`])
  assert.equal(legF.target_contact_id, "dact_veli_leg", "12120000 defect: earliest-version overwrite beats explicit later choice")
  const [legG] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_g_${legSuffix}`])
  assert.equal(legG.target_contact_id, null, "vehicle-only never-sent quote has no contact target")
  assert.equal(legG.target_legacy_unknown, false, "vehicle-only quote must not be flagged unknown")
  // H: name-only legacy target. Migration12120000 rule (1) only copies
  // target_name when recipient_contact_id IS NOT NULL, so a contactless
  // free-text name stays in recipient_name (never promoted) and the row
  // keeps unknown=false with a NULL target pair — the repair must not
  // resurrect it either.
  const [legH] = await db.unsafe(`SELECT target_contact_id, target_name, recipient_name, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_h_${legSuffix}`])
  assert.equal(legH.target_contact_id, null, "name-only legacy target has no contact id")
  assert.equal(legH.target_name, null, "12120000 never copies a contactless name into target_name")
  assert.equal(legH.recipient_name, "Serbest Metin", "legacy free-text recipient preserved losslessly")
  assert.equal(legH.target_legacy_unknown, false)
  const [legI] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_i_${legSuffix}`])
  assert.equal(legI.target_contact_id, "dact_leg_i1", "vehicle+contact never-sent target is proven")
  assert.equal(legI.target_legacy_unknown, false)
  const [legJ] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_j_${legSuffix}`])
  assert.equal(legJ.target_contact_id, "dact_mehmet_leg", "12120000 defect: re-send recipient promoted as target")
  const [legK] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_k_${legSuffix}`])
  assert.equal(legK.target_contact_id, "dact_ahmet_leg", "strictly-pre-send earliest version (never active at send) is genuine proof")
  assert.equal(legK.target_legacy_unknown, false)
  const [legL] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_l_${legSuffix}`])
  assert.equal(legL.target_contact_id, null, "equality timestamps cannot prove ordering")
  assert.equal(legL.target_legacy_unknown, true)
  const [legM] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_m_${legSuffix}`])
  assert.equal(legM.target_contact_id, "dact_veli_leg", "12120000 defect: overwritten earliest version promoted despite neutral edit")
  const [legN] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_n_${legSuffix}`])
  assert.equal(legN.target_contact_id, "dact_nuri_leg", "12120000 correctly proves send-to-original-target from never-active v1")
  assert.equal(Boolean(legN.target_legacy_unknown), false)

  // Forward repair: must reset ONLY the provably-buggy assignments
  // (B, D, J, M) and preserve explicit choices (E, F), genuine proof
  // (K), never-sent targets (A, I), vehicle-only (G), name-only (H),
  // and already-unknown rows (C, L). Legacy recipient_* and backfill
  // sends stay intact; re-running must be a no-op (idempotent).
  await applyMigration(new Migration20261215000001(null as any, null as any))
  for (const [dis, expectedId, expectedUnknown] of [
    [`daqt_leg_b_${legSuffix}`, null, true],
    [`daqt_leg_d_${legSuffix}`, null, true],
    [`daqt_leg_j_${legSuffix}`, null, true],
    [`daqt_leg_m_${legSuffix}`, null, true],
    [`daqt_leg_e_${legSuffix}`, "dact_veli_leg", false],
    [`daqt_leg_f_${legSuffix}`, "dact_veli_leg", false],
    [`daqt_leg_k_${legSuffix}`, "dact_ahmet_leg", false],
    [`daqt_leg_n_${legSuffix}`, "dact_nuri_leg", false],
    [`daqt_leg_a_${legSuffix}`, "dact_leg_a1", false],
    [`daqt_leg_i_${legSuffix}`, "dact_leg_i1", false],
    [`daqt_leg_g_${legSuffix}`, null, false],
    [`daqt_leg_h_${legSuffix}`, null, false],
    [`daqt_leg_c_${legSuffix}`, null, true],
    [`daqt_leg_l_${legSuffix}`, null, true],
  ] as const) {
    const [row] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [dis])
    assert.equal(row.target_contact_id, expectedId, `repair outcome for ${dis}`)
    assert.equal(Boolean(row.target_legacy_unknown), expectedUnknown, `repair unknown flag for ${dis}`)
  }
  // E/F note: the repair preserves the CURRENT target (Veli, from
  // 12120000) for explicitly-retargeted quotes — it never resurrects
  // Mehmet/Can from history, because only the audit proves a choice
  // existed, not which contact it named at repair-detection time; the
  // version rows v2 still carry Mehmet/Can for the UI to surface.
  // NOTE: the pre-12120000 version backfill (target = recipient only
  // when version.created_at < first send) never fills target on the
  // post-send v2 rows (created t3 > first send t2), so the explicit
  // v2 choice SURVIVES in recipient_contact_id on the version row —
  // which is precisely what the repair must preserve (trustedVersionTarget_
  // falls back to recipient only for proven rows; see repair rule 4).
  // The earlier "v2 target snapshot preserved" assertion expected a
  // target_contact_id the 12120000 backfill never writes here; the
  // correct expectation is the recipient mirror intact + target NULL.
  const [legEv2] = await db.unsafe(`SELECT target_contact_id, recipient_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=2`, [`daqt_leg_e_${legSuffix}`])
  assert.equal(legEv2.recipient_contact_id, "dact_mehmet_leg", "explicit v2 recipient mirror preserved by repair")
  assert.equal(legEv2.target_contact_id, null, "12120000 never wrote target on post-send v2 (no pre-send proof)")
  const [legFv2] = await db.unsafe(`SELECT target_contact_id, recipient_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=2`, [`daqt_leg_f_${legSuffix}`])
  assert.equal(legFv2.recipient_contact_id, "dact_can_leg", "explicit v2 recipient mirror preserved by repair")
  assert.equal(legFv2.target_contact_id, null)
  const [legBv1Fixed] = await db.unsafe(`SELECT target_contact_id, target_name, recipient_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legBv1Fixed.target_contact_id, null, "buggy version target snapshot cleared")
  assert.equal(legBv1Fixed.target_name, null)
  assert.equal(legBv1Fixed.recipient_contact_id, "dact_veli_leg", "legacy recipient mirror preserved losslessly")
  const [legBQuote] = await db.unsafe(`SELECT recipient_contact_id, recipient_name FROM "da_quote" WHERE id=$1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legBQuote.recipient_contact_id, "dact_veli_leg", "quote legacy recipient preserved")
  const [legBSends] = await db.unsafe(`SELECT count(*)::int AS n FROM "da_quote_send" WHERE quote_id=$1 AND deleted_at IS NULL AND id LIKE 'daqs_backfill_%'`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(Number(legBSends.n), 1, "backfill send history preserved")
  // O (Rule 4 quote-wide guard regression): v1 (target = recipient,
  // overwritten legacy target) must be CLEARED; v2 (target != recipient,
  // deliberate choice) must be PRESERVED. The quote-level target is
  // reset to NULL + unknown because there is no explicit audit.
  const [legOQuote] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_o_${legSuffix}`])
  assert.equal(legOQuote.target_contact_id, null, "O: quote-level target reset (no explicit audit)")
  assert.equal(Boolean(legOQuote.target_legacy_unknown), true, "O: quote flagged legacy-unknown")
  const [legOv1] = await db.unsafe(`SELECT target_contact_id, target_name, recipient_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_o_${legSuffix}`])
  assert.equal(legOv1.target_contact_id, null, "O: v1 equal-target snapshot cleared (NOT blocked by v2 sibling)")
  assert.equal(legOv1.target_name, null)
  assert.equal(legOv1.recipient_contact_id, "dact_veli_leg", "O: v1 legacy recipient mirror preserved")
  const [legOv2] = await db.unsafe(`SELECT target_contact_id, target_name, recipient_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=2`, [`daqt_leg_o_${legSuffix}`])
  assert.equal(legOv2.target_contact_id, "dact_mehmet_leg", "O: v2 deliberate mismatch target preserved")
  assert.equal(legOv2.target_name, "Mehmet Legacy")
  assert.equal(legOv2.recipient_contact_id, "dact_veli_leg", "O: v2 recipient mirror differs from target")
  // Idempotency: second run changes nothing.
  await applyMigration(new Migration20261215000001(null as any, null as any))
  const [legOBagain] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_o_${legSuffix}`])
  assert.equal(legOBagain.target_contact_id, null, "O: idempotent after second run")
  assert.equal(Boolean(legOBagain.target_legacy_unknown), true, "O: idempotent unknown flag")
  console.log("PASS DA-QUOTE-REPAIR historical-order migration chain + forward repair (buggy reset, explicit preserved)")

  // G03 access backfill: only the linked APPROVED application's values.
  // Denetçi A7/A7-residual: schema setup must be fresh-safe AND
  // shared-DB-safe — stub tables BEFORE their ALTERs, create the
  // application table only when absent (its migration has no
  // IF NOT EXISTS), apply the tax migration's idempotent subset, widen
  // the status check idempotently, and seed a DDL-conforming row
  // (daorgapp_ + 32-hex id, business_kind, existing applicant person).
  await db.unsafe(`CREATE TABLE IF NOT EXISTS "da_organization" ("id" text PRIMARY KEY, "name" text NOT NULL, "slug" text, "status" text, "deleted_at" timestamptz, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`)
  await db.unsafe(`CREATE TABLE IF NOT EXISTS "da_person" ("id" text PRIMARY KEY, "display_name" text, "deleted_at" timestamptz)`)
  const appTable = (await db.unsafe(`SELECT to_regclass('public.da_organization_application') AS t`))[0].t
  if (!appTable) {
    await applyMigration(new Migration20261104090000(null as any, null as any))
  }
  await db.unsafe(`alter table da_organization_application add column if not exists tax_identifier text check(tax_identifier is null or tax_identifier ~ '^[0-9]{10,11}$')`)
  await db.unsafe(`alter table da_organization_application add column if not exists organization_id text references da_organization(id)`)
  await db.unsafe(`alter table da_organization_application add column if not exists requested_slug text`)
  await db.unsafe(`alter table da_organization add column if not exists tax_identifier text check(tax_identifier is null or tax_identifier ~ '^[0-9]{10,11}$')`)
  await db.unsafe(`alter table da_organization_application drop constraint if exists da_organization_application_status_check`)
  await db.unsafe(`alter table da_organization_application add constraint da_organization_application_status_check check (status in ('draft','withdrawn','submitted','correction_requested','rejected','approved'))`)
  await db.unsafe(
    `INSERT INTO "da_organization" (id, name) VALUES ($1,'Görünen Ad A.Ş.') ON CONFLICT (id) DO NOTHING`,
    [legOrg]
  )
  await db.unsafe(
    `INSERT INTO "da_person" (id, display_name) VALUES ($1,'Legacy Applicant') ON CONFLICT (id) DO NOTHING`,
    [legCreator]
  )
  await db.unsafe(
    `INSERT INTO "da_organization_application" (id, organization_id, applicant_person_id, business_kind, legal_name, tax_identifier, landline_phone, requested_slug, status)
     VALUES ($1,$2,$3,'legal_company','Resmi Legacy Ltd. Şti.','1098765432','0216 111 11 11',$4,'approved')
     ON CONFLICT (id) DO NOTHING`,
    [`daorgapp_${randomUUID().replace(/-/g, "")}`, legOrg, legCreator, `leg-app-${legSuffix}`]
  )
  await applyMigration(new Migration20261212130000(null as any, null as any))
  const [legOrgRow] = await db.unsafe(`SELECT name, legal_name, company_phone, official_address FROM "da_organization" WHERE id=$1`, [legOrg])
  assert.equal(legOrgRow.name, "Görünen Ad A.Ş.", "display name untouched by G03 backfill")
  assert.equal(legOrgRow.legal_name, "Resmi Legacy Ltd. Şti.", "legal_name backfills only from the approved application")
  assert.equal(legOrgRow.company_phone, "0216 111 11 11")
  assert.equal(legOrgRow.official_address, null, "no address source existed; none invented")
  console.log("PASS #779 G02/G03 seeded legacy migration backfills (evidence-bound, unknown flagged)")

  // New quote-key fingerprints and keyset query indexes are additive and
  // applied only to the disposable PG16 test schema.
  await applyMigration(new Migration20261225000001(null as any, null as any))
  await applyMigration(new Migration20261225000002(null as any, null as any))
  const quoteListIndexes = await db.unsafe(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = current_schema() AND tablename = 'da_quote'
       AND indexname IN (
         'IDX_da_quote_org_created_live',
         'IDX_da_quote_org_vehicle_created_live',
         'IDX_da_quote_org_target_created_live'
       )`
  )
  assert.deepEqual(
    new Set(quoteListIndexes.map((row: any) => row.indexname)),
    new Set(["IDX_da_quote_org_created_live", "IDX_da_quote_org_vehicle_created_live", "IDX_da_quote_org_target_created_live"]),
    "PG16 migration must create both live quote keyset indexes"
  )

  const orgId = `daorg_qt_${randomUUID().slice(0, 8)}`
  const otherOrgId = `daorg_other_${randomUUID().slice(0, 8)}`
  const personId = `daper_qt_${randomUUID().slice(0, 8)}`
  const approverPersonId = `daper_qa_${randomUUID().slice(0, 8)}`
  const allowOwner = async () => ({
    organizationId: orgId,
    personId,
    actorType: "customer" as const,
    actorId: "cus_qt_1",
    role: "owner" as const,
  })
  // #779 four-eyes: approver must differ from the quote creator.
  const allowApprover = async () => ({
    organizationId: orgId,
    personId: approverPersonId,
    actorType: "customer" as const,
    actorId: "cus_qt_2",
    role: "owner" as const,
  })

  // 1. Real QuoteModuleService createQuote + updateQuoteVersion + recordSend + outbox claim/read/ack inside PG16 transactions
  let quoteId = ""
  let auditId = ""
  await db.begin(async (tx: Query) => {
    const { svc, ctx } = bindQuoteServiceToTx(tx)
    const created = await svc.createQuote(
      orgId,
      {
        vehicle_id: "daveh_test1",
        title: "Fren Bakim Teklifi",
        recipient_contact_id: "dact_keep_99",
        items: [{ description: "On Balata", quantity: 1, unit_price_kurus: 100000 }],
        idempotency_key: "pg16-create-key-1",
      },
      allowOwner,
      ctx as any,
      // #779 G03 complete company snapshot + G01 vehicle snapshot.
      { legal_name: "Test Otomotiv Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" },
      { plate: "34PG16TES", vin: "WP0ZZZ99ZTS392124", make: "Volkswagen", model: "Golf", model_year: 2020, label: "34PG16TES — Volkswagen Golf" }
    )
    quoteId = created.id
    const replayedCreate = await svc.createQuote(
      orgId,
      {
        vehicle_id: "daveh_test1",
        title: "Fren Bakim Teklifi",
        recipient_contact_id: "dact_keep_99",
        items: [{ description: "On Balata", quantity: 1, unit_price_kurus: 100000 }],
        idempotency_key: "pg16-create-key-1",
      },
      allowOwner,
      ctx as any,
      { legal_name: "Test Otomotiv Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" },
      { plate: "34PG16TES", vin: "WP0ZZZ99ZTS392124", make: "Volkswagen", model: "Golf", model_year: 2020, label: "34PG16TES — Volkswagen Golf" }
    )
    assert.equal(replayedCreate.id, created.id, "same create key + same payload replays the original quote")
    await assert.rejects(
      () => svc.createQuote(
        orgId,
        {
          vehicle_id: "daveh_test1",
          title: "Different Payload",
          recipient_contact_id: "dact_keep_99",
          items: [{ description: "On Balata", quantity: 1, unit_price_kurus: 100000 }],
          idempotency_key: "pg16-create-key-1",
        },
        allowOwner,
        ctx as any,
        { legal_name: "Test Otomotiv Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" },
        { plate: "34PG16TES", vin: "WP0ZZZ99ZTS392124", make: "Volkswagen", model: "Golf", model_year: 2020, label: "34PG16TES — Volkswagen Golf" }
      ),
      /QUOTE_IDEMPOTENCY_CONFLICT/
    )
    await assert.rejects(
      () => svc.recordSend(orgId, quoteId, { recipient_name: "Mehmet", recipient_channel: "whatsapp", expected_version: 1 }, allowOwner, ctx as any),
      /QUOTE_APPROVAL_REQUIRED/
    )
    await svc.approveQuote(orgId, quoteId, allowApprover, ctx as any, { expected_version: 1 })
    const [v1Approved] = await tx.unsafe(`SELECT status FROM "da_quote_version" WHERE quote_id = $1 AND version_number = 1`, [quoteId])
    assert.equal(v1Approved.status, "approved")
    await svc.recordSend(orgId, quoteId, { recipient_name: "Mehmet", recipient_channel: "whatsapp", expected_version: 1 }, allowOwner, ctx as any)
    const [qRow] = await tx.unsafe(`SELECT recipient_contact_id, target_contact_id, status, approved_by_person_id, approved_version FROM "da_quote" WHERE id = $1`, [quoteId])
    assert.equal(qRow.status, "sent")
    assert.equal(qRow.recipient_contact_id, "dact_keep_99")
    // #779 G02: send to "Mehmet" (no contact) must not move the target.
    assert.equal(qRow.target_contact_id, "dact_keep_99")
    assert.equal(qRow.approved_by_person_id, approverPersonId)
    assert.equal(Number(qRow.approved_version), 1)
    const [v1Row] = await tx.unsafe(`SELECT recipient_name, target_contact_id, vehicle_plate, vehicle_vin, status FROM "da_quote_version" WHERE quote_id = $1 AND version_number = 1`, [quoteId])
    // Version target name stays the creation-time value (null here);
    // the send recipient "Mehmet" lives only on da_quote_send.
    assert.equal(v1Row.recipient_name, null)
    assert.equal(v1Row.target_contact_id, "dact_keep_99")
    assert.equal(v1Row.vehicle_vin, "WP0ZZZ99ZTS392124")
    assert.equal(v1Row.vehicle_plate, "34PG16TES")
    assert.equal(v1Row.status, "sent")
    // Second send of the same version to an explicit other recipient,
    // then an idempotent replay: exactly two append-only rows.
    await svc.recordSend(orgId, quoteId, { recipient_name: "Veli", recipient_contact_id: "dact_veli_99", recipient_channel: "email", expected_version: 1, idempotency_key: "pg16-send-key-1" }, allowOwner, ctx as any)
    await svc.recordSend(orgId, quoteId, { recipient_name: "Veli", recipient_contact_id: "dact_veli_99", recipient_channel: "email", expected_version: 1, idempotency_key: "pg16-send-key-1" }, allowOwner, ctx as any)
    const sendRowsPre = await tx.unsafe(`SELECT recipient_name, recipient_contact_id FROM "da_quote_send" WHERE quote_id = $1 AND deleted_at IS NULL ORDER BY sent_at ASC, id ASC`, [quoteId])
    assert.equal(sendRowsPre.length, 2)
    assert.equal(sendRowsPre[0].recipient_name, "Mehmet")
    assert.equal(sendRowsPre[0].recipient_contact_id, null)
    assert.equal(sendRowsPre[1].recipient_contact_id, "dact_veli_99")
    const [qRowAfterSends] = await tx.unsafe(`SELECT target_contact_id FROM "da_quote" WHERE id = $1`, [quoteId])
    assert.equal(qRowAfterSends.target_contact_id, "dact_keep_99")
    // Category B1: keyset send-history paging over the real harness SQL
    // ($or tuple predicate) — page 1 + page 2 disjoint and complete.
    const histPage1 = await svc.listQuoteSendHistory(orgId, quoteId, { limit: 1 })
    assert.equal(histPage1.sends.length, 1)
    assert.equal(histPage1.has_more, true)
    const histPage2 = await svc.listQuoteSendHistory(orgId, quoteId, { cursor: histPage1.next_cursor, limit: 1 })
    assert.equal(histPage2.sends.length, 1)
    assert.equal(histPage2.has_more, false)
    assert.notEqual(histPage1.sends[0].id, histPage2.sends[0].id)
    assert.equal(histPage2.sends[0].recipient_contact_id, "dact_veli_99")

    await assert.rejects(
      () => svc.updateQuoteVersion(orgId, quoteId, { title: "Stale", expected_version: 99 }, allowOwner, ctx as any),
      /QUOTE_VERSION_CONFLICT/
    )
    await svc.updateQuoteVersion(orgId, quoteId, { title: "Fren Bakim Teklifi v2", expected_version: 1 }, allowOwner, ctx as any)
    const [qRowV2] = await tx.unsafe(`SELECT status, approved_by_person_id, approved_version, active_version, recipient_channel, sent_at, sent_by_person_id FROM "da_quote" WHERE id = $1`, [quoteId])
    assert.equal(qRowV2.status, "draft")
    assert.equal(qRowV2.approved_by_person_id, null)
    assert.equal(qRowV2.approved_version, null)
    assert.equal(Number(qRowV2.active_version), 2)
    // #779 Slice 2 (reviewer B2): new draft must not retain send context.
    assert.equal(qRowV2.recipient_channel, null, "v2 draft must clear recipient_channel (Q09)")
    assert.equal(qRowV2.sent_at, null)
    assert.equal(qRowV2.sent_by_person_id, null)
    const [v2Row] = await tx.unsafe(`SELECT recipient_channel, sent_at, approved_by_person_id, vehicle_id, recipient_contact_id FROM "da_quote_version" WHERE quote_id = $1 AND version_number = 2`, [quoteId])
    assert.equal(v2Row.recipient_channel, null)
    assert.equal(v2Row.sent_at, null)
    assert.equal(v2Row.approved_by_person_id, null)
    // #779 G01: v2 carries the v1 vehicle snapshot verbatim.
    const [v2Veh] = await tx.unsafe(`SELECT vehicle_plate, vehicle_vin, vehicle_label FROM "da_quote_version" WHERE quote_id = $1 AND version_number = 2`, [quoteId])
    assert.equal(v2Veh.vehicle_plate, "34PG16TES")
    assert.equal(v2Veh.vehicle_vin, "WP0ZZZ99ZTS392124")
    // Append-only send history: exactly the two v1 sends above.
    const sendRows = await tx.unsafe(`SELECT version_number, recipient_channel, sent_by_person_id FROM "da_quote_send" WHERE quote_id = $1 AND deleted_at IS NULL`, [quoteId])
    assert.equal(sendRows.length, 2)
    assert.equal(Number(sendRows[0].version_number), 1)
    assert.equal(sendRows[0].recipient_channel, "whatsapp")

    const claim = await svc.claimQuoteAuditOutbox(ctx as any)
    assert.ok(claim)
    const read = await svc.readClaimedQuoteAudit(claim!, ctx as any)
    assert.equal(read.state, "valid")
    auditId = String((read as any).event.id)
    assert.equal(await svc.acknowledgeQuoteAudit(claim!, ctx as any), true)

    // #779 G02: contact-history keyset pagination must execute its own SQL on
    // the real PG16 transaction; send-history page 2 above is a different API.
    const targetHistoryQuote = await svc.createQuote(
      orgId,
      {
        vehicle_id: "daveh_test1",
        title: "Rehber hedef sayfa 2",
        target_contact_id: "dact_veli_99",
        recipient_name: "Veli",
        items: [{ description: "Rehber sayfalama", quantity: 1, unit_price_kurus: 1000 }],
      },
      allowOwner,
      ctx as any
    )

    // Make the pre-insert ordering deterministic inside this transaction:
    // targetHistoryQuote is first, the original quote is second.
    await tx.unsafe(
      `UPDATE da_quote SET created_at = CASE
         WHEN id = $1 THEN now() + interval '2 seconds'
         WHEN id = $2 THEN now() + interval '1 second'
         ELSE created_at
       END
       WHERE organization_id = $3 AND id IN ($1, $2)`,
      [targetHistoryQuote.id, quoteId, orgId]
    )

    // Real PostgreSQL 16 keyset pagination for the main quote list.
    const liveQuotePage1 = await svc.listLiveQuotes(orgId, null, { limit: 1, useCursor: true })
    assert.equal(liveQuotePage1.quotes.length, 1)
    assert.equal(liveQuotePage1.has_more, true)
    assert.ok(liveQuotePage1.next_cursor)
    assert.equal(Object.prototype.hasOwnProperty.call(liveQuotePage1.quotes[0], "_cursor_created_at"), false)
    // Add a newer quote after page one. The next page must still return the
    // prior second row; OFFSET-based pagination would be shifted by this insert.
    const insertedAfterCursor = await svc.createQuote(
      orgId,
      {
        vehicle_id: "daveh_test1",
        title: "Imleç sonrası yeni teklif",
        target_contact_id: "dact_keep_99",
        recipient_name: "Ali",
        items: [{ description: "Concurrent insert", quantity: 1, unit_price_kurus: 2000 }],
      },
      allowOwner,
      ctx as any
    )
    await tx.unsafe(
      `UPDATE da_quote SET created_at = now() + interval '3 seconds' WHERE id = $1 AND organization_id = $2`,
      [insertedAfterCursor.id, orgId]
    )
    const liveQuotePage2 = await svc.listLiveQuotes(orgId, null, {
      limit: 1,
      useCursor: true,
      cursor: liveQuotePage1.next_cursor,
    })
    assert.equal(liveQuotePage2.quotes.length, 1)
    assert.equal(liveQuotePage2.quotes[0].id, quoteId)
    assert.notEqual(liveQuotePage2.quotes[0].id, insertedAfterCursor.id)
    assert.equal(liveQuotePage2.has_more, false)
    assert.equal(liveQuotePage2.next_cursor, null)

    // Make the original sent quote expire without changing its persisted
    // lifecycle status. Both main-list and Rehber history must derive the
    // same display state from the stored validity timestamp.
    await tx.unsafe(
      `UPDATE da_quote SET status = 'sent', valid_until = now() - interval '1 day'
       WHERE id = $1 AND organization_id = $2`,
      [quoteId, orgId]
    )
    const contactHistoryPage1 = await svc.listContactQuoteHistory(
      orgId, "dact_veli_99", { limit: 1 }, ctx as any
    )
    assert.equal(contactHistoryPage1.quotes.length, 1)
    assert.equal(contactHistoryPage1.has_more, true)
    assert.ok(contactHistoryPage1.next_cursor)
    const contactHistoryPage2 = await svc.listContactQuoteHistory(
      orgId, "dact_veli_99", { cursor: contactHistoryPage1.next_cursor, limit: 1 }, ctx as any
    )
    assert.equal(contactHistoryPage2.quotes.length, 1)
    assert.equal(contactHistoryPage2.has_more, false)
    assert.equal(contactHistoryPage2.next_cursor, null)
    const contactHistoryRows = [...contactHistoryPage1.quotes, ...contactHistoryPage2.quotes]
    assert.equal(new Set(contactHistoryRows.map(q => q.id)).size, 2)
    assert.deepEqual(new Set(contactHistoryRows.map(q => q.id)), new Set([quoteId, targetHistoryQuote.id]))
    const recipientHistoryRow = contactHistoryRows.find(q => q.id === quoteId)
    const targetHistoryRow = contactHistoryRows.find(q => q.id === targetHistoryQuote.id)
    assert.equal(recipientHistoryRow.relation, "recipient")
    assert.equal(recipientHistoryRow.status, "sent", "the persisted lifecycle status remains unchanged")
    assert.equal(recipientHistoryRow.effective_status, "expired", "Rehber history derives the same expired display state")
    assert.equal(recipientHistoryRow.sends.length, 1)
    assert.equal(recipientHistoryRow.sends[0].recipient_contact_id, "dact_veli_99")
    assert.equal(targetHistoryRow.relation, "target")
    assert.equal(targetHistoryRow.sends.length, 0)
    const [firstHistoryRow] = contactHistoryPage1.quotes
    const [secondHistoryRow] = contactHistoryPage2.quotes
    const exactCursor = JSON.parse(Buffer.from(contactHistoryPage1.next_cursor!, "base64url").toString("utf8"))
    assert.match(firstHistoryRow._cursor_created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/)
    assert.equal(exactCursor.t, firstHistoryRow._cursor_created_at)
    const firstTime = String(firstHistoryRow._cursor_created_at)
    const secondTime = String(secondHistoryRow._cursor_created_at)
    assert.ok(firstTime > secondTime || (firstTime === secondTime && firstHistoryRow.id > secondHistoryRow.id),
      "contact-history pages preserve the exact microsecond (created_at DESC, id DESC) cursor order")
  })

  // 1b. #779 G03 PG16: draft tolerates incomplete company data, approve
  // is blocked field-level, completing via a new version unblocks it.
  await db.begin(async (tx: Query) => {
    const { svc, ctx } = bindQuoteServiceToTx(tx)
    const incomplete = await svc.createQuote(
      orgId,
      { vehicle_id: "daveh_test1", title: "Eksik Kurumsal Teklif", recipient_contact_id: "dact_keep_99", items: [{ description: "Balata", quantity: 1, unit_price_kurus: 5000 }] },
      allowOwner,
      ctx as any
    )
    await assert.rejects(
      () => svc.approveQuote(orgId, incomplete.id, allowApprover, ctx as any, { expected_version: 1 }),
      /QUOTE_COMPANY_INCOMPLETE:legal_name,tax_identifier,phone,address/
    )
    await svc.updateQuoteVersion(
      orgId, incomplete.id, { title: "Eksik Kurumsal Teklif v2", expected_version: 1 },
      allowOwner, ctx as any,
      { legal_name: "Test Otomotiv Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" }
    )
    // Four-eyes: v2 creator is allowOwner (personId); approver differs.
    await svc.approveQuote(orgId, incomplete.id, allowApprover, ctx as any, { expected_version: 2 })
    const [compRow] = await tx.unsafe(`SELECT company_legal_name, company_tax_identifier, company_phone, company_address FROM "da_quote_version" WHERE quote_id = $1 AND version_number = 2`, [incomplete.id])
    assert.equal(compRow.company_tax_identifier, "1234567890")
    assert.equal(compRow.company_phone, "0216 000 00 00")
    // Official export of the approved version renders from snapshot.
    const exported = await svc.exportQuoteDocument(orgId, incomplete.id, "pdf", allowApprover, ctx as any)
    assert.equal(exported.buffer.toString("latin1", 0, 8), "%PDF-1.4")
  })

  // 2. Policy A L-point rejection inside real QuoteModuleService transaction rolls back quote, version, settings, audit & outbox
  const rollbackOrgId = `daorg_rb_${randomUUID().slice(0, 8)}`
  await assert.rejects(
    () =>
      db.begin(async (tx: Query) => {
        const { svc, ctx } = bindQuoteServiceToTx(tx)
        await svc.createQuote(
          rollbackOrgId,
          { vehicle_id: "daveh_rb1", title: "Revoked Actor Quote", items: [{ description: "Balata", quantity: 1, unit_price_kurus: 5000 }] },
          async () => {
            throw new Error("QUOTE_ACCESS_DENIED")
          },
          ctx as any
        )
      }),
    /QUOTE_ACCESS_DENIED/
  )
  assert.equal((await db.unsafe(`SELECT id FROM "da_quote" WHERE organization_id = $1`, [rollbackOrgId])).length, 0)
  assert.equal((await db.unsafe(`SELECT id FROM "da_quote_version" WHERE organization_id = $1`, [rollbackOrgId])).length, 0)
  assert.equal((await db.unsafe(`SELECT id FROM "da_quote_org_settings" WHERE organization_id = $1`, [rollbackOrgId])).length, 0)
  assert.equal((await db.unsafe(`SELECT id FROM "da_quote_audit_event" WHERE organization_id = $1`, [rollbackOrgId])).length, 0)

  // 3. Ownership immutability trigger & append-only audit trigger
  await assert.rejects(
    () => db.unsafe(`UPDATE "da_quote" SET organization_id = $1 WHERE id = $2`, [otherOrgId, quoteId]),
    /organization_id is immutable/
  )
  await assert.rejects(
    () => db.unsafe(`UPDATE "da_quote_audit_event" SET action = 'quote.deleted' WHERE id = $1`, [auditId]),
    /append-only/
  )
  await assert.rejects(
    () => db.unsafe(`DELETE FROM "da_quote_audit_event" WHERE id = $1`, [auditId]),
    /append-only/
  )

  await verifyLegacyTargetImpactAnalysisSql()
  console.log("PASS Slice 4 PG16 real QuoteModuleService transactions, Policy A rollback, outbox relay, and triggers")
  await db.close()
}

run().catch(async (err) => {
  console.error(err)
  await db.close()
  process.exit(1)
})
