/**
 * DA-JOB (#585) real PostgreSQL 16 acceptance.
 *
 * Runs the production JobBoardModuleService and the two real Job Board
 * migrations against the task-owned disposable CI PG16 database. Only the
 * minimal pre-existing Foundation tables used by the Job Board boundary are
 * created as fixtures; the Job Board-owned schema and all feature SQL are
 * production code.
 *
 * Covers listing/moderation lifecycle, active Organization isolation,
 * preview field minimization, real-person proof gates, candidate profile and
 * employment history, mobile-phone presence, application uniqueness,
 * Organization-scoped application access, status transitions and the
 * module-owned append-only audit/outbox.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import JobBoardModuleService, { JobBoardError } from "../../src/modules/dogruadres-job-board/service"
import { authorizedJobOrganizationAction } from "../../src/modules/dogruadres-access/commerce/job/job-permission"
import { projectJobBoardAudit } from "../../src/modules/dogruadres-job-board/audit-envelope"
import { Migration20261225180000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261225180000"
import { Migration20261225200000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261225200000"
import { Migration20261225190000 } from "../../src/modules/dogruadres-access/migrations/Migration20261225190000"
import { Migration20261225210000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261225210000"
import { Migration20261226130000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261226130000"
import { Migration20261228120000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261228120000"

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
// The workflow's mfa_ci_ephemeral database is shared with later MFA,
// backup/restore and Foundation tests. Never drop/reset its public schema.
// Create a task-owned child database for this destructive schema acceptance.
const admin = new SQL(url.toString())
const databaseName = "da_job_board_ci_" + randomUUID().replace(/-/g,"")
const isolatedUrl = new URL(url.toString())
isolatedUrl.pathname = "/" + databaseName
const db = new SQL(isolatedUrl.toString())

type Query = { unsafe(sql: string, params?: readonly unknown[]): Promise<any[]> }
const sql = (tx: Query, text: string, params: unknown[] = []) => {
  let n = 0
  const statement = text.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(statement, params)
}
async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const migration = new Ctor()
  const statements: string[] = []
  migration.addSql = (statement: string) => statements.push(statement)
  await migration.up()
  for (const statement of statements) await tx.unsafe(statement)
}
function contextFor(tx: Query) {
  const manager = {
    execute: (statement: string, params: unknown[] = []) => sql(tx, statement, params),
    flush: async () => undefined,
  }
  return { transactionManager: manager } as any
}
function expectJobError(error: unknown, code: string) {
  assert.ok(error instanceof JobBoardError, "expected a typed Job Board service error")
  assert.equal((error as JobBoardError).code, code)
}
async function rejectsJob(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, error => {
    expectJobError(error, code)
    return true
  })
}

const ORG = "daorg_jobpg_company"
const FOREIGN_ORG = "daorg_jobpg_foreign"
const OWNER = "daprs_jobpg_owner"
const MEMBER_WITHOUT_GRANT = "daprs_jobpg_member"
const PERMISSION_MEMBER = "daprs_jobpg_permission_member"
const MODERATOR = "daprs_jobpg_moderator"
const CANDIDATE = "daprs_jobpg_candidate"
const LISTING_INPUT = {
  title: "Parça Satış Uzmanı",
  summary: "B2B yedek parça satış ekibi için.",
  description: "Müşteri taleplerinin yönetimi ve teklif hazırlanması.",
  employment_type: "full_time" as const,
  workplace_type: "hybrid" as const,
  location: "İstanbul",
}
const UPDATED_LISTING_INPUT = {
  ...LISTING_INPUT,
  title: "Kıdemli Parça Satış Uzmanı",
  summary: "Kıdemli B2B yedek parça satış ekibi için.",
}
async function lockAuthorizationScope(personId:string,manager:{execute:(sql:string,params?:unknown[])=>Promise<any[]>}){
  await manager.execute("select pg_advisory_xact_lock(hashtext('da-permission-group'),hashtext(?))",[ORG])
  await manager.execute("select pg_advisory_xact_lock(hashtext('dogruadres-membership'),hashtext(?))",[JSON.stringify([personId,ORG])])
  return true
}
const owner = {
  organizationId: ORG, personId: OWNER, actorType: "user" as const, actorId: "usr_jobpg_owner", role: "owner" as const,
  lockAuthorizationScope:(manager:unknown)=>lockAuthorizationScope(OWNER,manager as {execute:(sql:string,params?:unknown[])=>Promise<any[]>}),
  authorizeAction:(action:"job.listings.manage"|"job.applications.read"|"job.applications.manage",manager:unknown)=>
    authorizedJobOrganizationAction(manager as any,"daomem_jobpg_owner",OWNER,ORG,"owner",action),
}
const permissionMember = {
  organizationId: ORG, personId: PERMISSION_MEMBER, actorType: "user" as const, actorId: "usr_jobpg_permission_member", role: "member" as const,
  lockAuthorizationScope:(manager:unknown)=>lockAuthorizationScope(PERMISSION_MEMBER,manager as {execute:(sql:string,params?:unknown[])=>Promise<any[]>}),
  authorizeAction:(action:"job.listings.manage"|"job.applications.read"|"job.applications.manage",manager:unknown)=>
    authorizedJobOrganizationAction(manager as any,"daomem_jobpg_permission_member",PERMISSION_MEMBER,ORG,"member",action),
}
const moderator = { personId: MODERATOR, actorType: "user" as const, actorId: "usr_jobpg_moderator", role: "platform_staff" as const }
const candidate = { personId: CANDIDATE, actorType: "user" as const, actorId: "usr_jobpg_candidate" }

async function seedFoundation(tx: Query) {
  // These are the smallest pre-existing Foundation records queried by the
  // Job Board boundary. Their data is synthetic and confined to this PG16 DB.
  await tx.unsafe(`create table da_organization(
    id text primary key,name text not null,status text not null default 'active',deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_person(
    id text primary key,display_name text,mobile_phone text,disabled_at timestamptz,deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_platform_staff_grant(
    id text primary key,person_id text not null,task text not null,resource text not null,
    expires_at timestamptz,revoked_at timestamptz,created_at timestamptz not null default now()
  )`)
  await tx.unsafe(`create table da_organization_membership(
    id text primary key,organization_id text not null,person_id text not null,
    role text not null,status text not null default 'active',protected_owner boolean not null default false,
    revoked_at timestamptz,deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_audit_event(
    id text primary key,module text not null,actor_person_id text not null,actor_type text not null,
    actor_id text not null,role_context text not null,organization_id text not null,
    action text not null,resource text not null,target_id text not null,new_values jsonb not null,
    deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_security_outbox(
    id text primary key,audit_event_id text not null unique,created_at timestamptz not null default now()
  )`)
  // Minimal existing permission-group and derived-index tables let this
  // acceptance run the cross-module Job Board migrations as shipped.
  await tx.unsafe(`create table da_organization_permission_group(
    id text primary key,actions jsonb not null default '[]'::jsonb,version integer not null default 1,
    updated_at timestamptz not null default now(),is_system_owner_group boolean not null default false,deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_organization_permission_group_member(
    id text primary key,group_id text not null references da_organization_permission_group(id) on delete cascade,
    membership_id text not null references da_organization_membership(id) on delete cascade,deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_organization_personal_permission(
    id text primary key,membership_id text not null references da_organization_membership(id) on delete cascade,
    action text not null,mode text not null check(mode in ('allow','deny','inherit')),
    version integer not null default 1,deleted_at timestamptz
  )`)
  await tx.unsafe(`create table da_audit_index_entry(
    id text primary key,source_module text not null,
    constraint da_audit_index_entry_source_module_check check(source_module in (
      'dogruadres-access','dogruadres-vehicle','dogruadres-rehber',
      'dogruadres-catalog-merge','dogruadres-inventory','dogruadres-quote','dogruadres-hr'
    ))
  )`)
  await tx.unsafe(`insert into da_organization_permission_group(id,actions,is_system_owner_group)
    values ('daopg_jobpg_owner','["organization.read"]'::jsonb,true),
           ('daopg_jobpg_partial','["organization.read","job.applications.read"]'::jsonb,true),
           ('daopg_jobpg_standard','["organization.read"]'::jsonb,false),
           ('daopg_jobpg_deleted','["organization.read"]'::jsonb,true)`)
  await tx.unsafe(`update da_organization_permission_group set deleted_at=now() where id='daopg_jobpg_deleted'`)
  await tx.unsafe(
    "insert into da_organization(id,name,status) values ($1,'Job Board PG16 Company','active'),($2,'Foreign Company','active')",
    [ORG,FOREIGN_ORG],
  )
  await tx.unsafe(
    "insert into da_person(id,display_name,mobile_phone) values ($1,'PG16 Owner',null),($2,'PG16 Member',null),($3,'PG16 Moderator',null),($4,'PG16 Candidate',null),($5,'PG16 Race Candidate',null),($6,'PG16 Permission Member',null)",
    [OWNER,MEMBER_WITHOUT_GRANT,MODERATOR,CANDIDATE,"daprs_jobpg_race",PERMISSION_MEMBER],
  )
  await tx.unsafe(
    `insert into da_platform_staff_grant(id,person_id,task,resource)
     values ('dastaff_jobpg_moderator',$1,'job.moderate','platform')`,
    [MODERATOR],
  )
  await tx.unsafe(
    `insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner)
     values ('daomem_jobpg_owner',$1,$2,'owner','active',true),
            ('daomem_jobpg_member',$1,$3,'member','active',false),
            ('daomem_jobpg_permission_member',$1,$5,'member','active',false),
            ('daomem_jobpg_foreign_owner',$4,$2,'owner','active',true)`,
    [ORG,OWNER,MEMBER_WITHOUT_GRANT,FOREIGN_ORG,PERMISSION_MEMBER],
  )
  await tx.unsafe(`insert into da_organization_permission_group(id,actions,is_system_owner_group)
    values ('daopg_jobpg_listing_grant','["job.listings.manage"]'::jsonb,false),
           ('daopg_jobpg_read_grant','["job.applications.read"]'::jsonb,false),
           ('daopg_jobpg_manage_grant','["job.applications.manage"]'::jsonb,false)`)
  await tx.unsafe(`insert into da_organization_permission_group_member(id,group_id,membership_id)
    values ('daopgm_jobpg_listing','daopg_jobpg_listing_grant','daomem_jobpg_permission_member'),
           ('daopgm_jobpg_read','daopg_jobpg_read_grant','daomem_jobpg_permission_member'),
           ('daopgm_jobpg_manage','daopg_jobpg_manage_grant','daomem_jobpg_permission_member')`)
  await tx.unsafe(`insert into da_organization_personal_permission(id,membership_id,action,mode)
    values ('daopp_jobpg_listing','daomem_jobpg_permission_member','job.listings.manage','inherit'),
           ('daopp_jobpg_read','daomem_jobpg_permission_member','job.applications.read','inherit')`)

  // A real platform provisioning evidence pair is required by the service.
  await tx.unsafe(
    `insert into da_audit_event
      (id,module,actor_person_id,actor_type,actor_id,role_context,organization_id,action,resource,target_id,new_values)
     values
      ('daa_jobpg_provision','dogruadres-access',$1,'user','usr_jobpg_platform_provisioner','platform_staff',$2,
       'organization.provisioned','organization',$2,
       '{"staff_grant_id":"dastaff_jobpg_provision","staff_task":"organization.provision","staff_resource":"platform"}'::jsonb),
      ('daa_jobpg_foreign_owner','dogruadres-access',$1,'user','usr_jobpg_platform_provisioner','platform_administrator',$3,
       'organization.provisioned','organization',$3,
       '{"staff_grant_id":"dastaff_jobpg_provision","staff_task":"organization.provision","staff_resource":"platform"}'::jsonb),
      ('daa_jobpg_foreign_owner_only','dogruadres-access',$1,'user','usr_jobpg_platform_provisioner','platform_staff',$3,
       'organization.owner_assigned','membership','daomem_jobpg_foreign_owner',
       '{"staff_grant_id":"dastaff_jobpg_provision","staff_task":"organization.provision","staff_resource":"platform"}'::jsonb)`,
    [MODERATOR,ORG,FOREIGN_ORG],
  )
  await tx.unsafe(
    "insert into da_security_outbox(id,audit_event_id) values ('daout_jobpg_provision','daa_jobpg_provision'),('daout_jobpg_foreign','daa_jobpg_foreign_owner'),('daout_jobpg_foreign_owner_only','daa_jobpg_foreign_owner_only')",
  )
}

async function main() {
  let count = 0
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn()
    count++
    process.stdout.write("PASS real PG16 DA-JOB: " + name + "\n")
  }
  let databaseCreated = false
  try {
    const identity = (await admin.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    const collision = await admin.unsafe("select count(*)::int as n from pg_database where datname=$1",[databaseName])
    assert.equal(collision[0].n,0,"task-owned Job Board database name must be unused")
    await admin.unsafe('create database "'+databaseName+'"')
    databaseCreated = true

    // All synthetic Foundation fixtures and the real Job Board migrations
    // live in the random task database; the shared workflow database remains
    // untouched for subsequent Foundation/MFA acceptance steps.
    const isolated = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(isolated.name,databaseName)
    assert.match(isolated.ver,/^16\d{4}$/)
    await seedFoundation(db)
    // Apply the exact migrations in their production timestamp order.
    await migrate(db, Migration20261225180000)
    await migrate(db, Migration20261225190000)
    await migrate(db, Migration20261225200000)
    await migrate(db, Migration20261225210000)
    await migrate(db, Migration20261226130000)
    await migrate(db, Migration20261228120000)

    await check("Owner permission migration updates only live protected Owner groups", async () => {
      const rows = await db.unsafe("select id,actions,version from da_organization_permission_group order by id")
      const owner = rows.find((row: any) => row.id==="daopg_jobpg_owner")
      const partial = rows.find((row: any) => row.id==="daopg_jobpg_partial")
      const standard = rows.find((row: any) => row.id==="daopg_jobpg_standard")
      const deleted = rows.find((row: any) => row.id==="daopg_jobpg_deleted")
      for (const action of ["job.listings.manage","job.applications.read","job.applications.manage"]) {
        assert.ok(owner.actions.includes(action),"Owner receives "+action)
        assert.equal(standard.actions.includes(action),false,"standard groups retain explicit opt-in")
        assert.equal(deleted.actions.includes(action),false,"deleted groups stay untouched")
      }
      assert.equal(owner.version,2)
      assert.equal(partial.version,2)
      assert.equal(partial.actions.filter((action: string)=>action==="job.applications.read").length,1)
      assert.equal(standard.version,1)
      assert.equal(deleted.version,1)
      // Re-applying the Owner backfill must be an exact no-op. It neither
      // duplicates a partial action nor increments the version a second time.
      await migrate(db, Migration20261225190000)
      const repeated = await db.unsafe("select actions,version from da_organization_permission_group where id='daopg_jobpg_partial'")
      assert.equal(repeated[0].version,2)
      assert.equal(repeated[0].actions.filter((action: string)=>action==="job.applications.read").length,1)
    })

    await check("Audit Index accepts Job Board source and rejects an unknown source", async () => {
      await db.unsafe("insert into da_audit_index_entry(id,source_module) values ('daai_jobpg_board','dogruadres-job-board')")
      await assert.rejects(
        db.unsafe("insert into da_audit_index_entry(id,source_module) values ('daai_jobpg_unknown','untrusted-module')"),
      )
      const rows = await db.unsafe("select source_module from da_audit_index_entry where id='daai_jobpg_board'")
      assert.equal(rows[0].source_module,"dogruadres-job-board")
    })

    // Invoke the real service methods with a real PostgreSQL transaction for
    // each call. The Medusa decorator normally injects this transaction manager;
    // this direct service harness supplies the equivalent Bun.SQL transaction.
    const serviceTarget: any = Object.create(JobBoardModuleService.prototype)
    const service: any = new Proxy(serviceTarget, {
      get(target, property) {
        const method = Reflect.get(target, property, target)
        if (typeof method !== "function") return method
        return (...args: any[]) => db.begin(async (tx: Query) => {
          const txArgs = [...args]
          if (txArgs.length === 0) txArgs.push(contextFor(tx))
          else txArgs[txArgs.length - 1] = contextFor(tx)
          return Reflect.apply(method, target, txArgs)
        })
      },
    })
    const ctx = contextFor(db)

    await check("real migrations create independent Job Board and audit/outbox tables", async () => {
      const rows = await db.unsafe(
        "select to_regclass('da_job_listing') as listing,to_regclass('da_job_candidate_profile') as profile,to_regclass('da_job_candidate_profile_version') as profile_version,to_regclass('da_job_application') as application,to_regclass('da_job_board_audit_event') as audit,to_regclass('da_job_board_audit_outbox') as outbox",
      )
      assert.equal(rows.length, 1)
      for (const key of ["listing","profile","profile_version","application","audit","outbox"]) assert.ok(rows[0][key], key+" table exists")
      // Referential constraints must protect the ownership and tenant boundary
      // even if a future handler accidentally omits its application-level guard.
      const requiredConstraints = [
        "da_job_listing_org_fk","da_job_listing_created_by_person_fk","da_job_listing_updated_by_person_fk",
        "da_job_listing_moderated_by_person_fk","da_job_listing_id_org_unique",
        "da_job_candidate_profile_person_fk","da_job_candidate_profile_id_person_unique",
        "da_job_candidate_employment_profile_person_fk","da_job_candidate_employment_profile_version_positive",
        "da_job_candidate_profile_version_profile_person_fk","da_job_candidate_profile_version_positive",
        "da_job_candidate_profile_version_identity","da_job_candidate_employment_profile_version_fk",
        "da_job_real_person_proof_person_fk",
        "da_job_application_listing_org_fk","da_job_application_org_fk","da_job_application_person_fk",
        "da_job_application_profile_version_fk",
        "da_job_board_audit_event_actor_person_fk",
      ]
      // Bun.SQL binds scalar parameters natively; do not pass a JavaScript
      // array as a raw PostgreSQL text[] literal.
      const placeholders = requiredConstraints.map((_,index)=>"$"+(index+1)).join(",")
      const constraints = await db.unsafe(
        "select conname from pg_constraint where conname in ("+placeholders+")",
        requiredConstraints,
      )
      const names = new Set(constraints.map((row:any)=>row.conname))
      for (const name of requiredConstraints) assert.ok(names.has(name),"Missing database constraint "+name)
      // Row-level UPDATE/DELETE triggers do not fire for empty tables. Seed a
      // valid synthetic Person-owned event and its durable outbox row first,
      // so append-only assertions exercise the production trigger bodies.
      const appendOnlySource = {
        id:"dajbe_jobpg_append_only",
        module:"dogruadres-job-board",
        organization_id:"platform",
        actor_person_id:CANDIDATE,
        actor_type:"user",
        actor_id:"usr_jobpg_candidate",
        role_context:"candidate",
        action:"candidate_profile.updated",
        resource:"job_candidate_profile",
        target_id:"dajcp_jobpg_append_only",
        occurred_at:new Date("2026-12-25T12:00:00.000Z"),
        deleted_at:null,
        changed_fields:{version:1},
      }
      const appendOnlyEnvelope = projectJobBoardAudit(appendOnlySource)
      await db.unsafe(
        `insert into da_job_board_audit_event
          (id,module,organization_id,actor_person_id,actor_type,actor_id,role_context,action,resource,target_id,occurred_at,changed_fields)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
        [appendOnlySource.id,appendOnlySource.module,appendOnlySource.organization_id,
         appendOnlySource.actor_person_id,appendOnlySource.actor_type,appendOnlySource.actor_id,
         appendOnlySource.role_context,appendOnlySource.action,appendOnlySource.resource,
         appendOnlySource.target_id,appendOnlySource.occurred_at,JSON.stringify(appendOnlySource.changed_fields)],
      )
      await db.unsafe(
        `insert into da_job_board_audit_outbox
          (id,source_audit_event_id,source_module,envelope_version,envelope,status)
         values($1,$2,$3,1,$4::jsonb,'pending')`,
        ["dajbo_jobpg_append_only",appendOnlySource.id,"dogruadres-job-board",JSON.stringify(appendOnlyEnvelope)],
      )
      await assert.rejects(
        db.unsafe("update da_job_board_audit_event set changed_fields='{}'::jsonb"),
        /Job Board audit evidence is append-only/,
      )
      await assert.rejects(
        db.unsafe("delete from da_job_board_audit_event"),
        /Job Board audit evidence is append-only/,
      )
      // TRUNCATE is statement-scoped and the outbox has a FK to the
      // source event. Include both tables so PostgreSQL reaches the
      // append-only triggers instead of stopping at the FK precondition.
      await assert.rejects(
        db.unsafe("truncate da_job_board_audit_event, da_job_board_audit_outbox"),
        /Job Board audit (evidence is append-only|outbox evidence cannot be deleted)/,
      )
      await assert.rejects(
        db.unsafe("delete from da_job_board_audit_outbox"),
        /Job Board audit outbox evidence cannot be deleted/,
      )
      await assert.rejects(
        db.unsafe("truncate da_job_board_audit_outbox"),
        /Job Board audit outbox evidence cannot be deleted/,
      )
      const hrRows = await db.unsafe("select to_regclass('da_hr_employee') as hr_employee")
      assert.equal(hrRows[0].hr_employee, null, "Job Board migration must not create or activate HR tables")
    })

    await check("a failed audit step rolls back the Job Board business mutation in the same PostgreSQL transaction", async () => {
      const originalAudit = serviceTarget.audit
      serviceTarget.audit = async () => { throw new Error("synthetic Job Board audit write failure") }
      await assert.rejects(
        service.createListing(owner,ORG,{
          ...LISTING_INPUT,title:"Transaction Rollback Fixture",
        },ctx),
        /synthetic Job Board audit write failure/,
      )
      serviceTarget.audit = originalAudit
      const rows = await db.unsafe(
        "select id from da_job_listing where organization_id=$1 and title=$2 and deleted_at is null",
        [ORG,"Transaction Rollback Fixture"],
      )
      assert.equal(rows.length,0,"a business row must not survive a failed audit write")
    })

    await check("Organization access requires a canonical platform approval record, not merely an active membership or Owner assignment", async () => {
      await rejectsJob(
        service.organizationListings({
          ...owner,organizationId:FOREIGN_ORG,
        },FOREIGN_ORG,ctx),
        "ACCESS_DENIED",
      )
      await rejectsJob(
        service.createListing({
          ...owner,organizationId:FOREIGN_ORG,
        },FOREIGN_ORG,LISTING_INPUT,ctx),
        "ACCESS_DENIED",
      )
      const foreignRows = await db.unsafe(
        "select count(*)::int as n from da_job_listing where organization_id=$1 and deleted_at is null",
        [FOREIGN_ORG],
      )
      assert.equal(foreignRows[0].n,0)
    })

    let listingId = ""
    await check("active provisioned Owner creates a draft with one source audit and outbox", async () => {
      const created = await service.createListing(owner,ORG,LISTING_INPUT,ctx)
      listingId = created.id
      assert.match(listingId,/^dajob_[A-Za-z0-9_-]+$/)
      assert.deepEqual({status:created.status,version:created.version},{status:"draft",version:1})
      const events = await db.unsafe(
        "select count(*)::int as n from da_job_board_audit_event where organization_id=$1 and action='listing.created'",
        [ORG],
      )
      const outboxes = await db.unsafe(
        `select count(*)::int as n
         from da_job_board_audit_outbox o
         join da_job_board_audit_event e on e.id=o.source_audit_event_id
         where o.source_module='dogruadres-job-board'
           and e.organization_id=$1 and e.action='listing.created' and e.target_id=$2`,
        [ORG,listingId],
      )
      assert.equal(events[0].n,1)
      assert.equal(outboxes[0].n,1)
    })

    await check("foreign or unlisted Company membership is denied by the Job Board transaction", async () => {
      await rejectsJob(service.organizationListings({...owner,organizationId:FOREIGN_ORG},FOREIGN_ORG,ctx),"ACCESS_DENIED")
      // The candidate has a valid Person record but no active membership in the Company.
      await rejectsJob(service.organizationListings({...owner,personId:CANDIDATE},ORG,ctx),"ACCESS_DENIED")
    })

    await check("route authorization is revalidated after personal and group permissions are revoked", async () => {
      const routeDecision = (action: "job.listings.manage" | "job.applications.read" | "job.applications.manage") =>
        db.begin(async (tx: Query) => authorizedJobOrganizationAction(
          contextFor(tx).transactionManager,
          "daomem_jobpg_permission_member",
          PERMISSION_MEMBER,
          ORG,
          "member",
          action,
        ))

      assert.equal(await routeDecision("job.listings.manage"), true)
      await db.unsafe("update da_organization_personal_permission set mode='deny',version=version+1 where id='daopp_jobpg_listing'")
      await rejectsJob(service.organizationListings(permissionMember,ORG,ctx),"ACCESS_DENIED")

      assert.equal(await routeDecision("job.applications.read"), true)
      await db.unsafe("update da_organization_personal_permission set mode='deny',version=version+1 where id='daopp_jobpg_read'")
      await rejectsJob(service.organizationApplicationInbox(permissionMember,ORG,ctx),"ACCESS_DENIED")

      await db.unsafe("update da_organization_personal_permission set mode='inherit',version=version+1 where id='daopp_jobpg_read'")
      assert.equal(await routeDecision("job.applications.read"), true)
      assert.equal(await routeDecision("job.applications.manage"), true)
      await db.unsafe("update da_organization_permission_group_member set deleted_at=clock_timestamp() where id='daopgm_jobpg_manage'")
      await rejectsJob(
        service.updateApplicationStatus(permissionMember,ORG,"dajapp_jobpg_revoked",1,"reviewing",ctx),
        "ACCESS_DENIED",
      )
      assert.equal((await service.organizationApplicationInbox(permissionMember,ORG,ctx)).length,0)
    })

    await check("listing moves draft -> moderation -> published", async () => {
      const submitted = await service.submitListing(owner,ORG,listingId,1,ctx)
      assert.deepEqual({status:submitted.status,version:submitted.version},{status:"pending_review",version:2})
      // Revocation between route authorization and service execution must be
      // observed by the transaction-level grant check.
      await db.unsafe("update da_platform_staff_grant set revoked_at=clock_timestamp() where id='dastaff_jobpg_moderator'")
      await rejectsJob(service.moderateListing(moderator,listingId,"approve",2,null,ctx),"ACCESS_DENIED")
      await db.unsafe("update da_platform_staff_grant set revoked_at=null where id='dastaff_jobpg_moderator'")
      const approved = await service.moderateListing(moderator,listingId,"approve",2,null,ctx)
      assert.deepEqual({status:approved.status,version:approved.version},{status:"published",version:3})
      const listing = await db.unsafe("select status,published_at from da_job_listing where id=$1",[listingId])
      assert.equal(listing[0].status,"published")
      assert.ok(listing[0].published_at)
    })

    await check("published preview is allow-listed and does not disclose full description", async () => {
      const previews = await service.candidatePreviews(CANDIDATE,undefined,ctx)
      assert.equal(previews.length,1)
      assert.equal(previews[0].id,listingId)
      assert.equal(previews[0].title,LISTING_INPUT.title)
      assert.equal("description" in previews[0],false)
      assert.equal("moderation_reason" in previews[0],false)
      await db.unsafe("update da_organization set status='suspended' where id=$1",[ORG])
      const hidden = await service.candidatePreviews(CANDIDATE,undefined,ctx)
      assert.equal(hidden.length,0,"inactive Organization listings must disappear from previews")
      await db.unsafe("update da_organization set status='active' where id=$1",[ORG])
    })

    await check("full listing is denied without authoritative real-person proof", async () => {
      await rejectsJob(service.fullListing(CANDIDATE,listingId,ctx),"REAL_PERSON_IDENTITY_REQUIRED")
    })

    let candidateProfileId = ""
    await check("candidate saves a Person-owned profile and structured employment history", async () => {
      const saved = await service.saveCandidateProfile(CANDIDATE,candidate,{
        summary:"Otomotiv yedek parça satış deneyimi.",
        no_prior_experience:false,
        expected_version:0,
        employment_history:[{
          employer_name:"PG16 Otomotiv",
          position_title:"Satış Danışmanı",
          start_date:"2023-01-01",
          end_date:"2024-06-30",
          description:"B2B satış ve ürün araştırması.",
        }],
      },ctx)
      assert.equal(saved.profile_completed,true)
      assert.equal(saved.version,1)
      candidateProfileId = saved.id
      const profile = await service.candidateProfile(CANDIDATE,ctx)
      assert.equal(profile.profile.summary,"Otomotiv yedek parça satış deneyimi.")
      assert.equal(profile.employment_history.length,1)
      assert.equal(profile.employment_history[0].employer_name,"PG16 Otomotiv")
      assert.equal(profile.employment_history[0].position_title,"Satış Danışmanı")
    })

    await check("real-person proof is required; saved phone syntax is a separate application gate", async () => {
      await db.unsafe(
        "insert into da_job_real_person_proof(id,person_id,provider,provider_reference_hash,verified_at) values ('dajid_jobpg_candidate',$1,'test-provider','sha256-jobpg-candidate',clock_timestamp())",
        [CANDIDATE],
      )
      await rejectsJob(service.apply(CANDIDATE,candidate,listingId,ctx),"PHONE_REQUIRED")
      await db.unsafe("update da_person set mobile_phone='+905555123456' where id=$1",[CANDIDATE])
      await db.unsafe("update da_organization set status='suspended' where id=$1",[ORG])
      await rejectsJob(service.fullListing(CANDIDATE,listingId,ctx),"NOT_FOUND")
      await rejectsJob(service.apply(CANDIDATE,candidate,listingId,ctx),"NOT_FOUND")
      await db.unsafe("update da_organization set status='active' where id=$1",[ORG])
      const detail = await service.fullListing(CANDIDATE,listingId,ctx)
      assert.equal(detail.id,listingId)
      assert.equal(detail.description,LISTING_INPUT.description)
    })

    await check("concurrent first-time candidate profile writes commit exactly once and map the unique loser to conflict", async () => {
      const racePerson = "daprs_jobpg_race"
      const raceActor = { personId:racePerson,actorType:"user" as const,actorId:"usr_jobpg_race" }
      const input = {
        summary:"Concurrent profile fixture",
        no_prior_experience:true,
        expected_version:0,
        employment_history:[],
      }
      const results = await Promise.allSettled([
        service.saveCandidateProfile(racePerson,raceActor,input,ctx),
        service.saveCandidateProfile(racePerson,raceActor,input,ctx),
      ])
      const fulfilled = results.filter(result=>result.status==="fulfilled")
      const rejected = results.filter(result=>result.status==="rejected")
      assert.equal(fulfilled.length,1)
      assert.equal(rejected.length,1)
      assert.ok((rejected[0] as PromiseRejectedResult).reason instanceof JobBoardError)
      assert.equal((rejected[0] as PromiseRejectedResult).reason.code,"CONFLICT")
      const rows = await db.unsafe("select count(*)::int as n, max(version)::int as version from da_job_candidate_profile where person_id=$1 and deleted_at is null",[racePerson])
      assert.equal(rows[0].n,1)
      assert.equal(rows[0].version,1)
    })

    let applicationId = ""
    await check("candidate submits exactly one application linked to the Person profile version", async () => {
      const submitted = await service.apply(CANDIDATE,candidate,listingId,ctx)
      applicationId = submitted.id
      assert.match(applicationId,/^dajapp_[A-Za-z0-9_-]+$/)
      assert.equal(submitted.status,"submitted")
      await rejectsJob(service.apply(CANDIDATE,candidate,listingId,ctx),"CONFLICT")
      const rows = await db.unsafe(
        "select count(*)::int as n,min(candidate_profile_id) as candidate_profile_id,min(profile_version_at_submission)::int as profile_version from da_job_application where listing_id=$1 and person_id=$2",
        [listingId,CANDIDATE],
      )
      assert.equal(rows[0].n,1)
      assert.equal(rows[0].candidate_profile_id,candidateProfileId)
      assert.equal(rows[0].profile_version,1)
    })

    await check("only the listing Organization can read its applicants and their submission profile", async () => {
      const apps = await service.organizationApplications(owner,ORG,listingId,ctx)
      assert.equal(apps.length,1)
      assert.equal(apps[0].id,applicationId)
      assert.equal(apps[0].candidate_name,"PG16 Candidate")
      assert.equal(apps[0].candidate_phone,"+905555123456")
      assert.equal(apps[0].phone_verified,false)
      const work = typeof apps[0].employment_history==="string"
        ? JSON.parse(apps[0].employment_history) : apps[0].employment_history
      assert.equal(work.length,1)
      assert.equal(work[0].employer_name,"PG16 Otomotiv")

      // Preserve the Organization-wide inbox for application readers without
      // weakening tenant scope or requiring listing-edit permission.
      const inbox = await service.organizationApplicationInbox(owner,ORG,ctx)
      assert.equal(inbox.length,1)
      assert.equal(inbox[0].id,applicationId)
      assert.equal(inbox[0].listing_id,listingId)
      assert.equal(inbox[0].listing_title,LISTING_INPUT.title)
      assert.equal(inbox[0].candidate_name,"PG16 Candidate")
      await rejectsJob(
        service.organizationApplications({...owner,organizationId:FOREIGN_ORG},FOREIGN_ORG,listingId,ctx),
        "ACCESS_DENIED",
      )
      await rejectsJob(
        service.organizationApplicationInbox({...owner,organizationId:FOREIGN_ORG},FOREIGN_ORG,ctx),
        "ACCESS_DENIED",
      )
    })

    await check("an Organization reads the profile version captured at submission after the Person updates their current profile", async () => {
      const updated = await service.saveCandidateProfile(CANDIDATE,candidate,{
        summary:"Güncellenmiş aday özeti; yalnız yeni başvurulara uygulanır.",
        no_prior_experience:false,
        expected_version:1,
        employment_history:[{
          employer_name:"Yeni İşveren",
          position_title:"Kıdemli Satış Uzmanı",
          start_date:"2024-07-01",
          end_date:null,
          description:"Güncel iş deneyimi.",
        }],
      },ctx)
      assert.equal(updated.version,2)

      const current = await service.candidateProfile(CANDIDATE,ctx)
      assert.equal(current.profile.version,2)
      assert.equal(current.profile.summary,"Güncellenmiş aday özeti; yalnız yeni başvurulara uygulanır.")
      assert.equal(current.employment_history.length,1)
      assert.equal(current.employment_history[0].employer_name,"Yeni İşveren")

      const applicationView = await service.organizationApplications(owner,ORG,listingId,ctx)
      assert.equal(applicationView.length,1)
      assert.equal(applicationView[0].profile_version,1)
      assert.equal(applicationView[0].candidate_summary,"Otomotiv yedek parça satış deneyimi.")
      const submittedHistory = typeof applicationView[0].employment_history==="string"
        ? JSON.parse(applicationView[0].employment_history) : applicationView[0].employment_history
      assert.equal(submittedHistory.length,1)
      assert.equal(submittedHistory[0].employer_name,"PG16 Otomotiv")
    })

    await check("submitted profile versions and employment history reject UPDATE DELETE and TRUNCATE", async () => {
      const versions = await db.unsafe(
        "select id from da_job_candidate_profile_version where profile_id=$1 and person_id=$2 order by version",
        [candidateProfileId,CANDIDATE],
      )
      assert.equal(versions.length,2)
      const firstVersionId=versions[0].id
      await assert.rejects(
        db.unsafe("update da_job_candidate_profile_version set summary='rewritten' where id=$1",[firstVersionId]),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("update da_job_candidate_profile_version set deleted_at=clock_timestamp() where id=$1",[firstVersionId]),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("delete from da_job_candidate_profile_version where id=$1",[firstVersionId]),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("update da_job_candidate_employment set deleted_at=clock_timestamp() where profile_id=$1 and profile_version=1",[candidateProfileId]),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("delete from da_job_candidate_employment where profile_id=$1 and profile_version=1",[candidateProfileId]),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("truncate da_job_candidate_employment"),
        /DA-JOB candidate snapshots are immutable/,
      )
      await assert.rejects(
        db.unsafe("truncate da_job_application,da_job_candidate_employment,da_job_candidate_profile_version"),
        /DA-JOB candidate snapshots are immutable/,
      )
    })

    await check("application status uses optimistic version and audited transitions", async () => {
      const reviewing = await service.updateApplicationStatus(owner,ORG,applicationId,1,"reviewing",ctx)
      assert.deepEqual({status:reviewing.status,version:reviewing.version},{status:"reviewing",version:2})
      const accepted = await service.updateApplicationStatus(owner,ORG,applicationId,2,"accepted",ctx)
      assert.deepEqual({status:accepted.status,version:accepted.version},{status:"accepted",version:3})
      await rejectsJob(service.updateApplicationStatus(owner,ORG,applicationId,2,"rejected",ctx),"CONFLICT")
    })

    await check("published edit is returned to moderation before it can go live again", async () => {
      const updated = await service.updateListing(owner,ORG,listingId,3,UPDATED_LISTING_INPUT,ctx)
      assert.deepEqual({status:updated.status,version:updated.version},{status:"pending_review",version:4})
      const afterEdit = await db.unsafe("select published_at,status from da_job_listing where id=$1",[listingId])
      assert.equal(afterEdit[0].status,"pending_review")
      assert.equal(afterEdit[0].published_at,null)
      const reapproved = await service.moderateListing(moderator,listingId,"approve",4,null,ctx)
      assert.deepEqual({status:reapproved.status,version:reapproved.version},{status:"published",version:5})
    })

    await check("Owner closes a published listing and Platform moderation queue retains the closed record", async () => {
      const closed = await service.closeListing(owner,ORG,listingId,5,ctx)
      assert.deepEqual({status:closed.status,version:closed.version},{status:"closed",version:6})
      const queue = await service.moderationQueue(moderator,ctx)
      assert.ok(queue.some((row: any) => row.id===listingId && row.status==="closed"))
      const resubmitted = await service.submitListing(owner,ORG,listingId,6,ctx)
      assert.deepEqual({status:resubmitted.status,version:resubmitted.version},{status:"pending_review",version:7})
      const reopened = await db.unsafe("select closed_at,status from da_job_listing where id=$1",[listingId])
      assert.equal(reopened[0].status,"pending_review")
      assert.equal(reopened[0].closed_at,null)
      const republished = await service.moderateListing(moderator,listingId,"approve",7,null,ctx)
      assert.deepEqual({status:republished.status,version:republished.version},{status:"published",version:8})
    })

    await check("every committed mutation has exactly one append-only audit source and outbox row", async () => {
      const events = await db.unsafe(
        "select organization_id,action,resource,role_context from da_job_board_audit_event where organization_id in ($1,'platform') order by created_at,id",
        [ORG],
      )
      const outboxes = await db.unsafe(
        "select source_audit_event_id,count(*)::int as n from da_job_board_audit_outbox group by source_audit_event_id",
      )
      assert.ok(events.some((row: any) => row.action==="candidate_profile.updated" && row.organization_id==="platform"))
      assert.ok(events.some((row: any) => row.action==="application.submitted" && row.role_context==="candidate"))
      assert.ok(events.some((row: any) => row.action==="listing.approved" && row.role_context==="platform_staff"))
      assert.ok(events.some((row: any) => row.action==="application.accepted" && row.resource==="job_application"))
      assert.equal(outboxes.length,events.length)
      assert.ok(outboxes.every((row: any) => row.n===1))
      const privacy = await db.unsafe(
        "select changed_fields::text as fields from da_job_board_audit_event where action='candidate_profile.updated'",
      )
      assert.ok(privacy.length)
      assert.equal(privacy.some((row: any) => String(row.fields).includes("Otomotiv yedek parça satış deneyimi.")),false)
    })

    await check("audit outbox claims, reads, defers, quarantines and acknowledges with a lease fence", async () => {
      const deferredClaim = await service.claimJobBoardAuditOutbox(ctx)
      assert.ok(deferredClaim)
      assert.equal(deferredClaim.attempt,1)
      const claimed = await service.readClaimedJobBoardAudit(deferredClaim,ctx)
      assert.equal(claimed.state,"valid")
      if (claimed.state==="valid") assert.equal(claimed.event.module,"dogruadres-job-board")
      const lost = await service.readClaimedJobBoardAudit({...deferredClaim,leaseToken:"wrong-lease"},ctx)
      assert.equal(lost.state,"lost")
      assert.equal(await service.deferJobBoardAudit(deferredClaim,"INDEX_UNAVAILABLE",ctx),true)

      const quarantinedClaim = await service.claimJobBoardAuditOutbox(ctx)
      assert.ok(quarantinedClaim)
      assert.equal(await service.quarantineJobBoardAudit(quarantinedClaim,"SOURCE_INVALID",ctx),true)

      const acknowledgedClaim = await service.claimJobBoardAuditOutbox(ctx)
      assert.ok(acknowledgedClaim)
      assert.equal(await service.acknowledgeJobBoardAudit(acknowledgedClaim,ctx),true)
    })

    process.stdout.write("PASS all "+count+" real PG16 DA-JOB checks\n")
  } finally {
    await db.close()
    if(databaseCreated) {
      await admin.unsafe('drop database "'+databaseName+'" with (force)')
    }
    await admin.close()
  }
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1)})
