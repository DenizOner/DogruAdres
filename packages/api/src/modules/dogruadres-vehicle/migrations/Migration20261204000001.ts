import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261204000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_vehicle_contact_link" (
      "id" text not null,
      "organization_id" text not null,
      "vehicle_id" text not null,
      "contact_id" text not null,
      "role_label" text check ("role_label" in ('driver','owner','manager','contact')) not null default 'contact',
      "notes" text,
      "linked_by_person_id" text not null,
      "unlinked_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_vehicle_contact_link_pkey" primary key ("id")
    );`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_vehicle_contact_live" ON "da_vehicle_contact_link" ("organization_id", "vehicle_id", "contact_id") WHERE deleted_at IS NULL AND unlinked_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_contact_org_vehicle" ON "da_vehicle_contact_link" ("organization_id", "vehicle_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_contact_org_contact" ON "da_vehicle_contact_link" ("organization_id", "contact_id") WHERE deleted_at IS NULL;`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_vehicle_contact_link_deleted_at" ON "da_vehicle_contact_link" ("deleted_at") WHERE deleted_at IS NULL;`)

    this.addSql(`ALTER TABLE "da_vehicle_audit_event" DROP CONSTRAINT IF EXISTS "da_vehicle_audit_event_action_check";`)
    this.addSql(`ALTER TABLE "da_vehicle_audit_event" ADD CONSTRAINT "da_vehicle_audit_event_action_check" CHECK ("action" in ('vehicle.created','vehicle.updated','vehicle.deleted','vehicle.contact_linked','vehicle.contact_unlinked'));`)
  }

  override async down(): Promise<void> {
    this.addSql(`ALTER TABLE "da_vehicle_audit_event" DROP CONSTRAINT IF EXISTS "da_vehicle_audit_event_action_check";`)
    this.addSql(`ALTER TABLE "da_vehicle_audit_event" ADD CONSTRAINT "da_vehicle_audit_event_action_check" CHECK ("action" in ('vehicle.created','vehicle.updated','vehicle.deleted'));`)
    this.addSql(`DROP TABLE IF EXISTS "da_vehicle_contact_link";`)
  }
}
