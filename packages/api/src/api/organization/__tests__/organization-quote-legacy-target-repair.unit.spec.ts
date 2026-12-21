/**
 * #779 DA-QUOTE-REPAIR-AND-CLOSURE-01 — legacy target repair acceptance.
 *
 * Pure-service/stub level proof that an unknown legacy target is never
 * silently converted into a proven one:
 * - recordSend must not satisfy QUOTE_TARGET_REQUIRED from a legacy
 *   recipient when the quote is flagged unknown and carries no vehicle
 *   and no explicit send recipient.
 * - recordSend to a different person never rewrites target on the
 *   quote or the version (send row only).
 * - updateQuoteVersion without an explicit target keeps
 *   target_legacy_unknown=true and stores NULL target_* on the new
 *   version (free-text recipient_name alone does not settle it).
 * - updateQuoteVersion WITH an explicitly chosen target clears the
 *   flag and stores the chosen pair on quote + version.
 * - cloneQuote of an unknown-target quote without a vehicle is
 *   rejected (QUOTE_TARGET_REQUIRED) instead of inheriting the last
 *   send recipient; with a vehicle it clones with NULL target.
 * - approveQuote preserves target_legacy_unknown (never clears it).
 * - exportQuoteDocument (PDF + JPG) never prints the legacy recipient
 *   name for unknown rows; historical versions keep their proven
 *   target; a proven active target still prints.
 */
import QuoteModuleService, {
  trustedQuoteTarget_,
  trustedVersionTarget_,
  quoteHasUnknownLegacyTarget_,
} from "../../../modules/dogruadres-quote/service"
import { renderQuotePdf, renderQuoteJpg, pdfHexToText } from "../../../modules/dogruadres-quote/document-renderer"

const ORG = "daorg_legacy01"
const COMPLETE_COMPANY = {
  company_legal_name: "Deneme Tic. Ltd. Şti.",
  company_tax_identifier: "1234567890",
  company_phone: "0216 000 00 00",
  company_address: "Merkez Mah. No:1",
}
const TX = { transactionManager: { execute: async () => [] } } as any
const actor =
  (personId: string, role: "owner" | "admin" | "member" = "owner") =>
  async () => ({
    organizationId: ORG,
    personId,
    actorType: "customer" as const,
    actorId: `c_${personId}`,
    role,
  })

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

const UNKNOWN_QUOTE = {
  id: "daqt_legacy_unknown",
  organization_id: ORG,
  vehicle_id: null,
  status: "approved",
  active_version: 1,
  title: "Eski Teklif",
  subtotal_kurus: 1000,
  tax_kurus: 200,
  total_kurus: 1200,
  validity_business_days: 7,
  valid_until: new Date(Date.now() + 86400000),
  draft_watermark_enabled: true,
  watermark_text: "TASLAK",
  target_contact_id: null,
  target_name: null,
  target_legacy_unknown: true,
  recipient_contact_id: "dact_veli_last",
  recipient_name: "Veli Son Alıcı",
  notes: null,
  created_by_person_id: "p_creator",
  deleted_at: null,
}

describe("DA-QUOTE-REPAIR legacy unknown target helpers", () => {
  test("trustedQuoteTarget_ returns nulls for unknown rows and the pair for proven rows", () => {
    expect(trustedQuoteTarget_(UNKNOWN_QUOTE)).toEqual({ contactId: null, name: null })
    expect(trustedQuoteTarget_({ ...UNKNOWN_QUOTE, target_legacy_unknown: false, target_contact_id: "dact_ahmet1", target_name: "Ahmet" })).toEqual({
      contactId: "dact_ahmet1",
      name: "Ahmet",
    })
    expect(quoteHasUnknownLegacyTarget_(UNKNOWN_QUOTE)).toBe(true)
    expect(quoteHasUnknownLegacyTarget_({ target_legacy_unknown: false })).toBe(false)
  })

  test("trustedVersionTarget_ never promotes a version's recipient mirror", () => {
    const unproven = { target_contact_id: null, target_name: null, recipient_contact_id: "dact_veli_last", recipient_name: "Veli Son Alıcı" }
    expect(trustedVersionTarget_(unproven, UNKNOWN_QUOTE)).toEqual({ contactId: null, name: null })
    // A later explicit target on the parent quote cannot retroactively
    // prove the historical version's mutable recipient mirror.
    expect(trustedVersionTarget_(unproven, { ...UNKNOWN_QUOTE, target_legacy_unknown: false, target_contact_id: "dactsecildi1" }))
      .toEqual({ contactId: null, name: null })
    const proven = { target_contact_id: "dact_ahmet1", target_name: "Ahmet", recipient_contact_id: "dact_veli_last", recipient_name: "Veli Son Alıcı" }
    expect(trustedVersionTarget_(proven, UNKNOWN_QUOTE)).toEqual({ contactId: "dact_ahmet1", name: "Ahmet" })
    expect(trustedVersionTarget_({ target_contact_id: null, target_name: null, recipient_contact_id: null, recipient_name: null }))
      .toEqual({ contactId: null, name: null })
  })
})

describe("DA-QUOTE-REPAIR recordSend with unknown target", () => {
  test("name-only send on a vehicle-less unknown quote is rejected (no recipient fallback)", async () => {
    const svc = makeSvc()
    let creates = 0
    svc.listQuotes = async () => [UNKNOWN_QUOTE]
    svc.listQuoteVersions = async () => [{ id: "daqtv_1", version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async () => []
    svc.createQuoteSends = async (d: any) => {
      creates++
      return d
    }
    svc.updateQuotes = async (d: any) => d
    await expect(
      svc.recordSend(
        ORG,
        "daqt_legacy_unknown",
        { recipient_name: "Baska Kisi", recipient_channel: "manual", expected_version: 1 },
        actor("p_sender"),
        TX
      )
    ).rejects.toThrow("QUOTE_TARGET_REQUIRED")
    expect(creates).toBe(0)
  })

  test("send to another contact succeeds on unknown quote; target fields stay absent from writes", async () => {
    const svc = makeSvc()
    const sentRows: any[] = []
    let quoteUpdate: any = null
    let versionPatch: any = null
    svc.listQuotes = async () => [UNKNOWN_QUOTE]
    svc.listQuoteVersions = async () => [{ id: "daqtv_1", version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.listQuoteSends = async () => []
    svc.createQuoteSends = async (d: any) => {
      sentRows.push(d)
      return d
    }
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    svc.updateQuoteVersions = async (d: any) => {
      versionPatch = d
      return d
    }
    await svc.recordSend(
      ORG,
      "daqt_legacy_unknown",
      { recipient_name: "Yeni Kisi", recipient_contact_id: "dact_yeni01", recipient_channel: "email", expected_version: 1 },
      actor("p_sender"),
      TX
    )
    expect(sentRows).toHaveLength(1)
    expect(sentRows[0].recipient_contact_id).toBe("dact_yeni01")
    expect(quoteUpdate.target_contact_id).toBeUndefined()
    expect(quoteUpdate.target_name).toBeUndefined()
    expect(quoteUpdate.target_legacy_unknown).toBeUndefined()
    expect(quoteUpdate.recipient_contact_id).toBeUndefined()
    expect(versionPatch.target_contact_id).toBeUndefined()
    expect(versionPatch.recipient_contact_id).toBeUndefined()
  })
})

describe("DA-QUOTE-REPAIR updateQuoteVersion with unknown target", () => {
  const baseVersions = () => [
    {
      version_number: 1,
      items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
      vehicle_plate: null,
      vehicle_vin: null,
      vehicle_make: null,
      vehicle_model: null,
      vehicle_model_year: null,
      vehicle_label: null,
      company_legal_name: "ESKİ UNVAN",
      company_tax_identifier: "1111111111",
      company_phone: "0312 000 00 00",
      company_address: "Eski Adres",
      target_contact_id: null,
      target_name: null,
      recipient_contact_id: "dact_veli_last",
      recipient_name: "Veli Son Alıcı",
      deleted_at: null,
    },
  ]

  test("edit without explicit target keeps unknown=true and NULL targets (name-only edit does not settle)", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    let versionRow: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, vehicle_id: "daveh_01" }]
    svc.listQuoteVersions = async () => baseVersions()
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    svc.createQuoteVersions = async (d: any) => {
      versionRow = d
      return d
    }
    await svc.updateQuoteVersion(
      ORG,
      "daqt_legacy_unknown",
      { title: "Düzenlendi", recipient_name: "Serbest Metin", expected_version: 1 },
      actor("p_editor"),
      TX
    )
    expect(quoteUpdate.target_contact_id).toBeNull()
    expect(quoteUpdate.target_name).toBe("Serbest Metin")
    expect(quoteUpdate.target_legacy_unknown).toBe(true)
    expect(versionRow.target_contact_id).toBeNull()
    expect(versionRow.target_name).toBe("Serbest Metin")
  })

  test("edit WITH explicit target clears unknown and stores the chosen pair", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    let versionRow: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, vehicle_id: "daveh_01" }]
    svc.listQuoteVersions = async () => baseVersions()
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    svc.createQuoteVersions = async (d: any) => {
      versionRow = d
      return d
    }
    await svc.updateQuoteVersion(
      ORG,
      "daqt_legacy_unknown",
      { title: "Hedef Belirlendi", target_contact_id: "dactsecildi1", recipient_name: "Seçilen Kişi", expected_version: 1 },
      actor("p_editor"),
      TX
    )
    expect(quoteUpdate.target_contact_id).toBe("dactsecildi1")
    expect(quoteUpdate.target_name).toBe("Seçilen Kişi")
    expect(quoteUpdate.target_legacy_unknown).toBe(false)
    expect(versionRow.target_contact_id).toBe("dactsecildi1")
    expect(versionRow.target_name).toBe("Seçilen Kişi")
  })

  test("null contact does not clear legacy uncertainty on a vehicle quote", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    let versionRow: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, vehicle_id: "daveh_01" }]
    svc.listQuoteVersions = async () => baseVersions()
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    svc.createQuoteVersions = async (d: any) => {
      versionRow = d
      return d
    }
    await svc.updateQuoteVersion(
      ORG,
      "daqt_legacy_unknown",
      { title: "Kişi hedefini temizle", target_contact_id: null, expected_version: 1 },
      actor("p_editor"),
      TX
    )
    expect(quoteUpdate.target_contact_id).toBeNull()
    expect(quoteUpdate.target_legacy_unknown).toBe(true)
    expect(versionRow.target_contact_id).toBeNull()
    expect(versionRow.target_name).toBeNull()
  })
})

describe("DA-QUOTE-REPAIR cloneQuote with unknown target", () => {
  test("vehicle-less unknown source is rejected instead of inheriting the last recipient", async () => {
    const svc = makeSvc()
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE }]
    svc.listQuoteVersions = async () => [
      {
        version_number: 1,
        items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
        deleted_at: null,
      },
    ]
    svc.createQuotes = async () => {
      throw new Error("create must not be reached")
    }
    await expect(svc.cloneQuote(ORG, "daqt_legacy_unknown", actor("p_cloner"), TX)).rejects.toThrow("QUOTE_TARGET_REQUIRED")
  })

  test("vehicle-carrying unknown source clones with NULL target pair (never the last recipient)", async () => {
    const svc = makeSvc()
    let quoteRow: any = null
    let versionRow: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, vehicle_id: "daveh_01" }]
    svc.listQuoteVersions = async () => [
      {
        version_number: 1,
        items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000 }],
        vehicle_plate: "34LEG001",
        vehicle_vin: "LEGACYVIN12345678",
        vehicle_make: "Opel",
        vehicle_model: "Astra",
        vehicle_model_year: 2019,
        vehicle_label: "34LEG001 — Opel Astra",
        target_contact_id: null,
        target_name: null,
        recipient_contact_id: "dact_veli_last",
        recipient_name: "Veli Son Alıcı",
        deleted_at: null,
      },
    ]
    svc.listQuoteOrgSettings = async () => []
    svc.createQuoteOrgSettings = async (d: any) => ({ id: "daqos_1", ...d })
    svc.updateQuoteOrgSettings = async (d: any) => d
    svc.createQuotes = async (d: any) => {
      quoteRow = d
      return { id: "daqt_clone1", ...d }
    }
    svc.createQuoteVersions = async (d: any) => {
      versionRow = d
      return { id: "daqtv_clone1", ...d }
    }
    svc.createQuoteIdempotencies = async (d: any) => d
    svc.updateQuotes = async (d: any) => d
    const sourceTargetFails = quoteHasUnknownLegacyTarget_(UNKNOWN_QUOTE)
    expect(sourceTargetFails).toBe(true)
    await svc.cloneQuote(ORG, "daqt_legacy_unknown", actor("p_cloner"), TX)
    expect(quoteRow.target_contact_id).toBeNull()
    expect(quoteRow.target_name).toBeNull()
    expect(versionRow.target_contact_id).toBeNull()
    expect(versionRow.vehicle_plate).toBe("34LEG001")
  })
})

describe("DA-QUOTE-REPAIR approve + export with unknown target", () => {
  test("approveQuote preserves target_legacy_unknown=true", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, status: "draft" }]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    await svc.approveQuote(ORG, "daqt_legacy_unknown", actor("p_approver"), TX, { expected_version: 1 })
    expect(quoteUpdate.target_legacy_unknown).toBe(true)
    expect(quoteUpdate.status).toBe("approved")
  })

  test("approveQuote with known target keeps target_legacy_unknown=false", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    svc.listQuotes = async () => [{ ...UNKNOWN_QUOTE, status: "draft", target_legacy_unknown: false }]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    await svc.approveQuote(ORG, "daqt_legacy_unknown", actor("p_approver"), TX, { expected_version: 1 })
    expect(quoteUpdate.target_legacy_unknown).toBe(false)
    expect(quoteUpdate.status).toBe("approved")
  })

  test("approveQuote without target_legacy_unknown defaults to false", async () => {
    const svc = makeSvc()
    let quoteUpdate: any = null
    const { target_legacy_unknown: _, ...quoteWithoutFlag } = { ...UNKNOWN_QUOTE, status: "draft" }
    svc.listQuotes = async () => [quoteWithoutFlag]
    svc.listQuoteVersions = async () => [{ version_number: 1, ...COMPLETE_COMPANY, deleted_at: null }]
    svc.updateQuotes = async (d: any) => {
      quoteUpdate = d
      return d
    }
    await svc.approveQuote(ORG, "daqt_legacy_unknown", actor("p_approver"), TX, { expected_version: 1 })
    expect(quoteUpdate.target_legacy_unknown).toBe(false)
    expect(quoteUpdate.status).toBe("approved")
  })

  function exportSvc(quoteRow: any, versionRow: any) {
    const svc = makeSvc()
    svc.listQuotes = async () => [quoteRow]
    svc.listQuoteVersions = async () => [versionRow]
    return svc
  }
  const baseVersion = {
    version_number: 1,
    title: "Eski Teklif",
    status: "approved",
    items_json: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, tax_rate_bps: 2000, line_total_kurus: 1000 }],
    subtotal_kurus: 1000,
    tax_kurus: 200,
    total_kurus: 1200,
    valid_until: new Date(Date.now() + 86400000),
    draft_watermark_enabled: true,
    watermark_text: "TASLAK",
    notes: null,
    vehicle_plate: null,
    vehicle_vin: null,
    vehicle_make: null,
    vehicle_model: null,
    vehicle_model_year: null,
    vehicle_label: null,
    vehicle_id: null,
    ...COMPLETE_COMPANY,
    deleted_at: null,
  }
  const baseQuote = {
    id: "daqt_legacy_unknown",
    organization_id: ORG,
    quote_number: "TKL-2026-LEG1",
    title: "Eski Teklif",
    status: "approved",
    currency: "TRY",
    active_version: 1,
    vehicle_id: null,
    deleted_at: null,
  }

  test("PDF of an unknown-target version never prints the legacy recipient name", async () => {
    const svc = exportSvc(
      { ...baseQuote, ...UNKNOWN_QUOTE },
      { ...baseVersion, target_name: null, recipient_name: "Veli Son Alıcı", recipient_contact_id: "dact_veli_last" }
    )
    const doc = await svc.exportQuoteDocument(ORG, "daqt_legacy_unknown", "pdf", actor("p_owner"), TX)
    const text = pdfTextOf(doc.buffer)
    expect(text).not.toContain("Veli Son Alıcı")
    expect(text).not.toContain("Alıcı:")
  })

  test("PDF of a proven historical version keeps its own target after a later explicit choice", async () => {
    const svc = exportSvc(
      { ...baseQuote, ...UNKNOWN_QUOTE, active_version: 2, target_contact_id: "dactsecildi1", target_name: "Seçilen Kişi", target_legacy_unknown: false },
      {
        ...baseVersion,
        version_number: 1,
        target_name: "Ahmet",
        target_contact_id: "dact_ahmet1",
        recipient_name: "Veli Son Alıcı",
        recipient_contact_id: "dact_veli_last",
      }
    )
    const doc = await svc.exportQuoteDocument(ORG, "daqt_legacy_unknown", "pdf", actor("p_owner"), TX, { versionNumber: 1 })
    const text = pdfTextOf(doc.buffer)
    expect(text).toContain("Ahmet")
    expect(text).not.toContain("Veli Son Alıcı")
    expect(text).not.toContain("Seçilen Kişi")
  })

  test("PDF of an unproven historical version stays unknown after the quote is retargeted", async () => {
    const svc = exportSvc(
      {
        ...baseQuote,
        ...UNKNOWN_QUOTE,
        active_version: 2,
        target_contact_id: "dactsecildi1",
        target_name: "Seçilen Kişi",
        target_legacy_unknown: false,
      },
      {
        ...baseVersion,
        version_number: 1,
        target_name: null,
        target_contact_id: null,
        recipient_name: "Veli Son Alıcı",
        recipient_contact_id: "dact_veli_last",
      }
    )
    const doc = await svc.exportQuoteDocument(ORG, "daqt_legacy_unknown", "pdf", actor("p_owner"), TX, { versionNumber: 1 })
    const text = pdfTextOf(doc.buffer)
    expect(text).not.toContain("Veli Son Alıcı")
    expect(text).not.toContain("Seçilen Kişi")
    expect(text).not.toContain("Alıcı:")
  })

  test("JPG renderer carries only the trusted target name (unknown prints nothing)", () => {
    const base: any = {
      quote_number: "TKL-2026-LEG2",
      title: "Eski Teklif",
      status: "approved",
      currency: "TRY",
      active_version: 1,
      subtotal_kurus: 1000,
      tax_kurus: 200,
      total_kurus: 1200,
      valid_until: "2026-12-20T00:00:00.000Z",
      draft_watermark_enabled: false,
      watermark_text: "TASLAK",
      items: [{ description: "Kalem", quantity: 1, unit_price_kurus: 1000, line_total_kurus: 1000 }],
      ...COMPLETE_COMPANY,
    }
    const proven = renderQuoteJpg({ ...base, recipient_name: "Ahmet" })
    const unknown = renderQuoteJpg({ ...base, recipient_name: null })
    expect(proven[0]).toBe(0xff)
    expect(proven[1]).toBe(0xd8)
    expect(unknown[0]).toBe(0xff)
    expect(unknown[1]).toBe(0xd8)
    expect(proven.equals(unknown)).toBe(false)
    const pdfProven = pdfTextOf(renderQuotePdf({ ...base, recipient_name: "Ahmet" }))
    const pdfUnknown = pdfTextOf(renderQuotePdf({ ...base, recipient_name: null }))
    expect(pdfProven).toContain("Ahmet")
    expect(pdfUnknown).not.toContain("Ahmet")
  })
})
