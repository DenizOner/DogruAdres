import Service from "../service"
import { vehicleValues } from "../validation"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
// Mocked contracts ONLY. Not a PostgreSQL rollback/concurrency/trigger proof.
function fixture() {
  const service = Object.create(Service.prototype) as any
  const context = { transactionManager: { execute: jest.fn(async (): Promise<any[]> => []) } }
  const existing = { id: "daveh_one", organization_id: "org_one", ...vehicleValues({ plate: "34 ABC" }), deleted_at: null }
  const actor = { organizationId: "org_one", personId: "person_one", actorType: "user", actorId: "user_one", role: "admin" }
  const doubles = { listVehicles: jest.fn(async () => [existing]), createVehicles: jest.fn(async v => ({ id: "daveh_new", ...v })),
    updateVehicles: jest.fn(async v => ({ ...existing, ...v })), softDeleteVehicles: jest.fn(async () => undefined),
    createVehicleAuditEvents: jest.fn(async v => ({ id: "davaud_one", ...v })),
    createVehicleAuditOutboxes: jest.fn(async v => ({ id: "davob_one", ...v })) }
  for (const [k,v] of Object.entries(doubles)) Object.defineProperty(service, k, { value: v })
  // MedusaService's real injected repository. @InjectTransactionManager
  // routes through this.transaction(cb) whenever the caller context carries
  // no transactionManager; Object.create bypasses the constructor that
  // normally injects baseRepository_, so provide the faithful double:
  // the callback receives the fixture's transactionManager instance.
  Object.defineProperty(service, "baseRepository_", { value: { transaction: async (cb: any) => cb(context.transactionManager) } })
  return { service, context, existing, actor, ...doubles }
}
describe("Closed Vehicle mutation foundation", () => {
  it("refuses operation until a reviewed current-identity authorization adapter exists", async () => {
    const f = fixture()
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    expect(f.createVehicles).not.toHaveBeenCalled()
  })
  it.each(["create", "update", "delete"])("%s persists one domain mutation, one audit and one source-linked outbox using identical context", async operation => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    await f.service.mutateVehicle_(operation, "org_one", { label: "changed", plate: "35" }, operation === "create" ? undefined : f.existing.id, undefined, f.context)
    expect(f.createVehicleAuditEvents).toHaveBeenCalledTimes(1)
    expect(f.createVehicleAuditOutboxes).toHaveBeenCalledTimes(1)
    // Atomicity invariant: every write must run under the SAME
    // transactionManager instance. Medusa may wrap the caller context
    // (copiedContext) when routing through @InjectTransactionManager, so
    // assert transactionManager identity rather than context-object identity.
    expect(f.createVehicleAuditEvents).toHaveBeenCalledWith(expect.objectContaining({ actor_person_id: "person_one", organization_id: "org_one", module: "dogruadres-vehicle" }), expect.objectContaining({ transactionManager: f.context.transactionManager }))
    expect(f.createVehicleAuditOutboxes).toHaveBeenCalledWith(expect.objectContaining({ source_audit_event_id: "davaud_one", status: "pending" }), expect.objectContaining({ transactionManager: f.context.transactionManager }))
    const write = operation === "create" ? f.createVehicles : operation === "update" ? f.updateVehicles : f.softDeleteVehicles
    const args = write.mock.calls[0] as unknown[]
    expect((args[args.length - 1] as any).transactionManager).toBe(f.context.transactionManager)
  })
  it.each(["createVehicleAuditEvents", "createVehicleAuditOutboxes"] as const)("propagates %s errors to owning transaction", async name => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    f[name].mockRejectedValueOnce(new Error("synthetic failure") as never)
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("synthetic failure")
  })
  it("does not stage audit after domain failure or no-op", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    f.createVehicles.mockRejectedValueOnce(new Error("domain failure") as never)
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow()
    await expect(f.service.mutateVehicle_("update", "org_one", { plate: "34 ABC" }, f.existing.id, undefined, f.context)).rejects.toThrow("VEHICLE_NO_CHANGE")
    expect(f.createVehicleAuditEvents).not.toHaveBeenCalled()
  })
  it("rejects deleted resources, Organization injection, and member deletion", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => ({ ...f.actor, role: "member" }))
    await expect(f.service.mutateVehicle_("delete", "org_one", {}, f.existing.id, undefined, f.context)).rejects.toThrow("VEHICLE_ACCESS_DENIED")
    f.listVehicles.mockResolvedValueOnce([{ ...f.existing, deleted_at: new Date() }] as never)
    await expect(f.service.mutateVehicle_("update", "org_one", { label: "x" }, f.existing.id, undefined, f.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34", organization_id: "org_other" }, undefined, undefined, f.context)).rejects.toThrow()
  })
  it("records live-only uniqueness and permanent outbox identity in the migration source", () => {
    const sql = readFileSync(resolve(__dirname, "../migrations/Migration20261019000000.ts"), "utf8")
    expect(sql).toContain('WHERE deleted_at IS NULL AND plate_key IS NOT NULL')
    expect(sql).toContain('WHERE deleted_at IS NULL AND vin_key IS NOT NULL')
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "IDX_da_vehicle_audit_outbox_source_identity_unique"')
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON "da_vehicle_audit_event"')
    expect(sql).toContain('BEFORE TRUNCATE ON "da_vehicle_audit_event"')
  })

  it("claimVehicleAuditOutbox caps attempt_count at 5 and sets reconcileOnly only when previous_attempt >= 5", async () => {
    const f = fixture()
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1", attempt_count: 5, previous_attempt: 4 }])
    const fifth = await f.service.claimVehicleAuditOutbox(f.context)
    expect(fifth).toMatchObject({ id: "davob_1", attempt: 5, reconcileOnly: false })

    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1", attempt_count: 5, previous_attempt: 5 }])
    const sixth = await f.service.claimVehicleAuditOutbox(f.context)
    expect(sixth).toMatchObject({ id: "davob_1", attempt: 5, reconcileOnly: true })

    f.context.transactionManager.execute.mockResolvedValueOnce([])
    expect(await f.service.claimVehicleAuditOutbox(f.context)).toBeNull()
  })

  it("readClaimedVehicleAudit, acknowledgeVehicleAudit, deferVehicleAudit, and quarantineVehicleAudit enforce lease state", async () => {
    const f = fixture()
    const claim = { id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }

    f.context.transactionManager.execute.mockResolvedValueOnce([])
    expect(await f.service.readClaimedVehicleAudit(claim, f.context)).toEqual({ state: "lost" })

    f.context.transactionManager.execute.mockResolvedValueOnce([{ source_audit_event_id: "davaud_1", id: null }])
    expect(await f.service.readClaimedVehicleAudit(claim, f.context)).toEqual({ state: "invalid" })

    const validRow = { id: "davaud_1", deleted_at: null, action: "vehicle.created" }
    f.context.transactionManager.execute.mockResolvedValueOnce([validRow])
    expect(await f.service.readClaimedVehicleAudit(claim, f.context)).toEqual({ state: "valid", event: validRow })

    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    expect(await f.service.acknowledgeVehicleAudit(claim, f.context)).toBe(true)

    f.context.transactionManager.execute.mockResolvedValueOnce([])
    expect(await f.service.deferVehicleAudit(claim, "INDEX_UNAVAILABLE", f.context)).toBe(false)

    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    expect(await f.service.quarantineVehicleAudit(claim, "INDEX_CONFLICT", f.context)).toBe(true)
  })
})
