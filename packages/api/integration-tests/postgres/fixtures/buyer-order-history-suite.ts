import { verifyB22OwnedHistoricalOrder } from "../order-history.accept"
import { verifyB22NativeSellerOrderAttribution } from "../store-commerce-multiorg.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface BuyerOrderHistorySuiteInput {
  buyer: B06Chrome
  buyerOrg: { id: string; name: string }
  orderGroupId: string
  cartId: string
  nativeCustomerId: string
  q: Db
  container: any
  cartService: any
  nativeCustomer: any
  region: any
  market: any
  b22Profile: any
  member: any
  rand: any
  ownerStoreId: string
  secondaryVariant: any
  hookProbeOffer: any
  variant: any
  gammaSellerId: string
  query: any
  claimCart: any
  foundation: any
  native: any
  secondOwnerStoreId: string
}

/**
 * Orchestrates the owned historical order readback and native seller order
 * attribution checks from the `chrome-buyer-cart-orders` shard as a single
 * reusable entry point.
 */
export async function runBuyerOrderHistorySuite(
  input: BuyerOrderHistorySuiteInput,
): Promise<void> {
  const {
    buyer,
    buyerOrg,
    orderGroupId,
    cartId,
    nativeCustomerId,
    q,
    container,
    cartService,
    nativeCustomer,
    region,
    market,
    b22Profile,
    member,
    rand,
    ownerStoreId,
    secondaryVariant,
    hookProbeOffer,
    variant,
    gammaSellerId,
    query,
    claimCart,
    foundation,
    native,
    secondOwnerStoreId,
  } = input

  await verifyB22OwnedHistoricalOrder({
    buyer,
    buyerOrg,
    orderGroupId,
    cartId,
    nativeCustomerId,
    q,
  })

  await verifyB22NativeSellerOrderAttribution({
    container,
    cartService,
    nativeCustomer,
    region,
    market,
    b22Profile,
    member,
    rand,
    ownerStoreId,
    secondaryVariant,
    hookProbeOffer,
    variant,
    gammaSellerId,
    q,
    query,
    claimCart,
    buyerOrganizationId: buyerOrg.id,
    foundation,
    native,
    secondOwnerStoreId,
  })
}
