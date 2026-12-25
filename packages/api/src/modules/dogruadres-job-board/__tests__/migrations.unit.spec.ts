import { Migration20261225180000 } from "../migrations/Migration20261225180000"
import { Migration20261225200000 } from "../migrations/Migration20261225200000"
import { Migration20261225190000 } from "../../dogruadres-access/migrations/Migration20261225190000"
import { Migration20261225210000 } from "../../dogruadres-audit-index/migrations/Migration20261225210000"

type MigrationConstructor = new (driver: any, config: any) => {
  addSql(statement: string): void
  up(): Promise<void>
  down(): Promise<void>
}

function makeMigration(Ctor: MigrationConstructor) {
  // Migration's base constructor requires a driver and configuration, but
  // these unit tests only capture emitted SQL and never execute a DB query.
  return new Ctor({} as any, {} as any)
}

/** Capture the SQL emitted by the real migration class without a database. */
async function collectSql(Ctor: MigrationConstructor): Promise<string[]> {
  const migration = makeMigration(Ctor)
  const statements: string[] = []
  migration.addSql = (statement: string) => statements.push(statement)
  await migration.up()
  return statements
}

describe("Job Board production migrations", () => {
  it("creates Person-owned candidate records and Organization-scoped listing/application constraints", async () => {
    const sql = (await collectSql(Migration20261225180000)).join(" ")
    for (const table of [
      "da_job_listing", "da_job_candidate_profile", "da_job_candidate_employment",
      "da_job_real_person_proof", "da_job_application",
    ]) expect(sql).toContain('create table if not exists "' + table + '"')
    expect(sql).toContain('foreign key("organization_id") references "da_organization"("id")')
    expect(sql).toContain('foreign key("person_id") references "da_person"("id")')
    expect(sql).toContain('foreign key("profile_id","person_id")')
    expect(sql).toContain('foreign key("listing_id","organization_id")')
    expect(sql).toContain('unique index if not exists "IDX_da_job_candidate_profile_person_unique"')
    expect(sql).toContain('unique index if not exists "IDX_da_job_application_listing_person_unique"')
    expect(sql).toContain("retention_class")
    expect(sql).not.toMatch(/create table[^;]*(?:da_hr_employee|da_hr_employee_record)/i)
    expect(sql).not.toMatch(/delete from|drop table|create trigger/i)
  })

  it("creates an append-only Job Board audit source and a durable fenced outbox", async () => {
    const sql = (await collectSql(Migration20261225200000)).join(" ")
    expect(sql).toContain('create table if not exists "da_job_board_audit_event"')
    expect(sql).toContain('create table if not exists "da_job_board_audit_outbox"')
    expect(sql).toContain("da_job_board_audit_event_append_only_rows")
    expect(sql).toContain("da_job_board_audit_event_append_only_truncate")
    expect(sql).toContain("da_job_board_audit_outbox_no_delete")
    expect(sql).toContain("da_job_board_audit_outbox_no_truncate")
    expect(sql).toContain("lease_token")
    expect(sql).toContain("lease_expires_at")
    expect(sql).toContain("attempt_count")
    expect(sql).toContain("'dogruadres-job-board'")
  })

  it("adds only missing Job Board permissions to live protected Owner groups", async () => {
    const sql = (await collectSql(Migration20261225190000)).join(" ")
    expect(sql).toContain("is_system_owner_group = true")
    expect(sql).toContain("deleted_at is null")
    expect(sql).toContain("job.listings.manage")
    expect(sql).toContain("job.applications.read")
    expect(sql).toContain("job.applications.manage")
    expect(sql).toContain("where not (coalesce(g.actions, '[]'::jsonb) ? required.action)")
    expect(sql).not.toMatch(/update da_organization_permission_group[\\s\\S]*?is_system_owner_group = false/)
  })

  it("registers the Job Board audit source without broadening unrelated modules", async () => {
    const sql = (await collectSql(Migration20261225210000)).join(" ")
    expect(sql).toContain('drop constraint if exists "da_audit_index_entry_source_module_check"')
    expect(sql).toContain('add constraint "da_audit_index_entry_source_module_check"')
    expect(sql).toContain("'dogruadres-job-board'")
    expect(sql).toContain("'dogruadres-access'")
    expect(sql).toContain("'dogruadres-hr'")
  })

  it("refuses destructive rollback for personal records, append-only audit and permission evidence", async () => {
    await expect(makeMigration(Migration20261225180000).down()).rejects.toThrow("#589")
    await expect(makeMigration(Migration20261225200000).down()).rejects.toThrow("append-only")
    await expect(makeMigration(Migration20261225190000).down()).rejects.toThrow("lossless rollback")
    await expect(makeMigration(Migration20261225210000).down()).rejects.toThrow("preservation plan")
  })
})
