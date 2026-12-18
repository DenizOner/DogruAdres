import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * HR migration-ledger collision repair (2026-12-17).
 *
 * The global Medusa CLI migration ledger is keyed by migration class name.
 * HR's Migration20261214120000 and Migration20261215140000 reuse names that
 * already exist in dogruadres-rehber. A module migration with a colliding
 * name can therefore be recorded by the earlier module and skipped for HR.
 *
 * Keep the historical migrations intact. This uniquely named forward repair
 * re-applies their additive, idempotent DDL/backfill so fresh and existing
 * databases converge. All columns are nullable or preserve the documented
 * historical values; no invented Person, membership, compensation or leave
 * records are written.
 */
export class Migration20261217160000 extends Migration {
  override async up(): Promise<void> {
    // HR-REM-04 / offboarding: canonical membership reference.
    this.addSql(`alter table "da_hr_employee" add column if not exists "linked_membership_id" text;`)
    this.addSql(`alter table "da_hr_employee" drop constraint if exists "da_hr_employee_linked_membership_format";`)
    this.addSql(`alter table "da_hr_employee" add constraint "da_hr_employee_linked_membership_format" check ("linked_membership_id" is null or ("linked_membership_id" ~ '^daomem_[A-Za-z0-9_-]{1,80}$'));`)

    // HR document validity and real ClamAV storage evidence.
    this.addSql(`alter table "da_hr_document" add column if not exists "valid_from" timestamptz;`)
    this.addSql(`alter table "da_hr_document" add column if not exists "valid_to" timestamptz;`)
    this.addSql(`alter table "da_hr_document" drop constraint if exists "da_hr_document_validity_order";`)
    this.addSql(`alter table "da_hr_document" add constraint "da_hr_document_validity_order" check ("valid_to" is null or "valid_from" is null or "valid_to" >= "valid_from");`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "scanned_clamav_identity" text;`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "compression" text;`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "stored_byte_length" bigint;`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_scan_identity";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_scan_identity" check ("scanned_clamav_identity" is null or "scanned_clamav_identity" ~ '^[A-Za-z0-9_.+-]{1,40}/[1-9][0-9]*/[0-9]{13}$');`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_compression";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_compression" check ("compression" is null or "compression" in ('gzip', 'none'));`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_stored_len";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_stored_len" check ("stored_byte_length" is null or ("stored_byte_length" > 0 and "stored_byte_length" <= 10485760));`)

    // Explicit compensation basis and leave-day unit conversion.
    this.addSql(`alter table "da_hr_compensation" add column if not exists "basis" text;`)
    this.addSql(`alter table "da_hr_compensation" drop constraint if exists "da_hr_compensation_basis";`)
    this.addSql(`alter table "da_hr_compensation" add constraint "da_hr_compensation_basis" check ("basis" is null or "basis" in ('hourly', 'daily', 'weekly', 'monthly'));`)
    this.addSql(`alter table "da_hr_leave_type" add column if not exists "minutes_per_day" integer;`)
    this.addSql(`update "da_hr_leave_type" set "minutes_per_day" = 480 where "unit" = 'days' and "minutes_per_day" is null;`)
    this.addSql(`alter table "da_hr_leave_type" drop constraint if exists "da_hr_leave_type_mpd";`)
    this.addSql(`alter table "da_hr_leave_type" add constraint "da_hr_leave_type_mpd" check ("minutes_per_day" is null or ("minutes_per_day" >= 1 and "minutes_per_day" <= 1440));`)
    this.addSql(`alter table "da_hr_leave_request" add column if not exists "minutes_per_day_snapshot" integer;`)
    this.addSql(`alter table "da_hr_leave_request" drop constraint if exists "da_hr_leave_req_mpd_snapshot";`)
    this.addSql(`alter table "da_hr_leave_request" add constraint "da_hr_leave_req_mpd_snapshot" check ("minutes_per_day_snapshot" is null or ("minutes_per_day_snapshot" >= 1 and "minutes_per_day_snapshot" <= 1440));`)

    // Employment period label and canonical Seller/store link.
    this.addSql(`alter table "da_hr_employment_period" add column if not exists "work_type" text;`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_work_type_len";`)
    this.addSql(`alter table "da_hr_employment_period" add constraint "da_hr_period_work_type_len" check ("work_type" is null or (length(btrim("work_type")) between 1 and 80));`)
    this.addSql(`alter table "da_hr_employment_period" add column if not exists "store_id" text;`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_store_format";`)
    this.addSql(`alter table "da_hr_employment_period" add constraint "da_hr_period_store_format" check ("store_id" is null or "store_id" ~ '^sel_[A-Za-z0-9_-]{1,80}$');`)
  }

  override async down(): Promise<void> {
    // Deliberately conservative rollback: the repair reasserts schema already
    // owned by historical HR migrations. Dropping it could break populated
    // databases when an earlier colliding migration had already run.
  }
}
