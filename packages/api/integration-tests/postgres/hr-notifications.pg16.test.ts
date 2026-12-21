/**
 * HR notification SQL acceptance on the task-owned disposable PostgreSQL 16 service.
 * Executes the exact SQL fragments consumed by PersonalNotifications.
 */
import assert from "node:assert/strict"
import { HR_NOTIFICATION_LIST_UNION_SQL, HR_NOTIFICATION_READ_SQL } from "../../src/modules/dogruadres-access/notifications/hr-notification-sql"

const url = new URL(process.env.PG_MFA_TEST_URL ?? "postgres://bad/invalid")
if (
  process.env.CI !== "true" ||
  process.env.PG_MFA_TEST_SENTINEL !== "mfa-pg16-disposable-ci-v1" ||
  url.protocol !== "postgres:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== "5432" ||
  url.username !== "mfa_test" ||
  url.pathname !== "/mfa_ci_ephemeral"
) throw Error("REFUSED: only the task-owned disposable PG16 CI service is permitted")
const SQL = (globalThis as any).Bun?.SQL
if (typeof SQL !== "function") throw Error("Bun PostgreSQL driver unavailable")
const db = new SQL(url.toString())
type Query = { unsafe(sql: string, params?: readonly unknown[]): Promise<any[]> }

const PERSON = "daprs_hrnotify_person"
const EXIT_PERSON = "daprs_hrnotify_exit"
const OPTOUT_PERSON = "daprs_hrnotify_optout"
const ORG = "daorg_hrnotify_active"
const FOREIGN_ORG = "daorg_hrnotify_foreign"

function bind(tx: Query, statement: string, params: unknown[] = []) {
  let n = 0
  const sql = statement.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(sql, params)
}

async function main() {
  await db.begin(async (tx: Query) => {
    await tx.unsafe(`create temp table da_hr_notification_receipt (
      id text primary key, person_id text not null, organization_id text not null,
      event_action text not null, hr_audit_event_id text, created_at timestamptz not null,
      read_at timestamptz, deleted_at timestamptz
    ) on commit drop`)
    await tx.unsafe(`create temp table da_hr_audit_event (
      id text primary key, action text, changed_fields jsonb, deleted_at timestamptz
    ) on commit drop`)
    await tx.unsafe(`create temp table da_organization (
      id text primary key, name text not null, status text not null, deleted_at timestamptz
    ) on commit drop`)
    await tx.unsafe(`create temp table da_person_notification_preference (
      person_id text primary key, preferences jsonb not null
    ) on commit drop`)
    await tx.unsafe(`create temp table da_organization_membership (
      person_id text not null, organization_id text not null, status text not null,
      revoked_at timestamptz, deleted_at timestamptz
    ) on commit drop`)
    await tx.unsafe(`create temp table da_hr_audit_outbox (
      source_audit_event_id text not null, deleted_at timestamptz
    ) on commit drop`)

    await tx.unsafe("insert into da_organization(id,name,status) values ($1,'Aktif Sentetik Şirket','active'),($2,'Yabancı Sentetik Şirket','active')",[ORG,FOREIGN_ORG])
    await tx.unsafe(`insert into da_hr_audit_event(id,action,changed_fields) values
      ('audit_hr_active','leave.approved','{}'::jsonb),
      ('audit_hr_exit','employment_period.closed','{"membership_termination":"completed"}'::jsonb),
      ('audit_hr_foreign','leave.requested','{}'::jsonb),
      ('audit_hr_optout','leave.approved','{}'::jsonb)`)
    await tx.unsafe(`insert into da_hr_notification_receipt
      (id,person_id,organization_id,event_action,hr_audit_event_id,created_at)
      values
      ('dahnt_active',$1,$2,'leave.approved','audit_hr_active',clock_timestamp()),
      ('dahnt_foreign',$1,$3,'leave.requested','audit_hr_foreign',clock_timestamp()),
      ('dahnt_exit',$4,$2,'employment_period.closed','audit_hr_exit',clock_timestamp()),
      ('dahnt_optout',$5,$2,'leave.approved','audit_hr_optout',clock_timestamp())`,
      [PERSON,ORG,FOREIGN_ORG,EXIT_PERSON,OPTOUT_PERSON])
    await tx.unsafe(`insert into da_person_notification_preference(person_id,preferences) values
      ($1,'{"organization_membership":{"platform":true}}'::jsonb),
      ($2,'{"organization_membership":{"platform":true}}'::jsonb),
      ($3,'{"organization_membership":{"platform":false}}'::jsonb)`,
      [PERSON,EXIT_PERSON,OPTOUT_PERSON])
    await tx.unsafe(`insert into da_organization_membership(person_id,organization_id,status,revoked_at) values
      ($1,$2,'active',null),
      ($3,$2,'active',null),
      ($4,$2,'revoked',clock_timestamp())`,[PERSON,ORG,OPTOUT_PERSON,EXIT_PERSON])
    await tx.unsafe(`insert into da_hr_audit_outbox(source_audit_event_id) values
      ('audit_hr_active'),('audit_hr_exit'),('audit_hr_foreign'),('audit_hr_optout')`)

    const listSql = `select null::text as id, null::timestamptz as created_at,
      null::timestamptz as read_at, null::text as action,
      null::text as permission_mode, null::text as organization_name
      where false
      ${HR_NOTIFICATION_LIST_UNION_SQL}`
    const selected = await bind(tx,listSql,[PERSON,ORG,ORG])
    assert.deepEqual(selected.map(row=>row.id).sort(),["dahnt_active"])
    assert.equal(selected[0]?.organization_name,"Aktif Sentetik Şirket",
      "the authorized receipt carries only the selected Organization name")
    assert.equal(selected.some(row=>row.id==="dahnt_foreign"),false,"foreign Organization receipt must not leak")

    const optout = await bind(tx,listSql,[OPTOUT_PERSON,ORG,ORG])
    assert.equal(optout.length,0,"company-notification opt-out must suppress HR receipts")

    const personalExit = await bind(tx,listSql,[EXIT_PERSON,"",""])
    assert.deepEqual(personalExit.map(row=>row.id),["dahnt_exit"],"offboarding exit receipt remains personal after membership revocation")
    assert.equal(personalExit[0].organization_name,null,"offboarding history must mask the former company")

    const readable = await bind(tx,HR_NOTIFICATION_READ_SQL,["dahnt_active",PERSON,ORG,ORG])
    assert.equal(readable.length,1,"selected active-Organization receipt is readable by its owner")
    const foreignRead = await bind(tx,HR_NOTIFICATION_READ_SQL,["dahnt_foreign",PERSON,ORG,ORG])
    assert.equal(foreignRead.length,0,"foreign-Organization receipt is not readable in this scope")
    const wrongOwnerRead = await bind(tx,HR_NOTIFICATION_READ_SQL,["dahnt_active",EXIT_PERSON,ORG,ORG])
    assert.equal(wrongOwnerRead.length,0,"receipt id alone never overrides Person ownership")
    const exitRead = await bind(tx,HR_NOTIFICATION_READ_SQL,["dahnt_exit",EXIT_PERSON,"",""])
    assert.equal(exitRead.length,1,"offboarding receipt remains readable personally without active membership")
    await bind(tx,"update da_hr_notification_receipt set read_at=clock_timestamp() where id=?",[ "dahnt_active" ])
    const persisted = await tx.unsafe("select read_at from da_hr_notification_receipt where id='dahnt_active'")
    assert.ok(persisted[0]?.read_at,"real PG16 update can persist the authorized read receipt")
  })
  process.stdout.write("PASS real PG16 HR notification SQL: selected-Organization visibility, foreign denial, preference opt-out, offboarding privacy/read, exact Person ownership\n")
}
main().then(()=>process.exit(0),(error)=>{console.error(error);process.exit(1)})
