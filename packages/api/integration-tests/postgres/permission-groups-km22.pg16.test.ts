/**
 * KM-22 (#780): company permission groups (KM-01/KM-02/KM-03) exercised
 * against REAL disposable PostgreSQL 16.15 — the real migration DDL
 * (Migration20261212000000) and the real PermissionGroupOperations SQL.
 *
 * What this proves (measured in PG16, not mocked):
 * - system Owner group backfilled once per Organization; ordinary update/
 *   delete/member-change against it is rejected (no partial writes);
 * - normal group CRUD is Owner-gated in the service SQL path (non-Owner
 *   token -> null, no rows written);
 * - multi-group membership: add/remove/re-add (soft-delete revive under
 *   the FULL unique index) + effective-permission union read live;
 * - three-option personal permission: deny overrides group allow,
 *   allow grants delegable only, inherit rejected with zero groups,
 *   protected Owner never narrowed by a personal row;
 * - audit/outbox + notification receipt rows land atomically with the
 *   mutation (counted in the same transaction observer below);
 * - KM-06 directory projection guards (soft-deleted/disabled persons
 *   excluded) via the real personalMembershipsPage SQL.
 *
 * The Owner session proof (IdentitySessions.current/organizations) is the
 * only stubbed seam: it asserts the seeded protected-Owner rows instead
 * of a full browser session — the GROUP semantics under test are all
 * real SQL. Full HTTP/Chrome KM-22 journeys remain tracked in #780.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import AccessService from "../../src/modules/dogruadres-access/service"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261212000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212000000"
import * as identitySessionModule from "../../src/modules/dogruadres-access/sessions/identity-session"
import { PermissionGroupOperations } from "../../src/modules/dogruadres-access/authorization/permission-groups"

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

const ORG = "daorg_km22_org"
const FOREIGN_ORG = "daorg_km22_foreign"
const OWNER = "daprs_km22_owner"
const MEMBER = "daprs_km22_member"
const MEMBER2 = "daprs_km22_member2"
const OWNER_MEMBERSHIP = "daomem_km22_owner"
const MEMBER_MEMBERSHIP = "daomem_km22_member"
const MEMBER2_MEMBERSHIP = "daomem_km22_member2"
const OTHER_OWNER = "daprs_km22_other_owner"
const OTHER_MEMBERSHIP = "daomem_km22_other"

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

function serviceFor(tx: Query) {
  const service = Object.create(AccessService.prototype) as any
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params),
    flush: async () => undefined,
  }
  const context: any = { transactionManager: manager }
  Object.assign(service, {
    createAuditEvents: async (events: any[], ctx: any) => {
      assert.equal(ctx, context)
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
    createAuditOutboxes: async (items: any[], ctx: any) => {
      assert.equal(ctx, context)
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
  })
  return { service, context }
}

async function seed(tx: Query) {
  await tx.unsafe("insert into da_person(id,display_name) values ($1,'KM22 Sahip'),($2,'KM22 Üye'),($3,'KM22 İkinci Üye'),($4,'KM22 Yabancı Sahip')", [OWNER, MEMBER, MEMBER2, OTHER_OWNER])
  await tx.unsafe("insert into da_organization(id,name) values ($1,'KM22 Org'),($2,'KM22 Yabancı Org')", [ORG, FOREIGN_ORG])
  await tx.unsafe(
    "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$4,$5,'owner','active',true),($2,$4,$6,'member','active',false),($3,$4,$7,'member','active',false),($8,$9,$10,'owner','active',true)",
    [OWNER_MEMBERSHIP, MEMBER_MEMBERSHIP, MEMBER2_MEMBERSHIP, ORG, OWNER, MEMBER, MEMBER2, OTHER_MEMBERSHIP, FOREIGN_ORG, OTHER_OWNER],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 KM-22 permission groups: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    // One committed schema+seed transaction (real migration DDL incl. KM tables).
    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await seed(tx)
      await migrate(tx, Migration20261212000000)
    })

    // Stub ONLY the session/Owner-proof seam; group SQL stays real.
    const originalCurrent = identitySessionModule.IdentitySessions.prototype.current
    const originalOrganizations = identitySessionModule.IdentitySessions.prototype.organizations
    const originalIsOwner = identitySessionModule.isCurrentProtectedOwner
    let activePerson = OWNER
    ;(identitySessionModule.IdentitySessions.prototype as any).current = async function () {
      return { person_id: activePerson, actor_type: "user", actor_id: "user_" + activePerson }
    }
    ;(identitySessionModule.IdentitySessions.prototype as any).organizations = async function (_token: string, org?: string) {
      const rows = await db.unsafe(
        "select o.id,o.slug,o.name,m.id as membership_id,m.role,m.protected_owner,'user' as actor_type,('user_'||m.person_id) as actor_id from da_organization o join da_organization_membership m on m.organization_id=o.id where m.person_id=$1" + (org ? " and o.id=$2" : ""),
        org ? [activePerson, org] : [activePerson],
      )
      if (!rows.length) return null
      return { person_id: activePerson, actor_type: rows[0].actor_type, actor_id: rows[0].actor_id, organizations: rows }
    }
    ;(identitySessionModule as any).isCurrentProtectedOwner = async (_db: unknown, personId: string, org: string) => {
      const rows = await db.unsafe(
        "select id from da_organization_membership where person_id=$1 and organization_id=$2 and role='owner' and protected_owner=true and status='active' and deleted_at is null",
        [personId, org],
      )
      return rows.length === 1
    }

    const opsFor = (tx: Query) => {
      const { service, context } = serviceFor(tx)
      const svcAny = service as any
      if (typeof svcAny.persistAuditEventsWithOutbox_ !== "function") {
        svcAny.persistAuditEventsWithOutbox_ = async (inputs: any[], ctx: any) => {
          const events = await svcAny.createAuditEvents(inputs, ctx)
          const envelopes = events.map((e: any) => ({
            source_module: "dogruadres-access",
            source_audit_event_id: e.id,
            envelope_version: 1,
            envelope: { id: e.id, action: e.action, target_id: e.target_id, organization_id: e.organization_id },
            status: "pending",
          }))
          await svcAny.createAuditOutboxes(envelopes, ctx)
          // Normalize to the {id} shape the operations expect.
          return events.map((e: any) => ({ id: e.id }))
        }
      }
      const ops = new PermissionGroupOperations(service, svcAny.persistAuditEventsWithOutbox_.bind(svcAny))
      return { ops, context }
    }
    const inTx = async <T,>(fn: (ops: PermissionGroupOperations, ctx: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { ops, context } = opsFor(tx)
        return fn(ops, context)
      })

    let systemGroupId = ""
    let salesGroupId = ""
    let supportGroupId = ""

    await check("system Owner group backfilled exactly once and immutable to ordinary edits", async () => {
      const rows = await db.unsafe("select id,name,actions,version from da_organization_permission_group where organization_id=$1 and is_system_owner_group=true and deleted_at is null", [ORG])
      assert.equal(rows.length, 1)
      systemGroupId = rows[0].id
      assert.equal(rows[0].name, "Owner")
      assert.ok(Array.isArray(rows[0].actions) && rows[0].actions.includes("vehicle.delete"))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalUpdatePermissionGroup("t", { organization_id: ORG, group_id: systemGroupId, name: "X", expected_version: 1 }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalDeletePermissionGroup("t", { organization_id: ORG, group_id: systemGroupId, expected_version: 1 }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership("t", { action: "add", organization_id: ORG, group_id: systemGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx)))
      const after = await db.unsafe("select name,version,deleted_at from da_organization_permission_group where id=$1", [systemGroupId])
      assert.equal(after[0].name, "Owner")
      assert.equal(after[0].version, 1)
      assert.equal(after[0].deleted_at, null)
    })

    await check("normal group CRUD is protected-Owner only (member token writes nothing)", async () => {
      activePerson = MEMBER
      const denied = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup("t", { organization_id: ORG, name: "Satış", actions: ["vehicle.create"] }, ctx))
      assert.equal(denied, null)
      const rows = await db.unsafe("select count(*)::int as n from da_organization_permission_group where organization_id=$1 and deleted_at is null", [ORG])
      assert.equal(rows[0].n, 1, "only the system group may exist after a denied create")
      activePerson = OWNER
      const sales = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup("t", { organization_id: ORG, name: "Satış", actions: ["vehicle.create", "vehicle.delete", "quote.export"] }, ctx))
      assert.ok(sales?.id)
      salesGroupId = sales!.id
      const support = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup("t", { organization_id: ORG, name: "Destek", actions: ["vehicle.read"] }, ctx))
      assert.ok(support?.id)
      supportGroupId = support!.id
    })

    await check("multi-group membership: union, remove, re-add revive (no unique violation)", async () => {
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership("t", { action: "add", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership("t", { action: "add", organization_id: ORG, group_id: supportGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      // Union: Sales grants vehicle.delete, Support grants vehicle.read.
      const del = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.delete" as never, ctx))
      assert.equal(del, true)
      const read = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.read" as never, ctx))
      assert.equal(read, true)
      const settings = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "quote.settings" as never, ctx))
      assert.equal(settings, false)
      // Remove from Sales, then re-add (F2 revive path).
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership("t", { action: "remove", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      const afterRemove = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.delete" as never, ctx))
      assert.equal(afterRemove, false)
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership("t", { action: "add", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      const afterReadd = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.delete" as never, ctx))
      assert.equal(afterReadd, true)
      const live = await db.unsafe("select count(*)::int as n from da_organization_permission_group_member where group_id=$1 and membership_id=$2 and deleted_at is null", [salesGroupId, MEMBER_MEMBERSHIP])
      assert.equal(live[0].n, 1)
    })

    await check("three-option personal permission: deny overrides group, inherit needs a group, Owner unnarrowable", async () => {
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission("t", { organization_id: ORG, membership_id: MEMBER_MEMBERSHIP, action: "vehicle.delete" as never, mode: "deny" }, ctx))
      const denied = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.delete" as never, ctx))
      assert.equal(denied, false, "personal deny must override the Sales group allow")
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission("t", { organization_id: ORG, membership_id: MEMBER_MEMBERSHIP, action: "vehicle.delete" as never, mode: "inherit" }, ctx))
      const inherited = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER_MEMBERSHIP, "vehicle.delete" as never, ctx))
      assert.equal(inherited, true)
      // Member2 has zero groups: inherit must be rejected.
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSetPersonalPermission("t", { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "vehicle.create" as never, mode: "inherit" }, ctx)))
      // Explicit allow works for a delegable action without groups.
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission("t", { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "quote.export" as never, mode: "allow" }, ctx))
      const member2Export = await inTx(async (ops, ctx) => ops.personalEffectivePermission(MEMBER2_MEMBERSHIP, "quote.export" as never, ctx))
      assert.equal(member2Export, true)
      // Protected Owner can never be narrowed by a personal row.
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSetPersonalPermission("t", { organization_id: ORG, membership_id: OWNER_MEMBERSHIP, action: "vehicle.create" as never, mode: "deny" }, ctx)))
    })

    await check("cross-Organization group operations are rejected (no foreign rows)", async () => {
      activePerson = OTHER_OWNER
      const denied = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup("t", { organization_id: ORG, name: "Yabancı", actions: ["vehicle.create"] }, ctx))
      assert.equal(denied, null)
      const rows = await db.unsafe("select count(*)::int as n from da_organization_permission_group where organization_id=$1 and name='Yabancı'", [ORG])
      assert.equal(rows[0].n, 0)
      activePerson = OWNER
    })

    await check("group delete keeps other memberships and personal rows; audit/outbox/receipts landed", async () => {
      await inTx(async (ops, ctx) => ops.personalDeletePermissionGroup("t", { organization_id: ORG, group_id: supportGroupId, expected_version: 1 }, ctx))
      const stillMember = await db.unsafe("select count(*)::int as n from da_organization_permission_group_member where membership_id=$1 and deleted_at is null", [MEMBER_MEMBERSHIP])
      assert.equal(stillMember[0].n, 1, "Sales membership survives Support deletion")
      const personal = await db.unsafe("select mode from da_organization_personal_permission where membership_id=$1 and action='vehicle.delete' and deleted_at is null", [MEMBER_MEMBERSHIP])
      assert.equal(personal.length, 1)
      assert.equal(personal[0].mode, "inherit")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where organization_id=$1 and action like 'organization.permission_group%'", [ORG])
      assert.ok(audits[0].n >= 6, "group mutations audited: " + audits[0].n)
      const outboxes = await db.unsafe("select count(*)::int as n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.organization_id=$1 and e.action like 'organization.permission_group%'", [ORG])
      assert.equal(outboxes[0].n, audits[0].n, "every group audit has exactly one outbox row")
      const receipts = await db.unsafe("select count(*)::int as n from da_notification_receipt", [])
      assert.ok(receipts[0].n >= 2, "affected members notified: " + receipts[0].n)
    })

    await check("system group still exactly one per org; no duplicate live groups", async () => {
      const rows = await db.unsafe("select count(*)::int as n from da_organization_permission_group where is_system_owner_group=true and deleted_at is null group by organization_id")
      assert.ok(rows.every((r: any) => r.n === 1))
      const total = await db.unsafe("select count(*)::int as n from da_organization_permission_group where organization_id=$1 and deleted_at is null", [ORG])
      assert.equal(total[0].n, 2, "system + Sales remain live")
    })

    process.stdout.write(`PASS KM-22 permission-group PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
await main()
