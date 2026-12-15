import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** HR-REM-05 explicit units:
 * - compensation basis (hourly/daily/weekly/monthly) — new records require
 *   it in service validation; legacy rows stay NULL (shown as unspecified),
 *   never backfilled with an invented default.
 * - leave-type minutes_per_day — day-unit conversion factor is an explicit
 *   company setting per leave type (no universal 480 assumption). Legacy
 *   day types are backfilled with 480 because all historical balances and
 *   requests were computed at 480; the value is recorded on the type and
 *   snapshotted per request, and admins may change it for future requests
 *   (posted ledger minutes are never recomputed).
 * - period work_type (company label, free text) + store_id (canonical
 *   seller reference, ownership proven at write time by the route port). */
export class Migration20261215140000 extends Migration {
  override async up(): Promise<void> {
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
    this.addSql(`alter table "da_hr_employment_period" add column if not exists "work_type" text;`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_work_type_len";`)
    this.addSql(`alter table "da_hr_employment_period" add constraint "da_hr_period_work_type_len" check ("work_type" is null or (length(btrim("work_type")) between 1 and 80));`)
    this.addSql(`alter table "da_hr_employment_period" add column if not exists "store_id" text;`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_store_format";`)
    this.addSql(`alter table "da_hr_employment_period" add constraint "da_hr_period_store_format" check ("store_id" is null or "store_id" ~ '^sel_[A-Za-z0-9_-]{1,80}$');`)
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_store_format";`)
    this.addSql(`alter table "da_hr_employment_period" drop column if exists "store_id";`)
    this.addSql(`alter table "da_hr_employment_period" drop constraint if exists "da_hr_period_work_type_len";`)
    this.addSql(`alter table "da_hr_employment_period" drop column if exists "work_type";`)
    this.addSql(`alter table "da_hr_leave_request" drop constraint if exists "da_hr_leave_req_mpd_snapshot";`)
    this.addSql(`alter table "da_hr_leave_request" drop column if exists "minutes_per_day_snapshot";`)
    this.addSql(`alter table "da_hr_leave_type" drop constraint if exists "da_hr_leave_type_mpd";`)
    this.addSql(`alter table "da_hr_leave_type" drop column if exists "minutes_per_day";`)
    this.addSql(`alter table "da_hr_compensation" drop constraint if exists "da_hr_compensation_basis";`)
    this.addSql(`alter table "da_hr_compensation" drop column if exists "basis";`)
  }
}
