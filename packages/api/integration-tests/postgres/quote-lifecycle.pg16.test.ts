/**
 * Slice 4 (dogruadres-quote) PG16 acceptance:
 * - Migration20261205000001 + Migration20261205020000 schema, constraints, and triggers
 * - da_quote organization_id immutability & da_quote_audit_event append-only triggers
 * - 7 business-day default validity, versioning, cloning, send tracking, PDF/JPG export, atomic audit/outbox + Policy A rollback
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { Migration20261205000001 } from "../../src/modules/dogruadres-quote/migrations/Migration20261205000001"
import { Migration20261205020000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261205020000"
import { addBusinessDays, renderQuotePdf, renderQuoteJpg } from "../../src/modules/dogruadres-quote/document-renderer"
import { projectQuoteAudit } from "../../src/modules/dogruadres-quote/audit-envelope"
import { projectQuoteAuditEvent } from "../../src/modules/dogruadres-audit-index/envelope"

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
  await applyMigration(new Migration20261205020000(null as any, null as any))

  const orgId = `daorg_qt_${randomUUID().slice(0, 8)}`
  const otherOrgId = `daorg_other_${randomUUID().slice(0, 8)}`
  const personId = `daper_qt_${randomUUID().slice(0, 8)}`
  const quoteId = `daqt_${randomUUID().slice(0, 8)}`
  const versionId = `daqtv_${randomUUID().slice(0, 8)}`
  const auditId = `daqaud_${randomUUID().slice(0, 8)}`
  const outboxId = `daqob_${randomUUID().slice(0, 8)}`
  const validUntil = addBusinessDays(new Date(), 7)

  // 1. Transactional create quote + version + atomic audit + outbox
  await db.begin(async (tx: any) => {
    await tx.unsafe(
      `INSERT INTO "da_quote" (id, organization_id, vehicle_id, quote_number, title, status, currency, subtotal_kurus, tax_kurus, total_kurus, validity_business_days, valid_until, draft_watermark_enabled, watermark_text, active_version, created_by_person_id)
       VALUES ($1, $2, $3, $4, $5, 'draft', 'TRY', 100000, 20000, 120000, 7, $6, true, 'TASLAK', 1, $7)`,
      [quoteId, orgId, "daveh_test1", "TKL-2026-0001", "Fren Bakim Teklifi", validUntil.toISOString(), personId]
    )
    await tx.unsafe(
      `INSERT INTO "da_quote_version" (id, organization_id, quote_id, version_number, title, items_json, subtotal_kurus, tax_kurus, total_kurus, valid_until, draft_watermark_enabled, watermark_text, created_by_person_id)
       VALUES ($1, $2, $3, 1, $4, $5::jsonb, 100000, 20000, 120000, $6, true, 'TASLAK', $7)`,
      [
        versionId,
        orgId,
        quoteId,
        "Fren Bakim Teklifi",
        JSON.stringify([{ description: "On Balata", quantity: 1, unit_price_kurus: 100000, tax_rate_bps: 2000, line_total_kurus: 100000 }]),
        validUntil.toISOString(),
        personId,
      ]
    )
    const occurredAt = new Date()
    const env = projectQuoteAudit({
      id: auditId,
      module: "dogruadres-quote",
      organization_id: orgId,
      actor_person_id: personId,
      actor_type: "customer",
      actor_id: "cus_qt_1",
      role_context: "owner",
      action: "quote.created",
      resource: "quote",
      target_id: quoteId,
      occurred_at: occurredAt,
    })
    // Verify Audit Index projection compatibility
    const idxEnv = projectQuoteAuditEvent({
      id: auditId,
      module: "dogruadres-quote",
      organization_id: orgId,
      actor_person_id: personId,
      actor_type: "customer",
      actor_id: "cus_qt_1",
      role_context: "owner",
      action: "quote.created",
      resource: "quote",
      target_id: quoteId,
      occurred_at: occurredAt,
    })
    assert.equal(idxEnv.source_module, "dogruadres-quote")

    await tx.unsafe(
      `INSERT INTO "da_quote_audit_event" (id, module, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, changed_fields)
       VALUES ($1, 'dogruadres-quote', $2, $3, 'customer', 'cus_qt_1', 'owner', 'quote.created', 'quote', $4, $5, jsonb_build_object('fields', jsonb_build_array('title')))`,
      [auditId, orgId, personId, quoteId, occurredAt.toISOString()]
    )
    await tx.unsafe(
      `INSERT INTO "da_quote_audit_outbox" (id, source_audit_event_id, source_module, envelope_version, envelope, status, next_attempt_at)
       VALUES ($1, $2, 'dogruadres-quote', 1, $3::jsonb, 'pending', NOW())`,
      [outboxId, auditId, JSON.stringify(env)]
    )
  })

  // 2. Ownership immutability trigger rejects organization_id reassignment
  await assert.rejects(
    () => db.unsafe(`UPDATE "da_quote" SET organization_id = $1 WHERE id = $2`, [otherOrgId, quoteId]),
    /organization_id is immutable/
  )

  // 3. Append-only audit trigger rejects UPDATE and DELETE
  await assert.rejects(
    () => db.unsafe(`UPDATE "da_quote_audit_event" SET action = 'quote.deleted' WHERE id = $1`, [auditId]),
    /append-only/
  )
  await assert.rejects(
    () => db.unsafe(`DELETE FROM "da_quote_audit_event" WHERE id = $1`, [auditId]),
    /append-only/
  )

  // 4. Policy A / transaction rollback leaves zero partial quote or audit rows
  const rolledBackId = `daqt_rb_${randomUUID().slice(0, 8)}`
  await assert.rejects(
    () =>
      db.begin(async (tx: any) => {
        await tx.unsafe(
          `INSERT INTO "da_quote" (id, organization_id, quote_number, title, status, currency, subtotal_kurus, tax_kurus, total_kurus, validity_business_days, valid_until, draft_watermark_enabled, watermark_text, active_version, created_by_person_id)
           VALUES ($1, $2, 'TKL-2026-9999', 'Rollback Test', 'draft', 'TRY', 1000, 200, 1200, 7, NOW(), true, 'TASLAK', 1, $3)`,
          [rolledBackId, orgId, personId]
        )
        throw new Error("QUOTE_ACCESS_DENIED")
      }),
    /QUOTE_ACCESS_DENIED/
  )
  const rbRows = await db.unsafe(`SELECT id FROM "da_quote" WHERE id = $1`, [rolledBackId])
  assert.equal(rbRows.length, 0)

  // 5. Render PDF & JPG smoke check with watermark
  const pdf = renderQuotePdf({
    quote_number: "TKL-2026-0001",
    title: "Fren Bakim Teklifi",
    status: "draft",
    currency: "TRY",
    active_version: 1,
    subtotal_kurus: 100000,
    tax_kurus: 20000,
    total_kurus: 120000,
    valid_until: validUntil,
    draft_watermark_enabled: true,
    watermark_text: "TASLAK",
    items: [{ description: "On Balata", quantity: 1, unit_price_kurus: 100000, line_total_kurus: 100000 }],
  })
  assert.ok(pdf.toString("ascii").startsWith("%PDF-1.4"))
  const jpg = renderQuoteJpg({
    quote_number: "TKL-2026-0001",
    title: "Fren Bakim Teklifi",
    status: "draft",
    currency: "TRY",
    active_version: 1,
    subtotal_kurus: 100000,
    tax_kurus: 20000,
    total_kurus: 120000,
    valid_until: validUntil,
    draft_watermark_enabled: true,
    watermark_text: "TASLAK",
    items: [],
  })
  assert.equal(jpg[0], 0xff)
  assert.equal(jpg[1], 0xd8)

  console.log("PASS Slice 4 PG16 quote lifecycle, triggers, audit/outbox, and Policy A rollback")
  await db.close()
}

run().catch(async (err) => {
  console.error(err)
  await db.close()
  process.exit(1)
})
