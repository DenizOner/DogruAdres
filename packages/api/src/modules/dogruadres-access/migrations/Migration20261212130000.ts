import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * #779 G03: official company master data on da_organization becomes the
 * single source of truth for quote document snapshots.
 * - legal_name / company_phone / official_address are new nullable
 *   columns (tax_identifier already exists from Migration20261105090000).
 * - Backfill uses ONLY the approved organization application linked to
 *   the organization (legal_name + landline_phone submitted and
 *   reviewed for that organization). Display `name` is never copied as
 *   legal name automatically, and no address is invented (the
 *   application never collected one); missing values are completed via
 *   the organization profile surface.
 */
export class Migration20261212130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_organization" ADD COLUMN IF NOT EXISTS "legal_name" text;`)
    this.addSql(`ALTER TABLE "da_organization" ADD COLUMN IF NOT EXISTS "company_phone" text;`)
    this.addSql(`ALTER TABLE "da_organization" ADD COLUMN IF NOT EXISTS "official_address" text;`)

    this.addSql(`
      UPDATE "da_organization" o
      SET "legal_name" = a."legal_name",
          "company_phone" = a."landline_phone"
      FROM (
        SELECT DISTINCT ON (a."organization_id") a."organization_id", a."legal_name", a."landline_phone"
        FROM "da_organization_application" a
        WHERE a."status" = 'approved' AND a."organization_id" IS NOT NULL
        ORDER BY a."organization_id", a."updated_at" DESC, a."id" DESC
      ) a
      WHERE a."organization_id" = o."id"
        AND o."deleted_at" IS NULL
        AND o."legal_name" IS NULL;
    `)
  }

  override async down(): Promise<void> {
    throw new Error("Migration20261212130000 down() requires an approved organization data preservation plan.")
  }
}
