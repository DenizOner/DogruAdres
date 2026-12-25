import { relayOneVehicleAudit, type VehicleAuditRelaySource, type VehicleAuditRelayIndex } from "../relay"
import { projectVehicleAuditEvent, VEHICLE_AUDIT_SOURCE } from "../../../modules/dogruadres-audit-index/envelope"

const validClaim = { id: "davob_1", leaseToken: "lease_tok_1", attempt: 1, reconcileOnly: false }
const validEvent = {
  id: "davaud_1",
  module: VEHICLE_AUDIT_SOURCE,
  organization_id: "daorg_1",
  actor_person_id: "daperson_1",
  actor_type: "user",
  actor_id: "user_1",
  role_context: "owner",
  action: "vehicle.created",
  resource: "vehicle",
  target_id: "daveh_1",
  occurred_at: new Date("2026-11-30T00:00:00.000Z"),
  deleted_at: null,
}

function makeDoubles(overrides?: {
  source?: Partial<VehicleAuditRelaySource>
  index?: Partial<VehicleAuditRelayIndex>
}) {
  const source: VehicleAuditRelaySource = {
    claimVehicleAuditOutbox: jest.fn(async () => validClaim),
    readClaimedVehicleAudit: jest.fn(async () => ({ state: "valid" as const, event: validEvent })),
    acknowledgeVehicleAudit: jest.fn(async () => true),
    deferVehicleAudit: jest.fn(async () => true),
    quarantineVehicleAudit: jest.fn(async () => true),
    ...overrides?.source,
  }
  const index: VehicleAuditRelayIndex = {
    inspectVehicleAuditEvent: jest.fn(async () => "missing" as const),
    indexVehicleAuditEvent: jest.fn(async () => undefined),
    ...overrides?.index,
  }
  return { source, index }
}

describe("Vehicle Audit Outbox Relay (relayOneVehicleAudit)", () => {
  it("returns idle when no pending outbox item is claimed", async () => {
    const { source, index } = makeDoubles({ source: { claimVehicleAuditOutbox: jest.fn(async () => null) } })
    expect(await relayOneVehicleAudit(source, index)).toBe("idle")
  })

  it("delivers valid vehicle audit event and acknowledges claim", async () => {
    const { source, index } = makeDoubles()
    expect(await relayOneVehicleAudit(source, index)).toBe("delivered")
    expect(index.indexVehicleAuditEvent).toHaveBeenCalledTimes(1)
    expect(source.acknowledgeVehicleAudit).toHaveBeenCalledWith(validClaim)
  })

  it("acknowledges without re-writing when index already has matching projection", async () => {
    const { source, index } = makeDoubles({
      index: { inspectVehicleAuditEvent: jest.fn(async () => "matching") },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("delivered")
    expect(index.indexVehicleAuditEvent).not.toHaveBeenCalled()
    expect(source.acknowledgeVehicleAudit).toHaveBeenCalledWith(validClaim)
  })

  it("quarantines with INDEX_CONFLICT when index reports conflict", async () => {
    const { source, index } = makeDoubles({
      index: { inspectVehicleAuditEvent: jest.fn(async () => "conflict") },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("quarantined")
    expect(source.quarantineVehicleAudit).toHaveBeenCalledWith(validClaim, "INDEX_CONFLICT")
  })

  it("quarantines with ENVELOPE_INVALID when vehicle event fails envelope validation", async () => {
    const { source, index } = makeDoubles({
      source: {
        readClaimedVehicleAudit: jest.fn(async () => ({
          state: "valid" as const,
          event: { ...validEvent, action: "vehicle.hacked" },
        })),
      },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("quarantined")
    expect(source.quarantineVehicleAudit).toHaveBeenCalledWith(validClaim, "ENVELOPE_INVALID")
  })

  it("quarantines with SOURCE_INVALID when source state is invalid", async () => {
    const { source, index } = makeDoubles({
      source: { readClaimedVehicleAudit: jest.fn(async () => ({ state: "invalid" as const })) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("quarantined")
    expect(source.quarantineVehicleAudit).toHaveBeenCalledWith(validClaim, "SOURCE_INVALID")
  })

  it("quarantines with ATTEMPTS_EXHAUSTED when reconcileOnly is true and missing in index", async () => {
    const reconcileClaim = { ...validClaim, attempt: 5, reconcileOnly: true }
    const { source, index } = makeDoubles({
      source: { claimVehicleAuditOutbox: jest.fn(async () => reconcileClaim) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("quarantined")
    expect(source.quarantineVehicleAudit).toHaveBeenCalledWith(reconcileClaim, "ATTEMPTS_EXHAUSTED")
    expect(index.indexVehicleAuditEvent).not.toHaveBeenCalled()
  })

  it("defers with INDEX_UNAVAILABLE when index write fails on attempt < 5", async () => {
    const { source, index } = makeDoubles({
      index: { indexVehicleAuditEvent: jest.fn(async () => { throw new Error("db down") }) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("deferred")
    expect(source.deferVehicleAudit).toHaveBeenCalledWith(validClaim, "INDEX_UNAVAILABLE")
  })

  it("returns lease_lost when claimed row lost its lease", async () => {
    const { source, index } = makeDoubles({
      source: { readClaimedVehicleAudit: jest.fn(async () => ({ state: "lost" as const })) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("lease_lost")
  })

  it("returns source_unavailable when claim throws", async () => {
    const { source, index } = makeDoubles({
      source: { claimVehicleAuditOutbox: jest.fn(async () => { throw new Error("conn err") }) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("source_unavailable")
  })

  it("returns ack_unconfirmed when acknowledge throws after successful index write", async () => {
    const { source, index } = makeDoubles({
      source: { acknowledgeVehicleAudit: jest.fn(async () => { throw new Error("ack timeout") }) },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("ack_unconfirmed")
  })

  it.each([
    "vehicle.created",
    "vehicle.updated",
    "vehicle.deleted",
    "vehicle.contact_linked",
    "vehicle.contact_unlinked",
    "vehicle.order_assigned",
    "vehicle.order_unassigned",
  ] as const)("projectVehicleAuditEvent projects %s", (action) => {
    const projected = projectVehicleAuditEvent({ ...validEvent, action })
    expect(projected.source_module).toBe(VEHICLE_AUDIT_SOURCE)
    expect(projected.action).toBe(action)
    expect(projected.resource).toBe("vehicle")
  })

  it.each([
    "vehicle.created",
    "vehicle.updated",
    "vehicle.deleted",
    "vehicle.contact_linked",
    "vehicle.contact_unlinked",
    "vehicle.order_assigned",
    "vehicle.order_unassigned",
  ] as const)("delivers %s through the vehicle relay", async (action) => {
    const event = { ...validEvent, action }
    const { source, index } = makeDoubles({
      source: {
        readClaimedVehicleAudit: jest.fn(async () => ({ state: "valid" as const, event })),
      },
    })
    expect(await relayOneVehicleAudit(source, index)).toBe("delivered")
    expect(index.indexVehicleAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action })
    )
    expect(source.acknowledgeVehicleAudit).toHaveBeenCalledWith(validClaim)
  })

  it("projectVehicleAuditEvent rejects soft-deleted or wrong-module source", () => {
    expect(() => projectVehicleAuditEvent({ ...validEvent, deleted_at: new Date() })).toThrow("INVALID_VEHICLE_AUDIT_SOURCE")
    expect(() => projectVehicleAuditEvent({ ...validEvent, module: "dogruadres-access" })).toThrow("INVALID_VEHICLE_AUDIT_SOURCE")
  })
})
