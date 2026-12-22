/**
 * HR-E2E (#778 Slice 6 remainder): employee directory + company alias +
 * exit retirement exercised against REAL disposable PostgreSQL 16.15 —
 * the real migration DDL (incl. Migration20261211130000 company_alias and
 * the KM tables) and the real production SQL of personalEmployeeList,
 * personalSetMembershipAlias and changeMembership (entersRevoked block),
 * with REAL browser-session rows driving the REAL IdentitySessions
 * current()/organizations()/isCurrentProtectedOwner proof chain for the
 * list/alias paths. The retirement segment calls changeMembership
 * directly with DB-derived actor authorization (getActiveMembership +
 * isCurrentProtectedOwner inside the production method); the token ->
 * personalRevokeMembership wrapper wiring is exercised by B22/B05 suites.
 *
 * Only the MedusaService-generated CRUD seam is doubled (SQL-bound
 * get/update membership rows + the audit creators), exactly like the
 * KM-22 harness; every authorization, lock, audit+outbox and receipt
 * statement is production SQL.
 *
 * Measured here (all in PG16):
 * - keyset employees list over 106 active memberships (owner + 105):
 *   pages are disjoint, complete, and stable via next_cursor;
 * - company alias set/clear persists with audit+security-outbox in-tx;
 *   search finds the member by alias and by canonical display name;
 * - revoked memberships excluded by default, included on opt-in;
 * - ordinary member and foreign-Organization owner tokens are denied;
 * - member exit (revoke) retires KM group/personal rows with audit+receipt,
 *   while a member->admin promotion leaves group rows live;
 * - DR-11 offboarding: HR last-period close terminates only the linked
 *   membership in the same transaction (real changeMembership), other-org
 *   membership untouched, double close rejected, downstream failure rolls
 *   the whole close back, self-service denied after exit;
 * - HR-REM-02 directory: HR listEmployees keyset pagination over 100+
 *   employees (disjoint, complete pages), linked projection prefers live
 *   Person data, accountless projection uses the Rehber company card
 *   (incl. company_alias), separated employee keeps the company snapshot,
 *   search by alias/email/number;
 * - HR-REM-03 permission groups: owner lifecycle (permissionless create,
 *   optimistic-version update/delete), member ids in group list, live
 *   effective-permission breakdown (group union, personal deny>allow,
 *   protected-owner source), non-owner denial.
 */
import assert from "node:assert/strict"
import { randomUUID, createHash, randomBytes } from "node:crypto"
import AccessService from "../../src/modules/dogruadres-access/service"
import { IdentityCoreOperations } from "../../src/modules/dogruadres-access/identity/identity-core-operations"
import { OrganizationMembershipOperations } from "../../src/modules/dogruadres-access/memberships/organization-membership-operations"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261103200000 } from "../../src/modules/dogruadres-access/migrations/Migration20261103200000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261028150000 } from "../../src/modules/dogruadres-access/migrations/Migration20261028150000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261211130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261211130000"
import { Migration20261212000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212000000"
import { Migration20261125120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261125120000"
import { Migration20261111110000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111110000"
import { Migration20261111170000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111170000"
import HrModuleService from "../../src/modules/dogruadres-hr/service"
import { Migration20261213120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213120000"
import { Migration20261213130000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213130000"
import { Migration20261213140000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213140000"
import { Migration20261214120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261214120000"
import { Migration20261215130000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215130000"
import { Migration20261215140000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215140000"
import { Migration20261215150000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261215150000"
import { Migration20261217160000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261217160000"
import { resolveHrTargetMembership } from "../../src/modules/dogruadres-access/commerce/hr/hr-permission"
import { PermissionGroupOperations } from "../../src/modules/dogruadres-access/authorization/permission-groups"
import { securitySql } from "../../src/modules/dogruadres-access/sessions/identity-session"
import { PersonalNotifications } from "../../src/modules/dogruadres-access/notifications/personal-notifications"
import { Migration20261202000000 as RehberMigration20261202000000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261202000000"
import { Migration20261211100000 as RehberMigration20261211100000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261211100000"
import { Migration20261211120000 as RehberMigration20261211120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261211120000"
import { Migration20261214120000 as RehberMigration20261214120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261214120000"
import { Migration20261215120000 as RehberMigration20261215120000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261215120000"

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

const ORG = "daorg_hr_org"
const FOREIGN_ORG = "daorg_hr_foreign"
const OWNER = "daprs_hr_owner"
const OWNER_MEMBERSHIP = "daomem_hr_owner"
const MEMBER_COUNT = 105
const memberPerson = (i: number) => `daprs_hr_${String(i).padStart(3, "0")}`
const memberMembership = (i: number) => `daomem_hr_${String(i).padStart(3, "0")}`
const REVOKED_PERSON = "daprs_hr_revoked"
const REVOKED_MEMBERSHIP = "daomem_hr_revoked"
const FOREIGN_OWNER = "daprs_hr_foreign_owner"

const opaqueToken = () => randomBytes(32).toString("base64url")
const digestOf = (value: string) => createHash("sha256").update(value).digest("hex")

const sql = (tx: Query, text: string, params: unknown[] = []) => {
  let n = 0
  const statement = text.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(statement, params)
}
async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const m = new Ctor(), statements: string[] = []
  m.addSql = (s: string) => statements.push(s)
  await m.up()
  for (const s of statements) await tx.unsafe(s)
}

async function seedSession(tx: Query, person: string, token: string) {
  const actorType = "user"
  const actorId = "user_" + person
  const authIdentityId = "auth_hr_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,$2,$3,$4,$2,$3)",
    ["daact_hr_" + person, actorType, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,$3,$4,now())",
    [authIdentityId, person, actorType, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,$4,$5,0,'hr-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorType, actorId],
  )
}

/** Per-transaction service double: audit creators + membership CRUD on real SQL. */
function makeCtx(tx: Query) {
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params),
    flush: async () => undefined,
  }
  const context: any = { transactionManager: manager }
  const service: any = Object.create(AccessService.prototype)
  Object.assign(service, {
    createAuditEvents: async (events: any[]) => {
      const out: any[] = []
      for (const event of events) {
        const id = "daaud_" + randomUUID()
        const rows = await tx.unsafe(
          "insert into da_audit_event (id,actor_person_id,actor_type,actor_id,role_context,organization_id,action,module,resource,target_id,previous_values,new_values,occurred_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13) returning *",
          [id, event.actor_person_id, event.actor_type, event.actor_id, event.role_context ?? null, event.organization_id ?? null, event.action, event.module, event.resource, event.target_id ?? null, JSON.stringify(event.previous_values ?? null), JSON.stringify(event.new_values ?? null), event.occurred_at],
        )
        out.push(rows[0])
      }
      return out
    },
    createAuditOutboxes: async (items: any[]) => {
      const out: any[] = []
      for (const item of items) {
        const rows = await tx.unsafe(
          "insert into da_audit_outbox (id,source_audit_event_id,source_module,envelope_version,envelope,status) values ($1,$2,$3,$4,$5::jsonb,$6) returning *",
          ["daaob_" + randomUUID(), item.source_audit_event_id, item.source_module, item.envelope_version, JSON.stringify(item.envelope), item.status],
        )
        out.push(rows[0])
      }
      return out
    },
    getMembershipInOrganization: async (id: string, organizationId: string) => {
      const rows = await tx.unsafe(
        "select * from da_organization_membership where id=$1 and organization_id=$2 and deleted_at is null",
        [id, organizationId],
      )
      return rows[0] ?? null
    },
    getActiveMembership: async (personId: string, organizationId: string) => {
      const rows = await tx.unsafe(
        "select * from da_organization_membership where person_id=$1 and organization_id=$2 and status='active' and deleted_at is null limit 1",
        [personId, organizationId],
      )
      return rows[0] ?? null
    },
    listMemberships: async (filter: any) => {
      const clauses: string[] = []
      const params: unknown[] = []
      for (const key of ["organization_id", "status", "role", "protected_owner", "person_id"]) {
        if (filter?.[key] !== undefined) { params.push(filter[key]); clauses.push(`${key}=$${params.length}`) }
      }
      return tx.unsafe(`select * from da_organization_membership where ${clauses.join(" and ")} and deleted_at is null`, params)
    },
    updateMemberships: async (data: any) => {
      const { id, ...rest } = data
      const keys = Object.keys(rest)
      const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(", ")
      const rows = await tx.unsafe(
        `update da_organization_membership set ${sets} where id=$1 returning *`,
        [id, ...keys.map(k => rest[k])],
      )
      return rows[0]
    },
  })
  const core = Object.create(IdentityCoreOperations.prototype) as any
  core.svc = service
  service.persistAuditEventsWithOutbox_ = core.persistAuditEventsWithOutbox.bind(core)
  const membershipOps = new OrganizationMembershipOperations(service)
  return { service, core, membershipOps, context }
}

const HR_TABLES: Record<string, string> = {
  HrEmployees: "da_hr_employee", HrEmploymentPeriods: "da_hr_employment_period",
  HrDepartments: "da_hr_department", HrTitles: "da_hr_title",
  HrCompensations: "da_hr_compensation", HrLeaveTypes: "da_hr_leave_type",
  HrLeaveRequests: "da_hr_leave_request", HrLeaveBalanceEntries: "da_hr_leave_balance_entry",
  HrDocuments: "da_hr_document", HrDocumentVersions: "da_hr_document_version",
  HrAuditEvents: "da_hr_audit_event", HrAuditOutboxes: "da_hr_audit_outbox",
  HrNotificationReceipts: "da_hr_notification_receipt",
}
const HR_PREFIXES: Record<string, string> = {
  HrEmployees: "dahem", HrEmploymentPeriods: "dahep", HrDepartments: "dahed",
  HrTitles: "dahet", HrCompensations: "dahcp", HrLeaveTypes: "dahlt",
  HrLeaveRequests: "dahlr", HrLeaveBalanceEntries: "dahlb", HrDocuments: "dahdc",
  HrDocumentVersions: "dahdv", HrAuditEvents: "dahae", HrAuditOutboxes: "dahao",
  HrNotificationReceipts: "dahnt",
}
const hrVal = (v: unknown) =>
  v instanceof Date ? v.toISOString() : v && typeof v === "object" ? JSON.stringify(v) : v

/** HR CRUD seam double on the same real-SQL transaction (hr-module precedent). */
function makeHrCtx(tx: Query) {
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params),
    flush: async () => undefined,
  }
  const context: any = { transactionManager: manager }
  const service: any = Object.create(HrModuleService.prototype)
  for (const [model, table] of Object.entries(HR_TABLES)) {
    service[`list${model}`] = async (filter: any = {}, opts: any = {}) => {
      const entries = Object.entries(filter).filter(([, v]) => v !== undefined)
      const where = entries.length ? " where " + entries.map(([k], i) => `"${k}"=$${i + 1}`).join(" and ") : ""
      const limit = Number.isInteger(opts.take) ? ` limit ${Number(opts.take)}` : ""
      const offset = Number.isInteger(opts.skip) && opts.skip > 0 ? ` offset ${Number(opts.skip)}` : ""
      return tx.unsafe(
        `select * from ${table}${where} order by "created_at" asc, "id" asc${limit}${offset}`,
        entries.map(([, v]) => hrVal(v)),
      )
    }
    service[`create${model}`] = async (data: any) => {
      const row = { id: `${HR_PREFIXES[model]}_${randomUUID().replace(/-/g, "").slice(0, 20)}`, ...data }
      const cols = Object.keys(row)
      const rows = await tx.unsafe(
        `insert into ${table} (${cols.map(c => `"${c}"`).join(",")}) values (${cols.map((_, i) => "$" + (i + 1)).join(",")}) returning *`,
        cols.map(c => hrVal(row[c])),
      )
      return rows[0]
    }
    service[`update${model}`] = async (data: any) => {
      const { id, ...rest } = data
      const cols = Object.keys(rest)
      const rows = await tx.unsafe(
        `update ${table} set ${cols.map((c, i) => `"${c}"=$${i + 2}`).join(",")} where id=$1 returning *`,
        [id, ...cols.map(c => hrVal(rest[c]))],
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
    process.stdout.write("PASS real PG16 HR-E2E employees/alias/retirement: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    // Shared disposable DB with preceding step tests (KM-22 leaves its
    // schema behind): reset to pristine before the null assertion
    // (precedent: mfa-migrator-ledger.pg16.test.ts schema reset).
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const ownerToken = opaqueToken()
    const memberToken = opaqueToken()
    const foreignToken = opaqueToken()

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261028150000)
      await migrate(tx, Migration20261103200000)
      await migrate(tx, Migration20261209130000)
      await migrate(tx, Migration20261211130000)
      await migrate(tx, Migration20261111110000)
      await migrate(tx, Migration20261111170000)
      await migrate(tx, Migration20261125120000)
      const people: string[] = [OWNER, REVOKED_PERSON, FOREIGN_OWNER]
      for (let i = 0; i < MEMBER_COUNT; i++) people.push(memberPerson(i))
      await tx.unsafe(
        `insert into da_person(id,display_name) values ${people.map((_, i) => `($${i * 2 + 1},$${i * 2 + 2})`).join(",")}`,
        people.flatMap((p, i) => [p, p === OWNER ? "HR Sahip" : p === FOREIGN_OWNER ? "HR Yabancı" : p === REVOKED_PERSON ? "HR Ayrılan" : `Çalışan ${i}`]),
      )
      await tx.unsafe("insert into da_organization(id,name) values ($1,'HR Org'),($2,'HR Yabancı Org')", [ORG, FOREIGN_ORG])
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'owner','active',true)",
        [OWNER_MEMBERSHIP, ORG, OWNER],
      )
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner,revoked_at) values ($1,$2,$3,'member','revoked',false,now())",
        [REVOKED_MEMBERSHIP, ORG, REVOKED_PERSON],
      )
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'owner','active',true)",
        ["daomem_hr_foreign", FOREIGN_ORG, FOREIGN_OWNER],
      )
      for (let i = 0; i < MEMBER_COUNT; i++) {
        await tx.unsafe(
          "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'member','active',false)",
          [memberMembership(i), ORG, memberPerson(i)],
        )
      }
      await seedSession(tx, OWNER, ownerToken)
      await seedSession(tx, memberPerson(0), memberToken)
      await seedSession(tx, FOREIGN_OWNER, foreignToken)
      await migrate(tx, Migration20261212000000)
    })

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261213120000)
      await migrate(tx, Migration20261213130000)
      await migrate(tx, Migration20261213140000)
      await migrate(tx, Migration20261214120000)
      await migrate(tx, Migration20261215130000)
      await migrate(tx, Migration20261215140000)
      await migrate(tx, Migration20261215150000)
      await migrate(tx, Migration20261217160000)
    })

    await db.begin(async (tx: Query) => {
      await migrate(tx, RehberMigration20261202000000)
      await migrate(tx, RehberMigration20261211100000)
      await migrate(tx, RehberMigration20261211120000)
      await migrate(tx, RehberMigration20261214120000)
      await migrate(tx, RehberMigration20261215120000)
    })

    const inTx = async <T,>(fn: (ctx: ReturnType<typeof makeCtx>) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => fn(makeCtx(tx)))

    await check("keyset employees list pages disjoint and complete over 106 active memberships", async () => {
      const seen: string[] = []
      let cursor: string | null = null
      for (let page = 0; page < 10; page++) {
        const result = await inTx(async ({ core, context }) =>
          core.personalEmployeeList(ownerToken, ORG, { search: null, cursor, limit: 30, includeRevoked: false }, context))
        for (const e of result.employees) {
          assert.ok(!seen.includes(e.membership_id), `duplicate across pages: ${e.membership_id}`)
          seen.push(e.membership_id)
        }
        if (!result.has_more) break
        cursor = result.next_cursor
        assert.ok(cursor)
      }
      assert.equal(seen.length, MEMBER_COUNT + 1)
    })

    await check("alias set persists with audit+security outbox; search by alias and by name; clear works", async () => {
      const target = memberMembership(7)
      await inTx(async ({ core, context }) => core.personalSetMembershipAlias(ownerToken, ORG, target, "Usta Yedi", context))
      const row = (await db.unsafe("select company_alias from da_organization_membership where id=$1", [target]))[0]
      assert.equal(row.company_alias, "Usta Yedi")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where organization_id=$1 and action='organization.membership_alias_changed' and target_id=$2", [ORG, target])
      assert.equal(audits[0].n, 1)
      const outbox = await db.unsafe("select count(*)::int as n from da_security_outbox x join da_audit_event e on e.id=x.audit_event_id where e.organization_id=$1 and e.action='organization.membership_alias_changed'", [ORG])
      assert.equal(outbox[0].n, 1)
      const byAlias = await inTx(async ({ core, context }) =>
        core.personalEmployeeList(ownerToken, ORG, { search: "usta yedi", cursor: null, limit: 30, includeRevoked: false }, context))
      assert.equal(byAlias.employees.length, 1)
      assert.equal(byAlias.employees[0].membership_id, target)
      assert.equal(byAlias.employees[0].company_alias, "Usta Yedi")
      const byName = await inTx(async ({ core, context }) =>
        core.personalEmployeeList(ownerToken, ORG, { search: "çalışan 45", cursor: null, limit: 30, includeRevoked: false }, context))
      assert.ok(byName.employees.some((e: any) => e.membership_id === memberMembership(42)))
      await inTx(async ({ core, context }) => core.personalSetMembershipAlias(ownerToken, ORG, target, null, context))
      const cleared = (await db.unsafe("select company_alias from da_organization_membership where id=$1", [target]))[0]
      assert.equal(cleared.company_alias, null)
    })

    await check("revoked memberships excluded by default and included on opt-in", async () => {
      const active = await inTx(async ({ core, context }) =>
        core.personalEmployeeList(ownerToken, ORG, { search: null, cursor: null, limit: 100, includeRevoked: false }, context))
      assert.equal(active.employees.length, 100)
      assert.equal(active.has_more, true)
      const withRevoked = await inTx(async ({ core, context }) =>
        core.personalEmployeeList(ownerToken, ORG, { search: "ayrılan", cursor: null, limit: 30, includeRevoked: true }, context))
      assert.equal(withRevoked.employees.length, 1)
      assert.equal(withRevoked.employees[0].membership_id, REVOKED_MEMBERSHIP)
      assert.equal(withRevoked.employees[0].status, "revoked")
    })

    await check("ordinary member and foreign-owner tokens are denied the employee list", async () => {
      await assert.rejects(inTx(async ({ core, context }) =>
        core.personalEmployeeList(memberToken, ORG, { search: null, cursor: null, limit: 30, includeRevoked: false }, context)))
      await assert.rejects(inTx(async ({ core, context }) =>
        core.personalEmployeeList(foreignToken, ORG, { search: null, cursor: null, limit: 30, includeRevoked: false }, context)))
      await assert.rejects(inTx(async ({ core, context }) =>
        core.personalSetMembershipAlias(memberToken, ORG, memberMembership(3), "X", context)))
    })

    await check("exit retirement retires KM group+personal rows with audit+receipt; promotion does not", async () => {
      const group = (await db.unsafe("select id from da_organization_permission_group where organization_id=$1 and is_system_owner_group=false limit 1", [ORG]))[0]
        ?? (await db.unsafe("insert into da_organization_permission_group(id,organization_id,name,actions) values ('daggrp_hr_sales',$1,'Satış','[\"buyer.purchase\"]'::jsonb) returning id", [ORG]))[0]
      const retiree = memberMembership(11)
      const promoted = memberMembership(12)
      await db.unsafe("insert into da_organization_permission_group_member(id,group_id,membership_id,added_by_person_id) values ($1,$2,$3,$4),($5,$2,$6,$4)",
        ["dapgrm_hr_11", group.id, retiree, OWNER, "dapgrm_hr_12", promoted])
      await db.unsafe("insert into da_organization_personal_permission(id,membership_id,action,mode,issued_by_person_id) values ($1,$2,'buyer.purchase','allow',$3)",
        ["dappo_hr_11", retiree, OWNER])
      const actor = { actor_id: "user_" + OWNER, actor_type: "user", actor_person_id: OWNER }
      await inTx(async ({ membershipOps, context }) =>
        membershipOps.changeMembership({ ...actor, organization_id: ORG, membership_id: retiree, status: "revoked" }, context))
      const retiredGroup = (await db.unsafe("select deleted_at from da_organization_permission_group_member where id='dapgrm_hr_11'"))[0]
      assert.ok(retiredGroup.deleted_at, "group row must be retired on exit")
      const retiredPersonal = (await db.unsafe("select deleted_at from da_organization_personal_permission where id='dappo_hr_11'"))[0]
      assert.ok(retiredPersonal.deleted_at, "personal row must be retired on exit")
      const retiredAudit = await db.unsafe("select count(*)::int as n from da_audit_event where organization_id=$1 and action='organization.membership_permissions_retired' and target_id=$2", [ORG, retiree])
      assert.equal(retiredAudit[0].n, 1)
      const receipt = await db.unsafe("select count(*)::int as n from da_notification_receipt n join da_audit_event e on e.id=n.audit_event_id where e.action='organization.membership_permissions_retired' and n.person_id=$1", [memberPerson(11)])
      assert.equal(receipt[0].n, 1)
      await inTx(async ({ membershipOps, context }) =>
        membershipOps.changeMembership({ ...actor, organization_id: ORG, membership_id: promoted, role: "admin" }, context))
      const stillLive = (await db.unsafe("select deleted_at from da_organization_permission_group_member where id='dapgrm_hr_12'"))[0]
      assert.equal(stillLive.deleted_at, null, "promotion must not retire group rows")
    })

    await check("DR-11 offboarding: last-period close revokes only the linked membership atomically; failure rolls back; self-service denied after exit", async () => {
      const ownerAdapter = async (_op: string, organizationId: string) => ({
        organizationId, personId: OWNER, actorType: "user" as const, actorId: "user_" + OWNER, role: "owner" as const,
      })
      const targetAdapter = (person: string) => async (_op: string, organizationId: string) => ({
        organizationId, personId: person, actorType: "user" as const, actorId: "user_" + person, role: "member" as const,
      })
      // Person 21 also holds an active membership in the foreign organization:
      // DR-11 termination must leave it untouched.
      await db.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'member','active',false)",
        ["daomem_hr_21f", FOREIGN_ORG, memberPerson(21)],
      )
      const makePort = (acc: ReturnType<typeof makeCtx>) => async ({ organizationId, personId, membershipId, actor, context }: any) => {
        const target = await resolveHrTargetMembership(securitySql(context.transactionManager), ownerToken, organizationId, personId)
        assert.ok(target, "server-side membership resolution must succeed for the owner actor")
        assert.equal(target.person_id, personId)
        assert.equal(target.organization_id, organizationId)
        if (membershipId) assert.equal(target.membership_id, membershipId)
        if (target.status === "revoked") return { membershipId: target.membership_id, alreadyRevoked: true }
        assert.equal(target.status, "active")
        await acc.membershipOps.changeMembership({
          organization_id: organizationId, membership_id: target.membership_id,
          actor_person_id: actor.personId, actor_type: actor.actorType, actor_id: actor.actorId, status: "revoked",
        }, context)
        return { membershipId: target.membership_id, alreadyRevoked: false }
      }
      let employee21 = "", period21 = ""
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const acc = makeCtx(tx)
        const emp: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_hr_rem01_21", employee_number: "REM01-21" }, ownerAdapter, hr.context, async () => true)
        employee21 = emp.id
        const linked: any = await hr.service.linkEmployeePerson(ORG, emp.id, memberPerson(21), targetAdapter(memberPerson(21)), hr.context, memberMembership(21))
        assert.equal(linked.linked_membership_id, memberMembership(21))
        const p: any = await hr.service.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, hr.context)
        period21 = p.id
        await hr.service.closePeriod(ORG, p.id, { end_date: "2026-12-31", end_reason: "left" }, ownerAdapter, hr.context, makePort(acc))
      })
      const m21 = (await db.unsafe("select status,revoked_at from da_organization_membership where id=$1", [memberMembership(21)]))[0]
      assert.equal(m21.status, "revoked")
      assert.ok(m21.revoked_at)
      const m21f = (await db.unsafe("select status from da_organization_membership where id='daomem_hr_21f'"))[0]
      assert.equal(m21f.status, "active", "other-organization membership must be untouched")
      const emp21 = (await db.unsafe("select status from da_hr_employee where id=$1", [employee21]))[0]
      assert.equal(emp21.status, "left")
      const hrAudit = await db.unsafe(
        "select changed_fields::text as f from da_hr_audit_event where organization_id=$1 and action='employment_period.closed' and target_id=$2",
        [ORG, period21])
      assert.equal(hrAudit.length, 1)
      assert.ok(String(hrAudit[0].f).includes("completed"), "HR audit records completed termination")
      const hrOutbox = await db.unsafe(
        "select count(*)::int as n from da_hr_audit_event e join da_hr_audit_outbox x on x.source_audit_event_id=e.id where e.action='employment_period.closed' and e.target_id=$1",
        [period21])
      assert.equal(hrOutbox[0].n, 1)
      const umAudit = await db.unsafe(
        "select count(*)::int as n from da_audit_event where organization_id=$1 and action='organization.membership_changed' and target_id=$2",
        [ORG, memberMembership(21)])
      assert.equal(umAudit[0].n, 1)
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        // Self-service denied for the separated employee (service-level proof;
        // the route additionally requires an active membership).
        await assert.rejects(hr.service.getSelfService(ORG,
          { organizationId: ORG, personId: memberPerson(21), actorType: "user", actorId: "user_" + memberPerson(21), role: "member" }, hr.context),
          /HR_ACCESS_DENIED/)
        // Double close is rejected and cannot revoke twice.
        await assert.rejects(hr.service.closePeriod(ORG, period21, { end_date: "2027-01-31" }, ownerAdapter, hr.context),
          /HR_PERIOD_ALREADY_CLOSED/)
      })
      const umAuditAfter = await db.unsafe(
        "select count(*)::int as n from da_audit_event where organization_id=$1 and action='organization.membership_changed' and target_id=$2",
        [ORG, memberMembership(21)])
      assert.equal(umAuditAfter[0].n, 1)

      // Failure atomicity: UM-side failure aborts the whole HR close — the
      // period stays open, the employee stays active, the membership lives.
      // Setup commits first; only the close runs in the doomed transaction so
      // its rollback is observable in isolation.
      let employee22 = "", period22 = ""
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const emp: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_hr_rem01_22", employee_number: "REM01-22" }, ownerAdapter, hr.context, async () => true)
        employee22 = emp.id
        await hr.service.linkEmployeePerson(ORG, emp.id, memberPerson(22), targetAdapter(memberPerson(22)), hr.context, memberMembership(22))
        const p: any = await hr.service.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, hr.context)
        period22 = p.id
      })
      await assert.rejects(db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const acc = makeCtx(tx)
        const port = makePort(acc)
        const failingPort = async (input: any) => {
          await port(input) // resolution + real revocation inside the tx...
          throw new Error("simulated downstream failure after revocation") // ...then failure must roll everything back
        }
        await hr.service.closePeriod(ORG, period22, { end_date: "2026-12-31" }, ownerAdapter, hr.context, failingPort)
      }), /HR_OFFBOARDING_FAILED/)
      const p22rows = await db.unsafe("select end_date from da_hr_employment_period where id=$1", [period22])
      assert.equal(p22rows[0].end_date, null, "rolled-back close must leave the period open")
      const emp22 = (await db.unsafe("select status from da_hr_employee where id=$1", [employee22]))[0]
      assert.equal(emp22.status, "active")
      const m22 = (await db.unsafe("select status from da_organization_membership where id=$1", [memberMembership(22)]))[0]
      assert.equal(m22.status, "active", "membership revocation must roll back with the HR transaction")
    })

    await check("HR-REM-02 directory: keyset pagination over 100+ employees is disjoint/complete; linked projection prefers live Person, accountless uses Rehber card+alias, separated keeps company snapshot; search by alias/email/number", async () => {
      const ownerAdapter = async (_op: string, organizationId: string) => ({
        organizationId, personId: OWNER, actorType: "user" as const, actorId: "user_" + OWNER, role: "owner" as const,
      })
      const targetAdapter = (person: string) => async (_op: string, organizationId: string) => ({
        organizationId, personId: person, actorType: "user" as const, actorId: "user_" + person, role: "member" as const,
      })
      const iso = (d: Date) => d.toISOString()
      // Linked person A: live Person profile + accepted invitation email +
      // membership alias; the OrgContact card carries DIFFERENT company data.
      await db.unsafe("insert into da_person(id,display_name,mobile_phone) values ('daprs_rem02_a','Rem02 Person A','+905550000001')")
      await db.unsafe("insert into da_person(id,display_name,mobile_phone) values ('daprs_rem02_c','Canli Profil C','+905550000003')")
      await db.unsafe("insert into da_person(id,display_name,mobile_phone) values ('daprs_rem02_d','Canli Profil D','+905550000004')")
      await db.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner,company_alias) values ('daomem_rem02_a',$1,'daprs_rem02_a','member','active',false,'patron-yardimcisi')",
        [ORG],
      )
      await db.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner,company_alias,revoked_at) values ('daomem_rem02_c',$1,'daprs_rem02_c','member','revoked',false,'uye-mahlasi-c',now())",
        [ORG],
      )
      await db.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner,revoked_at) values ('daomem_rem02_d',$1,'daprs_rem02_d','member','revoked',false,now())",
        [ORG],
      )
      await db.unsafe(
        "insert into da_organization_invitation(id,organization_id,created_by_person_id,recipient_email,role,token_hash,status,expires_at,accepted_at,accepted_by_person_id) values ('dainv_rem02_a',$1,$2,'a@ornek.test','member','tok-rem02-a','accepted',$3,$4,'daprs_rem02_a')",
        [ORG, OWNER, iso(new Date(Date.now() + 86400000)), iso(new Date())],
      )
      const insertContact = (values: unknown[]) => db.unsafe(
        "insert into da_org_contact(id,organization_id,person_id,card_kind,first_name,last_name,display_name,contact_type,business_email,business_phone,company_alias,created_by_person_id,updated_by_person_id) values ($1,$2,$3,'person',$4,$5,$6,'employee',$7,$8,$9,$10,$10)",
        values,
      )
      await insertContact(["dacnt_rem02_a", ORG, "daprs_rem02_a", "Kart", "A", "Kart Adi A", "kart-a@sirket.test", "+905550000009", "kart-mahlasi", OWNER])
      await insertContact(["dacnt_rem02_b", ORG, null, "Hesapsiz", "B", "Hesapsiz B", "hesapsiz-b@sirket.test", "+905550000002", "hesapsiz-mahlas", OWNER])
      await insertContact(["dacnt_rem02_c", ORG, "daprs_rem02_c", "Kart", "C", "Kart Adi C", "kart-c@sirket.test", "+905550000008", "kart-mahlasi-c", OWNER])
      await insertContact(["dacnt_rem02_d", ORG, "daprs_rem02_d", "Kart", "D", "Kart Adi D", null, null, null, OWNER])

      let employeeA = "", employeeB = "", employeeC = "", employeeD = ""
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const dept: any = await hr.service.createDepartment(ORG, { name: "Lojistik" }, ownerAdapter, hr.context)
        const title: any = await hr.service.createTitle(ORG, { name: "Sevkiyat Elemanı" }, ownerAdapter, hr.context)
        const empA: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem02_a", employee_number: "REM02-A" }, ownerAdapter, hr.context, async () => true)
        employeeA = empA.id
        await hr.service.linkEmployeePerson(ORG, empA.id, "daprs_rem02_a", targetAdapter("daprs_rem02_a"), hr.context, "daomem_rem02_a")
        await hr.service.openPeriod(ORG, empA.id, { start_date: "2026-01-01", department_id: dept.id, title_id: title.id }, ownerAdapter, hr.context)
        const empB: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem02_b", employee_number: "REM02-B" }, ownerAdapter, hr.context, async () => true)
        employeeB = empB.id
        await hr.service.openPeriod(ORG, empB.id, { start_date: "2026-02-01" }, ownerAdapter, hr.context)
        const empC: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem02_c", employee_number: "REM02-C" }, ownerAdapter, hr.context, async () => true)
        employeeC = empC.id
        const empD: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem02_d", employee_number: "REM02-D" }, ownerAdapter, hr.context, async () => true)
        employeeD = empD.id
      })
      // Separated employee C: HR status left + revoked membership (company
      // snapshot must win over the still-live global Person profile).
      await db.unsafe(
        "update da_hr_employee set linked_person_id='daprs_rem02_c', linked_membership_id='daomem_rem02_c', status='left' where id=$1",
        [employeeC],
      )
      await db.unsafe(
        "update da_hr_employee set linked_person_id='daprs_rem02_d', linked_membership_id='daomem_rem02_d', status='left' where id=$1",
        [employeeD],
      )
      // 105 bulk accountless employees without Rehber rows (join tolerance).
      for (let i = 0; i < 105; i += 1) {
        const n = String(i).padStart(3, "0")
        await db.unsafe(
          "insert into da_hr_employee(id,organization_id,org_contact_id,employee_number,status,created_by_person_id,updated_by_person_id) values ($1,$2,$3,$4,'active',$5,$5)",
          [`dahem_rem02_${n}`, ORG, `dacnt_rem02_bulk_${n}`, `P${n}`, OWNER],
        )
      }

      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        // Keyset walk: disjoint, complete, strictly id-ascending pages.
        const seen: string[] = []
        let cursor: string | null = null
        let pages = 0
        for (;;) {
          const page: any = await hr.service.listEmployees(ORG, { limit: 30, cursor }, ownerAdapter, hr.context)
          pages += 1
          assert.ok(pages <= 10, "pagination must terminate")
          for (const e of page.employees) seen.push(e.id)
          if (!page.has_more) {
            assert.equal(page.next_cursor, null)
            break
          }
          assert.ok(typeof page.next_cursor === "string" && page.next_cursor.length > 0)
          cursor = page.next_cursor
        }
        assert.equal(pages, 4)
        assert.equal(new Set(seen).size, seen.length, "pages must be disjoint")
        const totalRows = await tx.unsafe(
          "select count(*)::int as n from da_hr_employee where organization_id=$1 and deleted_at is null", [ORG])
        assert.equal(seen.length, totalRows[0].n, "keyset walk must cover every live HR employee in the organization (incl. DR-11 segment rows)")
        assert.deepEqual(seen, [...seen].sort(), "keyset order must be id-ascending across pages")
        for (const id of [employeeA, employeeB, employeeC, employeeD]) assert.ok(seen.includes(id), `missing employee ${id}`)

        const only = async (search: string) => {
          const res: any = await hr.service.listEmployees(ORG, { search, limit: 10 }, ownerAdapter, hr.context)
          assert.equal(res.employees.length, 1, `search ${search} must match exactly one employee`)
          return res.employees[0]
        }
        const a = await only("patron-yardimcisi")
        assert.equal(a.id, employeeA)
        assert.equal(a.display_name, "Rem02 Person A", "linked active prefers live Person name")
        assert.equal(a.email, "a@ornek.test", "linked email comes from the accepted invitation")
        assert.equal(a.phone, "+905550000001")
        assert.equal(a.company_alias, "patron-yardimcisi", "linked alias owner is the membership")
        assert.equal(a.membership_status, "active")
        assert.equal(a.department_name, "Lojistik")
        assert.equal(a.title_name, "Sevkiyat Elemanı")
        assert.equal(a.has_account_link, true)

        const b = await only("hesapsiz-mahlas")
        assert.equal(b.id, employeeB)
        assert.equal(b.display_name, "Hesapsiz B", "accountless display comes from the Rehber card")
        assert.equal(b.email, "hesapsiz-b@sirket.test")
        assert.equal(b.phone, "+905550000002")
        assert.equal(b.company_alias, "hesapsiz-mahlas", "accountless alias owner is the OrgContact")
        assert.equal(b.membership_status, null)
        assert.equal(b.has_account_link, false)

        const c = await only("REM02-C")
        assert.equal(c.id, employeeC)
        assert.equal(c.display_name, "Kart Adi C", "separated employee keeps the company snapshot, not live Person edits")
        assert.equal(c.email, "kart-c@sirket.test")
        assert.equal(c.company_alias, "kart-mahlasi-c")
        assert.equal(c.membership_status, "revoked")
        assert.equal(c.status, "left")

        const d = await only("REM02-D")
        assert.equal(d.id, employeeD)
        assert.equal(d.display_name, "Kart Adi D", "separated employee without company contact details shows only the card name")
        assert.equal(d.email, null, "separated employee must not fall back to live Person/invitation email")
        assert.equal(d.phone, null, "separated employee must not fall back to live Person mobile")
        assert.equal(d.company_alias, null)
        assert.equal(d.membership_status, "revoked")
        const personSearch: any = await hr.service.listEmployees(ORG, { search: "Canli Profil D" }, ownerAdapter, hr.context)
        assert.equal(personSearch.employees.length, 0, "separated employee must not be searchable by live Person fields")

        const byEmail = await only("a@ornek.test")
        assert.equal(byEmail.id, employeeA)
        const byNumber = await only("P007")
        assert.equal(byNumber.employee_number, "P007")
        const none: any = await hr.service.listEmployees(ORG, { search: "yok-boyle-biri" }, ownerAdapter, hr.context)
        assert.equal(none.employees.length, 0)
        assert.equal(none.has_more, false)
      })
    })

    await check("HR-REM-03 permission groups: owner lifecycle with permissionless create, member ids in list, effective breakdown (group union, personal allow/deny precedence, protected-owner source), stale-version and non-owner denial", async () => {
      await db.begin(async (tx: Query) => {
        const acc = makeCtx(tx)
        const ops = new PermissionGroupOperations(acc.service, acc.service.persistAuditEventsWithOutbox_.bind(acc.service))
        const ctx = acc.context
        const byAction = (d: any, a: string) => d.permissions.find((p: any) => p.action === a)
        // Create permissionless, then rename+grant via optimistic version.
        const created: any = await ops.personalCreatePermissionGroup(ownerToken,
          { organization_id: ORG, name: "REM03 Grup", actions: [] }, ctx)
        assert.ok(created?.id, "owner creates a group")
        assert.deepEqual(created.actions, [], "new group starts with no permissions")
        const updated: any = await ops.personalUpdatePermissionGroup(ownerToken,
          { organization_id: ORG, group_id: created.id, name: "REM03 İK Grubu", actions: ["hr.employees.read", "hr.leave.read"], expected_version: created.version }, ctx)
        assert.equal(updated.version, created.version + 1)
        assert.equal(updated.name, "REM03 İK Grubu")
        await assert.rejects(ops.personalUpdatePermissionGroup(ownerToken,
          { organization_id: ORG, group_id: created.id, name: "REM03 X", expected_version: created.version }, ctx),
          "stale expected_version must be rejected")
        await ops.personalChangePermissionGroupMembership(ownerToken,
          { action: "add", organization_id: ORG, group_id: created.id, membership_id: memberMembership(23) }, ctx)
        const list: any = await ops.personalListPermissionGroups(ownerToken, ORG, ctx)
        const row = list.find((g: any) => g.id === created.id)
        assert.ok(row, "created group is listed")
        assert.deepEqual(row.member_membership_ids, [memberMembership(23)])
        // Effective breakdown: group union.
        const eff1: any = await ops.personalListEffectivePermissions(ownerToken, ORG, memberMembership(23), ctx)
        assert.equal(byAction(eff1, "hr.employees.read").allowed, true)
        assert.equal(byAction(eff1, "hr.employees.read").source, "group")
        assert.deepEqual(byAction(eff1, "hr.employees.read").via_groups.map((g: any) => g.name), ["REM03 İK Grubu"])
        assert.equal(byAction(eff1, "hr.audit.read").allowed, false)
        assert.equal(byAction(eff1, "hr.audit.read").source, "none")
        // Personal deny overrides group allow; personal allow grants outside
        // groups for DELEGABLE actions only — hr.documents.read is
        // non-delegable (role-action-policy NON_DELEGABLE_ACTIONS), so an
        // allow row there records intent but never grants (central parity
        // with effectiveHrAllowed enforcement).
        await ops.personalSetPersonalPermission(ownerToken,
          { organization_id: ORG, membership_id: memberMembership(23), action: "hr.leave.read", mode: "deny" }, ctx)
        await ops.personalSetPersonalPermission(ownerToken,
          { organization_id: ORG, membership_id: memberMembership(23), action: "hr.leave.create", mode: "allow" }, ctx)
        await ops.personalSetPersonalPermission(ownerToken,
          { organization_id: ORG, membership_id: memberMembership(23), action: "hr.documents.read", mode: "allow" }, ctx)
        const eff2: any = await ops.personalListEffectivePermissions(ownerToken, ORG, memberMembership(23), ctx)
        assert.equal(byAction(eff2, "hr.leave.read").allowed, false)
        assert.equal(byAction(eff2, "hr.leave.read").source, "personal-deny")
        assert.equal(byAction(eff2, "hr.leave.create").allowed, true)
        assert.equal(byAction(eff2, "hr.leave.create").source, "personal-allow")
        assert.equal(byAction(eff2, "hr.documents.read").allowed, false, "non-delegable allow never grants")
        assert.equal(byAction(eff2, "hr.documents.read").source, "personal-allow")
        assert.equal(byAction(eff2, "hr.employees.read").allowed, true, "group allow intact beside personal rows")
        // Member without any grant: every HR action denied with source none.
        const eff24: any = await ops.personalListEffectivePermissions(ownerToken, ORG, memberMembership(24), ctx)
        assert.ok(eff24.permissions.filter((p: any) => p.action.startsWith("hr."))
          .every((p: any) => p.allowed === false && p.source === "none"))
        // Protected Owner: every HR action allowed with owner source.
        const effOwner: any = await ops.personalListEffectivePermissions(ownerToken, ORG, OWNER_MEMBERSHIP, ctx)
        assert.equal(effOwner.protected_owner, true)
        assert.ok(effOwner.permissions.length >= 16)
        assert.ok(effOwner.permissions.every((p: any) => p.source === "owner" && p.allowed === true))
        // Non-owner callers are denied the read surfaces entirely.
        assert.equal(await ops.personalListEffectivePermissions(memberToken, ORG, memberMembership(23), ctx), null)
        assert.equal(await ops.personalListPermissionGroups(memberToken, ORG, ctx), null)
        // Member removal drops the group grant; delete removes the group.
        await ops.personalChangePermissionGroupMembership(ownerToken,
          { action: "remove", organization_id: ORG, group_id: created.id, membership_id: memberMembership(23) }, ctx)
        const list2: any = await ops.personalListPermissionGroups(ownerToken, ORG, ctx)
        const row2 = list2.find((g: any) => g.id === created.id)
        assert.deepEqual(row2.member_membership_ids, [])
        const eff3: any = await ops.personalListEffectivePermissions(ownerToken, ORG, memberMembership(23), ctx)
        assert.equal(byAction(eff3, "hr.employees.read").allowed, false)
        assert.equal(byAction(eff3, "hr.employees.read").source, "none")
        assert.equal(byAction(eff3, "hr.leave.create").allowed, true, "personal allow survives group removal")
        assert.equal(byAction(eff3, "hr.documents.read").allowed, false, "non-delegable personal allow stays ineffective")
        const deleted: any = await ops.personalDeletePermissionGroup(ownerToken,
          { organization_id: ORG, group_id: created.id, expected_version: row2.version }, ctx)
        assert.equal(deleted.deleted, true)
        const list3: any = await ops.personalListPermissionGroups(ownerToken, ORG, ctx)
        assert.ok(!list3.some((g: any) => g.id === created.id), "deleted group no longer listed")
      })
    })

    await check("HR-REM-04 documents: scanned-upload metadata persists complete private-store record, validity window enforced, content record org/permission-scoped, legacy unscanned versions fail closed", async () => {
      const ownerAdapter = async (_op: string, organizationId: string) => ({
        organizationId, personId: OWNER, actorType: "user" as const, actorId: "user_" + OWNER, role: "owner" as const,
      })
      const deniedAdapter = async () => { throw new Error("HR_ACCESS_DENIED") }
      const prepared = {
        storage_key: "11111111-2222-4333-8444-555555555555",
        content_type: "application/pdf",
        size_bytes: 1234,
        sha256: "b".repeat(64),
        scanned_clamav_identity: "clamav/28001/1700000000000",
        compression: "none",
        stored_byte_length: 1234,
      }
      await db.unsafe(
        "insert into da_org_contact(id,organization_id,card_kind,first_name,last_name,display_name,contact_type,created_by_person_id,updated_by_person_id) values ('dacnt_rem04_x',$1,'person','Belge','Sahibi','Belge Sahibi','employee',$2,$2)",
        [ORG, OWNER],
      )
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const emp: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem04_x", employee_number: "REM04-1" }, ownerAdapter, hr.context, async () => true)
        // Scanned upload persists complete record + validity window.
        const doc: any = await hr.service.createDocument(ORG, emp.id,
          { title: "Sozlesme", category: "contract", valid_from: "2026-01-01", valid_to: "2027-01-01", ...prepared },
          ownerAdapter, hr.context)
        assert.equal(doc.current_version_number, 1)
        const docRow = (await tx.unsafe("select valid_from::date as vf, valid_to::date as vt from da_hr_document where id=$1", [doc.id]))[0]
        assert.equal(new Date(docRow.vf).toISOString().slice(0, 10), "2026-01-01")
        assert.equal(new Date(docRow.vt).toISOString().slice(0, 10), "2027-01-01")
        const v1 = (await tx.unsafe(
          "select storage_key, scanned_clamav_identity, compression, stored_byte_length, sha256 from da_hr_document_version where document_id=$1 and version_number=1", [doc.id]))[0]
        assert.equal(v1.storage_key, prepared.storage_key)
        assert.equal(v1.scanned_clamav_identity, prepared.scanned_clamav_identity)
        assert.equal(Number(v1.stored_byte_length), 1234)
        // Content record resolution: current + explicit version.
        const current: any = await hr.service.getDocumentContent(ORG, doc.id, null, ownerAdapter, hr.context)
        assert.equal(current.version_number, 1)
        assert.equal(current.record.internalName, prepared.storage_key + ".pdf")
        assert.equal(current.record.originalSha256, prepared.sha256)
        // Cross-org resolution fails closed.
        await assert.rejects(hr.service.getDocumentContent(FOREIGN_ORG, doc.id, null, ownerAdapter, hr.context),
          /HR_DOCUMENT_NOT_FOUND/)
        // documents.read denial fails closed.
        await assert.rejects(hr.service.getDocumentContent(ORG, doc.id, null, deniedAdapter, hr.context),
          /HR_ACCESS_DENIED/)
        // Append v2; explicit v1 still resolves; unknown version rejected.
        const v2meta = { ...prepared, storage_key: "22222222-3333-4444-8555-666666666666", sha256: "c".repeat(64) }
        const v2: any = await hr.service.addDocumentVersion(ORG, doc.id, v2meta, ownerAdapter, hr.context)
        assert.equal(v2.version_number, 2)
        const explicit1: any = await hr.service.getDocumentContent(ORG, doc.id, 1, ownerAdapter, hr.context)
        assert.equal(explicit1.record.originalSha256, "b".repeat(64))
        await assert.rejects(hr.service.getDocumentContent(ORG, doc.id, 99, ownerAdapter, hr.context),
          /HR_DOCUMENT_VERSION_NOT_FOUND/)
        // Archived documents remain readable by documents.read holders.
        await hr.service.archiveDocument(ORG, doc.id, ownerAdapter, hr.context)
        const archivedRead: any = await hr.service.getDocumentContent(ORG, doc.id, null, ownerAdapter, hr.context)
        assert.equal(archivedRead.version_number, 2)
        // Legacy metadata-only document: content fails closed.
        const legacy: any = await hr.service.createDocument(ORG, emp.id, { title: "Eski kayit" }, ownerAdapter, hr.context)
        await assert.rejects(hr.service.getDocumentContent(ORG, legacy.id, null, ownerAdapter, hr.context),
          /HR_DOCUMENT_CONTENT_UNAVAILABLE/)
        // Validity range and incomplete scanned meta are rejected.
        await assert.rejects(hr.service.createDocument(ORG, emp.id,
          { title: "Bad range", valid_from: "2027-01-01", valid_to: "2026-01-01", ...prepared }, ownerAdapter, hr.context),
          /HR_INVALID_VALIDITY_RANGE/)
        const incomplete = { ...prepared }
        delete (incomplete as any).stored_byte_length
        await assert.rejects(hr.service.createDocument(ORG, emp.id,
          { title: "Incomplete", ...incomplete }, ownerAdapter, hr.context),
          /HR_INVALID_SCANNED_UPLOAD/)
      })
    })

    await check("HR-REM-05 pay/leave/periods: explicit compensation basis persists and detail-gates amounts, type-owned day factor (custom 540 + snapshot, missing factor rejects), hour requests, period work_type/store link via resolver, department/title rename safety", async () => {
      const ownerAdapter = async (_op: string, organizationId: string) => ({
        organizationId, personId: OWNER, actorType: "user" as const, actorId: "user_" + OWNER, role: "owner" as const,
      })
      const noCompAdapter = async (op: string, organizationId: string) => {
        if (op === "compensation.read") throw new Error("HR_ACCESS_DENIED")
        return ownerAdapter(op, organizationId)
      }
      await db.unsafe(
        "insert into da_org_contact(id,organization_id,card_kind,first_name,last_name,display_name,contact_type,created_by_person_id,updated_by_person_id) values ('dacnt_rem05_x',$1,'person','Ucret','Sahibi','Ucret Sahibi','employee',$2,$2)",
        [ORG, OWNER],
      )
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const emp: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem05_x", employee_number: "REM05-1" }, ownerAdapter, hr.context, async () => true)
        // Compensation basis required + persisted; detail exposes amounts
        // only under compensation.read.
        await assert.rejects(hr.service.createCompensation(ORG, emp.id,
          { kind: "net", amount_minor: 500000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, hr.context),
          /HR_INVALID_COMPENSATION_BASIS/)
        await hr.service.createCompensation(ORG, emp.id,
          { kind: "net", basis: "hourly", amount_minor: 500000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, hr.context)
        const compRow = (await tx.unsafe("select basis from da_hr_compensation where employee_id=$1", [emp.id]))[0]
        assert.equal(compRow.basis, "hourly")
        const detailOk: any = await hr.service.getEmployeeDetail(ORG, emp.id, ownerAdapter, hr.context)
        assert.equal(detailOk.compensation.length, 1)
        assert.equal(detailOk.compensation[0].basis, "hourly")
        assert.equal(detailOk.compensation[0].amount_minor, 500000)
        const detailDenied: any = await hr.service.getEmployeeDetail(ORG, emp.id, noCompAdapter, hr.context)
        assert.equal(detailDenied.compensation, null, "amounts hidden without compensation.read")
        // Leave type-owned day factor: 540 custom, snapshot persisted.
        const dayType: any = await hr.service.createLeaveType(ORG,
          { name: "REM05 Gunluk", unit: "days", minutes_per_day: 540 }, ownerAdapter, hr.context)
        await assert.rejects(hr.service.createLeaveType(ORG, { name: "REM05 Faktorsuz", unit: "days" }, ownerAdapter, hr.context),
          /HR_INVALID_MINUTES_PER_DAY/)
        const req: any = await hr.service.createLeaveRequest(ORG, emp.id,
          { leave_type_id: dayType.id, starts_at: "2026-03-02", ends_at: "2026-03-03", reason: "dinlenme" }, ownerAdapter, hr.context)
        assert.equal(req.quantity_minutes, 1080)
        assert.equal(Number(req.minutes_per_day_snapshot), 540)
        // Legacy day type without factor fails closed at request time.
        const legacyRow = (await tx.unsafe(
          "insert into da_hr_leave_type(id,organization_id,name,unit,paid,active,created_by_person_id,updated_by_person_id) values ('dahlt_rem05_legacy',$1,'REM05 Legacy','days',true,true,$2,$2) returning *",
          [ORG, OWNER]))[0]
        await assert.rejects(hr.service.createLeaveRequest(ORG, emp.id,
          { leave_type_id: legacyRow.id, starts_at: "2026-04-01", ends_at: "2026-04-01" }, ownerAdapter, hr.context),
          /HR_INVALID_MINUTES_PER_DAY/)
        // Hour type: explicit minutes, unit mismatch rejected.
        const hourType: any = await hr.service.createLeaveType(ORG,
          { name: "REM05 Saatlik", unit: "hours" }, ownerAdapter, hr.context)
        await assert.rejects(hr.service.createLeaveRequest(ORG, emp.id,
          { leave_type_id: hourType.id, starts_at: "2026-05-01", ends_at: "2026-05-01", unit: "day" }, ownerAdapter, hr.context),
          /HR_INVALID_LEAVE_UNIT/)
        const hourReq: any = await hr.service.createLeaveRequest(ORG, emp.id,
          { leave_type_id: hourType.id, starts_at: "2026-05-01T09:00:00Z", ends_at: "2026-05-01T11:00:00Z", minutes: 120 }, ownerAdapter, hr.context)
        assert.equal(hourReq.quantity_minutes, 120)
        assert.equal(hourReq.minutes_per_day_snapshot ?? null, null)
        // Period work_type + store link via resolver port.
        const dept: any = await hr.service.createDepartment(ORG, { name: "REM05 Lojistik" }, ownerAdapter, hr.context)
        const dept2: any = await hr.service.createDepartment(ORG, { name: "REM05 Depo" }, ownerAdapter, hr.context)
        await assert.rejects(hr.service.openPeriod(ORG, emp.id,
          { start_date: "2026-01-01", store_id: "sel_rem05_store" }, ownerAdapter, hr.context),
          /HR_STORE_NOT_OWNED/)
        const period: any = await hr.service.openPeriod(ORG, emp.id,
          { start_date: "2026-01-01", department_id: dept.id, work_type: "Tam zamanlı", store_id: "sel_rem05_store" },
          ownerAdapter, hr.context, async () => true)
        assert.equal(period.work_type, "Tam zamanlı")
        assert.equal(period.store_id, "sel_rem05_store")
        // Rename safety: duplicate rejected, success preserves identity.
        await assert.rejects(hr.service.renameDepartment(ORG, { id: dept2.id, name: "REM05 Lojistik" }, ownerAdapter, hr.context),
          /HR_DUPLICATE_DEPARTMENT/)
        const renamed: any = await hr.service.renameDepartment(ORG, { id: dept2.id, name: "REM05 Depo ve Sevkiyat" }, ownerAdapter, hr.context)
        assert.equal(renamed.id, dept2.id)
        const names = await tx.unsafe("select name from da_hr_department where id=$1", [dept2.id])
        assert.equal(names[0].name, "REM05 Depo ve Sevkiyat")
      })
    })

    await check("HR-REM-06 notifications: leave lifecycle receipts reach linked employee + owners, personal bell lists and marks HR notices read, digest queues only for daily_digest preference, expiry warnings dedup across runs", async () => {
      const ownerAdapter = async (_op: string, organizationId: string) => ({
        organizationId, personId: OWNER, actorType: "user" as const, actorId: "user_" + OWNER, role: "owner" as const,
      })
      const targetAdapter = (person: string) => async (_op: string, organizationId: string) => ({
        organizationId, personId: person, actorType: "user" as const, actorId: "user_" + person, role: "member" as const,
      })
      const employeePerson = memberPerson(0)
      await db.unsafe(
        "insert into da_org_contact(id,organization_id,card_kind,first_name,last_name,display_name,contact_type,created_by_person_id,updated_by_person_id) values ('dacnt_rem06_x',$1,'person','Bildirim','Sahibi','Bildirim Sahibi','employee',$2,$2)",
        [ORG, OWNER],
      )
      await db.begin(async (tx: Query) => {
        const hr = makeHrCtx(tx)
        const acc = makeCtx(tx)
        const emp: any = await hr.service.createEmployee(ORG,
          { org_contact_id: "dacnt_rem06_x", employee_number: "REM06-1" }, ownerAdapter, hr.context, async () => true)
        await hr.service.linkEmployeePerson(ORG, emp.id, employeePerson, targetAdapter(employeePerson), hr.context, memberMembership(0))
        const type: any = await hr.service.createLeaveType(ORG, { name: "REM06 Yillik", minutes_per_day: 480 }, ownerAdapter, hr.context)
        await hr.service.adjustLeaveBalance(ORG, emp.id,
          { leave_type_id: type.id, kind: "grant", amount_minutes: 9600, reason: "tanım" }, ownerAdapter, hr.context)
        // Force an optional digest insert to fail at PostgreSQL level.
        // A JS catch alone cannot recover an aborted transaction; production
        // code must rollback to its savepoint and preserve the audited HR write.
        await tx.unsafe(
          "insert into da_person_notification_preference(id,person_id,preferences,version) values ('dapref_rem06',$1,$2::text::jsonb,1) on conflict (person_id) do update set preferences=excluded.preferences",
          [employeePerson, JSON.stringify({ organization_membership: { platform: true, email: "daily_digest", mobile: false } })],
        )
        // A real CHECK violation makes only leave.requested digest inserts fail.
        // The constraint remains outside the service savepoint, so the test
        // verifies the insert is rejected while the enclosing HR transaction
        // is still usable and can commit the required mutation/receipt.
        await tx.unsafe(
          "alter table da_notification_digest_queue add constraint rem06_reject_leave_requested check (event_action <> 'leave.requested')",
        )
        const req: any = await hr.service.createLeaveRequest(ORG, emp.id,
          { leave_type_id: type.id, starts_at: "2026-03-02", ends_at: "2026-03-03", reason: "dinlenme" }, ownerAdapter, hr.context)
        await tx.unsafe("alter table da_notification_digest_queue drop constraint rem06_reject_leave_requested")
        const failedDigest = await tx.unsafe(
          "select count(*)::int as n from da_notification_digest_queue where person_id=$1 and event_action='leave.requested'",
          [employeePerson],
        )
        assert.equal(failedDigest[0].n, 0, "failed optional digest is rolled back without aborting the HR transaction")
        const committedMutation = await tx.unsafe(
          "select count(*)::int as n from da_hr_leave_request where id=$1 and status='pending'", [req.id])
        assert.equal(committedMutation[0].n, 1, "the HR leave request survives an optional digest failure")
        // Receipts: linked employee + protected owner, amounts stay out.
        const receipts = await tx.unsafe(
          "select person_id,event_action,dedup_key from da_hr_notification_receipt where organization_id=$1 order by created_at,id", [ORG])
        const requested = receipts.filter((r: any) => r.event_action === "leave.requested")
        assert.ok(requested.some((r: any) => r.person_id === employeePerson), "employee notified of own request")
        assert.ok(requested.some((r: any) => r.person_id === OWNER), "protected owner notified of request")
        // Verify the receipt schema, not serialized IDs: random person/dedup keys
        // can contain arbitrary digits and must not trigger a payload assertion.
        // HR receipts are intentionally limited to routing/read metadata; the
        // canonical audit payload remains in the HR audit table.
        const receiptColumns = await tx.unsafe(
          "select column_name from information_schema.columns where table_schema=current_schema() and table_name='da_hr_notification_receipt' order by ordinal_position",
        )
        assert.deepEqual(
          receiptColumns.map((column: any) => column.column_name),
          ["id", "organization_id", "person_id", "hr_audit_event_id", "event_action", "dedup_key", "read_at", "created_at", "updated_at", "deleted_at"],
          "HR notification receipts contain routing/read metadata only, never copied audit payload or amount/quantity fields",
        )
        // Personal bell: employee sees the HR notice in org workspace and can mark it read.
        const bell = new PersonalNotifications(securitySql(acc.context.transactionManager))
        const listed: any = await bell.list(memberToken, 0, ORG)
        const notice = listed.notifications.find((n: any) => n.title === "İzin talebiniz alındı")
        assert.ok(notice, "employee bell lists HR leave.requested notice")
        await bell.read(memberToken, notice.id, ORG)
        const readRow = (await tx.unsafe("select read_at from da_hr_notification_receipt where id=$1", [notice.id]))[0]
        assert.ok(readRow.read_at, "HR receipt marked read in HR-owned table")
        // Once the synthetic failure trigger is removed, the same daily_digest
        // preference queues the later approval notification normally.
        await hr.service.decideLeave(ORG, req.id, "approve", null, ownerAdapter, hr.context)
        const digest = await tx.unsafe(
          "select category,event_action,summary_key from da_notification_digest_queue where person_id=$1 and event_action='leave.approved'", [employeePerson])
        assert.equal(digest.length, 1)
        assert.equal(digest[0].category, "organization_membership")
        // Expiry warnings: dedup across repeated daily runs.
        const validTo = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
        await hr.service.createDocument(ORG, emp.id,
          { title: "REM06 Sertifika", valid_from: "2026-01-01", valid_to: validTo }, ownerAdapter, hr.context)
        const first: any = await hr.service.queueDocumentExpiryNotifications(new Date(), hr.context)
        assert.ok(first.queued >= 1, "first expiry run queues warnings")
        const second: any = await hr.service.queueDocumentExpiryNotifications(new Date(), hr.context)
        assert.equal(second.queued, 0, "second expiry run is fully deduped")

        // Real PG16 keyset boundary: 501 documents share one validity instant,
        // so page 2 must resume by (valid_to,id), not by date alone. Seed the
        // disposable DB directly to isolate the scheduled read/receipt path;
        // authorization, recipient resolution and every INSERT stay production
        // SQL inside this transaction.
        const expiryInstant = new Date(Date.now() + 10 * 86400000).toISOString()
        const expiryDay = expiryInstant.slice(0, 10)
        await tx.unsafe(
          `insert into da_hr_document
             (id, organization_id, employee_id, employment_period_id, category, title,
              valid_from, valid_to, status, current_version_number,
              created_by_person_id, updated_by_person_id)
           select 'dahdc_rem06_page_' || lpad(n::text, 4, '0'),
                  $1, $2, null, 'certificate', 'REM06 page ' || n,
                  clock_timestamp(), $3::timestamptz, 'active', 0, $4, $4
             from generate_series(1,501) as n`,
          [ORG, emp.id, expiryInstant, OWNER],
        )
        const paged: any = await hr.service.queueDocumentExpiryNotifications(new Date(), hr.context)
        assert.equal(paged.queued, 1002,
          "501 documents × linked employee + protected Owner proves both keyset pages and exact INSERT RETURNING counts")
        const pageReceipts = await tx.unsafe(
          `select count(*)::int as total,
                  count(distinct dedup_key)::int as unique_keys,
                  count(distinct split_part(dedup_key, ':', 2))::int as documents,
                  count(distinct person_id)::int as recipients,
                  array_agg(distinct split_part(dedup_key, ':', 3)) as expiry_days
             from da_hr_notification_receipt
            where organization_id=$1 and dedup_key like 'expiry:dahdc_rem06_page_%'`,
          [ORG],
        )
        assert.equal(pageReceipts[0].total, 1002)
        assert.equal(pageReceipts[0].unique_keys, 1002)
        assert.equal(pageReceipts[0].documents, 501)
        assert.equal(pageReceipts[0].recipients, 2)
        assert.deepEqual(pageReceipts[0].expiry_days, [expiryDay],
          "Date-valued timestamptz must produce an ISO YYYY-MM-DD dedup day")
        const expiryDigests = await tx.unsafe(
          `select count(*)::int as total, count(distinct audit_event_id)::int as unique_events
             from da_notification_digest_queue
            where person_id=$1 and event_action='document.expiring'
              and audit_event_id like 'expiry:dahdc_rem06_page_%'`,
          [employeePerson],
        )
        assert.equal(expiryDigests[0].total, 501,
          "daily_digest preference queues one synthetic expiry digest per document")
        assert.equal(expiryDigests[0].unique_events, 501,
          "synthetic expiry dedup identity is stable and unique per document/recipient")
        const pagedAgain: any = await hr.service.queueDocumentExpiryNotifications(new Date(), hr.context)
        assert.equal(pagedAgain.queued, 0, "all 501 × 2 expiry receipts are deduped on the second run")
      })
    })

    process.stdout.write(`PASS all ${count} real PG16 HR-E2E checks\n`)
  } finally {
    await db.close()
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
