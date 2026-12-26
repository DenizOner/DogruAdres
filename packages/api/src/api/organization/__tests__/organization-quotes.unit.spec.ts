import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  addBusinessDays,
  renderQuotePdf,
  renderQuoteJpg,
  renderQuoteJpgAsync,
  shouldRenderDraftWatermark,
  wrapText,
  pdfHexText,
  pdfHexToText,
} from "../../../modules/dogruadres-quote/document-renderer"
import { addBusinessDaysIstanbul, istanbulCalendarYear, isQuoteExpired } from "../../../modules/dogruadres-quote/business-days"
import {
  projectQuoteAudit,
  validateQuoteEnvelope,
} from "../../../modules/dogruadres-quote/audit-envelope"
import { normalizeQuoteItems } from "../../../modules/dogruadres-quote/validation"
import {
  projectQuoteAuditEvent,
  validateAuditIndexEnvelope,
} from "../../../modules/dogruadres-audit-index/envelope"
import QuoteModuleService, { quoteIdempotencyHash_ } from "../../../modules/dogruadres-quote/service"
import { DOGRUADRES_QUOTE_MODULE } from "../../../modules/dogruadres-quote/constants"
import { Migration20261225000002 } from "../../../modules/dogruadres-quote/migrations/Migration20261225000002"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle/constants"
import { digest } from "../../../modules/dogruadres-access/sessions/identity-session"
import { relayOneQuoteAudit } from "../../../workflows/dogruadres-audit-relay/relay"
import { renderOrganizationConsole } from "../../../workspaces/shared/composition/console-view"
import { GET as quoteGet, POST as quotePost, PATCH as quotePatch, DELETE as quoteDelete } from "../quotes/route"

describe("dogruadres-quote unit contracts (Slice 4)", () => {
  test("addBusinessDays calculates 7 business days skipping weekends", () => {
    const start = new Date("2026-12-07T09:00:00.000Z")
    const end = addBusinessDays(start, 7)
    expect(end.toISOString().slice(0, 10)).toBe("2026-12-16")
  })

  test("#779 addBusinessDaysIstanbul skips weekends, fixed TR holidays and extra dates in Istanbul time", () => {
    // 2026-12-24 is Thursday; +2 business days -> 28 Mon (25 Fri is not a fixed holiday),
    // while 2026-12-29 Tue +2 -> 31 Thu skipping  [no holiday]... use fixed holiday:
    // 2026-10-29 Thu is Republic Day (fixed holiday).
    const republicEve = new Date("2026-10-28T09:00:00.000Z") // Wed Istanbul
    const afterRepublic = addBusinessDaysIstanbul(republicEve, 1)
    // Next business day after 28 Oct 2026 is 30 Oct Fri (29 is holiday).
    expect(afterRepublic.toISOString()).toBe("2026-10-30T20:59:59.999Z")

    const friday = new Date("2026-12-25T09:00:00.000Z") // Fri
    const monday = addBusinessDaysIstanbul(friday, 1)
    expect(monday.toISOString()).toBe("2026-12-28T20:59:59.999Z")

    const withExtra = addBusinessDaysIstanbul(friday, 1, { extraHolidayDates: ["2026-12-28"] })
    expect(withExtra.toISOString()).toBe("2026-12-29T20:59:59.999Z")

    // Quote numbering follows Istanbul's calendar boundary, not UTC midnight.
    expect(istanbulCalendarYear(new Date("2026-12-31T20:59:59.999Z"))).toBe(2026)
    expect(istanbulCalendarYear(new Date("2026-12-31T21:00:00.000Z"))).toBe(2027)
    const expectedIstanbulYear = Number(
      new Intl.DateTimeFormat("en", { timeZone: "Europe/Istanbul", year: "numeric" }).format(new Date())
    )
    expect(istanbulCalendarYear()).toBe(expectedIstanbulYear)

    // #779 Slice 2: religious holidays built-in (Ramazan 2026-03-20..22).
    // 2026-03-19 Thu +1 business day must skip Fri 20th (holiday), Sat/Sun,
    // landing Mon 2026-03-23.
    const beforeRamazan = addBusinessDaysIstanbul(new Date("2026-03-19T09:00:00.000Z"), 1)
    expect(beforeRamazan.toISOString()).toBe("2026-03-23T20:59:59.999Z")

    // Denetçi A1 fix: 2027 Ramazan 09-11 Mar (Diyanet), Kurban 16-19 May;
    // 2028 Ramazan 26-28 Feb, Kurban 05-08 May.
    // 2027-03-08 Mon (arefe half-day counts as business day) +1 -> skip 9,10,11 -> Fri 2027-03-12
    expect(addBusinessDaysIstanbul(new Date("2027-03-08T09:00:00.000Z"), 1).toISOString()).toBe("2027-03-12T20:59:59.999Z")
    // 2027-05-14 Fri +1 -> Sat/Sun skip, Kurban 16-19 + 05-19 fixed overlap -> Thu 2027-05-20
    expect(addBusinessDaysIstanbul(new Date("2027-05-14T09:00:00.000Z"), 1).toISOString()).toBe("2027-05-20T20:59:59.999Z")
    // 2028-02-25 Fri (arefe) +1 -> Sat/Sun are holiday+weekend, Mon 28 holiday -> Tue 2028-02-29
    expect(addBusinessDaysIstanbul(new Date("2028-02-25T09:00:00.000Z"), 1).toISOString()).toBe("2028-02-29T20:59:59.999Z")
    // 2028-05-04 Thu (arefe) +1 -> Fri 05 Kurban holiday, weekend, Mon 08 holiday -> Tue 2028-05-09
    expect(addBusinessDaysIstanbul(new Date("2028-05-04T09:00:00.000Z"), 1).toISOString()).toBe("2028-05-09T20:59:59.999Z")

    expect(isQuoteExpired(new Date("2026-01-01T00:00:00.000Z"), new Date("2026-01-02T00:00:00.000Z"))).toBe(true)
    expect(isQuoteExpired(new Date("2026-01-03T00:00:00.000Z"), new Date("2026-01-02T00:00:00.000Z"))).toBe(false)
    expect(isQuoteExpired(null)).toBe(false)
  })

  test("#779 PDF preserves Turkish characters and company snapshot; JPG pricing distinguishes unit-price collisions", () => {
    const base = {
      quote_number: "TKL-2026-0779",
      title: "Şekerpınar Fren Ğüşıİöç Testi",
      status: "draft",
      currency: "TRY",
      active_version: 2,
      subtotal_kurus: 2000,
      tax_kurus: 400,
      total_kurus: 2400,
      valid_until: "2026-12-16T09:00:00.000Z",
      draft_watermark_enabled: true,
      watermark_text: "TASLAKKİTAPÇI1234567890", // 22 chars incl Turkish
      items: [{ description: "Ön Fren Balatası ğüşıİöç", part_code: "OEM-TR", quantity: 2, unit_price_kurus: 1000, tax_rate_bps: 2000, line_total_kurus: 2000 }],
      company_legal_name: "Örnek Otomotiv Ğüşıİöç Tic. Ltd. Şti.",
      company_tax_identifier: "1234567890",
      company_phone: "0216 000 00 00",
      company_address: "Şekerpınar, Çayırova / Kocaeli",
    }
    const pdfBuf = renderQuotePdf(base)
    const pdfText = pdfBuf.toString("utf8")
    expect(pdfText.slice(0, 8)).toBe("%PDF-1.4")
    // Denetçi A1: glyphs must be selected via CID hex strings, not raw
    // UTF-8 literals. Decode the emitted hex back through the font cmap
    // and require the original Turkish strings to round-trip.
    const hexes = [...pdfText.matchAll(/<([0-9a-fA-F]{8,})>/g)].map((m) => m[1])
    expect(hexes.length).toBeGreaterThan(3)
    const decoded390 = hexes.map((h) => pdfHexToText(h, 400)).join(" ")
    expect(decoded390).toContain("Şekerpınar")
    expect(decoded390).toContain("Örnek Otomotiv")
    expect(decoded390).toContain("Vergi No")
    expect(decoded390).toContain("DOĞRUADRES - TEKLİF BELGESİ")
    expect(decoded390).toContain("TASLAKKİTAPÇI1234567890")
    const decoded700 = hexes.map((h) => pdfHexToText(h, 700)).join(" ")
    expect(decoded700).toContain("Şekerpınar")
    expect(pdfHexToText(pdfHexText("ĞüşıİöçABC 123", 400).slice(1, -1), 400)).toBe("ĞüşıİöçABC 123")
    expect(pdfBuf.length).toBeGreaterThan(50000) // embedded font present
    // Slice 2 (B1): real glyph widths + ToUnicode for text extraction.
    expect(pdfText).toContain("/W [")
    expect(pdfText).toContain("/ToUnicode")
    expect(pdfText).toContain("beginbfchar")
    const gidSekerS = pdfHexText("Ş", 400).slice(1, -1)
    expect(pdfText).toContain(`<${gidSekerS}> <015e>`)

    // JPG: 2 x 1000 vs 1 x 2000 must differ now (unit price rendered).
    const jpgA = renderQuoteJpg({ ...base, items: [{ description: "Kalem", quantity: 2, unit_price_kurus: 1000, line_total_kurus: 2000 }] })
    const jpgB = renderQuoteJpg({ ...base, items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 2000, line_total_kurus: 2000 }] })
    expect(jpgA.equals(jpgB)).toBe(false)
    // 24-char watermark must not be truncated to 16 in JPG:
    const jpgWm24 = renderQuoteJpg({ ...base, watermark_text: "123456789012345678901234" })
    const jpgWm16 = renderQuoteJpg({ ...base, watermark_text: "1234567890123456" })
    expect(jpgWm24.equals(jpgWm16)).toBe(false)

    // Turkish characters must rasterize identically to their explicit ASCII transliteration.
    const jpgTurkish = renderQuoteJpg({ ...base, title: "Şekerpınar" })
    const jpgTransliterated = renderQuoteJpg({ ...base, title: "Sekerpinar" })
    expect(jpgTurkish.equals(jpgTransliterated)).toBe(true)

    const allTurkish = renderQuoteJpg({ ...base, title: "ğĞüÜşŞıİöÖçÇ—" })
    const asciiEquivalent = renderQuoteJpg({ ...base, title: "gGuUsSiIoOcC " })
    expect(allTurkish.equals(asciiEquivalent)).toBe(true)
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

    const pdfBuf2 = renderQuotePdf(base)
    const pdf = pdfBuf2.toString("ascii")
    expect(pdf.startsWith("%PDF-1.4")).toBe(true)
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true)
    expect(pdf).toContain("/Count 2")
    const decoded2 = [...pdf.matchAll(/<([0-9a-fA-F]{8,})>/g)]
      .map((m) => pdfHexToText(m[1], 400))
      .join(" ")
    expect(decoded2).toContain("Bakim Kalemi 40")
    expect(decoded2).toContain("TASLAK")
    expect(pdf).toContain("0.85 0.08 0.08 rg")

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
    const decodedLong = [...pdfLongRecipient.matchAll(/<([0-9a-fA-F]{8,})>/g)]
      .map((m) => pdfHexToText(m[1], 400))
      .join(" ")
    expect(decodedLong).toContain("Sube B")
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

  test("quote idempotency replays only matching normalized payload fingerprints", async () => {
    const svc = new QuoteModuleService({} as any)
    const payloadHash = quoteIdempotencyHash_({ title: "Teklif", items: [{ part_code: "A", quantity: 1 }] })
    const samePayloadHash = quoteIdempotencyHash_({ items: [{ quantity: 1, part_code: "A" }], title: "Teklif" })
    const differentPayloadHash = quoteIdempotencyHash_({ title: "Başka Teklif", items: [{ part_code: "A", quantity: 1 }] })
    expect(samePayloadHash).toBe(payloadHash)
    expect(differentPayloadHash).not.toBe(payloadHash)

    // Undefined top-level values canonicalize to JSON null rather than an
    // invalid hash input. Undefined object fields are omitted deterministically.
    expect(quoteIdempotencyHash_(undefined)).toBe(quoteIdempotencyHash_(null))
    expect(quoteIdempotencyHash_({ optional: undefined, value: null })).toBe(
      quoteIdempotencyHash_({ value: null })
    )
    expect(quoteIdempotencyHash_([null, false, 0, "text"])).toBe(
      quoteIdempotencyHash_([null, false, 0, "text"])
    )

    const memberActor = {
      organizationId: "daorg_01",
      personId: "p_member",
      actorType: "customer",
      actorId: "c1",
      role: "member",
    }
    expect(() => (svc as any).assertActor_(memberActor, "daorg_01", "approve")).toThrow("QUOTE_ACCESS_DENIED")
    expect(() => (svc as any).assertActor_(memberActor, "daorg_01", "delete")).toThrow("QUOTE_ACCESS_DENIED")
    expect(() => (svc as any).assertActor_(
      { ...memberActor, grantedViaPermissionGroups: true },
      "daorg_01",
      "approve"
    )).not.toThrow()
    expect(() => (svc as any).assertActor_(
      { ...memberActor, grantedViaPermissionGroups: true },
      "daorg_01",
      "delete"
    )).not.toThrow()

    ;(svc as any).listQuoteIdempotencies = async () => [{
      quote_id: "daqt_idem_1",
      payload_hash: payloadHash,
      deleted_at: null,
    }]
    ;(svc as any).listQuotes = async () => [{ id: "daqt_idem_1", deleted_at: null }]
    ;(svc as any).listQuoteVersions = async () => [{ id: "daqtv_idem_1", deleted_at: null }]
    const replay = await (svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "idem-key-0001", payloadHash, {}
    )
    expect(replay.id).toBe("daqt_idem_1")
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "idem-key-0001", differentPayloadHash, {}
    )).rejects.toThrow("QUOTE_IDEMPOTENCY_CONFLICT")
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "idem-key-0001", undefined, {}
    )).rejects.toThrow("QUOTE_IDEMPOTENCY_CONFLICT")

    // Missing keys and absent rows are safe no-op lookups.
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", undefined, undefined, {}
    )).resolves.toBeNull()
    ;(svc as any).listQuoteIdempotencies = async () => []
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "missing-key-01", payloadHash, {}
    )).resolves.toBeNull()

    // A key whose quote row disappeared, or whose historical row has no
    // quote_id, is a conflict; it must never silently create a second quote.
    ;(svc as any).listQuoteIdempotencies = async () => [{ payload_hash: payloadHash, deleted_at: null }]
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "orphan-key-01", payloadHash, {}
    )).rejects.toThrow("QUOTE_IDEMPOTENCY_CONFLICT")
    ;(svc as any).listQuoteIdempotencies = async () => [{
      quote_id: "daqt_missing",
      payload_hash: payloadHash,
      deleted_at: null,
    }]
    ;(svc as any).listQuotes = async () => []
    await expect((svc as any).findIdempotentQuote_(
      "daorg_01", "daper_01", "create", "orphan-key-02", payloadHash, {}
    )).rejects.toThrow("QUOTE_IDEMPOTENCY_CONFLICT")

    let recorded: any = null
    let recordCalls = 0
    ;(svc as any).createQuoteIdempotencies = async (data: any) => {
      recordCalls += 1
      recorded = data
    }
    await (svc as any).recordIdempotency_(
      "daorg_01", "daper_01", "create", undefined, undefined, "daqt_idem_1", {}
    )
    expect(recordCalls).toBe(0)
    await expect((svc as any).recordIdempotency_(
      "daorg_01", "daper_01", "create", "bad-key-01", undefined, "daqt_idem_1", {}
    )).rejects.toThrow("QUOTE_IDEMPOTENCY_CONFLICT")
    await (svc as any).recordIdempotency_(
      "daorg_01", "daper_01", "create", "idem-key-0001", payloadHash, "daqt_idem_1", {}
    )
    expect(recordCalls).toBe(1)
    expect(recorded.payload_hash).toBe(payloadHash)
  })

  test("createQuote replays a matching idempotency key before reserving a new sequence", async () => {
    const svc = new QuoteModuleService({} as any)
    const replay = { id: "daqt_replayed", status: "draft", active_version: 1 }
    const calls: any[][] = []
    const adapter = async () => ({
      organizationId: "daorg_01",
      personId: "p_owner",
      actorType: "customer" as const,
      actorId: "c1",
      role: "owner" as const,
    })
    ;(svc as any).findIdempotentQuote_ = async (...args: any[]) => {
      calls.push(args)
      return replay
    }
    ;(svc as any).listQuoteOrgSettings = async () => {
      throw new Error("Replay must not reserve a new quote sequence")
    }
    const result = await svc.createQuote(
      "daorg_01",
      {
        recipient_contact_id: "dact_1234",
        title: "Tekrar İstek",
        items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }],
        idempotency_key: "create-key-01",
      },
      adapter,
      { transactionManager: { execute: async () => [] } } as any,
      {
        legal_name: null,
        tax_identifier: null,
        phone: null,
        address: null,
      },
      {
        plate: null,
        vin: null,
        make: null,
        model: null,
        model_year: null,
        label: null,
      }
    )
    expect(result).toBe(replay)
    expect(calls).toHaveLength(1)
    expect(calls[0][2]).toBe("create")
    expect(calls[0][3]).toBe("create-key-01")
    expect(typeof calls[0][4]).toBe("string")
  })

  test("cloneQuote locks the idempotency key and replays before creating another clone", async () => {
    const svc = new QuoteModuleService({} as any)
    const replay = { id: "daqt_clone_replayed", status: "draft" }
    const sqlCalls: Array<{ sql: string; params: unknown[] }> = []
    const lookupCalls: any[][] = []
    ;(svc as any).listQuotes = async () => [{
      id: "daqt_source",
      title: "Kaynak teklif",
      deleted_at: null,
    }]
    ;(svc as any).findIdempotentQuote_ = async (...args: any[]) => {
      lookupCalls.push(args)
      return replay
    }
    const adapter = async () => ({
      organizationId: "daorg_01",
      personId: "p_owner",
      actorType: "customer" as const,
      actorId: "c1",
      role: "owner" as const,
    })
    const result = await svc.cloneQuote(
      "daorg_01",
      "daqt_source",
      adapter,
      {
        transactionManager: {
          execute: async (sql: string, params: unknown[]) => {
            sqlCalls.push({ sql, params })
            return []
          },
        },
      } as any,
      { idempotencyKey: "clone-key-01" }
    )
    expect(result).toBe(replay)
    expect(sqlCalls.some((call) => call.sql.includes("pg_advisory_xact_lock"))).toBe(true)
    expect(lookupCalls).toHaveLength(1)
    expect(lookupCalls[0][2]).toBe("clone")
    expect(lookupCalls[0][3]).toBe("clone-key-01")
    expect(typeof lookupCalls[0][4]).toBe("string")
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
    const all120 = Array.from({ length: 120 }, (_, i) => ({
      id: `daqt_${i}`,
      status: "draft",
      valid_until: i === 0 ? new Date(Date.now() - 1000) : new Date(Date.now() + 86400000),
      deleted_at: null,
    }))
    ;(svc as any).listQuotes = async (_f: any, cfg: any) => all120.slice(cfg.skip ?? 0, (cfg.skip ?? 0) + (cfg.take ?? 100))
    ;(svc as any).listQuoteVersions = async () => [
      {
        quote_id: "daqt_0",
        version_number: 1,
        status: "sent",
        valid_until: new Date(Date.now() - 1000),
        deleted_at: null,
      },
      {
        quote_id: "daqt_1",
        version_number: 1,
        status: "accepted",
        valid_until: new Date(Date.now() - 1000),
        deleted_at: null,
      },
    ]
    const page1 = await svc.listLiveQuotes("daorg_01", null, { limit: 100, offset: 0 })
    expect(page1.total).toBe(120)
    expect(page1.quotes.length).toBe(100)
    expect(page1.quotes[0].effective_status).toBe("expired")
    expect(page1.quotes[0].versions[0].effective_status).toBe("expired")
    expect(page1.quotes[1].effective_status).toBe("draft")
    expect(page1.quotes[1].versions[0].effective_status).toBe("accepted")
    expect(page1.has_more).toBe(true)
    const page2 = await svc.listLiveQuotes("daorg_01", null, { limit: 100, offset: 100 })
    expect(page2.quotes.length).toBe(20)
    expect(page2.has_more).toBe(false)

    // Cursor pagination remains stable when a newer quote is inserted between
    // page requests. The second page is anchored to the exact (created_at,id)
    // cursor, not to a mutable OFFSET.
    const cursorRows = Array.from({ length: 101 }, (_, index) => {
      const time = new Date(Date.UTC(2026, 11, 25, 12, 0, 0)).getTime() - index * 1000
      return {
        id: `daqt_cur_${String(index).padStart(3, "0")}`,
        status: "draft",
        valid_until: new Date(Date.now() + 86400000),
        created_at: new Date(time),
        _cursor_created_at: new Date(time).toISOString().replace(".000Z", ".000001Z"),
        deleted_at: null,
      }
    })
    ;(svc as any).listQuotes = async () => [[], cursorRows.length]
    ;(svc as any).listQuoteVersions = async () => []
    let capturedCursorSql = ""
    let capturedCursorParams: unknown[] = []
    ;(svc as any).quoteListPgExecute_ = async (sql: string, params: unknown[]) => {
      capturedCursorSql = sql
      capturedCursorParams = params
      const cursorTime = params[5] as string | null
      const cursorId = params[7] as string | null
      let eligible = cursorRows
      if (cursorTime && cursorId) {
        eligible = eligible.filter(row =>
          row._cursor_created_at < cursorTime ||
          (row._cursor_created_at === cursorTime && row.id < cursorId)
        )
      }
      return eligible.slice(0, Number(params[8]))
    }
    const cursorPage1 = await svc.listLiveQuotes("daorg_01", null, { limit: 100, useCursor: true })
    expect(cursorPage1.quotes).toHaveLength(100)
    expect(cursorPage1.has_more).toBe(true)
    expect(cursorPage1.next_cursor).toBeTruthy()
    expect(capturedCursorSql).toContain('(q."created_at", q."id") <')
    expect(capturedCursorParams[5]).toBeNull()
    expect(cursorPage1.quotes[0]).not.toHaveProperty("_cursor_created_at")

    // A new top-of-list row appears after page one; it must not shift page two.
    cursorRows.unshift({
      id: "daqt_cur_new",
      status: "draft",
      valid_until: new Date(Date.now() + 86400000),
      created_at: new Date(Date.UTC(2026, 11, 25, 12, 1, 0)),
      _cursor_created_at: "2026-12-25T12:01:00.000001Z",
      deleted_at: null,
    })
    const cursorPage2 = await svc.listLiveQuotes("daorg_01", null, {
      limit: 100,
      useCursor: true,
      cursor: cursorPage1.next_cursor,
    })
    expect(cursorPage2.quotes.map(q => q.id)).toEqual(["daqt_cur_100"])
    expect(cursorPage2.has_more).toBe(false)
    expect(cursorPage2.next_cursor).toBeNull()
    expect(capturedCursorParams[5]).toBe("2026-12-25T11:58:21.000001Z")
    expect(capturedCursorParams[7]).toBe("daqt_cur_099")

    // Null from a connection adapter uses the documented empty-page
    // fallback instead of throwing while applying the row filter.
    ;(svc as any).quoteListPgExecute_ = async () => null
    const emptyCursorPage = await svc.listLiveQuotes("daorg_01", null, { limit: 10, useCursor: true })
    expect(emptyCursorPage.quotes).toEqual([])
    expect(emptyCursorPage.has_more).toBe(false)
    expect(emptyCursorPage.next_cursor).toBeNull()

    // Older offset clients may receive MikroORM's nested [rows] result.
    let offsetPageCall = 0
    ;(svc as any).listQuotes = async (_filters: any, config: any) => {
      offsetPageCall++
      if (config.take === 0) return [[], 1]
      return [[{
        id: "daqt_offset_nested",
        status: "draft",
        valid_until: new Date(Date.now() + 86400000),
        created_at: new Date("2026-12-25T12:00:00.000Z"),
        deleted_at: null,
      }], 1]
    }
    ;(svc as any).quoteListPgExecute_ = async () => []
    const nestedOffsetPage = await svc.listLiveQuotes("daorg_01", null, { limit: 1, offset: 0 })
    expect(offsetPageCall).toBe(2)
    expect(nestedOffsetPage.quotes.map((quote: any) => quote.id)).toEqual(["daqt_offset_nested"])
    expect(nestedOffsetPage.has_more).toBe(false)

    // Also cover the legacy generated-service path that returns a flat row
    // array (rather than MikroORM's nested [rows, count] shape).
    ;(svc as any).listQuotes = async (_filters: any, config: any) => {
      if (config.take === 0) return [[], 1]
      return [{
        id: "daqt_offset_flat",
        status: "draft",
        valid_until: new Date(Date.now() + 86400000),
        created_at: new Date("2026-12-25T12:00:00.000Z"),
        deleted_at: null,
      }]
    }
    const flatOffsetPage = await svc.listLiveQuotes("daorg_01", null, { limit: 1, offset: 0 })
    expect(flatOffsetPage.quotes.map((quote: any) => quote.id)).toEqual(["daqt_offset_flat"])
    expect(flatOffsetPage.has_more).toBe(false)

    // The legacy offset adapter can also return null/undefined; the empty
    // page fallback is explicit and must not throw on .filter().
    ;(svc as any).listQuotes = async (_filters: any, config: any) => {
      if (config.take === 0) return [[], 1]
      return undefined
    }
    const nullOffsetPage = await svc.listLiveQuotes("daorg_01", null, { limit: 1, offset: 0 })
    expect(nullOffsetPage.quotes).toEqual([])
    expect(nullOffsetPage.has_more).toBe(true)

    // Cursor mode fails closed rather than falling back to millisecond Date
    // serialization when PostgreSQL omits the precise ordering projection.
    ;(svc as any).quoteListPgExecute_ = async () => [
      { id: "daqt_no_precision_1", status: "draft", valid_until: new Date(Date.now() + 86400000), deleted_at: null },
      { id: "daqt_no_precision_2", status: "draft", valid_until: new Date(Date.now() + 86400000), deleted_at: null },
    ]
    await expect(
      svc.listLiveQuotes("daorg_01", null, { limit: 1, useCursor: true })
    ).rejects.toThrow("QUOTE_CURSOR_ROW_INVALID")

    // Pre-send approval gate: draft cannot be sent directly; approveQuote -> approved -> recordSend -> sent; updateQuoteVersion resets to draft
    let updatedSendPayload: any = null
    ;(svc as any).createQuoteSends = async (d: any) => d
    ;(svc as any).listQuotes = async () => [{ id: "daqt_send", vehicle_id: "daveh_01", status: "draft", active_version: 1, valid_until: new Date(Date.now() + 86400000), recipient_contact_id: "dact_keep_1", deleted_at: null, created_by_person_id: "p_creator" }]
    ;(svc as any).updateQuotes = async (d: any) => {
      updatedSendPayload = d
      return d
    }
    ;(svc as any).emitAudit_ = async () => {}
    await expect(
      svc.recordSend(
        "daorg_01",
        "daqt_send",
        { recipient_name: "Ali", recipient_channel: "manual", expected_version: 1 },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_APPROVAL_REQUIRED")

    // #779 G03: approve/send require a complete company snapshot on the
    // active version; stub a complete version row for this section.
    ;(svc as any).listQuoteVersions = async () => [{
      version_number: 1,
      items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
      company_legal_name: "Deneme Tic. Ltd. Şti.",
      company_tax_identifier: "1234567890",
      company_phone: "0216 000 00 00",
      company_address: "Merkez Mah. No:1",
      deleted_at: null,
    }]

    const approved = await svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_approver", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any,
      { expected_version: 1 }
    )
    expect(approved.status).toBe("approved")
    expect(approved.approved_by_person_id).toBe("p_approver")

    // #779 four-eyes: creator cannot approve own quote; non-Owners need an explicit quote.approve grant.
    await expect(
      svc.approveQuote(
        "daorg_01",
        "daqt_send",
        async () => ({ organizationId: "daorg_01", personId: "p_creator", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any,
        { expected_version: 1 }
      )
    ).rejects.toThrow("QUOTE_SELF_APPROVAL_FORBIDDEN")
    await expect(svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_member", actorType: "customer", actorId: "c1", role: "member" }),
      { transactionManager: { execute: async () => [] } } as any,
      { expected_version: 1 }
    )).rejects.toThrow("QUOTE_ACCESS_DENIED")

    // #779 Slice 2: KM grant path — non-owner WITH adapter-proven grant
    // flag may approve (still four-eyes: grant holder != creator).
    ;(svc as any).listQuotes = async () => [{ id: "daqt_send", vehicle_id: "daveh_01", status: "draft", active_version: 1, valid_until: new Date(Date.now() + 86400000), recipient_contact_id: "dact_keep_1", deleted_at: null, created_by_person_id: "p_creator" }]
    const grantedApprove = await svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_grantee", actorType: "customer", actorId: "c9", role: "member", grantedViaPermissionGroups: true }),
      { transactionManager: { execute: async () => [] } } as any,
      { expected_version: 1 }
    )
    expect(grantedApprove.status).toBe("approved")
    expect(grantedApprove.approved_by_person_id).toBe("p_grantee")
    // Legacy Admin is also a non-Owner: the role label alone cannot approve.
    await expect(svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_legacy_admin", actorType: "customer", actorId: "c1", role: "admin" }),
      { transactionManager: { execute: async () => [] } } as any,
      { expected_version: 1 }
    )).rejects.toThrow("QUOTE_ACCESS_DENIED")
    const grantedAdminApprove = await svc.approveQuote(
      "daorg_01",
      "daqt_send",
      async () => ({ organizationId: "daorg_01", personId: "p_legacy_admin", actorType: "customer", actorId: "c1", role: "admin", grantedViaPermissionGroups: true }),
      { transactionManager: { execute: async () => [] } } as any,
      { expected_version: 1 }
    )
    expect(grantedAdminApprove.status).toBe("approved")
    expect(grantedAdminApprove.approved_by_person_id).toBe("p_legacy_admin")

    // #779 Slice 2/G04: send-history read returns append-only rows in
    // (sent_at, id) order, cursor-paged instead of silently capped.
    ;(svc as any).listQuoteSends = async (_f: any, cfg: any) => {
      const all = [
        { id: "daqs_1", version_number: 1, recipient_name: "Birinci", recipient_channel: "manual", sent_at: "2026-12-01T10:00:00Z", sent_by_person_id: "p1", deleted_at: null },
        { id: "daqs_2", version_number: 1, recipient_name: "Ikinci", recipient_channel: "email", sent_at: "2026-12-02T10:00:00Z", sent_by_person_id: "p2", deleted_at: null },
      ].sort((a, b) => a.sent_at.localeCompare(b.sent_at) || a.id.localeCompare(b.id))
      const skip = cfg?.skip ?? 0
      return all.slice(skip, skip + (cfg?.take ?? all.length))
    }
    const hist = await svc.listQuoteSendHistory("daorg_01", "daqt_send")
    expect(hist.sends.map((h: any) => h.recipient_name)).toEqual(["Birinci", "Ikinci"])
    expect(hist.has_more).toBe(false)

    ;(svc as any).listQuotes = async () => [{ id: "daqt_send", vehicle_id: "daveh_01", status: "approved", active_version: 1, valid_until: new Date(Date.now() + 86400000), recipient_contact_id: "dact_keep_1", deleted_at: null, created_by_person_id: "p_creator" }]
    await svc.recordSend(
      "daorg_01",
      "daqt_send",
      { recipient_name: "Ali", recipient_channel: "manual", expected_version: 1 },
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    // #779 G02 (supersedes the pre-G02 assertion that a send overwrote
    // the quote recipient): the quote update written by recordSend must
    // carry NO recipient/target fields at all — the send recipient
    // lives only on the append-only QuoteSend row.
    expect(updatedSendPayload.recipient_contact_id).toBeUndefined()
    expect(updatedSendPayload.recipient_name).toBeUndefined()
    expect(updatedSendPayload.target_contact_id).toBeUndefined()
    expect(updatedSendPayload.status).toBe("sent")

    const sendHistory: any[] = []
    ;(svc as any).createQuoteSends = async (d: any) => { sendHistory.push(d); return d }
    await svc.recordSend(
      "daorg_01",
      "daqt_send",
      { recipient_name: "Ali", recipient_channel: "manual", recipient_contact_id: null, expected_version: 1 },
      async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedSendPayload.recipient_contact_id).toBeUndefined()
    expect(sendHistory.length).toBe(1)
    expect(sendHistory[0].recipient_contact_id).toBeNull()

    // #779 expired quote cannot be approved or sent
    ;(svc as any).listQuotes = async () => [{ id: "daqt_exp", vehicle_id: "daveh_01", status: "draft", active_version: 1, valid_until: new Date(Date.now() - 1000), recipient_contact_id: null, deleted_at: null, created_by_person_id: "p_creator" }]
    await expect(
      svc.approveQuote(
        "daorg_01",
        "daqt_exp",
        async () => ({ organizationId: "daorg_01", personId: "p_other", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any,
        { expected_version: 1 }
      )
    ).rejects.toThrow("QUOTE_EXPIRED")

    // The API must reject commercial responses to expired sent quotes too;
    // the UI's effective_status projection is not an authorization boundary.
    ;(svc as any).listQuotes = async () => [{
      id: "daqt_exp_sent", status: "sent", active_version: 1,
      valid_until: new Date(Date.now() - 1000), deleted_at: null,
    }]
    for (const status of ["accepted", "rejected"] as const) {
      await expect(
        svc.transitionStatus(
          "daorg_01",
          "daqt_exp_sent",
          { status, expected_version: 1 },
          async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
          { transactionManager: { execute: async () => [] } } as any
        )
      ).rejects.toThrow("QUOTE_EXPIRED")
    }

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
      valid_until: new Date("2026-12-16T20:59:59.999Z"),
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
      { title: "Yeni Surum Baslik", expected_version: 1 },
      async () => ({ organizationId: "daorg_01", personId: "p2", actorType: "customer", actorId: "c2", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedVersionPayload.status).toBe("draft")
    expect(updatedVersionPayload.approved_by_person_id).toBeNull()
    expect(updatedVersionPayload.recipient_channel).toBeNull()
    expect(updatedVersionPayload.active_version).toBe(2)
    // #779 Slice 3 (R6/C2 discriminating executed proof): editing without
    // validity_business_days must PRESERVE the stored valid_until exactly
    // (N4 regression would recompute from today and extend expiry).
    expect(new Date(updatedVersionPayload.valid_until).toISOString()).toBe("2026-12-16T20:59:59.999Z")

    // Echoing the same business-day count without the explicit flag must also
    // preserve the historical timestamp and must not audit a false renewal.
    let unchangedValidityAuditFields: string[] = []
    ;(svc as any).emitAudit_ = async (...args: any[]) => { unchangedValidityAuditFields = args[5] }
    await svc.updateQuoteVersion(
      "daorg_01",
      "daqt_send",
      { title: "Aynı Geçerlilik", validity_business_days: 7, expected_version: 1 },
      async () => ({ organizationId: "daorg_01", personId: "p2", actorType: "customer", actorId: "c2", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(new Date(updatedVersionPayload.valid_until).toISOString()).toBe("2026-12-16T20:59:59.999Z")
    expect(unchangedValidityAuditFields).not.toContain("valid_until")

    // Explicit renewal recalculates expiry from today even when the business-day
    // count is unchanged; the opt-in flag is the only same-count renewal path.
    let renewalAuditFields: string[] = []
    ;(svc as any).emitAudit_ = async (...args: any[]) => { renewalAuditFields = args[5] }
    await svc.updateQuoteVersion(
      "daorg_01",
      "daqt_send",
      { title: "Yeni Surum Baslik (Yenile)", validity_business_days: 7, renew_validity: true, expected_version: 1 },
      async () => ({ organizationId: "daorg_01", personId: "p2", actorType: "customer", actorId: "c2", role: "owner" }),
      { transactionManager: { execute: async () => [] } } as any
    )
    expect(updatedVersionPayload.validity_business_days).toBe(7)
    expect(new Date(updatedVersionPayload.valid_until).getTime()).toBeGreaterThan(Date.now())
    expect(renewalAuditFields).toContain("valid_until")

    // #779 strict matrix: transition can never set sent/approved/draft;
    // cancelled->accepted and rejected->sent are invalid transitions.
    ;(svc as any).listQuotes = async () => [{ id: "daqt_rej", vehicle_id: "daveh_01", status: "rejected", active_version: 1, deleted_at: null }]
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_rej",
        { status: "cancelled", expected_version: 1 },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_INVALID_TRANSITION")

    ;(svc as any).listQuotes = async () => [{ id: "daqt_cx", vehicle_id: "daveh_01", status: "cancelled", active_version: 1, deleted_at: null }]
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_cx",
        { status: "accepted", expected_version: 1 },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_INVALID_TRANSITION")

    // sent-status via transition schema is rejected by Zod (no sent enum)
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_cx",
        { status: "sent", expected_version: 1 } as any,
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow()

    // draft -> accepted blocked by matrix; stale expected_version conflicts
    ;(svc as any).listQuotes = async () => [{ id: "daqt_dr", vehicle_id: "daveh_01", status: "draft", active_version: 2, valid_until: new Date(Date.now() + 86400000), deleted_at: null, created_by_person_id: "p_creator" }]
    await expect(
      svc.transitionStatus(
        "daorg_01",
        "daqt_dr",
        { status: "accepted", expected_version: 2 },
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_INVALID_TRANSITION")
    await expect(
      svc.approveQuote(
        "daorg_01",
        "daqt_dr",
        async () => ({ organizationId: "daorg_01", personId: "p_other", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any,
        { expected_version: 1 }
      )
    ).rejects.toThrow("QUOTE_VERSION_CONFLICT")

    // #779 delete policy: non-draft delete forbidden
    ;(svc as any).listQuotes = async () => [{ id: "daqt_app", vehicle_id: "daveh_01", status: "approved", deleted_at: null }]
    await expect(
      svc.deleteQuote(
        "daorg_01",
        "daqt_app",
        async () => ({ organizationId: "daorg_01", personId: "p1", actorType: "customer", actorId: "c1", role: "owner" }),
        { transactionManager: { execute: async () => [] } } as any
      )
    ).rejects.toThrow("QUOTE_DELETE_FORBIDDEN")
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

  test("POST /organization/quotes checks explicit delegated settings permission for non-owners", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    let requestedPermission = ""

    const req: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01" },
      body: {
        action: "update_settings",
        default_validity_business_days: 7,
        default_draft_watermark: true,
        watermark_text: "TASLAK",
      },
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{
                  id: "daorg_01",
                  role: "admin",
                  membership_id: "mem_admin_01",
                  person_id: "p_admin_01",
                }],
                actor_type: "customer",
                actor_id: "customer_01",
                person_id: "p_admin_01",
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async (membershipId: string, permission: string) => {
                expect(membershipId).toBe("mem_admin_01")
                requestedPermission = permission
                return true
              },
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              updateOrgSettings: async (_org: string, input: any, adapter: any) => {
                const actor = await adapter("settings", "daorg_01")
                expect(actor.grantedViaPermissionGroups).toBe(true)
                return input
              },
            }
          }
          return {}
        },
      },
    }
    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePost(req, res)
      expect(res.statusCode).toBe(200)
      expect(res.body.settings.default_validity_business_days).toBe(7)
      expect(requestedPermission).toBe("quote.settings")
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("DELETE /organization/quotes checks explicit delegated delete permission for non-owners", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    let grantAllowed = false
    let requestedPermission = ""
    let deleteCalls = 0

    const runDelete = async () => {
      const res: any = {
        statusCode: 0,
        body: null,
        setHeader: () => res,
        status: (c: number) => { res.statusCode = c; return res },
        json: (b: any) => { res.body = b; return res },
      }
      const req: any = {
        headers: {
          cookie: "da_session=tok_valid",
          "x-csrf-token": csrfToken,
          origin: "https://example.com",
        },
        query: { organization: "daorg_01", quote_id: "daqt_01" },
        scope: {
          resolve: (key: string) => {
            if (key === "dogruadresAccess") {
              return {
                personalOrganizations: async () => ({
                  organizations: [{
                    id: "daorg_01",
                    role: "admin",
                    membership_id: "mem_admin_01",
                    person_id: "p_admin_01",
                  }],
                  actor_type: "customer",
                  actor_id: "customer_01",
                  person_id: "p_admin_01",
                }),
                personalSession: async () => ({ csrf_hash: csrfHash }),
                personalEffectivePermission: async (membershipId: string, permission: string) => {
                  expect(membershipId).toBe("mem_admin_01")
                  requestedPermission = permission
                  return grantAllowed
                },
              }
            }
            if (key === DOGRUADRES_QUOTE_MODULE) {
              return {
                deleteQuote: async (_org: string, _quote: string, adapter: any) => {
                  const actor = await adapter("delete", "daorg_01")
                  expect(actor.grantedViaPermissionGroups).toBe(true)
                  deleteCalls += 1
                },
              }
            }
            return {}
          },
        },
      }
      await quoteDelete(req, res)
      return res
    }

    try {
      grantAllowed = false
      const denied = await runDelete()
      expect(denied.statusCode).toBe(403)
      expect(requestedPermission).toBe("quote.delete")
      expect(deleteCalls).toBe(0)

      grantAllowed = true
      const allowed = await runDelete()
      expect(allowed.statusCode).toBe(200)
      expect(allowed.body.deleted).toBe(true)
      expect(requestedPermission).toBe("quote.delete")
      expect(deleteCalls).toBe(1)
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("PATCH /organization/quotes requires an explicit delegated approval permission for non-owners", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    let role: "member" | "admin" = "member"
    let grantAllowed = false
    let requestedPermission = ""
    let approveCalls = 0
    let approvedActor: any = null

    const runApprove = async () => {
      const res: any = {
        statusCode: 0,
        body: null,
        setHeader: () => res,
        status: (c: number) => { res.statusCode = c; return res },
        json: (b: any) => { res.body = b; return res },
      }
      const req: any = {
        headers: {
          cookie: "da_session=tok_valid",
          "x-csrf-token": csrfToken,
          origin: "https://example.com",
        },
        query: { organization: "daorg_01", quote_id: "daqt_01" },
        body: { action: "approve", expected_version: 1 },
        scope: {
          resolve: (key: string) => {
            if (key === "dogruadresAccess") {
              return {
                personalOrganizations: async () => ({
                  organizations: [{
                    id: "daorg_01",
                    role,
                    membership_id: "mem_non_owner_01",
                    person_id: "p_non_owner_01",
                  }],
                  actor_type: "customer",
                  actor_id: "customer_01",
                  person_id: "p_non_owner_01",
                }),
                personalSession: async () => ({ csrf_hash: csrfHash }),
                personalEffectivePermission: async (membershipId: string, permission: string) => {
                  expect(membershipId).toBe("mem_non_owner_01")
                  requestedPermission = permission
                  return grantAllowed
                },
              }
            }
            if (key === DOGRUADRES_QUOTE_MODULE) {
              return {
                approveQuote: async (_org: string, _quote: string, adapter: any) => {
                  approvedActor = await adapter("approve", "daorg_01")
                  approveCalls += 1
                  return { id: "daqt_01", status: "approved", active_version: 1 }
                },
              }
            }
            return {}
          },
        },
      }
      await quotePatch(req, res)
      return res
    }

    try {
      for (const candidateRole of ["member", "admin"] as const) {
        role = candidateRole
        grantAllowed = false
        const denied = await runApprove()
        expect(denied.statusCode).toBe(403)
        expect(requestedPermission).toBe("quote.approve")
        expect(approveCalls).toBe(candidateRole === "member" ? 0 : 1)

        grantAllowed = true
        const allowed = await runApprove()
        expect(allowed.statusCode).toBe(200)
        expect(approvedActor.grantedViaPermissionGroups).toBe(true)
        expect(approveCalls).toBe(candidateRole === "member" ? 1 : 2)
      }
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("POST /organization/quotes rejects non-string clone idempotency keys instead of silently disabling idempotency", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    let sourceLookupCalled = false
    const baseReq: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01" },
      body: {
        action: "clone",
        source_quote_id: "daqt_source",
        idempotency_key: 12345,
      },
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: "daorg_01", role: "owner", membership_id: "mem_01", person_id: "p_01" }],
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async () => true,
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              listQuotes: async () => {
                sourceLookupCalled = true
                return []
              },
            }
          }
          return {}
        },
      },
    }
    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePost(baseReq, res)
      expect(res.statusCode).toBe(400)
      expect(res.body.message).toBe("Geçerli işlem anahtarı gerekli")
      expect(sourceLookupCalled).toBe(false)
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("POST /organization/quotes maps idempotency conflicts to HTTP 409", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    const baseReq: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01" },
      body: {
        vehicle_id: "daveh_01",
        title: "Aynı anahtar farklı içerik",
        items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }],
        idempotency_key: "create-key-01",
      },
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: "daorg_01", role: "owner", membership_id: "mem_01", person_id: "p_01" }],
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async () => true,
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              createQuote: async () => {
                throw new Error("QUOTE_IDEMPOTENCY_CONFLICT")
              },
            }
          }
          if (key === DOGRUADRES_VEHICLE_MODULE) {
            return {
              listVehicles: async () => [{
                id: "daveh_01",
                plate: "34TEST01",
                make: "Volkswagen",
                model: "Golf",
                deleted_at: null,
              }],
            }
          }
          if (key === "__pg_connection__") return { raw: async () => ({ rows: [] }) }
          return {}
        },
      },
    }

    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePost(baseReq, res)
      expect(res.statusCode).toBe(409)
      expect(res.body.code).toBe("QUOTE_IDEMPOTENCY_CONFLICT")
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("POST /organization/quotes clone with vehicle_id source covers legacy target path", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)
    let cloneCalled = false
    let listQuotesCalled = false
    let capturedCloneOptions: any = null

    const baseReq: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01" },
      body: { action: "clone", source_quote_id: "daqt_src", idempotency_key: "clone-key-01" },
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: "daorg_01", role: "owner", membership_id: "mem_01", person_id: "p_01" }],
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async () => true,
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              listQuotes: async (_filter: any) => {
                listQuotesCalled = true
                return [{ id: "daqt_src", vehicle_id: "daveh_01", title: "Source", target_contact_id: null, deleted_at: null }]
              },
              cloneQuote: async (...args: any[]) => {
                cloneCalled = true
                capturedCloneOptions = args[4]
                return { id: "daqt_clone", versions: [] }
              },
            }
          }
          if (key === DOGRUADRES_VEHICLE_MODULE) {
            return {
              listVehicles: async (_filter: any) => [{ id: "daveh_01", title: "Vehicle", deleted_at: null }],
            }
          }
          if (key === "__pg_connection__") {
            return { raw: async () => ({ rows: [] }) }
          }
          return {}
        },
      },
    }

    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePost(baseReq, res)
      expect(res.statusCode).toBe(201)
      expect(listQuotesCalled).toBe(true)
      expect(cloneCalled).toBe(true)
      expect(capturedCloneOptions.idempotencyKey).toBe("clone-key-01")
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("POST /organization/quotes clone with unknown legacy target returns 400", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)

    const baseReq: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01" },
      body: { action: "clone", source_quote_id: "daqt_src" },
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: "daorg_01", role: "owner", membership_id: "mem_01", person_id: "p_01" }],
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async () => true,
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              listQuotes: async (_filter: any) => [
                { id: "daqt_src", vehicle_id: null, target_legacy_unknown: true, title: "Source", deleted_at: null },
              ],
            }
          }
          return {}
        },
      },
    }

    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePost(baseReq, res)
      expect(res.statusCode).toBe(400)
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })

  test("PATCH /organization/quotes without target_contact_id falls back to trusted target", async () => {
    const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.com"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const csrfToken = "a".repeat(43)
    const csrfHash = digest(csrfToken)

    const baseReq: any = {
      headers: {
        cookie: "da_session=tok_valid",
        "x-csrf-token": csrfToken,
        origin: "https://example.com",
      },
      query: { organization: "daorg_01", quote_id: "daqt_01" },
      body: {},
      scope: {
        resolve: (key: string) => {
          if (key === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: "daorg_01", role: "owner", membership_id: "mem_01", person_id: "p_01" }],
              }),
              personalSession: async () => ({ csrf_hash: csrfHash }),
              personalEffectivePermission: async () => true,
            }
          }
          if (key === DOGRUADRES_QUOTE_MODULE) {
            return {
              listQuotes: async (_filter: any) => [
                { id: "daqt_01", vehicle_id: null, target_contact_id: null, target_name: null, deleted_at: null },
              ],
              updateQuotes: async (d: any) => d,
              updateQuoteVersion: async (..._args: any[]) => ({ id: "daqt_01", status: "draft", versions: [] }),
            }
          }
          if (key === "__pg_connection__") {
            return { raw: async () => ({ rows: [] }) }
          }
          return {}
        },
      },
    }

    const res: any = {
      statusCode: 0,
      body: null,
      setHeader: () => res,
      status: (c: number) => { res.statusCode = c; return res },
      json: (b: any) => { res.body = b; return res },
    }

    try {
      await quotePatch(baseReq, res)
      expect(res.statusCode).toBe(200)
    } finally {
      if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
      if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    }
  })


  test("GET /organization/quotes exposes effective approval permission and fails closed", async () => {
    const previousEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"

    const runGet = async (
      role: "owner" | "member" | "admin",
      permission: boolean | Error,
    ) => {
      let permissionCalls = 0
      const accessService = {
        personalOrganizations: async () => ({
          organizations: [{
            id: "daorg_01",
            role,
            membership_id: "mem_quote_01",
            person_id: "p_quote_01",
            protected_owner: role === "owner",
          }],
        }),
        personalEffectivePermission: async (membershipId: string, action: string) => {
          permissionCalls += 1
          expect(membershipId).toBe("mem_quote_01")
          expect(action).toBe("quote.approve")
          if (permission instanceof Error) throw permission
          return permission
        },
      }
      const quoteService = {
        listLiveQuotes: async () => ({
          quotes: [
            { id: "daqt_creator", quote_number: "TKL-1", title: "Kendi teklifim", active_version: 1, status: "draft", created_by_person_id: "p_quote_01" },
            { id: "daqt_other", quote_number: "TKL-2", title: "Diğer teklif", active_version: 1, status: "draft", created_by_person_id: "p_other" },
          ],
          total: 2,
          limit: 100,
          offset: 0,
          has_more: false,
          next_cursor: null,
        }),
        getOrgSettings: async () => ({ default_validity_business_days: 7 }),
      }
      const res: any = {
        statusCode: 0,
        body: null,
        setHeader: () => res,
        status: (status: number) => { res.statusCode = status; return res },
        json: (body: any) => { res.body = body; return res },
      }
      const req: any = {
        headers: { cookie: "da_session=tok_valid" },
        query: { organization: "daorg_01" },
        scope: {
          resolve: (key: string) => {
            if (key === "dogruadresAccess") return accessService
            if (key === DOGRUADRES_QUOTE_MODULE) return quoteService
            return undefined
          },
        },
      }
      await quoteGet(req, res)
      return { res, permissionCalls }
    }

    try {
      const owner = await runGet("owner", false)
      expect(owner.res.statusCode).toBe(200)
      expect(owner.res.body.permissions).toEqual({ can_approve: true })
      expect(owner.res.body.quotes.map((quote: any) => quote.can_approve)).toEqual([false, true])
      expect(owner.res.body.quotes[0]).not.toHaveProperty("created_by_person_id")
      expect(owner.permissionCalls).toBe(0)

      for (const role of ["member", "admin"] as const) {
        const denied = await runGet(role, false)
        expect(denied.res.statusCode).toBe(200)
        expect(denied.res.body.permissions).toEqual({ can_approve: false })
        expect(denied.res.body.quotes.map((quote: any) => quote.can_approve)).toEqual([false, false])
        expect(denied.permissionCalls).toBe(1)

        const granted = await runGet(role, true)
        expect(granted.res.statusCode).toBe(200)
        expect(granted.res.body.permissions).toEqual({ can_approve: true })
        expect(granted.res.body.quotes.map((quote: any) => quote.can_approve)).toEqual([false, true])
        expect(granted.permissionCalls).toBe(1)

        const unavailable = await runGet(role, new Error("permission store unavailable"))
        expect(unavailable.res.statusCode).toBe(200)
        expect(unavailable.res.body.permissions).toEqual({ can_approve: false })
        expect(unavailable.res.body.quotes.map((quote: any) => quote.can_approve)).toEqual([false, false])
        expect(unavailable.permissionCalls).toBe(1)
      }
    } finally {
      if (previousEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
      else process.env.DOGRUADRES_IDENTITY_ENABLED = previousEnabled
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
    expect(html).toContain("loadAllQuoteContacts")
    expect(html).toContain("&limit=100")
    expect(html).toContain("effective_status")
    expect(html).toContain('name="renew_validity"')
    expect(html).toContain("submitQuoteCreateForm")

    const quotesScript = readFileSync(join(__dirname, "../../../workspaces/features/quotes/script.ts"), "utf8")
    expect(quotesScript).toContain("permissions?.can_approve===true&&q.can_approve===true")
    expect(quotesScript).toContain("data.permissions||{can_approve:false}")
    expect(quotesScript).toContain("cachedQuoteContacts=Array.isArray(contacts)?contacts:[]")
    expect(quotesScript).toContain("quoteContactsCacheOrg===orgId")
    expect(quotesScript).toContain("&status=active&limit=100")
    expect(quotesScript).toContain("Date.now()-quoteContactsCacheAt<30_000")
    expect(quotesScript).toContain("quoteContactsCacheAt=Date.now()")
    expect(quotesScript).toContain("quoteContactsLoadPromise&&quoteContactsLoadOrg===orgId")
    expect(quotesScript.indexOf("quoteContactsLoadPromise&&quoteContactsLoadOrg===orgId")).toBeLessThan(
      quotesScript.indexOf("quoteContactsCacheOrg===orgId&&Date.now()-quoteContactsCacheAt<30_000")
    )
    expect(quotesScript).toContain("loadAllQuoteContacts(orgId,true)")
    expect(quotesScript).toContain("quoteContactsLoadSeq++")
    const clearCompanyBlock = quotesScript.slice(quotesScript.indexOf("function clearCompanyQuotes()"), quotesScript.indexOf("function formatTryKurus("))
    expect(clearCompanyBlock).toContain("quoteContactsCacheOrg=''")
    expect(clearCompanyBlock).not.toContain("cachedQuoteContactsOrg")
    expect(quotesScript).toContain("let nextCursor=data.next_cursor||null")
    expect(quotesScript).toContain("&cursor='+encodeURIComponent(nextCursor)")
    expect(quotesScript).toContain("page.has_more&&!page.next_cursor")
    const clearBlock = quotesScript.slice(quotesScript.indexOf("function clearVehicleQuotes()"), quotesScript.indexOf("function clearCompanyQuotes()"))
    expect(clearBlock).toContain("quoteSubmitting=false")
    const loadVehBlock = quotesScript.slice(quotesScript.indexOf("async function loadVehicleQuotes("), quotesScript.indexOf("async function loadVehicleQuotes(") + 220)
    expect(loadVehBlock).toContain("if(!vehicleId||vehicleId!==detailVehicleId)return;")
    const companyLoadBlock = quotesScript.slice(quotesScript.indexOf("async function loadCompanyQuotes("), quotesScript.indexOf("async function loadVehicleQuotes("))
    const vehicleLoadBlock = quotesScript.slice(quotesScript.indexOf("async function loadVehicleQuotes("), quotesScript.indexOf("if(el('company-quote-add-item'))"))
    expect(companyLoadBlock).toContain("loadAllQuoteContacts(orgId).catch(err=>{")
    expect(companyLoadBlock).toContain("if(!Array.isArray(contactsRes)){")
    expect(vehicleLoadBlock).toContain("loadAllQuoteContacts(org).catch(()=>null)")
    expect(vehicleLoadBlock).toContain("if(!Array.isArray(contactsRes)){")

    // Rehber writes that can archive, replace or add target cards must
    // invalidate the quote selector cache, including CSV/XLSX and merge flows.
    const contactsScript = readFileSync(join(__dirname, "../../../workspaces/features/contacts/script.ts"), "utf8")
    const mergeBlock = contactsScript.slice(contactsScript.indexOf("const unmergeBtn"), contactsScript.indexOf("// CSV/XLSX import flow"))
    expect(mergeBlock).toContain("refreshQuoteTargets(orgId,orgReq)")
    const importBlock = contactsScript.slice(contactsScript.indexOf("// CSV/XLSX import flow"), contactsScript.length)
    expect(importBlock).toContain("refreshQuoteTargets(orgId,organizationRequest)")
  })
  test("Migration20261225000002 creates and drops every live quote-list index", async () => {
    const upStatements: string[] = []
    const upMigration: any = new Migration20261225000002(null as any, null as any)
    upMigration.addSql = (sql: string) => { upStatements.push(sql) }

    await upMigration.up()

    expect(upStatements).toHaveLength(3)
    expect(upStatements.join("\n")).toContain('"IDX_da_quote_org_created_live"')
    expect(upStatements.join("\n")).toContain('"IDX_da_quote_org_vehicle_created_live"')
    expect(upStatements.join("\n")).toContain('"IDX_da_quote_org_target_created_live"')
    for (const sql of upStatements) {
      expect(sql).toContain('ON "da_quote"')
      expect(sql).toContain('WHERE "deleted_at" IS NULL')
    }

    const downStatements: string[] = []
    const downMigration: any = new Migration20261225000002(null as any, null as any)
    downMigration.addSql = (sql: string) => { downStatements.push(sql) }

    await downMigration.down()

    expect(downStatements).toHaveLength(3)
    expect(downStatements.join("\n")).toContain('DROP INDEX IF EXISTS "IDX_da_quote_org_target_created_live"')
    expect(downStatements.join("\n")).toContain('DROP INDEX IF EXISTS "IDX_da_quote_org_vehicle_created_live"')
    expect(downStatements.join("\n")).toContain('DROP INDEX IF EXISTS "IDX_da_quote_org_created_live"')
  })

})
