import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * #778 Slice 2: Foundation permission groups + three-state personal overrides.
 * Tables are created empty; legacy admin rows are NOT migrated into groups
 * (no silent privilege widening). Management actions are excluded from the
 * delegable catalog by the check constraint below and by service validation.
 */
export class Migration20261211140000 extends Migration {
  async up(): Promise<void> {
    this.addSql(`create table if not exists da_permission_group (
      id text not null, organization_id text not null references da_organization(id),
      name text not null, created_by_person_id text not null,
      source_audit_event_id text not null references da_audit_event(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz null,
      constraint da_permission_group_pkey primary key (id),
      constraint da_permission_group_name_format check (length(btrim(name)) between 2 and 80 and name !~ '[[:cntrl:]]'))`)
    this.addSql(`create unique index if not exists da_permission_group_org_name_unique
      on da_permission_group (organization_id, lower(btrim(name))) where deleted_at is null`)
    this.addSql(`create table if not exists da_permission_group_member (
      id text not null, group_id text not null references da_permission_group(id),
      organization_id text not null, membership_id text not null, person_id text not null,
      added_by_person_id text not null,
      source_audit_event_id text not null references da_audit_event(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz null,
      constraint da_permission_group_member_pkey primary key (id))`)
    this.addSql(`create unique index if not exists da_permission_group_member_unique
      on da_permission_group_member (group_id, membership_id) where deleted_at is null`)
    this.addSql(`create table if not exists da_permission_group_action (
      id text not null, group_id text not null references da_permission_group(id),
      organization_id text not null, action text not null,
      assigned_by_person_id text not null,
      source_audit_event_id text not null references da_audit_event(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz null,
      constraint da_permission_group_action_pkey primary key (id),
      constraint da_permission_group_action_catalog check (action in
        ('buyer.purchase','products.edit','store.application.draft.manage',
         'contacts.read','contacts.manage','inventory.read','inventory.manage',
         'organization.read','store.follow')))`)
    this.addSql(`create unique index if not exists da_permission_group_action_unique
      on da_permission_group_action (group_id, action) where deleted_at is null`)
    this.addSql(`create table if not exists da_personal_permission_override (
      id text not null, organization_id text not null, person_id text not null,
      membership_id text not null, action text not null,
      decision text not null check (decision in ('allow','deny')),
      issued_by_person_id text not null,
      source_audit_event_id text not null references da_audit_event(id),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      deleted_at timestamptz null,
      constraint da_personal_permission_override_pkey primary key (id),
      constraint da_personal_permission_override_catalog check (action in
        ('buyer.purchase','products.edit','store.application.draft.manage',
         'contacts.read','contacts.manage','inventory.read','inventory.manage',
         'organization.read','store.follow')))`)
    this.addSql(`create unique index if not exists da_personal_permission_override_unique
      on da_personal_permission_override (person_id, organization_id, action) where deleted_at is null`)
  }

  async down(): Promise<void> {
    this.addSql(`drop table if exists da_personal_permission_override;`)
    this.addSql(`drop table if exists da_permission_group_action;`)
    this.addSql(`drop table if exists da_permission_group_member;`)
    this.addSql(`drop table if exists da_permission_group;`)
  }
}
