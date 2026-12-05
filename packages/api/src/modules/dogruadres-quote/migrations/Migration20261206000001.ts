import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261206000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "approved_version" integer;`)
    this.addSql(`ALTER TABLE "da_quote_version" ADD COLUMN IF NOT EXISTS "recipient_name" text;`)
  }

  override async down(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" DROP COLUMN IF EXISTS "approved_version";`)
    this.addSql(`ALTER TABLE "da_quote_version" DROP COLUMN IF EXISTS "recipient_name";`)
  }
}
