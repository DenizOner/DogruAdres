import { inflateRawSync } from "node:zlib"
import { IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS } from "./import-csv"

/**
 * REH-050 (#770): zero-dependency XLSX reader for Rehber import.
 *
 * XLSX is a ZIP of XML parts. This reader parses only the central
 * directory, inflates only the parts it needs (workbook, its rels,
 * shared strings, first worksheet) and enforces hard caps before any
 * inflation: entry count, summed uncompressed size (zip-bomb guard),
 * per-entry declared size vs inflated length. Macro-enabled workbooks,
 * vbaProject parts, external links and any formula cell (<f>) fail
 * closed. Formula *results* are never evaluated; string/number cells
 * are read as plain text (a "+90…" phone stored as text stays text and
 * passes the CSV importer's phone-safe prefix rule downstream).
 * No new dependency is introduced (GÜV-ÜCRETSİZ-001; a new spreadsheet
 * dependency would need its own approval/licence review).
 */

const MAX_ENTRIES = 64
const MAX_UNCOMPRESSED_BYTES = 8 * 1024 * 1024
const MAX_SHEET_XML_CHARS = 4 * 1024 * 1024

function fail(code: string): never {
  throw new Error(code)
}

type ZipEntry = {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
  flags: number
}

function readZipDirectory(buf: Buffer): Map<string, ZipEntry> {
  if (buf.length < 22 || buf.readUInt16LE(0) !== 0x4b50) fail("IMPORT_XLSX_INVALID")
  // Locate End Of Central Directory by scanning backwards (comment <= 64KiB).
  const scanStart = Math.max(0, buf.length - 22 - 65536)
  let eocd = -1
  for (let i = buf.length - 22; i >= scanStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) fail("IMPORT_XLSX_INVALID")
  const totalEntries = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (totalEntries > MAX_ENTRIES || cdOffset + cdSize > buf.length) fail("IMPORT_XLSX_INVALID")

  const entries = new Map<string, ZipEntry>()
  let totalUncompressed = 0
  let p = cdOffset
  for (let n = 0; n < totalEntries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) fail("IMPORT_XLSX_INVALID")
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const compressedSize = buf.readUInt32LE(p + 20)
    const uncompressedSize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localHeaderOffset = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8")
    if (!name || name.includes("..") || name.startsWith("/") || name.includes("\\")) fail("IMPORT_XLSX_INVALID")
    if (flags & 0x1) fail("IMPORT_XLSX_INVALID") // encrypted entries unsupported
    if (method !== 0 && method !== 8) fail("IMPORT_XLSX_INVALID")
    totalUncompressed += uncompressedSize
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) fail("IMPORT_XLSX_TOO_LARGE")
    if (entries.has(name)) fail("IMPORT_XLSX_INVALID")
    entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset, flags })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function readZipEntry(buf: Buffer, entry: ZipEntry): Buffer {
  const p = entry.localHeaderOffset
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) fail("IMPORT_XLSX_INVALID")
  const nameLen = buf.readUInt16LE(p + 26)
  const extraLen = buf.readUInt16LE(p + 28)
  const dataStart = p + 30 + nameLen + extraLen
  const dataEnd = dataStart + entry.compressedSize
  if (dataEnd > buf.length) fail("IMPORT_XLSX_INVALID")
  const compressed = buf.subarray(dataStart, dataEnd)
  if (entry.method === 0) {
    if (compressed.length !== entry.uncompressedSize) fail("IMPORT_XLSX_INVALID")
    return Buffer.from(compressed)
  }
  let inflated: Buffer
  try {
    inflated = inflateRawSync(compressed, { maxOutputLength: entry.uncompressedSize })
  } catch {
    fail("IMPORT_XLSX_INVALID")
  }
  if (inflated.length !== entry.uncompressedSize) fail("IMPORT_XLSX_INVALID")
  return inflated
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
}

function textContent(xmlFragment: string): string {
  // Linear indexOf scan (A2): no regex backtracking over crafted fragments.
  const parts: string[] = []
  let pos = 0
  for (;;) {
    const start = xmlFragment.indexOf("<t", pos)
    if (start < 0) break
    const next = xmlFragment[start + 2]
    if (next !== ">" && next !== " " && next !== "\t" && next !== "\n" && next !== "\r" && next !== "/") {
      pos = start + 2
      continue
    }
    const openEnd = xmlFragment.indexOf(">", start)
    if (openEnd < 0) break
    if (xmlFragment[openEnd - 1] === "/") {
      pos = openEnd + 1
      continue
    }
    const end = xmlFragment.indexOf("</t>", openEnd)
    if (end < 0) break
    parts.push(decodeXmlEntities(xmlFragment.slice(openEnd + 1, end)))
    pos = end + 4
  }
  return parts.join("")
}

function columnIndexFromRef(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase()
  let idx = 0
  for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64)
  return idx - 1 // 0-based
}

function attr(tagAttrs: string, name: string): string | null {
  // Linear indexOf lookup (A4): a regex over an attacker-sized tag slice
  // rescans per candidate when the closing quote is absent.
  const needle = `${name}="`
  let pos = 0
  for (;;) {
    const at = tagAttrs.indexOf(needle, pos)
    if (at < 0) return null
    const valueStart = at + needle.length
    const valueEnd = tagAttrs.indexOf('"', valueStart)
    if (valueEnd < 0) return null
    return tagAttrs.slice(valueStart, valueEnd)
  }
}

function extractV(body: string): string {
  const start = body.indexOf("<v>")
  if (start < 0) return ""
  const end = body.indexOf("</v>", start + 3)
  if (end < 0) return ""
  return body.slice(start + 3, end)
}

function firstSheetPath(entries: Map<string, ZipEntry>, read: (path: string) => string): string {
  const workbook = entries.get("xl/workbook.xml")
  const relsEntry = entries.get("xl/_rels/workbook.xml.rels")
  if (workbook && relsEntry) {
    // Linear scans (A4): no regex over attacker-sized workbook/rels parts.
    const wbXml = read("xl/workbook.xml")
    let sheetRelId: string | null = null
    let wbPos = 0
    for (;;) {
      const at = wbXml.indexOf("<sheet", wbPos)
      if (at < 0) break
      const next = wbXml[at + 6]
      if (next !== " " && next !== "\t" && next !== "\n" && next !== "\r" && next !== ">" && next !== "/") {
        wbPos = at + 6
        continue
      }
      // Advance past the whole tag after examining it (A4-WB): rescanning
      // the same tag region per repeated token would be quadratic.
      const tagEnd = wbXml.indexOf(">", at)
      if (tagEnd < 0) break
      sheetRelId = attr(wbXml.slice(at + 6, tagEnd), "r:id")
      wbPos = tagEnd + 1
      if (sheetRelId) break
    }
    if (sheetRelId) {
      const relsXml = read("xl/_rels/workbook.xml.rels")
      let relPos = 0
      for (;;) {
        const at = relsXml.indexOf("<Relationship", relPos)
        if (at < 0) break
        const next = relsXml[at + 13]
        if (next !== " " && next !== "\t" && next !== "\n" && next !== "\r" && next !== ">" && next !== "/") {
          relPos = at + 13
          continue
        }
        const tagEnd = relsXml.indexOf(">", at)
        if (tagEnd < 0) break
        const attrs = relsXml.slice(at + 13, tagEnd)
        if (attr(attrs, "Id") === sheetRelId) {
          const target = attr(attrs, "Target") ?? ""
          const normalized = target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : `xl/${target.replace(/^\.\//, "")}`
          if (entries.has(normalized)) return normalized
          break
        }
        relPos = tagEnd + 1
      }
    }
  }
  if (entries.has("xl/worksheets/sheet1.xml")) return "xl/worksheets/sheet1.xml"
  const sheets = [...entries.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()
  if (sheets.length === 0) fail("IMPORT_XLSX_INVALID")
  return sheets[0]
}

/** Parse an XLSX workbook's first worksheet into plain string rows
 * (header row first), applying the same row/column caps as CSV import. */
export function parseXlsxToRows(buffer: Buffer): string[][] {
  if (buffer.length === 0) fail("IMPORT_XLSX_INVALID")
  const entries = readZipDirectory(buffer)

  // Macro/external-link surfaces fail closed before any sheet parsing.
  for (const name of entries.keys()) {
    if (/vbaProject/i.test(name) || /(^|\/)externalLinks\//i.test(name)) fail("IMPORT_XLSX_MACRO")
  }
  const contentTypes = entries.get("[Content_Types].xml")
  const readText = (path: string): string => {
    const entry = entries.get(path)
    if (!entry) fail("IMPORT_XLSX_INVALID")
    return readZipEntry(buffer, entry).toString("utf8")
  }
  if (contentTypes && /macroEnabled/i.test(readText("[Content_Types].xml"))) {
    fail("IMPORT_XLSX_MACRO")
  }

  // Shared strings (bounded by the uncompressed cap at directory stage).
  // Monotonic indexOf scanning (A2): lazy-regex extraction is quadratic on
  // crafted sheets with many unclosed openings; indexOf cursors advance
  // linearly and malformed unclosed constructs fail closed.
  let sharedStrings: string[] = []
  if (entries.has("xl/sharedStrings.xml")) {
    const xml = readText("xl/sharedStrings.xml")
    if (xml.length > MAX_SHEET_XML_CHARS) fail("IMPORT_XLSX_TOO_LARGE")
    let pos = 0
    for (;;) {
      const start = xml.indexOf("<si>", pos)
      if (start < 0) break
      const end = xml.indexOf("</si>", start + 4)
      if (end < 0) fail("IMPORT_XLSX_INVALID")
      sharedStrings.push(textContent(xml.slice(start + 4, end)))
      if (sharedStrings.length > 200000) fail("IMPORT_XLSX_TOO_LARGE")
      pos = end + 5
    }
  }

  const sheetPath = firstSheetPath(entries, readText)
  const sheetXml = readText(sheetPath)
  if (sheetXml.length > MAX_SHEET_XML_CHARS) fail("IMPORT_XLSX_TOO_LARGE")
  // Any formula anywhere rejects the whole file: results are never trusted.
  // Linear scan (A4): a "<f" tag boundary (space, tab, newline, '/', '>')
  // is a formula element; the first hit rejects immediately.
  {
    let fPos = 0
    for (;;) {
      const at = sheetXml.indexOf("<f", fPos)
      if (at < 0) break
      const next = sheetXml[at + 2]
      if (next === " " || next === "\t" || next === "\n" || next === "\r" || next === ">" || next === "/") {
        fail("IMPORT_XLSX_FORMULA")
      }
      fPos = at + 2
    }
  }

  const rows: string[][] = []
  const findTagEnd = (xml: string, from: number): number => xml.indexOf(">", from)
  const isTagStart = (xml: string, at: number, tag: string): boolean => {
    if (!xml.startsWith(tag, at)) return false
    const next = xml[at + tag.length]
    return next === " " || next === ">" || next === "/" || next === "\t" || next === "\n" || next === "\r"
  }
  let rowPos = 0
  for (;;) {
    const rowStart = sheetXml.indexOf("<row", rowPos)
    if (rowStart < 0) break
    if (!isTagStart(sheetXml, rowStart, "<row")) {
      rowPos = rowStart + 4
      continue
    }
    const openEnd = findTagEnd(sheetXml, rowStart)
    if (openEnd < 0) fail("IMPORT_XLSX_INVALID")
    if (sheetXml[openEnd - 1] === "/") {
      rowPos = openEnd + 1
      continue
    }
    const rowEnd = sheetXml.indexOf("</row>", openEnd)
    if (rowEnd < 0) fail("IMPORT_XLSX_INVALID")
    const inner = sheetXml.slice(openEnd + 1, rowEnd)
    const cells: string[] = []
    let cellPos = 0
    for (;;) {
      const cellStart = inner.indexOf("<c", cellPos)
      if (cellStart < 0) break
      if (!isTagStart(inner, cellStart, "<c")) {
        cellPos = cellStart + 2
        continue
      }
      const cellOpenEnd = findTagEnd(inner, cellStart)
      if (cellOpenEnd < 0) fail("IMPORT_XLSX_INVALID")
      const attrs = inner.slice(cellStart + 2, cellOpenEnd)
      const selfClosing = inner[cellOpenEnd - 1] === "/"
      let body = ""
      let nextPos = cellOpenEnd + 1
      if (!selfClosing) {
        const cellEnd = inner.indexOf("</c>", cellOpenEnd)
        if (cellEnd < 0) fail("IMPORT_XLSX_INVALID")
        body = inner.slice(cellOpenEnd + 1, cellEnd)
        nextPos = cellEnd + 4
      }
      const ref = attr(attrs, "r")
      const type = attr(attrs, "t") ?? "n"
      let value = ""
      if (type === "s") {
        const raw = extractV(body).trim()
        // A3: missing/empty <v> is an empty cell, never sharedStrings[0].
        if (raw !== "") {
          const idx = Number(raw)
          value = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : ""
        }
      } else if (type === "inlineStr") {
        value = textContent(body)
      } else if (type === "str") {
        value = decodeXmlEntities(extractV(body))
      } else if (type === "e") {
        fail("IMPORT_XLSX_INVALID")
      } else {
        value = decodeXmlEntities(extractV(body))
      }
      const at = ref ? columnIndexFromRef(ref) : cells.length
      if (at < 0 || at >= IMPORT_MAX_COLUMNS) fail("IMPORT_TOO_MANY_COLUMNS")
      while (cells.length <= at) cells.push("")
      cells[at] = value
      cellPos = nextPos
    }
    if (cells.some((c) => c.length > 0)) rows.push(cells)
    if (rows.length > IMPORT_MAX_ROWS + 1) fail("IMPORT_TOO_MANY_ROWS")
    rowPos = rowEnd + 6
  }
  if (rows.length === 0) fail("IMPORT_XLSX_INVALID")
  return rows
}
