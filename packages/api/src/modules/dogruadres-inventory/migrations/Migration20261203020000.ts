import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261203020000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table "da_internal_inventory_item" (
      "id" text not null,
      "organization_id" text not null,
      "sku" text not null,
      "title" text not null,
      "unit" text check ("unit" in ('adet','kg','lt','m','paket','kutu')) not null default 'adet',
      "quantity_on_hand" integer not null default 0,
      "warehouse_label" text,
      "product_id" text,
      "status" text check ("status" in ('active','archived')) not null default 'active',
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_internal_inventory_item_pkey" primary key ("id"),
      constraint "da_internal_inv_sku_nonempty" check (length(btrim("sku")) > 0),
      constraint "da_internal_inv_title_nonempty" check (length(btrim("title")) > 0),
      constraint "da_internal_inv_qty_nonnegative" check ("quantity_on_hand" >= 0)
    );`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_internal_inv_org_sku_live" ON "da_internal_inventory_item" ("organization_id", "sku") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX "IDX_da_internal_inv_org_status_live" ON "da_internal_inventory_item" ("organization_id", "status") WHERE deleted_at IS NULL;`
    )

    this.addSql(`create table "da_internal_inventory_ledger" (
      "id" text not null,
      "internal_item_id" text not null,
      "organization_id" text not null,
      "movement_type" text check ("movement_type" in ('initial','manual_adjust','transfer_to_offer','transfer_compensate')) not null,
      "delta" integer not null,
      "balance_after" integer not null,
      "target_seller_id" text,
      "target_offer_id" text,
      "transfer_status" text check ("transfer_status" in ('reserved','completed','compensated')),
      "idempotency_key" text,
      "request_fingerprint" text,
      "reason" text not null,
      "actor_person_id" text not null,
      "occurred_at" timestamptz not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_internal_inventory_ledger_pkey" primary key ("id"),
      constraint "da_internal_inv_ledger_balance_nonnegative" check ("balance_after" >= 0)
    );`)
    this.addSql(
      `CREATE INDEX "IDX_da_internal_inv_ledger_item_time" ON "da_internal_inventory_ledger" ("internal_item_id", "occurred_at");`
    )
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_internal_inv_ledger_idempotency" ON "da_internal_inventory_ledger" ("organization_id", "idempotency_key") WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL;`
    )

    this.addSql(`create table "da_inventory_audit_event" (
      "id" text not null,
      "module" text check ("module" in ('dogruadres-inventory')) not null default 'dogruadres-inventory',
      "organization_id" text not null,
      "actor_person_id" text not null,
      "actor_type" text check ("actor_type" in ('user','member','customer')) not null,
      "actor_id" text not null,
      "role_context" text check ("role_context" in ('owner','admin','member')) not null,
      "action" text check ("action" in ('inventory.created','inventory.adjusted','inventory.transferred_to_offer','inventory.transfer_compensated')) not null,
      "resource" text check ("resource" in ('internal_inventory_item')) not null default 'internal_inventory_item',
      "target_id" text not null,
      "occurred_at" timestamptz not null,
      "changed_fields" jsonb not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_inventory_audit_event_pkey" primary key ("id")
    );`)

    this.addSql(`create table "da_inventory_audit_outbox" (
      "id" text not null,
      "source_audit_event_id" text not null,
      "source_module" text check ("source_module" in ('dogruadres-inventory')) not null default 'dogruadres-inventory',
      "envelope_version" integer not null default 1,
      "envelope" jsonb not null,
      "status" text check ("status" in ('pending','delivered','quarantined')) not null default 'pending',
      "attempt_count" integer not null default 0,
      "next_attempt_at" timestamptz,
      "lease_token" text,
      "lease_expires_at" timestamptz,
      "delivered_at" timestamptz,
      "last_error_code" text check ("last_error_code" in ('SOURCE_INVALID','ENVELOPE_INVALID','INDEX_CONFLICT','INDEX_UNAVAILABLE','ATTEMPTS_EXHAUSTED','RECONCILIATION_DEFERRED')),
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_inventory_audit_outbox_pkey" primary key ("id"),
      constraint "da_inventory_outbox_attempt_bounds" check ("attempt_count" between 0 and 5)
    );`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_inventory_outbox_source_unique" ON "da_inventory_audit_outbox" ("source_module", "source_audit_event_id");`
    )
    this.addSql(
      `CREATE INDEX "IDX_da_inventory_outbox_delivery_due" ON "da_inventory_audit_outbox" ("status", "next_attempt_at", "lease_expires_at", "created_at", "id");`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "da_inventory_audit_outbox" cascade;`)
    this.addSql(`drop table if exists "da_inventory_audit_event" cascade;`)
    this.addSql(`drop table if exists "da_internal_inventory_ledger" cascade;`)
    this.addSql(`drop table if exists "da_internal_inventory_item" cascade;`)
  }
}
