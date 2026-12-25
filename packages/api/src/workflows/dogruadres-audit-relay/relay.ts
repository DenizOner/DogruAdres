import type { OutboxClaim, DeliveryErrorCode } from "../../modules/dogruadres-audit-index/delivery-policy"
import { projectFoundationAuditEvent, projectVehicleAuditEvent, projectRehberAuditEvent, projectInventoryAuditEvent, projectQuoteAuditEvent, projectCatalogMergeAuditEvent, projectHrAuditEvent, projectJobBoardAuditEvent, type AuditIndexEnvelopeV1 } from "../../modules/dogruadres-audit-index/envelope"

// Narrow module ports intentionally have NO Context/EntityManager parameter.
export interface FoundationAuditRelaySource {
  claimFoundationAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedFoundationAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeFoundationAudit(claim: OutboxClaim): Promise<boolean>
  deferFoundationAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineFoundationAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface FoundationAuditRelayIndex {
  inspectFoundationAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexFoundationAuditEvent(event: unknown): Promise<unknown>
}
export type RelayOutcome = "idle" | "delivered" | "lease_lost" | "deferred" | "quarantined" | "source_unavailable" | "ack_unconfirmed"

export interface VehicleAuditRelaySource {
  claimVehicleAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedVehicleAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeVehicleAudit(claim: OutboxClaim): Promise<boolean>
  deferVehicleAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineVehicleAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface VehicleAuditRelayIndex {
  inspectVehicleAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexVehicleAuditEvent(event: unknown): Promise<unknown>
}

export interface RehberAuditRelaySource {
  claimRehberAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedRehberAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeRehberAudit(claim: OutboxClaim): Promise<boolean>
  deferRehberAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineRehberAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface RehberAuditRelayIndex {
  inspectRehberAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexRehberAuditEvent(event: unknown): Promise<unknown>
}

export interface HrAuditRelaySource {
  claimHrAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedHrAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeHrAudit(claim: OutboxClaim): Promise<boolean>
  deferHrAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineHrAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface HrAuditRelayIndex {
  inspectHrAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexHrAuditEvent(event: unknown): Promise<unknown>
}

export interface InventoryAuditRelaySource {
  claimInventoryAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedInventoryAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeInventoryAudit(claim: OutboxClaim): Promise<boolean>
  deferInventoryAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineInventoryAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface InventoryAuditRelayIndex {
  inspectInventoryAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexInventoryAuditEvent(event: unknown): Promise<unknown>
}

export interface QuoteAuditRelaySource {
  claimQuoteAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedQuoteAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeQuoteAudit(claim: OutboxClaim): Promise<boolean>
  deferQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface QuoteAuditRelayIndex {
  inspectQuoteAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexQuoteAuditEvent(event: unknown): Promise<unknown>
}

export interface CatalogMergeAuditRelaySource {
  claimCatalogMergeAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedCatalogMergeAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeCatalogMergeAudit(claim: OutboxClaim): Promise<boolean>
  deferCatalogMergeAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineCatalogMergeAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface CatalogMergeAuditRelayIndex {
  inspectCatalogMergeAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexCatalogMergeAuditEvent(event: unknown): Promise<unknown>
}


export interface JobBoardAuditRelaySource {
  claimJobBoardAuditOutbox(): Promise<OutboxClaim | null>
  readClaimedJobBoardAudit(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledgeJobBoardAudit(claim: OutboxClaim): Promise<boolean>
  deferJobBoardAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantineJobBoardAudit(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}
export interface JobBoardAuditRelayIndex {
  inspectJobBoardAuditEvent(event: unknown): Promise<"missing" | "matching" | "conflict">
  indexJobBoardAuditEvent(event: unknown): Promise<unknown>
}

type GenericAuditRelaySource = {
  claim(): Promise<OutboxClaim | null>
  readClaimed(claim: OutboxClaim): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }>
  acknowledge(claim: OutboxClaim): Promise<boolean>
  defer(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
  quarantine(claim: OutboxClaim, code: DeliveryErrorCode): Promise<boolean>
}

async function relayOneAudit(
  source: GenericAuditRelaySource,
  index: FoundationAuditRelayIndex,
  project: (event: unknown) => AuditIndexEnvelopeV1
): Promise<RelayOutcome> {
  let claim: OutboxClaim | null
  try { claim = await source.claim() } catch { return "source_unavailable" }
  if (!claim) return "idle"
  const defer = async (reconciliation = false): Promise<RelayOutcome> => {
    try { return await source.defer(claim!, reconciliation ? "RECONCILIATION_DEFERRED" : "INDEX_UNAVAILABLE") ? "deferred" : "lease_lost" }
    catch { return "source_unavailable" }
  }
  const quarantine = async (code: DeliveryErrorCode): Promise<RelayOutcome> => {
    try { return await source.quarantine(claim!, code) ? "quarantined" : "lease_lost" }
    catch { return "source_unavailable" }
  }
  const acknowledge = async (): Promise<RelayOutcome> => {
    // Only called after a committed matching inspection or successful Index write.
    // Lost/ambiguous ACK never triggers another write here. Expiry/reconciliation
    // handles it later, even if the ACK actually committed before transport failed.
    try { return await source.acknowledge(claim!) ? "delivered" : "lease_lost" }
    catch { return "ack_unconfirmed" }
  }
  let canonical
  try {
    const result = await source.readClaimed(claim)
    if (result.state === "lost") return "lease_lost"
    if (result.state !== "valid") return quarantine("SOURCE_INVALID")
    canonical = result.event
  } catch { return "source_unavailable" }
  try {
    const projected = project(canonical)
    // Explicit canonical audit identity -> Index identity, never outbox row ID.
    if (projected.source_event_id !== canonical.id) return quarantine("SOURCE_INVALID")
    canonical = { id: projected.source_event_id, module: projected.source_module, organization_id: projected.organization_id,
      actor_person_id: projected.actor.person_id, actor_type: projected.actor.type, actor_id: projected.actor.id,
      role_context: projected.actor.role_context, action: projected.action, resource: projected.resource,
      target_id: projected.target_id, occurred_at: projected.occurred_at, deleted_at: null }
  } catch { return quarantine("ENVELOPE_INVALID") }
  let observed
  try { observed = await index.inspectFoundationAuditEvent(canonical) } catch { return defer(true) }
  if (observed === "matching") return acknowledge()
  if (observed === "conflict") return quarantine("INDEX_CONFLICT")
  // Fifth attempt's expired/ambiguous lease is reconciliation-only. Never sixth write.
  if (claim.reconcileOnly) return quarantine("ATTEMPTS_EXHAUSTED")
  try { await index.indexFoundationAuditEvent(canonical) } catch {
    // A rejected write can have committed before the response was lost. Re-read
    // committed contents before any final failure, not merely a matching ID.
    try { observed = await index.inspectFoundationAuditEvent(canonical) } catch { return defer(true) }
    if (observed === "matching") return acknowledge()
    if (observed === "conflict") return quarantine("INDEX_CONFLICT")
    return claim.attempt >= 5 ? quarantine("ATTEMPTS_EXHAUSTED") : defer()
  }
  return acknowledge()
}

// One bounded invocation, no process-local delivery truth, loop, timer or worker.
// Crashes leave durable claims recoverable after lease expiry; Index is at-least-
// once/idempotent, NOT part of a Foundation physical transaction/compensation.
export async function relayOneFoundationAudit(source: FoundationAuditRelaySource, index: FoundationAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimFoundationAuditOutbox(),
      readClaimed: (c) => source.readClaimedFoundationAudit(c),
      acknowledge: (c) => source.acknowledgeFoundationAudit(c),
      defer: (c, code) => source.deferFoundationAudit(c, code),
      quarantine: (c, code) => source.quarantineFoundationAudit(c, code),
    },
    index,
    projectFoundationAuditEvent
  )
}

export async function relayOneVehicleAudit(source: VehicleAuditRelaySource, index: VehicleAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimVehicleAuditOutbox(),
      readClaimed: (c) => source.readClaimedVehicleAudit(c),
      acknowledge: (c) => source.acknowledgeVehicleAudit(c),
      defer: (c, code) => source.deferVehicleAudit(c, code),
      quarantine: (c, code) => source.quarantineVehicleAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectVehicleAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexVehicleAuditEvent(event),
    },
    projectVehicleAuditEvent
  )
}

export async function relayOneRehberAudit(source: RehberAuditRelaySource, index: RehberAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimRehberAuditOutbox(),
      readClaimed: (c) => source.readClaimedRehberAudit(c),
      acknowledge: (c) => source.acknowledgeRehberAudit(c),
      defer: (c, code) => source.deferRehberAudit(c, code),
      quarantine: (c, code) => source.quarantineRehberAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectRehberAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexRehberAuditEvent(event),
    },
    projectRehberAuditEvent
  )
}

export async function relayOneHrAudit(source: HrAuditRelaySource, index: HrAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimHrAuditOutbox(),
      readClaimed: (c) => source.readClaimedHrAudit(c),
      acknowledge: (c) => source.acknowledgeHrAudit(c),
      defer: (c, code) => source.deferHrAudit(c, code),
      quarantine: (c, code) => source.quarantineHrAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectHrAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexHrAuditEvent(event),
    },
    projectHrAuditEvent
  )
}

export async function relayOneInventoryAudit(source: InventoryAuditRelaySource, index: InventoryAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimInventoryAuditOutbox(),
      readClaimed: (c) => source.readClaimedInventoryAudit(c),
      acknowledge: (c) => source.acknowledgeInventoryAudit(c),
      defer: (c, code) => source.deferInventoryAudit(c, code),
      quarantine: (c, code) => source.quarantineInventoryAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectInventoryAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexInventoryAuditEvent(event),
    },
    projectInventoryAuditEvent
  )
}

export async function relayOneQuoteAudit(source: QuoteAuditRelaySource, index: QuoteAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimQuoteAuditOutbox(),
      readClaimed: (c) => source.readClaimedQuoteAudit(c),
      acknowledge: (c) => source.acknowledgeQuoteAudit(c),
      defer: (c, code) => source.deferQuoteAudit(c, code),
      quarantine: (c, code) => source.quarantineQuoteAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectQuoteAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexQuoteAuditEvent(event),
    },
    projectQuoteAuditEvent
  )
}

export async function relayOneCatalogMergeAudit(source: CatalogMergeAuditRelaySource, index: CatalogMergeAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimCatalogMergeAuditOutbox(),
      readClaimed: (c) => source.readClaimedCatalogMergeAudit(c),
      acknowledge: (c) => source.acknowledgeCatalogMergeAudit(c),
      defer: (c, code) => source.deferCatalogMergeAudit(c, code),
      quarantine: (c, code) => source.quarantineCatalogMergeAudit(c, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectCatalogMergeAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexCatalogMergeAuditEvent(event),
    },
    projectCatalogMergeAuditEvent
  )
}


export async function relayOneJobBoardAudit(source: JobBoardAuditRelaySource, index: JobBoardAuditRelayIndex): Promise<RelayOutcome> {
  return relayOneAudit(
    {
      claim: () => source.claimJobBoardAuditOutbox(),
      readClaimed: (claim) => source.readClaimedJobBoardAudit(claim),
      acknowledge: (claim) => source.acknowledgeJobBoardAudit(claim),
      defer: (claim, code) => source.deferJobBoardAudit(claim, code),
      quarantine: (claim, code) => source.quarantineJobBoardAudit(claim, code),
    },
    {
      inspectFoundationAuditEvent: (event) => index.inspectJobBoardAuditEvent(event),
      indexFoundationAuditEvent: (event) => index.indexJobBoardAuditEvent(event),
    },
    projectJobBoardAuditEvent
  )
}
