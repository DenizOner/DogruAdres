import { z } from "zod"

export class CatalogMergeInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CatalogMergeInputError"
  }
}

const productIdRegex = /^prod_[A-Za-z0-9_-]{1,80}$/
const mappingIdRegex = /^dacpm_[A-Za-z0-9_-]{1,80}$/

const mergeSchema = z
  .object({
    source_product_id: z.string().regex(productIdRegex, "Geçersiz kaynak ürün kimliği"),
    canonical_product_id: z.string().regex(productIdRegex, "Geçersiz kanonik ürün kimliği"),
    reason: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 500, {
        message: "Birleştirme gerekçesi 3 ile 500 karakter arasında olmalıdır",
      }),
  })
  .strict()
  .refine((v) => v.source_product_id !== v.canonical_product_id, {
    message: "Bir ürün kendisiyle birleştirilemez",
  })

const unmergeSchema = z
  .object({
    mapping_id: z.string().regex(mappingIdRegex, "Geçersiz eşleme kimliği"),
    reason: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 500, {
        message: "Ayırma gerekçesi 3 ile 500 karakter arasında olmalıdır",
      }),
  })
  .strict()

export function validateMergeInput(input: unknown) {
  const parsed = mergeSchema.safeParse(input)
  if (!parsed.success) {
    throw new CatalogMergeInputError(parsed.error.issues[0]?.message ?? "Geçersiz birleştirme isteği")
  }
  return parsed.data
}

export function validateUnmergeInput(input: unknown) {
  const parsed = unmergeSchema.safeParse(input)
  if (!parsed.success) {
    throw new CatalogMergeInputError(parsed.error.issues[0]?.message ?? "Geçersiz ayırma isteği")
  }
  return parsed.data
}

export type CanonicalOfferCandidate = {
  offer_id: string
  seller_id: string
  seller_name: string
  product_id: string
  variant_id?: string | null
  sku?: string | null
  list_price_try?: unknown
  buyer_reference_try?: unknown
}

export type CanonicalOfferPresentation = CanonicalOfferCandidate & {
  source_product_id: string
  has_duplicate_store_offer: boolean
}

/**
 * Deduplicates Offers across canonical product X and merged products Y so that
 * if the same Store (seller_id) has active offers on both X and Y, it is NOT
 * listed twice and stock is NEVER double-counted. Prefers canonical X's offer.
 */
export function dedupeStoreOffersForCanonicalView(
  offers: CanonicalOfferCandidate[],
  canonicalProductId: string
): CanonicalOfferPresentation[] {
  const bySeller = new Map<string, CanonicalOfferCandidate[]>()
  for (const offer of offers) {
    const list = bySeller.get(offer.seller_id) ?? []
    list.push(offer)
    bySeller.set(offer.seller_id, list)
  }

  const result: CanonicalOfferPresentation[] = []
  for (const [, sellerOffers] of bySeller.entries()) {
    const sorted = [...sellerOffers].sort((a, b) => {
      const aCanonical = a.product_id === canonicalProductId ? 0 : 1
      const bCanonical = b.product_id === canonicalProductId ? 0 : 1
      if (aCanonical !== bCanonical) return aCanonical - bCanonical
      return a.offer_id.localeCompare(b.offer_id)
    })
    const chosen = sorted[0]
    result.push({
      ...chosen,
      source_product_id: chosen.product_id,
      has_duplicate_store_offer: sorted.length > 1,
    })
  }
  return result
}

/**
 * Suggests potential duplicate product pairs (suggestion-only, NEVER auto-merged).
 */
export function suggestDuplicateProducts(
  products: Array<{ id: string; title?: string | null; handle?: string | null; status?: string | null }>
): Array<{ product_a_id: string; product_b_id: string; title_a: string; title_b: string; reason: string }> {
  const normalize = (s: string | null | undefined) =>
    (s ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9ğüşıöç]+/gi, " ")
      .trim()

  const byNormTitle = new Map<string, typeof products>()
  for (const p of products) {
    if (p.status !== "published") continue
    const norm = normalize(p.title)
    if (!norm) continue
    const list = byNormTitle.get(norm) ?? []
    list.push(p)
    byNormTitle.set(norm, list)
  }

  const suggestions: Array<{
    product_a_id: string
    product_b_id: string
    title_a: string
    title_b: string
    reason: string
  }> = []
  for (const [, group] of byNormTitle.entries()) {
    if (group.length < 2) continue
    for (let i = 1; i < group.length; i++) {
      suggestions.push({
        product_a_id: group[0].id,
        product_b_id: group[i].id,
        title_a: group[0].title ?? group[0].id,
        title_b: group[i].title ?? group[i].id,
        reason: "Benzer ürün başlığı (yalnızca öneri — yönetici doğrulaması gerekir)",
      })
    }
  }
  return suggestions
}
