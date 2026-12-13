import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Normalize protected Owner-group action lists to distinct values.
 * Migration20261213110000 appends HR actions without dedup; a partially
 * pre-seeded group could hold duplicates. All consumers use includes/union
 * semantics, so this is hygiene, applied only where duplicates exist. */
export class Migration20261213150000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`update da_organization_permission_group g
      set actions = (
        select coalesce(jsonb_agg(distinct e), '[]'::jsonb)
        from jsonb_array_elements(coalesce(g.actions, '[]'::jsonb)) e
      ),
          version = version + 1, updated_at = clock_timestamp()
      where g.is_system_owner_group = true and g.deleted_at is null
        and jsonb_array_length(coalesce(g.actions, '[]'::jsonb)) <> (
          select count(distinct e) from jsonb_array_elements(coalesce(g.actions, '[]'::jsonb)) e
        );`)
  }

  override async down(): Promise<void> {
    throw new Error("Owner-group action dedup is not reversible by design; duplicates are harmless by includes semantics")
  }
}
