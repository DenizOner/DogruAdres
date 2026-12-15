import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * REH-045 (#770): idempotency payload-hash column for create replay
 * protection. Existing rows keep NULL (legacy, never trusted as an
 * equal-payload replay). Down-protection mirrors the access-permission
 * precedent (Migration20261211110000): dropping the hash column while
 * contacts exist would silently degrade replay safety, so down() refuses
 * when any non-null hash is present.
 */
export class Migration20261214120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_org_contact" add column if not exists "client_payload_hash" text;`)
    this.addSql(
      `alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`
    )
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted','contact.relationship_updated','contact.channel_updated','contact.archived','contact.restored','contact.merged','contact.unmerged','contact.person_linked','contact.person_unlinked'));`
    )
  }

  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact" where "client_payload_hash" is not null and "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: client_payload_hash provenance must be retained';
         end if;
       end $$;`
    )
    this.addSql(`alter table "da_org_contact_audit_event" drop constraint if exists "da_org_contact_audit_event_action_check";`)
    this.addSql(
      `alter table "da_org_contact_audit_event" add constraint "da_org_contact_audit_event_action_check" check ("action" in ('contact.created','contact.updated','contact.departed','contact.deleted','contact.relationship_updated','contact.channel_updated','contact.archived','contact.restored','contact.merged','contact.unmerged'));`
    )
    this.addSql(`alter table "da_org_contact" drop column if exists "client_payload_hash";`)
  }
}
