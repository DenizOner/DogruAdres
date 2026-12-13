import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * KM-07 (#780, #253/6669852606 §B/F): reconcile historical company
 * "Admin" memberships. The company Admin role no longer exists: new
 * assignments were already blocked at the API layer, but pre-existing
 * `admin` rows remain. Convert every non-protected historical admin
 * membership to `member` (legacy admin never carried inherent privilege
 * in the central policy, so this loses no legitimate authority and
 * gains none), revoke pending legacy-admin invitations (they were
 * already un-acceptable dead state with no cleanup path), and write ONE
 * module-owned audit event + outbox per converted row in the same
 * migration transaction. Protected Owners are never touched (their
 * role is owner, not admin, by construction).
 *
 * The `admin` enum value is intentionally RETAINED in the models for
 * rollback compatibility with this migration's own down() guard; a
 * follow-up enum-tightening migration is tracked separately in #780
 * once no writer can produce admin rows (already true at the API layer).
 * Rollback is refused: re-creating admin rows would reintroduce a role
 * the product decision abolished; a lossless reversible path needs a
 * separately approved migration.
 */
export class Migration20261214000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`insert into da_audit_event
      (id, actor_person_id, actor_type, actor_id, role_context, organization_id,
       action, module, resource, target_id, previous_values, new_values, occurred_at)
      select 'daaud_km07_' || m.id, m.person_id, 'system', 'migration-km07', 'system',
             m.organization_id, 'organization.membership_role_migrated',
             'dogruadres-access', 'membership', m.id,
             '{"role":"admin"}'::jsonb, '{"role":"member","reason":"KM-07 historical company Admin reconciliation (#780)"}'::jsonb,
             clock_timestamp()
      from da_organization_membership m
      where m.role = 'admin' and m.deleted_at is null;`)
    this.addSql(`insert into da_audit_outbox
      (id, source_audit_event_id, source_module, envelope_version, envelope, status)
      select 'daaob_km07_' || m.id, 'daaud_km07_' || m.id, 'dogruadres-access', 1,
             jsonb_build_object(
               'version', 1,
               'source_module', 'dogruadres-access',
               'source_audit_event_id', 'daaud_km07_' || m.id,
               'organization_id', m.organization_id,
               'action', 'organization.membership_role_migrated',
               'target_id', m.id,
               'occurred_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
             ), 'pending'
      from da_organization_membership m
      where m.role = 'admin' and m.deleted_at is null;`)
    this.addSql(`update da_organization_membership
       set role = 'member', updated_at = clock_timestamp()
       where role = 'admin' and deleted_at is null;`)

    // Pending legacy-admin invitations were already un-acceptable (the
    // accept path rejects non-member roles) and had no cleanup path.
    // Terminally revoke them (status check allows pending/accepted/
    // revoked only; expiry is time-based elsewhere) with the same
    // audit+outbox pattern.
    this.addSql(`insert into da_audit_event
      (id, actor_person_id, actor_type, actor_id, role_context, organization_id,
       action, module, resource, target_id, previous_values, new_values, occurred_at)
      select 'daaud_km07inv_' || i.id, i.created_by_person_id, 'system', 'migration-km07', 'system',
             i.organization_id, 'organization.invitation_revoked',
             'dogruadres-access', 'invitation', i.id,
             jsonb_build_object('status', i.status, 'role', i.role),
             '{"status":"revoked","reason":"KM-07 legacy admin invitation reconciliation (#780)"}'::jsonb,
             clock_timestamp()
      from da_organization_invitation i
      where i.role = 'admin' and i.status = 'pending' and i.deleted_at is null;`)
    this.addSql(`insert into da_audit_outbox
      (id, source_audit_event_id, source_module, envelope_version, envelope, status)
      select 'daaob_km07inv_' || i.id, 'daaud_km07inv_' || i.id, 'dogruadres-access', 1,
             jsonb_build_object(
               'version', 1,
               'source_module', 'dogruadres-access',
               'source_audit_event_id', 'daaud_km07inv_' || i.id,
               'organization_id', i.organization_id,
               'action', 'organization.invitation_revoked',
               'target_id', i.id,
               'occurred_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
             ), 'pending'
      from da_organization_invitation i
      where i.role = 'admin' and i.status = 'pending' and i.deleted_at is null;`)
    this.addSql(`update da_organization_invitation
       set status = 'revoked', revoked_at = clock_timestamp(), updated_at = clock_timestamp()
       where role = 'admin' and status = 'pending' and deleted_at is null;`)
  }

  override async down(): Promise<void> {
    throw new Error("KM-07 Admin reconciliation requires a separately approved lossless rollback")
  }
}
