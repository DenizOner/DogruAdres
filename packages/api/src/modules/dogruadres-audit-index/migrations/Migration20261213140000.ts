import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Register dogruadres-hr as an audit-index source (HR module-outbox events
 * become derivable into the unified index via the relay workflow). */
export class Migration20261213140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "da_audit_index_entry" drop constraint if exists "da_audit_index_entry_source_module_check";`
    )
    this.addSql(
      `alter table if exists "da_audit_index_entry" add constraint "da_audit_index_entry_source_module_check" check ("source_module" in ('dogruadres-access', 'dogruadres-vehicle', 'dogruadres-rehber', 'dogruadres-catalog-merge', 'dogruadres-inventory', 'dogruadres-quote', 'dogruadres-hr'));`
    )
  }

  override async down(): Promise<void> {
    throw new Error(
      "Migration20261213140000 down() requires an audit-index preservation plan before narrowing source_module."
    )
  }
}
