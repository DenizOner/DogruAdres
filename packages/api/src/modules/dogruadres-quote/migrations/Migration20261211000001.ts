import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * #779 Slice 1: send history, idempotency keys, full version snapshots,
 * company snapshot columns and DB pagination support.
 * Backfill: existing active versions receive the current quote-level
 * values (the only truth available); older versions keep NULL approver /
 * sender fields and are classified legacy by readers — never invented.
 */
export class Migration20261211000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_quote_send" (
      "id" text not null,
      "organization_id" text not null,
      "quote_id" text not null,
      "version_number" integer not null,
      "recipient_name" text not null,
      "recipient_contact_id" text,
      "recipient_channel" text check ("recipient_channel" in ('email','phone','whatsapp','manual')) not null,
      "sent_at" timestamptz not null,
      "sent_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_send_pkey" primary key ("id"),
      constraint "CHK_da_quote_send_version" CHECK (version_number >= 1)
    );`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_send_quote" ON "da_quote_send" ("organization_id", "quote_id", "sent_at") WHERE deleted_at IS NULL;`)

    this.addSql(`create table if not exists "da_quote_idempotency" (
      "id" text not null,
      "organization_id" text not null,
      "actor_person_id" text not null,
      "operation" text check ("operation" in ('create','clone')) not null,
      "idempotency_key" text not null,
      "quote_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_quote_idempotency_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_idempotency_unique" ON "da_quote_idempotency" ("organization_id", "actor_person_id", "operation", "idempotency_key") WHERE deleted_at IS NULL;`)

    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "recipient_contact_id" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_id" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "approved_by_person_id" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "approved_at" timestamptz;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "approved_version" integer;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "sent_at" timestamptz;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "sent_by_person_id" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "recipient_channel" text check ("recipient_channel" in ('email','phone','whatsapp','manual'));`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "company_legal_name" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "company_tax_identifier" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "company_phone" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "company_address" text;`)

    // Backfill ONLY the active version from its quote row (known truth).
    // Older versions intentionally stay partially NULL (legacy/unknown).
    this.addSql(`
      UPDATE "da_quote_version" v
      SET
        "recipient_contact_id" = q."recipient_contact_id",
        "vehicle_id" = q."vehicle_id",
        "approved_by_person_id" = q."approved_by_person_id",
        "approved_at" = q."approved_at",
        "approved_version" = q."approved_version",
        "sent_at" = q."sent_at",
        "sent_by_person_id" = q."sent_by_person_id",
        "recipient_channel" = q."recipient_channel"
      FROM "da_quote" q
      WHERE v."quote_id" = q."id"
        AND v."organization_id" = q."organization_id"
        AND v."version_number" = q."active_version"
        AND v."deleted_at" IS NULL
        AND q."deleted_at" IS NULL;
    `)

    // One send row per currently-sent quote ONLY when all fields are
    // known truth. Incomplete legacy rows are skipped (history starts
    // clean for them; nothing is invented).
    this.addSql(`
      INSERT INTO "da_quote_send" ("id","organization_id","quote_id","version_number","recipient_name","recipient_contact_id","recipient_channel","sent_at","sent_by_person_id","created_at","updated_at")
      SELECT 'daqs_backfill_' || replace(replace(q."id", 'daqt_', ''), '-', ''),
             q."organization_id", q."id", q."active_version",
             q."recipient_name",
             q."recipient_contact_id",
             q."recipient_channel",
             q."sent_at",
             q."sent_by_person_id",
             now(), now()
      FROM "da_quote" q
      WHERE q."status" = 'sent' AND q."deleted_at" IS NULL
        AND q."recipient_name" IS NOT NULL AND q."recipient_channel" IS NOT NULL
        AND q."sent_at" IS NOT NULL AND q."sent_by_person_id" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "da_quote_send" s WHERE s."quote_id" = q."id" AND s."deleted_at" IS NULL);
    `)

    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_created" ON "da_quote" ("organization_id", "created_at" DESC, "id" DESC) WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_vehicle_created" ON "da_quote" ("organization_id", "vehicle_id", "created_at" DESC, "id" DESC) WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_contact_created" ON "da_quote" ("organization_id", "recipient_contact_id", "created_at" DESC, "id" DESC) WHERE deleted_at IS NULL;`)
  }

  override async down(): Promise<void> {
    throw new Error("Migration20261211000001 down() requires an approved quote history preservation plan.")
  }
}
