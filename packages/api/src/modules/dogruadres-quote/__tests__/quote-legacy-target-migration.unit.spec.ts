import { Migration20261215000001 } from "../migrations/Migration20261215000001"

describe("DA-QUOTE-REPAIR forward-only migration unit contract", () => {
  it("executes all three narrowly-scoped repair statements and preserves the proof predicates", async () => {
    const migration = new Migration20261215000001(null as any, null as any) as any
    const statements: string[] = []
    migration.addSql = (sql: string) => statements.push(sql)
    await migration.up()
    expect(statements).toHaveLength(3)
    expect(statements[0]).toMatch(/with explicit as/i)
    expect(statements[0]).toMatch(/quote\.version_created/i)
    expect(statements[0]).toMatch(/2026-12-13T15:49:00Z/i)
    expect(statements[0]).toMatch(/daqs_backfill_%/i)
    expect(statements[0]).toMatch(/target_contact_id.*recipient_contact_id/is)
    expect(statements[1]).toMatch(/update "da_quote_version"/i)
    expect(statements[1]).toMatch(/target_contact_id.*recipient_contact_id/is)
    expect(statements[1]).toMatch(/target_legacy_unknown/i)
    expect(statements[1]).toMatch(/daqs_backfill_%/i)
    // Rule 4 uses row-level EXISTS predicates (quote-level unknown flag and
    // backfill send), NOT a quote-wide NOT EXISTS guard that would suppress
    // clearing one version when a sibling has a deliberate mismatch.
    expect(statements[1]).not.toMatch(/not exists/i)
    expect(statements[2]).toMatch(/update "da_quote" q/i)
    expect(statements[2]).toMatch(/target_legacy_unknown" = true/i)
    for (const statement of statements) {
      expect(statement).not.toMatch(/\b(?:DELETE|DROP|TRUNCATE|GRANT|REVOKE)\b/i)
    }
  })

  it("refuses destructive rollback without an approved lossless preservation plan", async () => {
    const migration = new Migration20261215000001(null as any, null as any)
    await expect(migration.down()).rejects.toThrow("approved quote history preservation plan")
  })
})
