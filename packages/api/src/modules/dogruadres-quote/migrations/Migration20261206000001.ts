import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261206000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "approved_version" integer;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "recipient_name" text;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'draft';`)
    this.addSql(`
      UPDATE "da_quote_version" v
      SET
        "recipient_name" = COALESCE(v."recipient_name", q."recipient_name"),
        "status" = q."status"
      FROM "da_quote" q
      WHERE v."quote_id" = q."id"
        AND v."organization_id" = q."organization_id"
        AND v."version_number" = q."active_version"
        AND v."deleted_at" IS NULL
        AND q."deleted_at" IS NULL;
    `)
  }

  override async down(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" DROP COLUMN IF EXISTS "approved_version";`)
    this.addSql(`ALTER TABLE "da_quote_version" DROP COLUMN IF EXISTS "recipient_name";`)
    this.addSql(`ALTER TABLE "da_quote_version" DROP COLUMN IF EXISTS "status";`)
  }
}
