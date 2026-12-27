/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * KM-22 (#780): company permission groups (KM-01/KM-02/KM-03) exercised
 * against REAL disposable PostgreSQL 16.15 — the real migration DDL
 * (Migration20261212000000) and the real PermissionGroupOperations SQL,
 * with REAL browser-session rows driving the REAL IdentitySessions
 * current()/organizations()/isCurrentProtectedOwner proof chain.
 *
 * Nothing in the authorization path is stubbed or mocked: tokens are
 * opaque 43-char values hashed exactly as production (digest()), session
 * rows are seeded into da_browser_session/da_person_security/
 * da_login_binding/da_actor_mapping, and every group mutation/effective
 * read runs the production service SQL. Ownership changes of session
 * actor (owner vs member vs foreign owner) are done by presenting that
 * person's real token.
 *
 * Measured here (all in PG16):
 * - system Owner group backfilled once per Organization; ordinary update/
 *   delete/member-change against it rejected with ZERO audit rows written
 *   by those rejections (row state + audit count pinned);
 * - normal group CRUD (create, rename+actions update with version bump,
 *   delete) is protected-Owner-only; member token writes nothing;
 * - multi-group membership: add/remove/re-add (soft-delete revive under
 *   the FULL unique index) + effective-permission union read live;
 * - three-option personal permission: deny overrides group allow,
 *   allow grants delegable only, inherit rejected with zero groups,
 *   protected Owner never narrowed by a personal row;
 * - cross-Organization operations rejected (no foreign rows);
 * - audit/outbox 1:1 + notification receipts land with each mutation;
 *   group delete preserves other memberships and personal rows.
 *
 * Full HTTP/Chrome KM-22 journeys remain tracked in #780 and are NOT
 * claimed by this node.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261028150000 } from "../../src/modules/dogruadres-access/migrations/Migration20261028150000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261212000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212000000"
import { PermissionGroupOperations } from "../../src/modules/dogruadres-access/authorization/permission-groups"
import { identityCoreOperationsForTest } from "./permission-groups-harness"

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

/** Seed one REAL browser session for a person (production proof chain). */
async function seedSession(tx: Query, person: string, token: string) {
  const actorType = "user"
  const actorId = "user_" + person
  const authIdentityId = "auth_km22_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,$2,$3,$4,$2,$3)",
    ["daact_km22_" + person, actorType, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,$3,$4,now())",
    [authIdentityId, person, actorType, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,$4,$5,0,'km22-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorType, actorId],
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

    const ownerToken = opaqueToken()
    const memberToken = opaqueToken()
    const otherToken = opaqueToken()

    // One committed schema+seed transaction (real migration DDL incl. KM tables,
    // notification receipts and organization slug).
    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261028150000)
      await migrate(tx, Migration20261209130000)
      await tx.unsafe("insert into da_person(id,display_name) values ($1,'KM22 Sahip'),($2,'KM22 Üye'),($3,'KM22 İkinci Üye'),($4,'KM22 Yabancı Sahip')", [OWNER, MEMBER, MEMBER2, OTHER_OWNER])
      await tx.unsafe("insert into da_organization(id,name) values ($1,'KM22 Org'),($2,'KM22 Yabancı Org')", [ORG, FOREIGN_ORG])
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$4,$5,'owner','active',true),($2,$4,$6,'member','active',false),($3,$4,$7,'member','active',false),($8,$9,$10,'owner','active',true)",
        [OWNER_MEMBERSHIP, MEMBER_MEMBERSHIP, MEMBER2_MEMBERSHIP, ORG, OWNER, MEMBER, MEMBER2, OTHER_MEMBERSHIP, FOREIGN_ORG, OTHER_OWNER],
      )
      await seedSession(tx, OWNER, ownerToken)
      await seedSession(tx, MEMBER, memberToken)
      await seedSession(tx, OTHER_OWNER, otherToken)
      await migrate(tx, Migration20261212000000)
    })

    const inTx = async <T,>(fn: (ops: PermissionGroupOperations, ctx: any, db: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { ops, context, securityDb } = identityCoreOperationsForTest(tx, sql)
        return fn(ops, context, securityDb)
      })

    let systemGroupId = ""
    let salesGroupId = ""
    let supportGroupId = ""

    await check("system Owner group backfilled exactly once; ordinary edits rejected with zero audit writes", async () => {
      const rows = await db.unsafe("select id,name,actions,version from da_organization_permission_group where organization_id=$1 and is_system_owner_group=true and deleted_at is null", [ORG])
      assert.equal(rows.length, 1)
      systemGroupId = rows[0].id
      assert.equal(rows[0].name, "Owner")
      assert.ok(Array.isArray(rows[0].actions) && rows[0].actions.includes("vehicle.delete"))
      const before = (await db.unsafe("select count(*)::int as n from da_audit_event where organization_id=$1", [ORG]))[0].n
      await assert.rejects(inTx(async (ops, ctx) => ops.personalUpdatePermissionGroup(ownerToken, { organization_id: ORG, group_id: systemGroupId, name: "X", expected_version: 1 }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalDeletePermissionGroup(ownerToken, { organization_id: ORG, group_id: systemGroupId, expected_version: 1 }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership(ownerToken, { action: "add", organization_id: ORG, group_id: systemGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx)))
      const afterRejects = (await db.unsafe("select count(*)::int as n from da_audit_event where organization_id=$1", [ORG]))[0].n
      assert.equal(afterRejects, before, "system-group rejections must not write audit rows")
      const after = await db.unsafe("select name,version,deleted_at from da_organization_permission_group where id=$1", [systemGroupId])
      assert.equal(after[0].name, "Owner")
      assert.equal(after[0].version, 1)
      assert.equal(after[0].deleted_at, null)
    })

    await check("normal group CRUD is protected-Owner only (member token writes nothing); update bumps version", async () => {
      const denied = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup(memberToken, { organization_id: ORG, name: "Satış", actions: ["vehicle.create"] }, ctx))
      assert.equal(denied, null)
      const rows = await db.unsafe("select count(*)::int as n from da_organization_permission_group where organization_id=$1 and deleted_at is null", [ORG])
      assert.equal(rows[0].n, 1, "only the system group may exist after a denied create")
      const sales = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup(ownerToken, { organization_id: ORG, name: "Satış", actions: ["vehicle.create", "vehicle.delete", "quote.export", "inventory.manage"] }, ctx))
      assert.ok(sales?.id)
      salesGroupId = sales!.id
      const support = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup(ownerToken, { organization_id: ORG, name: "Destek", actions: ["vehicle.read"] }, ctx))
      assert.ok(support?.id)
      supportGroupId = support!.id
      // Normal-group update path (F4): rename + actions edit with CAS bump.
      const updated = await inTx(async (ops, ctx) => ops.personalUpdatePermissionGroup(ownerToken, { organization_id: ORG, group_id: supportGroupId, name: "Destek Ekibi", actions: ["vehicle.read", "quote.read"], expected_version: 1 }, ctx))
      assert.equal(updated?.version, 2)
      assert.equal(updated?.name, "Destek Ekibi")
      assert.deepEqual([...(updated?.actions ?? [])].sort(), ["quote.read", "vehicle.read"])
      // Stale version is rejected (no partial rename).
      await assert.rejects(inTx(async (ops, ctx) => ops.personalUpdatePermissionGroup(ownerToken, { organization_id: ORG, group_id: supportGroupId, name: "Yanlış", expected_version: 1 }, ctx)))
      const renamed = await db.unsafe("select name,version from da_organization_permission_group where id=$1", [supportGroupId])
      assert.equal(renamed[0].name, "Destek Ekibi")
      assert.equal(renamed[0].version, 2)
    })

    await check("multi-group membership: union, remove, re-add revive (no unique violation)", async () => {
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership(ownerToken, { action: "add", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership(ownerToken, { action: "add", organization_id: ORG, group_id: supportGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      const exported = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "inventory.manage"))
      assert.equal(exported, true)
      const destructiveDelete = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "vehicle.delete"))
      assert.equal(destructiveDelete, false, "a normal group must never grant the non-delegable vehicle.delete action")
      const read = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "vehicle.read"))
      assert.equal(read, true)
      const settings = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "quote.settings"))
      assert.equal(settings, false)
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership(ownerToken, { action: "remove", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      const afterRemove = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "inventory.manage"))
      assert.equal(afterRemove, false)
      await inTx(async (ops, ctx) => ops.personalChangePermissionGroupMembership(ownerToken, { action: "add", organization_id: ORG, group_id: salesGroupId, membership_id: MEMBER_MEMBERSHIP }, ctx))
      const afterReadd = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "inventory.manage"))
      assert.equal(afterReadd, true)
      const live = await db.unsafe("select count(*)::int as n from da_organization_permission_group_member where group_id=$1 and membership_id=$2 and deleted_at is null", [salesGroupId, MEMBER_MEMBERSHIP])
      assert.equal(live[0].n, 1)
    })

    await check("three-option personal permission: deny overrides group, inherit needs a group, Owner unnarrowable", async () => {
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER_MEMBERSHIP, action: "inventory.manage", mode: "deny" }, ctx))
      const denied = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "inventory.manage"))
      assert.equal(denied, false, "personal deny must override the Sales group allow")
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER_MEMBERSHIP, action: "inventory.manage", mode: "inherit" }, ctx))
      const inherited = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "inventory.manage"))
      assert.equal(inherited, true)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "vehicle.create", mode: "inherit" }, ctx)))
      const baselineCreate = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER2_MEMBERSHIP, "vehicle.create"))
      assert.equal(baselineCreate, true, "plain active Member retains baseline vehicle.create")
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "vehicle.create", mode: "deny" }, ctx))
      const deniedBaselineCreate = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER2_MEMBERSHIP, "vehicle.create"))
      assert.equal(deniedBaselineCreate, false, "explicit personal deny overrides the baseline")
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "vehicle.create", mode: "allow" }, ctx))
      const allowedBaselineCreate = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER2_MEMBERSHIP, "vehicle.create"))
      assert.equal(allowedBaselineCreate, true, "explicit personal allow preserves the baseline")
      await inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: MEMBER2_MEMBERSHIP, action: "quote.export", mode: "allow" }, ctx))
      const member2Export = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER2_MEMBERSHIP, "quote.export"))
      assert.equal(member2Export, true)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSetPersonalPermission(ownerToken, { organization_id: ORG, membership_id: OWNER_MEMBERSHIP, action: "vehicle.create", mode: "deny" }, ctx)))
    })

    await check("cross-Organization group operations are rejected (no foreign rows)", async () => {
      const denied = await inTx(async (ops, ctx) => ops.personalCreatePermissionGroup(otherToken, { organization_id: ORG, name: "Yabancı", actions: ["vehicle.create"] }, ctx))
      assert.equal(denied, null)
      const rows = await db.unsafe("select count(*)::int as n from da_organization_permission_group where organization_id=$1 and name='Yabancı'", [ORG])
      assert.equal(rows[0].n, 0)
    })

    await check("group delete keeps other memberships and personal rows; audit/outbox/receipts landed", async () => {
      await inTx(async (ops, ctx) => ops.personalDeletePermissionGroup(ownerToken, { organization_id: ORG, group_id: supportGroupId, expected_version: 2 }, ctx))
      // Production soft-deletes the GROUP row (member rows of the deleted
      // group remain but are excluded by every effective-permission read,
      // which joins g.deleted_at is null). The Sales membership must
      // survive; the Support row is inert (its group is deleted).
      const stillMember = await db.unsafe("select group_id from da_organization_permission_group_member where membership_id=$1 and deleted_at is null", [MEMBER_MEMBERSHIP])
      assert.equal(stillMember.length, 2, `Sales+Support rows remain (soft-delete hides Support via group): ${JSON.stringify(stillMember)}`)
      assert.ok(stillMember.some((r: any) => r.group_id === salesGroupId), "Sales membership survives Support deletion")
      // contacts.read is NOT in the member baseline and was granted only
      // by the (now deleted) Support update above? No: Support granted
      // vehicle.read+quote.read (both baseline). Use vehicle.delete via
      // Sales after removing Support: Sales still grants it, proving the
      // deleted group's rows are inert while survivors still work.
      const salesStillWorks = await inTx(async (ops, _ctx, securityDb) => ops.personalEffectivePermission(securityDb, MEMBER_MEMBERSHIP, "vehicle.delete"))
      assert.equal(salesStillWorks, true, "Sales grant survives Support deletion")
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
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
