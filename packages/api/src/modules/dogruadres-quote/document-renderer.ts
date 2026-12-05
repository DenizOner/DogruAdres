/**
 * Free, zero-dependency quote document utilities:
 * - 7 business-day default validity calculation (skipping weekends)
 * - Multi-page PDF 1.4 generator with line-wrapped item descriptions, aligned price columns, and configurable red diagonal "TASLAK" watermark
 * - Baseline JPEG (image/jpeg) generator with 5x7 bitmap font rendering quote content + configurable red diagonal "TASLAK" watermark
 */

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
  recipient_name?: string | null
  notes?: string | null
  items: QuoteRenderItem[]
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
    .replace(/[ğĞüÜşŞıİöÖçÇ]/g, (ch) => map[ch] || ch)
    .replace(/[^\x20-\x7E]/g, " ")
}

function pdfEscape(text: string): string {
  return toAsciiSafe(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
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
  const clean = toAsciiSafe(text).trim()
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

export function renderQuotePdf(input: QuoteRenderInput): Buffer {
  const pages: string[][] = []
  let currentLines: string[] = []
  let y = 770

  const startNewPage = (pageIndex: number) => {
    currentLines = []
    pages.push(currentLines)
    y = 770
    currentLines.push(
      "BT /F1 15 Tf 50 770 Td (" +
        pdfEscape(pageIndex === 0 ? "DOGRUADRES - TEKLIF BELGESI" : `DOGRUADRES - TEKLIF (${input.quote_number} devami)`) +
        ") Tj ET"
    )
    y = 748
    if (pageIndex === 0) {
      currentLines.push(
        "BT /F1 10 Tf 50 " +
          y +
          " Td (" +
          pdfEscape(`Teklif No: ${input.quote_number}   Durum: ${input.status.toUpperCase()}   Versiyon: v${input.active_version}`) +
          ") Tj ET"
      )
      y -= 16
      for (const tLine of wrapText(`Baslik: ${input.title}`, 78)) {
        currentLines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape(tLine) + ") Tj ET")
        y -= 14
      }
      currentLines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape(`Gecerlilik Tarihi: ${formatDateIso(input.valid_until)}`) + ") Tj ET")
      y -= 14
      if (input.vehicle_label) {
        currentLines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape(`Arac: ${input.vehicle_label}`) + ") Tj ET")
        y -= 14
      }
      if (input.recipient_name) {
        for (const rLine of wrapText(`Alici: ${input.recipient_name}`, 78)) {
          currentLines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape(rLine) + ") Tj ET")
          y -= 14
        }
      }
      y -= 8
    }
    // Column headers within 595pt page width (x=50..545)
    currentLines.push("BT /F1 9 Tf 50 " + y + " Td (" + pdfEscape("Aciklama") + ") Tj ET")
    currentLines.push("BT /F1 9 Tf 320 " + y + " Td (" + pdfEscape("Adet") + ") Tj ET")
    currentLines.push("BT /F1 9 Tf 380 " + y + " Td (" + pdfEscape("Birim Fiyat") + ") Tj ET")
    currentLines.push("BT /F1 9 Tf 465 " + y + " Td (" + pdfEscape("Kalem Tutar") + ") Tj ET")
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
      currentLines.push("BT /F1 9 Tf 50 " + y + " Td (" + pdfEscape(dl) + ") Tj ET")
      if (idx === 0) {
        currentLines.push("BT /F1 9 Tf 320 " + y + " Td (" + pdfEscape(`x${item.quantity}`) + ") Tj ET")
        currentLines.push("BT /F1 9 Tf 380 " + y + " Td (" + pdfEscape(formatTry(item.unit_price_kurus)) + ") Tj ET")
        currentLines.push("BT /F1 9 Tf 465 " + y + " Td (" + pdfEscape(formatTry(item.line_total_kurus)) + ") Tj ET")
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
      " Td (" +
      pdfEscape(`Ara Toplam: ${formatTry(input.subtotal_kurus)}   KDV: ${formatTry(input.tax_kurus)}   Genel Toplam: ${formatTry(input.total_kurus)}`) +
      ") Tj ET"
  )
  if (input.notes) {
    y -= 16
    for (const nLine of wrapText(`Not: ${input.notes}`, 82)) {
      if (y < 60) startNewPage(pages.length)
      currentLines.push("BT /F1 9 Tf 50 " + y + " Td (" + pdfEscape(nLine) + ") Tj ET")
      y -= 13
    }
  }

  if (shouldRenderDraftWatermark(input)) {
    const wm = pdfEscape((input.watermark_text || "TASLAK").slice(0, 24))
    for (const pageLines of pages) {
      pageLines.push("q 0.85 0.08 0.08 rg 0.707 0.707 -0.707 0.707 180 280 cm BT /F1 54 Tf 0 0 Td (" + wm + ") Tj ET Q")
    }
  }

  // Object layout:
  // 1: Catalog, 2: Pages, 3: Font, then per page i: pageObj (4 + 2*i) and contentObj (5 + 2*i)
  const objects: string[] = []
  const pageIds: number[] = []
  for (let i = 0; i < pages.length; i++) {
    pageIds.push(4 + i * 2)
  }
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`)
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n")

  for (let i = 0; i < pages.length; i++) {
    const pageId = 4 + i * 2
    const contentId = 5 + i * 2
    const streamBody = pages[i].join("\n")
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    )
    objects.push(`${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "ascii")} >>\nstream\n${streamBody}\nendstream\nendobj\n`)
  }

  let pdf = "%PDF-1.4\n"
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "ascii"))
    pdf += obj
  }
  const xrefPos = Buffer.byteLength(pdf, "ascii")
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  return Buffer.from(pdf, "ascii")
}

// 5x7 minimal bitmap font for readable JPEG text rendering (uppercase/ASCII)
const FONT_5X7: Record<string, number[]> = {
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
  const up = toAsciiSafe(text).toUpperCase()
  let cx = x0
  for (const ch of up) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[" "]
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
      priceSummary: `X${item.quantity} | ${formatTry(item.line_total_kurus)}`,
    }
  })
  const titleLines = wrapText(`BASLIK: ${input.title}`, 48)
  const recipientLines = input.recipient_name ? wrapText(`ALICI: ${input.recipient_name}`, 48) : []
  const noteLines = input.notes ? wrapText(`NOT: ${input.notes}`, 48) : []
  const totalItemRows = wrappedItems.reduce((acc, it) => acc + it.lines.length + 1, 0)
  const itemsStartY = 90 + titleLines.length * 20 + recipientLines.length * 20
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
  drawBitmapText(rgb, width, height, 16, 14, `DOGRUADRES TEKLIF: ${input.quote_number} (V${input.active_version})`, 2, [255, 255, 255])

  let cy = 58
  for (const tLine of titleLines) {
    drawBitmapText(rgb, width, height, 16, cy, tLine, 2, [20, 24, 32])
    cy += 20
  }
  cy += 2
  drawBitmapText(rgb, width, height, 16, cy, `DURUM: ${input.status}  GECERLILIK: ${formatDateIso(input.valid_until)}`, 2, [55, 65, 81])
  cy += 22
  for (const rLine of recipientLines) {
    drawBitmapText(rgb, width, height, 16, cy, rLine, 2, [55, 65, 81])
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
    const wmText = (input.watermark_text || "TASLAK").slice(0, 16)
    drawBitmapText(rgb, width, height, 150, Math.floor(height / 2) - 20, wmText, 5, [215, 32, 32])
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
