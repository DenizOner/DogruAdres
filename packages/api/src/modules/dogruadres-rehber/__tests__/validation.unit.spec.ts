import {
  changedContactFields,
  RehberInputError,
  validateCreateContact,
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
      contact_type: "supplier",
      person_id: null,
      linked_membership_id: null,
      business_email: "ahmet@tedarik.com",
      business_phone: "+90 555 111 22 33",
      tax_office: "Kadıköy",
      tax_number: "1234567890",
      notes: "Ana yedek parça tedarikçisi",
      status: "active",
    })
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
})
