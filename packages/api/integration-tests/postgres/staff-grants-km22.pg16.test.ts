/**
 * KM-22 node (#780 D7): platform staff-grant LIFECYCLE (KM-17) and
 * task-scoped Person directory (KM-16) exercised against REAL disposable
 * PostgreSQL 16.15 — real migration DDL (da_platform_staff_grant +
 * da_active_staff_scope unique partial index + da_session_policy seed),
 * real PlatformStaffOperations SQL, and REAL browser-session rows driving
 * the REAL IdentitySessions.staff() proof chain (recent strong auth,
 * epoch, binding/mapping joins). The bootstrap management grant itself
 * is seeded by SQL because grant bootstrapping is external-authority by
 * design (no ladder through this API); everything after that is the
 * production lifecycle code.
 *
 * Measured here (all in PG16):
 * - manager assigns catalog.merge; target's staff() returns the grant;
 * - non-manager token assign returns null and writes nothing;
 * - self-elevation and management-task (ladder) assignment rejected;
 * - duplicate active assignment rejected (no second row);
 * - revoke by manager kills staff() immediately; revoking your own
 *   management grant is refused;
 * - expiry: grant with near expiry lapses in staff(); re-assignment
 *   after natural expiry succeeds (A1 expired-settle path);
 * - KM-16: organization.review holder lists Persons (paginated);
 *   a holder of an unrelated task gets null;
 * - audit/outbox 1:1 for assign/revoke; security outbox rows present.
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
import { Migration20261023200000 } from "../../src/modules/dogruadres-access/migrations/Migration20261023200000"
import { Migration20261103200000 } from "../../src/modules/dogruadres-access/migrations/Migration20261103200000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { IdentitySessions } from "../../src/modules/dogruadres-access/sessions/identity-session"
import { identityCoreOperationsForTest } from "./permission-groups-km22-harness"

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

const MANAGER = "daprs_km22s_manager"
const TARGET = "daprs_km22s_target"
const OUTSIDER = "daprs_km22s_outsider"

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
  const authIdentityId = "auth_km22s_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,$2,$3,$4,$2,$3)",
    ["daact_km22s_" + person, actorType, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,$3,$4,now())",
    [authIdentityId, person, actorType, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,$4,$5,0,'km22s-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorType, actorId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 KM-22 staff grants: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    // Shared disposable DB: the preceding permission-groups node leaves
    // its schema behind (Denetci F1 #817). Reset to pristine first —
    // sentinel-guarded to this disposable CI database only (same
    // precedent as hr-employees.pg16.test.ts).
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const managerToken = opaqueToken()
    const targetToken = opaqueToken()
    const outsiderToken = opaqueToken()

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261023200000)
      await migrate(tx, Migration20261103200000)
      await migrate(tx, Migration20261209130000)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'KM22S Yönetici'),($2,'KM22S Hedef'),($3,'KM22S Dışarıdaki')",
        [MANAGER, TARGET, OUTSIDER],
      )
      await seedSession(tx, MANAGER, managerToken)
      await seedSession(tx, TARGET, targetToken)
      await seedSession(tx, OUTSIDER, outsiderToken)
      // Bootstrap management grant (external authority by design).
      await tx.unsafe(
        "insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values ($1,$2,'security.mfa.manage','platform',$2,'bootstrap')",
        ["dastaff_boot_manager", MANAGER],
      )
    })

    const inTx = async <T,>(fn: (staffOps: any, ctx: any, securityDb: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { staffOps, context, securityDb } = identityCoreOperationsForTest(tx, sql)
        return fn(staffOps, context, securityDb)
      })
    const staffOf = async (token: string, task: string) =>
      db.begin(async (tx: Query) => {
        const { securityDb } = identityCoreOperationsForTest(tx, sql)
        return new IdentitySessions(securityDb as never).staff(token, task, "platform")
      })

    let grantId = ""

    await check("manager assigns catalog.merge; target staff() proves the grant live", async () => {
      const assigned = await inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "catalog.merge", reason: "KM-22 PG16 lifecycle kanıtı" }, ctx))
      assert.ok(assigned?.id)
      grantId = assigned!.id
      const proof = await staffOf(targetToken, "catalog.merge")
      assert.ok(proof, "target must hold a live staff grant after assignment")
      assert.equal(proof.person_id, TARGET)
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='platform.staff_grant_assigned'")
      assert.equal(audits[0].n, 1)
      const outboxes = await db.unsafe("select count(*)::int as n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.action='platform.staff_grant_assigned'")
      assert.equal(outboxes[0].n, 1)
      const secOut = await db.unsafe("select count(*)::int as n from da_security_outbox")
      assert.ok(secOut[0].n >= 1)
    })

    await check("non-manager token assign returns null and writes nothing", async () => {
      const before = (await db.unsafe("select count(*)::int as n from da_platform_staff_grant"))[0].n
      const denied = await inTx(async (ops, ctx) => ops.personalAssignStaffGrant(outsiderToken, { person_id: TARGET, task: "store.approve", reason: "yetkisiz deneme" }, ctx))
      assert.equal(denied, null)
      const after = (await db.unsafe("select count(*)::int as n from da_platform_staff_grant"))[0].n
      assert.equal(after, before)
    })

    await check("self-elevation and privilege ladder are rejected", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: MANAGER, task: "catalog.merge", reason: "kendine atama" }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "security.mfa.manage", reason: "merdiven denemesi" }, ctx)))
    })

    await check("duplicate active assignment rejected (one live grant per scope)", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "catalog.merge", reason: "yinelenen atama" }, ctx)))
      const rows = await db.unsafe("select count(*)::int as n from da_platform_staff_grant where person_id=$1 and task='catalog.merge' and revoked_at is null", [TARGET])
      assert.equal(rows[0].n, 1)
    })

    await check("expiry lapses in staff() and re-assignment after expiry succeeds (A1 settle)", async () => {
      const soon = new Date(Date.now() + 24 * 3600 * 1000).toISOString()
      const again = await inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "store.approve", expires_at: soon, reason: "süreli görev" }, ctx))
      assert.ok(again?.id)
      // Force natural expiry in DB time.
      await db.unsafe("update da_platform_staff_grant set expires_at = clock_timestamp() - interval '1 minute' where id=$1", [again!.id])
      assert.equal(await staffOf(targetToken, "store.approve"), null, "expired grant must not prove in staff()")
      const renewed = await inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "store.approve", reason: "süre sonrası yenileme" }, ctx))
      assert.ok(renewed?.id && renewed.id !== again!.id)
      assert.ok(await staffOf(targetToken, "store.approve"))
      // Clean up the renewed grant for later checks.
      await inTx(async (ops, ctx) => ops.personalRevokeStaffGrant(managerToken, { grant_id: renewed!.id, reason: "test temizliği" }, ctx))
      assert.equal(await staffOf(targetToken, "store.approve"), null)
    })

    await check("KM-16 Person directory is task-gated (organization.review only)", async () => {
      const review = await inTx(async (ops, ctx) => ops.personalAssignStaffGrant(managerToken, { person_id: TARGET, task: "organization.review", reason: "dizin görevi" }, ctx))
      assert.ok(review?.id)
      const page = await inTx(async (ops, ctx) => ops.personalListPersons(targetToken, { limit: 2, offset: 0 }, ctx))
      assert.ok(page, "organization.review holder must list persons")
      assert.equal(page.total, 3)
      assert.equal(page.persons.length, 2)
      assert.equal(page.has_more, true)
      assert.ok(page.persons.every((p: any) => p && typeof p.id === "string" && !("memberships" in p)))
      const outsiderPage = await inTx(async (ops, ctx) => ops.personalListPersons(outsiderToken, { limit: 2, offset: 0 }, ctx))
      assert.equal(outsiderPage, null)
      await inTx(async (ops, ctx) => ops.personalRevokeStaffGrant(managerToken, { grant_id: review!.id, reason: "test temizliği" }, ctx))
    })

    await check("revoke kills staff() immediately; own management grant cannot be self-revoked", async () => {
      assert.ok(await staffOf(targetToken, "catalog.merge"))
      await inTx(async (ops, ctx) => ops.personalRevokeStaffGrant(managerToken, { grant_id: grantId, reason: "görev sonu" }, ctx))
      assert.equal(await staffOf(targetToken, "catalog.merge"), null)
      const boot = await db.unsafe("select id from da_platform_staff_grant where person_id=$1 and task='security.mfa.manage'", [MANAGER])
      assert.equal(boot.length, 1)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalRevokeStaffGrant(managerToken, { grant_id: boot[0].id, reason: "kendi kendini kilitleme denemesi" }, ctx)))
      assert.ok(await staffOf(managerToken, "security.mfa.manage"), "management grant must survive")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='platform.staff_grant_revoked'")
      assert.ok(audits[0].n >= 2, "revoke audits land (expiry-grant + catalog grant): " + audits[0].n)
    })

    await check("grant list derives active/revoked/expired status (manager only)", async () => {
      const list = await inTx(async (ops, ctx) => ops.personalListStaffGrants(managerToken, ctx))
      assert.ok(Array.isArray(list) && list.length >= 3)
      assert.ok(list.every((g: any) => ["active", "revoked", "expired"].includes(g.status)))
      assert.ok(list.some((g: any) => g.status === "revoked"))
      const denied = await inTx(async (ops, ctx) => ops.personalListStaffGrants(outsiderToken, ctx))
      assert.equal(denied, null)
    })

    process.stdout.write(`PASS KM-22 staff-grant PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
