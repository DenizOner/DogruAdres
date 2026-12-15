import {
  assertImportWithinLimits,
  detectDelimiter,
  parseCsvText,
  parseCsvWithDelimiter,
  validateImportRows,
} from "../import-csv"

describe("dogruadres-rehber CSV import parser (Slice 5)", () => {
  it("parses quoted fields with embedded commas and escaped quotes", () => {
    const rows = parseCsvText('Ad,Not\n"Yılmaz, Ahmet","""Alıntı"" metin"\nMehmet,Not')
    expect(rows).toHaveLength(3)
    expect(rows[1][0]).toBe("Yılmaz, Ahmet")
    expect(rows[1][1]).toBe('"Alıntı" metin')
  })

  it("detects semicolon dialect (Turkish Excel exports)", () => {
    expect(detectDelimiter("Ad;Eposta\nAli;a@b.tr")).toBe(";")
    const { rows, delimiter } = parseCsvWithDelimiter("Ad;Eposta\nAli;a@b.tr")
    expect(delimiter).toBe(";")
    expect(rows[1]).toEqual(["Ali", "a@b.tr"])
  })

  it("rejects formula-leading cells as unsafe", () => {
    const text = "Ad,Eposta\n=cmd|demo,a@b.tr\nNormal,n@b.tr"
    const { rows } = parseCsvWithDelimiter(text)
    const { results } = validateImportRows(rows, { display_name: "Ad", business_email: "Eposta" })
    expect(results[0].status).toBe("unsafe")
    expect(results[1].status).toBe("valid")
  })

  it("validates rows and reports invalid e-mail/phone", () => {
    const text = "Ad,Eposta,Telefon\nAli,not-an-email,123\nVeli,veli@firma.tr,+90 555 111 22 33"
    const { rows } = parseCsvWithDelimiter(text)
    const { results } = validateImportRows(rows, {
      display_name: "Ad",
      business_email: "Eposta",
      business_phone: "Telefon",
    })
    expect(results[0].status).toBe("invalid")
    expect(results[1].status).toBe("valid")
  })

  it("enforces byte and row limits", () => {
    expect(() => assertImportWithinLimits(2_000_000, 3)).toThrow("IMPORT_FILE_TOO_LARGE")
    expect(() => assertImportWithinLimits(100, 900)).toThrow("IMPORT_TOO_MANY_ROWS")
    expect(() => assertImportWithinLimits(100, 3)).not.toThrow()
  })

  it("REH-050: quoted semicolons stay data under the semicolon dialect", () => {
    const text = 'Ad;Not\n"Yedek parça; bakım";"satır;sonu"\nMehmet;Not'
    const { rows, delimiter } = parseCsvWithDelimiter(text)
    expect(delimiter).toBe(";")
    expect(rows[1]).toEqual(["Yedek parça; bakım", "satır;sonu"])
    // Quoted delimiters on the header line cannot flip detection.
    expect(detectDelimiter('"a;b";c,d')).toBe(",")
    expect(parseCsvText('a;"b;c";d', ";")[0]).toEqual(["a", "b;c", "d"])
  })

  it("REH-050: quoted newlines are data and unterminated quotes fail closed", () => {
    const rows = parseCsvText('Ad,Not\n"Ahmet\nYılmaz",x\nSon,s')
    expect(rows).toHaveLength(3)
    expect(rows[1][0]).toBe("Ahmet\nYılmaz")
    expect(() => parseCsvText('Ad\n"açık')).toThrow("IMPORT_CSV_UNTERMINATED_QUOTE")
  })
})
