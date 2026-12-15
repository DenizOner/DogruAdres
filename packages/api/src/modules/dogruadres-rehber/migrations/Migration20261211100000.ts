import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261211100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_org_contact" add column if not exists "card_kind" text check ("card_kind" in ('person','company','unknown')) not null default 'unknown';`)
    this.addSql(`alter table "da_org_contact" add column if not exists "first_name" text;`)
    this.addSql(`alter table "da_org_contact" add column if not exists "last_name" text;`)
    this.addSql(`alter table "da_org_contact" add column if not exists "legal_name" text;`)
    this.addSql(`alter table "da_org_contact" add column if not exists "needs_reconciliation" boolean not null default false;`)
    this.addSql(`update "da_org_contact" set "needs_reconciliation" = true where "card_kind" = 'unknown' and "deleted_at" is null;`)
    this.addSql(
      `alter table "da_org_contact" add constraint "da_org_contact_kind_name_coherence" check (("card_kind" = 'person' AND length(btrim(coalesce("first_name", ''))) > 0 AND length(btrim(coalesce("last_name", ''))) > 0) OR ("card_kind" = 'company' AND length(btrim(coalesce("legal_name", ''))) > 0) OR ("card_kind" = 'unknown' AND "needs_reconciliation" = true));`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_org_kind_live" ON "da_org_contact" ("organization_id", "card_kind") WHERE deleted_at IS NULL;`
    )
    this.addSql(`alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`)
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted','contact.relationship_updated','contact.channel_updated'));`
    )
    this.addSql(`create table if not exists "da_org_contact_relationship" (
      "id" text not null,
      "organization_id" text not null,
      "contact_id" text not null,
      "relationship_type" text check ("relationship_type" in ('customer','supplier','employee','representative','other')) not null default 'other',
      "related_contact_id" text,
      "role_label" text,
      "starts_at" timestamptz,
      "ends_at" timestamptz,
      "notes" text,
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_relationship_pkey" primary key ("id"),
      constraint "da_org_contact_rel_representative_target" check (("relationship_type" <> 'representative') OR ("related_contact_id" IS NOT NULL AND length(btrim("related_contact_id")) > 0)),
      constraint "da_org_contact_rel_date_order" check (("starts_at" IS NULL OR "ends_at" IS NULL OR "ends_at" >= "starts_at"))
    );`)
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_rel_org_contact_live" ON "da_org_contact_relationship" ("organization_id", "contact_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_rel_org_related_live" ON "da_org_contact_relationship" ("organization_id", "related_contact_id") WHERE deleted_at IS NULL AND related_contact_id IS NOT NULL;`
    )
    this.addSql(`create table if not exists "da_org_contact_channel" (
      "id" text not null,
      "organization_id" text not null,
      "contact_id" text not null,
      "channel_kind" text check ("channel_kind" in ('phone','email','address')) not null default 'phone',
      "label" text,
      "purpose" text check ("purpose" in ('general','billing','shipping','warehouse','headquarters')) not null default 'general',
      "value" text not null,
      "is_default" boolean not null default false,
      "created_by_person_id" text not null,
      "updated_by_person_id" text not null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "deleted_at" timestamptz,
      constraint "da_org_contact_channel_pkey" primary key ("id"),
      constraint "da_org_contact_ch_value_nonempty" check (length(btrim("value")) > 0)
    );`)
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_ch_org_contact_live" ON "da_org_contact_channel" ("organization_id", "contact_id") WHERE deleted_at IS NULL;`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_da_org_contact_ch_org_default_live" ON "da_org_contact_channel" ("organization_id", "contact_id", "channel_kind", "purpose") WHERE deleted_at IS NULL AND is_default = true;`
    )
  }

  override async down(): Promise<void> {
    // REH-054 (#770): fail closed while live relationship/channel rows
    // exist — cascade-dropping them would silently destroy business history.
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact_relationship" where "deleted_at" is null)
            or exists (select 1 from "da_org_contact_channel" where "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: relationship/channel rows must be retained';
         end if;
       end $$;`
    )
    this.addSql(`alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`)
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted'));`
    )
    this.addSql(`drop table if exists "da_org_contact_channel" cascade;`)
    this.addSql(`drop table if exists "da_org_contact_relationship" cascade;`)
    this.addSql(
      `alter table "da_org_contact" drop constraint if exists "da_org_contact_kind_name_coherence";`
    )
    this.addSql(`drop index if exists "IDX_da_org_contact_org_kind_live";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "needs_reconciliation";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "legal_name";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "last_name";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "first_name";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "card_kind";`)
  }
}
