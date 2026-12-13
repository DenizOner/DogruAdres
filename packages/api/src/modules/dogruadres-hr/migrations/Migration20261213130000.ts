import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** One linked Person per Organization across employee cards (self-service
 * identity must be unambiguous). Replaces the plain lookup index created by
 * Migration20261213120000 with a partial unique index. */
export class Migration20261213130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_da_hr_employee_org_linked_person_live";`)
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_linked_person_live"
      ON "da_hr_employee" ("organization_id","linked_person_id")
      WHERE deleted_at IS NULL AND linked_person_id IS NOT NULL;`)
  }

  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_da_hr_employee_org_linked_person_live";`)
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_da_hr_employee_org_linked_person_live"
      ON "da_hr_employee" ("organization_id","linked_person_id")
      WHERE deleted_at IS NULL AND linked_person_id IS NOT NULL;`)
  }
}
