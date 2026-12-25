import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Add request fingerprints to create/clone idempotency records. */
export class Migration20261225000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote_idempotency"
      ADD COLUMN IF NOT EXISTS "payload_hash" text;`)
  }

  override async down(): Promise<void> {
    // Existing idempotency records must remain replay-safe; removing the
    // fingerprint would make it impossible to detect conflicting key reuse.
    throw new Error("Migration20261225000001 down() requires an approved idempotency history plan.")
  }
}
