import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261211120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_org_contact" add column if not exists "client_mutation_id" text;`)
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_org_contact_org_client_mutation_live" ON "da_org_contact" ("organization_id", "client_mutation_id") WHERE deleted_at IS NULL AND client_mutation_id IS NOT NULL;`
    )
    this.addSql(`create table if not exists "da_org_contact_merge" (
      "id" text not null,
      "organization_id" text not null,
      "canonical_contact_id" text not null,
      "source_contact_id" text not null,
      "merged_by_person_id" text not null,
      "reason" text,
      "preserved_fields" jsonb not null,
      "moved_relationship_ids" jsonb not null,
      "moved_channel_ids" jsonb not null,
      "unmerged_at" timestamptz,
      "unmerged_by_person_id" text,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_merge_pkey" primary key ("id"),
      constraint "da_org_contact_merge_distinct_cards" check ("canonical_contact_id" <> "source_contact_id")
    );`)
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_merge_org_canonical_live" ON "da_org_contact_merge" ("organization_id", "canonical_contact_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_merge_org_source_live" ON "da_org_contact_merge" ("organization_id", "source_contact_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(`alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`)
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted','contact.relationship_updated','contact.channel_updated','contact.archived','contact.restored','contact.merged','contact.unmerged'));`
    )
  }

  override async down(): Promise<void> {
    // REH-054 (#770): fail closed while live merge provenance exists —
    // dropping it would silently destroy unmerge reversibility.
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact_merge" where "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: merge provenance must be retained';
         end if;
       end $$;`
    )
    this.addSql(`alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`)
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted','contact.relationship_updated','contact.channel_updated'));`
    )
    this.addSql(`drop table if exists "da_org_contact_merge" cascade;`)
    this.addSql(`drop index if exists "IDX_da_org_contact_org_client_mutation_live";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "client_mutation_id";`)
  }
}
