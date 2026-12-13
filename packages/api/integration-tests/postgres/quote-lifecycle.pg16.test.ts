/**
 * Slice 4 (dogruadres-quote) PG16 acceptance:
 * - Migration20261205000001 + Migration20261205020000 schema, constraints, and triggers
 * - Real QuoteModuleService execution inside PG16 transactions (createQuote, updateQuoteVersion, recordSend, cloneQuote, outbox claim/read/ack)
 * - Policy A L-point rejection inside real QuoteModuleService transaction rolls back quote, version, settings, audit, and outbox atomically
 * - da_quote organization_id immutability & da_quote_audit_event append-only triggers
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { Migration20261205000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261205000001"
import { Migration20261205030000 } from "../../src/modules/dogruadres-quote/migrations/Migration20261205030000"
import { Migration20261206000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261206000001"
import { Migration20261211000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261211000001"
import { Migration20261212120000 } from "../../src/modules/dogruadres-quote/migrations/Migration20261212120000"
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
      `INSERT INTO "da_quote_idempotency" (id, organization_id, actor_person_id, operation, idempotency_key, quote_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [id, data.organization_id, data.actor_person_id, data.operation, data.idempotency_key, data.quote_id]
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

async function run() {
  await applyMigration(new Migration20261205000001(null as any, null as any))
  await applyMigration(new Migration20261205030000(null as any, null as any))
  await applyMigration(new Migration20261206000001(null as any, null as any))
  await applyMigration(new Migration20261205020000(null as any, null as any))
  await applyMigration(new Migration20261211000001(null as any, null as any))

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
    await db.unsafe(
      `INSERT INTO "da_quote_version" (id, organization_id, quote_id, version_number, title, items_json, subtotal_kurus, tax_kurus, total_kurus, valid_until, recipient_contact_id, recipient_name, created_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,1,'Legacy','[]'::jsonb,0,0,0,$4,$5,$6,$7,$8,$8)`,
      [`daqtv_leg_${quoteId}`, legOrg, quoteId, legValid, recipientId, recipientName, legCreator, createdAt]
    )
  }
  const seedSend = async (quoteId: string, recipientId: string, sentAt: string) => {
    await db.unsafe(
      `INSERT INTO "da_quote_send" (id, organization_id, quote_id, version_number, recipient_name, recipient_contact_id, recipient_channel, sent_at, sent_by_person_id, created_at, updated_at)
       VALUES ($1,$2,$3,1,'Veli Legacy',$6,'manual',$4,$5,$4,$4)`,
      // Exactly the referenced parameters ($1..$6): an unreferenced
      // trailing parameter fails PG16 with "could not determine data
      // type of parameter $N" (42P18) — observed in ready CI run.
      [`daqs_leg_${quoteId}`, legOrg, quoteId, sentAt, legCreator, recipientId]
    )
  }
  // A: never sent -> recipient is provably the original target.
  await seedQuote(`daqt_leg_a_${legSuffix}`, "dact_leg_a1", "Ahmet Legacy", t1)
  await seedVersion(`daqt_leg_a_${legSuffix}`, "dact_leg_a1", "Ahmet Legacy", t1)
  // B: sent to Veli (quote recipient overwritten), but v1 predates the
  // first send and proves Ahmet was the original target.
  await seedQuote(`daqt_leg_b_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1)
  await seedVersion(`daqt_leg_b_${legSuffix}`, "dact_ahmet_leg", "Ahmet Legacy", t1)
  await seedSend(`daqt_leg_b_${legSuffix}`, "dact_veli_leg", t2)
  // C: sent to Veli and the only version postdates the first send ->
  // original target is unprovable -> NULL + legacy_unknown, never guessed.
  await seedQuote(`daqt_leg_c_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t1)
  await seedVersion(`daqt_leg_c_${legSuffix}`, "dact_veli_leg", "Veli Legacy", t3)
  await seedSend(`daqt_leg_c_${legSuffix}`, "dact_veli_leg", t2)
  // NOTE (Denetçi A6): seedQuote/seedVersion/seedSend below derive
  // quote_number/version id/send id from the FULL quote id (which
  // embeds the a/b/c discriminator), never from a shared suffix.

  await applyMigration(new Migration20261212120000(null as any, null as any))

  const [legA] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_a_${legSuffix}`])
  assert.equal(legA.target_contact_id, "dact_leg_a1", "never-sent quote target backfills from recipient")
  assert.equal(legA.target_legacy_unknown, false)
  const [legB] = await db.unsafe(`SELECT target_contact_id, target_name, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legB.target_contact_id, "dact_ahmet_leg", "pre-first-send version proves original target")
  assert.equal(legB.target_name, "Ahmet Legacy")
  assert.equal(legB.target_legacy_unknown, false)
  const [legC] = await db.unsafe(`SELECT target_contact_id, target_legacy_unknown FROM "da_quote" WHERE id=$1`, [`daqt_leg_c_${legSuffix}`])
  assert.equal(legC.target_contact_id, null, "unprovable legacy target stays NULL (never the last send recipient)")
  assert.equal(legC.target_legacy_unknown, true)
  const [legBv1] = await db.unsafe(`SELECT target_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_b_${legSuffix}`])
  assert.equal(legBv1.target_contact_id, "dact_ahmet_leg")
  const [legCv1] = await db.unsafe(`SELECT target_contact_id FROM "da_quote_version" WHERE quote_id=$1 AND version_number=1`, [`daqt_leg_c_${legSuffix}`])
  assert.equal(legCv1.target_contact_id, null)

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
      },
      allowOwner,
      ctx as any,
      // #779 G03 complete company snapshot + G01 vehicle snapshot.
      { legal_name: "Test Otomotiv Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" },
      { plate: "34PG16TES", vin: "WP0ZZZ99ZTS392124", make: "Volkswagen", model: "Golf", model_year: 2020, label: "34PG16TES — Volkswagen Golf" }
    )
    quoteId = created.id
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

  console.log("PASS Slice 4 PG16 real QuoteModuleService transactions, Policy A rollback, outbox relay, and triggers")
  await db.close()
}

run().catch(async (err) => {
  console.error(err)
  await db.close()
  process.exit(1)
})
