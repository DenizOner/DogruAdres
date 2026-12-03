import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261202000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table "da_org_contact" (
      "id" text not null,
      "organization_id" text not null,
      "person_id" text,
      "linked_membership_id" text,
      "contact_type" text check ("contact_type" in ('customer','supplier','employee','other')) not null default 'other',
      "display_name" text not null,
      "business_email" text,
      "business_phone" text,
      "tax_office" text,
      "tax_number" text,
      "notes" text,
      "status" text check ("status" in ('active','archived')) not null default 'active',
      "departed_at" timestamptz,
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_pkey" primary key ("id"),
      constraint "da_org_contact_display_name_nonempty" check (length(btrim("display_name")) > 0)
    );`)
    this.addSql(
      `CREATE INDEX "IDX_da_org_contact_org_status_live" ON "da_org_contact" ("organization_id", "status") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_org_contact_org_person_live" ON "da_org_contact" ("organization_id", "person_id") WHERE deleted_at IS NULL AND person_id IS NOT NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_deleted_at" ON "da_org_contact" ("deleted_at") WHERE deleted_at IS NULL;`
    )

    this.addSql(`create table "da_org_contact_audit_event" (
      "id" text not null,
      "module" text check ("module" in ('dogruadres-rehber')) not null default 'dogruadres-rehber',
      "organization_id" text not null,
      "actor_person_id" text not null,
      "actor_type" text check ("actor_type" in ('user','member','customer')) not null,
      "actor_id" text not null,
      "role_context" text check ("role_context" in ('owner','admin','member')) not null,
      "action" text check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted')) not null,
      "resource" text check ("resource" in ('org_contact')) not null default 'org_contact',
      "target_id" text not null,
      "occurred_at" timestamptz not null,
      "changed_fields" jsonb not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_audit_event_pkey" primary key ("id")
    );`)
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_audit_event_deleted_at" ON "da_org_contact_audit_event" ("deleted_at") WHERE deleted_at IS NULL;`
    )

    this.addSql(`create table "da_org_contact_audit_outbox" (
      "id" text not null,
      "source_audit_event_id" text not null,
      "source_module" text check ("source_module" in ('dogruadres-rehber')) not null default 'dogruadres-rehber',
      "envelope_version" integer not null default 1,
      "envelope" jsonb not null,
      "status" text check ("status" in ('pending','delivered','quarantined')) not null default 'pending',
      "attempt_count" integer not null default 0,
      "next_attempt_at" timestamptz,
      "lease_token" text,
      "lease_expires_at" timestamptz,
      "delivered_at" timestamptz,
      "last_error_code" text check ("last_error_code" in ('SOURCE_INVALID','ENVELOPE_INVALID','INDEX_CONFLICT','INDEX_UNAVAILABLE','ATTEMPTS_EXHAUSTED','RECONCILIATION_DEFERRED')),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_audit_outbox_pkey" primary key ("id"),
      constraint "da_org_contact_outbox_attempt_bounds" check ("attempt_count" between 0 and 5)
    );`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_org_contact_outbox_source_unique" ON "da_org_contact_audit_outbox" ("source_module", "source_audit_event_id");`
    )
    this.addSql(
      `CREATE INDEX "IDX_da_org_contact_outbox_delivery_due" ON "da_org_contact_audit_outbox" ("status", "next_attempt_at", "lease_expires_at", "created_at", "id");`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "da_org_contact_audit_outbox" cascade;`)
    this.addSql(`drop table if exists "da_org_contact_audit_event" cascade;`)
    this.addSql(`drop table if exists "da_org_contact" cascade;`)
  }
}
