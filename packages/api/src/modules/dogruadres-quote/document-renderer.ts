/**
 * Free quote document utilities:
 * - Business-day validity via business-days.ts (Europe/Istanbul + TR holidays)
 * - Multi-page PDF 1.4 generator with embedded DejaVu subset (Turkish-safe),
 *   line-wrapped item descriptions, aligned price columns, red diagonal watermark
 * - Baseline JPEG generator with 5x7 bitmap font rendering quote content
 *   plus the same diagonal red draft watermark
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"

export interface QuoteRenderItem {
  description: string
  part_code?: string | null
  quantity: number
  unit_price_kurus: number
  tax_rate_bps?: number
  line_total_kurus: number
}

export interface QuoteRenderInput {
  quote_number: string
  title: string
  status: string
  currency: string
  active_version: number
  subtotal_kurus: number
  tax_kurus: number
  total_kurus: number
  valid_until: Date | string
  draft_watermark_enabled: boolean
  watermark_text: string
  vehicle_label?: string | null
  // #779 G01: frozen vehicle identity from the version snapshot.
  vehicle_id?: string | null
  vehicle_plate?: string | null
  vehicle_vin?: string | null
  vehicle_make?: string | null
  vehicle_model?: string | null
  vehicle_model_year?: number | null
  recipient_name?: string | null
  notes?: string | null
  items: QuoteRenderItem[]
  company_legal_name?: string | null
  company_tax_identifier?: string | null
  company_phone?: string | null
  company_address?: string | null
}

export function addBusinessDays(start: Date, businessDays: number): Date {
  const days = Math.max(1, Math.min(365, Math.trunc(businessDays)))
  const d = new Date(start.getTime())
  let added = 0
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1)
    const day = d.getUTCDay()
    if (day !== 0 && day !== 6) {
      added += 1
    }
  }
  return d
}

function toAsciiSafe(input: string): string {
  const map: Record<string, string> = {
    ğ: "g",
    Ğ: "G",
    ü: "u",
    Ü: "U",
    ş: "s",
    Ş: "S",
    ı: "i",
    İ: "I",
    ö: "o",
    Ö: "O",
    ç: "c",
    Ç: "C",
  }
  return String(input || "")
    .replace(/[ğĞüÜşŞıİöÖçÇ]/g, (ch) => map[ch])
    .replace(/[^\x20-\x7E]/g, " ")
}

/** PDF text uses the embedded DejaVu subset: keep Turkish, escape only PDF syntax. */
function pdfSafeText(input: string): string {
  return String(input || "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
}

function pdfEscape(text: string): string {
  return pdfSafeText(text)
}

// --- CID/GID encoding for Type0 Identity-H fonts -------------------------
// The embedded subset is a CIDFontType2 with /CIDToGIDMap /Identity, so
// content streams must emit 2-byte CIDs (= glyph IDs of the subset font)
// as hex strings, e.g. <00410042> Tj. Literal UTF-8 strings would be
// misinterpreted as CID pairs and render wrong glyphs (Denetçi A1).
type CmapTable = Map<number, number>

function parseCmapFormat4(font: Buffer, offset: number): CmapTable {
  const map = new Map<number, number>()
  const length = font.readUInt16BE(offset + 2)
  const segCount = font.readUInt16BE(offset + 6) / 2
  const endCodes = offset + 14
  const startCodes = endCodes + segCount * 2 + 2
  const idDeltas = startCodes + segCount * 2
  const idRangeOffsets = idDeltas + segCount * 2
  for (let i = 0; i < segCount; i++) {
    const endCode = font.readUInt16BE(endCodes + i * 2)
    const startCode = font.readUInt16BE(startCodes + i * 2)
    const delta = font.readInt16BE(idDeltas + i * 2)
    const rangeOffsetPos = idRangeOffsets + i * 2
    const rangeOffset = font.readUInt16BE(rangeOffsetPos)
    for (let code = startCode; code <= endCode; code++) {
      let gid: number
      if (rangeOffset === 0) {
        gid = (code + delta) & 0xffff
      } else {
        const glyphPos = rangeOffsetPos + rangeOffset + (code - startCode) * 2
        if (glyphPos + 1 >= offset + length) continue
        const raw = font.readUInt16BE(glyphPos)
        gid = raw === 0 ? 0 : (raw + delta) & 0xffff
      }
      if (gid !== 0) map.set(code, gid)
    }
  }
  return map
}

function parseFontCmap(font: Buffer): CmapTable {
  const numTables = font.readUInt16BE(4)
  let cmapOffset = -1
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16
    const tag = font.toString("ascii", rec, rec + 4)
    if (tag === "cmap") {
      cmapOffset = font.readUInt32BE(rec + 8)
      break
    }
  }
  if (cmapOffset < 0) throw new Error("QUOTE_FONT_CMAP_MISSING")
  const numSub = font.readUInt16BE(cmapOffset + 2)
  let format12Map: CmapTable | null = null
  let format4Map: CmapTable | null = null
  for (let i = 0; i < numSub; i++) {
    const rec = cmapOffset + 4 + i * 8
    const subOffset = font.readUInt32BE(rec + 4)
    const abs = cmapOffset + subOffset
    const format = font.readUInt16BE(abs)
    if (format === 12) {
      const m = new Map<number, number>()
      const nGroups = font.readUInt32BE(abs + 12)
      for (let g = 0; g < nGroups; g++) {
        const gp = abs + 16 + g * 12
        const startChar = font.readUInt32BE(gp)
        const endChar = font.readUInt32BE(gp + 4)
        const startGlyph = font.readUInt32BE(gp + 8)
        for (let code = startChar; code <= endChar; code++) {
          m.set(code, startGlyph + (code - startChar))
        }
      }
      format12Map = m
    } else if (format === 4) {
      format4Map = parseCmapFormat4(font, abs)
    }
  }
  const merged = new Map<number, number>()
  if (format4Map) for (const [k, v] of format4Map) merged.set(k, v)
  if (format12Map) for (const [k, v] of format12Map) merged.set(k, v)
  if (merged.size === 0) throw new Error("QUOTE_FONT_CMAP_EMPTY")
  return merged
}

let cachedCmap400: CmapTable | null = null
let cachedCmap700: CmapTable | null = null

function quoteCmap400(): CmapTable {
  if (!cachedCmap400) cachedCmap400 = parseFontCmap(quoteFont400())
  return cachedCmap400
}

function quoteCmap700(): CmapTable {
  if (!cachedCmap700) cachedCmap700 = parseFontCmap(quoteFont700())
  return cachedCmap700
}

/** Encode text as a PDF hex string of 2-byte GIDs (CID = GID identity). */
export function pdfHexText(text: string, weight: 400 | 700): string {
  const cmap = weight === 700 ? quoteCmap700() : quoteCmap400()
  let hex = ""
  for (const ch of String(text || "")) {
    const code = ch.codePointAt(0) ?? 0x20
    const gid = cmap.get(code) ?? cmap.get(0x20) ?? 0
    hex += gid.toString(16).padStart(4, "0")
  }
  return `<${hex}>`
}

/** Decode a hex-string content fragment back to text via the font cmap (tests). */
export function pdfHexToText(hexInner: string, weight: 400 | 700): string {
  const cmap = weight === 700 ? quoteCmap700() : quoteCmap400()
  const rev = new Map<number, number>()
  for (const [code, gid] of cmap) if (!rev.has(gid)) rev.set(gid, code)
  let out = ""
  const clean = hexInner.replace(/\s+/g, "")
  for (let i = 0; i + 3 < clean.length + 1 && i + 4 <= clean.length; i += 4) {
    const gid = parseInt(clean.slice(i, i + 4), 16)
    const code = rev.get(gid)
    out += code !== undefined ? String.fromCodePoint(code) : "\uFFFD"
  }
  return out
}

// --- CIDFont widths (/W) + ToUnicode (#779 Slice 2 reviewer B1) ----------
function parseHmtxWidths1000(font: Buffer): Map<number, number> {
  const numTables = font.readUInt16BE(4)
  const offsets = new Map<string, number>()
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16
    offsets.set(font.toString("ascii", rec, rec + 4), font.readUInt32BE(rec + 8))
  }
  const headOff = offsets.get("head")
  const maxpOff = offsets.get("maxp")
  const hmtxOff = offsets.get("hmtx")
  if (headOff === undefined || maxpOff === undefined || hmtxOff === undefined) {
    throw new Error("QUOTE_FONT_TABLES_MISSING")
  }
  const upem = font.readUInt16BE(headOff + 18)
  const numHMetrics = font.readUInt16BE(maxpOff + 34)
  const widths = new Map<number, number>()
  for (let gid = 0; gid < numHMetrics; gid++) {
    const adv = font.readUInt16BE(hmtxOff + gid * 4)
    widths.set(gid, Math.round((adv * 1000) / upem))
  }
  return widths
}

function buildWidthsArray(cmap: CmapTable, widths: Map<number, number>): string {
  const gids = [...new Set(cmap.values())].sort((a, b) => a - b)
  const parts: string[] = []
  let run: number[] = []
  let runStart = -1
  const flush = () => {
    if (run.length) parts.push(`${runStart} [${run.join(" ")}]`)
    run = []
    runStart = -1
  }
  for (const gid of gids) {
    const w = widths.get(gid) ?? 1000
    if (runStart === -1) {
      runStart = gid
      run = [w]
    } else if (gid === runStart + run.length) {
      run.push(w)
    } else {
      flush()
      runStart = gid
      run = [w]
    }
  }
  flush()
  return parts.join(" ")
}

function buildToUnicodeCMap(cmap: CmapTable): string {
  const rev = new Map<number, number>()
  for (const [code, gid] of cmap) if (!rev.has(gid)) rev.set(gid, code)
  const entries = [...rev.entries()].sort((a, b) => a[0] - b[0])
  const hex4 = (n: number) => n.toString(16).padStart(4, "0")
  const lines: string[] = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
  ]
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100)
    lines.push(`${chunk.length} beginbfchar`)
    for (const [gid, code] of chunk) lines.push(`<${hex4(gid)}> <${hex4(code)}>`)
    lines.push("endbfchar")
  }
  lines.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end")
  return lines.join("\n")
}

let cachedFont400: Buffer | null = null
let cachedFont700: Buffer | null = null

function loadQuoteFont(weight: 400 | 700): Buffer {
  const key = weight === 700 ? "quote-font-700.ttf" : "quote-font-400.ttf"
  // __dirname resolves to src/modules/dogruadres-quote in ts-jest/dev and
  // to the compiled equivalent in production builds.
  const candidates = [
    join(__dirname, "assets", key),
    join(__dirname, "..", "assets", key),
    join(process.cwd(), "src/modules/dogruadres-quote/assets", key),
  ]
  for (const p of candidates) {
    try {
      const buf = readFileSync(p)
      if (buf.length > 1024) return buf
    } catch {
      // try next candidate
    }
  }
  throw new Error("QUOTE_FONT_NOT_FOUND")
}

function quoteFont400(): Buffer {
  if (!cachedFont400) cachedFont400 = loadQuoteFont(400)
  return cachedFont400
}

function quoteFont700(): Buffer {
  if (!cachedFont700) cachedFont700 = loadQuoteFont(700)
  return cachedFont700
}

export function resetQuoteFontCacheForTests(): void {
  cachedFont400 = null
  cachedFont700 = null
  cachedCmap400 = null
  cachedCmap700 = null
}

function formatTry(kurus: number): string {
  const sign = kurus < 0 ? "-" : ""
  const abs = Math.abs(Math.trunc(kurus))
  const lira = Math.floor(abs / 100)
  const rem = String(abs % 100).padStart(2, "0")
  return `${sign}${lira}.${rem} TRY`
}

function formatDateIso(v: Date | string): string {
  const d = v instanceof Date ? v : new Date(v)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : String(v)
}

export function wrapText(text: string, maxChars: number): string[] {
  const clean = String(text || "").trim()
  if (!clean) return [""]
  const words = clean.split(/\s+/)
  const lines: string[] = []
  let current = ""
  for (const w of words) {
    if (w.length > maxChars) {
      if (current) {
        lines.push(current)
        current = ""
      }
      for (let i = 0; i < w.length; i += maxChars) {
        lines.push(w.slice(i, i + maxChars))
      }
      continue
    }
    const candidate = current ? `${current} ${w}` : w
    if (candidate.length <= maxChars) {
      current = candidate
    } else {
      lines.push(current)
      current = w
    }
  }
  if (current) lines.push(current)
  return lines
}

export function shouldRenderDraftWatermark(input: Pick<QuoteRenderInput, "status" | "draft_watermark_enabled">): boolean {
  return input.status === "draft" && input.draft_watermark_enabled === true
}

/**
 * #779 G01: vehicle block lines from the VERSION snapshot only.
 * No snapshot fields at all (pre-G01 legacy versions) renders no
 * vehicle block — live vehicle data is never substituted. When a
 * snapshot exists, VIN always appears: full value when present,
 * otherwise "Belirtilmemiş".
 */
export function vehicleDocumentLines(input: QuoteRenderInput): string[] {
  const hasSnapshot = Boolean(
    input.vehicle_label || input.vehicle_plate || input.vehicle_make ||
    input.vehicle_model || input.vehicle_model_year != null || input.vehicle_vin
  )
  if (!hasSnapshot) return []
  const lines: string[] = []
  const descParts = [input.vehicle_make, input.vehicle_model, input.vehicle_model_year != null ? String(input.vehicle_model_year) : null].filter(Boolean)
  const label = input.vehicle_label || [input.vehicle_plate, descParts.join(" ")].filter(Boolean).join(" — ").trim()
  if (label) lines.push(`Araç: ${label}`)
  lines.push(`VIN: ${input.vehicle_vin?.trim() ? input.vehicle_vin.trim() : "Belirtilmemiş"}`)
  return lines
}

export function renderQuotePdf(input: QuoteRenderInput): Buffer {
  const pages: string[][] = []
  let currentLines: string[] = []
  let y = 770

  const startNewPage = (pageIndex: number) => {
    currentLines = []
    pages.push(currentLines)
    y = 770
    currentLines.push(
      "BT /F1 15 Tf 50 770 Td " +
        pdfHexText(pageIndex === 0 ? "DOĞRUADRES - TEKLİF BELGESİ" : `DOĞRUADRES - TEKLİF (${input.quote_number} devamı)`, 400) +
        " Tj ET"
    )
    y = 748
    if (pageIndex === 0) {
      if (input.company_legal_name) {
        for (const cLine of wrapText(`${input.company_legal_name}`, 78)) {
          currentLines.push("BT /F2 11 Tf 50 " + y + " Td " + pdfHexText(cLine, 700) + " Tj ET")
          y -= 14
        }
      }
      if (input.company_address) {
        for (const cLine of wrapText(`${input.company_address}`, 78)) {
          currentLines.push("BT /F1 9 Tf 50 " + y + " Td " + pdfHexText(cLine, 400) + " Tj ET")
          y -= 12
        }
      }
      if (input.company_tax_identifier || input.company_phone) {
        const parts = [
          input.company_tax_identifier ? `Vergi No: ${input.company_tax_identifier}` : null,
          input.company_phone ? `Telefon: ${input.company_phone}` : null,
        ].filter(Boolean)
        currentLines.push("BT /F1 9 Tf 50 " + y + " Td " + pdfHexText(parts.join("   "), 400) + " Tj ET")
        y -= 12
      }
      currentLines.push(
        "BT /F1 10 Tf 50 " +
          y +
          " Td " +
          pdfHexText(`Teklif No: ${input.quote_number}   Durum: ${input.status.toLocaleUpperCase("tr-TR")}   Versiyon: v${input.active_version}`, 400) +
          " Tj ET"
      )
      y -= 16
      for (const tLine of wrapText(`Başlık: ${input.title}`, 78)) {
        currentLines.push("BT /F1 10 Tf 50 " + y + " Td " + pdfHexText(tLine, 400) + " Tj ET")
        y -= 14
      }
      currentLines.push("BT /F1 10 Tf 50 " + y + " Td " + pdfHexText(`Geçerlilik Tarihi: ${formatDateIso(input.valid_until)}`, 400) + " Tj ET")
      y -= 14
      for (const vLine of vehicleDocumentLines(input)) {
        currentLines.push("BT /F1 10 Tf 50 " + y + " Td " + pdfHexText(vLine, 400) + " Tj ET")
        y -= 14
      }
      if (input.recipient_name) {
        for (const rLine of wrapText(`Alıcı: ${input.recipient_name}`, 78)) {
          currentLines.push("BT /F1 10 Tf 50 " + y + " Td " + pdfHexText(rLine, 400) + " Tj ET")
          y -= 14
        }
      }
      y -= 8
    }
    // Column headers within 595pt page width (x=50..545)
    currentLines.push("BT /F1 9 Tf 50 " + y + " Td " + pdfHexText("Açıklama", 400) + " Tj ET")
    currentLines.push("BT /F1 9 Tf 320 " + y + " Td " + pdfHexText("Adet", 400) + " Tj ET")
    currentLines.push("BT /F1 9 Tf 380 " + y + " Td " + pdfHexText("Birim Fiyat", 400) + " Tj ET")
    currentLines.push("BT /F1 9 Tf 465 " + y + " Td " + pdfHexText("Kalem Tutar", 400) + " Tj ET")
    y -= 14
  }

  startNewPage(0)

  for (const item of input.items) {
    const codePart = item.part_code ? `[${item.part_code}] ` : ""
    const descLines = wrapText(`${codePart}${item.description}`, 46)
    const neededHeight = descLines.length * 13 + 4
    if (y - neededHeight < 100) {
      startNewPage(pages.length)
    }
    descLines.forEach((dl, idx) => {
      currentLines.push("BT /F1 9 Tf 50 " + y + " Td " + pdfHexText(dl, 400) + " Tj ET")
      if (idx === 0) {
        currentLines.push("BT /F1 9 Tf 320 " + y + " Td " + pdfHexText(`x${item.quantity}`, 400) + " Tj ET")
        currentLines.push("BT /F1 9 Tf 380 " + y + " Td " + pdfHexText(formatTry(item.unit_price_kurus), 400) + " Tj ET")
        currentLines.push("BT /F1 9 Tf 465 " + y + " Td " + pdfHexText(formatTry(item.line_total_kurus), 400) + " Tj ET")
      }
      y -= 13
    })
    y -= 4
  }

  if (y < 110) {
    startNewPage(pages.length)
  }
  y -= 8
  currentLines.push(
    "BT /F1 10 Tf 50 " +
      y +
      " Td " +
      pdfHexText(`Ara Toplam: ${formatTry(input.subtotal_kurus)}   KDV: ${formatTry(input.tax_kurus)}   Genel Toplam: ${formatTry(input.total_kurus)}`, 400) +
      " Tj ET"
  )
  if (input.notes) {
    y -= 16
    for (const nLine of wrapText(`Not: ${input.notes}`, 82)) {
      if (y < 60) startNewPage(pages.length)
      currentLines.push("BT /F1 9 Tf 50 " + y + " Td " + pdfHexText(nLine, 400) + " Tj ET")
      y -= 13
    }
  }

  if (shouldRenderDraftWatermark(input)) {
    const wm = pdfHexText((input.watermark_text || "TASLAK").slice(0, 24), 400)
    for (const pageLines of pages) {
      pageLines.push("q 0.85 0.08 0.08 rg 0.707 0.707 -0.707 0.707 180 280 cm BT /F1 54 Tf 0 0 Td " + wm + " Tj ET Q")
    }
  }

  const font400 = quoteFont400()
  const font700 = quoteFont700()
  const P = pages.length
  const objects: { body: Buffer }[] = []
  // Object numbering (1-based, append order):
  //   1 Catalog, 2 Pages, then per page: Page, Contents,
  //   then descriptor400, file400, type0400, cid400,
  //        descriptor700, file700, type0700, cid700.
  const pageObjStart = 3
  const desc400Id = pageObjStart + P * 2
  const file400Id = desc400Id + 1
  const type0400Id = file400Id + 1
  const cid400Id = type0400Id + 1
  const desc700Id = cid400Id + 1
  const file700Id = desc700Id + 1
  const type0700Id = file700Id + 1
  const cid700Id = type0700Id + 1
  const toUnicode400Id = cid700Id + 1
  const toUnicode700Id = toUnicode400Id + 1
  const widths400 = buildWidthsArray(quoteCmap400(), parseHmtxWidths1000(font400))
  const widths700 = buildWidthsArray(quoteCmap700(), parseHmtxWidths1000(font700))
  const toUnicode400 = Buffer.from(buildToUnicodeCMap(quoteCmap400()), "utf8")
  const toUnicode700 = Buffer.from(buildToUnicodeCMap(quoteCmap700()), "utf8")

  objects.push({ body: Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "utf8") })
  objects.push({
    body: Buffer.from(
      `<< /Type /Pages /Kids [${Array.from({ length: P }, (_, i) => `${pageObjStart + i * 2} 0 R`).join(" ")}] /Count ${P} >>`,
      "utf8"
    ),
  })
  for (let i = 0; i < P; i++) {
    const pageId = pageObjStart + i * 2
    const contentId = pageId + 1
    const streamBody = Buffer.from(pages[i].join("\n"), "utf8")
    objects.push({
      body: Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${type0400Id} 0 R /F2 ${type0700Id} 0 R >> >> /Contents ${contentId} 0 R >>`,
        "utf8"
      ),
    })
    objects.push({
      body: Buffer.concat([
        Buffer.from(`<< /Length ${streamBody.length} >>\nstream\n`, "utf8"),
        streamBody,
        Buffer.from(`\nendstream`, "utf8"),
      ]),
    })
  }
  objects.push({ body: Buffer.from(`<< /Type /FontDescriptor /FontName /DejaVuSans /Flags 4 /FontBBox [0 -200 1000 900] /Ascent 900 /Descent -250 /CapHeight 700 /StemV 80 /FontFile2 ${file400Id} 0 R >>`, "utf8") })
  objects.push({ body: Buffer.concat([Buffer.from(`<< /Length ${font400.length} /Length1 ${font400.length} >>\nstream\n`, "utf8"), font400, Buffer.from(`\nendstream`, "utf8")]) })
  objects.push({ body: Buffer.from(`<< /Type /Font /Subtype /Type0 /BaseFont /DejaVuSans /Encoding /Identity-H /DescendantFonts [${cid400Id} 0 R] /ToUnicode ${toUnicode400Id} 0 R >>`, "utf8") })
  objects.push({ body: Buffer.from(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /DejaVuSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc400Id} 0 R /DW 1000 /W [${widths400}] /CIDToGIDMap /Identity >>`, "utf8") })
  objects.push({ body: Buffer.from(`<< /Type /FontDescriptor /FontName /DejaVuSans-Bold /Flags 4 /FontBBox [0 -200 1000 900] /Ascent 900 /Descent -250 /CapHeight 700 /StemV 120 /FontFile2 ${file700Id} 0 R >>`, "utf8") })
  objects.push({ body: Buffer.concat([Buffer.from(`<< /Length ${font700.length} /Length1 ${font700.length} >>\nstream\n`, "utf8"), font700, Buffer.from(`\nendstream`, "utf8")]) })
  objects.push({ body: Buffer.from(`<< /Type /Font /Subtype /Type0 /BaseFont /DejaVuSans-Bold /Encoding /Identity-H /DescendantFonts [${cid700Id} 0 R] /ToUnicode ${toUnicode700Id} 0 R >>`, "utf8") })
  objects.push({ body: Buffer.from(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /DejaVuSans-Bold /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc700Id} 0 R /DW 1000 /W [${widths700}] /CIDToGIDMap /Identity >>`, "utf8") })
  objects.push({ body: Buffer.concat([Buffer.from(`<< /Length ${toUnicode400.length} >>\nstream\n`, "utf8"), toUnicode400, Buffer.from(`\nendstream`, "utf8")]) })
  objects.push({ body: Buffer.concat([Buffer.from(`<< /Length ${toUnicode700.length} >>\nstream\n`, "utf8"), toUnicode700, Buffer.from(`\nendstream`, "utf8")]) })

  const chunks: Buffer[] = []
  const offsets: number[] = [0]
  let pos = 0
  const header = Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")
  chunks.push(header)
  pos += header.length
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pos)
    const head = Buffer.from(`${i + 1} 0 obj\n`, "ascii")
    const tail = Buffer.from(`\nendobj\n`, "ascii")
    chunks.push(head, objects[i].body, tail)
    pos += head.length + objects[i].body.length + tail.length
  }
  const xrefPos = pos
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  chunks.push(Buffer.from(xref, "ascii"))
  return Buffer.concat(chunks)
}

// 5x7 minimal bitmap font for readable JPEG text rendering.
// Turkish extended glyphs are included so JPEG documents are no longer
// ASCII-lossy for İ/ı/ş/ğ/ç/ö/ü (Q18). Glyphs are column-major 5x7.
const FONT_5X7: Record<string, number[]> = {
  "İ": [0x7f, 0x49, 0x49, 0x49, 0x7f],
  "ı": [0x00, 0x44, 0x7d, 0x40, 0x00],
  "ş": [0x06, 0x49, 0x49, 0x29, 0x1e],
  "Ş": [0x46, 0x49, 0x49, 0x49, 0x31],
  "ğ": [0x3e, 0x51, 0x4a, 0x59, 0x26],
  "Ğ": [0x3e, 0x51, 0x49, 0x49, 0x7a],
  "ç": [0x0c, 0x22, 0x3f, 0x22, 0x0c],
  "Ç": [0x3e, 0x41, 0x41, 0x41, 0x22],
  "ö": [0x36, 0x49, 0x49, 0x49, 0x36],
  "Ö": [0x3e, 0x41, 0x41, 0x41, 0x3e],
  "ü": [0x0c, 0x22, 0x3f, 0x22, 0x0c],
  "Ü": [0x63, 0x14, 0x08, 0x14, 0x63],
  "â": [0x04, 0x0a, 0x11, 0x11, 0x11],
  "î": [0x00, 0x44, 0x7d, 0x40, 0x00],
  "û": [0x0c, 0x22, 0x3f, 0x22, 0x0c],
  " ": [0x00, 0x00, 0x00, 0x00, 0x00],
  "!": [0x00, 0x00, 0x5f, 0x00, 0x00],
  "\"": [0x00, 0x07, 0x00, 0x07, 0x00],
  "#": [0x14, 0x7f, 0x14, 0x7f, 0x14],
  "$": [0x24, 0x2a, 0x7f, 0x2a, 0x12],
  "%": [0x23, 0x13, 0x08, 0x64, 0x62],
  "&": [0x36, 0x49, 0x55, 0x22, 0x50],
  "'": [0x00, 0x05, 0x03, 0x00, 0x00],
  "(": [0x00, 0x1c, 0x22, 0x41, 0x00],
  ")": [0x00, 0x41, 0x22, 0x1c, 0x00],
  "*": [0x14, 0x08, 0x3e, 0x08, 0x14],
  "+": [0x08, 0x08, 0x3e, 0x08, 0x08],
  ",": [0x00, 0x50, 0x30, 0x00, 0x00],
  "-": [0x08, 0x08, 0x08, 0x08, 0x08],
  ".": [0x00, 0x60, 0x60, 0x00, 0x00],
  "/": [0x20, 0x10, 0x08, 0x04, 0x02],
  ":": [0x00, 0x36, 0x36, 0x00, 0x00],
  ";": [0x00, 0x56, 0x36, 0x00, 0x00],
  "<": [0x08, 0x14, 0x22, 0x41, 0x00],
  "=": [0x14, 0x14, 0x14, 0x14, 0x14],
  ">": [0x00, 0x41, 0x22, 0x14, 0x08],
  "?": [0x02, 0x01, 0x51, 0x09, 0x06],
  "@": [0x32, 0x49, 0x79, 0x41, 0x3e],
  "\\": [0x02, 0x04, 0x08, 0x10, 0x20],
  "^": [0x04, 0x02, 0x01, 0x02, 0x04],
  "_": [0x40, 0x40, 0x40, 0x40, 0x40],
  "`": [0x00, 0x01, 0x02, 0x04, 0x00],
  "{": [0x00, 0x08, 0x36, 0x41, 0x00],
  "|": [0x00, 0x00, 0x7f, 0x00, 0x00],
  "}": [0x00, 0x41, 0x36, 0x08, 0x00],
  "~": [0x10, 0x08, 0x08, 0x10, 0x08],
  "[": [0x00, 0x7f, 0x41, 0x41, 0x00],
  "]": [0x00, 0x41, 0x41, 0x7f, 0x00],
  "0": [0x3e, 0x51, 0x49, 0x45, 0x3e],
  "1": [0x00, 0x42, 0x7f, 0x40, 0x00],
  "2": [0x42, 0x61, 0x51, 0x49, 0x46],
  "3": [0x21, 0x41, 0x45, 0x4b, 0x31],
  "4": [0x18, 0x14, 0x12, 0x7f, 0x10],
  "5": [0x27, 0x45, 0x45, 0x45, 0x39],
  "6": [0x3c, 0x4a, 0x49, 0x49, 0x30],
  "7": [0x01, 0x71, 0x09, 0x05, 0x03],
  "8": [0x36, 0x49, 0x49, 0x49, 0x36],
  "9": [0x06, 0x49, 0x49, 0x29, 0x1e],
  A: [0x7e, 0x11, 0x11, 0x11, 0x7e],
  B: [0x7f, 0x49, 0x49, 0x49, 0x36],
  C: [0x3e, 0x41, 0x41, 0x41, 0x22],
  D: [0x7f, 0x41, 0x41, 0x22, 0x1c],
  E: [0x7f, 0x49, 0x49, 0x49, 0x41],
  F: [0x7f, 0x09, 0x09, 0x09, 0x01],
  G: [0x3e, 0x41, 0x49, 0x49, 0x7a],
  H: [0x7f, 0x08, 0x08, 0x08, 0x7f],
  I: [0x00, 0x41, 0x7f, 0x41, 0x00],
  J: [0x20, 0x40, 0x41, 0x3f, 0x01],
  K: [0x7f, 0x08, 0x14, 0x22, 0x41],
  L: [0x7f, 0x40, 0x40, 0x40, 0x40],
  M: [0x7f, 0x02, 0x0c, 0x02, 0x7f],
  N: [0x7f, 0x04, 0x08, 0x10, 0x7f],
  O: [0x3e, 0x41, 0x41, 0x41, 0x3e],
  P: [0x7f, 0x09, 0x09, 0x09, 0x06],
  Q: [0x3e, 0x41, 0x51, 0x21, 0x5e],
  R: [0x7f, 0x09, 0x19, 0x29, 0x46],
  S: [0x46, 0x49, 0x49, 0x49, 0x31],
  T: [0x01, 0x01, 0x7f, 0x01, 0x01],
  U: [0x3f, 0x40, 0x40, 0x40, 0x3f],
  V: [0x1f, 0x20, 0x40, 0x20, 0x1f],
  W: [0x3f, 0x40, 0x38, 0x40, 0x3f],
  X: [0x63, 0x14, 0x08, 0x14, 0x63],
  Y: [0x07, 0x08, 0x70, 0x08, 0x07],
  Z: [0x61, 0x51, 0x49, 0x45, 0x43],
}

function drawBitmapText(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  text: string,
  scale: number,
  color: [number, number, number]
) {
  // The bitmap font is ASCII-only; transliterate Turkish letters before lookup
  // so they remain visible instead of being rendered as blank glyphs.
  // Callers supply strings; avoid an unreachable empty-string fallback branch.
  const up = toAsciiSafe(text.toLocaleUpperCase("tr-TR"))
  let cx = x0
  for (const ch of up) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[ch.toLowerCase()] ?? FONT_5X7[" "]
    for (let col = 0; col < 5; col++) {
      const bits = glyph[col]
      for (let row = 0; row < 7; row++) {
        if ((bits >> row) & 1) {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = cx + col * scale + sx
              const py = y0 + row * scale + sy
              if (px >= 0 && px < width && py >= 0 && py < height) {
                const idx = (py * width + px) * 3
                rgb[idx] = color[0]
                rgb[idx + 1] = color[1]
                rgb[idx + 2] = color[2]
              }
            }
          }
        }
      }
    }
    cx += 6 * scale
    if (cx > width - 12) break
  }
}

/** Diagonal watermark rasterization shared with PDF semantics (45 degrees). */
function drawDiagonalWatermark(
  rgb: Uint8Array,
  width: number,
  height: number,
  text: string
) {
  const wm = String(text || "TASLAK").slice(0, 24)
  const color: [number, number, number] = [215, 32, 32]
  const scale = wm.length > 16 ? 4 : 5
  const glyphW = 6 * scale
  const glyphH = 7 * scale
  const totalW = wm.length * glyphW
  const cx = Math.floor(width / 2) - Math.floor(totalW / 2)
  const cy = Math.floor(height / 2) - Math.floor(glyphH / 2)
  for (let i = 0; i < wm.length; i++) {
    const ch = wm[i].toUpperCase()
    const glyph = FONT_5X7[ch] ?? FONT_5X7[ch.toLowerCase()] ?? FONT_5X7[" "]
    const gx = cx + i * glyphW
    for (let col = 0; col < 5; col++) {
      const bits = glyph[col]
      for (let row = 0; row < 7; row++) {
        if (!((bits >> row) & 1)) continue
        // 45-degree shear: x' = x + (centerY - y) * 0.6 keeps text readable
        // while visually diagonal like the PDF watermark.
        const px0 = gx + col * scale
        const py0 = cy + row * scale
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = px0 + sx
            const py = py0 + sy
            const dx = Math.round((cy - py) * 0.7)
            const qx = px + dx
            if (qx >= 0 && qx < width && py >= 0 && py < height) {
              const idx = (py * width + qx) * 3
              rgb[idx] = color[0]
              rgb[idx + 1] = color[1]
              rgb[idx + 2] = color[2]
            }
          }
        }
      }
    }
  }
}

// Baseline JPEG encoder with 2D-DCT + Zigzag + Huffman DC/AC
const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28,
  2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43,
  9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54,
  20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61,
  35, 36, 48, 49, 57, 58, 62, 63,
]
const STD_DC_LUM_NRCODES = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
const STD_DC_LUM_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const STD_AC_LUM_NRCODES = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d]
const STD_AC_LUM_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
]
const STD_DC_CHROM_NRCODES = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
const STD_DC_CHROM_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const STD_AC_CHROM_NRCODES = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77]
const STD_AC_CHROM_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
]

function buildHuffmanTable(nrcodes: number[], values: number[]): Array<[number, number]> {
  const table: Array<[number, number]> = []
  let code = 0
  let p = 0
  for (let k = 1; k <= 16; k++) {
    for (let j = 1; j <= nrcodes[k]; j++) {
      table[values[p]] = [code, k]
      p++
      code++
    }
    code <<= 1
  }
  return table
}

const COS_TABLE = Array.from({ length: 8 }, (_, u) =>
  Array.from({ length: 8 }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / 16))
)

function encodeRgbToJpeg(rgb: Uint8Array, width: number, height: number): Buffer {
  const dcLum = buildHuffmanTable(STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  const acLum = buildHuffmanTable(STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  const dcChr = buildHuffmanTable(STD_DC_CHROM_NRCODES, STD_DC_CHROM_VALUES)
  const acChr = buildHuffmanTable(STD_AC_CHROM_NRCODES, STD_AC_CHROM_VALUES)
  const qY = new Array(64).fill(8)
  const qC = new Array(64).fill(8)

  const out: number[] = []
  const w16 = (v: number) => out.push((v >> 8) & 0xff, v & 0xff)
  out.push(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00)
  out.push(0xff, 0xdb, 0x00, 0x84, 0x00, ...qY, 0x01, ...qC)
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08)
  w16(height)
  w16(width)
  out.push(0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01)
  const writeDht = (clsAndId: number, nr: number[], vals: number[]) => {
    out.push(0xff, 0xc4)
    w16(3 + 16 + vals.length)
    out.push(clsAndId)
    for (let i = 1; i <= 16; i++) out.push(nr[i])
    for (const v of vals) out.push(v)
  }
  writeDht(0x00, STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  writeDht(0x10, STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  writeDht(0x01, STD_DC_CHROM_NRCODES, STD_DC_CHROM_VALUES)
  writeDht(0x11, STD_AC_CHROM_NRCODES, STD_AC_CHROM_VALUES)
  out.push(0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00)

  let bitBuf = 0
  let bitPos = 0
  const writeBits = (code: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((code >> i) & 1)
      bitPos++
      if (bitPos === 8) {
        out.push(bitBuf)
        if (bitBuf === 0xff) out.push(0x00)
        bitBuf = 0
        bitPos = 0
      }
    }
  }
  const bitSize = (v: number) => {
    let a = Math.abs(v)
    let n = 0
    while (a > 0) {
      a >>= 1
      n++
    }
    return n
  }
  const writeVal = (v: number, bits: number) => writeBits(v >= 0 ? v : v + (1 << bits) - 1, bits)

  let prevY = 0
  let prevCb = 0
  let prevCr = 0
  const blkY = new Float64Array(64)
  const blkCb = new Float64Array(64)
  const blkCr = new Float64Array(64)
  const du = new Int32Array(64)

  const encodeBlock = (
    block: Float64Array,
    prevDc: number,
    dcTbl: Array<[number, number]>,
    acTbl: Array<[number, number]>,
    quant: number[],
    tmp: Float64Array
  ): number => {
    // Separable 2D-DCT (8x 1D row pass + 8x 1D col pass)
    for (let r = 0; r < 8; r++) {
      const ro = r * 8
      for (let u = 0; u < 8; u++) {
        let s = 0
        for (let x = 0; x < 8; x++) s += block[ro + x] * COS_TABLE[u][x]
        tmp[ro + u] = s * (u === 0 ? 1 / Math.SQRT2 : 1)
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        let s = 0
        for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS_TABLE[v][y]
        const coeff = 0.25 * (v === 0 ? 1 / Math.SQRT2 : 1) * s
        du[ZIGZAG[v * 8 + u]] = Math.round(coeff / quant[v * 8 + u])
      }
    }
    const dcQ = du[0]
    const diff = dcQ - prevDc
    if (diff === 0) {
      writeBits(dcTbl[0][0], dcTbl[0][1])
    } else {
      const sz = bitSize(diff)
      writeBits(dcTbl[sz][0], dcTbl[sz][1])
      writeVal(diff, sz)
    }
    let endPos = 63
    while (endPos > 0 && du[endPos] === 0) endPos--
    if (endPos === 0) {
      writeBits(acTbl[0][0], acTbl[0][1])
      return dcQ
    }
    let p = 1
    while (p <= endPos) {
      let zeros = 0
      while (p <= endPos && du[p] === 0) {
        zeros++
        p++
      }
      while (zeros >= 16) {
        writeBits(acTbl[0xf0][0], acTbl[0xf0][1])
        zeros -= 16
      }
      const val = du[p]
      const sz = bitSize(val)
      const sym = (zeros << 4) | sz
      writeBits(acTbl[sym][0], acTbl[sym][1])
      writeVal(val, sz)
      p++
    }
    if (endPos !== 63) {
      writeBits(acTbl[0][0], acTbl[0][1])
    }
    return dcQ
  }

  const tmpDct = new Float64Array(64)
  const emitFlat = (val: number, prev: number, dcTbl: Array<[number, number]>, acTbl: Array<[number, number]>, quant: number[]) => {
    const dcQ = Math.round((8 * val) / quant[0])
    const diff = dcQ - prev
    if (diff === 0) writeBits(dcTbl[0][0], dcTbl[0][1])
    else { const sz = bitSize(diff); writeBits(dcTbl[sz][0], dcTbl[sz][1]); writeVal(diff, sz) }
    writeBits(acTbl[0][0], acTbl[0][1])
    return dcQ
  }
  const stride = width * 3
  for (let by = 0; by < height; by += 8) {
    const insideY = by + 8 <= height
    for (let bx = 0; bx < width; bx += 8) {
      const baseIdx = by * stride + bx * 3
      const r0 = rgb[baseIdx], g0 = rgb[baseIdx + 1], b0 = rgb[baseIdx + 2]
      let uniform = true
      if (insideY && bx + 8 <= width) {
        for (let py = 0; py < 8 && uniform; py++) {
          let idx = baseIdx + py * stride
          for (let px = 0; px < 8; px++, idx += 3) {
            if (rgb[idx] !== r0 || rgb[idx + 1] !== g0 || rgb[idx + 2] !== b0) {
              uniform = false
              break
            }
          }
        }
      } else {
        for (let py = 0; py < 8 && uniform; py++) {
          const sy = py + by < height ? by + py : height - 1
          const rowBase = sy * stride
          for (let px = 0; px < 8; px++) {
            const sx = px + bx < width ? bx + px : width - 1
            const idx = rowBase + sx * 3
            if (rgb[idx] !== r0 || rgb[idx + 1] !== g0 || rgb[idx + 2] !== b0) {
              uniform = false
              break
            }
          }
        }
      }
      if (uniform) {
        prevY = emitFlat(0.299 * r0 + 0.587 * g0 + 0.114 * b0 - 128, prevY, dcLum, acLum, qY)
        prevCb = emitFlat(-0.16874 * r0 - 0.33126 * g0 + 0.5 * b0, prevCb, dcChr, acChr, qC)
        prevCr = emitFlat(0.5 * r0 - 0.41869 * g0 - 0.08131 * b0, prevCr, dcChr, acChr, qC)
      } else {
        for (let py = 0; py < 8; py++) {
          const sy = py + by < height ? by + py : height - 1
          const rowBase = sy * stride
          for (let px = 0; px < 8; px++) {
            const sx = px + bx < width ? bx + px : width - 1
            const idx = rowBase + sx * 3
            const r = rgb[idx], g = rgb[idx + 1], b = rgb[idx + 2]
            const k = py * 8 + px
            blkY[k] = 0.299 * r + 0.587 * g + 0.114 * b - 128
            blkCb[k] = -0.16874 * r - 0.33126 * g + 0.5 * b
            blkCr[k] = 0.5 * r - 0.41869 * g - 0.08131 * b
          }
        }
        prevY = encodeBlock(blkY, prevY, dcLum, acLum, qY, tmpDct)
        prevCb = encodeBlock(blkCb, prevCb, dcChr, acChr, qC, tmpDct)
        prevCr = encodeBlock(blkCr, prevCr, dcChr, acChr, qC, tmpDct)
      }
    }
  }

  if (bitPos > 0) writeBits((1 << (8 - bitPos)) - 1, 8 - bitPos)
  out.push(0xff, 0xd9)
  return Buffer.from(out)
}

async function encodeRgbToJpegAsync(rgb: Uint8Array, width: number, height: number): Promise<Buffer> {
  // Yield once per 16 block rows so large 100-item documents never stall the HTTP event loop
  const dcLum = buildHuffmanTable(STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  const acLum = buildHuffmanTable(STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  const dcChr = buildHuffmanTable(STD_DC_CHROM_NRCODES, STD_DC_CHROM_VALUES)
  const acChr = buildHuffmanTable(STD_AC_CHROM_NRCODES, STD_AC_CHROM_VALUES)
  const qY = new Array(64).fill(8)
  const qC = new Array(64).fill(8)

  const out: number[] = []
  const w16 = (v: number) => out.push((v >> 8) & 0xff, v & 0xff)
  out.push(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00)
  out.push(0xff, 0xdb, 0x00, 0x84, 0x00, ...qY, 0x01, ...qC)
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08)
  w16(height)
  w16(width)
  out.push(0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01)
  const writeDht = (clsAndId: number, nr: number[], vals: number[]) => {
    out.push(0xff, 0xc4)
    w16(3 + 16 + vals.length)
    out.push(clsAndId)
    for (let i = 1; i <= 16; i++) out.push(nr[i])
    for (const v of vals) out.push(v)
  }
  writeDht(0x00, STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  writeDht(0x10, STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  writeDht(0x01, STD_DC_CHROM_NRCODES, STD_DC_CHROM_VALUES)
  writeDht(0x11, STD_AC_CHROM_NRCODES, STD_AC_CHROM_VALUES)
  out.push(0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00)

  let bitBuf = 0
  let bitPos = 0
  const writeBits = (code: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf = (bitBuf << 1) | ((code >> i) & 1)
      bitPos++
      if (bitPos === 8) {
        out.push(bitBuf)
        if (bitBuf === 0xff) out.push(0x00)
        bitBuf = 0
        bitPos = 0
      }
    }
  }
  const bitSize = (v: number) => {
    let a = Math.abs(v)
    let n = 0
    while (a > 0) {
      a >>= 1
      n++
    }
    return n
  }
  const writeVal = (v: number, bits: number) => writeBits(v >= 0 ? v : v + (1 << bits) - 1, bits)

  let prevY = 0
  let prevCb = 0
  let prevCr = 0
  const blkY = new Float64Array(64)
  const blkCb = new Float64Array(64)
  const blkCr = new Float64Array(64)
  const du = new Int32Array(64)
  const tmpDct = new Float64Array(64)

  const encodeBlock = (
    block: Float64Array,
    prevDc: number,
    dcTbl: Array<[number, number]>,
    acTbl: Array<[number, number]>,
    quant: number[]
  ): number => {
    for (let r = 0; r < 8; r++) {
      const ro = r * 8
      for (let u = 0; u < 8; u++) {
        let s = 0
        for (let x = 0; x < 8; x++) s += block[ro + x] * COS_TABLE[u][x]
        tmpDct[ro + u] = s * (u === 0 ? 1 / Math.SQRT2 : 1)
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        let s = 0
        for (let y = 0; y < 8; y++) s += tmpDct[y * 8 + u] * COS_TABLE[v][y]
        const coeff = 0.25 * (v === 0 ? 1 / Math.SQRT2 : 1) * s
        du[ZIGZAG[v * 8 + u]] = Math.round(coeff / quant[v * 8 + u])
      }
    }
    const dcQ = du[0]
    const diff = dcQ - prevDc
    if (diff === 0) {
      writeBits(dcTbl[0][0], dcTbl[0][1])
    } else {
      const sz = bitSize(diff)
      writeBits(dcTbl[sz][0], dcTbl[sz][1])
      writeVal(diff, sz)
    }
    let endPos = 63
    while (endPos > 0 && du[endPos] === 0) endPos--
    if (endPos === 0) {
      writeBits(acTbl[0][0], acTbl[0][1])
      return dcQ
    }
    let p = 1
    while (p <= endPos) {
      let zeros = 0
      while (p <= endPos && du[p] === 0) {
        zeros++
        p++
      }
      while (zeros >= 16) {
        writeBits(acTbl[0xf0][0], acTbl[0xf0][1])
        zeros -= 16
      }
      const val = du[p]
      const sz = bitSize(val)
      const sym = (zeros << 4) | sz
      writeBits(acTbl[sym][0], acTbl[sym][1])
      writeVal(val, sz)
      p++
    }
    if (endPos !== 63) {
      writeBits(acTbl[0][0], acTbl[0][1])
    }
    return dcQ
  }

  const emitFlat = (val: number, prev: number, dcTbl: Array<[number, number]>, acTbl: Array<[number, number]>, quant: number[]) => {
    const dcQ = Math.round((8 * val) / quant[0])
    const diff = dcQ - prev
    if (diff === 0) writeBits(dcTbl[0][0], dcTbl[0][1])
    else { const sz = bitSize(diff); writeBits(dcTbl[sz][0], dcTbl[sz][1]); writeVal(diff, sz) }
    writeBits(acTbl[0][0], acTbl[0][1])
    return dcQ
  }
  const stride = width * 3
  let rowIdx = 0
  for (let by = 0; by < height; by += 8) {
    const insideY = by + 8 <= height
    for (let bx = 0; bx < width; bx += 8) {
      const baseIdx = by * stride + bx * 3
      const r0 = rgb[baseIdx], g0 = rgb[baseIdx + 1], b0 = rgb[baseIdx + 2]
      let uniform = true
      if (insideY && bx + 8 <= width) {
        for (let py = 0; py < 8 && uniform; py++) {
          let idx = baseIdx + py * stride
          for (let px = 0; px < 8; px++, idx += 3) {
            if (rgb[idx] !== r0 || rgb[idx + 1] !== g0 || rgb[idx + 2] !== b0) {
              uniform = false
              break
            }
          }
        }
      } else {
        for (let py = 0; py < 8 && uniform; py++) {
          const sy = py + by < height ? by + py : height - 1
          const rowBase = sy * stride
          for (let px = 0; px < 8; px++) {
            const sx = px + bx < width ? bx + px : width - 1
            const idx = rowBase + sx * 3
            if (rgb[idx] !== r0 || rgb[idx + 1] !== g0 || rgb[idx + 2] !== b0) {
              uniform = false
              break
            }
          }
        }
      }
      if (uniform) {
        prevY = emitFlat(0.299 * r0 + 0.587 * g0 + 0.114 * b0 - 128, prevY, dcLum, acLum, qY)
        prevCb = emitFlat(-0.16874 * r0 - 0.33126 * g0 + 0.5 * b0, prevCb, dcChr, acChr, qC)
        prevCr = emitFlat(0.5 * r0 - 0.41869 * g0 - 0.08131 * b0, prevCr, dcChr, acChr, qC)
      } else {
        for (let py = 0; py < 8; py++) {
          const sy = py + by < height ? by + py : height - 1
          const rowBase = sy * stride
          for (let px = 0; px < 8; px++) {
            const sx = px + bx < width ? bx + px : width - 1
            const idx = rowBase + sx * 3
            const r = rgb[idx], g = rgb[idx + 1], b = rgb[idx + 2]
            const k = py * 8 + px
            blkY[k] = 0.299 * r + 0.587 * g + 0.114 * b - 128
            blkCb[k] = -0.16874 * r - 0.33126 * g + 0.5 * b
            blkCr[k] = 0.5 * r - 0.41869 * g - 0.08131 * b
          }
        }
        prevY = encodeBlock(blkY, prevY, dcLum, acLum, qY)
        prevCb = encodeBlock(blkCb, prevCb, dcChr, acChr, qC)
        prevCr = encodeBlock(blkCr, prevCr, dcChr, acChr, qC)
      }
    }
    rowIdx++
    if (rowIdx % 16 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }

  if (bitPos > 0) writeBits((1 << (8 - bitPos)) - 1, 8 - bitPos)
  out.push(0xff, 0xd9)
  return Buffer.from(out)
}

function buildQuoteRgbRaster(input: QuoteRenderInput): { rgb: Uint8Array; width: number; height: number } {
  const width = 640
  const wrappedItems = input.items.map((item) => {
    const codePart = item.part_code ? `[${item.part_code}] ` : ""
    const lines = wrapText(`${codePart}${item.description}`, 48)
    return {
      lines,
      priceSummary: `${item.quantity} x ${formatTry(item.unit_price_kurus)} = ${formatTry(item.line_total_kurus)}`,
    }
  })
  const companyLines = input.company_legal_name ? wrapText(`${input.company_legal_name}`, 48) : []
  const companyAddrLines = input.company_address ? wrapText(`${input.company_address}`, 48) : []
  const companyMeta = [
    input.company_tax_identifier ? `VERGI NO: ${input.company_tax_identifier}` : null,
    input.company_phone ? `TEL: ${input.company_phone}` : null,
  ].filter(Boolean) as string[]
  const titleLines = wrapText(`BAŞLIK: ${input.title}`, 48)
  const recipientLines = input.recipient_name ? wrapText(`ALICI: ${input.recipient_name}`, 48) : []
  const vehicleLines = vehicleDocumentLines(input).flatMap((l) => wrapText(l.toUpperCase(), 48))
  const noteLines = input.notes ? wrapText(`NOT: ${input.notes}`, 48) : []
  const companyBlockRows = companyLines.length + companyAddrLines.length + companyMeta.length
  const totalItemRows = wrappedItems.reduce((acc, it) => acc + it.lines.length + 1, 0)
  const itemsStartY = 90 + companyBlockRows * 20 + titleLines.length * 20 + recipientLines.length * 20 + vehicleLines.length * 20
  const notesHeight = noteLines.length > 0 ? noteLines.length * 20 + 12 : 0
  const rawHeight = Math.max(480, itemsStartY + totalItemRows * 20 + notesHeight + 96)
  const height = Math.ceil(rawHeight / 8) * 8
  const rgb = new Uint8Array(width * height * 3)
  rgb.fill(255)

  // Header bar
  for (let y = 0; y < 44; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      rgb[idx] = 24
      rgb[idx + 1] = 36
      rgb[idx + 2] = 56
    }
  }
  drawBitmapText(rgb, width, height, 16, 14, `DOĞRUADRES TEKLİF: ${input.quote_number} (V${input.active_version})`, 2, [255, 255, 255])

  let cy = 58
  for (const cLine of companyLines) {
    drawBitmapText(rgb, width, height, 16, cy, cLine, 2, [17, 24, 39])
    cy += 20
  }
  for (const cLine of companyAddrLines) {
    drawBitmapText(rgb, width, height, 16, cy, cLine, 2, [55, 65, 81])
    cy += 20
  }
  for (const mLine of companyMeta) {
    drawBitmapText(rgb, width, height, 16, cy, mLine, 2, [55, 65, 81])
    cy += 20
  }
  for (const tLine of titleLines) {
    drawBitmapText(rgb, width, height, 16, cy, tLine, 2, [20, 24, 32])
    cy += 20
  }
  cy += 2
  drawBitmapText(rgb, width, height, 16, cy, `DURUM: ${input.status.toLocaleUpperCase("tr-TR")}  GEÇERLİLİK: ${formatDateIso(input.valid_until)}`, 2, [55, 65, 81])
  cy += 22
  for (const rLine of recipientLines) {
    drawBitmapText(rgb, width, height, 16, cy, rLine, 2, [55, 65, 81])
    cy += 20
  }
  for (const vLine of vehicleLines) {
    drawBitmapText(rgb, width, height, 16, cy, vLine, 2, [55, 65, 81])
    cy += 20
  }

  cy += 8
  for (const item of wrappedItems) {
    for (const line of item.lines) {
      drawBitmapText(rgb, width, height, 20, cy, line, 2, [31, 41, 55])
      cy += 20
    }
    drawBitmapText(rgb, width, height, 28, cy, item.priceSummary, 2, [55, 65, 81])
    cy += 20
  }

  if (noteLines.length > 0) {
    cy += 6
    for (const nLine of noteLines) {
      drawBitmapText(rgb, width, height, 16, cy, nLine, 2, [55, 65, 81])
      cy += 20
    }
  }

  drawBitmapText(
    rgb,
    width,
    height,
    16,
    height - 58,
    `ARA: ${formatTry(input.subtotal_kurus)}  KDV: ${formatTry(input.tax_kurus)}`,
    2,
    [31, 41, 55]
  )
  drawBitmapText(rgb, width, height, 16, height - 34, `GENEL TOPLAM: ${formatTry(input.total_kurus)}`, 2, [17, 24, 39])

  if (shouldRenderDraftWatermark(input)) {
    drawDiagonalWatermark(rgb, width, height, input.watermark_text || "TASLAK")
  }

  return { rgb, width, height }
}

export function renderQuoteJpg(input: QuoteRenderInput): Buffer {
  const { rgb, width, height } = buildQuoteRgbRaster(input)
  return encodeRgbToJpeg(rgb, width, height)
}

export async function renderQuoteJpgAsync(input: QuoteRenderInput): Promise<Buffer> {
  const { rgb, width, height } = buildQuoteRgbRaster(input)
  return encodeRgbToJpegAsync(rgb, width, height)
}
