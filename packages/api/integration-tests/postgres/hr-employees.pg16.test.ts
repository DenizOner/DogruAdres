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
 *   the whole close back, self-service denied after exit.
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
import HrModuleService from "../../src/modules/dogruadres-hr/service"
import { Migration20261213120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213120000"
import { Migration20261213130000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213130000"
import { Migration20261213140000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213140000"
import { Migration20261214120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261214120000"
import { resolveHrTargetMembership } from "../../src/modules/dogruadres-access/commerce/hr/hr-permission"
import { securitySql } from "../../src/modules/dogruadres-access/sessions/identity-session"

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
}
const HR_PREFIXES: Record<string, string> = {
  HrEmployees: "dahem", HrEmploymentPeriods: "dahep", HrDepartments: "dahed",
  HrTitles: "dahet", HrCompensations: "dahcp", HrLeaveTypes: "dahlt",
  HrLeaveRequests: "dahlr", HrLeaveBalanceEntries: "dahlb", HrDocuments: "dahdc",
  HrDocumentVersions: "dahdv", HrAuditEvents: "dahae", HrAuditOutboxes: "dahao",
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

    process.stdout.write(`PASS all ${count} real PG16 HR-E2E checks\n`)
  } finally {
    await db.close()
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
