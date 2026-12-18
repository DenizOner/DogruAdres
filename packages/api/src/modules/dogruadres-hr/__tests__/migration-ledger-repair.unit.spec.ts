import { Migration20261217160000 } from "../migrations/Migration20261217160000"

describe("HR migration-ledger collision repair source contract", () => {
  it("emits every additive idempotent HR DDL statement", async () => {
    const statements: string[] = []
    const runner = {
      addSql(sql: string) {
        statements.push(sql)
      },
    }

    await Migration20261217160000.prototype.up.call(runner as any)

    expect(statements.length).toBeGreaterThanOrEqual(20)
    const sql = statements.join("\n")
    for (const fragment of [
      'add column if not exists "linked_membership_id"',
      'add constraint "da_hr_employee_linked_membership_format"',
      'add column if not exists "valid_from"',
      'add column if not exists "valid_to"',
      'add column if not exists "scanned_clamav_identity"',
      'add column if not exists "compression"',
      'add column if not exists "stored_byte_length"',
      'add column if not exists "basis"',
      'add column if not exists "minutes_per_day"',
      'set "minutes_per_day" = 480',
      'add column if not exists "minutes_per_day_snapshot"',
      'add column if not exists "work_type"',
      'add column if not exists "store_id"',
    ]) {
      expect(sql).toContain(fragment)
    }
    expect(sql).not.toMatch(/\b(drop table|truncate|delete from)\b/i)
  })

  it("keeps rollback non-destructive because earlier colliding migrations may already own the schema", async () => {
    const addSql = jest.fn()
    await Migration20261217160000.prototype.down.call({ addSql } as any)
    expect(addSql).not.toHaveBeenCalled()
  })
})
