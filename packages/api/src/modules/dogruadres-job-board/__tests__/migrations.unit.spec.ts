jest.mock("@medusajs/framework/mikro-orm/migrations", () => ({
  Migration: class {
    statements: string[] = []
    addSql(statement: string) {
      this.statements.push(statement)
    }
  },
}))

import { Migration20261225130000 } from "../migrations/Migration20261225130000"

describe("DA-JOB initial PostgreSQL schema migration", () => {
  it("creates isolated Job Board, Person-owned candidate and durable audit tables", async () => {
    const migration = new Migration20261225130000() as any
    await migration.up()
    const statements = migration.statements as string[]
    const sql = statements.join("\n")

    for (const table of [
      "da_job_listing",
      "da_job_candidate_profile",
      "da_job_candidate_employment",
      "da_job_real_person_proof",
      "da_job_application",
      "da_job_audit_event",
      "da_job_audit_outbox",
    ]) {
      expect(sql).toContain('create table if not exists "' + table + '"')
    }

    expect(sql).toContain('references "da_organization"')
    expect(sql).toContain('references "da_person"')
    expect(sql).toContain('references "da_job_candidate_profile"("id","person_id")')
    expect(sql).toContain('references "da_job_listing"("id","organization_id")')
    expect(sql).toContain('unique index if not exists "IDX_da_job_candidate_profile_person_unique"')
    expect(sql).toContain('unique index if not exists "IDX_da_job_application_listing_person_unique"')
    expect(sql).toContain('unique index if not exists "IDX_da_job_real_person_proof_provider_reference_unique"')
    expect(sql).toContain("'job-candidate-profile'")
    expect(sql).toContain("'job-applications'")
    expect(sql).toContain("'job-identity-proof'")
    expect(sql).toContain("status in ('pending','delivered','quarantined')")
    expect(sql).toContain('attempt_count" between 0 and 5')
    expect(sql).toContain("IDX_da_job_audit_outbox_source_unique")
    expect(statements.length).toBeGreaterThanOrEqual(15)
  })

  it("keeps candidate identity proof provider-owned and does not invent a public proof writer", async () => {
    const migration = new Migration20261225130000() as any
    await migration.up()
    const sql = (migration.statements as string[]).join("\n")
    expect(sql).toContain("provider_reference_hash")
    expect(sql).toContain("verified_at")
    expect(sql).toContain("revoked_at")
    expect(sql).not.toContain("insert into da_job_real_person_proof")
    expect(sql).not.toContain("expires_at")
    expect(sql).not.toContain("delete from da_job_candidate_profile")
  })

  it("refuses destructive rollback while the approved personal-data retention process is absent", async () => {
    const migration = new Migration20261225130000() as any
    await expect(migration.down()).rejects.toThrow(
      "DA-JOB contains personal profiles, applications and audit evidence",
    )
    expect(migration.statements).toEqual([])
  })
})
