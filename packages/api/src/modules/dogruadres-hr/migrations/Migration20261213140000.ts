import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Add document.restored to the HR audit action domain (archive/restore
 * retention lifecycle). Column/table data is unchanged. */
export class Migration20261213140000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_hr_audit_event" drop constraint if exists "da_hr_audit_event_action_check";`)
    this.addSql(`alter table "da_hr_audit_event" add constraint "da_hr_audit_event_action_check"
      check ("action" in ('employee.created','employee.updated','employee.person_linked','employment_period.opened','employment_period.closed','department.created','department.updated','department.archived','title.created','title.updated','title.archived','compensation.created','compensation.closed','leave_type.created','leave_type.updated','leave.requested','leave.approved','leave.rejected','leave.cancelled','leave.balance_adjusted','document.created','document.version_added','document.archived','document.restored'));`)
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "da_hr_audit_event" drop constraint if exists "da_hr_audit_event_action_check";`)
    this.addSql(`alter table "da_hr_audit_event" add constraint "da_hr_audit_event_action_check"
      check ("action" in ('employee.created','employee.updated','employee.person_linked','employment_period.opened','employment_period.closed','department.created','department.updated','department.archived','title.created','title.updated','title.archived','compensation.created','compensation.closed','leave_type.created','leave_type.updated','leave.requested','leave.approved','leave.rejected','leave.cancelled','leave.balance_adjusted','document.created','document.version_added','document.archived'));`)
  }
}
