import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** REH-K11 (Slice 2, #772): explicit Organization-scoped Rehber permissions
 * with canonical audit/outbox provenance; mirrors buyer-permission design.
 * Permissions are granular contacts.* actions; contacts.export NEVER exists
 * (REH-K14). Never backfill by role or email.
 */
export class Migration20261211110000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_organization_rehber_permission (
      id text primary key check(id ~ '^darpg_[A-Za-z0-9_-]+$'),
      person_id text not null references da_person(id),
      organization_id text not null references da_organization(id),
      permission text not null check (permission in ('contacts.read','contacts.create','contacts.update','contacts.archive','contacts.delete','contacts.merge','contacts.identity.link','contacts.sensitive.read','contacts.sensitive.manage','contacts.import')),
      issued_by_person_id text not null references da_person(id),
      source_audit_event_id text not null references da_audit_event(id),
      created_at timestamptz not null default clock_timestamp(),
      expires_at timestamptz,
      revoked_at timestamptz,
      check(expires_at is null or expires_at>created_at),
      check(revoked_at is null or revoked_at>=created_at)
    );`)
    this.addSql(`create unique index if not exists da_active_org_rehber_permission
      on da_organization_rehber_permission(person_id,organization_id,permission)
      where revoked_at is null;`)
  }
  override async down(): Promise<void> {
    throw new Error("Rehber permission provenance and revocation history must be retained")
  }
}
