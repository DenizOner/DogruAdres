// Shared delivery policy for module-owned audit outboxes (ADR-0006):
// every domain module owns its canonical audit + outbox writes, while the
// derived Audit Index delivery contract (attempts, lease, backoff, error
// codes) is common infrastructure owned here. Foundation-specific
// projection (canonicalEventForOutbox) stays in dogruadres-access.
// Retry hint: delays grow exponentially from baseDelaySeconds, capped at
// maxDelaySeconds, and out-of-range attempts fail closed with an error.

// Fixed source-only policy: five DELIVERY attempts including the initial claim.
// A reconcile-only lease at attempt 5 never invokes another Index write.
export const AUDIT_DELIVERY = Object.freeze({ maxAttempts: 5, leaseSeconds: 60, baseDelaySeconds: 30, maxDelaySeconds: 900 })
export const DELIVERY_ERROR_CODES = ["SOURCE_INVALID", "ENVELOPE_INVALID", "INDEX_CONFLICT", "INDEX_UNAVAILABLE", "ATTEMPTS_EXHAUSTED", "RECONCILIATION_DEFERRED"] as const
export type DeliveryErrorCode = typeof DELIVERY_ERROR_CODES[number]
export type OutboxClaim = Readonly<{ id: string; leaseToken: string; attempt: number; reconcileOnly: boolean }>
export const retryDelaySeconds = (attempt: number) => {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > AUDIT_DELIVERY.maxAttempts) throw new Error("INVALID_DELIVERY_ATTEMPT")
  return Math.min(AUDIT_DELIVERY.maxDelaySeconds, AUDIT_DELIVERY.baseDelaySeconds * 2 ** (attempt - 1))
}
