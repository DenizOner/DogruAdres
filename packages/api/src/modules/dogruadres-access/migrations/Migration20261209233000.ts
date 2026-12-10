import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Applicant-chosen Organization URL short name preference. The preference is
 * advisory at application time: approval re-resolves it under the global slug
 * allocation lock and falls back to a numeric suffix when already taken, so
 * this column intentionally has no unique index (several drafts may request
 * the same value; only the issued Organization slug is unique).
 */
export class Migration20261209233000 extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table da_organization_application add column if not exists requested_slug text;`)
    this.addSql(`alter table da_organization_application drop constraint if exists da_organization_application_requested_slug_format;`)
    this.addSql(`alter table da_organization_application add constraint da_organization_application_requested_slug_format check (requested_slug is null or (requested_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(requested_slug) between 3 and 60));`)
  }

  async down(): Promise<void> {
    this.addSql(`alter table da_organization_application drop constraint if exists da_organization_application_requested_slug_format;`)
    this.addSql(`alter table da_organization_application drop column if exists requested_slug;`)
  }
}
