import {
  verifyB22CoownerNativeMemberReadback,
  verifyB22LateProtectedOwnerClosingNotice,
} from "../native-member-private-notice.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface CoownerClosingNoticeSuiteInput {
  browser: B06Chrome
  reviewer: B06Chrome
  container: any
  q: Db
  personA: string
  personB: string
  memberMembershipId: string
  orgA: string
  orgB: string
  orgName: string
  ownerStoreId: string
  emailA: string
  emailB: string
}

/**
 * Orchestrates the co-owner native member readback and late protected Owner
 * closing-notice checks from the `chrome-platform-closing-appeal` shard as a
 * single reusable entry point.
 */
export async function runCoownerClosingNoticeSuite(
  input: CoownerClosingNoticeSuiteInput,
): Promise<void> {
  const {
    browser,
    reviewer,
    container,
    q,
    personA,
    personB,
    memberMembershipId,
    orgA,
    orgB,
    orgName,
    ownerStoreId,
    emailA,
    emailB,
  } = input

  await verifyB22CoownerNativeMemberReadback({
    browser,
    reviewer,
    container,
    q,
    personA,
    personB,
    memberMembershipId,
    orgA,
    orgB,
    orgName,
    ownerStoreId,
    emailA,
    emailB,
  })

  await verifyB22LateProtectedOwnerClosingNotice({
    browser,
    reviewer,
    container,
    q,
    personA,
    personB,
    memberMembershipId,
    organizationId: orgA,
    sellerId: ownerStoreId,
  })
}
