import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { MercurModules } from "@mercurjs/types"
import { access, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../../modules/dogruadres-access/sessions/identity-session"
import { nativeSellerTradingAt } from "../../../../modules/dogruadres-access/commerce/stores/native-seller-trading"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "../../../../modules/dogruadres-catalog-merge"
import type CatalogMergeModuleService from "../../../../modules/dogruadres-catalog-merge/service"
import {
  dedupeStoreOffersForCanonicalView,
  type CanonicalOfferCandidate,
} from "../../../../modules/dogruadres-catalog-merge/validation"
import { nativeDirectTryListPrice } from "../native-try-list-price"

export const AUTHENTICATE = false

const querySchema = z
  .object({
    organization_id: z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/),
    product_id: z.string().regex(/^prod_[A-Za-z0-9_-]{1,80}$/),
  })
  .strict()

/**
 * Canonical product view + authorized combined Buyer Organization purchase history (DA-CAT-002).
 * - Resolves merged product Y -> canonical product X.
 * - Aggregates eligible Store Offers across [X, ...merged Ys] without duplicate store listings
 *   or double-counting stock.
 * - Returns ONLY the caller Buyer Organization's own historical purchases across [X, ...merged Ys]
 *   without mutating historical Order/LineItem records.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "private, no-store")
  res.setHeader("Vary", "Cookie")
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive")
  res.setHeader("Referrer-Policy", "no-referrer")
  res.setHeader("X-Content-Type-Options", "nosniff")

  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsed = querySchema.safeParse(req.query)
  if (
    !parsed.success ||
    req.headers["x-seller-id"] !== undefined ||
    req.headers.authorization !== undefined
  ) {
    return res.status(400).json({ message: "Invalid context" })
  }

  const { organization_id: organizationId, product_id: requestedProductId } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const denied = () => res.status(403).json({ message: "Access denied" })

  try {
    const buyer = await svc.personalBuyerOrganization(token, organizationId)
    if (
      !buyer ||
      buyer.organization_id !== organizationId ||
      !/^daprs_[A-Za-z0-9_-]+$/.test(buyer.person_id)
    ) {
      return denied()
    }

    const mergeService = req.scope.resolve<CatalogMergeModuleService>(DOGRUADRES_CATALOG_MERGE_MODULE)
    const resolution = await mergeService.resolveCanonicalProductId(requestedProductId)
    const canonicalProductId = resolution.canonical_product_id
    const familyProductIds = await mergeService.listProductFamilyIds(canonicalProductId)

    const productSvc = req.scope.resolve<{
      listProducts(filters: object, config?: object): Promise<any[]>
    }>("product")
    const canonicalRows = await productSvc.listProducts(
      { id: canonicalProductId, status: "published" },
      { take: 1 }
    )
    if (!Array.isArray(canonicalRows) || canonicalRows.length !== 1) {
      return res.status(404).json({ message: "Product not found" })
    }
    const canonicalProduct = canonicalRows[0]

    const publishedFamilyProducts = await productSvc.listProducts(
      { id: familyProductIds, status: "published" },
      { take: familyProductIds.length }
    )
    const publishedProductIds = new Set(
      (Array.isArray(publishedFamilyProducts) ? publishedFamilyProducts : []).map((p) => p.id)
    )

    // Collect eligible Store Offers across all published family product IDs with full pagination
    const sellerSvc = req.scope.resolve<{
      listSellers(filters: object, config?: object): Promise<any[]>
    }>("seller")
    const offerSvc = req.scope.resolve<{
      listOffers(filters: object, config?: object): Promise<any[]>
    }>(MercurModules.OFFER)

    const rawOffers: any[] = []
    const offerPageSize = 100
    for (let skip = 0; ; skip += offerPageSize) {
      const batch = await offerSvc.listOffers(
        { product_id: familyProductIds },
        { take: offerPageSize, skip, order: { id: "ASC" } }
      )
      if (Array.isArray(batch)) rawOffers.push(...batch)
      if (!Array.isArray(batch) || batch.length < offerPageSize) break
    }

    const eligibleCandidates: CanonicalOfferCandidate[] = []
    const sellerCache = new Map<string, any>()
    for (const offer of rawOffers) {
      if (!offer?.id || !offer?.seller_id || !publishedProductIds.has(offer.product_id)) continue
      let seller = sellerCache.get(offer.seller_id)
      if (seller === undefined) {
        const [s] = await sellerSvc.listSellers({ id: offer.seller_id, status: "open" }, { take: 1 })
        seller = s ?? null
        sellerCache.set(offer.seller_id, seller)
      }
      if (!seller || !nativeSellerTradingAt(seller)) continue
      if (!(await svc.storeOwnerPauseAcceptingOrders([seller.id]))) continue
      const blockChoice = await svc
        .personalStoreBuyerBlockDecision(token, organizationId, [seller.id])
        .catch(() => null)
      if (blockChoice?.ownership_verified !== true || blockChoice.blocked !== false) continue

      const listPrice = await nativeDirectTryListPrice(req, offer)
      eligibleCandidates.push({
        offer_id: offer.id,
        seller_id: seller.id,
        seller_name: seller.name,
        product_id: offer.product_id,
        variant_id: offer.variant_id ?? null,
        sku: offer.sku ?? null,
        ...(listPrice ? { list_price_try: listPrice } : {}),
      })
    }

    const offers = dedupeStoreOffersForCanonicalView(eligibleCandidates, canonicalProductId)

    // Combined authorized Buyer Organization purchase history across familyProductIds
    const purchaseHistory: Array<{
      order_group_id: string
      order_id: string
      display_id: number | null
      created_at: string | Date | null
      original_product_id: string
      line_item_id: string
      title: string | null
      quantity: number | null
    }> = []
    const includedCartIds = new Set<string>()

    const binding = await svc.personalActorBinding(token, "customer").catch(() => null)
    const customerId = binding?.actor_id
    if (
      binding &&
      binding.person_id === buyer.person_id &&
      !binding.revoked_at &&
      typeof customerId === "string"
    ) {
      const carts = req.scope.resolve<{
        listCarts(filter: { id: string; customer_id: string }): Promise<Array<{ id: string; customer_id?: string | null; completed_at?: string | Date | null }>>
      }>("cart")
      const query = req.scope.resolve<{ graph(input: object): Promise<{ data: any[] }> }>("query")
      const { data: orderGroups } = await query.graph({
        entity: "order_group",
        filters: { customer_id: customerId },
        fields: [
          "id",
          "cart_id",
          "customer_id",
          "display_id",
          "created_at",
          "orders.id",
          "orders.display_id",
          "orders.created_at",
          "orders.items.id",
          "orders.items.product_id",
          "orders.items.title",
          "orders.items.quantity",
        ],
      })

      const familySet = new Set(familyProductIds)
      for (const og of orderGroups ?? []) {
        if (!og?.cart_id || og.customer_id !== customerId) continue
        const attributed = await svc
          .personalBuyerCartAttribution(token, organizationId, og.cart_id, customerId)
          .catch(() => false)
        if (attributed !== true) continue
        // Only include completed carts (exclude abandoned/incomplete checkout groups).
        const cartRows: Array<{ id: string; customer_id?: string | null; completed_at?: string | Date | null }> =
          await carts.listCarts({ id: og.cart_id, customer_id: customerId }).catch(() => [])
        if (
          !Array.isArray(cartRows) ||
          cartRows.length !== 1 ||
          cartRows[0]?.id !== og.cart_id ||
          cartRows[0].customer_id !== customerId ||
          cartRows[0].completed_at == null
        ) {
          continue
        }
        if (!Array.isArray(og.orders) || og.orders.length < 1) continue
        for (const ord of og.orders) {
          for (const item of ord.items ?? []) {
            if (typeof item.product_id === "string" && familySet.has(item.product_id)) {
              includedCartIds.add(og.cart_id)
              purchaseHistory.push({
                order_group_id: og.id,
                order_id: ord.id,
                display_id: ord.display_id ?? og.display_id ?? null,
                created_at: ord.created_at ?? og.created_at ?? null,
                original_product_id: item.product_id,
                line_item_id: item.id,
                title: item.title ?? null,
                quantity: item.quantity ?? null,
              })
            }
          }
        }
      }
    }

    // Revalidate Buyer Organization scope, Store trading/pause state, and
    // Store-Buyer block status at response boundary (fail-closed consistency guard).
    const liveBuyer = await svc.personalBuyerOrganization(token, organizationId)
    if (
      !liveBuyer ||
      liveBuyer.person_id !== buyer.person_id ||
      liveBuyer.organization_id !== organizationId
    ) {
      return denied()
    }
    const checkedSellers = new Set<string>()
    for (const offer of offers) {
      if (checkedSellers.has(offer.seller_id)) continue
      checkedSellers.add(offer.seller_id)
      const [nativeSeller] = await sellerSvc.listSellers({ id: offer.seller_id }, { take: 2 })
      if (
        !nativeSeller ||
        nativeSeller.id !== offer.seller_id ||
        !nativeSellerTradingAt(nativeSeller) ||
        !(await svc.storeOwnerPauseAcceptingOrders([offer.seller_id]))
      ) {
        return denied()
      }
      const freshBlock = await svc
        .personalStoreBuyerBlockDecision(token, organizationId, [offer.seller_id])
        .catch(() => null)
      if (freshBlock?.ownership_verified !== true || freshBlock.blocked !== false) {
        return denied()
      }
    }

    if (purchaseHistory.length > 0) {
      const liveBinding = await svc.personalActorBinding(token, "customer").catch(() => null)
      if (
        !liveBinding ||
        liveBinding.person_id !== buyer.person_id ||
        liveBinding.revoked_at ||
        liveBinding.actor_id !== customerId
      ) {
        return denied()
      }
      for (const cartId of includedCartIds) {
        const stillAttributed = await svc
          .personalBuyerCartAttribution(token, organizationId, cartId, customerId)
          .catch(() => false)
        if (stillAttributed !== true) {
          return denied()
        }
      }
    }

    return res.status(200).json({
      organization_id: organizationId,
      canonical_product: {
        id: canonicalProduct.id,
        title: canonicalProduct.title,
        handle: canonicalProduct.handle ?? null,
        resolved_from_product_id: resolution.is_alias ? requestedProductId : null,
        merged_product_ids: familyProductIds.filter((id) => id !== canonicalProductId),
      },
      offers,
      purchase_history: purchaseHistory,
    })
  } catch (error) {
    return res
      .status(error instanceof IdentityAccessDenied ? 403 : 503)
      .json({ message: error instanceof IdentityAccessDenied ? "Access denied" : "Unavailable" })
  }
}
