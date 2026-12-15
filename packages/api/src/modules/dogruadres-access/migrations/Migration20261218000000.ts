import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DR-03 (#780): exceptional access-recovery request ledger. Standard
 * password recovery (#795) is untouched; this table only backs the
 * supervised exceptional path (two independent proofs + staff review).
 * Evidence identifiers are stored as proof-type enums + hashes only —
 * never secrets, never the new password. Rollback refused (lossless
 * reversal needs a separately approved migration).
 */
export class Migration20261218000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_person_recovery_request (
      id text primary key,
      person_id text not null references da_person(id),
      requested_by_person_id text not null references da_person(id),
      state text not null default 'pending_proof'
        check (state in ('pending_proof','pending_review','approved','rejected','consumed','expired','cancelled')),
      proof_kinds jsonb not null default '[]'::jsonb check (jsonb_typeof(proof_kinds) = 'array'),
      proof_session_hash text null,
      proof_secondary_hash text null,
      decided_by_person_id text null references da_person(id),
      decision_reason text null check (decision_reason is null or length(decision_reason) between 1 and 500),
      decided_at timestamptz null,
      expires_at timestamptz not null,
      consumed_at timestamptz null,
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null
    );`)
    this.addSql(`create index if not exists da_person_recovery_person_idx
      on da_person_recovery_request (person_id, state) where deleted_at is null;`)
    this.addSql(`create unique index if not exists da_person_recovery_live_idx
      on da_person_recovery_request (person_id)
      where state in ('pending_proof','pending_review','approved') and deleted_at is null;`)
  }

  override async down(): Promise<void> {
    throw new Error("Exceptional recovery ledger requires a separately approved lossless rollback")
  }
}
