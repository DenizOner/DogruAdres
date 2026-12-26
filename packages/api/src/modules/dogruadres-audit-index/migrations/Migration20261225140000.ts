import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Register Job Board's canonical module-owned outbox as an Audit Index source.
 * This migration only widens the source allowlist; it preserves all existing rows.
 */
export class Migration20261225140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "da_audit_index_entry"
      drop constraint if exists "da_audit_index_entry_source_module_check";`)
    this.addSql(`alter table if exists "da_audit_index_entry"
      add constraint "da_audit_index_entry_source_module_check"
      check ("source_module" in (
        'dogruadres-access','dogruadres-vehicle','dogruadres-rehber',
        'dogruadres-catalog-merge','dogruadres-inventory','dogruadres-quote',
        'dogruadres-hr','dogruadres-job-board'
      ));`)
  }
  override async down(): Promise<void> {
    throw new Error("Audit Index source narrowing would make retained Job Board evidence unreadable; use a preservation plan.")
  }
}
