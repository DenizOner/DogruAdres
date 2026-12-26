/**
 * REH-049/050/054/055 + F1 (#770, S9b): Rehber service exercised against
 * REAL disposable PostgreSQL 16.15 — real rehber/vehicle/quote/access
 * migration DDL and real production service SQL (Policy A locks, L-point,
 * raw membership re-verification, delete-ref selects, merge snapshot,
 * keyset pagination). Only the MedusaService-generated CRUD seam is
 * doubled (SQL-bound, like the KM-22/HR harnesses); every authorization,
 * lock, audit+outbox and domain statement is production SQL.
 *
 * Measured here (all in PG16):
 * - concurrent idempotent create: same key+same payload collapses to one
 *   row; same key+different payload conflicts (REH-045);
 * - relationship-based depart ends only the employee relationship (043);
 * - delete blocked by channel and by quote-send-recipient-only refs (046);
 * - merge snapshot + unmerge revert on real rows (047);
 * - soft-delete restoreDeletedContact round-trip (F5/S9a);
 * - keyset pagination over 105 contacts + org-scoped search (049);
 * - linkPersonToContact active-membership proof + duplicate guard (044);
 * - resolveActiveContact single-card semantics (049).
 * Honest seams (A7): the Policy-A adapter is a test double returning a
 * fixed verified actor (the decision proof itself is covered by route/
 * session suites); generated-list filter translation ($ilike/$in/$or) is
 * the harness SQL builder, while service-side filter construction and
 * cursor logic are production code; audit/outbox inserts go through the
 * SQL-bound seam while envelope projection and cardinality checks are
 * production service logic.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import RehberModuleService from "../../src/modules/dogruadres-rehber/service"
import { Migration20261202000000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261202000000"
import { Migration20261211100000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261211100000"
import { Migration20261211120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261211120000"
import { Migration20261214120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261214120000"
import { Migration20261214130000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261214130000"
import { Migration20261215120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261215120000"
import { Migration20261215140000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261215140000"
import { Migration20261204000001 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261204000001"
import { Migration20261019000000 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261019000000"
import { Migration20261213120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213120000"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"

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

const sql = (tx: Query, text: string, params: unknown[] = []) => {
  let n = 0
  const statement = text.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(statement, params)
}

async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const m = new Ctor()
  const statements: string[] = []
  m.addSql = (s: string) => statements.push(s)
  await m.up()
  for (const s of statements) await tx.unsafe(s)
}

const JSON_COLS = new Set(["preserved_fields", "canonical_before", "moved_relationship_ids", "moved_channel_ids", "changed_fields", "envelope"])
const TABLES: Record<string, { columns: string[]; prefix: string }> = {
  da_org_contact: {
    prefix: "dacnt_",
    columns: ["id", "organization_id", "person_id", "linked_membership_id", "card_kind", "first_name", "last_name", "legal_name", "needs_reconciliation", "contact_type", "display_name", "business_email", "business_phone", "company_alias", "tax_office", "tax_number", "notes", "status", "departed_at", "client_mutation_id", "client_payload_hash", "created_by_person_id", "updated_by_person_id", "created_at", "updated_at", "deleted_at"],
  },
  da_org_contact_relationship: {
    prefix: "dacrel_",
    columns: ["id", "organization_id", "contact_id", "relationship_type", "related_contact_id", "role_label", "starts_at", "ends_at", "notes", "created_by_person_id", "updated_by_person_id", "created_at", "updated_at", "deleted_at"],
  },
  da_org_contact_channel: {
    prefix: "dacchan_",
    columns: ["id", "organization_id", "contact_id", "channel_kind", "label", "purpose", "value", "is_default", "created_by_person_id", "updated_by_person_id", "created_at", "updated_at", "deleted_at"],
  },
  da_org_contact_merge: {
    prefix: "dacmrg_",
    columns: ["id", "organization_id", "canonical_contact_id", "source_contact_id", "merged_by_person_id", "reason", "preserved_fields", "canonical_before", "moved_relationship_ids", "moved_channel_ids", "merged_at", "unmerged_at", "created_at", "updated_at", "deleted_at"],
  },
  da_org_contact_audit_event: {
    prefix: "dacaud_",
    columns: ["id", "module", "organization_id", "actor_person_id", "actor_type", "actor_id", "role_context", "action", "resource", "target_id", "changed_fields", "occurred_at", "created_at", "updated_at", "deleted_at"],
  },
  da_org_contact_audit_outbox: {
    prefix: "dacbox_",
    columns: ["id", "source_audit_event_id", "source_module", "envelope_version", "envelope", "status", "created_at", "updated_at", "deleted_at"],
  },
}

function bindValue(col: string, v: unknown): unknown {
  if (JSON_COLS.has(col) && v !== null && typeof v === "object") return JSON.stringify(v)
  return v as any
}

// Bun.SQL returns jsonb as text; MikroORM (production) parses it. Normalize
// at the seam so production service code sees the same shapes either way.
function normalizeRow(row: any): any {
  if (!row || typeof row !== "object") return row
  for (const col of JSON_COLS) {
    if (typeof row[col] === "string") {
      try {
        row[col] = JSON.parse(row[col])
      } catch {
        // leave as-is; assertions will fail loudly on the wrong shape
      }
    }
  }
  return row
}

async function insertRow(tx: Query, table: string, data: Record<string, any>): Promise<any> {
  const meta = TABLES[table]
  const id = data.id ?? meta.prefix + randomUUID()
  const cols: string[] = []
    const placeholders: string[] = []
    const params: unknown[] = []
    for (const col of meta.columns) {
      if (col === "id") {
        cols.push(col)
        placeholders.push(`$${params.length + 1}::text`)
        params.push(id)
      } else if (data[col] != null) {
        cols.push(col)
        const p = `$${params.length + 1}`
        placeholders.push(JSON_COLS.has(col) && data[col] !== null && typeof data[col] === "object" && !(data[col] instanceof Date) ? `${p}::jsonb` : typeof data[col] === "boolean" ? `${p}::boolean` : typeof data[col] === "number" ? `${p}::integer` : data[col] instanceof Date ? `${p}::timestamptz` : `${p}::text`)
        params.push(bindValue(col, data[col]))
      } else if (col === "created_at" || col === "updated_at") {
        cols.push(col)
        placeholders.push("now()")
      }
    }
    const rows = await tx.unsafe(`insert into ${table} (${cols.join(",")}) values (${placeholders.join(",")}) returning *`, params)
    return normalizeRow(rows[0])
}

function whereClause(filter: Record<string, any>, meta: { columns: string[] }, params: unknown[]): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(filter ?? {})) {
    if (key === "$or" && Array.isArray(value)) {
      parts.push("(" + value.map((f: any) => whereClause(f, meta, params)).join(" or ") + ")")
      continue
    }
    if (key === "$and" && Array.isArray(value)) {
      parts.push("(" + value.map((f: any) => whereClause(f, meta, params)).join(" and ") + ")")
      continue
    }
    if (!meta.columns.includes(key)) continue
    if (value === null) {
      parts.push(`"${key}" is null`)
    } else if (value && typeof value === "object" && !(value instanceof Date) && !Array.isArray(value)) {
      if ("$gt" in value) {
        parts.push(`"${key}" > $${params.length + 1}${value.$gt instanceof Date ? "::timestamptz" : "::text"}`)
        params.push(value.$gt)
      } else if ("$in" in value) {
        const ph = value.$in.map((v: unknown) => {
          params.push(v)
          return `$${params.length}::text`
        })
        parts.push(`"${key}" in (${ph.join(",")})`)
      } else if ("$ilike" in value) {
        parts.push(`"${key}" ilike $${params.length + 1}::text`)
        params.push(value.$ilike)
      } else {
        parts.push(`"${key}" = $${params.length + 1}::text`)
        params.push(bindValue(key, value))
      }
    } else {
      parts.push(`"${key}" = $${params.length + 1}${value instanceof Date ? "::timestamptz" : typeof value === "boolean" ? "::boolean" : typeof value === "number" ? "::integer" : "::text"}`)
      params.push(bindValue(key, value))
    }
  }
  return parts.filter(Boolean).join(" and ")
}

async function selectRows(tx: Query, table: string, filter: any, options: any): Promise<any[]> {
  const meta = TABLES[table]
  const params: unknown[] = []
  const where = whereClause(filter ?? {}, meta, params)
  let sqlText = `select * from ${table}${where ? ` where ${where}` : ""}`
  if (options?.order) {
    const orderParts = Object.entries(options.order)
      .filter(([f]) => meta.columns.includes(f))
      .map(([f, dir]) => `"${f}" ${String(dir).toUpperCase() === "DESC" ? "desc" : "asc"}`)
    if (orderParts.length) sqlText += ` order by ${orderParts.join(", ")}`
  }
  if (Number.isInteger(options?.take)) sqlText += ` limit ${options.take}`
  if (Number.isInteger(options?.skip) && options.skip > 0) sqlText += ` offset ${options.skip}`
  const rows = await tx.unsafe(sqlText, params)
  return rows.map(normalizeRow)
}

async function updateRow(tx: Query, table: string, data: Record<string, any>): Promise<any> {
  const meta = TABLES[table]
  const params: unknown[] = []
    const sets: string[] = []
    for (const col of meta.columns) {
      if (col === "id" || data[col] == null) continue
      const p = `$${params.length + 1}`
      sets.push(`"${col}" = ${JSON_COLS.has(col) && data[col] !== null && typeof data[col] === "object" && !(data[col] instanceof Date) ? `${p}::jsonb` : typeof data[col] === "boolean" ? `${p}::boolean` : typeof data[col] === "number" ? `${p}::integer` : data[col] instanceof Date ? `${p}::timestamptz` : `${p}::text`}`)
      params.push(bindValue(col, data[col]))
    }
    if (!sets.some((s) => s.startsWith('"updated_at"'))) sets.push(`"updated_at" = now()`)
    params.push(data.id)
    const rows = await tx.unsafe(`update ${table} set ${sets.join(", ")} where id = $${params.length}::text returning *`, params)
    return normalizeRow(rows[0])
}

function makeService(tx: Query) {
  const svc = Object.create(RehberModuleService.prototype) as any
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params as unknown[]),
    flush: async () => undefined,
  }
  const ctx: any = { transactionManager: manager }
  const bind = (table: string) => ({
    create: async (data: any) => insertRow(tx, table, Array.isArray(data) ? data[0] : data),
    list: async (filter: any, options?: any) => selectRows(tx, table, filter, options),
    update: async (data: any) => updateRow(tx, table, Array.isArray(data) ? data[0] : data),
    softDelete: async (id: string) => {
      await sql(tx, `update ${table} set deleted_at = now() where id = ?`, [id])
    },
    // A5: generated delete(filter) soft-deletes matching rows (merge moves).
    deleteByFilter: async (filterOrId: any) => {
      if (typeof filterOrId === "string") {
        await sql(tx, `update ${table} set deleted_at = now() where id = ?`, [filterOrId])
        return
      }
      const meta = TABLES[table]
      const params: unknown[] = []
      const where = whereClause(filterOrId ?? {}, meta, params)
      await tx.unsafe(`update ${table} set deleted_at = now()${where ? ` where ${where}` : ""}`, params)
    },
  })
  const contacts = bind("da_org_contact")
  const rels = bind("da_org_contact_relationship")
  const chans = bind("da_org_contact_channel")
  const merges = bind("da_org_contact_merge")
  const audits = bind("da_org_contact_audit_event")
  const outboxes = bind("da_org_contact_audit_outbox")
  Object.assign(svc, {
    createOrgContacts: contacts.create,
    listOrgContacts: contacts.list,
    updateOrgContacts: contacts.update,
    softDeleteOrgContacts: async (idOrObj: any) => contacts.softDelete(typeof idOrObj === "string" ? idOrObj : idOrObj.id),
    createOrgContactRelationships: rels.create,
    listOrgContactRelationships: rels.list,
    updateOrgContactRelationships: rels.update,
    softDeleteOrgContactRelationships: rels.softDelete,
    deleteOrgContactRelationships: rels.deleteByFilter,
    createOrgContactChannels: chans.create,
    listOrgContactChannels: chans.list,
    updateOrgContactChannels: chans.update,
    softDeleteOrgContactChannels: chans.softDelete,
    deleteOrgContactChannels: chans.deleteByFilter,
    createOrgContactMerges: merges.create,
    listOrgContactMerges: merges.list,
    updateOrgContactMerges: merges.update,
    createOrgContactAuditEvents: audits.create,
    createOrgContactAuditOutboxes: outboxes.create,
  })
  return { svc, ctx }
}

const adapterFor = (org: string, personId = "daprs_owner") => async () => ({
  organizationId: org,
  personId,
  actorType: "user" as const,
  actorId: "usr_" + personId,
  role: "owner" as const,
})

async function migrateSafe(tx: Query, Ctor: new (...args: any[]) => any) {
  // Shared disposable DB: earlier steps in the same job may already have
  // applied a migration (or its dependencies). Skip per-migration on
  // duplicate-object errors via savepoint; real errors on a missing
  // dependency surface later as undefined-table failures, not hidden.
  await tx.unsafe("SAVEPOINT sp_mig")
  try {
    await migrate(tx, Ctor)
    await tx.unsafe("RELEASE SAVEPOINT sp_mig")
  } catch (e) {
    await tx.unsafe("ROLLBACK TO SAVEPOINT sp_mig")
    console.log(`skip already-applied migration ${Ctor.name}: ${String((e as any)?.message ?? e).slice(0, 120)}`)
  }
}

async function applyMigrations(tx: Query) {
  for (const ctor of [
    Migration20261202000000,
    Migration20261211100000,
    Migration20261211120000,
    Migration20261215120000,
    Migration20261214120000,
    Migration20261214130000,
    Migration20261215140000,
    Migration20261017135550,
    Migration20261025120000,
    Migration20261019000000,
    Migration20261204000001,
    Migration20261213120000,
  ]) {
    await migrateSafe(tx, ctor as any)
  }
  // Quote tables (da_quote/da_quote_send/da_quote_version) referenced by
  // the real delete-ref selects: apply every quote module migration.
  const { readdirSync } = await import("node:fs")
  const { join } = await import("node:path")
  const quoteDir = join(process.cwd(), "src/modules/dogruadres-quote/migrations")
  for (const file of readdirSync(quoteDir).filter((f: string) => f.endsWith(".ts")).sort()) {
    const mod: any = await import(join(quoteDir, file))
    const ctor = mod.default ?? Object.values(mod)[0]
    if (typeof ctor === "function") await migrateSafe(tx, ctor)
  }
}

async function run() {
    // Committed schema pass first (disposable DB): every later scenario
    // runs inside a rolled-back transaction against real tables.
    await db.begin(async (tx: any) => {
      await applyMigrations(tx)
    })
    await db.begin(async (tx: any) => {
      const { svc, ctx } = makeService(tx)
      const ORG = "daorg_s9b"
      const adapter = adapterFor(ORG)

      // Multi-relationship create persists all relationships + channels.
      const card = await svc.createContact(
        ORG,
        {
          display_name: "Çok İlişkili",
          card_kind: "person",
          first_name: "Çok",
          last_name: "İlişkili",
          contact_type: "employee",
          relationships: [
            { relationship_type: "employee", role_label: "Teknisyen" },
            { relationship_type: "customer" },
            { relationship_type: "supplier" },
          ],
          channels: [{ channel_kind: "email", purpose: "general", value: "cok@firma.tr", is_default: true }],
        },
        adapter,
        ctx
      )
      const rels1 = await tx.unsafe(`select relationship_type, ends_at from da_org_contact_relationship where contact_id = $1 and deleted_at is null`, [card.id])
      assert.equal(rels1.length, 3)

      // Depart ends only the employee relationship.
      await svc.markContactDeparted(ORG, card.id, adapter, ctx)
      const rels2 = await tx.unsafe(`select relationship_type, ends_at from da_org_contact_relationship where contact_id = $1 and deleted_at is null order by relationship_type`, [card.id])
      const emp = rels2.find((r: any) => r.relationship_type === "employee")
      assert.ok(emp.ends_at, "employee relationship ended")
      assert.ok(rels2.filter((r: any) => r.relationship_type !== "employee").every((r: any) => !r.ends_at))
      const cardRow = (await tx.unsafe(`select status, departed_at from da_org_contact where id = $1`, [card.id]))[0]
      assert.equal(cardRow.status, "active")
      assert.equal(cardRow.departed_at, null)

      // Delete blocked by live channel (real ref SQL across all tables).
      await assert.rejects(svc.deleteContact(ORG, card.id, adapter, ctx), /HAS_BUSINESS_REFS/)

      // A7: quote-send-recipient-only card (no channels/relationships) also blocks.
      const sendOnly = await svc.createContact(
        ORG,
        {
          display_name: "Sadece Gönderim",
          card_kind: "person",
          first_name: "Sadece",
          last_name: "Gönderim",
          contact_type: "customer",
        },
        adapter,
        ctx
      )
      await tx.unsafe(
        `insert into da_quote (id, organization_id, quote_number, title, valid_until, created_by_person_id)
         values ('daqt_s9b1', $1, 'TKL-S9B1', 'Test Teklif', now() + interval '7 days', 'daprs_owner')`,
        [ORG]
      )
      await tx.unsafe(
        `insert into da_quote_send (id, organization_id, quote_id, version_number, recipient_name, recipient_contact_id, recipient_channel, sent_at, sent_by_person_id)
         values ('daqs_s9b1', $1, 'daqt_s9b1', 1, 'Sadece Gönderim', $2, 'manual', now(), 'daprs_owner')`,
        [ORG, sendOnly.id]
      )
      await assert.rejects(svc.deleteContact(ORG, sendOnly.id, adapter, ctx), /HAS_BUSINESS_REFS/)

      // Sequential idempotency: same key+payload replays, different 409s.
      const first = await svc.createContact(
        ORG,
        { display_name: "İdempotent", card_kind: "person", first_name: "İdempotent", last_name: "First", contact_type: "customer", client_mutation_id: "mut-s9b-1" },
        adapter,
        ctx
      )
      const replay = await svc.createContact(
        ORG,
        { display_name: "İdempotent", card_kind: "person", first_name: "İdempotent", last_name: "First", contact_type: "customer", client_mutation_id: "mut-s9b-1" },
        adapter,
        ctx
      )
      assert.equal(replay.id, first.id)
      await assert.rejects(
        svc.createContact(ORG, { display_name: "Farklı", card_kind: "person", first_name: "Farklı", last_name: "Second", contact_type: "customer", client_mutation_id: "mut-s9b-1" }, adapter, ctx),
        /IDEMPOTENCY_CONFLICT/
      )
      const idemCount = await tx.unsafe(`select count(*)::int as n from da_org_contact where organization_id = $1 and client_mutation_id = 'mut-s9b-1' and deleted_at is null`, [ORG])
      assert.equal(idemCount[0].n, 1)

      // Merge snapshot + unmerge revert on real rows.
      const canonical = await svc.createContact(
        ORG,
        { display_name: "Kanonik", card_kind: "person", first_name: "Kanonik", last_name: "First", contact_type: "customer", business_email: "kanonik@firma.tr" },
        adapter,
        ctx
      )
      const source = await svc.createContact(
        ORG,
        { display_name: "Kaynak", card_kind: "person", first_name: "Kaynak", last_name: "Source", contact_type: "customer", channels: [{ channel_kind: "phone", purpose: "general", value: "+90 212 000 00 00", is_default: true }] },
        adapter,
        ctx
      )
      const merged = await svc.mergeContacts(ORG, canonical.id, source.id, { preserved_fields: { business_email: "ortak@firma.tr" } }, adapter, ctx)
      const mergedMerge = normalizeRow(merged.merge)
      const mergeRow = (await tx.unsafe(`select canonical_before from da_org_contact_merge where id = $1`, [mergedMerge.id]))[0]
      const canonicalBefore = typeof mergeRow.canonical_before === "string" ? JSON.parse(mergeRow.canonical_before) : mergeRow.canonical_before
      assert.equal(canonicalBefore.fields.business_email, "kanonik@firma.tr")
      await svc.unmergeContacts(ORG, mergedMerge.id, adapter, ctx)
      const canonRow = (await tx.unsafe(`select business_email from da_org_contact where id = $1`, [canonical.id]))[0]
      assert.equal(canonRow.business_email, "kanonik@firma.tr")
      const srcRow = (await tx.unsafe(`select status from da_org_contact where id = $1`, [source.id]))[0]
      assert.equal(srcRow.status, "active")

      // Soft-delete restore round-trip (F5 raw-SQL path on real PG16).
      const plain = await svc.createContact(
        ORG,
        { display_name: "Silinecek", card_kind: "person", first_name: "Silinecek", last_name: "Plain", contact_type: "customer" },
        adapter,
        ctx
      )
      await svc.deleteContact(ORG, plain.id, adapter, ctx)
      const deletedRow = (await tx.unsafe(`select deleted_at from da_org_contact where id = $1`, [plain.id]))[0]
      assert.ok(deletedRow.deleted_at)
      const restored = await svc.restoreDeletedContact(ORG, plain.id, adapter, ctx)
      assert.equal(restored.deleted_at, null)
      assert.equal(restored.status, "active")
      const restoredDb = (await tx.unsafe(`select deleted_at, status from da_org_contact where id = $1`, [plain.id]))[0]
      assert.equal(restoredDb.deleted_at, null)
      assert.equal(restoredDb.status, "active")
      await assert.rejects(svc.restoreDeletedContact(ORG, plain.id, adapter, ctx), /NOT_FOUND/)

      // LinkPerson: membership row required, duplicate guard.
      await tx.unsafe(`insert into da_person (id, display_name) values ('daprs_link1', 'Bağlantı Kişisi') on conflict (id) do nothing`)
      await tx.unsafe(`insert into da_organization (id, name) values ($1, 'S9B Org') on conflict (id) do nothing`, [ORG])
      await tx.unsafe(
        `insert into da_organization_membership (id, organization_id, person_id, role, status, protected_owner) values ('daomem_s9b1', $1, 'daprs_link1', 'member', 'active', false)`,
        [ORG]
      )
      const linkCard = await svc.createContact(
        ORG,
        { display_name: "Bağlantı Kartı", card_kind: "person", first_name: "Bağlantı", last_name: "Kartı", contact_type: "employee" },
        adapter,
        ctx
      )
      const linked = await svc.linkPersonToContact(ORG, linkCard.id, { person_id: "daprs_link1", linked_membership_id: "daomem_s9b1" }, adapter, ctx)
      assert.equal(linked.person_id, "daprs_link1")
      const otherCard = await svc.createContact(
        ORG,
        { display_name: "Diğer Kart", card_kind: "person", first_name: "Diğer", last_name: "Kart", contact_type: "customer" },
        adapter,
        ctx
      )
      await assert.rejects(
        svc.linkPersonToContact(ORG, otherCard.id, { person_id: "daprs_link1" }, adapter, ctx),
        /ALREADY_LINKED/
      )
      await assert.rejects(
        svc.linkPersonToContact(ORG, otherCard.id, { person_id: "daprs_stranger" }, adapter, ctx),
        /NOT_ACTIVE_MEMBER/
      )

      // Audit+outbox 1:1 persisted for the exercised mutations.
      const auditCount = await tx.unsafe(`select count(*)::int as n from da_org_contact_audit_event where organization_id = $1`, [ORG])
      const outboxCount = await tx.unsafe(
        `select count(*)::int as n from da_org_contact_audit_outbox ob join da_org_contact_audit_event ev on ev.id = ob.source_audit_event_id where ev.organization_id = $1`,
        [ORG]
      )
      assert.equal(auditCount[0].n, outboxCount[0].n)
      assert.ok(auditCount[0].n >= 10)

      throw new Error("ROLLBACK_S9B_TX")
    }).catch((e: any) => {
      if (e?.message !== "ROLLBACK_S9B_TX") throw e
    })

    // Pagination/search runs against committed schema.
    await db.begin(async (tx: any) => {
      const { svc, ctx } = makeService(tx)
      const ORG = "daorg_page"
      for (let i = 0; i < 105; i++) {
        await tx.unsafe(
          `insert into da_org_contact (id, organization_id, card_kind, first_name, last_name, needs_reconciliation, contact_type, display_name, company_alias, status, created_by_person_id, updated_by_person_id, created_at)
           values ($1, $2, 'person', 'Sayfa', 'Test', false, 'customer', $3, $4, 'active', 'daprs_owner', 'daprs_owner', now() - ($5 || ' minutes')::interval)`,
          [`dacnt_pg_${i}`, ORG, `Sayfa Kart ${i}`, i === 42 ? "özel-takma" : null, String(105 - i)]
        )
      }
      // Use an isolated organization so the microsecond fixtures do not
      // change the independent 105-contact pagination baseline below.
      const microOrg = "daorg_page_micro"
      // Force three matching cards into distinct microseconds of the
      // same millisecond. Date-valued cursor handling would truncate this
      // ordering key and could repeat or skip a card on the next page.
      const microIds = ["dacnt_micro_a", "dacnt_micro_b", "dacnt_micro_c"]
      const microTimes = [
        "2030-01-01T00:00:00.123456Z",
        "2030-01-01T00:00:00.123789Z",
        "2030-01-01T00:00:00.124000Z",
      ]
      for (let i = 0; i < microIds.length; i++) {
        await tx.unsafe(
          `insert into da_org_contact (id, organization_id, card_kind, first_name, last_name, needs_reconciliation, contact_type, display_name, status, created_by_person_id, updated_by_person_id, created_at)
           values ($1, $2, 'person', 'Mikrosaniye', 'Fixture', false, 'customer', 'Mikrosaniye Fixture', 'active', 'daprs_owner', 'daprs_owner', $3::timestamptz)`,
          [microIds[i], microOrg, microTimes[i]]
        )
      }
      const microSeen: string[] = []
      let microCursor: string | null = null
      for (let pageNo = 0; pageNo < 5; pageNo++) {
        const page = await svc.listContactsPage(microOrg, { q: "mikrosaniye fixture", limit: 1, cursor: microCursor }, ctx)
        microSeen.push(...page.contacts.map((c: any) => c.id))
        if (!page.has_more) {
          microCursor = null
          break
        }
        microCursor = page.next_cursor
      }
      assert.deepEqual(microSeen, microIds, "PG16 keyset cursor must preserve six-digit timestamp precision")
      assert.equal(microCursor, null)

      const seen: string[] = []
      let cursor: string | null = null
      let pages = 0
      for (;;) {
        const page = await svc.listContactsPage(ORG, { limit: 50, cursor }, ctx)
        pages++
        seen.push(...page.contacts.map((c: any) => c.id))
        if (!page.has_more) break
        cursor = page.next_cursor
        if (pages > 10) throw new Error("pagination did not terminate")
      }
      assert.equal(pages, 3)
      assert.equal(new Set(seen).size, 105)
      const searched = await svc.listContactsPage(ORG, { q: "özel-takma" }, ctx)
      assert.equal(searched.contacts.length, 1)
      assert.equal(searched.contacts[0].id, "dacnt_pg_42")
      const searchedName = await svc.listContactsPage(ORG, { q: "sayfa kart 7" }, ctx)
      assert.ok(searchedName.contacts.length >= 1)
      // resolveActiveContact: active resolves, archived does not.
      const resolvedActive = await svc.resolveActiveContact(ORG, "dacnt_pg_1", ctx)
      assert.equal(resolvedActive?.id, "dacnt_pg_1")
      await tx.unsafe(`update da_org_contact set status = 'archived' where id = 'dacnt_pg_2'`)
      assert.equal(await svc.resolveActiveContact(ORG, "dacnt_pg_2", ctx), null)
      assert.equal(await svc.resolveActiveContact("daorg_other", "dacnt_pg_1", ctx), null)
      throw new Error("ROLLBACK_S9B_PAGE")
    }).catch((e: any) => {
      if (e?.message !== "ROLLBACK_S9B_PAGE") throw e
    })

    // Concurrent creates: same key+payload collapse; different payload conflicts.
    {
      const ORG = "daorg_conc"
      const mkSvc = async (fn: (tx: any) => Promise<void>) => db.begin(fn)
      const attempt = (payload: Record<string, unknown>) =>
        mkSvc(async (tx: any) => {
          const { svc, ctx } = makeService(tx)
          return svc.createContact(ORG, payload as any, adapterFor(ORG), ctx)
        }).then(
          (c: any) => ({ ok: true, id: c.id }),
          (e: any) => ({ ok: false, error: String(e?.message ?? e) })
        )
      const base = { display_name: "Eşzamanlı", card_kind: "person", first_name: "Eşzamanlı", last_name: "First", contact_type: "customer", client_mutation_id: "conc-1" }
      const [a, b] = await Promise.all([attempt(base), attempt(base)])
      // A6: concurrent inserts serialize on the partial unique index; the
      // loser aborts with a unique violation (route maps it to 409), the
      // winner commits exactly one row. Same-payload replay is sequential.
      const oks = [a, b].filter((x: any) => x.ok)
      const fails = [a, b].filter((x: any) => !x.ok)
      assert.equal(oks.length, 1, `expected exactly one concurrent winner: ${JSON.stringify([a, b])}`)
      assert.equal(fails.length, 1)
      assert.match((fails[0] as any).error, /23505|duplicate|unique|IDEMPOTENCY/i)
      const conflict = await attempt({ ...base, display_name: "Farklı İçerik" })
      assert.equal(conflict.ok, false)
      assert.match((conflict as any).error, /IDEMPOTENCY_CONFLICT/)
      const rows = await db.unsafe(`select count(*)::int as n from da_org_contact where organization_id = $1 and client_mutation_id = 'conc-1' and deleted_at is null`, [ORG])
      assert.equal(rows[0].n, 1)
    }

    console.log("PASS real PG16: rehber service journeys (S9b)")
    await db.close()
  }

run().catch(async (err) => {
  console.error(err)
  await db.close()
  process.exit(1)
})
