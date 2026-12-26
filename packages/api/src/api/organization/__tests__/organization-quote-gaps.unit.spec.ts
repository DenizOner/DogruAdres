/**
 * #779 G01-G04 acceptance unit pack:
 * - G02 target/send-recipient separation + send idempotency
 * - G03 company completeness gates (approve/send/official export) and
 *   draft tolerance + missing-field reporting
 * - G01 vehicle snapshot capture/carry + export from snapshot only,
 *   full VIN rendering
 * - G04 cursor pagination completeness (>100) and contact-history
 *   union/relation semantics; detail-route error masking fix
 */
import QuoteModuleService, { decodeQuoteCursor, encodeQuoteCursor, resolveQuoteHistoryExecutor_ } from "../../../modules/dogruadres-quote/service"
import { vehicleDocumentLines, renderQuotePdf, renderQuoteJpg, pdfHexToText } from "../../../modules/dogruadres-quote/document-renderer"
import { missingQuoteCompanyFields, createQuoteSchema, updateQuoteSchema } from "../../../modules/dogruadres-quote/validation"
import { DOGRUADRES_QUOTE_MODULE } from "../../../modules/dogruadres-quote"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import { GET as contactDetailGet } from "../contacts/[id]/detail/route"
import { GET as profileGet, PATCH as profilePatch } from "../profile/route"
import { GET as exportGet } from "../quotes/export/route"
import { GET as quoteGet, PATCH as quotePatch, POST as quotePost } from "../quotes/route"
import { digest } from "../../../modules/dogruadres-access/sessions/identity-session"

const ORG = "daorg_01"
const COMPLETE_COMPANY = {
  company_legal_name: "Deneme Tic. Ltd. Şti.",
  company_tax_identifier: "1234567890",
  company_phone: "0216 000 00 00",
  company_address: "Merkez Mah. No:1",
}
const TX = { transactionManager: { execute: async () => [] } } as any
const actor = (personId: string, role: "owner" | "admin" | "member" = "owner") =>
  async () => ({ organizationId: ORG, personId, actorType: "customer" as const, actorId: `c_${personId}`, role })

function makeSvc() {
  const svc = new QuoteModuleService({} as any) as any
  svc.emitAudit_ = async () => {}
  svc.updateQuoteVersions = async (d: any) => d
  return svc
}

function pdfTextOf(buf: Buffer): string {
  const text = buf.toString("utf8")
  const hexes = [...text.matchAll(/<([0-9a-fA-F]{8,})>/g)].map((m) => m[1])
  return [...hexes.map((h) => pdfHexToText(h, 400)), ...hexes.map((h) => pdfHexToText(h, 700))].join(" ")
}

describe("#779 G02 target/recipient separation", () => {
  test("recordSend to Veli never rewrites Ahmet target on quote or version; send row carries Veli", async () => {
    const svc = makeSvc()
    const sentRows: any[] = []
    let quoteUpdate: any = null
    let versionPatch: any = null
    svc.listQuotes = async () => [{
      id: "daqt_g02", organization_id: ORG, vehicle_id: null, status: "approved", active_version: 1,
      valid_until: new Date(Date.now() + 86400000),
      target_contact_id: "dact_ahmet1", target_name: "Ahmet", recipient_contact_id: "dact_ahmet1", recipient_name: "Ahmet",
      created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{ id: "daqtv_1", version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async () => []
    svc.createQuoteSends = async (d: any) => { sentRows.push(d); return d }
    svc.updateQuotes = async (d: any) => { quoteUpdate = d; return d }
    svc.updateQuoteVersions = async (d: any) => { versionPatch = d; return d }

    await svc.recordSend(ORG, "daqt_g02",
      { recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "email", expected_version: 1 },
      actor("p_sender"), TX)

    expect(sentRows).toHaveLength(1)
    expect(sentRows[0].recipient_contact_id).toBe("dact_veli01")
    expect(sentRows[0].recipient_name).toBe("Veli")
    // Target fields are ABSENT from both writes (not merely unchanged values).
    expect(quoteUpdate.recipient_contact_id).toBeUndefined()
    expect(quoteUpdate.recipient_name).toBeUndefined()
    expect(quoteUpdate.target_contact_id).toBeUndefined()
    expect(quoteUpdate.target_name).toBeUndefined()
    expect(quoteUpdate.status).toBe("sent")
    expect(versionPatch.recipient_contact_id).toBeUndefined()
    expect(versionPatch.recipient_name).toBeUndefined()
    expect(versionPatch.status).toBe("sent")
  })

  test("same version can be sent to two recipients as two append-only rows", async () => {
    const svc = makeSvc()
    const sentRows: any[] = []
    svc.listQuotes = async () => [{
      id: "daqt_g02b", organization_id: ORG, vehicle_id: "daveh_01", status: "approved", active_version: 1,
      valid_until: new Date(Date.now() + 86400000),
      target_contact_id: "dact_ahmet1", target_name: "Ahmet", recipient_contact_id: "dact_ahmet1",
      created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async () => []
    svc.createQuoteSends = async (d: any) => { sentRows.push(d); return d }
    svc.updateQuotes = async (d: any) => d

    await svc.recordSend(ORG, "daqt_g02b",
      { recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "manual", expected_version: 1 },
      actor("p_sender"), TX)
    await svc.recordSend(ORG, "daqt_g02b",
      { recipient_name: "Mehmet", recipient_contact_id: "dact_mehmet1", recipient_channel: "phone", expected_version: 1 },
      actor("p_sender"), TX)

    expect(sentRows.map((s: any) => s.recipient_contact_id)).toEqual(["dact_veli01", "dact_mehmet1"])
    expect(sentRows.every((s: any) => s.version_number === 1)).toBe(true)
  })

  test("idempotent send replay appends no duplicate row", async () => {
    const svc = makeSvc()
    let creates = 0
    svc.listQuotes = async () => [{
      id: "daqt_g02c", organization_id: ORG, vehicle_id: "daveh_01", status: "sent", active_version: 1,
      valid_until: new Date(Date.now() + 86400000),
      target_contact_id: "dact_ahmet1", created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async (filter: any) =>
      filter.idempotency_key ? [{
        id: "daqs_prev", quote_id: "daqt_g02c", version_number: 1, idempotency_key: filter.idempotency_key,
        recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "manual", deleted_at: null,
      }] : []
    svc.createQuoteSends = async (d: any) => { creates++; return d }
    svc.updateQuotes = async (d: any) => d

    const result = await svc.recordSend(ORG, "daqt_g02c",
      { recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "manual", expected_version: 1, idempotency_key: "send-key-0001" },
      actor("p_sender"), TX)
    expect(creates).toBe(0)
    expect(result.id).toBe("daqt_g02c")
  })

  test("B2: idempotent replay with a DIFFERENT payload conflicts instead of silently succeeding", async () => {
    const svc = makeSvc()
    let creates = 0
    svc.listQuotes = async () => [{
      id: "daqt_b2", organization_id: ORG, vehicle_id: "daveh_01", status: "sent", active_version: 1,
      valid_until: new Date(Date.now() + 86400000),
      target_contact_id: "dact_ahmet1", created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async (filter: any) =>
      filter.idempotency_key ? [{
        id: "daqs_prev", quote_id: "daqt_b2", version_number: 1, idempotency_key: filter.idempotency_key,
        recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "email", deleted_at: null,
      }] : []
    svc.createQuoteSends = async (d: any) => { creates++; return d }
    svc.updateQuotes = async (d: any) => d

    // Same payload replay: silent no-op (existing behavior preserved).
    await svc.recordSend(ORG, "daqt_b2",
      { recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "email", expected_version: 1, idempotency_key: "send-key-b2" },
      actor("p_sender"), TX)
    expect(creates).toBe(0)
    // Different recipient under the same key: conflict, no new row.
    await expect(svc.recordSend(ORG, "daqt_b2",
      { recipient_name: "Mehmet", recipient_contact_id: "dact_mehmet1", recipient_channel: "email", expected_version: 1, idempotency_key: "send-key-b2" },
      actor("p_sender"), TX)).rejects.toThrow("QUOTE_SEND_IDEMPOTENCY_CONFLICT")
    expect(creates).toBe(0)
    // Category B residual closure: same payload but the quote has since
    // moved to a new version (prior send pins version 1) — also a
    // conflict, never a silent success against the new version.
    svc.listQuotes = async () => [{
      id: "daqt_b2", organization_id: ORG, vehicle_id: "daveh_01", status: "sent", active_version: 2,
      valid_until: new Date(Date.now() + 86400000),
      target_contact_id: "dact_ahmet1", created_by_person_id: "p_creator", deleted_at: null,
    }]
    await expect(svc.recordSend(ORG, "daqt_b2",
      { recipient_name: "Veli", recipient_contact_id: "dact_veli01", recipient_channel: "email", expected_version: 2, idempotency_key: "send-key-b2" },
      actor("p_sender"), TX)).rejects.toThrow("QUOTE_SEND_IDEMPOTENCY_CONFLICT")
    expect(creates).toBe(0)
  })

  test("B3: conflicting target/recipient aliases rejected; identical aliases accepted", () => {
    const base = { vehicle_id: null, title: "Test Teklif", items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }] }
    expect(() =>
      createQuoteSchema.parse({ ...base, target_contact_id: "dact_aaa11", recipient_contact_id: "dact_bbb22" })
    ).toThrow()
    expect(() =>
      createQuoteSchema.parse({ ...base, target_contact_id: "dact_aaa11", recipient_contact_id: "dact_aaa11" })
    ).not.toThrow()
    expect(() =>
      updateQuoteSchema.parse({ target_contact_id: "dact_aaa11", recipient_contact_id: "dact_bbb22", expected_version: 1 })
    ).toThrow()
    expect(() =>
      updateQuoteSchema.parse({ target_contact_id: "dact_aaa11", expected_version: 1 })
    ).not.toThrow()
  })

  test("target named input writes target_* and stores vehicle snapshot on create", async () => {
    const svc = makeSvc()
    let quoteRow: any = null
    let versionRow: any = null
    svc.listQuoteOrgSettings = async () => []
    svc.createQuoteOrgSettings = async (d: any) => ({ id: "daqos_1", ...d })
    svc.updateQuoteOrgSettings = async (d: any) => d
    svc.createQuotes = async (d: any) => { quoteRow = d; return { id: "daqt_new1", ...d } }
    svc.createQuoteVersions = async (d: any) => { versionRow = d; return { id: "daqtv_new1", ...d } }
    svc.createQuoteIdempotencies = async (d: any) => d

    await svc.createQuote(ORG,
      {
        vehicle_id: "daveh_01", title: "Bakım Teklifi",
        recipient_contact_id: "dact_ahmet1", recipient_name: "Ahmet",
        items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000 }],
      },
      actor("p_creator"), TX,
      { legal_name: "Deneme Tic. Ltd. Şti.", tax_identifier: "1234567890", phone: "0216 000 00 00", address: "Merkez Mah. No:1" },
      { plate: "34ABC123", vin: "WP0ZZZ99ZTS392124", make: "Volkswagen", model: "Golf", model_year: 2020, label: "34ABC123 — Volkswagen Golf" })

    expect(quoteRow.target_contact_id).toBe("dact_ahmet1")
    expect(quoteRow.target_name).toBe("Ahmet")
    expect(versionRow.target_contact_id).toBe("dact_ahmet1")
    expect(versionRow.vehicle_plate).toBe("34ABC123")
    expect(versionRow.vehicle_vin).toBe("WP0ZZZ99ZTS392124")
    expect(versionRow.vehicle_make).toBe("Volkswagen")
    expect(versionRow.vehicle_model).toBe("Golf")
    expect(versionRow.vehicle_model_year).toBe(2020)
    expect(versionRow.vehicle_label).toBe("34ABC123 — Volkswagen Golf")
  })

  test("update without vehicle change carries previous vehicle+company snapshot; change takes fresh snapshot", async () => {
    const svc = makeSvc()
    let versionRow: any = null
    svc.listQuotes = async () => [{
      id: "daqt_g01", organization_id: ORG, vehicle_id: "daveh_01", status: "approved", active_version: 1,
      title: "Eski", subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200, validity_business_days: 7,
      valid_until: new Date("2026-12-16T20:59:59.999Z"), draft_watermark_enabled: true, watermark_text: "TASLAK",
      target_contact_id: "dact_ahmet1", target_name: "Ahmet", recipient_contact_id: "dact_ahmet1", recipient_name: "Ahmet",
      notes: null, deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{
      version_number: 1, items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
      vehicle_plate: "34OLD001", vehicle_vin: "OLDVIN12345678901", vehicle_make: "Opel", vehicle_model: "Astra",
      vehicle_model_year: 2018, vehicle_label: "34OLD001 — Opel Astra",
      company_legal_name: "ESKİ UNVAN", company_tax_identifier: "1111111111", company_phone: "0312 000 00 00", company_address: "Eski Adres",
      deleted_at: null,
    }]
    svc.updateQuotes = async (d: any) => d
    svc.createQuoteVersions = async (d: any) => { versionRow = d; return d }

    // No vehicle change, no company snapshot argument (service-direct):
    // previous snapshot values carry over verbatim.
    await svc.updateQuoteVersion(ORG, "daqt_g01", { title: "Yeni", expected_version: 1 }, actor("p_editor"), TX)
    expect(versionRow.vehicle_plate).toBe("34OLD001")
    expect(versionRow.vehicle_vin).toBe("OLDVIN12345678901")
    expect(versionRow.company_legal_name).toBe("ESKİ UNVAN")
    expect(versionRow.target_contact_id).toBe("dact_ahmet1")

    // #779 G01 Denetçi A4: legacy pre-G01 version (all-null snapshot)
    // edited with the SAME vehicle must capture the verified snapshot
    // onto the new version instead of carrying nulls forever.
    svc.listQuoteVersions = async () => [{
      version_number: 1, items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
      vehicle_plate: null, vehicle_vin: null, vehicle_make: null, vehicle_model: null, vehicle_model_year: null, vehicle_label: null,
      company_legal_name: "ESKİ UNVAN", company_tax_identifier: "1111111111", company_phone: "0312 000 00 00", company_address: "Eski Adres",
      deleted_at: null,
    }]
    await svc.updateQuoteVersion(ORG, "daqt_g01",
      { title: "Legacy Edit", vehicle_id: "daveh_01", expected_version: 1 },
      actor("p_editor"), TX,
      { legal_name: "ESKİ UNVAN", tax_identifier: "1111111111", phone: "0312 000 00 00", address: "Eski Adres" },
      { plate: "34LEG001", vin: "LEGACYVIN12345678", make: "Opel", model: "Astra", model_year: 2019, label: "34LEG001 — Opel Astra" })
    expect(versionRow.vehicle_plate).toBe("34LEG001")
    expect(versionRow.vehicle_vin).toBe("LEGACYVIN12345678")
    expect(versionRow.vehicle_label).toBe("34LEG001 — Opel Astra")

    // Explicit vehicle change with a fresh snapshot + authoritative
    // company snapshot (route path): both replace, no stale fallback.
    await svc.updateQuoteVersion(ORG, "daqt_g01",
      { title: "Yeni 2", vehicle_id: "daveh_02", expected_version: 1 },
      actor("p_editor"), TX,
      { legal_name: "YENİ UNVAN", tax_identifier: null, phone: null, address: null },
      { plate: "34NEW002", vin: null, make: "Ford", model: "Focus", model_year: 2022, label: "34NEW002 — Ford Focus" })
    expect(versionRow.vehicle_plate).toBe("34NEW002")
    expect(versionRow.vehicle_vin).toBeNull()
    expect(versionRow.company_legal_name).toBe("YENİ UNVAN")
    expect(versionRow.company_phone).toBeNull()
  })
})

describe("#779 G03 company completeness gates", () => {
  test("missingQuoteCompanyFields reports field-level gaps", () => {
    expect(missingQuoteCompanyFields({})).toEqual(["legal_name", "tax_identifier", "phone", "address"])
    expect(missingQuoteCompanyFields({ legal_name: "X", tax_identifier: "1", phone: " ", address: "Y" })).toEqual(["phone"])
    expect(missingQuoteCompanyFields({
      legal_name: COMPLETE_COMPANY.company_legal_name,
      tax_identifier: COMPLETE_COMPANY.company_tax_identifier,
      phone: COMPLETE_COMPANY.company_phone,
      address: COMPLETE_COMPANY.company_address,
    })).toEqual([])
  })

  test("approve is blocked with field-level error when snapshot is incomplete", async () => {
    const svc = makeSvc()
    svc.listQuotes = async () => [{
      id: "daqt_g03", organization_id: ORG, vehicle_id: "daveh_01", status: "draft", active_version: 1,
      valid_until: new Date(Date.now() + 86400000), created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{
      version_number: 1, company_legal_name: "Deneme", company_tax_identifier: "1234567890",
      company_phone: null, company_address: null, deleted_at: null,
    }]
    svc.updateQuotes = async (d: any) => d
    await expect(
      svc.approveQuote(ORG, "daqt_g03", actor("p_approver"), TX, { expected_version: 1 })
    ).rejects.toThrow("QUOTE_COMPANY_INCOMPLETE:phone,address")
  })

  test("recordSend is blocked when active version snapshot is incomplete", async () => {
    const svc = makeSvc()
    let creates = 0
    svc.listQuotes = async () => [{
      id: "daqt_g03s", organization_id: ORG, vehicle_id: "daveh_01", status: "approved", active_version: 1,
      valid_until: new Date(Date.now() + 86400000), target_contact_id: "dact_ahmet1",
      created_by_person_id: "p_creator", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{
      version_number: 1, company_legal_name: "Deneme", company_tax_identifier: null,
      company_phone: "0216 000 00 00", company_address: "Adres", deleted_at: null,
    }]
    svc.createQuoteSends = async (d: any) => { creates++; return d }
    await expect(
      svc.recordSend(ORG, "daqt_g03s",
        { recipient_name: "Veli", recipient_channel: "manual", expected_version: 1 }, actor("p_sender"), TX)
    ).rejects.toThrow("QUOTE_COMPANY_INCOMPLETE:tax_identifier")
    expect(creates).toBe(0)
  })

  test("official export blocked on incomplete snapshot; draft export still renders with watermark", async () => {
    const svc = makeSvc()
    const versionRow = {
      version_number: 1, title: "Teklif", status: "approved",
      items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000, line_total_kurus: 1000 }],
      subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200,
      valid_until: new Date(Date.now() + 86400000), draft_watermark_enabled: true, watermark_text: "TASLAK",
      target_name: "Ahmet", recipient_name: "Ahmet", notes: null,
      company_legal_name: "Deneme", company_tax_identifier: "1234567890", company_phone: null, company_address: "Adres",
      vehicle_plate: "34ABC123", vehicle_vin: "WP0ZZZ99ZTS392124", vehicle_make: "Volkswagen", vehicle_model: "Golf",
      vehicle_model_year: 2020, vehicle_label: "34ABC123 — Volkswagen Golf",
      deleted_at: null,
    }
    svc.listQuotes = async () => [{
      id: "daqt_g03e", organization_id: ORG, quote_number: "TKL-2026-0001", title: "Teklif", status: "approved",
      currency: "TRY", active_version: 1, subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200,
      valid_until: new Date(Date.now() + 86400000), draft_watermark_enabled: true, watermark_text: "TASLAK",
      vehicle_id: "daveh_01", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [versionRow]
    await expect(svc.exportQuoteDocument(ORG, "daqt_g03e", "pdf", actor("p_owner"), TX))
      .rejects.toThrow("QUOTE_COMPANY_INCOMPLETE:phone")

    // Draft twin: incomplete company data tolerated, watermark kept,
    // missing fields skipped (no invented phone text).
    svc.listQuotes = async () => [{
      id: "daqt_g03e", organization_id: ORG, quote_number: "TKL-2026-0001", title: "Teklif", status: "draft",
      currency: "TRY", active_version: 1, subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200,
      valid_until: new Date(Date.now() + 86400000), draft_watermark_enabled: true, watermark_text: "TASLAK",
      vehicle_id: "daveh_01", deleted_at: null,
    }]
    const draft = await svc.exportQuoteDocument(ORG, "daqt_g03e", "pdf", actor("p_owner"), TX)
    const text = pdfTextOf(draft.buffer)
    expect(text).toContain("TASLAK")
    expect(text).not.toContain("Telefon:")
    expect(text).toContain("34ABC123")
    expect(text).toContain("WP0ZZZ99ZTS392124")
  })

  test("legacy version without vehicle snapshot renders no vehicle/VIN block (no live substitution)", async () => {
    const svc = makeSvc()
    svc.listQuotes = async () => [{
      id: "daqt_legacy", organization_id: ORG, quote_number: "TKL-2026-0002", title: "Eski", status: "approved",
      currency: "TRY", active_version: 1, subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200,
      valid_until: new Date(Date.now() + 86400000), draft_watermark_enabled: true, watermark_text: "TASLAK",
      vehicle_id: "daveh_deleted_or_changed", deleted_at: null,
    }]
    svc.listQuoteVersions = async () => [{
      version_number: 1, title: "Eski", status: "approved",
      items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000, line_total_kurus: 1000 }],
      subtotal_kurus: 1000, tax_kurus: 200, total_kurus: 1200,
      valid_until: new Date(Date.now() + 86400000), draft_watermark_enabled: true, watermark_text: "TASLAK",
      target_name: "Ahmet", notes: null, ...COMPLETE_COMPANY,
      vehicle_plate: null, vehicle_vin: null, vehicle_make: null, vehicle_model: null, vehicle_model_year: null, vehicle_label: null,
      deleted_at: null,
    }]
    const doc = await svc.exportQuoteDocument(ORG, "daqt_legacy", "pdf", actor("p_owner"), TX)
    const text = pdfTextOf(doc.buffer)
    expect(text).not.toContain("VIN:")
    expect(text).not.toContain("Belirtilmemiş")
  })
})

describe("#779 G01 renderer vehicle lines", () => {
  const baseRender: any = {
    quote_number: "TKL-2026-0100", title: "T", status: "draft", currency: "TRY", active_version: 1,
    subtotal_kurus: 100, tax_kurus: 20, total_kurus: 120, valid_until: "2026-12-20T00:00:00.000Z",
    draft_watermark_enabled: true, watermark_text: "TASLAK",
    items: [{ description: "K", quantity: 1, unit_price_kurus: 100, line_total_kurus: 100 }],
  }
  test("full VIN rendered; missing VIN shows Belirtilmemiş; no snapshot shows nothing", () => {
    expect(vehicleDocumentLines({ ...baseRender, vehicle_plate: "34ABC123", vehicle_vin: "WP0ZZZ99ZTS392124" }))
      .toEqual(["Araç: 34ABC123", "VIN: WP0ZZZ99ZTS392124"])
    expect(vehicleDocumentLines({ ...baseRender, vehicle_plate: "34ABC123", vehicle_vin: null }))
      .toEqual(["Araç: 34ABC123", "VIN: Belirtilmemiş"])
    expect(vehicleDocumentLines({ ...baseRender, vehicle_id: "daveh_x" })).toEqual([])
    expect(vehicleDocumentLines(baseRender)).toEqual([])
  })

  test("PDF and JPG both carry snapshot vehicle block", () => {
    const input = { ...baseRender, vehicle_label: "34ABC123 — Volkswagen Golf", vehicle_vin: "WP0ZZZ99ZTS392124", vehicle_make: "Volkswagen", vehicle_model: "Golf" }
    const pdf = pdfTextOf(renderQuotePdf(input))
    expect(pdf).toContain("WP0ZZZ99ZTS392124")
    const jpg = renderQuoteJpg(input)
    expect(jpg[0]).toBe(0xff); expect(jpg[1]).toBe(0xd8)
    const jpgLegacy = renderQuoteJpg({ ...baseRender, vehicle_id: "daveh_x" })
    expect(jpg.equals(jpgLegacy)).toBe(false)
  })
})

describe("#779 G04 cursor pagination", () => {
  test("send history paginates >100 with no loss or duplication, stable on equal timestamps", async () => {
    const svc = makeSvc()
    const base = Date.parse("2026-12-01T00:00:00.000Z")
    const all = Array.from({ length: 250 }, (_, i) => ({
      id: `daqs_${String(i).padStart(4, "0")}`,
      quote_id: "daqt_page", organization_id: ORG,
      // First 10 share one timestamp to exercise the id tie-breaker.
      sent_at: new Date(i < 10 ? base : base + i * 60000).toISOString(),
      recipient_name: `Alici ${i}`, deleted_at: null,
    }))
    svc.listQuoteSends = async (filter: any, cfg: any) => {
      // Category B1: emulate the DB keyset predicate (sent_at,id) > cursor.
      let rows = all
      if (Array.isArray(filter?.$or)) {
        const gt = filter.$or[0].sent_at.$gt
        const eq = filter.$or[1].sent_at
        const idGt = filter.$or[1].id.$gt
        rows = all.filter((r) => {
          const t = new Date(r.sent_at).getTime()
          return t > new Date(gt).getTime() || (t === new Date(eq).getTime() && r.id > idGt)
        })
      }
      const skip = cfg?.skip ?? 0
      return rows.slice(skip, skip + (cfg?.take ?? rows.length))
    }
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    while (true) {
      const page = await svc.listQuoteSendHistory(ORG, "daqt_page", { cursor, limit: 100 })
      seen.push(...page.sends.map((s: any) => s.id))
      pages++
      if (!page.has_more) break
      cursor = page.next_cursor
      expect(cursor).toBeTruthy()
      if (pages > 5) throw new Error("pagination runaway")
    }
    expect(pages).toBe(3)
    expect(seen).toHaveLength(250)
    expect(new Set(seen).size).toBe(250)
    expect(seen[0]).toBe("daqs_0000")
    expect(seen[249]).toBe("daqs_0249")
    expect(() => decodeQuoteCursor("not-a-cursor!!")).toThrow("QUOTE_CURSOR_INVALID")
    expect(decodeQuoteCursor(encodeQuoteCursor({ t: "2026-12-01T00:00:00.000Z", id: "daqs_0001" })))
      .toEqual({ t: "2026-12-01T00:00:00.000Z", id: "daqs_0001" })
  })

  test("contact history unions target+recipient into one card per quote with relation labels", async () => {
    const svc = makeSvc()
    const CONTACT = "dacnt_target1"
    const base = Date.parse("2026-11-01T00:00:00.000Z")
    const targetQuotes = Array.from({ length: 120 }, (_, i) => ({
      id: `daqt_t${String(i).padStart(3, "0")}`, organization_id: ORG, quote_number: `TKL-T-${i}`,
      title: `Hedef ${i}`, status: "draft", total_kurus: 100, currency: "TRY",
      target_contact_id: CONTACT, target_name: "Hedef Kişi",
      created_at: new Date(base + i * 60000).toISOString(), deleted_at: null,
    }))
    const bothQuote = {
      id: "daqt_both1", organization_id: ORG, quote_number: "TKL-BOTH", title: "İkili", status: "sent",
      total_kurus: 200, currency: "TRY", target_contact_id: CONTACT, target_name: "Hedef Kişi",
      created_at: new Date(base + 200 * 60000).toISOString(), deleted_at: null,
    }
    const recipientQuotes = [
      { id: "daqt_r0001", organization_id: ORG, quote_number: "TKL-R1", title: "Alıcı 1", status: "sent", total_kurus: 300, currency: "TRY", target_contact_id: "dacnt_other1", created_at: new Date(base + 201 * 60000).toISOString(), deleted_at: null },
      { id: "daqt_r0002", organization_id: ORG, quote_number: "TKL-R2", title: "Alıcı 2", status: "sent", total_kurus: 400, currency: "TRY", target_contact_id: "dacnt_other1", created_at: new Date(base + 199 * 60000).toISOString(), deleted_at: null },
    ]
    const allQuotes = [...targetQuotes, bothQuote, ...recipientQuotes]
    const contactSends = [
      { id: "daqs_b1", quote_id: "daqt_both1", organization_id: ORG, recipient_contact_id: CONTACT, recipient_name: "Hedef Kişi", recipient_channel: "manual", version_number: 1, sent_at: new Date(base + 300 * 60000).toISOString(), sent_by_person_id: "p_sender", deleted_at: null },
      { id: "daqs_b2", quote_id: "daqt_both1", organization_id: ORG, recipient_contact_id: CONTACT, recipient_name: "Hedef Kişi", recipient_channel: "email", version_number: 1, sent_at: new Date(base + 301 * 60000).toISOString(), sent_by_person_id: "p_sender", deleted_at: null },
      { id: "daqs_r1", quote_id: "daqt_r0001", organization_id: ORG, recipient_contact_id: CONTACT, recipient_name: "Veli", recipient_channel: "manual", version_number: 1, sent_at: new Date(base + 302 * 60000).toISOString(), sent_by_person_id: "p_sender", deleted_at: null },
      { id: "daqs_r2", quote_id: "daqt_r0002", organization_id: ORG, recipient_contact_id: CONTACT, recipient_name: "Veli", recipient_channel: "manual", version_number: 1, sent_at: new Date(base + 303 * 60000).toISOString(), sent_by_person_id: "p_sender", deleted_at: null },
    ]
    const paged = (rows: any[], cfg: any) => {
      const skip = cfg?.skip ?? 0
      return rows.slice(skip, skip + (cfg?.take ?? rows.length))
    }
    svc.listQuotes = async (filter: any, cfg: any) => {
      if (filter.target_contact_id) {
        return paged(targetQuotes.filter((q) => q.target_contact_id === filter.target_contact_id).concat(bothQuote.target_contact_id === filter.target_contact_id ? [bothQuote] : []).sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at))), cfg)
      }
      if (Array.isArray(filter.id)) return paged(allQuotes.filter((q) => filter.id.includes(q.id)), cfg)
      return paged(allQuotes, cfg)
    }
    svc.listQuoteSends = async (filter: any, cfg: any) => {
      let rows = contactSends
      if (filter.recipient_contact_id) rows = rows.filter((s) => s.recipient_contact_id === filter.recipient_contact_id)
      if (filter.quote_id) {
        const ids = Array.isArray(filter.quote_id) ? filter.quote_id : [filter.quote_id]
        rows = rows.filter((s) => ids.includes(s.quote_id))
      }
      return paged(rows, cfg)
    }
    // DA-QUOTE-REPAIR: history is DB-keyset paginated now; the stub
    // executor emulates QUOTE_CONTACT_HISTORY_PAGE_SQL/SENDS_SQL over
    // the same fixture (org scope + (created_at,id) DESC keyset +
    // target/recipient union + limit+1 has_more probe).
    svc.quoteHistoryPgExecute_ = async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM page")) {
        // Placeholder order (see service.ts): contact, org, contact,
        // contact, cursorT, cursorT, cursorId, limit+1, org.
        const [contactP, orgP, , , cursorT, , cursorId, lim] = params as any[]
        const recipientIds = new Set(contactSends.filter((s) => s.recipient_contact_id === contactP && s.organization_id === orgP).map((s) => s.quote_id))
        let rows = allQuotes
          .filter((q) => q.organization_id === orgP && !q.deleted_at && (q.target_contact_id === contactP || recipientIds.has(q.id)))
          .map((q) => ({ ...q, _is_recipient: recipientIds.has(q.id) }))
          .sort((a: any, b: any) => {
            const ta = String(a.created_at)
            const tb = String(b.created_at)
            if (ta !== tb) return ta < tb ? 1 : -1
            return String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0
          })
        if (cursorT != null) {
          rows = rows.filter((r: any) => {
            const t = String(r.created_at)
            return t < String(cursorT) || (t === String(cursorT) && String(r.id) < String(cursorId))
          })
        }
        return rows.slice(0, Number(lim))
      }
      if (sql.includes('"da_quote_send"')) {
        // Sends query now spreads page ids ([org, contact, ...ids], see
        // service.ts dynamic IN expansion).
        const [orgP, contactP, ...ids] = params as any[]
        return contactSends
          .filter((s) => s.organization_id === orgP && s.recipient_contact_id === contactP && ids.includes(s.quote_id) && !s.deleted_at)
          .sort((a: any, b: any) => String(a.sent_at).localeCompare(String(b.sent_at)) || String(a.id).localeCompare(String(b.id)))
      }
      return []
    }
    svc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }

    const seen = new Map<string, any>()
    let cursor: string | null = null
    let guard = 0
    while (true) {
      const page = await svc.listContactQuoteHistory(ORG, CONTACT, { cursor, limit: 100 })
      for (const q of page.quotes) {
        expect(seen.has(q.id)).toBe(false) // no duplicate cards across pages
        seen.set(q.id, q)
      }
      if (!page.has_more) break
      cursor = page.next_cursor
      if (++guard > 5) throw new Error("pagination runaway")
    }
    expect(seen.size).toBe(123) // 120 target-only + both + 2 recipient-only
    expect(seen.get("daqt_both1").relation).toBe("both")
    expect(seen.get("daqt_both1").sends).toHaveLength(2)
    expect(seen.get("daqt_r0001").relation).toBe("recipient")
    expect(seen.get("daqt_t000").relation).toBe("target")
    expect(seen.has("daqt_r0002")).toBe(true)

    const emptySvc = makeSvc()
    emptySvc.listQuotes = async () => []
    emptySvc.listQuoteSends = async () => []
    emptySvc.quoteHistoryPgExecute_ = async () => []
    emptySvc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    const empty = await emptySvc.listContactQuoteHistory(ORG, "dacnt_nobody1", {})
    expect(empty.quotes).toEqual([])
    expect(empty.has_more).toBe(false)
  })
})

describe("DA-QUOTE-REPAIR keyset-history executor adapters", () => {
  const CONTACT = "dacnt_history_target"
  const makePage = () => [{
    id: "daqt_history_adapter", organization_id: ORG, quote_number: "TKL-HISTORY-ADAPTER",
    status: "sent", valid_until: new Date("2000-01-01T00:00:00.000Z"),
    target_contact_id: null, target_name: null, created_at: "2026-12-17T10:00:00.000Z",
    deleted_at: null, _is_recipient: "t",
  }]
  const makeSend = () => [{
    id: "daqs_history_adapter", quote_id: "daqt_history_adapter", organization_id: ORG,
    recipient_contact_id: CONTACT, recipient_name: "Sentetik Alıcı", recipient_channel: "email",
    sent_at: "2026-12-17T11:00:00.000Z", deleted_at: null,
  }]
  const executeRows = async (sql: string) => sql.includes("FROM page") ? makePage() : sql.includes("da_quote_send") ? makeSend() : []

  it("uses the supplied transactionManager and preserves target/recipient relation plus page sends", async () => {
    const svc = makeSvc()
    const calls: Array<{ sql: string; params: unknown[] }> = []
    const context = { transactionManager: { execute: async (sql: string, params: unknown[]) => { calls.push({ sql, params }); return await executeRows(sql) } } } as any
    const result = await svc.listContactQuoteHistory(ORG, CONTACT, { limit: 10 }, context)
    expect(calls).toHaveLength(2)
    expect(calls[0].sql).toContain("WITH page AS")
    // The first cursor parameter is explicitly typed even when null; PG16
    // otherwise cannot infer the type of the standalone "? IS NULL" bind.
    expect(calls[0].sql).toContain("(?::timestamptz IS NULL OR")
    expect(calls[0].params).toEqual([CONTACT, ORG, CONTACT, CONTACT, null, null, null, 11, ORG])
    expect(calls[1].params).toEqual([ORG, CONTACT, "daqt_history_adapter"])
    expect(result.quotes).toHaveLength(1)
    expect(result.quotes[0].relation).toBe("recipient")
    expect(result.quotes[0].status).toBe("sent")
    expect(result.quotes[0].effective_status).toBe("expired")
    expect(result.quotes[0].sends).toEqual(makeSend())
    expect(result.has_more).toBe(false)
    expect(result.next_cursor).toBeNull()
  })

  it("contact-history keyset cursor preserves PostgreSQL microsecond precision", async () => {
    const svc = makeSvc()
    // The production method is decorated with @InjectTransactionManager;
    // provide the minimal repository transaction boundary that the
    // decorator expects before exercising the injected SQL adapter.
    svc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    const newer = "2026-12-17T10:00:00.123456Z"
    const older = "2026-12-17T10:00:00.123455Z"
    const pageRows = [
      { ...makePage()[0], id: "daqt_micro_newer", created_at: newer, _cursor_created_at: newer },
      { ...makePage()[0], id: "daqt_micro_older", created_at: older, _cursor_created_at: older },
    ]
    const calls: Array<{ sql: string; params: unknown[] }> = []
    svc.quoteHistoryPgExecute_ = async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM page")) {
        calls.push({ sql, params })
        return calls.length === 1 ? pageRows : [pageRows[1]]
      }
      const quoteId = String(params[2])
      const validSend = { ...makeSend()[0], id: `daqs_${quoteId}`, quote_id: quoteId }
      // Exercise both fail-closed filters: null rows and soft-deleted sends
      // are ignored, while the live send for the current page is retained.
      return [
        null,
        { ...validSend, id: `daqs_deleted_${quoteId}`, deleted_at: "2026-12-17T12:00:00.000Z" },
        validSend,
      ]
    }

    const first = await svc.listContactQuoteHistory(ORG, CONTACT, { limit: 1 })
    expect(first.quotes.map((q: any) => q.id)).toEqual(["daqt_micro_newer"])
    expect(first.quotes[0].sends).toEqual([
      expect.objectContaining({ quote_id: "daqt_micro_newer" }),
    ])
    expect(first.has_more).toBe(true)
    expect(calls[0].sql).toContain('"_cursor_created_at"')
    const second = await svc.listContactQuoteHistory(ORG, CONTACT, { cursor: first.next_cursor, limit: 1 })
    expect(calls[1].params[4]).toBe(newer)
    expect(calls[1].params[5]).toBe(newer)
    expect(second.quotes.map((q: any) => q.id)).toEqual(["daqt_micro_older"])
    expect(second.quotes[0].sends).toEqual([
      expect.objectContaining({ quote_id: "daqt_micro_older" }),
    ])
    expect(second.has_more).toBe(false)
  })

  it("__pg_connection__.raw is the second executor and unwraps .rows", async () => {
    const calls: string[] = []
    const executor = resolveQuoteHistoryExecutor_({}, { raw: async (sql: string) => { calls.push(sql); return { rows: await executeRows(sql) } } }, {})
    const page = await executor.execute("SELECT * FROM page", [])
    const sends = await executor.execute("SELECT * FROM da_quote_send", [])
    expect(calls).toHaveLength(2)
    expect(page).toEqual(makePage())
    expect(sends).toEqual(makeSend())
  })

  it("__pg_connection__.raw normalizes a result without rows to an empty array", async () => {
    const executor = resolveQuoteHistoryExecutor_({}, { raw: async () => undefined }, {})
    await expect(executor.execute("SELECT * FROM page", [])).resolves.toEqual([])
  })

  it("listContactQuoteHistory treats a non-array sends adapter result as no sends", async () => {
    const svc = makeSvc()
    svc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    let calls = 0
    svc.quoteHistoryPgExecute_ = async (sql: string) => {
      calls += 1
      return sql.includes("FROM page") ? makePage() : undefined
    }
    const result = await svc.listContactQuoteHistory(ORG, CONTACT, { limit: 10 }, undefined as any)
    expect(calls).toBe(2)
    expect(result.quotes).toHaveLength(1)
    expect(result.quotes[0].sends).toEqual([])
    expect(result.quotes[0].relation).toBe("recipient")
  })

  it("listContactQuoteHistory treats a non-array page adapter result as an empty page", async () => {
    const svc = makeSvc()
    svc.quoteHistoryPgExecute_ = async () => undefined
    svc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    const result = await svc.listContactQuoteHistory(ORG, CONTACT, { limit: 10 })
    expect(result.quotes).toEqual([])
    expect(result.has_more).toBe(false)
    expect(result.next_cursor).toBeNull()
  })

  it("uses the MikroORM EntityManager connection when the module connection is absent", async () => {
    const calls: string[] = []
    const baseRepository = { __em__: { getConnection: () => ({ execute: async (sql: string) => { calls.push(sql); return await executeRows(sql) } }) } }
    const executor = resolveQuoteHistoryExecutor_({}, undefined, baseRepository)
    const page = await executor.execute("SELECT * FROM page", [])
    const sends = await executor.execute("SELECT * FROM da_quote_send", [])
    expect(calls).toHaveLength(2)
    expect(page).toEqual(makePage())
    expect(sends).toEqual(makeSend())
  })

  it("uses the repository connection fallback when EntityManager connection is unavailable", async () => {
    const calls: string[] = []
    const baseRepository = { getConnection: () => ({ execute: async (sql: string) => { calls.push(sql); return await executeRows(sql) } }) }
    const executor = resolveQuoteHistoryExecutor_({}, undefined, baseRepository)
    const page = await executor.execute("SELECT * FROM page", [])
    const sends = await executor.execute("SELECT * FROM da_quote_send", [])
    expect(calls).toHaveLength(2)
    expect(page).toEqual(makePage())
    expect(sends).toEqual(makeSend())
  })

  it("fails closed when no transaction/module/repository executor exists", async () => {
    const executor = resolveQuoteHistoryExecutor_({}, undefined, {})
    await expect(executor.execute("SELECT 1", [])).rejects.toThrow("QUOTE_HISTORY_PG_UNAVAILABLE")
  })

})
describe("#779 G03/G04 route surfaces", () => {
  const prevEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
  const prevOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
  beforeAll(() => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "http://127.0.0.1:9000"
  })
  afterAll(() => {
    if (prevEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = prevEnabled
    if (prevOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
    else process.env.DOGRUADRES_PUBLIC_ORIGIN = prevOrigin
  })

  const makeRes = () => {
    const res: any = { statusCode: 0, body: null }
    res.setHeader = () => res
    res.status = (c: number) => { res.statusCode = c; return res }
    res.json = (b: any) => { if (!res.statusCode) res.statusCode = 200; res.body = b; return res }
    res.send = (b: any) => { res.body = b; return res }
    res.type = () => res
    return res
  }

  test("quote list route defaults to keyset cursor, preserves explicit offset clients, and rejects invalid cursors", async () => {
    const cursor = Buffer.from(JSON.stringify({
      t: "2026-12-25T12:00:00.000001Z",
      id: "daqt_cursor_01",
    }), "utf8").toString("base64url")
    const calls: any[] = []
    const pageConnections: any[] = []
    const pgPageConnection = { raw: async () => ({ rows: [] }) }
    const makeRequest = (query: Record<string, unknown>, listError?: any) => ({
      query: { organization: ORG, ...query },
      headers: { cookie: "da_session=tok_valid" },
      scope: {
        resolve: (name: string) => {
          if (name === "dogruadresAccess") {
            return {
              personalOrganizations: async () => ({
                organizations: [{ id: ORG, role: "owner" }],
              }),
            }
          }
          if (name === DOGRUADRES_QUOTE_MODULE) {
            return {
              listLiveQuotes: async (_org: string, _vehicle: string | null, options: any, pageConnection: any) => {
                calls.push(options)
                pageConnections.push(pageConnection)
                if (listError) throw listError
                return {
                  quotes: [], total: 0, limit: options.limit, offset: options.offset ?? 0,
                  has_more: false, next_cursor: null,
                }
              },
              getOrgSettings: async () => ({ default_validity_business_days: 7 }),
              listQuoteSendHistory: async () => ({ sends: [], has_more: false, next_cursor: null }),
            }
          }
          if (name === "__pg_connection__") return pgPageConnection
          return {}
        },
      },
    })
    const defaultRes = makeRes()
    await quoteGet(makeRequest({ limit: "50" }) as any, defaultRes)
    expect(defaultRes.statusCode).toBe(200)
    expect(calls[0]).toEqual({
      limit: 50, cursor: null, useCursor: true, targetContactId: null,
    })
    expect(pageConnections[0]).toBe(pgPageConnection)
    expect(typeof pageConnections[0]?.raw).toBe("function")
    expect(defaultRes.body.next_cursor).toBeNull()

    const cursorRes = makeRes()
    await quoteGet(makeRequest({ limit: "25", cursor }) as any, cursorRes)
    expect(cursorRes.statusCode).toBe(200)
    expect(calls[1]).toEqual({
      limit: 25, cursor, useCursor: true, targetContactId: null,
    })

    const legacyRes = makeRes()
    await quoteGet(makeRequest({ limit: "25", offset: "50" }) as any, legacyRes)
    expect(legacyRes.statusCode).toBe(200)
    expect(calls[2]).toEqual({ limit: 25, offset: 50, targetContactId: null })
    expect(pageConnections[2]).toBeUndefined()

    const beforeInvalid = calls.length
    const invalidRes = makeRes()
    await quoteGet(makeRequest({ cursor: "not-a-valid-base64url-cursor" }) as any, invalidRes)
    expect(invalidRes.statusCode).toBe(400)
    expect(calls).toHaveLength(beforeInvalid)

    // The request-boundary guard must reject non-string/oversized cursors
    // before the cursor decoder or service is invoked.
    const oversizedRes = makeRes()
    await quoteGet(makeRequest({ cursor: "x".repeat(513) }) as any, oversizedRes)
    expect(oversizedRes.statusCode).toBe(400)
    expect(calls).toHaveLength(beforeInvalid)

    // A cursor can pass the route's structural check but fail in the service
    // adapter. Preserve 400 for a malformed cursor and 503 for unavailable PG.
    const serviceInvalidRes = makeRes()
    await quoteGet(
      makeRequest({ cursor }, new Error("QUOTE_CURSOR_INVALID")) as any,
      serviceInvalidRes
    )
    expect(serviceInvalidRes.statusCode).toBe(400)

    const pgUnavailableRes = makeRes()
    await quoteGet(
      makeRequest({ cursor }, new Error("QUOTE_HISTORY_PG_UNAVAILABLE")) as any,
      pgUnavailableRes
    )
    expect(pgUnavailableRes.statusCode).toBe(503)

    // Unexpected service failures are not masked as pagination errors.
    await expect(
      quoteGet(makeRequest({ cursor }, new Error("unexpected quote query failure")) as any, makeRes())
    ).rejects.toThrow("unexpected quote query failure")

    // A driver may reject with a non-Error value. Optional message access must
    // stay safe, and the route must propagate rather than mask that failure.
    const noMessageError = Object.create(null)
    await expect(
      quoteGet(makeRequest({ cursor }, noMessageError) as any, makeRes())
    ).rejects.toBe(noMessageError)
  })

  test("contact detail: quote history failure surfaces 502 instead of empty history; success maps relations without person ids", async () => {
    const detailReq = (quoteSvc: any) => ({
      params: { id: "dacnt_01" },
      query: { organization: ORG },
      headers: { cookie: "da_session=tok_valid" },
      scope: {
        resolve: (name: string) => {
          if (name === "dogruadresAccess") return {
            // REH-042 (#770): sender names require the protected-Owner flag.
            personalAuthorizedRehberDecision: async () => ({ organization_id: ORG, person_id: "p1", is_protected_owner: true }),
          }
          if (name === DOGRUADRES_REHBER_MODULE) return {
            getLiveContact: async () => ({ id: "dacnt_01", organization_id: ORG, display_name: "Ahmet", contact_type: "customer", status: "active" }),
          }
          if (name === DOGRUADRES_VEHICLE_MODULE) return { listVehicleContactLinks: async () => [] }
          if (name === DOGRUADRES_QUOTE_MODULE) return quoteSvc
          if (name === "__pg_connection__") return { raw: async () => ({ rows: [{ person_id: "p_sender", display_name: "Gönderen Adı" }] }) }
          return {}
        },
      },
    })

    const failingRes = makeRes()
    await contactDetailGet(detailReq({
      listContactQuoteHistory: async () => { throw new Error("store unavailable") },
    }) as any, failingRes)
    expect(failingRes.statusCode).toBe(502)
    expect(failingRes.body.code).toBe("QUOTE_HISTORY_UNAVAILABLE")
    expect(failingRes.body.quote_history).toBeUndefined()

    const okRes = makeRes()
    await contactDetailGet(detailReq({
      listContactQuoteHistory: async () => ({
        quotes: [{
          id: "daqt_both1", quote_number: "TKL-BOTH", title: "İkili", status: "sent", effective_status: "expired", total_kurus: 200, currency: "TRY",
          target_contact_id: "dacnt_01", target_name: "Ahmet", relation: "both",
          sends: [{ version_number: 1, recipient_name: "Ahmet", recipient_channel: "manual", sent_at: "2026-12-01T10:00:00Z", sent_by_person_id: "p_sender" }],
          created_at: "2026-12-01T09:00:00Z", sent_at: "2026-12-01T10:00:00Z",
        }],
        next_cursor: null, has_more: false,
      }),
    }) as any, okRes)
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body.quote_history[0].relation).toBe("both")
    expect(okRes.body.quote_history[0].status).toBe("expired")
    expect(okRes.body.quote_history[0].sends[0].recipient_name).toBe("Ahmet")
    expect(okRes.body.quote_history[0].sends[0].sent_by_display_name).toBe("Gönderen Adı")
    expect(JSON.stringify(okRes.body)).not.toContain("p_sender")

    // REH-042: a non-protected-owner contacts.read caller receives only
    // the generic label; the sender directory is never queried for them.
    const nonOwnerRes = makeRes()
    const nonOwnerReq = {
      params: { id: "dacnt_01" },
      query: { organization: ORG },
      headers: { cookie: "da_session=tok_valid" },
      scope: {
        resolve: (name: string) => {
          if (name === "dogruadresAccess") return {
            personalAuthorizedRehberDecision: async () => ({ organization_id: ORG, person_id: "p2", is_protected_owner: false }),
          }
          if (name === DOGRUADRES_REHBER_MODULE) return {
            getLiveContact: async () => ({ id: "dacnt_01", organization_id: ORG, display_name: "Ahmet", contact_type: "customer", status: "active" }),
          }
          if (name === DOGRUADRES_VEHICLE_MODULE) return { listVehicleContactLinks: async () => [] }
          if (name === DOGRUADRES_QUOTE_MODULE) return {
            listContactQuoteHistory: async () => ({
              quotes: [{
                id: "daqt_both1", quote_number: "TKL-BOTH", title: "İkili", status: "sent", total_kurus: 200, currency: "TRY",
                target_contact_id: "dacnt_01", target_name: "Ahmet", relation: "both",
                sends: [{ version_number: 1, recipient_name: "Ahmet", recipient_channel: "manual", sent_at: "2026-12-01T10:00:00Z", sent_by_person_id: "p_sender" }],
                created_at: "2026-12-01T09:00:00Z", sent_at: "2026-12-01T10:00:00Z",
              }],
              next_cursor: null, has_more: false,
            }),
          }
          if (name === "__pg_connection__") return { raw: async () => { throw new Error("must not be queried for non-owner") } }
          return {}
        },
      },
    }
    await contactDetailGet(nonOwnerReq as any, nonOwnerRes)
    expect(nonOwnerRes.statusCode).toBe(200)
    expect(nonOwnerRes.body.quote_history[0].sends[0].sent_by_display_name).toBe("Yetkili Gönderici")
  })

  test("profile route: owner PATCH succeeds, invalid tax rejected before service, access denied maps to 403", async () => {
    const csrfToken = "a".repeat(43)
    const makeReq = (accessStub: any, body: any) => ({
      query: { organization: ORG },
      body,
      headers: { cookie: "da_session=tok_valid", "x-csrf-token": csrfToken, origin: "http://127.0.0.1:9000" },
      scope: { resolve: () => accessStub },
    })
    const baseAccess = {
      personalSession: async () => ({ csrf_hash: digest(csrfToken) }),
      personalUpdateOrganizationProfile: async () => ({
        organization_id: ORG, legal_name: "Deneme Tic. Ltd. Şti.", tax_identifier: "1234567890",
        phone: "0216 000 00 00", address: "Merkez Mah. No:1", missing_fields: [], role: "owner",
      }),
      personalOrganizationProfile: async () => ({
        organization_id: ORG, legal_name: null, tax_identifier: null, phone: null, address: null,
        missing_fields: ["legal_name", "tax_identifier", "phone", "address"], role: "admin",
      }),
    }

    const okRes = makeRes()
    await profilePatch(makeReq(baseAccess, { legal_name: "Deneme Tic. Ltd. Şti.", tax_identifier: "1234567890" }) as any, okRes)
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body.profile.missing_fields).toEqual([])

    const badRes = makeRes()
    await profilePatch(makeReq(baseAccess, { tax_identifier: "123" }) as any, badRes)
    expect(badRes.statusCode).toBe(400)

    const deniedRes = makeRes()
    await profilePatch(makeReq({
      ...baseAccess,
      personalUpdateOrganizationProfile: async () => { throw new Error("Access denied") },
    }, { company_phone: "0216 000 00 00" }) as any, deniedRes)
    expect(deniedRes.statusCode).toBe(403)

    const getRes = makeRes()
    await profileGet(makeReq(baseAccess, {}) as any, getRes)
    expect(getRes.statusCode).toBe(200)
    expect(getRes.body.profile.missing_fields).toContain("address")
  })

  test("export route: company-incomplete official render maps to 409 with missing fields and passes no vehicle label", async () => {
    let capturedOptions: any = null
    const req: any = {
      query: { organization: ORG, quote_id: "daqt_g03e", format: "pdf" },
      headers: { cookie: "da_session=tok_valid" },
      scope: {
        resolve: (name: string) => {
          if (name === "dogruadresAccess") return {
            personalOrganizations: async () => ({
              organizations: [{ id: ORG, role: "owner" }], actor_type: "customer", actor_id: "c1", person_id: "p1",
            }),
          }
          if (name === DOGRUADRES_QUOTE_MODULE) return {
            exportQuoteDocument: async (_o: string, _q: string, _f: string, _a: any, _c: any, options: any) => {
              capturedOptions = options
              throw new Error("QUOTE_COMPANY_INCOMPLETE:phone,address")
            },
          }
          return {}
        },
      },
    }
    const res = makeRes()
    await exportGet(req, res)
    expect(res.statusCode).toBe(409)
    expect(res.body.missing_fields).toEqual(["phone", "address"])
    expect(res.body.code).toBe("QUOTE_COMPANY_INCOMPLETE")
    expect(capturedOptions.vehicleLabel).toBeUndefined()
  })
})

describe("DA-QUOTE-REPAIR clone route contract", () => {
  const previousIdentity = process.env.DOGRUADRES_IDENTITY_ENABLED
  const previousOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
  const csrfToken = "c".repeat(43)
  const makeResponse = () => {
    const res: any = { statusCode: 0, body: null, headers: {} }
    res.setHeader = (name: string, value: string) => { res.headers[name] = value; return res }
    res.status = (status: number) => { res.statusCode = status; return res }
    res.json = (body: any) => { res.body = body; return res }
    return res
  }
  const makeRequest = (quoteSvc: any, vehicleSvc?: any) => {
    const accessSvc = {
      personalSession: async () => ({ csrf_hash: digest(csrfToken) }),
      personalOrganizations: async () => ({
        organizations: [{ id: ORG, role: "owner" }], actor_type: "customer", actor_id: "c_owner", person_id: "p_owner",
      }),
    }
    return {
      method: "POST",
      query: { organization: ORG },
      body: { action: "clone", source_quote_id: "daqt_source" },
      headers: { cookie: "da_session=tok_valid", "x-csrf-token": csrfToken, origin: "http://127.0.0.1:9000" },
      scope: {
        resolve: (name: string) => {
          if (name === "dogruadresAccess") return accessSvc
          if (name === DOGRUADRES_QUOTE_MODULE) return quoteSvc
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "__pg_connection__") return { raw: async () => ({ rows: [] }) }
          return {}
        },
      },
    }
  }
  beforeAll(() => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "http://127.0.0.1:9000"
  })
  afterAll(() => {
    if (previousIdentity === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = previousIdentity
    if (previousOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
    else process.env.DOGRUADRES_PUBLIC_ORIGIN = previousOrigin
  })

  test("rejects an unknown legacy target without a vehicle before clone/target resolution", async () => {
    const quoteSvc = {
      listQuotes: jest.fn().mockResolvedValue([{
        id: "daqt_source", organization_id: ORG, vehicle_id: null, target_legacy_unknown: true,
        target_contact_id: null, recipient_contact_id: "dacnt_legacy", deleted_at: null,
      }]),
      cloneQuote: jest.fn(),
    }
    const res = makeResponse()
    await quotePost(makeRequest(quoteSvc) as any, res as any)
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ message: "Geçersiz teklif verisi" })
    expect(res.headers["Cache-Control"]).toBe("no-store")
    expect(quoteSvc.cloneQuote).not.toHaveBeenCalled()
  })

  test("does not use legacy recipient as clone target when a vehicle proves the source context", async () => {
    const vehicle = { id: "daveh_vehicle", organization_id: ORG, plate: "34ABC123", make: "Test", model: "Model", deleted_at: null }
    const quoteSvc = {
      listQuotes: jest.fn().mockResolvedValue([{
        id: "daqt_source", organization_id: ORG, vehicle_id: vehicle.id, target_legacy_unknown: true,
        target_contact_id: null, recipient_contact_id: "dacnt_legacy", deleted_at: null,
      }]),
      cloneQuote: jest.fn().mockResolvedValue({ id: "daqt_clone", quote_number: "TKL-CLONE", created_by_person_id: "p_owner" }),
    }
    const vehicleSvc = { listVehicles: jest.fn().mockResolvedValue([vehicle]) }
    const res = makeResponse()
    await quotePost(makeRequest(quoteSvc, vehicleSvc) as any, res as any)
    expect(vehicleSvc.listVehicles).toHaveBeenCalledWith({ id: vehicle.id, organization_id: ORG }, { take: 2 })
    expect(quoteSvc.cloneQuote).toHaveBeenCalledWith(ORG, "daqt_source", expect.any(Function), {}, expect.objectContaining({ companySnapshot: expect.any(Object) }))
    expect(res.statusCode).toBe(201)
    expect(res.body.quote.id).toBe("daqt_clone")
  })
  test("clone route retains a proven target for an established quote", async () => {
    const csrfToken = "k".repeat(43)
    const source = {
      id: "daqt_proven_clone", organization_id: ORG, vehicle_id: null, target_legacy_unknown: false,
      target_contact_id: "dacnt_proven", target_name: "Kanıtlı Kişi", recipient_contact_id: "dacnt_proven", deleted_at: null,
    }
    const quoteSvc = {
      listQuotes: jest.fn().mockResolvedValue([source]),
      cloneQuote: jest.fn().mockResolvedValue({ id: "daqt_proven_clone_result", quote_number: "TKL-PROVEN-CLONE", created_by_person_id: "p_owner" }),
    }
    const accessSvc = {
      personalSession: async () => ({ csrf_hash: digest(csrfToken) }),
      personalOrganizations: async () => ({ organizations: [{ id: ORG, role: "owner" }], actor_type: "customer", actor_id: "c_owner", person_id: "p_owner" }),
    }
    const rehberSvc = { listOrgContacts: jest.fn().mockResolvedValue([{ id: "dacnt_proven", organization_id: ORG, status: "active" }]) }
    const req: any = {
      method: "POST", query: { organization: ORG }, body: { action: "clone", source_quote_id: source.id },
      headers: { cookie: "da_session=tok_valid", "x-csrf-token": csrfToken, origin: "http://127.0.0.1:9000" },
      scope: { resolve: (name: string) => {
        if (name === "dogruadresAccess") return accessSvc
        if (name === DOGRUADRES_QUOTE_MODULE) return quoteSvc
        if (name === DOGRUADRES_REHBER_MODULE) return rehberSvc
        if (name === "__pg_connection__") return { raw: async () => ({ rows: [] }) }
        return {}
      } },
    }
    const res = makeResponse()
    await quotePost(req, res)
    expect(rehberSvc.listOrgContacts).toHaveBeenCalledWith({ id: "dacnt_proven", organization_id: ORG, deleted_at: null })
    expect(quoteSvc.cloneQuote).toHaveBeenCalledTimes(1)
    expect(res.statusCode).toBe(201)
  })

  test("PATCH does not fall back to the last recipient when an existing legacy target is unknown", async () => {
    const csrfToken = "m".repeat(43)
    const existing = {
      id: "daqt_unknown_patch", organization_id: ORG, vehicle_id: null, target_legacy_unknown: true,
      target_contact_id: null, target_name: null, recipient_contact_id: "dacnt_last_sender", recipient_name: "Son Alıcı", deleted_at: null,
    }
    const quoteSvc = {
      listQuotes: jest.fn().mockResolvedValue([existing]),
      updateQuoteVersion: jest.fn().mockResolvedValue({ id: existing.id, title: "Güncellendi", created_by_person_id: "p_owner" }),
    }
    const accessSvc = {
      personalSession: async () => ({ csrf_hash: digest(csrfToken) }),
      personalOrganizations: async () => ({ organizations: [{ id: ORG, role: "owner" }], actor_type: "customer", actor_id: "c_owner", person_id: "p_owner" }),
    }
    const rehberSvc = { listOrgContacts: jest.fn() }
    const req: any = {
      query: { organization: ORG, quote_id: existing.id }, body: { title: "Güncellendi" },
      headers: { cookie: "da_session=tok_valid", "x-csrf-token": csrfToken, origin: "http://127.0.0.1:9000" },
      scope: { resolve: (name: string) => {
        if (name === "dogruadresAccess") return accessSvc
        if (name === DOGRUADRES_QUOTE_MODULE) return quoteSvc
        if (name === DOGRUADRES_REHBER_MODULE) return rehberSvc
        if (name === "__pg_connection__") return { raw: async () => ({ rows: [] }) }
        return {}
      } },
    }
    const res = makeResponse()
    await quotePatch(req, res)
    expect(quoteSvc.updateQuoteVersion).toHaveBeenCalledWith(ORG, existing.id, { title: "Güncellendi" }, expect.any(Function), {}, expect.any(Object), undefined)
    expect(rehberSvc.listOrgContacts).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(200)
  })
})
