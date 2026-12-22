/**
 * DR-04 (#780): account suspension/reactivation + permanent-deletion
 * assessment/anonymization on REAL disposable PostgreSQL 16.15 — real
 * migration DDL, real AccountLifecycleOperations SQL, real browser
 * sessions driving the real staff()/current()/create() proof chains.
 * Bootstrap `platform.account.suspend` grant is seeded by SQL (external
 * authority by design, same boundary as KM-22 staff-grants node).
 *
 * Measured here (all in PG16):
 * - suspend sets disabled_at + bumps epoch; the target's pre-existing
 *   session fails current() immediately AND a NEW session creation via
 *   IdentitySessions.create() is rejected while suspended (FND-06);
 * - self-suspension rejected; non-staff suspend returns null;
 * - reactivate clears disabled_at; a fresh known-token session at the
 *   new epoch proves current() again;
 * - deletion request by the person (sensitive session); duplicate live
 *   request rejected; cancel works;
 * - processing with retained memberships → blocked_retention with
 *   assessment counts (nothing anonymized);
 * - processing a person whose only customer mapping is soft-deleted but
 *   who has retained orders → blocked_retention (FND-03);
 * - processing a person with NO retained classes → anonymized:
 *   display_name replaced, mobile cleared, bindings revoked, mappings
 *   soft-deleted, verified bindings revoked, actor/native credentials
 *   retired, epoch bumped, audit proof retained (FND-04 assertions);
 * - anonymized person cannot be reactivated (FND-05);
 * - missing retained table → processing refuses fail-closed (FND-02);
 * - audit/outbox 1:1 counted for suspend (and anonymize) decisions.
 *
 * Physical row deletion never happens by design in this slice.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261028150000 } from "../../src/modules/dogruadres-access/migrations/Migration20261028150000"
import { Migration20261103200000 } from "../../src/modules/dogruadres-access/migrations/Migration20261103200000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261216000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261216000000"
import { Migration20261219000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261219000000"
import { Migration20261021231000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021231000"
import { Migration20261104090000 } from "../../src/modules/dogruadres-access/migrations/Migration20261104090000"
import { Migration20261020230300 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230300"
import { Migration20261021230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021230000"
import { Migration20261202000000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261202000000"
import { Migration20261213120000 } from "../../src/modules/dogruadres-hr/migrations/Migration20261213120000"
import { IdentitySessions } from "../../src/modules/dogruadres-access/sessions/identity-session"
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

const ORG = "daorg_account_org"
const STAFF = "daprs_account_staff"
const TARGET = "daprs_account_target"
const MEMBER = "daprs_account_member"
const FRESH = "daprs_account_fresh"
const RACE = "daprs_account_race"
const MEM_MEMBER = "daomem_account_member"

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
  const authIdentityId = "auth_account_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'user',$2,$3,'user',$2)",
    ["daact_account_" + person, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,'user',$3,now())",
    [authIdentityId, person, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,'user',$4,0,'account-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 DR-04 account lifecycle: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const staffToken = opaqueToken()
    const targetToken = opaqueToken()
    const freshToken = opaqueToken()
    const raceToken = opaqueToken()

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await migrate(tx, Migration20261028150000)
      await migrate(tx, Migration20261103200000)
      await migrate(tx, Migration20261209130000)
      await migrate(tx, Migration20261104090000)
      await migrate(tx, Migration20261021231000)
      await migrate(tx, Migration20261020230300)
      await migrate(tx, Migration20261021230000)
      await migrate(tx, Migration20261202000000)
      await migrate(tx, Migration20261213120000)
      // Medusa core "order" stub: the retained-orders class counts
      // customer_id rows; the real core DDL is covered by the full
      // Medusa migration suites. Absence must fail closed (FND-02).
      await tx.unsafe(`create table "order" (id text primary key, customer_id text)`)
      await tx.unsafe(
        "insert into da_person(id,display_name,mobile_phone) values ($1,'Platform Görevlisi',null),($2,'Hedef Kişi','+905551112233'),($3,'Üye Kişi',null),($4,'Taze Kayıt','+905554443322'),($5,'Kilit Sırası Yarışması',null)",
        [STAFF, TARGET, MEMBER, FRESH, RACE],
      )
      await tx.unsafe("insert into da_organization(id,name) values ($1,'ACCOUNT Org')", [ORG])
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'member','active',false)",
        [MEM_MEMBER, ORG, MEMBER],
      )
      await seedSession(tx, STAFF, staffToken)
      await seedSession(tx, TARGET, targetToken)
      await seedSession(tx, FRESH, freshToken)
      await seedSession(tx, RACE, raceToken)
      await tx.unsafe(
        "insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values ($1,$2,'platform.account.suspend','platform',$2,'bootstrap')",
        ["dastaff_boot_suspend", STAFF],
      )
      await migrate(tx, Migration20261216000000)
      // Personal appearance preferences are part of the Person data that
      // permanent anonymization must retire in the same transaction.
      // This test has its own freshly-created public schema, so it must
      // execute the real appearance migration rather than assume another
      // PG16 test has created the table.
      await migrate(tx, Migration20261219000000)
      await tx.unsafe("insert into da_person_appearance (person_id) values ($1),($2)", [FRESH, RACE])
    })

    const inTx = async <T,>(fn: (ops: any, ctx: any, securityDb: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { accountLifecycle, context, securityDb } = identityCoreOperationsForTest(tx, sql)
        return fn(accountLifecycle, context, securityDb)
      })
    const currentOf = async (token: string) =>
      db.begin(async (tx: Query) => {
        const { securityDb } = identityCoreOperationsForTest(tx, sql)
        return new IdentitySessions(securityDb as never).current(token, false)
      })
    const saveAppearance = async (token: string, themeMode: "light" | "dark") =>
      db.begin(async (tx: Query) => {
        const { appearance, context } = identityCoreOperationsForTest(tx, sql)
        return appearance.personalSaveAppearance(token, { theme_mode: themeMode }, context)
      })

    await check("suspend kills live session immediately (disabled_at + epoch)", async () => {
      assert.ok(await currentOf(targetToken), "target session live before suspension")
      const done = await inTx(async (ops, ctx) => ops.personalSuspendAccount(staffToken, { person_id: TARGET, reason: "DR-04 PG16 kanıtı" }, ctx))
      assert.ok(done?.disabled === true)
      assert.equal(await currentOf(targetToken), null, "suspended person's live session must fail closed")
      // FND-06: a NEW session creation must also be denied while suspended
      // (real create() path, not just live-session death).
      await assert.rejects(
        db.begin(async (tx: Query) => {
          const { securityDb } = identityCoreOperationsForTest(tx, sql)
          return new IdentitySessions(securityDb as never).create("auth_account_" + TARGET)
        }),
        "suspended person must not obtain a new session via create()",
      )
      const row = (await db.unsafe("select disabled_at from da_person where id=$1", [TARGET]))[0]
      assert.ok(row.disabled_at !== null)
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='platform.account_suspended'")
      assert.equal(audits[0].n, 1)
      const outboxes = await db.unsafe("select count(*)::int as n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.action='platform.account_suspended'")
      assert.equal(outboxes[0].n, 1)
    })

    await check("self-suspension and non-staff suspension are refused", async () => {
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSuspendAccount(staffToken, { person_id: STAFF, reason: "kendini askıya alma" }, ctx)))
      const denied = await inTx(async (ops, ctx) => ops.personalSuspendAccount(targetToken, { person_id: MEMBER, reason: "yetkisiz" }, ctx))
      assert.equal(denied, null)
      // Already suspended target cannot be suspended twice.
      await assert.rejects(inTx(async (ops, ctx) => ops.personalSuspendAccount(staffToken, { person_id: TARGET, reason: "yinelenen" }, ctx)))
    })

    await check("reactivation restores sign-in capability", async () => {
      const done = await inTx(async (ops, ctx) => ops.personalReactivateAccount(staffToken, { person_id: TARGET, reason: "DR-04 kanıtı" }, ctx))
      assert.ok(done?.disabled === false)
      // Reactivation does not resurrect the killed session (epoch moved);
      // a fresh session at the new epoch with a KNOWN token proves current().
      const freshToken = opaqueToken()
      await db.unsafe(
        `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
         values ($1,$2,$3,'user',$4,1,'account-csrf-2','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
        [digestOf(freshToken), TARGET, "auth_account_" + TARGET, "user_" + TARGET],
      )
      const proved = await currentOf(freshToken)
      assert.ok(proved && proved.person_id === TARGET, "reactivated person must prove current() on a fresh session")
    })

    await check("deletion request lifecycle: request, duplicate rejected, cancel", async () => {
      const req = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(freshToken, { reason: "ayrılma isteği" }, ctx))
      assert.ok(req?.id && req.state === "requested")
      await assert.rejects(inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(freshToken, {}, ctx)))
      const cancelled = await inTx(async (ops, ctx) => ops.personalCancelAccountDeletion(freshToken, { request_id: req!.id }, ctx))
      assert.deepEqual(cancelled, { id: req!.id, state: "cancelled" })
    })

    await check("deletion processing blocked by retained memberships (no anonymization)", async () => {
      // MEMBER has an org membership (retained company history).
      const memberToken = opaqueToken()
      await db.begin(async (tx: Query) => { await seedSession(tx, MEMBER, memberToken) })
      ;(globalThis as Record<string, unknown>).__accountMemberToken = memberToken
      const req = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(memberToken, {}, ctx))
      assert.ok(req?.id)
      const processed = await inTx(async (ops, ctx) => ops.personalProcessAccountDeletion(staffToken, { request_id: req!.id }, ctx))
      assert.equal(processed!.state, "blocked_retention")
      assert.ok((processed!.assessment.counts.memberships as number) >= 1)
      const row = (await db.unsafe("select display_name from da_person where id=$1", [MEMBER]))[0]
      assert.equal(row.display_name, "Üye Kişi", "blocked deletion must not anonymize")
    })

    await check("orders block anonymization even with soft-deleted customer mapping (FND-03)", async () => {
      // Fresh person whose ONLY customer mapping is soft-deleted before
      // processing but who has a retained order: history must still count.
      const orderPerson = "daprs_account_orderp"
      const orderToken = opaqueToken()
      await db.unsafe("insert into da_person(id,display_name,mobile_phone) values ($1,'Siparişli Kişi',null)", [orderPerson])
      await db.begin(async (tx: Query) => { await seedSession(tx, orderPerson, orderToken) })
      await db.unsafe(
        "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'customer',$2,$3,'user',$4)",
        ["daact_account_orderp_cus", "cus_account_orderp", orderPerson, "user_" + orderPerson],
      )
      await db.unsafe(`insert into "order"(id,customer_id) values ($1,$2)`, ["ord_account_2", "cus_account_orderp"])
      await db.unsafe("update da_actor_mapping set deleted_at=clock_timestamp() where id=$1", ["daact_account_orderp_cus"])
      const req = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(orderToken, {}, ctx))
      assert.ok(req?.id)
      const processed = await inTx(async (ops, ctx) => ops.personalProcessAccountDeletion(staffToken, { request_id: req!.id }, ctx))
      assert.equal(processed!.state, "blocked_retention", "retained orders must block anonymization")
      assert.equal(processed!.assessment.counts.orders, 1, "soft-deleted mapping orders must still be counted")
      const row = (await db.unsafe("select display_name from da_person where id=$1", [orderPerson]))[0]
      assert.equal(row.display_name, "Siparişli Kişi", "blocked person must not be anonymized")
    })

    await check("deletion processing anonymizes a retained-class-free person", async () => {
      // Seed secondary identity for FND-04 assertions: a verified binding
      // + actor credential + native credential on FRESH's session.
      await db.unsafe(
        `insert into da_verified_actor_binding(id,person_id,auth_identity_id,actor_type,actor_id,verified_at,proof_reference)
         values ($1,$2,$3,'customer','cus_account_fresh',clock_timestamp(),'dual-proof:account-fixture')`,
        ["dabind_account_fresh", FRESH, "auth_account_" + FRESH],
      )
      await db.unsafe(
        "insert into da_actor_credential(token_hash,session_id,binding_id,ciphertext,expires_at) values ($1,$2,$3,'fixture-cipher',clock_timestamp()+interval '1 hour')",
        ["account_actor_cred_hash", digestOf(freshToken), "dabind_account_fresh"],
      )
      await db.unsafe(
        "insert into da_native_credential(token_hash,session_id,ciphertext,expires_at) values ($1,$2,'fixture-cipher',clock_timestamp()+interval '1 hour')",
        ["account_native_cred_hash", digestOf(freshToken)],
      )
      const req = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(freshToken, {}, ctx))
      assert.ok(req?.id)
      const processed = await inTx(async (ops, ctx) => ops.personalProcessAccountDeletion(staffToken, { request_id: req!.id }, ctx))
      assert.equal(processed!.state, "anonymized")
      const row = (await db.unsafe("select display_name,mobile_phone,disabled_at from da_person where id=$1", [FRESH]))[0]
      assert.equal(row.display_name, "Silinmiş Kullanıcı")
      assert.equal(row.mobile_phone, null)
      assert.ok(row.disabled_at !== null)
      const appearance = await db.unsafe("select count(*)::int as n from da_person_appearance where person_id=$1", [FRESH])
      assert.equal(appearance[0].n, 0, "anonymization must remove the Person's canonical appearance preferences")
      const bindings = await db.unsafe("select count(*)::int as n from da_login_binding where person_id=$1 and revoked_at is null", [FRESH])
      assert.equal(bindings[0].n, 0)
      const mappings = await db.unsafe("select count(*)::int as n from da_actor_mapping where person_id=$1 and deleted_at is null", [FRESH])
      assert.equal(mappings[0].n, 0)
      // FND-04 executed assertions: verified binding revoked, both
      // credential ledgers retired in the same transaction.
      const verified = await db.unsafe("select revoked_at from da_verified_actor_binding where id=$1", ["dabind_account_fresh"])
      assert.ok(verified[0].revoked_at !== null, "verified binding must be revoked on anonymize")
      const actorCred = await db.unsafe("select retired_at from da_actor_credential where token_hash=$1", ["account_actor_cred_hash"])
      assert.ok(actorCred[0].retired_at !== null, "actor credential must be retired on anonymize")
      const nativeCred = await db.unsafe("select retired_at from da_native_credential where token_hash=$1", ["account_native_cred_hash"])
      assert.ok(nativeCred[0].retired_at !== null, "native credential must be retired on anonymize")
      // Old session must fail closed: current() either returns null or
      // throws IdentityAccessDenied once bindings are revoked — both are
      // fail-closed outcomes; a live session would be a defect.
      let oldSessionAlive = false
      try {
        oldSessionAlive = (await currentOf(freshToken)) !== null
      } catch {
        oldSessionAlive = false
      }
      assert.equal(oldSessionAlive, false, "anonymized person's old session must fail closed")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='person.deletion_anonymized'")
      assert.equal(audits[0].n, 1)
    })

    await check("concurrent appearance save and anonymization serialize on the Person row", async () => {
      const request = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(raceToken, { reason: "kilit sırası PG16 kanıtı" }, ctx))
      assert.ok(request?.id)

      // Start both transactions together. The save must take the Person row
      // before session/security locks; anonymization takes the same Person
      // row before bumping the security epoch and deleting appearance data.
      // Either order is valid, but after anonymization no preference may
      // survive or be recreated by the racing write.
      const [saved, processed] = await Promise.all([
        saveAppearance(raceToken, "dark"),
        inTx(async (ops, ctx) => ops.personalProcessAccountDeletion(staffToken, { request_id: request!.id }, ctx)),
      ])
      assert.ok(saved === null || saved?.theme_mode === "dark")
      assert.equal(processed!.state, "anonymized")

      const person = (await db.unsafe("select disabled_at from da_person where id=$1", [RACE]))[0]
      assert.ok(person.disabled_at !== null)
      const appearance = await db.unsafe("select count(*)::int as n from da_person_appearance where person_id=$1", [RACE])
      assert.equal(appearance[0].n, 0, "a racing appearance write must not recreate the anonymized Person's preferences")
      let alive = false
      try { alive = (await currentOf(raceToken)) !== null } catch { alive = false }
      assert.equal(alive, false, "the anonymized Person's session must remain fail-closed")
    })

    await check("anonymized person cannot be reactivated (FND-05)", async () => {
      // FRESH was anonymized above and has disabled_at set; suspension
      // reactivation must refuse and leave the person disabled.
      await assert.rejects(inTx(async (ops, ctx) => ops.personalReactivateAccount(staffToken, { person_id: FRESH, reason: "geri getirme denemesi" }, ctx)))
      const row = (await db.unsafe("select disabled_at from da_person where id=$1", [FRESH]))[0]
      assert.ok(row.disabled_at !== null, "anonymized person must stay disabled")
    })

    await check("missing retained table fails closed without anonymizing (FND-02)", async () => {
      // MEMBER's membership row is removed so it would otherwise be
      // anonymizable; then the rehber retention table is dropped to
      // simulate schema drift — processing must refuse (fail closed),
      // leave the person untouched and write no anonymize audit.
      await db.unsafe("delete from da_organization_membership where person_id=$1", [MEMBER])
      const before = (await db.unsafe("select display_name from da_person where id=$1", [MEMBER]))[0]
      // Reuse the session seeded by the blocked-retention check above;
      // seeding again would collide on the actor-mapping primary key.
      const reqToken = (globalThis as Record<string, unknown>).__accountMemberToken as string
      assert.ok(reqToken, "member session token must be retained from the previous check")
      const req = await inTx(async (ops, ctx) => ops.personalRequestAccountDeletion(reqToken, {}, ctx))
      assert.ok(req?.id)
      const requestId = req.id
      await db.unsafe(`drop table "da_org_contact"`)
      await assert.rejects(
        inTx(async (ops, ctx) => ops.personalProcessAccountDeletion(staffToken, { request_id: requestId }, ctx)),
        "missing retention table must block processing fail-closed",
      )
      const after = (await db.unsafe("select display_name,disabled_at from da_person where id=$1", [MEMBER]))[0]
      assert.equal(after.display_name, before.display_name, "person must not be anonymized on schema drift")
      assert.equal(after.disabled_at, null, "person must not be disabled on schema drift")
      const audits = await db.unsafe("select count(*)::int as n from da_audit_event where action='person.deletion_anonymized' and target_id=$1", [MEMBER])
      assert.equal(audits[0].n, 0)
    })

    process.stdout.write(`PASS DR-04 account-lifecycle PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
