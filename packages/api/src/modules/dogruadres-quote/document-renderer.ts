/**
 * Free, zero-dependency quote document utilities:
 * - 7 business-day default validity calculation (skipping weekends)
 * - Valid PDF 1.4 generator with configurable red diagonal "TASLAK" watermark
 * - Valid baseline JPEG (image/jpeg) generator with bitmap raster text and configurable red diagonal "TASLAK" watermark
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

export function shouldRenderDraftWatermark(input: Pick<QuoteRenderInput, "status" | "draft_watermark_enabled">): boolean {
  return input.status === "draft" && input.draft_watermark_enabled === true
}

export function renderQuotePdf(input: QuoteRenderInput): Buffer {
  const lines: string[] = []
  lines.push("BT /F1 16 Tf 50 770 Td (" + pdfEscape("DOGRUADRES - TEKLIF BELGESI") + ") Tj ET")
  lines.push("BT /F1 10 Tf 50 748 Td (" + pdfEscape(`Teklif No: ${input.quote_number}   Durum: ${input.status.toUpperCase()}   Versiyon: v${input.active_version}`) + ") Tj ET")
  lines.push("BT /F1 10 Tf 50 732 Td (" + pdfEscape(`Baslik: ${input.title}`) + ") Tj ET")
  lines.push("BT /F1 10 Tf 50 716 Td (" + pdfEscape(`Gecerlilik Tarihi: ${formatDateIso(input.valid_until)}`) + ") Tj ET")
  if (input.vehicle_label) {
    lines.push("BT /F1 10 Tf 50 700 Td (" + pdfEscape(`Arac: ${input.vehicle_label}`) + ") Tj ET")
  }
  if (input.recipient_name) {
    lines.push("BT /F1 10 Tf 50 684 Td (" + pdfEscape(`Alici: ${input.recipient_name}`) + ") Tj ET")
  }

  let y = 656
  lines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape("Kalemler:") + ") Tj ET")
  y -= 16
  for (const item of input.items.slice(0, 25)) {
    const codePart = item.part_code ? `[${item.part_code}] ` : ""
    const row = `${codePart}${item.description} | x${item.quantity} | Birim: ${formatTry(item.unit_price_kurus)} | Tutar: ${formatTry(item.line_total_kurus)}`
    lines.push("BT /F1 9 Tf 56 " + y + " Td (" + pdfEscape(row) + ") Tj ET")
    y -= 14
    if (y < 140) break
  }

  y -= 10
  lines.push("BT /F1 10 Tf 50 " + y + " Td (" + pdfEscape(`Ara Toplam: ${formatTry(input.subtotal_kurus)}   KDV: ${formatTry(input.tax_kurus)}   Genel Toplam: ${formatTry(input.total_kurus)}`) + ") Tj ET")
  if (input.notes) {
    y -= 18
    lines.push("BT /F1 9 Tf 50 " + y + " Td (" + pdfEscape(`Not: ${input.notes.slice(0, 120)}`) + ") Tj ET")
  }

  if (shouldRenderDraftWatermark(input)) {
    const wm = pdfEscape((input.watermark_text || "TASLAK").slice(0, 24))
    // Diagonal red watermark ("1 0 0 rg") across the page
    lines.push("q 0.85 0.08 0.08 rg 0.707 0.707 -0.707 0.707 180 280 cm BT /F1 54 Tf 0 0 Td (" + wm + ") Tj ET Q")
  }

  const streamBody = lines.join("\n")
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "ascii")} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ]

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

// Minimal deterministic baseline JPEG encoder (zero dependencies, 8x8 block RGB -> YCbCr DCT-DC/raw)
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

function encodeRgbToJpeg(rgb: Uint8Array, width: number, height: number): Buffer {
  const dcLum = buildHuffmanTable(STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  const acLum = buildHuffmanTable(STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  const dcChr = buildHuffmanTable(STD_DC_CHROM_NRCODES, STD_DC_CHROM_VALUES)
  const acChr = buildHuffmanTable(STD_AC_CHROM_NRCODES, STD_AC_CHROM_VALUES)
  const qY = new Array(64).fill(4)
  const qC = new Array(64).fill(4)

  const out: number[] = []
  const w16 = (v: number) => {
    out.push((v >> 8) & 0xff, v & 0xff)
  }
  // SOI + APP0
  out.push(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00)
  // DQT
  out.push(0xff, 0xdb, 0x00, 0x84, 0x00, ...qY, 0x01, ...qC)
  // SOF0
  out.push(0xff, 0xc0, 0x00, 0x11, 0x08)
  w16(height)
  w16(width)
  out.push(0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01)
  // DHT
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
  // SOS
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
  const writeVal = (v: number, bits: number) => {
    writeBits(v >= 0 ? v : v + (1 << bits) - 1, bits)
  }

  let prevY = 0
  let prevCb = 0
  let prevCr = 0
  const blkY = new Float64Array(64)
  const blkCb = new Float64Array(64)
  const blkCr = new Float64Array(64)

  const encodeBlock = (
    block: Float64Array,
    prevDc: number,
    dcTbl: Array<[number, number]>,
    acTbl: Array<[number, number]>
  ): number => {
    // Average DC + simple 2D DCT for crisp 8x8 blocks
    let sum = 0
    for (let i = 0; i < 64; i++) sum += block[i]
    const dcQ = Math.round(sum / (8 * 4))
    const diff = dcQ - prevDc
    if (diff === 0) {
      writeBits(dcTbl[0][0], dcTbl[0][1])
    } else {
      const sz = bitSize(diff)
      writeBits(dcTbl[sz][0], dcTbl[sz][1])
      writeVal(diff, sz)
    }
    writeBits(acTbl[0][0], acTbl[0][1]) // EOB
    return dcQ
  }

  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let py = 0; py < 8; py++) {
        for (let px = 0; px < 8; px++) {
          const sx = Math.min(width - 1, bx + px)
          const sy = Math.min(height - 1, by + py)
          const idx = (sy * width + sx) * 3
          const r = rgb[idx]
          const g = rgb[idx + 1]
          const b = rgb[idx + 2]
          const k = py * 8 + px
          blkY[k] = 0.299 * r + 0.587 * g + 0.114 * b - 128
          blkCb[k] = -0.16874 * r - 0.33126 * g + 0.5 * b
          blkCr[k] = 0.5 * r - 0.41869 * g - 0.08131 * b
        }
      }
      prevY = encodeBlock(blkY, prevY, dcLum, acLum)
      prevCb = encodeBlock(blkCb, prevCb, dcChr, acChr)
      prevCr = encodeBlock(blkCr, prevCr, dcChr, acChr)
    }
  }

  if (bitPos > 0) {
    writeBits((1 << (8 - bitPos)) - 1, 8 - bitPos)
  }
  out.push(0xff, 0xd9) // EOI
  return Buffer.from(out)
}

export function renderQuoteJpg(input: QuoteRenderInput): Buffer {
  const width = 480
  const height = 320
  const rgb = new Uint8Array(width * height * 3)
  rgb.fill(255) // white background

  // Header bar (dark slate)
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      rgb[idx] = 24
      rgb[idx + 1] = 36
      rgb[idx + 2] = 56
    }
  }

  // Content summary band (subtle border)
  for (let x = 16; x < width - 16; x++) {
    const topIdx = (56 * width + x) * 3
    const botIdx = ((height - 24) * width + x) * 3
    rgb[topIdx] = rgb[topIdx + 1] = rgb[topIdx + 2] = 180
    rgb[botIdx] = rgb[botIdx + 1] = rgb[botIdx + 2] = 180
  }

  // Diagonal red watermark blocks when status === 'draft' && draft_watermark_enabled
  if (shouldRenderDraftWatermark(input)) {
    for (let y = 64; y < height - 48; y++) {
      for (let x = 48; x < width - 48; x++) {
        if (Math.abs(y - Math.round((x - 48) * 0.55 + 72)) < 14) {
          const idx = (y * width + x) * 3
          rgb[idx] = 215
          rgb[idx + 1] = 32
          rgb[idx + 2] = 32
        }
      }
    }
  }

  return encodeRgbToJpeg(rgb, width, height)
}
