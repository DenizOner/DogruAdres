import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * REH-048 (#770): lossless, idempotent backfill from the legacy single-type
 * columns to the multi-relationship / multi-channel model.
 * - Every live card without any live relationship gets exactly one row
 *   mirroring its legacy contact_type; a departed employee card keeps its
 *   departed_at as that employee relationship's ends_at (card stays intact).
 * - Every live card without an email channel gains one from business_email
 *   (purpose general, default); same for business_phone -> phone channel.
 * Legacy columns are never dropped or mutated here (single source remains
 * the relationship/channel rows for new writes; legacy columns stay as the
 * compatibility projection until S6 consumers fully switch).
 * Re-running up() is a no-op for already-backfilled contacts (NOT EXISTS
 * guards). Down fails closed while any live relationship/channel row
 * exists, mirroring the merge-provenance precedent.
 */
export class Migration20261215140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `insert into "da_org_contact_relationship"
         ("id", "organization_id", "contact_id", "relationship_type", "related_contact_id", "role_label", "starts_at", "ends_at", "notes", "created_by_person_id", "updated_by_person_id")
       select
         'dacrel_bf_' || c."id",
         c."organization_id",
         c."id",
         case c."contact_type"
           when 'employee' then 'employee'
           when 'customer' then 'customer'
           when 'supplier' then 'supplier'
           else 'other'
         end,
         null, null, null,
         case when c."contact_type" = 'employee' then c."departed_at" else null end,
         null,
         coalesce(c."created_by_person_id", c."updated_by_person_id"),
         coalesce(c."updated_by_person_id", c."created_by_person_id")
       from "da_org_contact" c
       where c."deleted_at" is null
         and not exists (
           select 1 from "da_org_contact_relationship" r
           where r."id" = 'dacrel_bf_' || c."id"
              or (r."contact_id" = c."id" and r."deleted_at" is null)
         );`
    )
    this.addSql(
      `insert into "da_org_contact_channel"
         ("id", "organization_id", "contact_id", "channel_kind", "label", "purpose", "value", "is_default", "created_by_person_id", "updated_by_person_id")
       select
         'dacchan_bf_e_' || c."id",
         c."organization_id", c."id", 'email', null, 'general', btrim(c."business_email"), true,
         coalesce(c."created_by_person_id", c."updated_by_person_id"),
         coalesce(c."updated_by_person_id", c."created_by_person_id")
       from "da_org_contact" c
       where c."deleted_at" is null
         and c."business_email" is not null and btrim(c."business_email") <> ''
         and not exists (
           select 1 from "da_org_contact_channel" ch
           where ch."id" = 'dacchan_bf_e_' || c."id"
              or (ch."contact_id" = c."id" and ch."channel_kind" = 'email' and ch."deleted_at" is null)
         );`
    )
    this.addSql(
      `insert into "da_org_contact_channel"
         ("id", "organization_id", "contact_id", "channel_kind", "label", "purpose", "value", "is_default", "created_by_person_id", "updated_by_person_id")
       select
         'dacchan_bf_p_' || c."id",
         c."organization_id", c."id", 'phone', null, 'general', btrim(c."business_phone"), true,
         coalesce(c."created_by_person_id", c."updated_by_person_id"),
         coalesce(c."updated_by_person_id", c."created_by_person_id")
       from "da_org_contact" c
       where c."deleted_at" is null
         and c."business_phone" is not null and btrim(c."business_phone") <> ''
         and not exists (
           select 1 from "da_org_contact_channel" ch
           where ch."id" = 'dacchan_bf_p_' || c."id"
              or (ch."contact_id" = c."id" and ch."channel_kind" = 'phone' and ch."deleted_at" is null)
         );`
    )
  }

  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact_relationship" where "deleted_at" is null)
            or exists (select 1 from "da_org_contact_channel" where "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: relationship/channel provenance must be retained';
         end if;
       end $$;`
    )
  }
}
