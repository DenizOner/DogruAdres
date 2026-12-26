import { z } from "zod"

export const quoteItemInputSchema = z
  .object({
    description: z.string().trim().min(1).max(200),
    part_code: z.string().trim().max(64).nullable().optional(),
    quantity: z.number().int().min(1).max(100000),
    unit_price_kurus: z.number().int().min(0).max(1000000000),
    tax_rate_bps: z.number().int().min(0).max(10000).optional(),
  })
  .strict()

export type NormalizedQuoteItem = {
  description: string
  part_code: string | null
  quantity: number
  unit_price_kurus: number
  tax_rate_bps: number
  line_total_kurus: number
}

export const MAX_PG_INT4 = 2147483647

export function normalizeQuoteItems(raw: unknown): {
  items: NormalizedQuoteItem[]
  subtotal_kurus: number
  tax_kurus: number
  total_kurus: number
} {
  const arr = z.array(quoteItemInputSchema).min(1).max(100).parse(raw)
  let subtotal = 0
  let tax = 0
  const items: NormalizedQuoteItem[] = arr.map((it) => {
    const rateBps = it.tax_rate_bps ?? 2000 // default 20% KDV
    const lineNet = it.quantity * it.unit_price_kurus
    const lineTax = Math.round((lineNet * rateBps) / 10000)
    if (!Number.isSafeInteger(lineNet) || lineNet > MAX_PG_INT4 || subtotal + lineNet > MAX_PG_INT4) {
      throw new z.ZodError([
        { code: "custom", path: ["items"], message: "Teklif ara toplam tutarı izin verilen sınırı aşıyor" },
      ])
    }
    subtotal += lineNet
    tax += lineTax
    return {
      description: it.description,
      part_code: it.part_code ? it.part_code.trim() : null,
      quantity: it.quantity,
      unit_price_kurus: it.unit_price_kurus,
      tax_rate_bps: rateBps,
      line_total_kurus: lineNet,
    }
  })
  const total = subtotal + tax
  if (!Number.isSafeInteger(tax) || !Number.isSafeInteger(total) || tax > MAX_PG_INT4 || total > MAX_PG_INT4) {
    throw new z.ZodError([
      { code: "custom", path: ["items"], message: "Teklif genel toplam tutarı izin verilen sınırı aşıyor" },
    ])
  }
  return {
    items,
    subtotal_kurus: subtotal,
    tax_kurus: tax,
    total_kurus: total,
  }
}

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/)

export const createQuoteSchema = z
  .object({
    vehicle_id: z
      .string()
      .regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)
      .nullable()
      .optional(),
    title: z.string().trim().min(1).max(160),
    items: z.array(quoteItemInputSchema).min(1).max(100),
    validity_business_days: z.number().int().min(1).max(365).optional(),
    draft_watermark_enabled: z.boolean().optional(),
    watermark_text: z.string().trim().min(1).max(24).optional(),
    recipient_name: z.string().trim().max(120).nullable().optional(),
    // #779 G02: recipient_contact_id on create/update keeps its legacy
    // wire name but now means the commercial TARGET contact. The
    // target_contact_id alias is accepted equivalently.
    recipient_contact_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{4,128}$/)
      .nullable()
      .optional(),
    target_contact_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{4,128}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    idempotency_key: idempotencyKeySchema.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.vehicle_id || v.recipient_contact_id || v.target_contact_id), {
    message: "En az bir araç veya rehber kişi seçilmelidir",
  })
  // Category B3 closure: conflicting alias values are a client error,
  // never silently precedence-resolved.
  .refine(
    (v) => !(v.target_contact_id && v.recipient_contact_id && v.target_contact_id !== v.recipient_contact_id),
    { message: "Hedef kişi için yalnızca bir alan kullanın (target_contact_id ve recipient_contact_id çelişiyor)" }
  )

export const updateQuoteSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    items: z.array(quoteItemInputSchema).min(1).max(100).optional(),
    validity_business_days: z.number().int().min(1).max(365).optional(),
    // Explicitly renew from today even when the selected business-day count
    // is unchanged. Omission preserves the stored valid_until timestamp.
    renew_validity: z.boolean().optional(),
    draft_watermark_enabled: z.boolean().optional(),
    watermark_text: z.string().trim().min(1).max(24).optional(),
    recipient_name: z.string().trim().max(120).nullable().optional(),
    recipient_contact_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{4,128}$/)
      .nullable()
      .optional(),
    target_contact_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{4,128}$/)
      .nullable()
      .optional(),
    vehicle_id: z
      .string()
      .regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    expected_version: z.number().int().min(1),
  })
  .strict()
  // Category B3 closure: conflicting alias values are a client error.
  .refine(
    (v) => !(v.target_contact_id && v.recipient_contact_id && v.target_contact_id !== v.recipient_contact_id),
    { message: "Hedef kişi için yalnızca bir alan kullanın (target_contact_id ve recipient_contact_id çelişiyor)" }
  )

export const approveQuoteSchema = z
  .object({
    expected_version: z.number().int().min(1),
  })
  .strict()

export const transitionQuoteSchema = z
  .object({
    status: z.enum(["accepted", "rejected", "expired", "cancelled"]),
    expected_version: z.number().int().min(1),
  })
  .strict()

export const recordSendSchema = z
  .object({
    recipient_name: z.string().trim().min(1).max(120),
    recipient_contact_id: z
      .string()
      .regex(/^[A-Za-z0-9_-]{4,128}$/)
      .nullable()
      .optional(),
    recipient_channel: z.enum(["email", "phone", "whatsapp", "manual"]),
    expected_version: z.number().int().min(1),
    // #779 G02: retry-safe send recording; replays with the same key
    // return the existing send instead of appending a duplicate.
    idempotency_key: idempotencyKeySchema.optional(),
  })
  .strict()

export const cloneQuoteSchema = z
  .object({
    source_quote_id: z.string().regex(/^daqt_[A-Za-z0-9_-]{1,80}$/),
    idempotency_key: idempotencyKeySchema.optional(),
  })
  .strict()

export const companySnapshotSchema = z
  .object({
    legal_name: z.string().trim().min(1).max(200).nullable().optional(),
    tax_identifier: z
      .string()
      .trim()
      .max(32)
      .nullable()
      .optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
  })
  .strict()

/** #779 G01: vehicle identity snapshot captured at version creation
 * from the live vehicle row verified by the route layer. All fields
 * nullable (a vehicle may legitimately lack plate/VIN/details). */
export const quoteVehicleSnapshotSchema = z
  .object({
    vehicle_id: z.string().max(128).nullable().optional(),
    plate: z.string().trim().max(32).nullable().optional(),
    vin: z.string().trim().max(32).nullable().optional(),
    make: z.string().trim().max(80).nullable().optional(),
    model: z.string().trim().max(80).nullable().optional(),
    model_year: z.number().int().min(1886).max(2100).nullable().optional(),
    label: z.string().trim().max(200).nullable().optional(),
  })
  .strict()

export type QuoteVehicleSnapshotInput = z.infer<typeof quoteVehicleSnapshotSchema>

export const QUOTE_COMPANY_FIELDS = ["legal_name", "tax_identifier", "phone", "address"] as const
export type QuoteCompanyField = (typeof QUOTE_COMPANY_FIELDS)[number]

/** #779 G03: field-level completeness of a company snapshot. */
export function missingQuoteCompanyFields(snapshot: {
  legal_name?: string | null
  tax_identifier?: string | null
  phone?: string | null
  address?: string | null
} | null | undefined): QuoteCompanyField[] {
  const missing: QuoteCompanyField[] = []
  if (!snapshot?.legal_name?.trim()) missing.push("legal_name")
  if (!snapshot?.tax_identifier?.trim()) missing.push("tax_identifier")
  if (!snapshot?.phone?.trim()) missing.push("phone")
  if (!snapshot?.address?.trim()) missing.push("address")
  return missing
}

export const updateSettingsSchema = z
  .object({
    default_validity_business_days: z.number().int().min(1).max(365),
    default_draft_watermark: z.boolean(),
    watermark_text: z.string().trim().min(1).max(24),
  })
  .strict()
