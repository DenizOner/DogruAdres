import { Migration } from "@medusajs/framework/mikro-orm/migrations"

const JOB_ACTIONS = [
  "job.listings.manage",
  "job.applications.read",
  "job.applications.manage",
]

/** Keep already-provisioned protected Owner groups aligned with the single
 * central permission catalog. Normal groups are untouched and must receive
 * job permissions explicitly through existing permission-group management. */
export class Migration20261225190000 extends Migration {
  override async up(): Promise<void> {
    // Add only missing actions. Repairing a partially provisioned Owner group
    // must never duplicate an existing JSON array item.
    const actionArray = `ARRAY[${JOB_ACTIONS.map(action => `'${action}'`).join(",")}]`
    this.addSql(`update da_organization_permission_group g
      set actions = coalesce(g.actions, '[]'::jsonb) || coalesce((
        select jsonb_agg(to_jsonb(required.action) order by required.position)
        from unnest(${actionArray}::text[]) with ordinality as required(action,position)
        where not (coalesce(g.actions, '[]'::jsonb) ? required.action)
      ), '[]'::jsonb),
      version = version + 1, updated_at = clock_timestamp()
      where g.is_system_owner_group = true and g.deleted_at is null
        and exists (
          select 1 from unnest(${actionArray}::text[]) as required(action)
          where not (coalesce(g.actions, '[]'::jsonb) ? required.action)
        );`)
  }
  override async down(): Promise<void> {
    throw new Error("Job Board Owner permissions require a separately approved lossless rollback")
  }
}
