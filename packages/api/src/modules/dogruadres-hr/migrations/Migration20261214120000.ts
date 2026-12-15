import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** DR-11 offboarding link: nullable canonical membership reference on the HR
 * employee card. Additive only; existing rows keep NULL (accountless or
 * not-yet-linked employees resolve their membership server-side at close). */
export class Migration20261214120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_hr_employee" add column if not exists "linked_membership_id" text;`)
    this.addSql(`alter table "da_hr_employee" drop constraint if exists "da_hr_employee_linked_membership_format";`)
    this.addSql(`alter table "da_hr_employee" add constraint "da_hr_employee_linked_membership_format" check ("linked_membership_id" is null or ("linked_membership_id" ~ '^daomem_[A-Za-z0-9_-]{1,80}$'));`)
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "da_hr_employee" drop constraint if exists "da_hr_employee_linked_membership_format";`)
    this.addSql(`alter table "da_hr_employee" drop column if exists "linked_membership_id";`)
  }
}
