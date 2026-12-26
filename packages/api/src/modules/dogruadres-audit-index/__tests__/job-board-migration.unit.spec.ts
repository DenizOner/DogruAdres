jest.mock("@medusajs/framework/mikro-orm/migrations", () => ({
  Migration: class {
    statements: string[] = []
    addSql(statement: string) {
      this.statements.push(statement)
    }
  },
}))

import { Migration20261225140000 } from "../migrations/Migration20261225140000"

describe("Audit Index Job Board source registration migration", () => {
  it("widens the existing source allowlist without deleting or rewriting audit rows", async () => {
    const migration = new Migration20261225140000() as any
    await migration.up()
    const statements = migration.statements as string[]
    expect(statements).toHaveLength(2)
    expect(statements[0]).toContain('drop constraint if exists "da_audit_index_entry_source_module_check"')
    expect(statements[1]).toContain('add constraint "da_audit_index_entry_source_module_check"')
    expect(statements[1]).toContain("'dogruadres-job-board'")
    for (const existingSource of [
      "dogruadres-access",
      "dogruadres-vehicle",
      "dogruadres-rehber",
      "dogruadres-catalog-merge",
      "dogruadres-inventory",
      "dogruadres-quote",
      "dogruadres-hr",
    ]) expect(statements[1]).toContain("'" + existingSource + "'")
    expect(statements.join("\n")).not.toMatch(/\b(delete|truncate)\s+from?\b/i)
  })

  it("refuses rollback that would make retained Job Board events unreadable", async () => {
    const migration = new Migration20261225140000() as any
    await expect(migration.down()).rejects.toThrow(
      "Audit Index source narrowing would make retained Job Board evidence unreadable",
    )
    expect(migration.statements).toEqual([])
  })
})
