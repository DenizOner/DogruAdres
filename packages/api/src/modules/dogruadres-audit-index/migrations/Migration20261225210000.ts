import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Register the separately owned Job Board audit source in the derived index. */
export class Migration20261225210000 extends Migration {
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
    throw new Error("Job Board audit-index evidence must be retained; narrowing sources needs a preservation plan")
  }
}
