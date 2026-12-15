import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * REH-047 (#770): canonical_before snapshot column on merge provenance.
 * Stores prior canonical patchable-field values plus original channel
 * default flags so unmerge can reverse a merge exactly. Existing rows keep
 * NULL (legacy; never reinterpreted by assumption). Down-protection mirrors
 * the client_payload_hash precedent: dropping live snapshots (or any merge
 * provenance) would silently destroy reversibility, so down() refuses
 * while any merge row or snapshot exists.
 */
export class Migration20261214130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_org_contact_merge" add column if not exists "canonical_before" jsonb;`)
  }

  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact_merge" where "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: merge provenance and canonical snapshots must be retained';
         end if;
       end $$;`
    )
    this.addSql(`alter table "da_org_contact_merge" drop column if exists "canonical_before";`)
  }
}
