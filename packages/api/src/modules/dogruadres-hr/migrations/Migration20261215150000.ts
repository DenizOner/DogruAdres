import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** HR-REM-06 notification receipts: module-owned delivery records keyed by
 * dedup_key (audit-linked receipts carry hr_audit_event_id; synthetic
 * document-expiry warnings carry NULL audit + stable dedup). Idempotent
 * per recipient via the unique dedup index. */
export class Migration20261215150000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "da_hr_notification_receipt" (
      "id" text primary key,
      "organization_id" text not null,
      "person_id" text not null,
      "hr_audit_event_id" text null references "da_hr_audit_event"("id") on delete set null,
      "event_action" text not null,
      "dedup_key" text not null,
      "read_at" timestamptz null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz null
    );`)
    this.addSql(`create unique index if not exists "da_hr_notif_dedup_uidx" on "da_hr_notification_receipt" ("dedup_key");`)
    this.addSql(`create index if not exists "da_hr_notif_person_idx" on "da_hr_notification_receipt" ("person_id", "created_at" desc, "id");`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "da_hr_notif_person_idx";`)
    this.addSql(`drop index if exists "da_hr_notif_dedup_uidx";`)
    this.addSql(`drop table if exists "da_hr_notification_receipt";`)
  }
}
