import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * KM-01/KM-02/KM-03 (#780, #253/6669852606): company permission groups,
 * multi-group membership and three-option personal permissions.
 *
 * - da_organization_permission_group: named normal groups per Organization
 *   plus exactly one system protected-Owner group per Organization
 *   (is_system_owner_group=true, undeletable/non-renameable by API/tests,
 *   actions jsonb = central catalog union).
 * - da_organization_permission_group_member: many-to-many membership<->group.
 * - da_organization_personal_permission: allow|deny|inherit per
 *   (membership, action) — deny vetoes group union for that action only.
 *
 * Destructive rollback is intentionally refused (lossless rollback needs a
 * separately approved data-preserving migration, same pattern as
 * Migration20261125120000).
 */
export class Migration20261212000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_organization_permission_group (
      id text primary key,
      organization_id text not null references da_organization(id),
      name text not null,
      is_system_owner_group boolean not null default false,
      actions jsonb not null default '[]'::jsonb,
      version integer not null default 1 check (version between 1 and 2147483646),
      created_by_person_id text null,
      updated_by_person_id text null,
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null,
      check (jsonb_typeof(actions) = 'array'),
      check (length(name) between 1 and 120)
    );`)
    this.addSql(`create unique index if not exists da_permission_group_org_name_idx
      on da_organization_permission_group (organization_id, name) where deleted_at is null;`)
    this.addSql(`create unique index if not exists da_permission_group_sys_owner_idx
      on da_organization_permission_group (organization_id) where is_system_owner_group = true and deleted_at is null;`)

    this.addSql(`create table if not exists da_organization_permission_group_member (
      id text primary key,
      group_id text not null references da_organization_permission_group(id) on delete cascade,
      membership_id text not null references da_organization_membership(id) on delete cascade,
      added_by_person_id text null,
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null,
      unique (group_id, membership_id)
    );`)
    this.addSql(`create index if not exists da_permission_group_member_membership_idx
      on da_organization_permission_group_member (membership_id) where deleted_at is null;`)

    this.addSql(`create table if not exists da_organization_personal_permission (
      id text primary key,
      membership_id text not null references da_organization_membership(id) on delete cascade,
      action text not null,
      mode text not null check (mode in ('allow','deny','inherit')),
      issued_by_person_id text null,
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null,
      unique (membership_id, action)
    );`)
    this.addSql(`create index if not exists da_personal_permission_membership_idx
      on da_organization_personal_permission (membership_id) where deleted_at is null;`)

    // One system protected-Owner group per existing Organization. Its
    // actions mirror the central catalog owner union; the service keeps
    // them synchronized with DEFAULT_OWNER_ACTIONS. Idempotent backfill.
    this.addSql(`insert into da_organization_permission_group
      (id, organization_id, name, is_system_owner_group, actions, version)
      select 'daggrp_' || o.id, o.id, 'Owner', true,
        '["buyer.purchase","products.edit","invitation.manage","membership.manage","membership.list","audit.timeline.read","organization.read","price.group.manage","store.follow","store.application.draft.manage","contacts.read","contacts.manage","inventory.read","inventory.manage","vehicle.read","vehicle.create","vehicle.update","vehicle.delete","quote.create","quote.read","quote.update","quote.approve","quote.send","quote.export","quote.delete","quote.settings"]'::jsonb,
        1
      from da_organization o
      where o.deleted_at is null
        and not exists (
          select 1 from da_organization_permission_group g
          where g.organization_id = o.id and g.is_system_owner_group = true and g.deleted_at is null
        )
      on conflict do nothing;`)
  }

  override async down(): Promise<void> {
    throw new Error("Permission groups (KM-01/02/03) require a separately approved lossless rollback")
  }
}
