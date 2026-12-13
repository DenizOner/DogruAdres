import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * HR module initial schema (product-owner approved scope, 2026-12-13).
 * Overlap safety is enforced by DB exclusion constraints (btree_gist), not
 * only application checks. No payroll, export, org-chart, shift or
 * performance structures exist by design.
 */
export class Migration20261213120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create extension if not exists "pgcrypto";`)
    this.addSql(`create extension if not exists "btree_gist";`)

    this.addSql(`create table if not exists "da_hr_employee" (
      "id" text not null,
      "organization_id" text not null,
      "org_contact_id" text not null,
      "linked_person_id" text,
      "employee_number" text not null,
      "status" text not null default 'active' check ("status" in ('active','left')),
      "notes" text,
      "client_mutation_id" text,
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_hr_employee_pkey" primary key ("id"),
      constraint "da_hr_employee_number_nonempty" check (length(btrim("employee_number")) > 0)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_number_live" ON "da_hr_employee" ("organization_id","employee_number") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_contact_live" ON "da_hr_employee" ("organization_id","org_contact_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_client_mutation_live" ON "da_hr_employee" ("organization_id","client_mutation_id") WHERE deleted_at IS NULL AND client_mutation_id IS NOT NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_status_live" ON "da_hr_employee" ("organization_id","status") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_linked_person_live" ON "da_hr_employee" ("organization_id","linked_person_id") WHERE deleted_at IS NULL AND linked_person_id IS NOT NULL;`)

    this.addSql(`create table if not exists "da_hr_employment_period" (
      "id" text not null,
      "organization_id" text not null,
      "employee_id" text not null,
      "department_id" text,
      "title_id" text,
      "start_date" timestamptz not null,
      "end_date" timestamptz,
      "end_reason" text,
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_hr_employment_period_pkey" primary key ("id"),
      constraint "da_hr_period_date_order" check ("end_date" is null or "end_date" >= "start_date")
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_period_org_employee_live" ON "da_hr_employment_period" ("organization_id","employee_id") WHERE deleted_at IS NULL;`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "EXC_da_hr_period_no_overlap";`)
    this.addSql(`alter table "da_hr_employment_period" add constraint "EXC_da_hr_period_no_overlap"
      exclude using gist ("employee_id" with =,
        daterange("start_date"::date, coalesce("end_date"::date, 'infinity'::date), '[]') with &&)
      where ("deleted_at" is null);`)

    this.addSql(`create table if not exists "da_hr_department" (
      "id" text not null, "organization_id" text not null, "name" text not null,
      "status" text not null default 'active' check ("status" in ('active','archived')),
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_department_pkey" primary key ("id"),
      constraint "da_hr_department_name_nonempty" check (length(btrim("name")) > 0)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_department_org_name_live" ON "da_hr_department" ("organization_id","name") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_title" (
      "id" text not null, "organization_id" text not null, "name" text not null,
      "status" text not null default 'active' check ("status" in ('active','archived')),
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_title_pkey" primary key ("id"),
      constraint "da_hr_title_name_nonempty" check (length(btrim("name")) > 0)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_title_org_name_live" ON "da_hr_title" ("organization_id","name") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_compensation" (
      "id" text not null, "organization_id" text not null, "employee_id" text not null,
      "kind" text not null check ("kind" in ('gross','net')),
      "amount_minor" integer not null, "currency" text not null,
      "effective_from" timestamptz not null, "effective_to" timestamptz,
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_compensation_pkey" primary key ("id"),
      constraint "da_hr_compensation_amount_positive" check ("amount_minor" > 0),
      constraint "da_hr_compensation_currency_len" check (length("currency") = 3),
      constraint "da_hr_compensation_date_order" check ("effective_to" is null or "effective_to" >= "effective_from")
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_compensation_org_employee_live" ON "da_hr_compensation" ("organization_id","employee_id") WHERE deleted_at IS NULL;`)
    this.addSql(`alter table "da_hr_compensation" drop constraint if exists "EXC_da_hr_compensation_no_overlap";`)
    this.addSql(`alter table "da_hr_compensation" add constraint "EXC_da_hr_compensation_no_overlap"
      exclude using gist ("employee_id" with =, "kind" with =,
        daterange("effective_from"::date, coalesce("effective_to"::date, 'infinity'::date), '[]') with &&)
      where ("deleted_at" is null);`)

    this.addSql(`create table if not exists "da_hr_leave_type" (
      "id" text not null, "organization_id" text not null, "name" text not null,
      "unit" text not null default 'days' check ("unit" in ('days','hours')),
      "paid" boolean not null default true, "active" boolean not null default true,
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_leave_type_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_leave_type_org_name_live" ON "da_hr_leave_type" ("organization_id","name") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_leave_request" (
      "id" text not null, "organization_id" text not null, "employee_id" text not null, "leave_type_id" text not null,
      "starts_at" timestamptz not null, "ends_at" timestamptz not null,
      "unit" text not null default 'day' check ("unit" in ('day','hour')),
      "quantity_minutes" integer not null, "reason" text,
      "status" text not null default 'pending' check ("status" in ('pending','approved','rejected','cancelled')),
      "decided_by_person_id" text, "decided_at" timestamptz, "decision_reason" text,
      "created_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_leave_request_pkey" primary key ("id"),
      constraint "da_hr_leave_req_range" check ("ends_at" >= "starts_at" and "quantity_minutes" > 0)
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_leave_req_org_employee_live" ON "da_hr_leave_request" ("organization_id","employee_id") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_leave_balance_entry" (
      "id" text not null, "organization_id" text not null, "employee_id" text not null, "leave_type_id" text not null,
      "kind" text not null check ("kind" in ('grant','adjustment','use','reversal')),
      "amount_minutes" integer not null, "source_request_id" text, "reason" text,
      "created_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_leave_balance_entry_pkey" primary key ("id"),
      constraint "da_hr_leave_bal_nonzero" check ("amount_minutes" <> 0),
      constraint "da_hr_leave_bal_use_negative" check ("kind" <> 'use' or "amount_minutes" < 0)
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_leave_bal_org_employee_live" ON "da_hr_leave_balance_entry" ("organization_id","employee_id","leave_type_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_leave_bal_source_kind_unique" ON "da_hr_leave_balance_entry" ("source_request_id","kind") WHERE deleted_at IS NULL AND source_request_id IS NOT NULL;`)

    this.addSql(`create table if not exists "da_hr_document" (
      "id" text not null, "organization_id" text not null, "employee_id" text not null, "employment_period_id" text,
      "category" text not null default 'other' check ("category" in ('contract','certificate','policy_ack','other')),
      "title" text not null,
      "status" text not null default 'active' check ("status" in ('active','archived')),
      "current_version_number" integer not null default 0,
      "created_by_person_id" text not null, "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_document_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_document_org_employee_live" ON "da_hr_document" ("organization_id","employee_id") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_document_version" (
      "id" text not null, "organization_id" text not null, "document_id" text not null,
      "version_number" integer not null, "storage_key" text, "content_type" text,
      "size_bytes" integer, "sha256" text, "uploaded_by_person_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_document_version_pkey" primary key ("id"),
      constraint "da_hr_doc_version_number_positive" check ("version_number" > 0),
      constraint "da_hr_doc_version_sha_shape" check ("sha256" is null or "sha256" ~ '^[a-f0-9]{64}$')
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_doc_version_doc_number_unique" ON "da_hr_document_version" ("document_id","version_number") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_hr_audit_event" (
      "id" text not null,
      "module" text not null default 'dogruadres-hr' check ("module" in ('dogruadres-hr')),
      "organization_id" text not null, "actor_person_id" text not null,
      "actor_type" text not null check ("actor_type" in ('user','member','customer')),
      "actor_id" text not null,
      "role_context" text not null check ("role_context" in ('owner','admin','member')),
      "action" text not null check ("action" in ('employee.created','employee.updated','employee.person_linked','employment_period.opened','employment_period.closed','department.created','department.updated','department.archived','title.created','title.updated','title.archived','compensation.created','compensation.closed','leave_type.created','leave_type.updated','leave.requested','leave.approved','leave.rejected','leave.cancelled','leave.balance_adjusted','document.created','document.version_added','document.archived')),
      "resource" text not null, "target_id" text not null,
      "occurred_at" timestamptz not null, "changed_fields" jsonb not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_audit_event_pkey" primary key ("id")
    );`)

    this.addSql(`create table if not exists "da_hr_audit_outbox" (
      "id" text not null, "source_audit_event_id" text not null,
      "source_module" text not null default 'dogruadres-hr' check ("source_module" in ('dogruadres-hr')),
      "envelope_version" integer not null default 1, "envelope" jsonb not null,
      "status" text not null default 'pending' check ("status" in ('pending','delivered','quarantined')),
      "attempt_count" integer not null default 0, "next_attempt_at" timestamptz,
      "lease_token" text, "lease_expires_at" timestamptz, "delivered_at" timestamptz,
      "last_error_code" text check ("last_error_code" in ('SOURCE_INVALID','ENVELOPE_INVALID','INDEX_CONFLICT','INDEX_UNAVAILABLE','ATTEMPTS_EXHAUSTED','RECONCILIATION_DEFERRED')),
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz,
      constraint "da_hr_audit_outbox_pkey" primary key ("id"),
      constraint "da_hr_outbox_attempt_bounds" check ("attempt_count" between 0 and 5)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_outbox_source_unique" ON "da_hr_audit_outbox" ("source_module","source_audit_event_id");`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_outbox_delivery_due" ON "da_hr_audit_outbox" ("status","next_attempt_at","lease_expires_at","created_at","id");`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "da_hr_audit_outbox" cascade;`)
    this.addSql(`drop table if exists "da_hr_audit_event" cascade;`)
    this.addSql(`drop table if exists "da_hr_document_version" cascade;`)
    this.addSql(`drop table if exists "da_hr_document" cascade;`)
    this.addSql(`drop table if exists "da_hr_leave_balance_entry" cascade;`)
    this.addSql(`drop table if exists "da_hr_leave_request" cascade;`)
    this.addSql(`drop table if exists "da_hr_leave_type" cascade;`)
    this.addSql(`drop table if exists "da_hr_compensation" cascade;`)
    this.addSql(`drop table if exists "da_hr_title" cascade;`)
    this.addSql(`drop table if exists "da_hr_department" cascade;`)
    this.addSql(`drop table if exists "da_hr_employment_period" cascade;`)
    this.addSql(`drop table if exists "da_hr_employee" cascade;`)
  }
}
