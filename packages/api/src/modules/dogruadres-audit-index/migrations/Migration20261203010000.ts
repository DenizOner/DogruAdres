import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261203010000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "da_audit_index_entry" drop constraint if exists "da_audit_index_entry_source_module_check";`
    )
    this.addSql(
      `alter table if exists "da_audit_index_entry" add constraint "da_audit_index_entry_source_module_check" check ("source_module" in ('dogruadres-access', 'dogruadres-vehicle', 'dogruadres-rehber', 'dogruadres-catalog-merge', 'dogruadres-inventory'));`
    )
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "da_audit_index_entry" drop constraint if exists "da_audit_index_entry_source_module_check";`
    )
    this.addSql(
      `alter table if exists "da_audit_index_entry" add constraint "da_audit_index_entry_source_module_check" check ("source_module" in ('dogruadres-access', 'dogruadres-vehicle', 'dogruadres-rehber', 'dogruadres-catalog-merge'));`
    )
  }
}
