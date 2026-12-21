import QuoteModuleService, { resolveQuoteHistoryExecutor_, trustedVersionTarget_, trustedQuoteTarget_ } from "../service"

describe("QuoteModuleService target repair unit coverage", () => {
  it("listContactQuoteHistory executes sendsSql when page has rows", async () => {
    const executed: Array<{ sql: string; params: unknown[] }> = []
    const svc = Object.create(QuoteModuleService.prototype) as any
    const tm = {
      execute: async (sql: string, params: unknown[]) => {
        executed.push({ sql, params })
        if (executed.length === 1) {
          return [
            {
              id: "q_1",
              target_contact_id: "c_1",
              _is_recipient: true,
              deleted_at: null,
              created_at: "2026-12-18T10:00:00.000Z",
            },
          ]
        }
        return [
          {
            id: "s_1",
            quote_id: "q_1",
            deleted_at: null,
          },
        ]
      },
    }

    const res = await svc.listContactQuoteHistory(
      "org_1",
      "c_1",
      { limit: 10 },
      { transactionManager: tm }
    )

    expect(executed).toHaveLength(2)
    expect(res.quotes).toHaveLength(1)
    expect(res.quotes[0].relation).toBe("both")
    expect(res.quotes[0].sends).toHaveLength(1)
  })

  it("updateQuoteVersion rejects empty target when recipient_contact_id is explicitly null and no vehicle_id", async () => {
    const svc = Object.create(QuoteModuleService.prototype) as any
    svc.authorizeMutation_ = async () => ({ organization_id: "org_1", person_id: "p_1", permissions: ["quote.update"] })
    svc.assertActor_ = () => {}
    const existingQuote = {
      id: "q_1",
      organization_id: "org_1",
      status: "draft",
      active_version: 1,
      target_contact_id: "c_old",
      target_name_snapshot: "Old",
      target_legacy_unknown: false,
      vehicle_id: null,
      validity_business_days: 7,
      valid_until: new Date().toISOString(),
      draft_watermark_enabled: true,
      watermark_text: null,
      title: "Test",
      notes: null,
      subtotal_kurus: 100,
      tax_kurus: 20,
      total_kurus: 120,
    }
    svc.listQuotes = async () => [existingQuote]
    svc.requireOrgQuote_ = async () => existingQuote
    svc.listQuoteVersions = async () => [
      {
        version_number: 1,
        items_json: [{ description: "Item", quantity: 1, unit_price_kurus: 100 }],
        subtotal_kurus: 100,
        tax_kurus: 20,
        total_kurus: 120,
      },
    ]

    await expect(
      svc.updateQuoteVersion(
        "org_1",
        "q_1",
        { expected_version: 1, target_contact_id: null },
        undefined,
        { transactionManager: { execute: async () => [] } }
      )
    ).rejects.toThrow("QUOTE_TARGET_REQUIRED")
  })

  it("resolveQuoteHistoryExecutor_ uses injected executor when provided", async () => {
    const received: Array<{ sql: string; params: unknown[] }> = []
    const injected = async (sql: string, params: unknown[]) => {
      received.push({ sql, params })
      return [{ row: 1 }]
    }
    const result = resolveQuoteHistoryExecutor_(null, undefined, null, injected)
    await expect(result.execute("SELECT 1", [])).resolves.toEqual([{ row: 1 }])
    expect(received).toEqual([{ sql: "SELECT 1", params: [] }])
  })

  it("resolveQuoteHistoryExecutor_ uses transactionManager when available", async () => {
    const executed: Array<{ sql: string; params: unknown[] }> = []
    const tm = { execute: async (sql: string, params: unknown[]) => { executed.push({ sql, params }); return [] } }
    const result = resolveQuoteHistoryExecutor_({ transactionManager: tm }, undefined, null)
    await result.execute("SELECT 1", [])
    expect(executed).toEqual([{ sql: "SELECT 1", params: [] }])
  })

  it("resolveQuoteHistoryExecutor_ uses moduleConnection.raw as fallback", async () => {
    const executed: Array<{ sql: string; params: unknown[] }> = []
    const moduleConnection = {
      raw: async (sql: string, params: unknown[]) => {
        executed.push({ sql, params })
        return { rows: [{ id: 1 }] }
      },
    }
    const result = resolveQuoteHistoryExecutor_(null, moduleConnection, null)
    const rows = await result.execute("SELECT ?", [1])
    expect(executed).toEqual([{ sql: "SELECT ?", params: [1] }])
    expect(rows).toEqual([{ id: 1 }])
  })

  it("resolveQuoteHistoryExecutor_ uses baseRepository.__em__.getConnection()", async () => {
    const conn = { execute: async (sql: string, params: unknown[]) => [{ row: 1 }] }
    const em = { getConnection: () => conn }
    const baseRepository = { __em__: em }
    const result = resolveQuoteHistoryExecutor_(null, undefined, baseRepository)
    await expect(result.execute("SELECT 1", [])).resolves.toEqual([{ row: 1 }])
  })

  it("resolveQuoteHistoryExecutor_ uses baseRepository.getConnection()", async () => {
    const repoConn = { execute: async (sql: string, params: unknown[]) => [{ row: 2 }] }
    const baseRepository = { getConnection: () => repoConn }
    const result = resolveQuoteHistoryExecutor_(null, undefined, baseRepository)
    await expect(result.execute("SELECT 1", [])).resolves.toEqual([{ row: 2 }])
  })

  it("resolveQuoteHistoryExecutor_ throws QUOTE_HISTORY_PG_UNAVAILABLE when no executor available", async () => {
    const result = resolveQuoteHistoryExecutor_(null, undefined, null)
    await expect(result.execute("SELECT 1", [])).rejects.toThrow("QUOTE_HISTORY_PG_UNAVAILABLE")
  })

  it("trustedVersionTarget_ returns null for missing version row", () => {
    const result = trustedVersionTarget_(null)
    expect(result).toEqual({ contactId: null, name: null })
  })

  it("trustedVersionTarget_ uses version target_contact_id when quote is not unknown legacy", () => {
    const versionRow = { target_contact_id: "c_v", target_name: "Version Target", recipient_contact_id: "c_r", recipient_name: "Recipient" }
    const quoteRow = { target_legacy_unknown: false }
    const result = trustedVersionTarget_(versionRow, quoteRow)
    expect(result).toEqual({ contactId: "c_v", name: "Version Target" })
  })

  it("trustedVersionTarget_ never promotes the mutable recipient mirror, even after the quote is retargeted", () => {
    const versionRow = { target_contact_id: null, target_name: null, recipient_contact_id: "c_r", recipient_name: "Recipient" }

    expect(trustedVersionTarget_(versionRow, { target_legacy_unknown: true }))
      .toEqual({ contactId: null, name: null })
    expect(trustedVersionTarget_(versionRow, { target_legacy_unknown: false }))
      .toEqual({ contactId: null, name: null })
  })

  it("trustedVersionTarget_ uses version target even when quote has unknown legacy", () => {
    const versionRow = { target_contact_id: "c_v", target_name: "Version Target", recipient_contact_id: null, recipient_name: null }
    const quoteRow = { target_legacy_unknown: true }
    const result = trustedVersionTarget_(versionRow, quoteRow)
    expect(result).toEqual({ contactId: "c_v", name: "Version Target" })
  })

  it("trustedQuoteTarget_ returns null contactId when target_contact_id is nullish and not unknown legacy", () => {
    expect(trustedQuoteTarget_({ target_legacy_unknown: false, target_contact_id: null, target_name: null }))
      .toEqual({ contactId: null, name: null })
    expect(trustedQuoteTarget_({ target_legacy_unknown: false, target_contact_id: undefined, target_name: "X" }))
      .toEqual({ contactId: null, name: "X" })
  })
})
