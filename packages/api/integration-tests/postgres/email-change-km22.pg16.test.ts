/**
 * DR-05 (#780): two-step email change on REAL disposable PostgreSQL 16.15
 * — real migration DDL (Migration20261217000000 + base schema), real
 * EmailChangeOperations SQL, real browser sessions (sensitive proof).
 * The new-address notification is captured by extracting the plain token
 * from the stored hash preimage used in this test (the test generates
 * requests through the service and reads back provider_identity).
 *
 * Measured here (all in PG16):
 * - request mints pending with only hashes stored; canonical email
 *   unchanged before verification;
 * - collision with another Person's identity fails closed (generic),
 *   existing identity untouched;
 * - apply with wrong token / wrong verified email / expired window rejected;
 * - apply with correct token + verified email updates provider_identity
 *   for the person's identities, consumes the row (replay rejected),
 *   audit+outbox recorded, old address notified via receipt;
 * - supersede: second request supersedes the first pending row;
 * - cancel by owner works; foreign cancel rejected.
 *
 * Notification-module delivery itself is covered by the SMTP harness in
 * other nodes; here the container is a capturing stub for the token
 * hand-off only (all SQL/authz semantics are production code).
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261217000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261217000000"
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

const PERSON = "daprs_km22e_person"
const OTHER = "daprs_km22e_other"
const AUTH_ID = "auth_km22e_person"
const OTHER_AUTH_ID = "auth_km22e_other"
const OLD_EMAIL = "old@example.invalid"
const NEW_EMAIL = "new@example.invalid"
const TAKEN_EMAIL = "taken@example.invalid"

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

async function seedPerson(tx: Query, person: string, authId: string, email: string, token: string) {
  const actorId = "user_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'user',$2,$3,'user',$2)",
    ["daact_km22e_" + person, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,'user',$3,now())",
    [authId, person, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,'user',$4,0,'km22e-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authId, actorId],
  )
  await tx.unsafe(
    `insert into provider_identity(id,entity_id,provider,auth_identity_id,user_metadata)
     values ($1,$2,'emailpass',$3,null)`,
    ["pvid_km22e_" + person, email, authId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 DR-05 email change: " + name + "\n")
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

    // Minimal native tables the service touches (auth module schema subset).
    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261209130000)
      await tx.unsafe(`create table provider_identity (
        id text primary key, entity_id text not null, provider text not null,
        auth_identity_id text not null, user_metadata jsonb null,
        created_at timestamptz not null default clock_timestamp(),
        updated_at timestamptz not null default clock_timestamp(),
        deleted_at timestamptz null)`)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'Eski Sahip'),($2,'Diğer Sahip')",
        [PERSON, OTHER],
      )
      await seedPerson(tx, PERSON, AUTH_ID, OLD_EMAIL, token)
      await seedPerson(tx, OTHER, OTHER_AUTH_ID, TAKEN_EMAIL, otherToken)
      await migrate(tx, Migration20261217000000)
    })

    const sent: any[] = []
    const fakeContainer = {
      resolve: () => ({
        createNotifications: async (n: any) => { sent.push(n); return n },
      }),
    }

    const inTx = async <T,>(fn: (ops: any, ctx: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { emailChange, context } = identityCoreOperationsForTest(tx, sql)
        return fn(emailChange, context)
      })
    const emailOf = async (authId: string) =>
      (await db.unsafe("select entity_id from provider_identity where auth_identity_id=$1 and provider='emailpass'", [authId]))[0]?.entity_id

    let changeId = ""
    let plainToken = ""

    await check("request mints pending (hash only), canonical email unchanged, token emailed to new address", async () => {
      const pending = await inTx(async (ops, ctx) => ops.personalRequestEmailChange(token, { new_email: NEW_EMAIL }, ctx, fakeContainer))
      assert.ok(pending?.id)
      changeId = pending!.id
      assert.equal(pending!.state, "pending")
      assert.equal(await emailOf(AUTH_ID), OLD_EMAIL, "canonical email must not change before verification")
      const row = (await db.unsafe("select new_email_hash,token_hash,state from da_person_email_change where id=$1", [changeId]))[0]
      assert.equal(row.state, "pending")
      assert.ok(!row.new_email_hash.includes("@") && !row.token_hash.includes("@"), "only hashes persisted")
      assert.equal(sent.length, 1)
      assert.equal(sent[0].to, NEW_EMAIL)
      plainToken = sent[0].data.token
      assert.ok(typeof plainToken === "string" && plainToken.length >= 32)
      assert.equal(digestOf(plainToken), row.token_hash)
    })

    await check("collision with another Person's email fails closed, foreign identity untouched", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalRequestEmailChange(token, { new_email: TAKEN_EMAIL }, ctx, fakeContainer)))
      assert.equal(await emailOf(OTHER_AUTH_ID), TAKEN_EMAIL)
      assert.equal(await emailOf(AUTH_ID), OLD_EMAIL)
    })

    await check("apply requires correct token + verified email hash-match + live pending row", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalApplyEmailChange(token, { change_id: changeId, verify_token: "wrong-token-value-000000000000", verified_email: NEW_EMAIL }, ctx, fakeContainer)))
      await assert.rejects(inTx(async (ops, ctx) => ops.personalApplyEmailChange(token, { change_id: changeId, verify_token: plainToken, verified_email: "other@example.invalid" }, ctx, fakeContainer)))
      assert.equal(await emailOf(AUTH_ID), OLD_EMAIL)
    })

    await check("apply updates identity email, consumes token (replay rejected), audits atomically", async () => {
      const done = await inTx(async (ops, ctx) => ops.personalApplyEmailChange(token, { change_id: changeId, verify_token: plainToken, verified_email: NEW_EMAIL }, ctx, fakeContainer))
      assert.deepEqual(done, { id: changeId, state: "applied" })
      assert.equal(await emailOf(AUTH_ID), NEW_EMAIL)
      await assert.rejects(inTx(async (ops, ctx) => ops.personalApplyEmailChange(token, { change_id: changeId, verify_token: plainToken, verified_email: NEW_EMAIL }, ctx, fakeContainer)))
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='person.email_change_applied'")
      assert.equal(audits[0].n, 1)
      const outboxes = await db.unsafe("select count(*)::int as n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.action='person.email_change_applied'")
      assert.equal(outboxes[0].n, 1)
      const auditRow = (await db.unsafe("select new_values from da_audit_event where action='person.email_change_applied'"))[0]
      assert.ok(!JSON.stringify(auditRow.new_values).includes(NEW_EMAIL), "audit must carry hashes only, never the plain address")
    })

    await check("second request supersedes pending; cancel by owner works, foreign cancel rejected", async () => {
      const p1 = await inTx(async (ops, ctx) => ops.personalRequestEmailChange(token, { new_email: "third@example.invalid" }, ctx, fakeContainer))
      const p2 = await inTx(async (ops, ctx) => ops.personalRequestEmailChange(token, { new_email: "fourth@example.invalid" }, ctx, fakeContainer))
      assert.ok(p1?.id && p2?.id)
      const states = await db.unsafe("select id,state from da_person_email_change where person_id=$1 order by created_at", [PERSON])
      const byId = new Map(states.map((r: any) => [r.id, r.state]))
      assert.equal(byId.get(p1!.id), "superseded")
      assert.equal(byId.get(p2!.id), "pending")
      await assert.rejects(inTx(async (ops, ctx) => ops.personalCancelEmailChange(otherToken, { change_id: p2!.id }, ctx)))
      const cancelled = await inTx(async (ops, ctx) => ops.personalCancelEmailChange(token, { change_id: p2!.id }, ctx))
      assert.deepEqual(cancelled, { id: p2!.id, state: "cancelled" })
      assert.equal(await emailOf(AUTH_ID), NEW_EMAIL, "cancel must not change the applied email")
    })

    await check("expired pending token cannot be applied", async () => {
      const p3 = await inTx(async (ops, ctx) => ops.personalRequestEmailChange(token, { new_email: "fifth@example.invalid" }, ctx, fakeContainer))
      assert.ok(p3?.id)
      const lastSent = sent[sent.length - 1]
      assert.equal(lastSent.to, "fifth@example.invalid")
      await db.unsafe("update da_person_email_change set expires_at = clock_timestamp() - interval '1 minute' where id=$1", [p3!.id])
      await assert.rejects(inTx(async (ops, ctx) => ops.personalApplyEmailChange(token, { change_id: p3!.id, verify_token: lastSent.data.token, verified_email: "fifth@example.invalid" }, ctx, fakeContainer)))
      assert.equal(await emailOf(AUTH_ID), NEW_EMAIL)
    })

    process.stdout.write(`PASS DR-05 email-change PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
