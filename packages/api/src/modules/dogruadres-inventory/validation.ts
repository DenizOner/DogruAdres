import { z } from "zod"

export const INVENTORY_UNITS = ["adet", "kg", "lt", "m", "paket", "kutu"] as const
export type InventoryUnit = (typeof INVENTORY_UNITS)[number]

export class InventoryInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InventoryInputError"
  }
}

const optionalTrimmed = (max: number) =>
  z
    .string()
    .transform((v) => {
      const t = v.trim()
      return t.length === 0 ? null : t
    })
    .refine((v) => v === null || v.length <= max, {
      message: `En fazla ${max} karakter olabilir`,
    })
    .nullable()
    .optional()

const createItemSchema = z
  .object({
    sku: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= 80, {
        message: "Stok kodu (SKU) 1 ile 80 karakter arasında olmalıdır",
      }),
    title: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= 200, {
        message: "Ürün adı 1 ile 200 karakter arasında olmalıdır",
      }),
    unit: z.enum(INVENTORY_UNITS).default("adet"),
    quantity_on_hand: z
      .number()
      .int("Stok miktarı tam sayı olmalıdır")
      .min(0, "Başlangıç stoğu negatif olamaz")
      .max(1_000_000_000)
      .default(0),
    warehouse_label: optionalTrimmed(120),
    product_id: z
      .string()
      .regex(/^prod_[A-Za-z0-9_-]{1,80}$/)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .strict()

const adjustItemSchema = z
  .object({
    delta: z
      .number()
      .int("Değişim miktarı tam sayı olmalıdır")
      .refine((v) => v !== 0, { message: "Değişim miktarı 0 olamaz" })
      .refine((v) => Math.abs(v) <= 1_000_000_000, { message: "Geçersiz miktar" }),
    reason: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 300, {
        message: "Stok hareket gerekçesi 3 ile 300 karakter arasında olmalıdır",
      }),
    idempotency_key: z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{8,128}$/)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .strict()

const transferToOfferSchema = z
  .object({
    seller_id: z.string().regex(/^sel_[A-Za-z0-9_-]{1,80}$/, "Geçersiz mağaza kimliği"),
    offer_id: z.string().regex(/^offer_[A-Za-z0-9_-]{1,80}$/, "Geçersiz teklif kimliği"),
    quantity: z
      .number()
      .int("Aktarım miktarı tam sayı olmalıdır")
      .min(1, "Aktarım miktarı en az 1 olmalıdır")
      .max(1_000_000_000),
    reason: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 300, {
        message: "Aktarım gerekçesi 3 ile 300 karakter arasında olmalıdır",
      }),
    idempotency_key: z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{8,128}$/)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .strict()

export function validateCreateInventoryItem(input: unknown) {
  const parsed = createItemSchema.safeParse(input)
  if (!parsed.success) {
    throw new InventoryInputError(parsed.error.issues[0]?.message ?? "Geçersiz iç stok kaydı")
  }
  return {
    ...parsed.data,
    warehouse_label: parsed.data.warehouse_label ?? null,
    status: "active" as const,
  }
}

export function validateAdjustInventory(input: unknown) {
  const parsed = adjustItemSchema.safeParse(input)
  if (!parsed.success) {
    throw new InventoryInputError(parsed.error.issues[0]?.message ?? "Geçersiz stok güncellemesi")
  }
  return parsed.data
}

export function validateTransferToOffer(input: unknown) {
  const parsed = transferToOfferSchema.safeParse(input)
  if (!parsed.success) {
    throw new InventoryInputError(parsed.error.issues[0]?.message ?? "Geçersiz teklif aktarımı")
  }
  return parsed.data
}
