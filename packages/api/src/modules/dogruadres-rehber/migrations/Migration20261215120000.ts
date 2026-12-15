import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Company-private alias for accountless employee cards (HR-REM-02, #65/#253):
 * the canonical alias owner is Membership.company_alias for linked employees
 * and this OrgContact field for accountless ones. Additive and null-safe;
 * down() refuses while any alias is set so company display data is never
 * silently dropped.
 */
export class Migration20261215120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_org_contact" add column if not exists "company_alias" text;`)
    this.addSql(`alter table "da_org_contact" drop constraint if exists "da_org_contact_company_alias_len";`)
    this.addSql(
      `alter table "da_org_contact" add constraint "da_org_contact_company_alias_len" check ("company_alias" is null or (length(btrim("company_alias")) between 1 and 80));`
    )
  }

  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin
         if exists (select 1 from "da_org_contact" where "company_alias" is not null and "deleted_at" is null) then
           raise exception 'REHBER_DOWN_REFUSED: company_alias must be retained';
         end if;
       end $$;`
    )
    this.addSql(`alter table "da_org_contact" drop constraint if exists "da_org_contact_company_alias_len";`)
    this.addSql(`alter table "da_org_contact" drop column if exists "company_alias";`)
  }
}
