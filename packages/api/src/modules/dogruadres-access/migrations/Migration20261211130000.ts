import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * #778 Slice 1: company-private employee alias on the membership row.
 * The (person, organization) pair is the exact scope of the alias, so it
 * survives membership revocation with the employee's company history and
 * can never leak into another Organization or the global Person profile.
 */
export class Migration20261211130000 extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table da_organization_membership add column if not exists company_alias text;`)
    this.addSql(`alter table da_organization_membership drop constraint if exists da_organization_membership_company_alias_format;`)
    this.addSql(`alter table da_organization_membership add constraint da_organization_membership_company_alias_format check (company_alias is null or (length(btrim(company_alias)) between 1 and 80 and company_alias !~ '[[:cntrl:]]'));`)
  }

  async down(): Promise<void> {
    this.addSql(`alter table da_organization_membership drop constraint if exists da_organization_membership_company_alias_format;`)
    this.addSql(`alter table da_organization_membership drop column if exists company_alias;`)
  }
}
