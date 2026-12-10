import { projectVehicleAudit, validateVehicleEnvelope } from "../audit-envelope"
const event = { id: "davaud_one", module: "dogruadres-vehicle", organization_id: "org_one", actor_person_id: "person_one",
  actor_type: "user", actor_id: "user_one", role_context: "admin", action: "vehicle.created", resource: "vehicle", target_id: "daveh_one",
  occurred_at: new Date("2026-10-19T00:00:00.000Z"), deleted_at: null }
describe("Vehicle source envelope v1", () => {
  it("projects explicit server attribution without descriptive or secret values", () => {
    const envelope = projectVehicleAudit({ ...event, plate: "excluded", vin: "excluded", label: "excluded", previous_values: { secret: "excluded" }, token: "excluded" })
    expect(envelope.source_event_id).toBe(event.id)
    expect(envelope.actor.person_id).toBe(event.actor_person_id)
    expect(envelope.organization_id).toBe(event.organization_id)
    expect(JSON.stringify(envelope)).not.toContain("excluded")
    expect(envelope.version).toBe(1)
  })
  it.each([ { module: "dogruadres-access" }, { deleted_at: new Date() }, { action: "organization.provisioned" }, { role_context: "platform_administrator" }, { resource: "membership" } ])("rejects foreign source or invalid contract %s", change => expect(() => projectVehicleAudit({ ...event, ...change })).toThrow())
  it("rejects unversioned/arbitrary wire content", () => {
    const value = projectVehicleAudit(event)
    expect(() => validateVehicleEnvelope({ ...value, version: 2 })).toThrow()
    expect(() => validateVehicleEnvelope({ ...value, plate: "unapproved" })).toThrow()
  })
  it("carries precise rejection codes for source and envelope failures", () => {
    expect(() => projectVehicleAudit({ ...event, module: "dogruadres-access" })).toThrow("INVALID_VEHICLE_SOURCE")
    expect(() => projectVehicleAudit({ ...event, deleted_at: new Date() })).toThrow("INVALID_VEHICLE_SOURCE")
    const value = projectVehicleAudit(event)
    expect(() => validateVehicleEnvelope({ ...value, version: 2 })).toThrow("INVALID_VEHICLE_ENVELOPE")
  })
  it("requires canonical ISO timestamps (rejects date-only and unparsable values, accepts exact ISO)", () => {
    const value = projectVehicleAudit(event)
    expect(() => validateVehicleEnvelope({ ...value, occurred_at: "2026-10-19" })).toThrow("INVALID_VEHICLE_ENVELOPE")
    expect(() => validateVehicleEnvelope({ ...value, occurred_at: "not-a-date" })).toThrow("INVALID_VEHICLE_ENVELOPE")
    expect(() => validateVehicleEnvelope({ ...value, occurred_at: "2026-10-19T00:00:00Z" })).toThrow("INVALID_VEHICLE_ENVELOPE")
    expect(validateVehicleEnvelope({ ...value, occurred_at: "2026-10-19T00:00:00.000Z" }).occurred_at).toBe("2026-10-19T00:00:00.000Z")
  })
  it("projects string timestamps unchanged when already canonical", () => {
    const envelope = projectVehicleAudit({ ...event, occurred_at: "2026-10-19T00:00:00.000Z" })
    expect(envelope.occurred_at).toBe("2026-10-19T00:00:00.000Z")
  })
})
