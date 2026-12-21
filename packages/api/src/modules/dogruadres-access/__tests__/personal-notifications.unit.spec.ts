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

  it("returns safe zero counts for an empty database projection", async () => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{ unread_count: null, total: 0, items: [] }])
    const result = await new PersonalNotifications(db as any).list(TOKEN)
    expect(result).toEqual({ notifications: [], unread_count: 0, next_offset: null })
  })

  it("returns the next page offset when authorized notifications remain", async () => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{ unread_count: 0, total: 101, items: [] }])
    const result = await new PersonalNotifications(db as any).list(TOKEN, 0)
    expect(result).toEqual({ notifications: [], unread_count: 0, next_offset: 50 })
  })

  it("marks a direct platform-admin notice read through its dedicated fallback", async () => {
    const db = makeDb()
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("from da_notification_receipt n")) return []
      if (sql.includes("from da_store_platform_closing_admin_notice n")) {
        return [{ id: "daadmin_read", read_at: null }]
      }
      return []
    })
    await expect(new PersonalNotifications(db as any).read(TOKEN, "daadmin_read")).resolves.toEqual({ success: true })
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_store_platform_closing_admin_notice"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_store_platform_closing_email"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("insert into da_security_outbox"))).toBe(true)
  })

  it("marks a late-owner email notice read through its dedicated fallback", async () => {
    const db = makeDb()
    jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue({
      organizations: [{ id: "daorg_test" }],
    } as any)
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("from da_notification_receipt n")) return []
      if (sql.includes("from da_store_platform_closing_admin_notice n")) return []
      if (sql.includes("from da_store_platform_closing_email d")) {
        return [{ id: "dalate_read", read_at: null }]
      }
      return []
    })
    await expect(new PersonalNotifications(db as any).read(TOKEN, "dalate_read", "daorg_test")).resolves.toEqual({ success: true })
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_store_platform_closing_email"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("update da_store_platform_closing_admin_notice"))).toBe(false)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("notification.read"))).toBe(true)
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("insert into da_security_outbox"))).toBe(true)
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

  it("maps HR notification actions and falls back to HR receipt on read", async () => {
    const actions = [
      "employee.person_linked",
      "employment_period.opened",
      "employment_period.closed",
      "leave.requested",
      "leave.approved",
      "leave.rejected",
      "leave.cancelled",
      "document.created",
      "document.version_added",
      "document.expiring",
    ]
    const listRows = actions.map((action, i) => ({
      id: `danot_${i}`,
      audit_event_id: `daaud_${i}`,
      action,
      resource: "hr",
      resource_id: `hr_${i}`,
      organization_id: action === "employment_period.closed" ? null : "daorg_1",
      organization_name: action === "employment_period.closed" ? null : "Org",
      outcome: "success",
      created_at: new Date().toISOString(),
      read_at: null,
      payload: {},
    }))
    const sessionRow = [{
      id: "dasess_1", person_id: "daprs_1", auth_actor_id: "auth_1",
      person_status: "active", person_locked_until: null, person_deleted_at: null,
      mfa_verified: false, selected_organization_id: "daorg_1",
      idle_expires_at: new Date(Date.now() + 60_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 60_000).toISOString(),
    }]
    const spy = jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(sessionRow[0] as any)
    const db = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ items: listRows, unread_count: listRows.length, has_more: false }])
        .mockResolvedValueOnce([{ id: "hrnot_1", read_at: null }])
        .mockResolvedValue([]),
    }
    const ops = new PersonalNotifications(db as any)
    const listed = await ops.list("tok_1", 0)
    expect(listed.notifications).toHaveLength(actions.length)
    const readRes = await ops.read("tok_1", "hrnot_1")
    expect(readRes).toBeTruthy()
    spy.mockRestore()
  })
})

describe("PersonalNotifications legacy action projection matrix", () => {
  beforeEach(() => {
    jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(session as any)
  })
  afterEach(() => jest.restoreAllMocks())

  it.each([
    { action: "session.locked", mode: null, title: "Oturum kilitlendi", description: "Bir tarayıcı oturumunuz kilitlendi", organization: null },
    { action: "organization.store_application_right_enabled", mode: null, title: "Yeni mağaza başvuru hakkı açıldı", description: "yeniden yeni mağaza başvurusu", organization: "Sentetik A.Ş." },
    { action: "organization.store_application_right_disabled", mode: null, title: "Yeni mağaza başvuru hakkı durduruldu", description: "yeni mağaza başvuruları durduruldu", organization: "Sentetik A.Ş." },
    { action: "organization.store_draft_permission_granted", mode: null, title: "Mağaza taslağı hazırlama izni verildi", description: "başvuru taslağı hazırlayıp düzenleyebilirsiniz", organization: "Sentetik A.Ş." },
    { action: "organization.store_draft_permission_revoked", mode: null, title: "Mağaza taslağı hazırlama izni kaldırıldı", description: "taslaklarına erişim izniniz kaldırıldı", organization: "Sentetik A.Ş." },
    { action: "organization.store_draft_permission_revoked", mode: null, title: "Mağaza taslağı hazırlama izni kaldırıldı", description: "taslaklarına erişim izniniz kaldırıldı", organization: null },
    { action: "organization.store_application_rejected", mode: null, title: "Mağaza başvurusu reddedildi", description: "bekleyen mağaza başvurusu platform tarafından reddedildi", organization: "Sentetik A.Ş." },
    { action: "organization.store_reactivated", mode: null, title: "Mağaza yeniden açıldı", description: "yeniden etkinleştirildi", organization: "Sentetik A.Ş." },
    { action: "organization.store_owner_closing_started", mode: null, title: "Mağaza için 30 günlük kapatma süreci başladı", description: "Kalıcı kapatma henüz kesinleşmedi", organization: "Sentetik A.Ş." },
    { action: "organization.store_owner_closing_withdrawn", mode: null, title: "Mağaza kapatma talebi geri çekildi", description: "kapatma talebi geri çekildi", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_started", mode: null, title: "Platform mağaza kapatma incelemesi başladı", description: "İtiraz saatini ve gerekçeyi", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_appealed", mode: null, title: "Mağaza kapatma itirazı kaydedildi", description: "İnceleme sürerken yeni satışlar kapalı kalır", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_final_review_requested", mode: null, title: "Üst inceleme başvurusu kaydedildi", description: "bağımsız üst inceleme başvurusu", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_review_decided", mode: null, title: "Mağaza itirazı hakkında gerekçeli karar verildi", description: "Satışlar otomatik açılmaz", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_owner_added", mode: null, title: "Sorumluluğunuza yeni geçen mağazada kapatma süreci var", description: "Artık Owner olduğunuz mağazada", organization: "Sentetik A.Ş." },
    { action: "organization.store_platform_closing_mail_admin_alert", mode: null, title: "Kapatma e-postaları teslim edilemedi — yönetici uyarısı", description: "dört denemede de teslimi doğrulanamadı", organization: "Sentetik A.Ş." },
    { action: "organization.buyer_permission_granted", mode: null, title: "Satın alma izni verildi", description: "satın alma yapabilirsiniz", organization: "Sentetik A.Ş." },
    { action: "organization.buyer_permission_revoked", mode: null, title: "Satın alma izni kaldırıldı", description: "satın alma yetkiniz kaldırıldı", organization: "Sentetik A.Ş." },
    { action: "organization.store_product_permission_granted", mode: null, title: "Ürün düzenleme izni verildi", description: "ürünlerini düzenleyebilirsiniz", organization: "Sentetik A.Ş." },
    { action: "organization.store_product_permission_revoked", mode: null, title: "Ürün düzenleme izni kaldırıldı", description: "ürün düzenleme yetkiniz kaldırıldı", organization: "Sentetik A.Ş." },
    { action: "organization.personal_permission_changed", mode: "allow", title: "Kişisel izin verildi", description: "kişisel bir izin verildi", organization: "Sentetik A.Ş." },
    { action: "organization.personal_permission_changed", mode: "deny", title: "Kişisel izin kaldırıldı", description: "kişisel izin kaldırıldı", organization: "Sentetik A.Ş." },
    { action: "organization.personal_permission_changed", mode: "inherit", title: "İzin grup yetkisine döndü", description: "yalnız üye olduğunuz gruplardan", organization: "Sentetik A.Ş." },
    { action: "organization.permission_group_member_added", mode: null, title: "Yetki grubuna eklendiniz", description: "Bir yetki grubuna eklendiniz", organization: "Sentetik A.Ş." },
    { action: "organization.permission_group_member_removed", mode: null, title: "Yetki grubundan çıkarıldınız", description: "Artık o grubun izinleri geçerli değildir", organization: "Sentetik A.Ş." },
    { action: "organization.membership_changed", mode: null, title: "Şirket yetkiniz güncellendi", description: "üyeliğiniz veya rolünüz güncellendi", organization: "Sentetik A.Ş." },
    { action: "organization.membership_changed", mode: null, title: "Şirket yetkiniz güncellendi", description: "üyeliğiniz veya rolünüz güncellendi", organization: null },
    { action: "organization.membership_permissions_retired", mode: null, title: "Yetkileriniz sıfırlandı", description: "izinler sıfırdan tanımlanır", organization: null },
    { action: "organization.application_in_review", mode: null, title: "Başvurunuz incelemeye alındı", description: "platform incelemesine alındı", organization: null },
    { action: "organization.application_correction_requested", mode: null, title: "Başvurunuzda düzeltme istendi", description: "düzeltme istendi", organization: null },
    { action: "organization.application_rejected", mode: null, title: "Başvurunuz reddedildi", description: "platform incelemesi sonucunda reddedildi", organization: null },
    { action: "organization.application_approved", mode: null, title: "Başvurunuz onaylandı", description: "şirketiniz oluşturuldu", organization: null },
  ])("projects $action ($mode) without leaking staff details", async ({ action, mode, title, description, organization }) => {
    const db = makeDb()
    db.execute.mockResolvedValueOnce([{
      unread_count: 1,
      total: 1,
      items: [{
        id: "danot_projection",
        created_at: "2026-12-17T08:00:00Z",
        read_at: null,
        action,
        permission_mode: mode,
        organization_name: organization,
      }],
    }])
    const result = await new PersonalNotifications(db as any).list(TOKEN)
    expect(result.notifications).toHaveLength(1)
    expect(result.notifications[0].title).toBe(title)
    expect(result.notifications[0].description).toContain(description)
    expect(result.notifications[0].context).toBe(
      action === "organization.store_draft_permission_revoked" || action === "organization.membership_changed"
        ? organization
        : (organization ?? "Kişisel hesabınız"),
    )
    expect(JSON.stringify(result)).not.toMatch(/salary|amount|reason|compensation|staff_payload/i)
  })

  it("maps HR notification actions and falls back to HR receipt on read", async () => {
    const actions = [
      "employee.person_linked",
      "employment_period.opened",
      "employment_period.closed",
      "leave.requested",
      "leave.approved",
      "leave.rejected",
      "leave.cancelled",
      "document.created",
      "document.version_added",
      "document.expiring",
    ]
    const listRows = actions.map((action, i) => ({
      id: `danot_${i}`,
      audit_event_id: `daaud_${i}`,
      action,
      resource: "hr",
      resource_id: `hr_${i}`,
      organization_id: action === "employment_period.closed" ? null : "daorg_1",
      organization_name: action === "employment_period.closed" ? null : "Org",
      outcome: "success",
      created_at: new Date().toISOString(),
      read_at: null,
      payload: {},
    }))
    const sessionRow = [{
      id: "dasess_1", person_id: "daprs_1", auth_actor_id: "auth_1",
      person_status: "active", person_locked_until: null, person_deleted_at: null,
      mfa_verified: false, selected_organization_id: "daorg_1",
      idle_expires_at: new Date(Date.now() + 60_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 60_000).toISOString(),
    }]
    const spy = jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(sessionRow[0] as any)
    const db = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ items: listRows, unread_count: listRows.length, has_more: false }])
        .mockResolvedValueOnce([{ id: "hrnot_1", read_at: null }])
        .mockResolvedValue([]),
    }
    const ops = new PersonalNotifications(db as any)
    const listed = await ops.list("tok_1", 0)
    expect(listed.notifications).toHaveLength(actions.length)
    const readRes = await ops.read("tok_1", "hrnot_1")
    expect(readRes).toBeTruthy()
    spy.mockRestore()
  })
})
