import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DA-JOB initial schema. Profile and application rows carry explicit
 * retention classes, but no expiry/deletion schedule is invented here:
 * the central #589 retention engine and policy remain prerequisites.
 *
 * Real-person proof is a provider-owned ledger with no public write route.
 * Until an approved provider adapter records evidence, full detail and
 * application operations fail closed.
 */
export class Migration20261225130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_job_listing" (
      "id" text not null, "organization_id" text not null,
      "title" text not null, "summary" text not null, "description" text not null,
      "employment_type" text not null check ("employment_type" in ('full_time','part_time','contract','temporary','internship')),
      "workplace_type" text not null check ("workplace_type" in ('on_site','hybrid','remote')),
      "location" text not null,
      "status" text not null default 'draft' check ("status" in ('draft','pending_review','published','rejected','closed','suspended','removed')),
      "version" integer not null default 1 check ("version" > 0),
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "submitted_at" timestamptz, "published_at" timestamptz, "closed_at" timestamptz,
      "moderated_by_person_id" text, "moderated_at" timestamptz, "moderation_reason" text,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz, constraint "da_job_listing_pkey" primary key ("id"),
      constraint "da_job_listing_title_nonempty" check (length(btrim("title")) > 0),
      constraint "da_job_listing_org_fk" foreign key ("organization_id") references "da_organization"("id") on update cascade,
      constraint "da_job_listing_id_org_unique" unique ("id","organization_id")
    );`)
    this.addSql(`create index if not exists "IDX_da_job_listing_org_status_live" on "da_job_listing" ("organization_id","status") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_listing_public_live" on "da_job_listing" ("status","published_at") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_candidate_profile" (
      "id" text not null, "person_id" text not null, "summary" text,
      "no_prior_experience" boolean not null default false, "profile_completed_at" timestamptz,
      "version" integer not null default 1 check ("version" > 0),
      "retention_class" text not null default 'job-candidate-profile',
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz, constraint "da_job_candidate_profile_pkey" primary key ("id"),
      constraint "da_job_candidate_profile_person_fk" foreign key ("person_id") references "da_person"("id") on update cascade,
      constraint "da_job_candidate_profile_id_person_unique" unique ("id","person_id")
    );`)
    this.addSql(`create unique index if not exists "IDX_da_job_candidate_profile_person_unique" on "da_job_candidate_profile" ("person_id") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_candidate_employment" (
      "id" text not null, "profile_id" text not null, "person_id" text not null,
      "employer_name" text not null, "position_title" text not null,
      "start_date" timestamptz not null, "end_date" timestamptz, "description" text,
      "sort_order" integer not null default 0,
      "retention_class" text not null default 'job-candidate-profile',
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz, constraint "da_job_candidate_employment_pkey" primary key ("id"),
      constraint "da_job_candidate_employment_date_order" check ("end_date" is null or "end_date" >= "start_date"),
      constraint "da_job_candidate_employment_employer_nonempty" check (length(btrim("employer_name")) > 0),
      constraint "da_job_candidate_employment_position_nonempty" check (length(btrim("position_title")) > 0),
      constraint "da_job_candidate_employment_profile_person_fk" foreign key ("profile_id","person_id") references "da_job_candidate_profile"("id","person_id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_employment_person_live" on "da_job_candidate_employment" ("person_id","sort_order") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_candidate_employment_profile_live" on "da_job_candidate_employment" ("profile_id","sort_order") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_real_person_proof" (
      "id" text not null, "person_id" text not null, "provider" text not null,
      "provider_reference_hash" text not null, "verified_at" timestamptz not null,
      "revoked_at" timestamptz, "retention_class" text not null default 'job-identity-proof', "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_job_real_person_proof_pkey" primary key ("id"),
      constraint "da_job_real_person_proof_person_fk" foreign key ("person_id") references "da_person"("id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_real_person_proof_person_live" on "da_job_real_person_proof" ("person_id","verified_at") where deleted_at is null and revoked_at is null;`)
    this.addSql(`create unique index if not exists "IDX_da_job_real_person_proof_provider_reference_unique" on "da_job_real_person_proof" ("provider","provider_reference_hash") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_application" (
      "id" text not null, "listing_id" text not null, "organization_id" text not null,
      "person_id" text not null, "status" text not null default 'submitted' check ("status" in ('submitted','reviewing','accepted','rejected','withdrawn')),
      "submitted_at" timestamptz not null, "profile_version_at_submission" integer not null,
      "version" integer not null default 1 check ("version" > 0),
      "retention_class" text not null default 'job-applications',
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz, constraint "da_job_application_pkey" primary key ("id"),
      constraint "da_job_application_listing_org_fk" foreign key ("listing_id","organization_id") references "da_job_listing"("id","organization_id") on update cascade,
      constraint "da_job_application_org_fk" foreign key ("organization_id") references "da_organization"("id") on update cascade,
      constraint "da_job_application_person_fk" foreign key ("person_id") references "da_person"("id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_application_org_listing_status" on "da_job_application" ("organization_id","listing_id","status") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_application_person_time" on "da_job_application" ("person_id","submitted_at") where deleted_at is null;`)
    this.addSql(`create unique index if not exists "IDX_da_job_application_listing_person_unique" on "da_job_application" ("listing_id","person_id") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_audit_event" (
      "id" text not null, "module" text not null default 'dogruadres-job-board' check ("module" in ('dogruadres-job-board')), "organization_id" text, "actor_person_id" text not null,
      "actor_type" text not null check ("actor_type" in ('user','member','customer')),
      "actor_id" text not null, "role_context" text not null,
      "action" text not null, "resource" text not null, "target_id" text not null,
      "changed_fields" jsonb not null, "occurred_at" timestamptz not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz, constraint "da_job_audit_event_pkey" primary key ("id"),
      constraint "da_job_audit_event_org_fk" foreign key ("organization_id") references "da_organization"("id") on update cascade,
      constraint "da_job_audit_event_person_fk" foreign key ("actor_person_id") references "da_person"("id") on update cascade
    );`)
    this.addSql(`create index if not exists "IDX_da_job_audit_event_org_time" on "da_job_audit_event" ("organization_id","occurred_at") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_da_job_audit_event_target" on "da_job_audit_event" ("resource","target_id") where deleted_at is null;`)

    this.addSql(`create table if not exists "da_job_audit_outbox" (
      "id" text not null, "source_audit_event_id" text not null,
      "source_module" text not null default 'dogruadres-job-board' check ("source_module" in ('dogruadres-job-board')),
      "envelope_version" integer not null default 1, "envelope" jsonb not null,
      "status" text not null default 'pending' check ("status" in ('pending','delivered','quarantined')),
      "attempt_count" integer not null default 0 check ("attempt_count" between 0 and 5),
      "next_attempt_at" timestamptz, "lease_token" text, "lease_expires_at" timestamptz,
      "delivered_at" timestamptz,
      "last_error_code" text check ("last_error_code" in ('SOURCE_INVALID','ENVELOPE_INVALID','INDEX_CONFLICT','INDEX_UNAVAILABLE','ATTEMPTS_EXHAUSTED','RECONCILIATION_DEFERRED')),
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_job_audit_outbox_pkey" primary key ("id"),
      constraint "da_job_audit_outbox_event_fk" foreign key ("source_audit_event_id") references "da_job_audit_event"("id") on update cascade
    );`)
    this.addSql(`create unique index if not exists "IDX_da_job_audit_outbox_source_unique" on "da_job_audit_outbox" ("source_module","source_audit_event_id");`)
    this.addSql(`create index if not exists "IDX_da_job_audit_outbox_delivery_due" on "da_job_audit_outbox" ("status","next_attempt_at","lease_expires_at","created_at","id");`)
  }

  override async down(): Promise<void> {
    throw new Error(
      "DA-JOB contains personal profiles, applications and audit evidence; retain tables pending an approved retention and disposal plan."
    )
  }
}
