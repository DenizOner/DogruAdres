import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261202010000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table "da_canonical_product_mapping" (
      "id" text not null,
      "source_product_id" text not null,
      "canonical_product_id" text not null,
      "status" text check ("status" in ('active','unmerged')) not null default 'active',
      "merge_reason" text not null,
      "unmerge_reason" text,
      "merged_by_actor_id" text not null,
      "merged_by_person_id" text not null,
      "merged_at" timestamptz not null,
      "unmerged_by_actor_id" text,
      "unmerged_by_person_id" text,
      "unmerged_at" timestamptz,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_canonical_product_mapping_pkey" primary key ("id"),
      constraint "da_canonical_product_no_self_merge" check ("source_product_id" <> "canonical_product_id"),
      constraint "da_canonical_product_merge_reason_nonempty" check (length(btrim("merge_reason")) > 0)
    );`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_canonical_product_source_active" ON "da_canonical_product_mapping" ("source_product_id") WHERE status = 'active' AND deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX "IDX_da_canonical_product_canonical_active" ON "da_canonical_product_mapping" ("canonical_product_id", "status") WHERE deleted_at IS NULL;`
    )

    this.addSql(`create table "da_catalog_merge_audit_event" (
      "id" text not null,
      "module" text check ("module" in ('dogruadres-catalog-merge')) not null default 'dogruadres-catalog-merge',
      "actor_person_id" text not null,
      "actor_type" text check ("actor_type" in ('user','member','customer')) not null,
      "actor_id" text not null,
      "action" text check ("action" in ('catalog.merged','catalog.unmerged')) not null,
      "resource" text check ("resource" in ('canonical_product_mapping')) not null default 'canonical_product_mapping',
      "target_id" text not null,
      "occurred_at" timestamptz not null,
      "details" jsonb not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_catalog_merge_audit_event_pkey" primary key ("id")
    );`)

    this.addSql(`create table "da_catalog_merge_audit_outbox" (
      "id" text not null,
      "source_audit_event_id" text not null,
      "source_module" text check ("source_module" in ('dogruadres-catalog-merge')) not null default 'dogruadres-catalog-merge',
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
      constraint "da_catalog_merge_audit_outbox_pkey" primary key ("id"),
      constraint "da_catalog_merge_outbox_attempt_bounds" check ("attempt_count" between 0 and 5)
    );`)
    this.addSql(
      `CREATE UNIQUE INDEX "IDX_da_catalog_merge_outbox_source_unique" ON "da_catalog_merge_audit_outbox" ("source_module", "source_audit_event_id");`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "da_catalog_merge_audit_outbox" cascade;`)
    this.addSql(`drop table if exists "da_catalog_merge_audit_event" cascade;`)
    this.addSql(`drop table if exists "da_canonical_product_mapping" cascade;`)
  }
}
