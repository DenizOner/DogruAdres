import { isDeepStrictEqual } from "node:util"

// Foundation-specific canonical projection. The generic delivery contract
// (AUDIT_DELIVERY, DELIVERY_ERROR_CODES, OutboxClaim, retryDelaySeconds)
// lives in dogruadres-audit-index/delivery-policy (ADR-0006 shared index
// infrastructure); this file keeps only the access-owned canonical-event
// projection used by Foundation outbox delivery.
export function canonicalEventForOutbox(outbox: Record<string, unknown>, event: Record<string, unknown> | null) {
  if (!event || outbox.source_module !== "dogruadres-access" || event.module !== "dogruadres-access" ||
      outbox.source_audit_event_id !== event.id || event.deleted_at != null || outbox.envelope_version !== 1) return null
  const date = new Date(event.occurred_at as string | Date)
  if (!Number.isFinite(date.getTime())) return null
  const expected = {
    version: 1, source_module: "dogruadres-access", source_audit_event_id: event.id,
    organization_id: event.organization_id ?? null,
    actor: { person_id: event.actor_person_id, type: event.actor_type, id: event.actor_id, role_context: event.role_context ?? null },
    action: event.action, resource: event.resource, target_id: event.target_id ?? null, occurred_at: date.toISOString(),
  }
  if (!isDeepStrictEqual(outbox.envelope, expected)) return null
  // Only a canonical row read within Foundation may produce this projection input.
  // Never return before/after data, arbitrary source attributes or the lease token.
  return { id: event.id, module: "dogruadres-access", organization_id: event.organization_id,
    actor_person_id: event.actor_person_id, actor_type: event.actor_type, actor_id: event.actor_id,
    role_context: event.role_context ?? null, action: event.action, resource: event.resource,
    target_id: event.target_id, occurred_at: date.toISOString(), deleted_at: null }
}
