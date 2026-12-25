import { withLegacyPlatformClosingOrigin } from "../store-draft-lifecycle.accept"
import {
  verifyB22IndependentStaffClosingDecision,
  verifyB22PlatformClosingAppeal,
  verifyB22PlatformClosingSecondStageRequest,
} from "../platform-closing-appeal.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface PlatformClosingAppealSuiteInput {
  host: string
  crt: string
  browsers: B06Chrome[]
  ownerBrowser: B06Chrome
  staffBrowser: B06Chrome
  q: Db
  foundation: any
  ownerPersonId: string
  staffPersonId: string
  staffActorId: string
  ownerEmail: string
  ownerPassword: string
  foreignEmail: string
  foreignPassword: string
  foreignPersonId: string
  ownerOrgId: string
  ownerOrgName: string
  alphaOrganizationId: string
  alphaOrganizationName: string
  foreignOrgId: string
  foreignOrgName: string
  sellerId: string
  secondOwnerStoreId: string
  buyerScopePath: string
  checkoutCartId: string
  customerId: string
  query: any
  auth: any
  pgUrl: string
  container: any
}

export interface PlatformClosingAppealSuiteResult {
  secondGammaOwnerId: string
}

/**
 * Orchestrates the platform-closing-appeal Chrome Core shard sequence as a
 * single reusable entry point. Callers outside `store-ui.exec.ts` can invoke
 * this directly once their isolated Person/Org/Store/Cart fixture is ready.
 */
export async function runPlatformClosingAppealSuite(
  input: PlatformClosingAppealSuiteInput,
): Promise<PlatformClosingAppealSuiteResult> {
  const {
    host,
    crt,
    browsers,
    ownerBrowser,
    staffBrowser,
    q,
    foundation,
    ownerPersonId,
    staffPersonId,
    staffActorId,
    ownerEmail,
    ownerPassword,
    foreignEmail,
    foreignPassword,
    foreignPersonId,
    ownerOrgId,
    ownerOrgName,
    alphaOrganizationId,
    alphaOrganizationName,
    foreignOrgId,
    foreignOrgName,
    sellerId,
    secondOwnerStoreId,
    buyerScopePath,
    checkoutCartId,
    customerId,
    query,
    auth,
    pgUrl,
    container,
  } = input

  const secondGammaOwnerId = await withLegacyPlatformClosingOrigin({
    q,
    organizationId: ownerOrgId,
    sellerId,
    actorPersonId: foreignPersonId,
    actorId: staffActorId,
    run: () =>
      verifyB22PlatformClosingAppeal({
        browser: ownerBrowser,
        staff: staffBrowser,
        q,
        foundation,
        ownerPersonId,
        staffPersonId,
        ownerOrgId,
        ownerOrgName,
        sellerId,
        buyer: staffBrowser,
        buyerScopePath,
        buyerOrganizationId: foreignOrgId,
        checkoutCartId,
        customerId,
        query,
        auth,
        ownerEmail,
        ownerPassword,
        foreignEmail,
        foreignPassword,
        foreignPersonId,
        foreignOrgName,
        pgUrl,
        container,
      }),
  })

  await verifyB22PlatformClosingSecondStageRequest({
    browser: ownerBrowser,
    staff: staffBrowser,
    q,
    foundation,
    sourceSellerId: sellerId,
    reviewSellerId: secondOwnerStoreId,
    ownerPersonId,
    staffPersonId,
    staffActorId,
    organizationId: alphaOrganizationId,
    organizationName: alphaOrganizationName,
  })

  await verifyB22IndependentStaffClosingDecision({
    host,
    crt,
    browsers,
    ownerBrowser,
    initialStaff: staffBrowser,
    q,
    foundation,
    organizationId: alphaOrganizationId,
    reviewSellerId: secondOwnerStoreId,
    initialSellerId: sellerId,
    ownerPersonId,
    originalStaffPersonId: staffPersonId,
  })

  return { secondGammaOwnerId }
}
