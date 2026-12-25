import { verifyB22RealOrderedSellerDay31WithGrant } from "../platform-closing-appeal.accept"
import { verifyB22TwoStoreIndependentStaffApproval } from "../store-commerce-multiorg.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface SellerDay31ApprovalSuiteInput {
  q: Db
  reviewChrome: B06Chrome
  signupChrome: B06Chrome
  foundation: any
  ownerStoreId: string
  organizations: any
  gammaSellerId: string
  ownerPersonId: string
  staffPersonId: string
  reviewerPersonId: string
  host: string
  crt: string
  A: any
  memberEmail: string
  memberPassword: string
  memberMfaSecret: string
  memberId: string
  browsers: B06Chrome[]
  rand: any
  native: any
  selected: any
}

/**
 * Orchestrates the real ordered seller day-31 grant check and two-store
 * independent staff approval checks from the `chrome-document-scanner` shard
 * as a single reusable entry point.
 */
export async function runSellerDay31ApprovalSuite(
  input: SellerDay31ApprovalSuiteInput,
): Promise<void> {
  const {
    q,
    reviewChrome,
    signupChrome,
    foundation,
    ownerStoreId,
    organizations,
    gammaSellerId,
    ownerPersonId,
    staffPersonId,
    reviewerPersonId,
    host,
    crt,
    A,
    memberEmail,
    memberPassword,
    memberMfaSecret,
    memberId,
    browsers,
    rand,
    native,
    selected,
  } = input

  await verifyB22RealOrderedSellerDay31WithGrant({
    q,
    staff: reviewChrome,
    foreign: signupChrome,
    foundation,
    sellerId: ownerStoreId,
    organizationId: organizations[0].id,
    sourceSellerId: gammaSellerId,
    ownerPersonId,
    staffPersonId,
    authorizedStaffPersonId: reviewerPersonId,
  })

  process.stdout.write(
    "PASS B22 Chrome/HTTP/PG16: 10 MiB tax cert upload, 10 MiB+1 rejection, private download, corrupt-file submit denial, duplicate-tax confidential flag, staff correction, applicant withdrawal, staff approval/protected Owner\n",
  )

  await verifyB22TwoStoreIndependentStaffApproval({
    host,
    crt,
    A,
    memberEmail,
    memberPassword,
    memberMfaSecret,
    memberId,
    browsers,
    reviewChrome,
    organizations,
    rand,
    native,
    reviewerPersonId,
    q,
    selected,
  })
}
