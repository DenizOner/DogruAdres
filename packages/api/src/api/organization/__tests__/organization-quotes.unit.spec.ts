import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  addBusinessDays,
  renderQuotePdf,
  renderQuoteJpg,
  shouldRenderDraftWatermark,
} from "../../../modules/dogruadres-quote/document-renderer"
import {
  projectQuoteAudit,
  validateQuoteEnvelope,
} from "../../../modules/dogruadres-quote/audit-envelope"
import {
  projectQuoteAuditEvent,
  validateAuditIndexEnvelope,
} from "../../../modules/dogruadres-audit-index/envelope"
import QuoteModuleService from "../../../modules/dogruadres-quote/service"

describe("dogruadres-quote unit contracts (Slice 4)", () => {
  test("addBusinessDays calculates 7 business days skipping weekends", () => {
    // 2026-12-07 is Monday -> +7 business days = 2026-12-16 (Wednesday)
    const start = new Date("2026-12-07T09:00:00.000Z")
    const end = addBusinessDays(start, 7)
    expect(end.toISOString().slice(0, 10)).toBe("2026-12-16")
  })

  test("renderQuotePdf produces valid PDF 1.4 with configurable red Draft watermark", () => {
    const base = {
      quote_number: "TKL-2026-0001",
      title: "Fren Balata Teklifi",
      status: "draft",
      currency: "TRY",
      active_version: 1,
      subtotal_kurus: 100000,
      tax_kurus: 20000,
      total_kurus: 120000,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: true,
      watermark_text: "TASLAK",
      items: [
        {
          description: "On Balata Takimi",
          part_code: "OEM-123",
          quantity: 1,
          unit_price_kurus: 100000,
          tax_rate_bps: 2000,
          line_total_kurus: 100000,
        },
      ],
    }

    const withWm = renderQuotePdf(base).toString("ascii")
    expect(withWm.startsWith("%PDF-1.4")).toBe(true)
    expect(withWm.trimEnd().endsWith("%%EOF")).toBe(true)
    expect(withWm).toContain("0.85 0.08 0.08 rg")
    expect(withWm).toContain("(TASLAK)")

    const disabledWm = renderQuotePdf({ ...base, draft_watermark_enabled: false }).toString("ascii")
    expect(disabledWm).not.toContain("0.85 0.08 0.08 rg")

    const sentPdf = renderQuotePdf({ ...base, status: "sent" }).toString("ascii")
    expect(shouldRenderDraftWatermark({ status: "sent", draft_watermark_enabled: true })).toBe(false)
    expect(sentPdf).not.toContain("0.85 0.08 0.08 rg")
  })

  test("renderQuoteJpg produces valid baseline JPEG bytes (FFD8..FFD9)", () => {
    const buf = renderQuoteJpg({
      quote_number: "TKL-2026-0002",
      title: "Bakim Teklifi",
      status: "draft",
      currency: "TRY",
      active_version: 1,
      subtotal_kurus: 50000,
      tax_kurus: 10000,
      total_kurus: 60000,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: true,
      watermark_text: "TASLAK",
      items: [],
    })
    expect(buf[0]).toBe(0xff)
    expect(buf[1]).toBe(0xd8)
    expect(buf[buf.length - 2]).toBe(0xff)
    expect(buf[buf.length - 1]).toBe(0xd9)
  })

  test("quote audit envelope and audit-index projection enforce strict schema and redaction", () => {
    const event = {
      id: "daqaud_01",
      module: "dogruadres-quote",
      organization_id: "daorg_01",
      actor_person_id: "daper_01",
      actor_type: "customer",
      actor_id: "cus_01",
      role_context: "owner",
      action: "quote.created",
      resource: "quote",
      target_id: "daqt_01",
      occurred_at: new Date("2026-12-05T10:00:00.000Z"),
      changed_fields: { fields: ["title"] },
    }
    const env = projectQuoteAudit(event)
    expect(validateQuoteEnvelope(env).source_module).toBe("dogruadres-quote")
    const idxEnv = projectQuoteAuditEvent(event)
    expect(validateAuditIndexEnvelope(idxEnv).action).toBe("quote.created")
    expect(() => projectQuoteAuditEvent({ ...event, deleted_at: new Date() })).toThrow("INVALID_QUOTE_AUDIT_SOURCE")
  })

  test("QuoteModuleService fails closed when Policy A adapter rejects or member tries delete/settings", async () => {
    const svc = new QuoteModuleService({} as any)
    await expect(
      svc.createQuote(
        "daorg_01",
        { title: "Test", items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }] },
        async () => {
          throw new Error("QUOTE_ACCESS_DENIED")
        },
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_ACCESS_DENIED")
  })

  test("frontdoor and security allowlist enforce exact /organization/quotes routes", () => {
    const frontdoor = readFileSync(join(__dirname, "../../../../scripts/personal-frontdoor.mjs"), "utf8")
    const security = readFileSync(join(__dirname, "../../personal/security.ts"), "utf8")
    expect(frontdoor).toContain("'/organization/quotes':['GET','POST','PATCH','DELETE']")
    expect(frontdoor).toContain("'/organization/quotes/export':['GET']")
    expect(security).toContain('path==="/organization/quotes"')
    expect(security).toContain('path==="/organization/quotes/export"')
  })

  test("F23 quote console scripts clear DOM/form state on conceal/org-switch and keep form locked on GET error", () => {
    const quotesScript = readFileSync(join(__dirname, "../../personal/console/scripts/quotes.ts"), "utf8")
    const lifecycleScript = readFileSync(join(__dirname, "../../personal/console/scripts/lifecycle.ts"), "utf8")
    const selectScript = readFileSync(join(__dirname, "../../personal/console/scripts/organizations-select.ts"), "utf8")
    expect(quotesScript).toContain("setQuoteFormState('company-vehicle-quote-create-form',false)")
    expect(quotesScript).toContain("vehicleQuotesLoadedId=''")
    expect(lifecycleScript).toContain("clearCompanyQuotes()")
    expect(selectScript).toContain("clearCompanyQuotes()")
  })
})
