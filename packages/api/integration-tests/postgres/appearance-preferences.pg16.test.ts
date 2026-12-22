/**
 * Canonical appearance preferences on REAL disposable
 * PostgreSQL 16.15 — real migration DDL (Migration20261219000000),
 * real AppearancePreferencesOperations SQL, real browser sessions.
 * Server row is authoritative; defaults apply before first save;
 * values are per-Person (never Organization authority).
 *
 * Measured here (all in PG16):
 * - defaults returned before any save (tr/TRY/TR/system);
 * - save ar persists and version bumps on update;
 * - second session (different device token) reads the same saved values;
 * - unknown/invalid inputs normalize to safe defaults (never stored raw);
 * - another Person's row is fully isolated.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261219000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261219000000"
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

const PERSON = "daprs_appearance_person"
const OTHER = "daprs_appearance_other"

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
  const authId = "auth_appearance_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,'user',$2,$3,'user',$2)",
    ["daact_appearance_" + person, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,'user',$3,now())",
    [authId, person, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,'user',$4,0,'appearance-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authId, actorId],
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 appearance preferences: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

    const token = opaqueToken()
    const token2 = opaqueToken()
    const otherToken = opaqueToken()
    const otherToken2 = opaqueToken()

    await db.begin(async (tx: Query) => {
      await migrate(tx, Migration20261017135550)
      await migrate(tx, Migration20261017150237)
      await migrate(tx, Migration20261018000000)
      await migrate(tx, Migration20261020230000)
      await migrate(tx, Migration20261025120000)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'Tercih Kişisi'),($2,'Diğer Kişi')",
        [PERSON, OTHER],
      )
      await seedSession(tx, PERSON, token)
      // Second-device session: same Person, second browser-session row
      // only (bindings/mappings are seeded once by seedSession above).
      await tx.unsafe(
        `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
         values ($1,$2,$3,'user',$4,0,'appearance-csrf-2','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
        [digestOf(token2), PERSON, "auth_appearance_" + PERSON, "user_" + PERSON],
      )
      await seedSession(tx, OTHER, otherToken)
      // A second independent browser session for OTHER models two devices
      // issuing their first partial preference saves concurrently.
      await tx.unsafe(
        `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
         values ($1,$2,$3,'user',$4,0,'appearance-other-csrf-2','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
        [digestOf(otherToken2), OTHER, "auth_appearance_" + OTHER, "user_" + OTHER],
      )
      await migrate(tx, Migration20261219000000)
    })

    await check("migration matches snapshot indexes and Person foreign-key update action", async () => {
      const indexes = await db.unsafe("select indexname,indexdef from pg_indexes where schemaname='public' and tablename='da_person_appearance' order by indexname")
      assert.deepEqual(indexes.map((row: any) => row.indexname).sort(), [
        "IDX_da_person_appearance_deleted_at",
        "IDX_da_person_appearance_person_id",
        "da_person_appearance_pkey",
      ].sort())
      assert.ok(String(indexes.find((row: any) => row.indexname === "IDX_da_person_appearance_deleted_at").indexdef).toLowerCase().includes("deleted_at is null"))
      assert.ok(String(indexes.find((row: any) => row.indexname === "IDX_da_person_appearance_person_id").indexdef).toLowerCase().includes("create unique index"))
      const foreignKeys = await db.unsafe("select conname,confupdtype,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='da_person_appearance'::regclass and contype='f'")
      assert.equal(foreignKeys.length, 1)
      assert.equal(foreignKeys[0].confupdtype, "c")
      assert.ok(String(foreignKeys[0].definition).toLowerCase().includes("on update cascade"))
    })

    const inTx = async <T,>(fn: (ops: any, ctx: any) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => {
        const { appearance, context } = identityCoreOperationsForTest(tx, sql)
        return fn(appearance, context)
      })

    await check("defaults before first save (tr/TRY/TR/system)", async () => {
      const prefs = await inTx(async (ops, ctx) => ops.personalAppearance(token, ctx))
      assert.deepEqual(prefs, { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "system" })
    })

    await check("first partial save creates canonical defaults and is visible to a second device", async () => {
      const saved = await inTx(async (ops, ctx) => ops.personalSaveAppearance(token, { theme_mode: "dark" }, ctx))
      assert.deepEqual(saved, { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "dark" })
      const reread = await inTx(async (ops, ctx) => ops.personalAppearance(token2, ctx))
      assert.deepEqual(reread, saved, "server row must be authoritative across sessions")
      const row = (await db.unsafe("select version from da_person_appearance where person_id=$1", [PERSON]))[0]
      assert.equal(Number(row.version), 1)
    })

    await check("concurrent partial updates to different fields are both preserved", async () => {
      let ready = 0
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      const concurrent = <T,>(fn: (ops: any, ctx: any) => Promise<T>) => db.begin(async (tx: Query) => {
        const { appearance, context } = identityCoreOperationsForTest(tx, sql)
        ready += 1
        if (ready === 2) release()
        await gate
        return fn(appearance, context)
      })
      const [themeWrite, currencyWrite] = await Promise.all([
        concurrent((ops, ctx) => ops.personalSaveAppearance(token, { theme_mode: "light" }, ctx)),
        concurrent((ops, ctx) => ops.personalSaveAppearance(token2, { display_currency: "EUR" }, ctx)),
      ])
      assert.equal(themeWrite!.theme_mode, "light")
      assert.equal(currencyWrite!.display_currency, "EUR")
      const final = await inTx(async (ops, ctx) => ops.personalAppearance(token, ctx))
      assert.deepEqual(final, { ui_locale: "tr", display_currency: "EUR", navigation_country: "TR", theme_mode: "light" })
      const row = (await db.unsafe("select version from da_person_appearance where person_id=$1", [PERSON]))[0]
      assert.equal(Number(row.version), 3, "both distinct field updates must increment the canonical version")
    })

    await check("concurrent first saves create one row and preserve both supplied fields", async () => {
      let ready = 0
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      const concurrent = <T,>(fn: (ops: any, ctx: any) => Promise<T>) => db.begin(async (tx: Query) => {
        const { appearance, context } = identityCoreOperationsForTest(tx, sql)
        ready += 1
        if (ready === 2) release()
        await gate
        return fn(appearance, context)
      })
      await Promise.all([
        concurrent((ops, ctx) => ops.personalSaveAppearance(otherToken, { theme_mode: "dark" }, ctx)),
        concurrent((ops, ctx) => ops.personalSaveAppearance(otherToken2, { display_currency: "USD" }, ctx)),
      ])
      const rows = await db.unsafe("select ui_locale,display_currency,navigation_country,theme_mode,version from da_person_appearance where person_id=$1", [OTHER])
      assert.equal(rows.length, 1)
      assert.deepEqual(rows[0], { ui_locale: "tr", display_currency: "USD", navigation_country: "TR", theme_mode: "dark", version: 2 })
    })

    await check("unchanged and empty patches do not increment version", async () => {
      await inTx(async (ops, ctx) => ops.personalSaveAppearance(token, { theme_mode: "light" }, ctx))
      await inTx(async (ops, ctx) => ops.personalSaveAppearance(token, {}, ctx))
      const row = (await db.unsafe("select version from da_person_appearance where person_id=$1", [PERSON]))[0]
      assert.equal(Number(row.version), 3, "unchanged/empty patches are read-only no-ops")
    })

    await check("invalid inputs normalize to safe defaults (never stored raw)", async () => {
      const saved = await inTx(async (ops, ctx) => ops.personalSaveAppearance(token, { ui_locale: "xx" as never, display_currency: "BTC" as never, navigation_country: "TOOLONG" as never, theme_mode: "neon" as never }, ctx))
      assert.deepEqual(saved, { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "system" })
    })

    await check("preferences are per-Person isolated", async () => {
      const other = await inTx(async (ops, ctx) => ops.personalAppearance(otherToken, ctx))
      // OTHER was intentionally used above to prove concurrent first saves:
      // both independently supplied fields must remain on that Person only.
      assert.deepEqual(other, { ui_locale: "tr", display_currency: "USD", navigation_country: "TR", theme_mode: "dark" })
      // The invalid-input acceptance above deliberately wrote an invalid
      // full patch for PERSON; normalization must persist canonical defaults.
      // OTHER remains unchanged from its independent concurrent first saves.
      const primary = await inTx(async (ops, ctx) => ops.personalAppearance(token, ctx))
      assert.deepEqual(primary, { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "system" })
      // Well-formed but unknown 43-char token: current() throws
      // IdentityAccessDenied (route maps it to 403; covered by unit spec).
      await assert.rejects(inTx(async (ops, ctx) => ops.personalAppearance("A".repeat(43), ctx)))
    })

    process.stdout.write(`PASS appearance preferences appearance PG16 acceptance executed ${count} checks\n`)
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
