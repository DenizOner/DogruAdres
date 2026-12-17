import { Migration20261215150000 } from "../migrations/Migration20261215150000"

describe("HR notification receipt migration SQL contract", () => {
  it("creates idempotent module-owned receipts with per-person and dedup indexes", async () => {
    const migration = new Migration20261215150000(null as any, null as any) as any
    const statements: string[] = []
    migration.addSql = (sql: string) => statements.push(sql)
    await migration.up()
    expect(statements).toHaveLength(3)
    expect(statements[0]).toMatch(/create table if not exists "da_hr_notification_receipt"/i)
    expect(statements[0]).toMatch(/hr_audit_event_id.*references "da_hr_audit_event"/is)
    expect(statements[1]).toMatch(/unique index if not exists "da_hr_notif_dedup_uidx"/i)
    expect(statements[1]).toMatch(/"dedup_key"/)
    expect(statements[2]).toMatch(/index if not exists "da_hr_notif_person_idx"/i)
    expect(statements[2]).toMatch(/"person_id", "created_at" desc, "id"/i)
  })

  it("has an explicit down migration limited to the HR receipt objects", async () => {
    const migration = new Migration20261215150000(null as any, null as any) as any
    const statements: string[] = []
    migration.addSql = (sql: string) => statements.push(sql)
    await migration.down()
    expect(statements).toHaveLength(3)
    expect(statements[0]).toMatch(/drop index if exists "da_hr_notif_person_idx"/i)
    expect(statements[1]).toMatch(/drop index if exists "da_hr_notif_dedup_uidx"/i)
    expect(statements[2]).toMatch(/drop table if exists "da_hr_notification_receipt"/i)
  })
})
