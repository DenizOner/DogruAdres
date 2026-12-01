import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Support server-side locked session state for idle/manual lock screen (#lock-screen). */
export class Migration20261201233000 extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table da_browser_session drop constraint if exists da_browser_session_status_check;`)
    this.addSql(`alter table da_browser_session add constraint da_browser_session_status_check check(status in ('active','locked','revoked','expired'));`)
    this.addSql(`alter table da_browser_session add column if not exists locked_at timestamptz;`)
  }

  async down(): Promise<void> {
    throw new Error("Security-state rollback is destructive. Retain da_browser_session status and locked_at column.")
  }
}
