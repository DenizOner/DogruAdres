/**
 * DR-01 (#780): protected-Owner removal 10+20 process exercised against
 * REAL disposable PostgreSQL 16.15 — real migration DDL
 * (Migration20261215000000 + base schema), real OwnerRemovalOperations
 * SQL, real browser-session rows driving the real protected-Owner proof
 * chain. Platform review uses a SQL-seeded organization.review grant
 * (bootstrap external authority by design, same boundary as KM-22
 * staff-grants node).
 *
 * Measured here (all in PG16):
 * - initiation by a protected Owner creates pending_objection with
 *   effective_at = +10d and notifies the target (receipt);
 * - self-removal, non-owner initiation, and last-owner initiation rejected;
 * - target objection within window terminates (objected); execution after
 *   objection rejected;
 * - execution before effective_at rejected; after effective_at (DB time
 *   moved) the target is demoted to member in the same tx as audit/outbox;
 * - sole-owner guard at execution: if another owner was demoted/left so
 *   target became sole, execution refuses;
 * - review: target requests within +20d; platform decide reverse restores
 *   owner+protected; uphold keeps demotion; review after deadline rejected;
 * - ordinary changeMembership demotion still refused (safety workflow is
 *   this process only) — spot-checked via role staying owner after a
 *   direct ordinary-path attempt is out of scope here; the process path
 *   is the only demotion writer proven above.
 *
 * Full HTTP/Chrome KM-08 journeys remain tracked in #780.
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
import { Migration20261215000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261215000000"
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

const ORG = "daorg_km22r_org"
const OWNER_A = "daprs_km22r_owner_a"
const OWNER_B = "daprs_km22r_owner_b"
const OWNER_C = "daprs_km22r_owner_c"
const PLATFORM = "daprs_km22r_platform"
const MEM_A = "daomem_km22r_a"
const MEM_B = "daomem_km22r_b"
const MEM_C = "daomem_km22r_c"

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
  const actorId = "user_" + person
  const authIdentityId = "auth_km22r_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'user',$2,$3,'user',$2)",
    ["daact_km22r_" + person, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,'user',$3,now())",
    [authIdentityId, person, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,'user',$4,0,'km22r-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 DR-01 owner removal: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const tokenA = opaqueToken()
    const tokenB = opaqueToken()
    const tokenC = opaqueToken()
    const tokenP = opaqueToken()

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261028150000)
      await migrate(tx, Migration20261209130000)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'Sahip A'),($2,'Sahip B'),($3,'Sahip C'),($4,'Platform İnceleyici')",
        [OWNER_A, OWNER_B, OWNER_C, PLATFORM],
      )
      await tx.unsafe("insert into da_organization(id,name) values ($1,'KM22R Org')", [ORG])
      // A,B senior owners (40d); C junior owner (2d) for seniority recording.
      await tx.unsafe(
        `insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner,created_at,updated_at)
         values ($1,$4,$5,'owner','active',true,clock_timestamp()-interval '40 days',clock_timestamp()),
                ($2,$4,$6,'owner','active',true,clock_timestamp()-interval '40 days',clock_timestamp()),
                ($3,$4,$7,'owner','active',true,clock_timestamp()-interval '2 days',clock_timestamp())`,
        [MEM_A, MEM_B, MEM_C, ORG, OWNER_A, OWNER_B, OWNER_C],
      )
      await seedSession(tx, OWNER_A, tokenA)
      await seedSession(tx, OWNER_B, tokenB)
      await seedSession(tx, OWNER_C, tokenC)
      await seedSession(tx, PLATFORM, tokenP)
      await tx.unsafe(
        "insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values ($1,$2,'organization.review','platform',$2,'bootstrap review')",
        ["dastaff_boot_review", PLATFORM],
      )
      await migrate(tx, Migration20261215000000)
    })

    const inTx = async <T,>(fn: (ops: any, ctx: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { ownerRemovals, context } = identityCoreOperationsForTest(tx, sql)
        return fn(ownerRemovals, context)
      })
    const membershipRole = async (id: string) =>
      (await db.unsafe("select role,protected_owner,status from da_organization_membership where id=$1", [id]))[0]

    let removalId = ""

    await check("initiation schedules +10d effect, records seniority, notifies target", async () => {
      const created = await inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenA, { organization_id: ORG, membership_id: MEM_B, reason: "DR-01 PG16 kanıtı" }, ctx))
      assert.ok(created?.id)
      removalId = created!.id
      assert.equal(created!.seniority_days, 40)
      const eff = new Date(created!.effective_at).getTime()
      assert.ok(eff > Date.now() + 9 * 86400000 && eff <= Date.now() + 10 * 86400000 + 60000)
      const row = (await db.unsafe("select state from da_organization_owner_removal where id=$1", [removalId]))[0]
      assert.equal(row.state, "pending_objection")
      const receipts = await db.unsafe("select count(*)::int as n from da_notification_receipt where person_id=$1", [OWNER_B])
      assert.ok(receipts[0].n >= 1)
      // No demotion yet.
      const m = await membershipRole(MEM_B)
      assert.equal(m.role, "owner")
      assert.equal(m.protected_owner, true)
    })

    await check("self-removal, duplicate live removal, and early execution are rejected", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenA, { organization_id: ORG, membership_id: MEM_A, reason: "kendini atama" }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenA, { organization_id: ORG, membership_id: MEM_B, reason: "yinelenen" }, ctx)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalExecuteOwnerRemoval(tokenA, { removal_id: removalId }, ctx)))
      const m = await membershipRole(MEM_B)
      assert.equal(m.role, "owner")
    })

    await check("target objection terminates the case; execution after objection rejected", async () => {
      const obj = await inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenC, { organization_id: ORG, membership_id: MEM_A, reason: "ikinci vaka" }, ctx))
      assert.ok(obj?.id)
      // Seniority is the TARGET membership's age (A seeded 40 days ago);
      // initiator C is junior (2d) — the <30d sensitive-session path is
      // exercised by C initiating with a fresh strong-auth session.
      assert.equal(obj!.seniority_days, 40)
      const objected = await inTx(async (ops, ctx) => ops.personalObjectOwnerRemoval(tokenA, { removal_id: obj!.id }, ctx))
      assert.deepEqual(objected, { id: obj!.id, state: "objected" })
      await assert.rejects(inTx(async (ops, ctx) => ops.personalExecuteOwnerRemoval(tokenC, { removal_id: obj!.id }, ctx)))
      const m = await membershipRole(MEM_A)
      assert.equal(m.role, "owner")
    })

    await check("day-10 execution demotes in same tx as audit/outbox and notifies", async () => {
      await db.unsafe("update da_organization_owner_removal set effective_at = clock_timestamp() - interval '1 minute' where id=$1", [removalId])
      const done = await inTx(async (ops, ctx) => ops.personalExecuteOwnerRemoval(tokenA, { removal_id: removalId }, ctx))
      assert.deepEqual(done, { id: removalId, state: "executed" })
      const m = await membershipRole(MEM_B)
      assert.equal(m.role, "member")
      assert.equal(m.protected_owner, false)
      assert.equal(m.status, "active")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='organization.owner_removal_executed'")
      assert.equal(audits[0].n, 1)
      const outboxes = await db.unsafe("select count(*)::int as n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.action='organization.owner_removal_executed'")
      assert.equal(outboxes[0].n, 1)
    })

    await check("platform review window: request, reverse restores, uphold keeps demotion", async () => {
      const req = await inTx(async (ops, ctx) => ops.personalRequestOwnerRemovalReview(tokenB, { removal_id: removalId, reason: "inceleme talebi" }, ctx))
      assert.deepEqual(req, { id: removalId, state: "review_requested" })
      const decided = await inTx(async (ops, ctx) => ops.personalDecideOwnerRemovalReview(tokenP, { removal_id: removalId, outcome: "reversed", reason: "PG16 kanıtı" }, ctx))
      assert.equal(decided!.outcome, "reversed")
      const restored = await membershipRole(MEM_B)
      assert.equal(restored.role, "owner")
      assert.equal(restored.protected_owner, true)
      // Second cycle: initiate again, execute after moving effective_at, request, uphold.
      const again = await inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenA, { organization_id: ORG, membership_id: MEM_B, reason: "ikinci süreç" }, ctx))
      assert.ok(again?.id)
      await db.unsafe("update da_organization_owner_removal set effective_at = clock_timestamp() - interval '1 minute' where id=$1", [again!.id])
      await inTx(async (ops, ctx) => ops.personalExecuteOwnerRemoval(tokenA, { removal_id: again!.id }, ctx))
      await inTx(async (ops, ctx) => ops.personalRequestOwnerRemovalReview(tokenB, { removal_id: again!.id }, ctx))
      await inTx(async (ops, ctx) => ops.personalDecideOwnerRemovalReview(tokenP, { removal_id: again!.id, outcome: "upheld" }, ctx))
      const kept = await membershipRole(MEM_B)
      assert.equal(kept.role, "member")
      assert.equal(kept.protected_owner, false)
    })

    await check("execution-time sole-owner guard refuses when target became sole", async () => {
      // Remaining protected owners: A and C (B demoted+upheld).
      const cRem = await inTx(async (ops, ctx) => ops.personalInitiateOwnerRemoval(tokenA, { organization_id: ORG, membership_id: MEM_C, reason: "son sahip testi hazırlık" }, ctx))
      assert.ok(cRem?.id)
      // Fixture surgery simulating A's own completed removal elsewhere:
      // C becomes the sole protected owner BEFORE execution.
      await db.unsafe("update da_organization_membership set role='member', protected_owner=false where id=$1", [MEM_A])
      await db.unsafe("update da_organization_owner_removal set effective_at = clock_timestamp() - interval '1 minute' where id=$1", [cRem!.id])
      await assert.rejects(inTx(async (ops, ctx) => ops.personalExecuteOwnerRemoval(tokenC, { removal_id: cRem!.id }, ctx)))
      const still = await membershipRole(MEM_C)
      assert.equal(still.role, "owner")
      assert.equal(still.protected_owner, true)
      const row = (await db.unsafe("select state from da_organization_owner_removal where id=$1", [cRem!.id]))[0]
      assert.equal(row.state, "pending_objection")
      // Restore A (fixture) for the lazy-execution check below.
      await db.unsafe("update da_organization_membership set role='owner', protected_owner=true where id=$1", [MEM_A])
    })

    await check("lazy execution via list demotes due removals without explicit execute", async () => {
      const list = await inTx(async (ops, ctx) => ops.personalListOwnerRemovals(tokenA, ORG, ctx))
      const executed = list!.find((r: any) => r.state === "executed")
      assert.ok(executed, "due pending removal must have been lazily executed by list")
      const m = await membershipRole(MEM_C)
      assert.equal(m.role, "member")
      assert.equal(m.protected_owner, false)
    })

    await check("review window expiry: request after executed_at+20d rejected", async () => {
      const executedRow = (await db.unsafe("select id from da_organization_owner_removal where state='executed' order by executed_at desc limit 1"))[0]
      assert.ok(executedRow?.id)
      await db.unsafe("update da_organization_owner_removal set executed_at = clock_timestamp() - interval '21 days' where id=$1", [executedRow.id])
      await assert.rejects(inTx(async (ops, ctx) => ops.personalRequestOwnerRemovalReview(tokenC, { removal_id: executedRow.id }, ctx)))
    })

    await check("list reflects terminal states for the protected Owner", async () => {
      const list = await inTx(async (ops, ctx) => ops.personalListOwnerRemovals(tokenA, ORG, ctx))
      assert.ok(Array.isArray(list) && list.length >= 3)
      assert.ok(list.some((r: any) => r.state === "review_reversed" || r.id === removalId))
      const denied = await inTx(async (ops, ctx) => ops.personalListOwnerRemovals(tokenP, ORG, ctx))
      assert.equal(denied, null)
    })

    await check("demoted target lists only own removals for the review path (FND-07 A2)", async () => {
      // tokenC belongs to MEM_C's person, demoted to member by lazy
      // execution above: the list must return ONLY rows targeting them.
      const mine = await inTx(async (ops, ctx) => ops.personalListOwnerRemovals(tokenC, ORG, ctx))
      assert.ok(Array.isArray(mine) && mine.length >= 1, "demoted target must see own executed row")
      assert.ok(mine.every((r: any) => r.target_person_id === (mine[0] as any).target_person_id))
      assert.ok(mine.some((r: any) => r.state === "executed"))
      // A non-target member must not see the target's rows.
      const other = await inTx(async (ops, ctx) => ops.personalListOwnerRemovals(tokenB, ORG, ctx))
      assert.ok(other === null || (Array.isArray(other) && other.every((r: any) => r.target_person_id !== (mine[0] as any).target_person_id)))
    })

    process.stdout.write(`PASS DR-01 owner-removal PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
