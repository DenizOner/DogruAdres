import { Migration20261219000000 } from "../migrations/Migration20261219000000"

describe("KM-20 appearance migration SQL contract", () => {
  it("creates the Person-scoped canonical preference table and strict checks", async () => {
    const migration = new Migration20261219000000(null as any, null as any) as any
    const statements: string[] = []
    migration.addSql = (sql: string) => statements.push(sql)
    await migration.up()
    expect(statements).toHaveLength(1)
    expect(statements[0]).toMatch(/create table if not exists da_person_appearance/i)
    expect(statements[0]).toMatch(/person_id text not null unique references da_person\(id\)/i)
    expect(statements[0]).toMatch(/ui_locale in \(\x27tr\x27,\x27en\x27,\x27ar\x27\)/i)
    expect(statements[0]).toMatch(/display_currency in \(\x27TRY\x27,\x27USD\x27,\x27EUR\x27\)/i)
    expect(statements[0]).toMatch(/navigation_country ~ \x27\^\[A-Z\]\{2\}\$\x27/i)
    expect(statements[0]).toMatch(/theme_mode in \(\x27system\x27,\x27light\x27,\x27dark\x27\)/i)
    expect(statements[0]).toMatch(/version between 1 and 2147483646/i)
  })

  it("keeps destructive rollback blocked until a lossless plan is approved", async () => {
    const migration = new Migration20261219000000(null as any, null as any)
    await expect(migration.down()).rejects.toThrow("separately approved lossless rollback")
  })
})
