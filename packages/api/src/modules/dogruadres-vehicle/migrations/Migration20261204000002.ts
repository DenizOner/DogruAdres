import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261204000002 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_vehicle_order_assignment" (
      "id" text not null,
      "organization_id" text not null,
      "vehicle_id" text not null,
      "order_group_id" text not null,
      "order_id" text not null,
      "order_item_id" text not null,
      "quantity" integer not null check ("quantity" > 0),
      "item_title_snapshot" text not null,
      "order_display_id_snapshot" integer,
      "order_status_snapshot" text,
      "unit_price_snapshot_try" text,
      "notes" text,
      "assigned_by_person_id" text not null,
      "unassigned_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_vehicle_order_assignment_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_vehicle_order_live" ON "da_vehicle_order_assignment" ("organization_id", "vehicle_id", "order_item_id") WHERE deleted_at IS NULL AND unassigned_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_order_org_vehicle" ON "da_vehicle_order_assignment" ("organization_id", "vehicle_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_order_org_item_live" ON "da_vehicle_order_assignment" ("organization_id", "order_item_id") WHERE deleted_at IS NULL AND unassigned_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_order_assignment_deleted_at" ON "da_vehicle_order_assignment" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`ALTER TABLE "da_vehicle_audit_event" DROP CONSTRAINT IF EXISTS "da_vehicle_audit_event_action_check";`)
    this.addSql(`ALTER TABLE "da_vehicle_audit_event" ADD CONSTRAINT "da_vehicle_audit_event_action_check" CHECK ("action" in ('vehicle.created','vehicle.updated','vehicle.deleted','vehicle.contact_linked','vehicle.contact_unlinked','vehicle.order_assigned','vehicle.order_unassigned'));`)
  }

  override async down(): Promise<void> {
    throw new Error(
      "Migration20261204000002 down() requires an approved audit-preservation operation plan; existing vehicle.order_assigned/vehicle.order_unassigned rows cannot be narrowed safely."
    )
  }
}
