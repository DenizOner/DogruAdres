import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Index the stable quote-list keyset order and the optional commercial-target
 * filter. These partial indexes match the live-row predicate used by
 * listLiveQuotes; they do not change quote data or lifecycle state.
 */
export class Migration20261225000002 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_created_live"
      ON "da_quote" ("organization_id", "created_at" DESC, "id" DESC)
      WHERE "deleted_at" IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_vehicle_created_live"
      ON "da_quote" ("organization_id", "vehicle_id", "created_at" DESC, "id" DESC)
      WHERE "deleted_at" IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_quote_org_target_created_live"
      ON "da_quote" ("organization_id", "target_contact_id", "created_at" DESC, "id" DESC)
      WHERE "deleted_at" IS NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_da_quote_org_target_created_live";`)
    this.addSql(`DROP INDEX IF EXISTS "IDX_da_quote_org_vehicle_created_live";`)
    this.addSql(`DROP INDEX IF EXISTS "IDX_da_quote_org_created_live";`)
  }
}
