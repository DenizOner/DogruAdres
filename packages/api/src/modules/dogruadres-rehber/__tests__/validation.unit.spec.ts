import {
  changedContactFields,
  RehberInputError,
  validateChannels,
  validateCreateContact,
  validateRelationships,
  validateUpdateContact,
} from "../validation"

describe("dogruadres-rehber validation", () => {
  it("validates and normalizes a valid create payload", () => {
    const out = validateCreateContact({
      display_name: "  Ahmet Yılmaz  ",
      contact_type: "supplier",
      business_email: "  ahmet@tedarik.com ",
      business_phone: " +90 555 111 22 33 ",
      tax_office: " Kadıköy ",
      tax_number: " 1234567890 ",
      notes: "  Ana yedek parça tedarikçisi  ",
    })
    expect(out).toEqual({
      display_name: "Ahmet Yılmaz",
      card_kind: "unknown",
      first_name: null,
      last_name: null,
      legal_name: null,
      needs_reconciliation: true,
      contact_type: "supplier",
      person_id: null,
      linked_membership_id: null,
      business_email: "ahmet@tedarik.com",
      business_phone: "+90 555 111 22 33",
      company_alias: null,
      tax_office: "Kadıköy",
      tax_number: "1234567890",
      notes: "Ana yedek parça tedarikçisi",
      status: "active",
    })
  })

  it("normalizes company_alias (trim, blank to null) on create and update", () => {
    const created = validateCreateContact({ display_name: "Test", company_alias: "  muhasebe-ali  " })
    expect(created.company_alias).toBe("muhasebe-ali")
    const blank = validateCreateContact({ display_name: "Test", company_alias: "   " })
    expect(blank.company_alias).toBeNull()
    const updated = validateUpdateContact({ company_alias: "yeni-mahlas" }, created)
    expect(updated.company_alias).toBe("yeni-mahlas")
    const preserved = validateUpdateContact({ notes: "x" }, created)
    expect(preserved.company_alias).toBe("muhasebe-ali")
    expect(changedContactFields(created, updated)).toEqual(["company_alias"])
  })

  it("rejects empty display_name and invalid email", () => {
    expect(() => validateCreateContact({ display_name: "   " })).toThrow(RehberInputError)
    expect(() =>
      validateCreateContact({ display_name: "Test", business_email: "not-an-email" })
    ).toThrow(RehberInputError)
  })

  it("rejects invalid person_id or unknown fields", () => {
    expect(() =>
      validateCreateContact({ display_name: "Test", person_id: "usr_123" })
    ).toThrow(RehberInputError)
    expect(() =>
      validateCreateContact({ display_name: "Test", extra_field: true })
    ).toThrow(RehberInputError)
  })

  it("preserves immutable person_id and linked_membership_id on update", () => {
    const existing = validateCreateContact({
      display_name: "Ayşe Kaya",
      contact_type: "employee",
      person_id: "daprs_01ABC",
      linked_membership_id: "daomem_01XYZ",
    })
    const updated = validateUpdateContact(
      { display_name: "Ayşe Kaya (Satış)", status: "archived" },
      existing
    )
    expect(updated.display_name).toBe("Ayşe Kaya (Satış)")
    expect(updated.status).toBe("archived")
    expect(updated.person_id).toBe("daprs_01ABC")
    expect(updated.linked_membership_id).toBe("daomem_01XYZ")
    expect(changedContactFields(existing, updated)).toEqual(["display_name", "status"])
  })

  it("derives display_name for person and company cards and enforces required names", () => {
    const person = validateCreateContact({
      card_kind: "person",
      first_name: " Mehmet ",
      last_name: " Demir ",
    })
    expect(person.display_name).toBe("Mehmet Demir")
    expect(person.card_kind).toBe("person")
    expect(person.needs_reconciliation).toBe(false)

    const company = validateCreateContact({
      card_kind: "company",
      legal_name: "  Demir Otomotiv A.Ş. ",
    })
    expect(company.display_name).toBe("Demir Otomotiv A.Ş.")
    expect(company.needs_reconciliation).toBe(false)

    expect(() =>
      validateCreateContact({ card_kind: "person", first_name: "Mehmet", last_name: "" })
    ).toThrow(RehberInputError)
    expect(() => validateCreateContact({ card_kind: "company", legal_name: "  " })).toThrow(
      RehberInputError
    )
  })

  it("validates relationships and representative target requirement", () => {
    const rels = validateRelationships([
      { relationship_type: "customer" },
      {
        relationship_type: "representative",
        related_contact_id: "dacnt_01ABC",
        role_label: "Satış Temsilcisi",
      },
    ])
    expect(rels).toHaveLength(2)
    expect(rels[1].related_contact_id).toBe("dacnt_01ABC")

    expect(() =>
      validateRelationships([{ relationship_type: "representative" }])
    ).toThrow(RehberInputError)
    expect(() =>
      validateRelationships([
        { relationship_type: "customer", starts_at: "2026-01-01", ends_at: "2025-01-01" },
      ])
    ).toThrow(RehberInputError)
  })

  it("validates channels, purposes and single default per kind+purpose", () => {
    const channels = validateChannels([
      { channel_kind: "phone", purpose: "general", value: "+90 555 111 22 33", is_default: true },
      { channel_kind: "address", purpose: "billing", value: "Merkez Mah. No:1" },
    ])
    expect(channels).toHaveLength(2)
    expect(channels[0].is_default).toBe(true)

    expect(() =>
      validateChannels([
        { channel_kind: "phone", purpose: "general", value: "111", is_default: true },
        { channel_kind: "phone", purpose: "general", value: "222", is_default: true },
      ])
    ).toThrow(RehberInputError)
    expect(() =>
      validateChannels([{ channel_kind: "email", purpose: "general", value: "not-an-email" }])
    ).toThrow(RehberInputError)
    expect(() => validateChannels("not-an-array")).toThrow(RehberInputError)
  })
})
