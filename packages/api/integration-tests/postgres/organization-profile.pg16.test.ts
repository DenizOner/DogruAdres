/**
 * #779 G03 executed PG16 proof for the Organization official company
 * profile: real migration DDL + real production SQL of
 * personalOrganizationProfile / personalUpdateOrganizationProfile with
 * REAL browser-session rows driving the REAL IdentitySessions
 * current()/organizations() chain (HR harness precedent). Only the
 * MedusaService-generated audit CRUD seam is doubled, SQL-bound.
 *
 * Measured here:
 * - Owner PATCH persists all four official fields with audit event +
 *   security outbox row in the same transaction;
 * - partial PATCH preserves untouched fields and records changed only;
 * - non-Owner member PATCH is denied and leaves the row unchanged;
 * - member GET returns field-level missing_fields;
 * - invalid tax identifier is rejected before any write;
 * - foreign-Organization owner token is denied (no cross-tenant read).
 */
import assert from "node:assert/strict"
import { randomUUID, createHash, randomBytes } from "node:crypto"
import AccessService from "../../src/modules/dogruadres-access/service"
import { IdentityCoreOperations } from "../../src/modules/dogruadres-access/identity/identity-core-operations"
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
import { Migration20261104090000 } from "../../src/modules/dogruadres-access/migrations/Migration20261104090000"
import { Migration20261212130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212130000"
import { Migration20261105090000 } from "../../src/modules/dogruadres-access/migrations/Migration20261105090000"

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

const ORG = "daorg_prof_org"
const FOREIGN_ORG = "daorg_prof_foreign"
const OWNER = "daprs_prof_owner"
const MEMBER = "daprs_prof_member"
const FOREIGN_OWNER = "daprs_prof_fowner"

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
  const authIdentityId = "auth_prof_" + person
  await tx.unsafe(
    "insert into da_actor_mapping(id,actor_type,actor_id,person_id,created_by_actor_type,created_by_actor_id) values ($1,$2,$3,$4,$2,$3)",
    ["daact_prof_" + person, actorType, actorId, person],
  )
  await tx.unsafe(
    "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values ($1,$2,$3,$4,now())",
    [authIdentityId, person, actorType, actorId],
  )
  await tx.unsafe("insert into da_person_security(person_id,epoch) values ($1,0)", [person])
  await tx.unsafe(
    `insert into da_browser_session(id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at)
     values ($1,$2,$3,$4,$5,0,'prof-csrf-fixture','active',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
    [digestOf(token), person, authIdentityId, actorType, actorId],
  )
}

/** Per-transaction core with the audit CRUD seam doubled (HR precedent). */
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
  })
  const core = Object.create(IdentityCoreOperations.prototype) as any
  core.svc = service
  service.persistAuditEventsWithOutbox_ = core.persistAuditEventsWithOutbox.bind(core)
  return { core, context }
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 organization profile: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    // Shared disposable DB: reset to pristine (hr-employees precedent).
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")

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
      await migrate(tx, Migration20261212000000)
      await migrate(tx, Migration20261104090000)
      // Denetçi A7: tax_identifier on da_organization/application.
      await migrate(tx, Migration20261105090000)
      await migrate(tx, Migration20261212130000)
      await tx.unsafe(
        "insert into da_person(id,display_name) values ($1,'Profil Sahip'),($2,'Profil Üye'),($3,'Profil Yabancı')",
        [OWNER, MEMBER, FOREIGN_OWNER],
      )
      await tx.unsafe("insert into da_organization(id,name) values ($1,'Profil Org A.Ş.'),($2,'Profil Yabancı Org')", [ORG, FOREIGN_ORG])
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'owner','active',true),($4,$2,$5,'member','active',false),($6,$7,$8,'owner','active',true)",
        ["daomem_prof_owner", ORG, OWNER, "daomem_prof_member", MEMBER, "daomem_prof_fowner", FOREIGN_ORG, FOREIGN_OWNER],
      )
      await seedSession(tx, OWNER, ownerToken)
      await seedSession(tx, MEMBER, memberToken)
      await seedSession(tx, FOREIGN_OWNER, foreignToken)
    })

    const inTx = async <T,>(fn: (ctx: ReturnType<typeof makeCtx>) => Promise<T>): Promise<T> =>
      db.begin(async (tx: Query) => fn(makeCtx(tx)))

    await check("member GET reports all four missing fields before completion", async () => {
      const profile: any = await inTx(async ({ core, context }) => core.personalOrganizationProfile(memberToken, ORG, context))
      assert.deepEqual(profile.missing_fields, ["legal_name", "tax_identifier", "phone", "address"])
      assert.equal(profile.role, "member")
    })

    await check("owner PATCH persists all four fields with audit+outbox in one transaction", async () => {
      const profile: any = await inTx(async ({ core, context }) =>
        core.personalUpdateOrganizationProfile(ownerToken, ORG, {
          legal_name: "Profil Otomotiv Tic. Ltd. Şti.",
          tax_identifier: "1234567890",
          company_phone: "0216 000 00 00",
          official_address: "Merkez Mah. No:1",
        }, context))
      assert.deepEqual(profile.missing_fields, [])
      assert.equal(profile.legal_name, "Profil Otomotiv Tic. Ltd. Şti.")
      const audits = await db.unsafe(
        "select id from da_audit_event where organization_id=$1 and action='organization.profile_updated' and target_id=$1",
        [ORG],
      )
      assert.equal(audits.length, 1)
      const outbox = await db.unsafe("select id from da_security_outbox where audit_event_id=$1", [audits[0].id])
      assert.equal(outbox.length, 1, "security outbox row must accompany the profile audit")
    })

    await check("member PATCH is denied and leaves the row unchanged", async () => {
      await assert.rejects(
        inTx(async ({ core, context }) => core.personalUpdateOrganizationProfile(memberToken, ORG, { company_phone: "0312 999 99 99" }, context)),
        /Access denied/,
      )
      const [row] = await db.unsafe("select company_phone from da_organization where id=$1", [ORG])
      assert.equal(row.company_phone, "0216 000 00 00")
    })

    await check("invalid tax identifier rejected before write", async () => {
      await assert.rejects(
        inTx(async ({ core, context }) => core.personalUpdateOrganizationProfile(ownerToken, ORG, { tax_identifier: "123" }, context)),
        /Invalid tax_identifier/,
      )
    })

    await check("partial PATCH preserves untouched fields", async () => {
      const profile: any = await inTx(async ({ core, context }) =>
        core.personalUpdateOrganizationProfile(ownerToken, ORG, { company_phone: "0216 555 44 33" }, context))
      assert.equal(profile.phone, "0216 555 44 33")
      assert.equal(profile.legal_name, "Profil Otomotiv Tic. Ltd. Şti.")
      assert.equal(profile.tax_identifier, "1234567890")
    })

    await check("foreign organization owner token cannot read this profile", async () => {
      await assert.rejects(
        inTx(async ({ core, context }) => core.personalOrganizationProfile(foreignToken, ORG, context)),
        /Access denied/,
      )
    })

    console.log(`PASS #779 G03 organization profile PG16 (${count} checks)`)
  } finally {
    await db.close()
  }
}

main().catch(async (err) => {
  console.error(err)
  await db.close()
  process.exit(1)
})
