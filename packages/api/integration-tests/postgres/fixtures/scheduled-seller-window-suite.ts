import { verifyB22ScheduledSellerWindow } from "../scheduled-seller-window.accept"
import type { Db } from "../helpers-platform-closing-appeal"

export interface ScheduledSellerWindowSuiteInput {
  q: Db
  get: any
  catalogUrl: (org: string) => string
  organizationId: string
  ownerStoreId: string
  secondOwnerStoreId: string
}

export interface ScheduledSellerWindowSuiteResult {
  catalogAuditBefore: Array<{ n: number }>
}

/**
 * Reusable entry point for the scheduled seller window check from the
 * `chrome-store-onboarding` shard.
 */
export async function runScheduledSellerWindowSuite(
  input: ScheduledSellerWindowSuiteInput,
): Promise<ScheduledSellerWindowSuiteResult> {
  const { q, get, catalogUrl, organizationId, ownerStoreId, secondOwnerStoreId } =
    input
  const catalogAuditBefore = await q(
    "select count(*)::int n from da_audit_event",
  )
  await verifyB22ScheduledSellerWindow({
    q,
    get,
    catalogUrl,
    organizationId,
    ownerStoreId,
    secondOwnerStoreId,
    auditBefore: Number(catalogAuditBefore[0].n),
  })
  return { catalogAuditBefore }
}
