import {
  verifyB22AuthorizedForeignHistoricalOrder,
  verifyB22ForeignHistoricalOrder,
} from "../order-history.accept"
import type { B06Chrome, Db } from "../helpers-platform-closing-appeal"

export interface ForeignHistoricalOrderCheckInput {
  other: B06Chrome
  buyerOrgId: string
  orderGroupId: string
  otherCustomerId: string
  ownerCustomerId: string
  q: Db
}

export interface AuthorizedForeignHistoricalOrderCheckInput {
  other: B06Chrome
  otherOrgId: string
  ownerOrgId: string
  orderGroupId: string
  otherCustomerId: string
  ownerCustomerId: string
  personId: string
  buyerToken: string
  foundation: any
  q: Db
}

/**
 * Reusable entry point for unauthorized foreign historical order readback
 * denial in the `chrome-document-scanner` shard.
 */
export async function runForeignHistoricalOrderCheck(
  input: ForeignHistoricalOrderCheckInput,
): Promise<void> {
  await verifyB22ForeignHistoricalOrder(input)
}

/**
 * Reusable entry point for authorized foreign historical order readback in
 * the `chrome-document-scanner` shard.
 */
export async function runAuthorizedForeignHistoricalOrderCheck(
  input: AuthorizedForeignHistoricalOrderCheckInput,
): Promise<void> {
  await verifyB22AuthorizedForeignHistoricalOrder(input)
}
