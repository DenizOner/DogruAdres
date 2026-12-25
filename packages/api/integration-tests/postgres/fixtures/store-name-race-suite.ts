import { verifyAssignedRecipientUse } from "../store-name-transfer.accept"
import { verifyTwoIndependentStaffNameRightRace } from "../store-name-transfer-staff-race.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface StoreNameRaceSuiteInput {
  owner: B06Chrome
  reviewer: B06Chrome
  reviewerPersonId: string
  origin: string
  ca: string
  rand: string
  sourceApplicationId: string
  secondOwnerStoreId: string
  targetApplicationId: string
  gammaSellerId: string
  gammaOrganizationId: string
  gammaOrganizationName: string
  alphaApplicationId: string
  ownerStoreId: string
  alphaOrganizationId: string
  alphaOrganizationName: string
  transferAssignment: any
  users: any
  auth: any
  foundation: any
  browsers: B06Chrome[]
  q: Db
  suspendSeller: (sellerId: string, reason: string) => Promise<unknown>
}

/**
 * Orchestrates the assigned recipient use and simultaneous staff name-right
 * race checks from the `chrome-buyer-cart-orders` shard as a single reusable
 * entry point.
 */
export async function runStoreNameRaceSuite(
  input: StoreNameRaceSuiteInput,
): Promise<void> {
  const {
    owner,
    reviewer,
    reviewerPersonId,
    origin,
    ca,
    rand,
    sourceApplicationId,
    secondOwnerStoreId,
    targetApplicationId,
    gammaSellerId,
    gammaOrganizationId,
    gammaOrganizationName,
    alphaApplicationId,
    ownerStoreId,
    alphaOrganizationId,
    alphaOrganizationName,
    transferAssignment,
    users,
    auth,
    foundation,
    browsers,
    q,
    suspendSeller,
  } = input

  await verifyAssignedRecipientUse({
    owner,
    reviewer,
    q,
    source: {
      application_id: sourceApplicationId,
      seller_id: secondOwnerStoreId,
      organization_id: alphaOrganizationId,
    },
    target: {
      application_id: targetApplicationId,
      seller_id: gammaSellerId,
      organization_id: gammaOrganizationId,
    },
    competitor: {
      seller_id: ownerStoreId,
      organization_id: alphaOrganizationId,
    },
    targetOrganizationName: gammaOrganizationName,
    competitorOrganizationName: alphaOrganizationName,
    ...transferAssignment,
    sourceVacated: true,
    suspend: async () => {
      await suspendSeller(
        gammaSellerId,
        "B22 isolated transferred recipient reactivation",
      )
    },
  })

  await verifyTwoIndependentStaffNameRightRace({
    owner,
    reviewer,
    reviewerPersonId,
    origin,
    ca,
    rand,
    organizationName: gammaOrganizationName,
    organizationId: gammaOrganizationId,
    targetOrganizationName: alphaOrganizationName,
    renameCompetitorSellerId: gammaSellerId,
    target: {
      application_id: alphaApplicationId,
      seller_id: ownerStoreId,
      organization_id: alphaOrganizationId,
    },
    users,
    auth,
    foundation,
    browsers,
    q,
    suspend: async (seller_id) => {
      await suspendSeller(
        seller_id,
        "B22 isolated simultaneous Staff name-right decision",
      )
    },
  })
}
