import { Migration } from "@medusajs/framework/mikro-orm/migrations"

const HR_ACTIONS = [
  "hr.employees.read", "hr.employees.create", "hr.employees.update",
  "hr.periods.manage", "hr.departments.manage", "hr.titles.manage",
  "hr.compensation.read", "hr.compensation.manage", "hr.leave.read",
  "hr.leave.create", "hr.leave.decide", "hr.leave.balance",
  "hr.documents.read", "hr.documents.manage", "hr.config.manage", "hr.audit.read",
]

/** Append the HR catalog actions to existing system protected-Owner groups
 * (idempotent; mirrors DEFAULT_OWNER_ACTIONS). Normal groups are untouched:
 * owners grant HR actions explicitly through permission-group management. */
export class Migration20261213110000 extends Migration {
  override async up(): Promise<void> {
    const list = `[${HR_ACTIONS.map(a => `"${a}"`).join(",")}]`
    this.addSql(`update da_organization_permission_group g
      set actions = coalesce(g.actions, '[]'::jsonb) || '${list}'::jsonb,
          version = version + 1, updated_at = clock_timestamp()
      where g.is_system_owner_group = true and g.deleted_at is null
        and not (g.actions @> '${list}'::jsonb);`)
  }

  override async down(): Promise<void> {
    throw new Error("HR owner-group actions require a separately approved lossless rollback")
  }
}
