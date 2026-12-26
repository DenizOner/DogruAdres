import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Preserve the Person-owned candidate profile version referenced at
 * application submission. The Organization reads that immutable version
 * through the application; profile data is not copied into Organization data.
 *
 * Existing pre-version applications are backfilled only when their submitted
 * version still equals the current profile version. If a historical version
 * cannot be reconstructed, the migration fails instead of silently displaying
 * the wrong or fabricated candidate information.
 */
export class Migration20261226130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`do $migration$
      begin
        if exists (
          select 1
          from da_job_application a
          where a.deleted_at is null
            and (
              select count(*)
              from da_job_candidate_profile p
              where p.person_id=a.person_id
                and p.version=a.profile_version_at_submission
            ) <> 1
        ) then
          raise exception 'DA-JOB profile history cannot be reconstructed safely; reconcile applications before enabling immutable profile versions';
        end if;
      end;
      $migration$;`)

    this.addSql(`create table if not exists "da_job_candidate_profile_version" (
      "id" text not null,
      "profile_id" text not null,
      "person_id" text not null,
      "version" integer not null,
      "summary" text,
      "no_prior_experience" boolean not null,
      "profile_completed_at" timestamptz,
      "retention_class" text not null default 'job-candidate-profile',
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_job_candidate_profile_version_pkey" primary key ("id"),
      constraint "da_job_candidate_profile_version_positive" check ("version">0),
      constraint "da_job_candidate_profile_version_profile_person_fk"
        foreign key ("profile_id","person_id")
        references "da_job_candidate_profile" ("id","person_id") on update cascade,
      constraint "da_job_candidate_profile_version_identity"
        unique ("profile_id","person_id","version")
    );`)

    this.addSql(`insert into "da_job_candidate_profile_version"
      ("id","profile_id","person_id","version","summary","no_prior_experience","profile_completed_at","retention_class")
      select 'dajcpv_' || replace(gen_random_uuid()::text,'-',''),
        p.id,p.person_id,p.version,p.summary,p.no_prior_experience,p.profile_completed_at,p.retention_class
      from da_job_candidate_profile p
      on conflict ("profile_id","person_id","version") do nothing;`)

    this.addSql(`alter table "da_job_candidate_employment"
      add column "profile_version" integer;`)
    this.addSql(`update da_job_candidate_employment e
      set profile_version=p.version
      from da_job_candidate_profile p
      where p.id=e.profile_id and p.person_id=e.person_id;`)
    this.addSql(`alter table "da_job_candidate_employment"
      alter column "profile_version" set not null;`)
    this.addSql(`alter table "da_job_candidate_employment"
      add constraint "da_job_candidate_employment_profile_version_positive"
      check ("profile_version">0);`)
    this.addSql(`alter table "da_job_candidate_employment"
      add constraint "da_job_candidate_employment_profile_version_fk"
      foreign key ("profile_id","person_id","profile_version")
      references "da_job_candidate_profile_version" ("profile_id","person_id","version")
      on update cascade;`)
    this.addSql(`drop index if exists "IDX_da_job_candidate_employment_profile_live";`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_employment_profile_version_live"
      on da_job_candidate_employment("profile_id","profile_version","sort_order")
      where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_profile_version_person"
      on da_job_candidate_profile_version("person_id","version");`)

    this.addSql(`alter table "da_job_application" add column "candidate_profile_id" text;`)
    this.addSql(`update da_job_application a
      set candidate_profile_id=p.id
      from da_job_candidate_profile p
      where p.person_id=a.person_id
        and p.version=a.profile_version_at_submission;`)
    this.addSql(`alter table "da_job_application"
      alter column "candidate_profile_id" set not null;`)
    this.addSql(`alter table "da_job_application"
      add constraint "da_job_application_profile_version_fk"
      foreign key ("candidate_profile_id","person_id","profile_version_at_submission")
      references "da_job_candidate_profile_version" ("profile_id","person_id","version")
      on update cascade;`)
    this.addSql(`create index if not exists "IDX_da_job_application_profile_version"
      on da_job_application("candidate_profile_id","person_id","profile_version_at_submission")
      where deleted_at is null;`)
  }

  override async down(): Promise<void> {
    // Profile versions are personal records referenced by applications.
    // Destructive rollback requires the approved #589 retention/erasure flow.
    throw new Error("DA-JOB candidate profile versions require the approved #589 retention and erasure process before schema removal")
  }
}
