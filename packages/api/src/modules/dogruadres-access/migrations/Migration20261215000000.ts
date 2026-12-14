import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DR-01 (#780, #253 5 Kasım 2026): protected-Owner removal process table.
 * Data-only; no backfill (no removals exist yet). Rollback refused: a
 * lossless reversible path needs a separately approved migration.
 */
export class Migration20261215000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_organization_owner_removal (
      id text primary key,
      organization_id text not null references da_organization(id),
      target_membership_id text not null references da_organization_membership(id),
      target_person_id text not null references da_person(id),
      initiated_by_person_id text not null references da_person(id),
      reason text not null check (length(reason) between 1 and 500),
      seniority_days_at_initiation integer not null check (seniority_days_at_initiation >= 0),
      state text not null default 'pending_objection'
        check (state in ('pending_objection','objected','executed','review_requested','review_upheld','review_reversed','cancelled')),
      effective_at timestamptz not null,
      executed_at timestamptz null,
      review_requested_at timestamptz null,
      review_decided_at timestamptz null,
      review_decided_by_person_id text null references da_person(id),
      review_outcome text null check (review_outcome in ('upheld','reversed')),
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null
    );`)
    this.addSql(`create index if not exists da_owner_removal_target_state_idx
      on da_organization_owner_removal (target_membership_id, state) where deleted_at is null;`)
    this.addSql(`create index if not exists da_owner_removal_org_state_idx
      on da_organization_owner_removal (organization_id, state) where deleted_at is null;`)
    // At most one live (pending/review) removal per target membership.
    this.addSql(`create unique index if not exists da_owner_removal_live_idx
      on da_organization_owner_removal (target_membership_id)
      where state in ('pending_objection','executed','review_requested') and deleted_at is null;`)
  }

  override async down(): Promise<void> {
    throw new Error("Owner removal process table requires a separately approved lossless rollback")
  }
}
