import { PersonalNotifications } from "../notifications/personal-notifications"
import { IdentityAccessDenied, IdentitySessions } from "../sessions/identity-session"

const TOKEN = "a".repeat(43)
const PERSON = "daprs_notification_test"
const session = { id: "session_test", person_id: PERSON, actor_type: "user", actor_id: "user_test" }

function makeDb(): any {
  return { execute: jest.fn(async (_sql: string, _params: unknown[] = []) => []) }
}

describe("PersonalNotifications HR projection", () => {
  beforeEach(() => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
  })

  afterEach(() => jest.restoreAllMocks())

  it("fails closed when the session is absent and when the selected organization is not authorized", async () => {
    const db = makeDb()
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValueOnce(null as any)
    const service = new PersonalNotifications(db as any)
    await expect(service.list(TOKEN)).rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(db.execute).not.toHaveBeenCalled()

    jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue({ organizations: [] } as any)
    await expect(service.list(TOKEN, 0, "daorg_unrelated")).rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(db.execute).not.toHaveBeenCalled()
  })

  it.each([
    ["employee.person_linked", "Çalışan kaydınız bağlandı"],
    ["employment_period.opened", "İstihdam döneminiz açıldı"],
    ["employment_period.closed", "İstihdam döneminiz kapatıldı"],
    ["leave.requested", "İzin talebiniz alındı"],
    ["leave.approved", "İzin talebiniz onaylandı"],
    ["leave.rejected", "İzin talebiniz reddedildi"],
    ["leave.cancelled", "İzin talebiniz iptal edildi"],
    ["document.created", "Özlük belgeniz eklendi"],
    ["document.version_added", "Özlük belgeniz eklendi"],
    ["document.expiring", "Belgenizin geçerlilik süresi dolmak üzere"],
  ])("projects only the safe Turkish HR summary for %s", async (action, expectedTitle) => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{
      unread_count: 1, total: 1,
      items: [{ id: "dahnt_receipt", created_at: "2026-12-17T08:00:00Z", read_at: null, action, permission_mode: null, organization_name: "Sentetik A.Ş." }],
    }])
    const service = new PersonalNotifications(db as any)
    const result = await service.list(TOKEN)
    expect(result.unread_count).toBe(1)
    expect(result.next_offset).toBeNull()
    expect(result.notifications).toHaveLength(1)
    expect(result.notifications[0].title).toBe(expectedTitle)
    expect(result.notifications[0].context).toBe("Sentetik A.Ş.")
    expect(result.notifications[0].id).toBe("dahnt_receipt")
    expect(JSON.stringify(result)).not.toMatch(/salary|amount|reason|compensation|staff_payload/i)
    expect(db.execute).toHaveBeenCalledTimes(1)
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("with authorized as"), expect.arrayContaining([PERSON]))
  })

  it("keeps offboarding closure notices personal and masks the former organization name", async () => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{
      unread_count: 1, total: 1,
      items: [{ id: "dahnt_exit", created_at: "2026-12-17T08:00:00Z", read_at: null, action: "employment_period.closed", permission_mode: null, organization_name: null }],
    }])
    const result = await new PersonalNotifications(db as any).list(TOKEN)
    expect(result.notifications[0].context).toBe("Kişisel hesabınız")
    expect(result.notifications[0].description).toContain("geçmiş İK kayıtlarınız korunur")
  })

  it("reads an HR-owned receipt once and writes the Foundation read audit/outbox", async () => {
    const db = makeDb()
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("from da_hr_notification_receipt r")) return [{ id: "dahnt_receipt", read_at: null }]
      return []
    })
    const service = new PersonalNotifications(db as any)
    await expect(service.read(TOKEN, "dahnt_receipt")).resolves.toEqual({ success: true })
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_hr_notification_receipt"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("insert into da_security_outbox"))).toBe(true)
  })

  it("does not duplicate read audit/outbox for an already-read HR receipt", async () => {
    const db = makeDb()
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("from da_hr_notification_receipt r")) return [{ id: "dahnt_receipt", read_at: "2026-12-16T10:00:00Z" }]
      return []
    })
    await expect(new PersonalNotifications(db as any).read(TOKEN, "dahnt_receipt")).resolves.toEqual({ success: true })
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_hr_notification_receipt"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("insert into da_security_outbox"))).toBe(false)
  })

  it("does not expose a receipt belonging to another Person or an unauthorized organization", async () => {
    const db = makeDb()
    await expect(new PersonalNotifications(db as any).read(TOKEN, "dahnt_foreign")).rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_hr_notification_receipt"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(false)
  })
  it("preserves the pre-existing membership-joined notification projection beside HR events", async () => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{
      unread_count: 1, total: 1,
      items: [{ id: "danot_legacy_joined", created_at: "2026-12-17T08:00:00Z", read_at: null, action: "organization.membership_joined", permission_mode: null, organization_name: "Eski Akış A.Ş." }],
    }])
    const result = await new PersonalNotifications(db as any).list(TOKEN)
    expect(result.notifications[0]).toMatchObject({
      id: "danot_legacy_joined", title: "Şirkete hoş geldiniz", context: "Eski Akış A.Ş.",
    })
    expect(result.notifications[0].description).toContain("Şirket üyeliğiniz etkinleştirildi")
  })

  it("still marks a Foundation-owned legacy receipt read when it is not an HR receipt", async () => {
    const db = makeDb()
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("from da_notification_receipt n")) return [{ id: "danot_legacy_read", read_at: null }]
      return []
    })
    await expect(new PersonalNotifications(db as any).read(TOKEN, "danot_legacy_read")).resolves.toEqual({ success: true })
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_notification_receipt"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_hr_notification_receipt"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(true)
  })
})
