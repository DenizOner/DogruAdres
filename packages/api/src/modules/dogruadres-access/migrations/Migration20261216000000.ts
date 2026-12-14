import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DR-04 (#780): permanent-deletion request ledger + KM-12 contract
 * alignment for the DB check (app allows optional "+" plus 6-20 digits
 * = up to 21 chars; the original constraint capped total length at 20,
 * silently rejecting contract-valid 21-char numbers at the DB layer).
 * Data-only for the request table; physical deletion stays gated by the
 * retention assessment in code (no rows are deleted here).
 */
export class Migration20261216000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_person_deletion_request (
      id text primary key,
      person_id text not null references da_person(id),
      requested_by_person_id text not null references da_person(id),
      reason text null check (reason is null or length(reason) between 1 and 500),
      state text not null default 'requested'
        check (state in ('requested','anonymized','blocked_retention','cancelled')),
      assessment jsonb null check (assessment is null or jsonb_typeof(assessment) = 'object'),
      assessed_by_person_id text null references da_person(id),
      assessed_at timestamptz null,
      executed_at timestamptz null,
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null
    );`)
    this.addSql(`create index if not exists da_person_deletion_request_person_idx
      on da_person_deletion_request (person_id, state) where deleted_at is null;`)
    this.addSql(`create unique index if not exists da_person_deletion_live_idx
      on da_person_deletion_request (person_id)
      where state = 'requested' and deleted_at is null;`)
    this.addSql(`alter table da_person drop constraint if exists da_person_mobile_shape;`)
    this.addSql(`alter table da_person add constraint da_person_mobile_shape
      check (mobile_phone is null or
        (char_length(mobile_phone) between 6 and 21 and
         mobile_phone ~ '^\\+?[0-9]{6,20}$'));`)
  }

  override async down(): Promise<void> {
    throw new Error("Account deletion ledger requires a separately approved lossless rollback")
  }
}
