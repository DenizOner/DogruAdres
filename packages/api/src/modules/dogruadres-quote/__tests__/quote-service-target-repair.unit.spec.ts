import QuoteModuleService from "../service"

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
})
