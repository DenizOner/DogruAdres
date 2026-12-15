import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DR-05 (#780): two-step email-change pending state. The canonical email
 * NEVER changes before the new address is verified; the pending row
 * carries only hashes (token hash, old/new email hashes). Applying the
 * change updates provider_identity.entity_id for the person's emailpass
 * identities and notifies the old address. Rollback refused (lossless
 * reversal needs a separately approved migration).
 */
export class Migration20261217000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_person_email_change (
      id text primary key,
      person_id text not null references da_person(id),
      auth_identity_id text not null,
      old_email_cipher_hash text null,
      new_email_hash text not null,
      token_hash text not null,
      state text not null default 'pending'
        check (state in ('pending','applied','superseded','cancelled')),
      expires_at timestamptz not null,
      applied_at timestamptz null,
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null
    );`)
    this.addSql(`create index if not exists da_person_email_change_person_idx
      on da_person_email_change (person_id, state) where deleted_at is null;`)
    this.addSql(`create unique index if not exists da_person_email_change_live_idx
      on da_person_email_change (person_id)
      where state = 'pending' and deleted_at is null;`)
    this.addSql(`create unique index if not exists da_person_email_change_hash_idx
      on da_person_email_change (token_hash)
      where state = 'pending' and deleted_at is null;`)
  }

  override async down(): Promise<void> {
    throw new Error("Email change ledger requires a separately approved lossless rollback")
  }
}
