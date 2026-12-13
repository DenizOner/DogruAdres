import { Migration } from "@medusajs/framework/mikro-orm/migrations"

// #798: extend the inventory audit action CHECK with transfer completion.
// The original inline check in Migration20261203020000 is unnamed in DDL,
// so PostgreSQL auto-named it da_inventory_audit_event_action_check.
export class Migration20261213010000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table "da_inventory_audit_event" drop constraint "da_inventory_audit_event_action_check";`
    )
    this.addSql(
      `alter table "da_inventory_audit_event" add constraint "da_inventory_audit_event_action_check" check ("action" in ('inventory.created','inventory.adjusted','inventory.transferred_to_offer','inventory.transfer_compensated','inventory.transfer_completed'));`
    )
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table "da_inventory_audit_event" drop constraint "da_inventory_audit_event_action_check";`
    )
    this.addSql(
      `alter table "da_inventory_audit_event" add constraint "da_inventory_audit_event_action_check" check ("action" in ('inventory.created','inventory.adjusted','inventory.transferred_to_offer','inventory.transfer_compensated'));`
    )
  }
}
