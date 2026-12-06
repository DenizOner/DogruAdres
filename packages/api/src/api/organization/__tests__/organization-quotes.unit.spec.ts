import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  addBusinessDays,
  renderQuotePdf,
  renderQuoteJpg,
  renderQuoteJpgAsync,
  shouldRenderDraftWatermark,
  wrapText,
} from "../../../modules/dogruadres-quote/document-renderer"
import {
  projectQuoteAudit,
  validateQuoteEnvelope,
} from "../../../modules/dogruadres-quote/audit-envelope"
import { normalizeQuoteItems } from "../../../modules/dogruadres-quote/validation"
import {
  projectQuoteAuditEvent,
  validateAuditIndexEnvelope,
} from "../../../modules/dogruadres-audit-index/envelope"
import QuoteModuleService from "../../../modules/dogruadres-quote/service"
import { relayOneQuoteAudit } from "../../../workflows/dogruadres-audit-relay/relay"
import { renderOrganizationConsole } from "../../../workspaces/shared/composition/console-view"
import { POST as quotePost, PATCH as quotePatch, DELETE as quoteDelete } from "../quotes/route"

describe("dogruadres-quote unit contracts (Slice 4)", () => {
  test("addBusinessDays calculates 7 business days skipping weekends", () => {
    const start = new Date("2026-12-07T09:00:00.000Z")
    const end = addBusinessDays(start, 7)
    expect(end.toISOString().slice(0, 10)).toBe("2026-12-16")
  })

  test("renderQuotePdf paginates >25 items and wraps 200-char item descriptions cleanly", () => {
    const longDesc = "Orijinal On Fren Balata Ve Disk Seti Sensorlu Yuksek Performansli Seramik Karisimli Ozel Uretim Parca ".repeat(2)
    expect(longDesc.length).toBeGreaterThanOrEqual(190)
    expect(wrapText(longDesc, 46).length).toBeGreaterThan(3)

    const items = Array.from({ length: 40 }, (_, i) => ({
      description: i === 0 ? longDesc : `Bakim Kalemi ${i + 1}`,
      part_code: `OEM-${i + 1}`,
      quantity: 1,
      unit_price_kurus: 10000,
      tax_rate_bps: 2000,
      line_total_kurus: 10000,
    }))

    const base = {
      quote_number: "TKL-2026-0001",
      title: "Cok Kalemli Teklif",
      status: "draft",
      currency: "TRY",
      active_version: 1,
      subtotal_kurus: 400000,
      tax_kurus: 80000,
      total_kurus: 480000,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: true,
      watermark_text: "TASLAK",
      items,
    }

    const pdf = renderQuotePdf(base).toString("ascii")
    expect(pdf.startsWith("%PDF-1.4")).toBe(true)
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true)
    expect(pdf).toContain("/Count 2")
    expect(pdf).toContain("Bakim Kalemi 40")
    expect(pdf).toContain("0.85 0.08 0.08 rg")
    expect(pdf).toContain("(TASLAK)")

    const disabledWm = renderQuotePdf({ ...base, draft_watermark_enabled: false }).toString("ascii")
    expect(disabledWm).not.toContain("0.85 0.08 0.08 rg")
    expect(shouldRenderDraftWatermark({ status: "sent", draft_watermark_enabled: true })).toBe(false)
  })

  test("renderQuoteJpg renders distinct quote content and watermark into valid JPEG bytes", () => {
    const common = {
      status: "draft",
      currency: "TRY",
      active_version: 1,
      subtotal_kurus: 50000,
      tax_kurus: 10000,
      total_kurus: 60000,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: true,
      watermark_text: "TASLAK",
      items: [{ description: "Yag Filtresi", quantity: 1, unit_price_kurus: 50000, line_total_kurus: 50000 }],
    }
    const buf1 = renderQuoteJpg({ ...common, quote_number: "TKL-2026-0002", title: "Birinci Teklif" })
    const buf2 = renderQuoteJpg({ ...common, quote_number: "TKL-2026-0999", title: "Farkli Ikinci Teklif" })
    expect(buf1[0]).toBe(0xff)
    expect(buf1[1]).toBe(0xd8)
    expect(buf1[buf1.length - 2]).toBe(0xff)
    expect(buf1[buf1.length - 1]).toBe(0xd9)
    expect(buf1.equals(buf2)).toBe(false)

    // 15+ items should grow image height dynamically rather than truncating after 8th item
    const manyItems = Array.from({ length: 18 }, (_, i) => ({
      description: `Kalem ${i + 1}`,
      quantity: 1,
      unit_price_kurus: 1000,
      line_total_kurus: 1000,
    }))
    const bufMany = renderQuoteJpg({ ...common, quote_number: "TKL-2026-0018", title: "Coklu JPG", items: manyItems })
    expect(bufMany[0]).toBe(0xff)
    expect(bufMany[1]).toBe(0xd8)
    expect(bufMany.length).toBeGreaterThan(buf1.length)

    // Descriptions >26 chars differing only in trailing qualifier + part_code must produce distinct JPEGs
    const prefix = "Yuksek Basinc Fren Hortumu Takimi "
    const bufLeft = renderQuoteJpg({
      ...common,
      quote_number: "TKL-2026-0020",
      title: "Ayni Baslik",
      items: [{ description: prefix + "SOL ON", part_code: "OEM-SOL-1", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    const bufRight = renderQuoteJpg({
      ...common,
      quote_number: "TKL-2026-0020",
      title: "Ayni Baslik",
      items: [{ description: prefix + "SAG ON", part_code: "OEM-SAG-2", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    expect(bufLeft.equals(bufRight)).toBe(false)

    // Large quantities & amounts (e.g. X100000 12345000.00 TRY vs 12344000.00 TRY) must not clip trailing digits/currency
    const bufLargeA = renderQuoteJpg({
      ...common,
      quote_number: "TKL-2026-0021",
      title: "Buyuk Tutar",
      items: [{ description: "Motor Blogu", quantity: 100000, unit_price_kurus: 12345, line_total_kurus: 1234500000 }],
    })
    const bufLargeB = renderQuoteJpg({
      ...common,
      quote_number: "TKL-2026-0021",
      title: "Buyuk Tutar",
      items: [{ description: "Motor Blogu", quantity: 100000, unit_price_kurus: 12344, line_total_kurus: 1234400000 }],
    })
    expect(bufLargeA.equals(bufLargeB)).toBe(false)

    // Notes field must be rendered into JPG output
    const bufNoteA = renderQuoteJpg({ ...common, quote_number: "TKL-2026-0022", title: "Not Testi", notes: "Montaj dahildir." })
    const bufNoteB = renderQuoteJpg({ ...common, quote_number: "TKL-2026-0022", title: "Not Testi", notes: "Montaj dahil degildir." })
    expect(bufNoteA.equals(bufNoteB)).toBe(false)
  })

  test("renderQuoteJpgAsync yields to event loop while encoding 100 long items", async () => {
    const items100 = Array.from({ length: 100 }, (_, i) => ({
      description: `Uzun Parca Aciklamasi ${i + 1} `.padEnd(180, "X"),
      part_code: `OEM-${i}`.padEnd(40, "0"),
      quantity: 1,
      unit_price_kurus: 1000,
      line_total_kurus: 1000,
    }))
    let ticks = 0
    const timer = setInterval(() => {
      ticks++
    }, 5)
    try {
      const buf = await renderQuoteJpgAsync({
        quote_number: "TKL-2026-0100",
        title: "100 Kalem Async",
        status: "draft",
        currency: "TRY",
        active_version: 1,
        subtotal_kurus: 100000,
        tax_kurus: 20000,
        total_kurus: 120000,
        valid_until: "2026-12-16T09:00:00.000Z",
        draft_watermark_enabled: true,
        watermark_text: "TASLAK",
        notes: "100 kalemlik teklif notu",
        items: items100,
      })
      expect(buf[0]).toBe(0xff)
      expect(buf[1]).toBe(0xd8)
      expect(ticks).toBeGreaterThan(0)
    } finally {
      clearInterval(timer)
    }
  }, 30000)

  test("renderQuoteJpg preserves punctuation glyphs and wraps full long recipient names", () => {
    const base = {
      quote_number: "TKL-2026-0101",
      title: "Noktalama ve Uzun Alici",
      status: "draft" as const,
      currency: "TRY" as const,
      active_version: 1,
      subtotal_kurus: 1000,
      tax_kurus: 200,
      total_kurus: 1200,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: false,
      watermark_text: "TASLAK",
    }
    const jpgPlus = renderQuoteJpg({
      ...base,
      recipient_name: "Marmara Anadolu Lojistik Dagitim ve Otomotiv Sanayi Ticaret Anonim Sirketi Merkez Sube A",
      items: [{ description: "M6+M8 %20, A&B", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    const jpgSpace = renderQuoteJpg({
      ...base,
      recipient_name: "Marmara Anadolu Lojistik Dagitim ve Otomotiv Sanayi Ticaret Anonim Sirketi Merkez Sube A",
      items: [{ description: "M6 M8 %20, A&B", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    const jpgOtherBranch = renderQuoteJpg({
      ...base,
      recipient_name: "Marmara Anadolu Lojistik Dagitim ve Otomotiv Sanayi Ticaret Anonim Sirketi Merkez Sube B",
      items: [{ description: "M6+M8 %20, A&B", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    expect(jpgPlus.equals(jpgSpace)).toBe(false)
    expect(jpgPlus.equals(jpgOtherBranch)).toBe(false)

    const jpgTitleA = renderQuoteJpg({
      ...base,
      title: "Agir Bakim ve Motor Revizyon Paketi Uzun Baslik Detayi - Paket Alfa 01",
      items: [{ description: "Fren Balatasi", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    const jpgTitleB = renderQuoteJpg({
      ...base,
      title: "Agir Bakim ve Motor Revizyon Paketi Uzun Baslik Detayi - Paket Beta 02",
      items: [{ description: "Fren Balatasi", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    })
    expect(jpgTitleA.equals(jpgTitleB)).toBe(false)

    const pdfLongRecipient = renderQuotePdf({
      ...base,
      recipient_name: "Marmara Anadolu Lojistik Dagitim ve Otomotiv Sanayi Ticaret Anonim Sirketi Merkez Sube B",
      items: [{ description: "Fren Balatasi", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
    }).toString("ascii")
    expect(pdfLongRecipient).toContain("Sube B")
  })

  test("normalizeQuoteItems rejects totals exceeding PG integer range with ZodError (HTTP 400)", () => {
    expect(() =>
      normalizeQuoteItems([{ description: "Pahali Parca", quantity: 3, unit_price_kurus: 1000000000 }])
    ).toThrow()
  })

  test("quote audit envelope, audit-index projection, and relayOneQuoteAudit work end-to-end", async () => {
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
      deleted_at: null,
    }
    const env = projectQuoteAudit(event)
    expect(validateQuoteEnvelope(env).source_module).toBe("dogruadres-quote")
    const idxEnv = projectQuoteAuditEvent(event)
    expect(validateAuditIndexEnvelope(idxEnv).action).toBe("quote.created")
    expect(() => projectQuoteAuditEvent({ ...event, deleted_at: new Date() })).toThrow("INVALID_QUOTE_AUDIT_SOURCE")

    let acked = false
    const outcome = await relayOneQuoteAudit(
      {
        claimQuoteAuditOutbox: async () => ({ id: "daqob_01", leaseToken: "tok", attempt: 1, reconcileOnly: false }),
        readClaimedQuoteAudit: async () => ({ state: "valid", event }),
        acknowledgeQuoteAudit: async () => {
          acked = true
          return true
        },
        deferQuoteAudit: async () => false,
        quarantineQuoteAudit: async () => false,
      },
      {
        inspectQuoteAuditEvent: async () => "missing",
        indexQuoteAuditEvent: async () => ({ created: true }),
      }
    )
    expect(outcome).toBe("delivered")
    expect(acked).toBe(true)
  })

  test("QuoteModuleService fails closed when Policy A adapter rejects, bounds cloned titles, and paginates >100 quotes", async () => {
    const svc = new QuoteModuleService({} as any)
    await expect(
      svc.createQuote(
        "daorg_01",
        { vehicle_id: "daveh_01", title: "Test", items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }] },
        async () => {
          throw new Error("QUOTE_ACCESS_DENIED")
        },
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_ACCESS_DENIED")

    // #633 B: at least one of vehicle_id or recipient_contact_id is required
    await expect(
      svc.createQuote(
        "daorg_01",
        { title: "Hedepsiz Teklif", items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }] },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow()

    // Clone bounds 160-char title safely
    let capturedTitle = ""
    ;(svc as any).listQuotes = async () => [{ id: "daqt_src", title: "A".repeat(160), validity_business_days: 7, draft_watermark_enabled: true, watermark_text: "TASLAK" }]
    ;(svc as any).listQuoteVersions = async () => [{ version_number: 1, items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 100, tax_rate_bps: 2000 }] }]
    ;(svc as any).createQuote = async (_org: string, input: any) => {
      capturedTitle = input.title
      return { id: "daqt_clone", versions: [] }
    }
    ;(svc as any).updateQuotes = async (d: any) => d
    ;(svc as any).emitAudit_ = async () => {}
    await svc.cloneQuote(
      "daorg_01",
      "daqt_src",
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(capturedTitle.length).toBeLessThanOrEqual(160)
    expect(capturedTitle.endsWith(" (Kopya)")).toBe(true)

    // Pagination >100 quotes
    const all120 = Array.from({ length: 120 }, (_, i) => ({ id: `daqt_${i}`, deleted_at: null }))
    ;(svc as any).listQuotes = async (_f: any, cfg: any) => all120.slice(cfg.skip ?? 0, (cfg.skip ?? 0) + (cfg.take ?? 100))
    ;(svc as any).listQuoteVersions = async () => []
    const page1 = await svc.listLiveQuotes("daorg_01", null, { limit: 100, offset: 0 })
    expect(page1.total).toBe(120)
    expect(page1.quotes.length).toBe(100)
    expect(page1.has_more).toBe(true)
    const page2 = await svc.listLiveQuotes("daorg_01", null, { limit: 100, offset: 100 })
    expect(page2.quotes.length).toBe(20)
    expect(page2.has_more).toBe(false)

    // Pre-send approval gate: draft cannot be sent directly; approveQuote -> approved -> recordSend -> sent; updateQuoteVersion resets to draft
    let updatedSendPayload: any = null
    ;(svc as any).listQuotes = async () => [{ id: "daqt_send", vehicle_id: "daveh_01", status: "draft", recipient_contact_id: "dact_keep_1", deleted_at: null }]
    ;(svc as any).updateQuotes = async (d: any) => {
      updatedSendPayload = d
      return d
    }
    ;(svc as any).emitAudit_ = async () => {}
    await expect(
      svc.recordSend(
        "daorg_01",
        "daqt_send",
        { recipient_name: "Ali", recipient_channel: "manual" },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_APPROVAL_REQUIRED")

    const approved = await svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_approver", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(approved.status).toBe("approved")
    expect(approved.approved_by_person_id).toBe("p_approver")

    ;(svc as any).listQuotes = async () => [{ id: "daqt_send", vehicle_id: "daveh_01", status: "approved", recipient_contact_id: "dact_keep_1", deleted_at: null }]
    await svc.recordSend(
      "daorg_01",
      "daqt_send",
      { recipient_name: "Ali", recipient_channel: "manual" },
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedSendPayload.recipient_contact_id).toBe("dact_keep_1")
    expect(updatedSendPayload.status).toBe("sent")

    await svc.recordSend(
      "daorg_01",
      "daqt_send",
      { recipient_name: "Ali", recipient_channel: "manual", recipient_contact_id: null },
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedSendPayload.recipient_contact_id).toBeNull()

    // Editing an approved/sent quote creates a new unapproved draft version
    let updatedVersionPayload: any = null
    ;(svc as any).listQuotes = async () => [{
      id: "daqt_send",
      vehicle_id: "daveh_01",
      status: "approved",
      active_version: 1,
      title: "Eski",
      subtotal_kurus: 1000,
      tax_kurus: 200,
      total_kurus: 1200,
      validity_business_days: 7,
      valid_until: new Date(),
      draft_watermark_enabled: true,
      watermark_text: "TASLAK",
      recipient_name: "Ali",
      recipient_contact_id: null,
      notes: null,
      deleted_at: null,
    }]
    ;(svc as any).listQuoteVersions = async () => [{ version_number: 1, items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }], deleted_at: null }]
    ;(svc as any).updateQuotes = async (d: any) => { updatedVersionPayload = d; return d }
    ;(svc as any).createQuoteVersions = async (v: any) => v
    await svc.updateQuoteVersion(
      "daorg_01",
      "daqt_send",
      { title: "Yeni Surum Baslik" },
      async () => ({ organizationId: "daorg_01", personId: "p2", actorType: "customer", actorId: "c2", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedVersionPayload.status).toBe("draft")
    expect(updatedVersionPayload.approved_by_person_id).toBeNull()
    expect(updatedVersionPayload.active_version).toBe(2)

    // transitionStatus enforces pre-send approval on non-draft states too, and clears approval when resetting to draft
    ;(svc as any).listQuotes = async () => [{ id: "daqt_rej", vehicle_id: "daveh_01", status: "rejected", deleted_at: null }]
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_rej",
        { status: "sent" },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_APPROVAL_REQUIRED")

    let draftResetPayload: any = null
    ;(svc as any).listQuotes = async () => [{ id: "daqt_app", vehicle_id: "daveh_01", status: "approved", deleted_at: null }]
    ;(svc as any).updateQuotes = async (d: any) => { draftResetPayload = d; return d }
    await svc.transitionStatus(
      "daorg_01",
      "daqt_app",
      { status: "draft" },
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(draftResetPayload.approved_by_person_id).toBeNull()
    expect(draftResetPayload.approved_version).toBeNull()
    expect(draftResetPayload.sent_at).toBeNull()

    // draft -> accepted is blocked (pre-send approval gate), and stale expected_version throws QUOTE_VERSION_CONFLICT
    ;(svc as any).listQuotes = async () => [{ id: "daqt_dr", vehicle_id: "daveh_01", status: "draft", active_version: 2, deleted_at: null }]
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_dr",
        { status: "accepted" },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_APPROVAL_REQUIRED")
    await expect(
      svc.approveQuote(
        "daorg_01",
        "daqt_dr",
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any,
        { expected_version: 1 }
      )
    ).rejects.toThrow("QUOTE_VERSION_CONFLICT")
  })

  test("POST, PATCH, DELETE /organization/quotes fail closed on invalid CSRF without invoking QuoteModuleService", async () => {
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    let resolved = false
    const makeRes = () => {
      const res: any = { statusCode: 0, body: null }
      res.setHeader = () => res
      res.status = (c: number) => {
        res.statusCode = c
        return res
      }
      res.json = (b: any) => {
        res.body = b
        return res
      }
      return res
    }
    const baseReq: any = {
      headers: { cookie: "da_session=tok_valid", "x-csrf-token": "wrong_csrf" },
      query: { organization: "daorg_01", quote_id: "daqt_01" },
      body: { title: "X" },
      scope: {
        resolve: () => {
          resolved = true
          return {}
        },
      },
    }
    try {
      for (const handler of [quotePost, quotePatch, quoteDelete]) {
        const res = makeRes()
        await handler(baseReq, res)
        expect(res.statusCode).toBe(403)
        expect(resolved).toBe(false)
      }
    } finally {
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("renderOrganizationConsole includes scriptQuotes and #company-quotes-panel, and clearVehicleQuotes resets quoteSubmitting", () => {
    const html = renderOrganizationConsole("nonce_test")
    expect(html).toContain("company-quotes-panel")
    expect(html).toContain("company-vehicle-quotes-section")
    expect(html).toContain("company-vehicle-quote-items-container")
    expect(html).toContain("company-vehicle-quote-add-item")
    expect(html).toContain("company-quote-send-new-contact-toggle")
    expect(html).toContain("company-quote-send-new-contact-panel")
    expect(html).toContain("loadCompanyQuotes")
    expect(html).toContain("loadVehicleQuotes")
    expect(html).toContain("refreshQuoteTargets")
    expect(html).toContain("submitQuoteCreateForm")

    const quotesScript = readFileSync(join(__dirname, "../../../workspaces/features/quotes/script.ts"), "utf8")
    const clearBlock = quotesScript.slice(quotesScript.indexOf("function clearVehicleQuotes()"), quotesScript.indexOf("function clearCompanyQuotes()"))
    expect(clearBlock).toContain("quoteSubmitting=false")
    const loadVehBlock = quotesScript.slice(quotesScript.indexOf("async function loadVehicleQuotes("), quotesScript.indexOf("async function loadVehicleQuotes(") + 220)
    expect(loadVehBlock).toContain("if(!vehicleId||vehicleId!==detailVehicleId)return;")
  })
})
