/**
 * HR module acceptance on REAL disposable PostgreSQL 16 (CI service):
 * real Migration20261213120000 DDL incl. btree_gist exclusion constraints,
 * real HrModuleService production code/SQL. Only the MedusaService-generated
 * CRUD seam is doubled with SQL-bound generic helpers (same boundary as
 * hr-employees.pg16.test.ts); authorization adapter is faked at the exact
 * HrAuthorizationAdapter seam the routes use — the browser/session proof
 * chain is covered by B22/KM suites, not here.
 *
 * Measured here (all in PG16):
 * - accountless employee creation linked to a Rehber contact id (no
 *   Person/login/membership rows are created by HR tables);
 * - employment period overlap rejected by service AND by DB exclusion;
 * - close -> left, rehire opens a new period preserving history;
 * - compensation overlap rejected; audit row never contains the amount;
 * - leave approve writes use-entry + audit + outbox atomically; insufficient
 *   balance rejects; cancel of approved writes reversal;
 * - foreign-organization access denied fail-closed.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import HrModuleService from "../../src/modules/dogruadres-hr/service"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261111110000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111110000"
import { Migration20261111170000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111170000"
import { Migration20261212000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212000000"
import { Migration20261213120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213120000"
import { Migration20261213130000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213130000"
import { Migration20261213140000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213140000"
import { Migration20261214120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261214120000"
import { Migration20261215130000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215130000"
import { Migration20261215140000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215140000"
import { Migration20261215150000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215150000"
import { Migration20261217160000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261217160000"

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

const ORG = "daorg_hrpg000000000000001"
const FOREIGN = "daorg_hrpgforeign0000002"
const CONTACT = "dacnt_hrpg00000000000001"

const sql = (tx: Query, text: string, params: unknown[] = []) => {
  let n = 0
  const statement = text.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(statement, params)
}
const val = (v: unknown) =>
  v instanceof Date ? v.toISOString() : v && typeof v === "object" ? JSON.stringify(v) : v

async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const m = new Ctor(), statements: string[] = []
  m.addSql = (s: string) => statements.push(s)
  await m.up()
  for (const s of statements) await tx.unsafe(s)
}

const TABLES: Record<string, string> = {
  HrEmployees: "da_hr_employee", HrEmploymentPeriods: "da_hr_employment_period",
  HrDepartments: "da_hr_department", HrTitles: "da_hr_title",
  HrCompensations: "da_hr_compensation", HrLeaveTypes: "da_hr_leave_type",
  HrLeaveRequests: "da_hr_leave_request", HrLeaveBalanceEntries: "da_hr_leave_balance_entry",
  HrDocuments: "da_hr_document", HrDocumentVersions: "da_hr_document_version",
  HrAuditEvents: "da_hr_audit_event", HrAuditOutboxes: "da_hr_audit_outbox",
  HrNotificationReceipts: "da_hr_notification_receipt",
}
const PREFIXES: Record<string, string> = {
  HrEmployees: "dahem", HrEmploymentPeriods: "dahep", HrDepartments: "dahed",
  HrTitles: "dahet", HrCompensations: "dahcp", HrLeaveTypes: "dahlt",
  HrLeaveRequests: "dahlr", HrLeaveBalanceEntries: "dahlb", HrDocuments: "dahdc",
  HrDocumentVersions: "dahdv", HrAuditEvents: "dahae", HrAuditOutboxes: "dahao",
  HrNotificationReceipts: "dahnt",
}

function makeCtx(tx: Query) {
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params),
    flush: async () => undefined,
  }
  const context: any = { transactionManager: manager }
  const service: any = Object.create(HrModuleService.prototype)
  for (const [model, table] of Object.entries(TABLES)) {
    service[`list${model}`] = async (filter: any = {}, opts: any = {}) => {
      const entries = Object.entries(filter).filter(([, v]) => v !== undefined)
      const where = entries.length ? " where " + entries.map(([k], i) => `"${k}"=$${i + 1}`).join(" and ") : ""
      const limit = Number.isInteger(opts.take) ? ` limit ${Number(opts.take)}` : ""
      const offset = Number.isInteger(opts.skip) && opts.skip > 0 ? ` offset ${Number(opts.skip)}` : ""
      return tx.unsafe(
        `select * from ${table}${where} order by "created_at" asc, "id" asc${limit}${offset}`,
        entries.map(([, v]) => val(v)),
      )
    }
    service[`create${model}`] = async (data: any) => {
      const row = { id: `${PREFIXES[model]}_${randomUUID().replace(/-/g, "").slice(0, 20)}`, ...data }
      const cols = Object.keys(row)
      const rows = await tx.unsafe(
        `insert into ${table} (${cols.map(c => `"${c}"`).join(",")}) values (${cols.map((_, i) => "$" + (i + 1)).join(",")}) returning *`,
        cols.map(c => val(row[c])),
      )
      return rows[0]
    }
    service[`update${model}`] = async (data: any) => {
      const { id, ...rest } = data
      const cols = Object.keys(rest)
      const rows = await tx.unsafe(
        `update ${table} set ${cols.map((c, i) => `"${c}"=$${i + 2}`).join(",")} where id=$1 returning *`,
        [id, ...cols.map(c => val(rest[c]))],
      )
      return rows[0]
    }
  }
  return { service, context }
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 HR module: " + name + "\n")
  }
  const ownerAdapter = async (_op: string, organizationId: string) => ({
    organizationId, personId: "daprs_hrpgowner000000001", actorType: "user" as const,
    actorId: "user_hrpgowner", role: "owner" as const,
  })
  const resolver = async () => true
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261213120000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261212000000)
      await migrate(tx, Migration20261111110000)
      await migrate(tx, Migration20261111170000)
      await migrate(tx, Migration20261213130000)
      await migrate(tx, Migration20261213140000)
      await migrate(tx, Migration20261214120000)
      await migrate(tx, Migration20261215130000)
      await migrate(tx, Migration20261215140000)
      await migrate(tx, Migration20261215150000)
      await migrate(tx, Migration20261217160000)
    })

    const inTx = async <T,>(fn: (ctx: ReturnType<typeof makeCtx>) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => fn(makeCtx(tx)))

    let employeeId = ""
    let periodId = ""
    let leaveTypeId = ""
    let requestId = ""

    await check("accountless employee creation persists HR card only", async () => {
      const emp: any = await inTx(async ({ service, context }) =>
        service.createEmployee(ORG, { org_contact_id: CONTACT, employee_number: "PG-1" }, ownerAdapter, context, resolver))
      employeeId = emp.id
      assert.equal(emp.linked_person_id ?? null, null)
      const rows = await db.unsafe("select count(*)::int as n from da_hr_employee where organization_id=$1", [ORG])
      assert.equal(rows[0].n, 1)
      const audits = await db.unsafe("select count(*)::int as n from da_hr_audit_event where organization_id=$1 and action='employee.created'", [ORG])
      assert.equal(audits[0].n, 1)
    })

    await check("period overlap rejected by service and by DB exclusion constraint", async () => {
      const p: any = await inTx(async ({ service, context }) =>
        service.openPeriod(ORG, employeeId, { start_date: "2026-01-01" }, ownerAdapter, context))
      periodId = p.id
      await assert.rejects(inTx(async ({ service, context }) =>
        service.openPeriod(ORG, employeeId, { start_date: "2026-06-01" }, ownerAdapter, context)))
      await assert.rejects(
        db.unsafe(
          "insert into da_hr_employment_period (id,organization_id,employee_id,start_date,created_by_person_id,updated_by_person_id) values ($1,$2,$3,'2026-07-01','x','x')",
          ["dahep_raw00000000000001", ORG, employeeId],
        ),
      )
    })

    await check("close sets left; rehire opens new period preserving history", async () => {
      await inTx(async ({ service, context }) =>
        service.closePeriod(ORG, periodId, { end_date: "2026-12-31", end_reason: "left" }, ownerAdapter, context))
      const emp = (await db.unsafe("select status from da_hr_employee where id=$1", [employeeId]))[0]
      assert.equal(emp.status, "left")
      const p2: any = await inTx(async ({ service, context }) =>
        service.openPeriod(ORG, employeeId, { start_date: "2027-02-01" }, ownerAdapter, context))
      assert.notEqual(p2.id, periodId)
      const periods = await db.unsafe("select count(*)::int as n from da_hr_employment_period where employee_id=$1", [employeeId])
      assert.equal(periods[0].n, 2)
    })

    await check("compensation overlap rejected; audit contains no amount", async () => {
      await inTx(async ({ service, context }) =>
        service.createCompensation(ORG, employeeId,
          { kind: "gross", basis: "monthly", amount_minor: 8500000, currency: "TRY", effective_from: "2027-02-01" }, ownerAdapter, context))
      // Back-dated record overlapping the open 2027-02-01 record is rejected
      // (later records supersede by closing the prior the day before instead).
      await assert.rejects(inTx(async ({ service, context }) =>
        service.createCompensation(ORG, employeeId,
          { kind: "gross", basis: "monthly", amount_minor: 9000000, currency: "TRY", effective_from: "2027-01-01" }, ownerAdapter, context)),
        /HR_COMPENSATION_OVERLAP/)
      const audits = await db.unsafe(
        "select changed_fields::text as f from da_hr_audit_event where organization_id=$1 and action='compensation.created'", [ORG])
      assert.equal(audits.length, 1)
      assert.ok(!String(audits[0].f).includes("8500000"), "audit must never contain compensation amount")
    })

    await check("leave approval is atomic (balance entry + audit + outbox); cancel reverses", async () => {
      const type: any = await inTx(async ({ service, context }) =>
        service.createLeaveType(ORG, { name: "Yillik PG", minutes_per_day: 480 }, ownerAdapter, context))
      leaveTypeId = type.id
      await inTx(async ({ service, context }) =>
        service.adjustLeaveBalance(ORG, employeeId,
          { leave_type_id: leaveTypeId, kind: "grant", amount_minutes: 1440, reason: "annual" }, ownerAdapter, context))
      const req: any = await inTx(async ({ service, context }) =>
        service.createLeaveRequest(ORG, employeeId,
          { leave_type_id: leaveTypeId, starts_at: "2027-03-02", ends_at: "2027-03-03" }, ownerAdapter, context))
      requestId = req.id
      await inTx(async ({ service, context }) =>
        service.decideLeave(ORG, requestId, "approve", null, ownerAdapter, context))
      const entries = await db.unsafe("select kind,amount_minutes from da_hr_leave_balance_entry where source_request_id=$1 order by created_at", [requestId])
      assert.equal(entries.length, 1)
      assert.equal(entries[0].kind, "use")
      assert.equal(Number(entries[0].amount_minutes), -960)
      const approvedAudit = await db.unsafe(
        "select count(*)::int as n from da_hr_audit_event e join da_hr_audit_outbox x on x.source_audit_event_id=e.id where e.action='leave.approved' and e.target_id=$1", [requestId])
      assert.equal(approvedAudit[0].n, 1)
      await inTx(async ({ service, context }) => service.cancelLeave(ORG, requestId, ownerAdapter, context))
      const after = await db.unsafe("select kind from da_hr_leave_balance_entry where source_request_id=$1 order by created_at", [requestId])
      assert.deepEqual(after.map((r: any) => r.kind), ["use", "reversal"])
    })

    await check("insufficient balance approval rejected without writing use entry", async () => {
      const req2: any = await inTx(async ({ service, context }) =>
        service.createLeaveRequest(ORG, employeeId,
          { leave_type_id: leaveTypeId, starts_at: "2027-04-05", ends_at: "2027-04-09" }, ownerAdapter, context))
      await assert.rejects(inTx(async ({ service, context }) =>
        service.decideLeave(ORG, req2.id, "approve", null, ownerAdapter, context)))
      const entries = await db.unsafe("select count(*)::int as n from da_hr_leave_balance_entry where source_request_id=$1 and kind='use'", [req2.id])
      assert.equal(entries[0].n, 0)
    })

    await check("double decide and double cancel are rejected (idempotent ledger)", async () => {
      await assert.rejects(inTx(async ({ service, context }) =>
        service.decideLeave(ORG, requestId, "approve", null, ownerAdapter, context)))
      await assert.rejects(inTx(async ({ service, context }) =>
        service.cancelLeave(ORG, requestId, ownerAdapter, context)))
      const useEntries = await db.unsafe(
        "select count(*)::int as n from da_hr_leave_balance_entry where source_request_id=$1 and kind='use'", [requestId])
      assert.equal(useEntries[0].n, 1)
    })

    await check("later compensation supersedes prior open record adjacently", async () => {
      const newer: any = await inTx(async ({ service, context }) =>
        service.createCompensation(ORG, employeeId,
          { kind: "gross", basis: "monthly", amount_minor: 9100000, currency: "TRY", effective_from: "2027-06-01" }, ownerAdapter, context))
      assert.ok(newer.id)
      const rows = await db.unsafe(
        "select effective_from::date as f, effective_to::date as t from da_hr_compensation where employee_id=$1 and kind='gross' order by effective_from", [employeeId])
      assert.equal(rows.length, 2)
      const day = (v: unknown) => new Date(v as any).toISOString().slice(0, 10)
      assert.equal(day(rows[0].t), "2027-05-31")
      assert.equal(day(rows[1].f), "2027-06-01")
    })

    await check("document archive/restore lifecycle with single restored audit", async () => {
      const doc: any = await inTx(async ({ service, context }) =>
        service.createDocument(ORG, employeeId, { title: "PG Contract", category: "contract" }, ownerAdapter, context))
      await inTx(async ({ service, context }) => service.archiveDocument(ORG, doc.id, ownerAdapter, context))
      const restored: any = await inTx(async ({ service, context }) =>
        service.restoreDocument(ORG, doc.id, ownerAdapter, context))
      assert.equal(restored.status, "active")
      await inTx(async ({ service, context }) => service.restoreDocument(ORG, doc.id, ownerAdapter, context))
      const audits = await db.unsafe(
        "select count(*)::int as n from da_hr_audit_event where organization_id=$1 and action='document.restored' and target_id=$2", [ORG, doc.id])
      assert.equal(audits[0].n, 1)
    })

    await check("document expiry keyset paging processes document 501 and counts only new receipts", async () => {
      const expiryEmployee: any = await inTx(async ({ service, context }) =>
        service.createEmployee(ORG, {
          org_contact_id: "dacnt_hrpg_expiry_501",
          employee_number: "EXP-501",
        }, ownerAdapter, context, resolver))
      const linkedPersonId = "daprs_hrpgowner000000001"
      await inTx(async ({ service, context }) =>
        service.linkEmployeePerson(ORG, expiryEmployee.id, linkedPersonId, ownerAdapter, context))

      const prefix = "dahdc_pg16expiry_"
      // Noon UTC avoids a day boundary when the 501 rows receive distinct
      // second-level valid_to values. All remain inside the 30-day window.
      const now = new Date()
      const validToBase = new Date(Date.UTC(
        now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 10, 12, 0, 0,
      ))
      const seeded = await db.unsafe(
        `insert into da_hr_document (
           id, organization_id, employee_id, category, title, status,
           current_version_number, created_by_person_id, updated_by_person_id,
           valid_from, valid_to
         )
         select $1 || lpad(g::text, 3, '0'), $2, $3, 'other',
                'Expiry batch item ' || g::text, 'active', 0, $4, $4,
                clock_timestamp(), $5::timestamptz + (g * interval '1 second')
           from generate_series(1, 501) as g
         returning id`,
        [prefix, ORG, expiryEmployee.id, linkedPersonId, validToBase],
      )
      assert.equal(seeded.length, 501, "the fixture must cross the 500-row page boundary")

      // Pre-seed one existing receipt in page one. It must remain a duplicate
      // and must not inflate the count returned by notifyHr_ / the job.
      const firstId = prefix + "001"
      const firstValidToDay = new Date(validToBase.getTime() + 1000).toISOString().slice(0, 10)
      const firstDedup = `expiry:${firstId}:${firstValidToDay}:${linkedPersonId}`
      await db.unsafe(
        `insert into da_hr_notification_receipt
           (id, organization_id, person_id, hr_audit_event_id, event_action, dedup_key)
         values ($1, $2, $3, null, 'document.expiring', $4)`,
        ["dahnt_pg16expiry_seeded", ORG, linkedPersonId, firstDedup],
      )

      const queued = await inTx(async ({ service, context }) =>
        service.queueDocumentExpiryNotifications(now, context))
      assert.deepEqual(queued, { queued: 500 },
        "500 new receipts are inserted; the pre-existing duplicate is not counted")

      const receipts = await db.unsafe(
        `select count(*)::int as n
           from da_hr_notification_receipt
          where organization_id = $1 and event_action = 'document.expiring'
            and left(dedup_key, length($2)) = $2`,
        [ORG, "expiry:" + prefix],
      )
      assert.equal(receipts[0].n, 501, "all 501 documents, including page two, have a receipt")

      const lastValidToDay = new Date(validToBase.getTime() + 501_000).toISOString().slice(0, 10)
      const lastDedup = `expiry:${prefix}501:${lastValidToDay}:${linkedPersonId}`
      const lastReceipt = await db.unsafe(
        "select id from da_hr_notification_receipt where organization_id=$1 and dedup_key=$2",
        [ORG, lastDedup],
      )
      assert.equal(lastReceipt.length, 1, "the 501st document must be processed on the second page")

      const replay = await inTx(async ({ service, context }) =>
        service.queueDocumentExpiryNotifications(now, context))
      assert.deepEqual(replay, { queued: 0 }, "a repeated scheduled run is idempotent")
      const afterReplay = await db.unsafe(
        `select count(*)::int as n
           from da_hr_notification_receipt
          where organization_id = $1 and event_action = 'document.expiring'
            and left(dedup_key, length($2)) = $2`,
        [ORG, "expiry:" + prefix],
      )
      assert.equal(afterReplay[0].n, 501, "a repeated run must not create duplicate receipts")
    })

    await check("foreign organization cannot read or mutate the employee", async () => {
      await assert.rejects(inTx(async ({ service, context }) =>
        service.getEmployeeDetail(FOREIGN, employeeId, ownerAdapter, context)))
      await assert.rejects(inTx(async ({ service, context }) =>
        service.openPeriod(FOREIGN, employeeId, { start_date: "2028-01-01" }, ownerAdapter, context)))
    })

    process.stdout.write(`PASS all ${count} real PG16 HR module checks\n`)
  } finally {
    await db.close()
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
