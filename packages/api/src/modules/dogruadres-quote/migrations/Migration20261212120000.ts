import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * #779 G01/G02/G04:
 * - da_quote / da_quote_version gain an explicit commercial TARGET
 *   (target_contact_id/target_name), independent of per-send recipients
 *   stored in da_quote_send.recipient_contact_id. The legacy
 *   recipient_* columns are preserved losslessly and are no longer
 *   written by recordSend.
 * - da_quote_version gains the vehicle identity snapshot (plate, VIN,
 *   make, model, year, label). Pre-G01 versions keep NULLs meaning
 *   "not recorded historically"; nothing is backfilled from live
 *   vehicle rows, and no company snapshot is backfilled either.
 * - da_quote_send gains an optional idempotency_key (unique per
 *   organization+quote when present) and recipient/history indexes.
 *
 * Target backfill is evidence-bound (never guesses the last send
 * recipient as the original target):
 *  1. Quotes with zero sends: recipient_contact_id provably was never
 *     overwritten by a send, so it becomes the target.
 *  2. Quotes with sends: only an earliest version row whose
 *     recipient_contact_id was recorded BEFORE the first send counts
 *     as proof of the original target.
 *  3. Everything else stays target NULL with target_legacy_unknown=true.
 */
export class Migration20261212120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "target_contact_id" text;`)
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "target_name" text;`)
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "target_legacy_unknown" boolean NOT NULL DEFAULT false;`)

    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "target_contact_id" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "target_name" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_plate" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_vin" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_make" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_model" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_model_year" integer;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "vehicle_label" text;`)

    this.addSql(`ALTER TABLE "da_quote_send" ADD COLUMN IF NOT EXISTS "idempotency_key" text;`)

    // (1) Never-sent quotes: recipient_* is provably the original target.
    this.addSql(`
      UPDATE "da_quote" q
      SET "target_contact_id" = q."recipient_contact_id",
          "target_name" = q."recipient_name"
      WHERE q."deleted_at" IS NULL
        AND q."recipient_contact_id" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "da_quote_send" s
          WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
        );
    `)

    // (2) Sent quotes: only a pre-first-send earliest version proves the target.
    this.addSql(`
      UPDATE "da_quote" q
      SET "target_contact_id" = ev."recipient_contact_id",
          "target_name" = ev."recipient_name"
      FROM (
        SELECT DISTINCT ON (v."quote_id", v."organization_id")
          v."organization_id", v."quote_id", v."recipient_contact_id", v."recipient_name", v."created_at"
        FROM "da_quote_version" v
        WHERE v."deleted_at" IS NULL AND v."recipient_contact_id" IS NOT NULL
        ORDER BY v."quote_id", v."organization_id", v."created_at" ASC, v."version_number" ASC
      ) ev
      WHERE q."id" = ev."quote_id"
        AND q."organization_id" = ev."organization_id"
        AND q."deleted_at" IS NULL
        AND q."target_contact_id" IS NULL
        AND ev."created_at" < (
          SELECT MIN(s."sent_at") FROM "da_quote_send" s
          WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
        );
    `)

    // (3) Sent quotes without proof: flag unknown, never guess.
    this.addSql(`
      UPDATE "da_quote" q
      SET "target_legacy_unknown" = true
      WHERE q."deleted_at" IS NULL
        AND q."target_contact_id" IS NULL
        AND EXISTS (
          SELECT 1 FROM "da_quote_send" s
          WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
        );
    `)

    // Version target snapshots: a version's own recipient_* is proof of
    // its target only when recorded before the quote's first send
    // (or when the quote was never sent). Later versions copied an
    // already send-overwritten recipient and stay unknown.
    this.addSql(`
      UPDATE "da_quote_version" v
      SET "target_contact_id" = v."recipient_contact_id",
          "target_name" = v."recipient_name"
      WHERE v."deleted_at" IS NULL
        AND v."recipient_contact_id" IS NOT NULL
        AND v."created_at" < COALESCE((
          SELECT MIN(s."sent_at") FROM "da_quote_send" s
          WHERE s."quote_id" = v."quote_id" AND s."organization_id" = v."organization_id" AND s."deleted_at" IS NULL
        ), 'infinity'::timestamptz);
    `)

    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_quote_send_idem" ON "da_quote_send" ("organization_id", "quote_id", "idempotency_key") WHERE deleted_at IS NULL AND idempotency_key IS NOT NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_send_recv_page" ON "da_quote_send" ("organization_id", "recipient_contact_id", "sent_at" DESC, "id" DESC) WHERE deleted_at IS NULL AND recipient_contact_id IS NOT NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_send_quote_page" ON "da_quote_send" ("organization_id", "quote_id", "sent_at" ASC, "id" ASC) WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_target_created" ON "da_quote" ("organization_id", "target_contact_id", "created_at" DESC, "id" DESC) WHERE deleted_at IS NULL AND target_contact_id IS NOT NULL;`)
  }

  override async down(): Promise<void> {
    throw new Error("Migration20261212120000 down() requires an approved quote history preservation plan.")
  }
}
