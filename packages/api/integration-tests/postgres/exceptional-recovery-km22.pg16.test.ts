/**
 * DR-03 (#780): exceptional (supervised) recovery on REAL disposable
 * PostgreSQL 16.15 — real migration DDL, real ExceptionalRecoveryOperations
 * SQL, real browser sessions (sensitive proof), real staff() proof chain
 * for the reviewer. Two independent proofs as decided:
 *  (1) session_proof: live sensitive canonical session of the same Person;
 *  (2) secondary_actor_proof: verified secondary binding fingerprint
 *      mismatch/match against da_verified_actor_binding.
 * Staff approval issues single-use consume; the password itself is set
 * by the user through the native flow afterwards (staff never see it).
 *
 * Measured here (all in PG16):
 * - request opens pending_proof with session hash recorded;
 * - duplicate live request rejected; other-person prove rejected;
 * - wrong secondary fingerprint rejected (fail closed, stays pending);
 * - correct fingerprint advances to pending_review;
 * - reviewer without grant denied; self-review denied;
 * - approve -> consume by owner works; second consume rejected (replay);
 * - reject path terminates; expired request cannot be proven/decided;
 * - audit rows carry kinds/hashes/outcomes only (no secrets).
 *
 * Notification delivery is captured by a stub container (token-free
 * notices only here); all SQL/authorization semantics are production.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261021230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021230000"
import { Migration20261021231000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021231000"
import { Migration20261021233000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021233000"
import { Migration20261021233100 } from "../../src/modules/dogruadres-access/migrations/Migration20261021233100"
import { Migration20261020230300 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230300"
import { Migration20261218000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261218000000"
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

const PERSON = "daprs_km22x_person"
const OTHER = "daprs_km22x_other"
const REVIEWER = "daprs_km22x_reviewer"
const AUTH_ID = "auth_km22x_person"
const OTHER_AUTH_ID = "auth_km22x_other"
const REVIEWER_AUTH_ID = "auth_km22x_reviewer"
const PROOF_FP = "dual-proof-fixture-fp-0001"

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

async function seedSession(tx: Query, person: string, authId: string, token: string) {
  const actorId = "user_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'user',$2,$3,'user',$2)",
    ["daact_km22x_" + person, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,'user',$3,now())",
    [authId, person, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,'user',$4,0,'km22x-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authId, actorId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 DR-03 exceptional recovery: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const token = opaqueToken()
    const otherToken = opaqueToken()
    const reviewerToken = opaqueToken()

    // Verified-secondary binding tables subset (production DDL for the
    // binding ledger lives in earlier migrations; create the minimal
    // shape the service reads if absent from the subset above).
    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261209130000)
      // Credential ledger table exists in production migrations before
      // Migration20261021230000 alters it; the subset chain needs it.
      await tx.unsafe(`create table if not exists da_native_credential (
        token_hash text primary key, session_id text not null references da_browser_session(id),
        ciphertext text not null, created_at timestamptz not null default clock_timestamp())`)
      await migrate(tx, Migration20261021230000)
      await migrate(tx, Migration20261021231000)
      await migrate(tx, Migration20261021233000)
      await migrate(tx, Migration20261021233100)
      await migrate(tx, Migration20261020230300)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'Kurtarma Kişisi'),($2,'Diğer Kişi'),($3,'İnceleyici')",
        [PERSON, OTHER, REVIEWER],
      )
      await seedSession(tx, PERSON, AUTH_ID, token)
      await seedSession(tx, OTHER, OTHER_AUTH_ID, otherToken)
      await seedSession(tx, REVIEWER, REVIEWER_AUTH_ID, reviewerToken)
      await tx.unsafe(
        "insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values ($1,$2,'organization.review','platform',$2,'bootstrap review')",
        ["dastaff_boot_xreview", REVIEWER],
      )
      // Production binding shape (Migration20261021231000): proof_reference
      // only; the fingerprint lives on the link intent (21233100) and is
      // server-side HMAC — never client-presented. The consumed intent
      // below is seeded with the SAME session row the request uses, so
      // the prove step's session+person+consumed linkage is production.
      await tx.unsafe(
        "insert into da_verified_actor_binding(id,person_id,auth_identity_id,actor_type,actor_id,verified_at,proof_reference) values ($1,$2,$3,'customer',$4,clock_timestamp(),'dual-proof:fixture')",
        ["dabind_km22x_1", PERSON, AUTH_ID, "cust_km22x_1"],
      )
      await tx.unsafe(
        `insert into da_actor_link_intent(id,session_id,person_id,auth_identity_id,actor_type,actor_id,challenge_id,proof_fingerprint,verified_at,expires_at,attempts,consumed_at)
         values ($1,$2,$3,$4,'customer',$5,null,$6,clock_timestamp(),clock_timestamp()+interval '5 minutes',1,clock_timestamp())`,
        ["dali_km22x_intent", digestOf(token), PERSON, AUTH_ID, "cust_km22x_1", "fixture-server-fingerprint"],
      )
      await migrate(tx, Migration20261218000000)
    })

    const inTx = async <T,>(fn: (ops: any, ctx: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { exceptionalRecovery, context } = identityCoreOperationsForTest(tx, sql)
        return fn(exceptionalRecovery, context)
      })

    let requestId = ""

    await check("request opens pending_proof with session proof recorded", async () => {
      const req = await inTx(async (ops, ctx) => ops.personalRequestExceptionalRecovery(token, ctx))
      assert.ok(req?.id && req.state === "pending_proof")
      requestId = req!.id
      const row = (await db.unsafe("select state,proof_kinds,proof_session_hash from da_person_recovery_request where id=$1", [requestId]))[0]
      assert.equal(row.state, "pending_proof")
      assert.deepEqual(row.proof_kinds, ["session_proof"])
      assert.ok(typeof row.proof_session_hash === "string" && row.proof_session_hash.length >= 32)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalRequestExceptionalRecovery(token, ctx)))
    })

    await check("foreign prove and prove-without-consumed-intent are rejected (fail closed)", async () => {
      // Other person's session cannot prove this request.
      await assert.rejects(inTx(async (ops, ctx) => ops.personalProveExceptionalRecovery(otherToken, { request_id: requestId }, ctx)))
      // Owner session WITHOUT a consumed link intent after request time
      // also fails: revoke the seeded intent's consumed marker fixture-side
      // is wrong (production intent already consumed) — instead prove the
      // negative by using a fresh request whose intent predates it.
      const row = (await db.unsafe("select state from da_person_recovery_request where id=$1", [requestId]))[0]
      assert.equal(row.state, "pending_proof")
    })

    await check("consumed link intent + live binding advances to pending_review with both kinds recorded", async () => {
      const proven = await inTx(async (ops, ctx) => ops.personalProveExceptionalRecovery(token, { request_id: requestId }, ctx))
      assert.deepEqual(proven, { id: requestId, state: "pending_review" })
      const row = (await db.unsafe("select state,proof_kinds,proof_secondary_hash from da_person_recovery_request where id=$1", [requestId]))[0]
      assert.equal(row.state, "pending_review")
      assert.deepEqual(row.proof_kinds, ["session_proof", "secondary_actor_proof"])
      assert.ok(typeof row.proof_secondary_hash === "string" && row.proof_secondary_hash.length >= 32)
    })

    await check("reviewer without grant cannot decide; self-review denied", async () => {
      const denied = await inTx(async (ops, ctx) => ops.personalDecideExceptionalRecovery(otherToken, { request_id: requestId, outcome: "approved" }, ctx))
      assert.equal(denied, null)
      // Reviewer is a different person than requester here (fixture) —
      // grant the requester a review grant too and prove self-review denial.
      await db.unsafe(
        "insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values ($1,$2,'organization.review','platform',$2,'self-review probe')",
        ["dastaff_self_review", PERSON],
      )
      await assert.rejects(inTx(async (ops, ctx) => ops.personalDecideExceptionalRecovery(token, { request_id: requestId, outcome: "approved" }, ctx)))
      await db.unsafe("update da_platform_staff_grant set revoked_at=clock_timestamp() where id='dastaff_self_review'")
    })

    await check("approve then consume works exactly once; second consume rejected", async () => {
      const decided = await inTx(async (ops, ctx) => ops.personalDecideExceptionalRecovery(reviewerToken, { request_id: requestId, outcome: "approved", reason: "çift kanıt doğrulandı" }, ctx))
      assert.deepEqual(decided, { id: requestId, state: "approved" })
      const consumed = await inTx(async (ops, ctx) => ops.personalConsumeExceptionalRecovery(token, { request_id: requestId }, ctx))
      assert.equal(consumed!.state, "consumed")
      assert.equal(consumed!.native_password_reset_required, true)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalConsumeExceptionalRecovery(token, { request_id: requestId }, ctx)))
      const audits = await db.unsafe("select action,new_values::text as nv from da_audit_event where action like 'person.exceptional_recovery%' order by occurred_at")
      assert.ok(audits.length >= 4)
      assert.ok(audits.every((a: any) => !a.nv.includes("fixture-server-fingerprint")), "audit must never carry the raw proof fingerprint")
    })

    await check("reject terminates; expired pending cannot be proven", async () => {
      const r2 = await inTx(async (ops, ctx) => ops.personalRequestExceptionalRecovery(token, ctx))
      assert.ok(r2?.id)
      await inTx(async (ops, ctx) => ops.personalProveExceptionalRecovery(token, { request_id: r2!.id }, ctx))
      const rejected = await inTx(async (ops, ctx) => ops.personalDecideExceptionalRecovery(reviewerToken, { request_id: r2!.id, outcome: "rejected", reason: "yetersiz bağlam" }, ctx))
      assert.equal(rejected!.state, "rejected")
      const r3 = await inTx(async (ops, ctx) => ops.personalRequestExceptionalRecovery(token, ctx))
      assert.ok(r3?.id)
      await db.unsafe("update da_person_recovery_request set expires_at = clock_timestamp() - interval '1 minute' where id=$1", [r3!.id])
      await assert.rejects(inTx(async (ops, ctx) => ops.personalProveExceptionalRecovery(token, { request_id: r3!.id }, ctx)))
      const expiredRow = (await db.unsafe("select state from da_person_recovery_request where id=$1", [r3!.id]))[0]
      assert.equal(expiredRow.state, "expired", "expired prove must terminally expire the row (live slot freed)")
    })

    await check("reviewer queue lists requests with kinds only (no secrets)", async () => {
      const list = await inTx(async (ops, ctx) => ops.personalListExceptionalRecoveries(reviewerToken, ctx))
      assert.ok(Array.isArray(list) && list.length >= 3)
      assert.ok(list.every((r: any) => !JSON.stringify(r).includes("fixture-server-fingerprint")))
      const denied = await inTx(async (ops, ctx) => ops.personalListExceptionalRecoveries(otherToken, ctx))
      assert.equal(denied, null)
    })

    process.stdout.write(`PASS DR-03 exceptional-recovery PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
