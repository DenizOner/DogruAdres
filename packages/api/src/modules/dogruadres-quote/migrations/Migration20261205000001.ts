import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261205000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_quote" (
      "id" text not null,
      "organization_id" text not null,
      "vehicle_id" text,
      "quote_number" text not null,
      "title" text not null,
      "status" text check ("status" in ('draft','sent','accepted','rejected','expired','cancelled')) not null default 'draft',
      "currency" text check ("currency" in ('TRY')) not null default 'TRY',
      "subtotal_kurus" integer not null default 0,
      "tax_kurus" integer not null default 0,
      "total_kurus" integer not null default 0,
      "validity_business_days" integer not null default 7,
      "valid_until" timestamptz not null,
      "draft_watermark_enabled" boolean not null default true,
      "watermark_text" text not null default 'TASLAK',
      "recipient_name" text,
      "recipient_contact_id" text,
      "recipient_channel" text check ("recipient_channel" in ('email','phone','whatsapp','manual')),
      "sent_at" timestamptz,
      "sent_by_person_id" text,
      "cloned_from_quote_id" text,
      "active_version" integer not null default 1,
      "created_by_person_id" text not null,
      "notes" text,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_pkey" primary key ("id"),
      constraint "CHK_da_quote_amounts" CHECK (subtotal_kurus >= 0 AND tax_kurus >= 0 AND total_kurus = subtotal_kurus + tax_kurus),
      constraint "CHK_da_quote_validity" CHECK (validity_business_days >= 1 AND validity_business_days <= 365),
      constraint "CHK_da_quote_version" CHECK (active_version >= 1)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_org_number" ON "da_quote" ("organization_id", "quote_number") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_vehicle" ON "da_quote" ("organization_id", "vehicle_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_deleted_at" ON "da_quote" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_quote_version" (
      "id" text not null,
      "organization_id" text not null,
      "quote_id" text not null,
      "version_number" integer not null,
      "title" text not null,
      "items_json" jsonb not null,
      "subtotal_kurus" integer not null,
      "tax_kurus" integer not null,
      "total_kurus" integer not null,
      "valid_until" timestamptz not null,
      "draft_watermark_enabled" boolean not null default true,
      "watermark_text" text not null default 'TASLAK',
      "notes" text,
      "created_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_version_pkey" primary key ("id"),
      constraint "CHK_da_quote_version_num" CHECK (version_number >= 1),
      constraint "CHK_da_quote_version_amounts" CHECK (subtotal_kurus >= 0 AND tax_kurus >= 0 AND total_kurus = subtotal_kurus + tax_kurus)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_version_unique" ON "da_quote_version" ("organization_id", "quote_id", "version_number") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_version_deleted_at" ON "da_quote_version" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_quote_org_settings" (
      "id" text not null,
      "organization_id" text not null,
      "default_validity_business_days" integer not null default 7,
      "default_draft_watermark" boolean not null default true,
      "watermark_text" text not null default 'TASLAK',
      "next_sequence" integer not null default 1,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_org_settings_pkey" primary key ("id"),
      constraint "CHK_da_quote_settings_validity" CHECK (default_validity_business_days >= 1 AND default_validity_business_days <= 365),
      constraint "CHK_da_quote_settings_seq" CHECK (next_sequence >= 1)
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_org_settings_unique" ON "da_quote_org_settings" ("organization_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_settings_deleted_at" ON "da_quote_org_settings" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_quote_audit_event" (
      "id" text not null,
      "module" text check ("module" in ('dogruadres-quote')) not null default 'dogruadres-quote',
      "organization_id" text not null,
      "actor_person_id" text not null,
      "actor_type" text check ("actor_type" in ('user','member','customer')) not null,
      "actor_id" text not null,
      "role_context" text check ("role_context" in ('owner','admin','member')) not null,
      "action" text check ("action" in ('quote.created','quote.updated','quote.version_created','quote.cloned','quote.status_changed','quote.sent_recorded','quote.settings_updated','quote.exported','quote.deleted')) not null,
      "resource" text check ("resource" in ('quote','quote_settings')) not null default 'quote',
      "target_id" text not null,
      "occurred_at" timestamptz not null,
      "changed_fields" jsonb not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_audit_event_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_audit_event_deleted_at" ON "da_quote_audit_event" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_quote_audit_outbox" (
      "id" text not null,
      "source_audit_event_id" text not null references "da_quote_audit_event" ("id") on update cascade,
      "source_module" text check ("source_module" in ('dogruadres-quote')) not null default 'dogruadres-quote',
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
      constraint "da_quote_audit_outbox_pkey" primary key ("id"),
      constraint "CHK_da_quote_audit_outbox_attempt_bounds" CHECK ("attempt_count" >= 0 AND "attempt_count" <= 20),
      constraint "CHK_da_quote_audit_outbox_delivery_state" CHECK ((status = 'delivered' AND delivered_at IS NOT NULL AND lease_token IS NULL AND lease_expires_at IS NULL) OR (status = 'quarantined' AND last_error_code IS NOT NULL AND lease_token IS NULL AND lease_expires_at IS NULL) OR (status = 'pending' AND delivered_at IS NULL))
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_audit_outbox_source" ON "da_quote_audit_outbox" ("source_module", "source_audit_event_id");`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_audit_outbox_delivery" ON "da_quote_audit_outbox" ("status", "next_attempt_at", "lease_expires_at", "created_at", "id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_audit_outbox_deleted_at" ON "da_quote_audit_outbox" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`
      CREATE OR REPLACE FUNCTION da_quote_guard_ownership() RETURNS trigger AS $$
      BEGIN
        IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
          RAISE EXCEPTION 'da_quote organization_id is immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_da_quote_guard_ownership ON "da_quote";
      CREATE TRIGGER trg_da_quote_guard_ownership
        BEFORE UPDATE ON "da_quote"
        FOR EACH ROW EXECUTE FUNCTION da_quote_guard_ownership();
    `)

    this.addSql(`
      CREATE OR REPLACE FUNCTION da_quote_audit_reject_mutation() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'da_quote_audit_event is append-only';
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_da_quote_audit_reject_mutation ON "da_quote_audit_event";
      CREATE TRIGGER trg_da_quote_audit_reject_mutation
        BEFORE UPDATE OR DELETE ON "da_quote_audit_event"
        FOR EACH ROW EXECUTE FUNCTION da_quote_audit_reject_mutation();
      DROP TRIGGER IF EXISTS trg_da_quote_audit_reject_truncate ON "da_quote_audit_event";
      CREATE TRIGGER trg_da_quote_audit_reject_truncate
        BEFORE TRUNCATE ON "da_quote_audit_event"
        FOR EACH STATEMENT EXECUTE FUNCTION da_quote_audit_reject_mutation();
    `)
  }

  override async down(): Promise<void> {
    throw new Error(
      "Migration20261205000001 down() requires an approved quote & audit preservation plan."
    )
  }
}
