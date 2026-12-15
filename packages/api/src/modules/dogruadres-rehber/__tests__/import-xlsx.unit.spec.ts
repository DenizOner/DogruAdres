import { deflateRawSync } from "node:zlib"
import { parseXlsxToRows } from "../import-xlsx"

/** Minimal ZIP writer for fixtures (stored + deflated entries, no extras). */
function buildZip(entries: Array<{ name: string; data: string; deflate?: boolean }>): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const data = Buffer.from(e.data, "utf8")
    const method = e.deflate ? 8 : 0
    const payload = e.deflate ? deflateRawSync(data) : data
    const nameBuf = Buffer.from(e.name, "utf8")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(0, 14) // crc not verified by the reader
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localChunks.push(local, nameBuf, payload)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(payload.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralChunks.push(central, nameBuf)

    offset += local.length + nameBuf.length + payload.length
  }
  const cdStart = offset
  const cd = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(cdStart, 16)
  return Buffer.concat([...localChunks, cd, eocd])
}

const CONTENT_TYPES = `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
const WORKBOOK = `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sayfa1" sheetId="1" r:id="rId1"/></sheets></workbook>`
const RELS = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`

function sheetWith(rowInner: string): string {
  return `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowInner}</sheetData></worksheet>`
}

function xlsxWithSheet(sheet: string, sharedStrings?: string, extra?: Array<{ name: string; data: string }>): Buffer {
  const entries: Array<{ name: string; data: string; deflate?: boolean }> = [
    { name: "[Content_Types].xml", data: CONTENT_TYPES },
    { name: "xl/workbook.xml", data: WORKBOOK, deflate: true },
    { name: "xl/_rels/workbook.xml.rels", data: RELS },
    ...(sharedStrings !== undefined ? [{ name: "xl/sharedStrings.xml", data: sharedStrings, deflate: true }] : []),
    { name: "xl/worksheets/sheet1.xml", data: sheet, deflate: true },
    ...(extra ?? []),
  ]
  return buildZip(entries)
}

describe("dogruadres-rehber XLSX import reader (REH-050)", () => {
  it("reads shared-string and inline-string cells into header+data rows", () => {
    const shared = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Ad</t></si><si><t>Eposta</t></si><si><t>Yedek Parça A.Ş.</t></si></sst>`
    const sheet = sheetWith(
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>` +
        `<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="inlineStr"><is><t>info@firma.tr</t></is></c></row>`
    )
    const rows = parseXlsxToRows(xlsxWithSheet(sheet, shared))
    expect(rows).toEqual([
      ["Ad", "Eposta"],
      ["Yedek Parça A.Ş.", "info@firma.tr"],
    ])
  })

  it("keeps +90 phone text as text (not a formula) and numeric cells as digits", () => {
    const sheet = sheetWith(
      `<row r="1"><c r="A1" t="inlineStr"><is><t>Telefon</t></is></c><c r="B1" t="inlineStr"><is><t>Ad</t></is></c></row>` +
        `<row r="2"><c r="A2" t="inlineStr"><is><t>+90 555 111 22 33</t></is></c><c r="B2"><v>42</v></c></row>`
    )
    const rows = parseXlsxToRows(xlsxWithSheet(sheet))
    expect(rows[1]).toEqual(["+90 555 111 22 33", "42"])
  })

  it("rejects any formula cell closed (never evaluates results)", () => {
    const sheet = sheetWith(`<row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>`)
    expect(() => parseXlsxToRows(xlsxWithSheet(sheet))).toThrow("IMPORT_XLSX_FORMULA")
  })

  it("rejects macro-enabled workbooks and vbaProject parts", () => {
    const sheet = sheetWith(`<row r="1"><c r="A1" t="inlineStr"><is><t>Ad</t></is></c></row>`)
    const macro = xlsxWithSheet(sheet, undefined, [{ name: "xl/vbaProject.bin", data: "MZ" }])
    expect(() => parseXlsxToRows(macro)).toThrow("IMPORT_XLSX_MACRO")
  })

  it("rejects non-zip payloads and truncated archives", () => {
    expect(() => parseXlsxToRows(Buffer.from("not a zip at all"))).toThrow("IMPORT_XLSX_INVALID")
    const good = xlsxWithSheet(sheetWith(`<row r="1"><c r="A1" t="inlineStr"><is><t>Ad</t></is></c></row>`))
    expect(() => parseXlsxToRows(good.subarray(0, good.length - 30))).toThrow("IMPORT_XLSX_INVALID")
  })

  it("A3: shared-string cell with empty <v> is empty, never the first shared string", () => {
    const shared = `<?xml version="1.0"?><sst><si><t>İLK</t></si></sst>`
    const sheet = sheetWith(
      `<row r="1"><c r="A1" t="s"></c><c r="B1" t="inlineStr"><is><t>Ad</t></is></c></row>`
    )
    const rows = parseXlsxToRows(xlsxWithSheet(sheet, shared))
    expect(rows[0]).toEqual(["", "Ad"])
  })

  it("A2: unclosed row markup fails closed instead of scanning indefinitely", () => {
    const sheet = `<?xml version="1.0"?><worksheet><sheetData>${"<row>".repeat(5000)}</sheetData></worksheet>`
    expect(() => parseXlsxToRows(xlsxWithSheet(sheet))).toThrow("IMPORT_XLSX_INVALID")
  })

  it("A4: repeated unterminated formula tokens reject promptly as formula", () => {
    const sheet = sheetWith(`<row r="1">${"<f ".repeat(5000)}</row>`)
    expect(() => parseXlsxToRows(xlsxWithSheet(sheet))).toThrow("IMPORT_XLSX_FORMULA")
  })

  it("A4-WB: newline-separated first-sheet tag resolves via workbook rels, not fallback", () => {
    const workbook = `<?xml version="1.0"?><workbook><sheets><sheet\nname="Veri" sheetId="7" r:id="rId9"/></sheets></workbook>`
    const rels = `<?xml version="1.0"?><Relationships><Relationship Id="rId9" Type="x/worksheet" Target="worksheets/data.xml"/></Relationships>`
    const decoy = sheetWith(`<row r="1"><c r="A1" t="inlineStr"><is><t>YANLIŞ</t></is></c></row>`)
    const real = sheetWith(`<row r="1"><c r="A1" t="inlineStr"><is><t>DOĞRU</t></is></c></row>`)
    const buf = buildZip([
      { name: "xl/workbook.xml", data: workbook, deflate: true },
      { name: "xl/_rels/workbook.xml.rels", data: rels },
      { name: "xl/worksheets/sheet1.xml", data: decoy, deflate: true },
      { name: "xl/worksheets/data.xml", data: real, deflate: true },
    ])
    expect(parseXlsxToRows(buf)).toEqual([["DOĞRU"]])
  })
})
