import { z } from "zod"

/** REH-K10 (Slice 5, #775) + REH-050 (#770): safe CSV/XLSX import parsing.
 * No new dependencies: a bounded, dependency-free CSV reader plus the
 * zero-dependency XLSX reader in import-xlsx.ts.
 * Security rules:
 * - Hard byte/row limits before parsing (resource exhaustion).
 * - Formula-leading cells (=, +, -, @) are rejected as unsafe text
 *   (a leading '+' followed by digits is a phone number, not a formula).
 * - CSV parsing is quote-aware for comma AND semicolon delimiters:
 *   delimiters/newlines inside quoted fields are data, never separators.
 * - XLSX payloads never reach this parser; import-xlsx.ts enforces zip
 *   entry/uncompressed-size caps and rejects macros/external links/formulas.
 * Import never overwrites existing records, never auto-links Persons and
 * never creates Organization/Membership/permissions.
 */

export const IMPORT_MAX_BYTES = 1_048_576 // 1 MiB
export const IMPORT_MAX_ROWS = 500
export const IMPORT_MAX_COLUMNS = 20

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phoneRegex = /^\+?[0-9][0-9\s().-]{5,39}$/

const importRowSchema = z
  .object({
    display_name: z.string().trim().min(1).max(160),
    card_kind: z.enum(["person", "company", "unknown"]).optional(),
    first_name: z.string().trim().max(80).optional(),
    last_name: z.string().trim().max(80).optional(),
    legal_name: z.string().trim().max(160).optional(),
    contact_type: z.enum(["customer", "supplier", "employee", "other"]).optional(),
    business_email: z.string().trim().max(254).optional(),
    business_phone: z.string().trim().max(40).optional(),
    company_alias: z.string().trim().max(80).optional(),
    tax_office: z.string().trim().max(120).optional(),
    tax_number: z.string().trim().max(32).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict()

export type ImportColumnMap = {
  display_name?: string
  first_name?: string
  last_name?: string
  legal_name?: string
  contact_type?: string
  business_email?: string
  business_phone?: string
  company_alias?: string
  tax_office?: string
  tax_number?: string
  notes?: string
}

export type ImportRowResult =
  | { line: number; status: "valid"; values: z.infer<typeof importRowSchema> }
  | { line: number; status: "invalid"; errors: string[] }
  | { line: number; status: "unsafe"; errors: string[] }

const UNSAFE_PREFIXES = ["=", "-", "@", "\t=", "\r="]

function isUnsafeCell(value: string): boolean {
  const trimmed = value.trimStart()
  // A leading '+' followed by digits is an international phone number, not
  // a spreadsheet formula; any other '+'-prefixed text stays unsafe.
  if (trimmed.startsWith("+")) {
    return !/^\+[0-9][0-9\s().-]*$/.test(trimmed)
  }
  return UNSAFE_PREFIXES.some((p) => trimmed.startsWith(p))
}

/** RFC4180-style CSV parser for comma or semicolon delimiters.
 * A quote only opens a quoted section at the very start of a field;
 * doubled quotes inside quoted sections are escaped quotes. Delimiters
 * and newlines inside quoted fields are data, never separators, so e.g.
 * `"Yedek parça; bakım"` stays one field under a semicolon delimiter. */
export function parseCsvText(text: string, delimiter: "," | ";" = ","): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  let fieldStarted = false
  let i = 0
  const pushField = () => {
    row.push(field)
    field = ""
    fieldStarted = false
  }
  const pushRow = () => {
    pushField()
    rows.push(row)
    row = []
  }
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"' && !fieldStarted) {
      inQuotes = true
      fieldStarted = true
      i++
      continue
    }
    if (ch === delimiter) {
      pushField()
      i++
      continue
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i++
      pushRow()
      i++
      continue
    }
    if (ch === "\n") {
      pushRow()
      i++
      continue
    }
    field += ch
    fieldStarted = true
    i++
  }
  if (inQuotes) throw new Error("IMPORT_CSV_UNTERMINATED_QUOTE")
  if (field.length > 0 || row.length > 0 || fieldStarted) pushRow()
  return rows.filter((r) => r.some((c) => c.trim().length > 0))
}

export function detectDelimiter(sample: string): "," | ";" {
  // Count only unquoted delimiters on the first logical line so quoted
  // semicolons/commas cannot flip the detected delimiter.
  const firstLine = sample.split(/\r\n|\n|\r/, 1)[0] ?? ""
  let commas = 0
  let semicolons = 0
  let inQuotes = false
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i]
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i++
      else inQuotes = !inQuotes
      continue
    }
    if (inQuotes) continue
    if (ch === ",") commas++
    else if (ch === ";") semicolons++
  }
  return semicolons > commas ? ";" : ","
}

export function parseCsvWithDelimiter(text: string): { rows: string[][]; delimiter: "," | ";" } {
  const delimiter = detectDelimiter(text)
  return { rows: parseCsvText(text, delimiter), delimiter }
}

export function validateImportRows(
  rows: string[][],
  columnMap: ImportColumnMap
): { headers: string[]; results: ImportRowResult[] } {
  if (rows.length === 0) return { headers: [], results: [] }
  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim())
  if (headers.length > IMPORT_MAX_COLUMNS) {
    throw new Error("IMPORT_TOO_MANY_COLUMNS")
  }
  const fieldIndexes = new Map<string, number>()
  for (const [field, header] of Object.entries(columnMap)) {
    if (!header) continue
    const idx = headers.indexOf(header)
    if (idx >= 0) fieldIndexes.set(field, idx)
  }
  const results: ImportRowResult[] = []
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]
    const line = r + 1
    if (cells.some(isUnsafeCell)) {
      results.push({ line, status: "unsafe", errors: ["Formül içeren hücreler içe aktarma için güvenli değildir"] })
      continue
    }
    const raw: Record<string, string> = {}
    for (const [field, idx] of fieldIndexes) {
      const value = (cells[idx] ?? "").trim()
      if (value) raw[field] = value
    }
    const parsed = importRowSchema.safeParse(raw)
    if (!parsed.success) {
      results.push({ line, status: "invalid", errors: parsed.error.issues.map((i) => i.message) })
      continue
    }
    const v = parsed.data
    const errors: string[] = []
    if (v.business_email && !emailRegex.test(v.business_email)) errors.push("Geçerli bir e-posta girin")
    if (v.business_phone && !phoneRegex.test(v.business_phone)) errors.push("Geçerli bir telefon girin")
    if (v.card_kind === "person" && (!v.first_name || !v.last_name)) errors.push("Gerçek kişi kartında ad ve soyad zorunludur")
    if (v.card_kind === "company" && !v.legal_name) errors.push("Şirket kartında ticari unvan zorunludur")
    if (errors.length > 0) {
      results.push({ line, status: "invalid", errors })
      continue
    }
    results.push({ line, status: "valid", values: v })
  }
  return { headers, results }
}

export function assertImportWithinLimits(byteLength: number, rowCount: number): void {
  if (byteLength > IMPORT_MAX_BYTES) throw new Error("IMPORT_FILE_TOO_LARGE")
  if (rowCount > IMPORT_MAX_ROWS + 1) throw new Error("IMPORT_TOO_MANY_ROWS")
}
