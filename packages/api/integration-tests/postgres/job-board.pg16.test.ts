/**
 * DA-JOB end-to-end domain acceptance on the task-owned disposable PostgreSQL 16.
 * Uses real Foundation and Job Board migration DDL plus production module SQL.
 * Provider identity is seeded directly only as a disposable test fixture.
 */
import assert from "node:assert/strict"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261028150000 } from "../../src/modules/dogruadres-access/migrations/Migration20261028150000"
import { Migration20261103200000 } from "../../src/modules/dogruadres-access/migrations/Migration20261103200000"
import { Migration20261209130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261209130000"
import { Migration20261211130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261211130000"
import { Migration20261111110000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111110000"
import { Migration20261111170000 } from "../../src/modules/dogruadres-access/migrations/Migration20261111170000"
import { Migration20261125120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261125120000"
import { Migration20261212000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261212000000"
import { Migration20261225130000 } from "../../src/modules/dogruadres-job-board/migrations/Migration20261225130000"
import { Migration20261018010000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261018010000"
import { Migration20261130000000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261130000000"
import { Migration20261203000000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261203000000"
import { Migration20261203010000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261203010000"
import { Migration20261205020000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261205020000"
import { Migration20261213140000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261213140000"
import { Migration20261225140000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261225140000"
import JobBoardModuleService from "../../src/modules/dogruadres-job-board/service"
import { projectJobBoardAuditEvent } from "../../src/modules/dogruadres-audit-index/envelope"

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

const ORG = "daorg_job_board"
const OWNER = "daprs_job_owner"
const CANDIDATE = "daprs_job_candidate"
const MODERATOR = "daprs_job_moderator"
const OWNER_MEMBERSHIP = "daomem_job_owner"
const ACTOR = { organizationId: ORG, personId: OWNER, actorType: "user" as const, actorId: "user_job_owner", role: "owner" as const }
const CANDIDATE_ACTOR = { personId: CANDIDATE, actorType: "user" as const, actorId: "user_job_candidate" }
const MODERATOR_ACTOR = { personId: MODERATOR, actorType: "user" as const, actorId: "user_job_moderator", role: "platform_staff" as const }

async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const migration = new Ctor()
  const statements: string[] = []
  migration.addSql = (statement: string) => statements.push(statement)
  await migration.up()
  for (const statement of statements) await tx.unsafe(statement)
}
function sql(tx: Query, statement: string, params: unknown[] = []) {
  let index = 0
  const postgresStatement = statement.replace(/\?/g, () => "$" + ++index)
  assert.equal(index, params.length, "SQL bind count")
  return tx.unsafe(postgresStatement, params)
}
function makeContext(tx: Query) {
  return { transactionManager: {
    execute: (statement: string, params: unknown[] = []) => sql(tx, statement, params),
    flush: async () => undefined,
  } } as any
}
function makeService() {
  return Object.create(JobBoardModuleService.prototype) as JobBoardModuleService
}

async function main() {
  let count = 0
  const check = async (name: string, run: () => Promise<void>) => {
    await run()
    count++
    process.stdout.write("PASS real PG16 DA-JOB: " + name + "\n")
  }
  try {
    const identity = (await db.unsafe("select current_database() as name,current_setting('server_version_num') as ver"))[0]
    assert.equal(identity.name, "mfa_ci_ephemeral")
    assert.match(identity.ver, /^16\d{4}$/)
    await db.unsafe("drop schema if exists public cascade")
    await db.unsafe("create schema public")
    assert.equal((await db.unsafe("select to_regclass('da_person') as t"))[0].t, null)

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
      await migrate(tx, Migration20261111110000)
      await migrate(tx, Migration20261111170000)
      await migrate(tx, Migration20261125120000)
      await tx.unsafe(
        "insert into da_person(id,display_name,mobile_phone) values ($1,'Job Board Owner',null),($2,'Job Board Candidate','+905551112233'),($3,'Job Board Moderator',null)",
        [OWNER,CANDIDATE,MODERATOR],
      )
      await tx.unsafe("insert into da_organization(id,name) values ($1,'Job Board Organization')",[ORG])
      await tx.unsafe(
        "insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner) values ($1,$2,$3,'owner','active',true)",
        [OWNER_MEMBERSHIP,ORG,OWNER],
      )
      await tx.unsafe(
        "insert into da_audit_event(id,actor_person_id,actor_type,actor_id,role_context,organization_id,action,module,resource,target_id,occurred_at,created_at,updated_at) values ('daaud_job_org_provision',$1,'user','user_job_moderator','platform_staff',$2,'organization.provisioned','dogruadres-access','organization',$2,now(),now(),now())",
        [MODERATOR,ORG],
      )
      await tx.unsafe(
        "insert into da_security_outbox(id,audit_event_id,created_at) values ('security_job_org_provision','daaud_job_org_provision',now())",
      )
      await migrate(tx, Migration20261212000000)
      await migrate(tx, Migration20261225130000)
      await migrate(tx, Migration20261018010000)
      await migrate(tx, Migration20261130000000)
      await migrate(tx, Migration20261203000000)
      await migrate(tx, Migration20261203010000)
      await migrate(tx, Migration20261205020000)
      await migrate(tx, Migration20261213140000)
      await migrate(tx, Migration20261225140000)
    })

    const service = makeService()
    let listingId = ""

    await check("migration creates all DA-JOB aggregates, composite FKs and delivery index", async () => {
      const tables = await db.unsafe(
        "select to_regclass('da_job_listing') as listing,to_regclass('da_job_candidate_profile') as profile,to_regclass('da_job_candidate_employment') as employment,to_regclass('da_job_application') as application,to_regclass('da_job_real_person_proof') as proof,to_regclass('da_job_audit_event') as event,to_regclass('da_job_audit_outbox') as outbox",
      )
      assert.deepEqual(tables[0], {
        listing:"da_job_listing",profile:"da_job_candidate_profile",employment:"da_job_candidate_employment",
        application:"da_job_application",proof:"da_job_real_person_proof",event:"da_job_audit_event",outbox:"da_job_audit_outbox",
      })
      const constraints = await db.unsafe(
        "select conname from pg_constraint where conname in ('da_job_application_listing_org_fk','da_job_candidate_employment_profile_person_fk') order by conname",
      )
      assert.deepEqual(constraints.map((x:any)=>x.conname),[
        "da_job_application_listing_org_fk","da_job_candidate_employment_profile_person_fk",
      ])
      const indexes = await db.unsafe("select indexname from pg_indexes where indexname='IDX_da_job_audit_outbox_delivery_due'")
      assert.equal(indexes.length,1)
      const migration = new Migration20261225130000()
      migration.addSql = () => { throw new Error("down() must not emit destructive SQL") }
      await assert.rejects(migration.down(),/retain tables pending an approved retention and disposal plan/)
    })

    await check("foreign Organization scope cannot create listings", async () => {
      await assert.rejects(
        db.begin(async (tx: Query) => service.createListing(
          { ...ACTOR, organizationId:"daorg_foreign" } as any,
          "daorg_foreign",
          { title:"Mechanic",summary:"Workshop",description:"Detailed description",employment_type:"full_time",workplace_type:"on_site",location:"Istanbul" },
          makeContext(tx),
        )),
        (error:any) => error?.code === "ACCESS_DENIED",
      )
    })

    await db.begin(async (tx: Query) => {
      const result: any = await service.createListing(ACTOR,ORG,{
        title:"Otomotiv teknisyeni",summary:"Yetkili servis tecrübesi",
        description:"Teknik servis ve bakım süreçlerinde görev alacak.",
        employment_type:"full_time",workplace_type:"on_site",location:"İstanbul",
      },makeContext(tx))
      listingId = result.id
      assert.equal(result.status,"draft")
      assert.equal(result.version,1)
    })

    await check("listing lifecycle is draft → pending_review → published with optimistic version", async () => {
      const submitted:any = await db.begin(async (tx: Query) =>
        service.submitListing(ACTOR,ORG,listingId,1,makeContext(tx)))
      assert.deepEqual(submitted,{id:listingId,status:"pending_review",version:2})
      const approved:any = await db.begin(async (tx: Query) =>
        service.moderateListing(MODERATOR_ACTOR,listingId,"approve",2,null,makeContext(tx)))
      assert.deepEqual(approved,{id:listingId,status:"published",version:3})
      await assert.rejects(
        db.begin(async (tx: Query) => service.moderateListing(MODERATOR_ACTOR,listingId,"suspend",2,"Gerekçeli askı",makeContext(tx))),
        (error:any) => error?.code === "CONFLICT",
      )
    })

    await check("candidate preview omits description and real-person proof gates full content", async () => {
      const preview:any[] = await db.begin(async (tx: Query) =>
        service.candidatePreviews(CANDIDATE,undefined,makeContext(tx)))
      assert.equal(preview.length,1)
      assert.equal(preview[0].id,listingId)
      assert.equal("description" in preview[0],false)
      await assert.rejects(
        db.begin(async (tx: Query) => service.fullListing(CANDIDATE,listingId,makeContext(tx))),
        (error:any) => error?.code === "REAL_PERSON_IDENTITY_REQUIRED",
      )
      await assert.rejects(
        db.begin(async (tx: Query) => service.apply(CANDIDATE,CANDIDATE_ACTOR,listingId,makeContext(tx))),
        (error:any) => error?.code === "REAL_PERSON_IDENTITY_REQUIRED",
      )
      await db.unsafe(
        "insert into da_job_real_person_proof(id,person_id,provider,provider_reference_hash,verified_at,retention_class) values ('dajid_job_candidate',$1,'ci-fixture',$2,now(),'job-identity-proof')",
        [CANDIDATE,"a".repeat(64)],
      )
      const full:any = await db.begin(async (tx: Query) =>
        service.fullListing(CANDIDATE,listingId,makeContext(tx)))
      assert.equal(full.description,"Teknik servis ve bakım süreçlerinde görev alacak.")
    })

    await check("candidate profile persists its own versioned job history", async () => {
      const saved:any = await db.begin(async (tx: Query) =>
        service.saveCandidateProfile(CANDIDATE,CANDIDATE_ACTOR,{
          summary:"Servis bakım alanında deneyimli.",
          no_prior_experience:false,expected_version:0,
          employment_history:[{
            employer_name:"Örnek Servis",position_title:"Teknisyen",
            start_date:"2022-01-01",end_date:null,description:"Bakım ve onarım süreçleri.",
          }],
        },makeContext(tx)))
      assert.equal(saved.version,1)
      assert.equal(saved.profile_completed,true)
      const profile:any = await db.begin(async (tx: Query) =>
        service.candidateProfile(CANDIDATE,makeContext(tx)))
      assert.equal(profile.profile.summary,"Servis bakım alanında deneyimli.")
      assert.equal(profile.employment_history.length,1)
      assert.equal(profile.employment_history[0].employer_name,"Örnek Servis")
      await assert.rejects(
        db.begin(async (tx: Query) => service.saveCandidateProfile(CANDIDATE,CANDIDATE_ACTOR,{
          summary:"Eski sürüm",no_prior_experience:false,expected_version:0,
          employment_history:[{
            employer_name:"Örnek Servis",position_title:"Teknisyen",
            start_date:"2022-01-01",end_date:null,
          }],
        },makeContext(tx))),
        (error:any) => error?.code === "CONFLICT",
      )
    })

    let applicationId = ""
    await check("application persists only after proof, phone and completed profile", async () => {
      const result:any = await db.begin(async (tx: Query) =>
        service.apply(CANDIDATE,CANDIDATE_ACTOR,listingId,makeContext(tx)))
      applicationId = result.id
      assert.equal(result.status,"submitted")
      await assert.rejects(
        db.begin(async (tx: Query) => service.apply(CANDIDATE,CANDIDATE_ACTOR,listingId,makeContext(tx))),
        (error:any) => error?.code === "CONFLICT",
      )
      const rows=await db.unsafe("select organization_id,person_id,listing_id,status,profile_version_at_submission from da_job_application where id=$1",[applicationId])
      assert.equal(rows.length,1)
      assert.equal(rows[0].organization_id,ORG)
      assert.equal(rows[0].person_id,CANDIDATE)
      assert.equal(rows[0].listing_id,listingId)
      assert.equal(rows[0].profile_version_at_submission,1)
    })

    await check("Organization applicant list and status update remain tenant-scoped", async () => {
      const apps:any[] = await db.begin(async (tx: Query) =>
        service.organizationApplications(ACTOR,ORG,listingId,makeContext(tx)))
      assert.equal(apps.length,1)
      assert.equal(apps[0].candidate_name,"Job Board Candidate")
      assert.equal(apps[0].candidate_phone,"+905551112233")
      assert.equal(apps[0].employment_history[0].employer_name,"Örnek Servis")
      await assert.rejects(
        db.begin(async (tx: Query) => service.organizationApplications(ACTOR,"daorg_foreign",listingId,makeContext(tx))),
        (error:any) => error?.code === "ACCESS_DENIED",
      )
      const inbox:any[] = await db.begin(async (tx: Query) =>
        service.organizationApplicationInbox(ACTOR,ORG,makeContext(tx)))
      assert.equal(inbox.length,1)
      assert.equal(inbox[0].listing_title,"Otomotiv teknisyeni")
      const status:any = await db.begin(async (tx: Query) =>
        service.updateApplicationStatus(ACTOR,ORG,applicationId,1,"reviewing",makeContext(tx)))
      assert.deepEqual(status,{id:applicationId,status:"reviewing",version:2})
    })

    await check("every mutation has exactly one domain audit event and outbox entry", async () => {
      const rows=await db.unsafe(
        "select (select count(*)::int from da_job_audit_event where deleted_at is null) as events,(select count(*)::int from da_job_audit_outbox where deleted_at is null) as outboxes",
      )
      assert.equal(rows[0].events,6)
      assert.equal(rows[0].outboxes,6)
      const personal=await db.unsafe(
        "select module,organization_id,role_context,action,changed_fields::text as changed_fields from da_job_audit_event where action='job.candidate_profile_updated'",
      )
      assert.equal(personal.length,1)
      assert.equal(personal[0].organization_id,null)
      assert.equal(personal[0].role_context,"candidate")
      assert.ok(!String(personal[0].changed_fields).includes("Örnek Servis"))
      const outbox=await db.unsafe("select status,source_module,envelope_version from da_job_audit_outbox order by created_at,id")
      assert.equal(outbox.length,6)
      assert.ok(outbox.every((row:any)=>row.source_module==="dogruadres-job-board"&&row.envelope_version===1&&row.status==="pending"))
    })

    await check("leased audit event becomes a strict central projection before acknowledgement", async () => {
      const delivered = await db.begin(async (tx: Query) => {
        const context=makeContext(tx)
        const claim:any=await service.claimJobBoardAuditOutbox(context)
        assert.ok(claim?.id)
        const read:any=await service.readClaimedJobBoardAudit(claim,context)
        assert.equal(read.state,"valid")
        const envelope=projectJobBoardAuditEvent(read.event)
        assert.equal(envelope.source_module,"dogruadres-job-board")
        assert.ok(!JSON.stringify(envelope).includes("Örnek Servis"))
        assert.ok(!JSON.stringify(envelope).includes("+905551112233"))
        // Exercise the actual central Index source constraint/table after the
        // source envelope has passed its allowlist projection.
        await tx.unsafe(
          "insert into da_audit_index_entry(id,source_module,source_event_id,envelope_version,organization_id,actor_person_id,actor_type,actor_id,action,resource,target_id,occurred_at,indexed_at,envelope) values ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,now(),$12::jsonb)",
          ["daidx_job_board",envelope.source_module,envelope.source_event_id,envelope.organization_id,
            envelope.actor.person_id,envelope.actor.type,envelope.actor.id,envelope.action,
            envelope.resource,envelope.target_id,envelope.occurred_at,JSON.stringify(envelope)],
        )
        assert.equal(await service.acknowledgeJobBoardAudit(claim,context),true)
        return claim.id
      })
      const rows=await db.unsafe("select status,delivered_at from da_job_audit_outbox where id=$1",[delivered])
      assert.equal(rows[0].status,"delivered")
      assert.ok(rows[0].delivered_at)
      const indexed=await db.unsafe(
        "select source_module,action,resource,organization_id,envelope::text as envelope from da_audit_index_entry where source_module='dogruadres-job-board' and source_event_id=(select source_audit_event_id from da_job_audit_outbox where id=$1)",
        [delivered],
      )
      assert.equal(indexed.length,1)
      assert.equal(indexed[0].source_module,"dogruadres-job-board")
      assert.equal(indexed[0].organization_id,ORG)
      assert.ok(!indexed[0].envelope.includes("Örnek Servis"))
      assert.ok(!indexed[0].envelope.includes("+905551112233"))
    })

    process.stdout.write("PASS all " + count + " real PG16 DA-JOB checks\n")
  } finally {
    await db.close()
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
