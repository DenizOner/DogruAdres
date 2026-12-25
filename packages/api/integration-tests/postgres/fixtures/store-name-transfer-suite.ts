import {
  verifyB22ConcurrentOwnerOrganizationStores,
} from "../store-commerce-multiorg.accept"
import { verifyB22TransferredRecovery } from "../store-name-transfer.accept"
import { verifyConcurrentCrossOrganizationStoreNames } from "../store-draft-lifecycle.accept"
import {
  preparePreviouslyRenamedStoreForTransfer,
  verifySuspendedStoreRenameBeforeReopen,
} from "../store-rename-lifecycle.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface StoreNameTransferSuiteInput {
  A: any
  organizations: any
  sellerGamma: any
  ownerStoreId: string
  secondOwnerStoreId: string
  secondApplicationId: string
  gammaSellerId: string
  gammaApplication: any
  container: any
  native: any
  browser: B06Chrome
  reviewer: B06Chrome
  q: Db
  get: any
  selected: any
  rand: string
  query: any
  completedOrder: any
  customerCartId: string
  customerId: string
  suspendSeller: (sellerId: string, reason: string) => Promise<unknown>
}

export interface StoreNameTransferSuiteResult {
  transferAssignment: Awaited<ReturnType<typeof verifyB22TransferredRecovery>>
}

/**
 * Orchestrates the concurrent multi-org store check, transferred store-name
 * recovery, and concurrent cross-organization store name check from the
 * `chrome-buyer-cart-orders` shard as a single reusable entry point.
 */
export async function runStoreNameTransferSuite(
  input: StoreNameTransferSuiteInput,
): Promise<StoreNameTransferSuiteResult> {
  const {
    A,
    organizations,
    sellerGamma,
    ownerStoreId,
    secondOwnerStoreId,
    secondApplicationId,
    gammaSellerId,
    gammaApplication,
    container,
    native,
    browser,
    reviewer,
    q,
    get,
    selected,
    rand,
    query,
    completedOrder,
    customerCartId,
    customerId,
    suspendSeller,
  } = input

  await verifyB22ConcurrentOwnerOrganizationStores({
    A,
    organizations,
    sellerGamma,
    ownerStoreId,
    secondOwnerStoreId,
    gammaSellerId,
    container,
    native,
    browser,
    q,
    get,
    selected,
  })

  await preparePreviouslyRenamedStoreForTransfer({
    owner: browser,
    reviewer,
    organizationId: organizations[0].id,
    organizationName: organizations[0].name,
    sellerId: secondOwnerStoreId,
    rand,
    container,
    q,
  })

  const transferAssignment = await verifyB22TransferredRecovery({
    owner: browser,
    reviewer,
    q,
    query,
    completedOrder,
    cartId: customerCartId,
    customerId,
    source: {
      application_id: secondApplicationId,
      seller_id: secondOwnerStoreId,
      organization_id: organizations[0].id,
    },
    target: {
      application_id: gammaApplication.application_id,
      seller_id: gammaSellerId,
      organization_id: sellerGamma.id,
    },
    targetExpectedName: gammaApplication.name,
    targetOrganizationName: sellerGamma.name,
    competitorOrganizationName: organizations[0].name,
    competitor: {
      seller_id: ownerStoreId,
      organization_id: organizations[0].id,
    },
    renameAndReopen: () =>
      verifySuspendedStoreRenameBeforeReopen(
        browser,
        reviewer,
        organizations[0].id,
        organizations[0].name,
        secondOwnerStoreId,
        rand + "-b",
        container,
        q,
        true,
      ),
    restoreFixture: async () =>
      suspendSeller(
        secondOwnerStoreId,
        "Task-only Store isolated after name recovery",
      ),
  })

  await verifyConcurrentCrossOrganizationStoreNames(
    browser,
    organizations[0].id,
    sellerGamma.id,
    rand,
    q,
  )

  return { transferAssignment }
}
