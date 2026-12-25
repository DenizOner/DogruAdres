import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Job Board tables are separate from HR employee tables.
 * Candidate profile/employment rows are Person-owned; applications are
 * Organization-scoped and point back to the live Person profile.
 * Retention classes are labels only until central #589 policy is deployed;
 * this migration deliberately schedules no automatic deletion.
 * Real-person proof has no public write route; identity remains fail-closed.
 */
export class Migration20261225180000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_job_listing" (
      "id" text primary key,"organization_id" text not null,"title" text not null,"summary" text not null,
      "description" text not null,
      "employment_type" text not null check("employment_type" in ('full_time','part_time','contract','temporary','internship')),
      "workplace_type" text not null check("workplace_type" in ('on_site','hybrid','remote')),
      "location" text not null,
      "status" text not null default 'draft' check("status" in ('draft','pending_review','published','rejected','closed','suspended','removed')),
      "version" integer not null default 1 check("version">0),
      "created_by_person_id" text not null,"updated_by_person_id" text not null,
      "submitted_at" timestamptz,"published_at" timestamptz,"closed_at" timestamptz,
      "moderated_by_person_id" text,"moderated_at" timestamptz,"moderation_reason" text,
      "created_at" timestamptz not null default now(),"updated_at" timestamptz not null default now(),"deleted_at" timestamptz,
      constraint "da_job_listing_title_nonempty" check(length(btrim("title"))>0),
      constraint "da_job_listing_org_fk" foreign key("organization_id") references "da_organization"("id") on update cascade,
      constraint "da_job_listing_created_by_person_fk" foreign key("created_by_person_id") references "da_person"("id") on update cascade,
      constraint "da_job_listing_updated_by_person_fk" foreign key("updated_by_person_id") references "da_person"("id") on update cascade,
      constraint "da_job_listing_moderated_by_person_fk" foreign key("moderated_by_person_id") references "da_person"("id") on update cascade,
      constraint "da_job_listing_id_org_unique" unique("id","organization_id")
    );`)
    this.addSql(`create index if not exists "IDX_da_job_listing_org_status_live" on "da_job_listing"("organization_id","status") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_listing_public_live" on "da_job_listing"("status","published_at") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_candidate_profile" (
      "id" text primary key,"person_id" text not null,"summary" text,
      "no_prior_experience" boolean not null default false,"profile_completed_at" timestamptz,
      "version" integer not null default 1 check("version">0),
      "retention_class" text not null default 'job-candidate-profile',
      "created_at" timestamptz not null default now(),"updated_at" timestamptz not null default now(),"deleted_at" timestamptz,
      constraint "da_job_candidate_profile_person_fk" foreign key("person_id") references "da_person"("id") on update cascade,
      constraint "da_job_candidate_profile_id_person_unique" unique("id","person_id")
    );`)
    this.addSql(`create unique index if not exists "IDX_da_job_candidate_profile_person_unique" on "da_job_candidate_profile"("person_id") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_candidate_employment" (
      "id" text primary key,"profile_id" text not null,"person_id" text not null,
      "employer_name" text not null,"position_title" text not null,
      "start_date" timestamptz not null,"end_date" timestamptz,"description" text,"sort_order" integer not null default 0,
      "retention_class" text not null default 'job-candidate-profile',
      "created_at" timestamptz not null default now(),"updated_at" timestamptz not null default now(),"deleted_at" timestamptz,
      constraint "da_job_candidate_employment_date_order" check("end_date" is null or "end_date">="start_date"),
      constraint "da_job_candidate_employment_employer_nonempty" check(length(btrim("employer_name"))>0),
      constraint "da_job_candidate_employment_position_nonempty" check(length(btrim("position_title"))>0),
      constraint "da_job_candidate_employment_sort_order_nonnegative" check("sort_order">=0),
      constraint "da_job_candidate_employment_profile_person_fk" foreign key("profile_id","person_id") references "da_job_candidate_profile"("id","person_id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_employment_person_live" on "da_job_candidate_employment"("person_id","sort_order") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_employment_profile_live" on "da_job_candidate_employment"("profile_id","sort_order") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_real_person_proof" (
      "id" text primary key,"person_id" text not null,"provider" text not null,"provider_reference_hash" text not null,
      "verified_at" timestamptz not null,"revoked_at" timestamptz,
      "retention_class" text not null default 'job-identity-proof',
      "created_at" timestamptz not null default now(),"updated_at" timestamptz not null default now(),"deleted_at" timestamptz,
      constraint "da_job_real_person_proof_person_fk" foreign key("person_id") references "da_person"("id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_real_person_proof_person_live" on "da_job_real_person_proof"("person_id","verified_at") where deleted_at is null and revoked_at is null;`)
    this.addSql(`create unique index if not exists "IDX_da_job_real_person_proof_provider_reference_unique" on "da_job_real_person_proof"("provider","provider_reference_hash") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_application" (
      "id" text primary key,"listing_id" text not null,"organization_id" text not null,"person_id" text not null,
      "status" text not null default 'submitted' check("status" in ('submitted','reviewing','accepted','rejected','withdrawn')),
      "submitted_at" timestamptz not null,"profile_version_at_submission" integer not null check("profile_version_at_submission">0),
      "version" integer not null default 1 check("version">0),
      "retention_class" text not null default 'job-applications',
      "created_at" timestamptz not null default now(),"updated_at" timestamptz not null default now(),"deleted_at" timestamptz,
      constraint "da_job_application_listing_org_fk" foreign key("listing_id","organization_id") references "da_job_listing"("id","organization_id") on update cascade,
      constraint "da_job_application_org_fk" foreign key("organization_id") references "da_organization"("id") on update cascade,
      constraint "da_job_application_person_fk" foreign key("person_id") references "da_person"("id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_application_org_listing_status" on "da_job_application"("organization_id","listing_id","status") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_application_person_time" on "da_job_application"("person_id","submitted_at") where deleted_at is null;`)
    this.addSql(`create unique index if not exists "IDX_da_job_application_listing_person_unique" on "da_job_application"("listing_id","person_id") where deleted_at is null;`)
  }
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "da_job_application" cascade;`)
    this.addSql(`drop table if exists "da_job_real_person_proof" cascade;`)
    this.addSql(`drop table if exists "da_job_candidate_employment" cascade;`)
    this.addSql(`drop table if exists "da_job_candidate_profile" cascade;`)
    this.addSql(`drop table if exists "da_job_listing" cascade;`)
  }
}
