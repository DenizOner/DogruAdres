/* eslint-disable @typescript-eslint/no-explicit-any */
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
    createVehicleAuditOutboxes: jest.fn(async v => ({ id: "davob_one", ...v })),
    createVehicleContactLinks: jest.fn(async v => ({ id: "davlink_one", ...v })),
    updateVehicleContactLinks: jest.fn(async v => ({ id: "davlink_one", ...v })),
    createVehicleOrderAssignments: jest.fn(async v => ({ id: "davassign_one", ...v })),
    updateVehicleOrderAssignments: jest.fn(async v => ({ id: "davassign_one", ...v })),
    listVehicleContactLinksBase: jest.fn(async () => []),
    listVehicleOrderAssignmentsBase: jest.fn(async () => []) }
  for (const [k,v] of Object.entries(doubles)) Object.defineProperty(service, k, { value: v })
  // MedusaService's real injected repository. @InjectTransactionManager
  // routes through this.transaction(cb) whenever the caller context carries
  // no transactionManager; Object.create bypasses the constructor that
  // normally injects baseRepository_, so provide the faithful double:
  // the callback receives the fixture's transactionManager instance.
  Object.defineProperty(service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(context.transactionManager) } })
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
  it("trusts the verified Policy A decision for a group-authorized Member delete and still rejects invalid resources", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => ({ ...f.actor, role: "member" }))
    await expect(f.service.mutateVehicle_("delete", "org_one", {}, f.existing.id, undefined, f.context)).resolves.toEqual(f.existing)
    expect(f.softDeleteVehicles).toHaveBeenCalledTimes(1)
    expect(f.createVehicleAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vehicle.deleted", actor_person_id: "person_one" }),
      expect.anything()
    )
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

  // --- Real authorizeMutation_ seam (not doubled): function adapter only ---
  it("authorizeMutation_ delegates to the supplied adapter with operation, organization and context", async () => {
    const f = fixture()
    const adapter = jest.fn(async () => f.actor)
    await f.service.mutateVehicle_("create", "org_one", { plate: "34 XYZ" }, undefined, adapter, f.context)
    expect(adapter).toHaveBeenCalledWith("create", "org_one", f.context)
    expect(f.createVehicles).toHaveBeenCalledTimes(1)
  })

  it("authorizeMutation_ refuses plain mutationActor contexts and missing adapters (INT-05 seam closure, #761)", async () => {
    const f = fixture()
    const withActor = { ...f.context, mutationActor: f.actor } as any
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34 XYZ" }, undefined, undefined, withActor)).rejects.toThrow("VEHICLE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    expect(f.createVehicles).not.toHaveBeenCalled()
    const f3 = fixture()
    await expect(f3.service.authorizeMutation_("create", "org_one", undefined, undefined)).rejects.toThrow("VEHICLE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
  })

  it("mutateVehicle_ requires a transactionManager from the repository transaction", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } })
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, {})).rejects.toThrow("VEHICLE_TRANSACTION_REQUIRED")
    expect(f.createVehicles).not.toHaveBeenCalled()
  })

  it("mutateVehicle_ locks the vehicle row and reads it organization-scoped before update/delete", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    await f.service.mutateVehicle_("update", "org_one", { label: "changed" }, f.existing.id, undefined, f.context)
    expect(f.context.transactionManager.execute).toHaveBeenCalledWith(
      "SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [f.existing.id, "org_one"],
    )
    expect(f.listVehicles).toHaveBeenCalledWith({ id: f.existing.id, organization_id: "org_one" }, { take: 2 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
    await expect(f.service.mutateVehicle_("update", "org_one", { label: "x" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
    f.listVehicles.mockResolvedValueOnce([] as never)
    await expect(f.service.mutateVehicle_("update", "org_one", { label: "x" }, f.existing.id, undefined, f.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
  })

  it("mutateVehicle_ rejects every invalid actor clause (org, person, actor, type, role, member-delete)", async () => {
    const badActors: Array<[string, any]> = [
      ["org mismatch", { organizationId: "org_other" }],
      ["missing personId", { personId: "" }],
      ["missing actorId", { actorId: "" }],
      ["bad actorType", { actorType: "robot" }],
      ["bad role", { role: "superadmin" }],
    ]
    for (const [label, patch] of badActors) {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => ({ ...f.actor, ...patch }))
      await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_ACCESS_DENIED")
      expect(f.createVehicles).not.toHaveBeenCalled()
      void label
    }
  })

  it("mutateVehicle_ supports member/customer actor types and writes operation-specific audit actions", async () => {
    const cases: Array<[string, string, any]> = [
      ["create", "vehicle.created", { actorType: "member", role: "member" }],
      ["update", "vehicle.updated", { actorType: "customer", role: "owner" }],
      ["delete", "vehicle.deleted", { actorType: "user", role: "admin" }],
    ]
    for (const [operation, action, patch] of cases) {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => ({ ...f.actor, ...patch }))
      await f.service.mutateVehicle_(operation, "org_one", { label: "changed", plate: "35" }, operation === "create" ? undefined : f.existing.id, undefined, f.context)
      const auditArg = (f.createVehicleAuditEvents.mock.calls[0] as any[])[0]
      expect(auditArg.action).toBe(action)
      if (operation === "delete") expect(auditArg.changed_fields.fields).toEqual(["deleted_at"])
    }
  })

  it("mutateVehicle_ passes normalized values and organization scope to domain writes", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    await f.service.mutateVehicle_("create", "org_one", { plate: "34 abc 34" }, undefined, undefined, f.context)
    const createArg = (f.createVehicles.mock.calls[0] as any[])[0]
    expect(createArg.organization_id).toBe("org_one")
    expect(createArg.plate_key).toBe("34ABC34")
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    await f2.service.mutateVehicle_("update", "org_one", { label: "renamed" }, f2.existing.id, undefined, f2.context)
    const updateArg = (f2.updateVehicles.mock.calls[0] as any[])[0]
    expect(updateArg).toMatchObject({ id: f2.existing.id, label: "renamed" })
  })

  it("mutateVehicle_ enforces audit and outbox cardinality (id, target, organization, source link)", async () => {
    const badAudits: Array<[string, any]> = [
      ["missing id", v => ({ ...v, id: undefined })],
      ["wrong target", v => ({ ...v, target_id: "daveh_other" })],
      ["wrong organization", v => ({ ...v, organization_id: "org_other" })],
    ]
    for (const [label, map] of badAudits) {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
      f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => map({ id: "davaud_one", ...v }))
      await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
      expect(f.createVehicleAuditOutboxes).not.toHaveBeenCalled()
      void label
    }
    const badOutboxes: Array<[string, any]> = [
      ["missing id", v => ({ ...v, id: undefined })],
      ["wrong source", v => ({ ...v, source_audit_event_id: "davaud_other" })],
    ]
    for (const [label, map] of badOutboxes) {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
      f.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => map({ id: "davob_one", ...v }))
      await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
      void label
    }
  })

  it("public wrappers createVehicle/updateVehicle/deleteVehicle delegate with operation, ids and context", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    const created = await f.service.createVehicle("org_one", { plate: "34 WRP" }, undefined, f.context)
    expect(created.id).toBe("daveh_new")
    const updated = await f.service.updateVehicle("org_one", f.existing.id, { label: "wrapped" }, undefined, f.context)
    expect(updated.label).toBe("wrapped")
    const deleted = await f.service.deleteVehicle("org_one", f.existing.id, undefined, f.context)
    expect(deleted.id).toBe(f.existing.id)
    expect(f.softDeleteVehicles).toHaveBeenCalledTimes(1)
  })

  it("listLiveVehicles paginates in batches of 100 and stops on short/empty/non-array batches", async () => {
    const f = fixture()
    const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}` }))
    f.listVehicles.mockResolvedValueOnce(batch(100) as never).mockResolvedValueOnce(batch(3) as never)
    const all = await f.service.listLiveVehicles("org_one", f.context)
    expect(all).toHaveLength(103)
    expect(f.listVehicles).toHaveBeenNthCalledWith(1, { organization_id: "org_one", deleted_at: null }, { take: 100, skip: 0 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
    expect(f.listVehicles).toHaveBeenNthCalledWith(2, { organization_id: "org_one", deleted_at: null }, { take: 100, skip: 100 }, expect.anything())
    const f2 = fixture(); f2.listVehicles.mockResolvedValueOnce([] as never)
    expect(await f2.service.listLiveVehicles("org_one", f2.context)).toEqual([])
    const f3 = fixture(); f3.listVehicles.mockResolvedValueOnce(undefined as never)
    expect(await f3.service.listLiveVehicles("org_one", f3.context)).toEqual([])
  })

  it("listAllVehicles paginates live and archived rows in descending creation order", async () => {
    const f = fixture()
    const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}` }))
    f.listVehicles.mockResolvedValueOnce(batch(100) as never).mockResolvedValueOnce(batch(2) as never)
    // Exercise the optional Medusa context default as the API route does.
    const all = await f.service.listAllVehicles("org_one")
    expect(all).toHaveLength(102)
    expect(f.listVehicles).toHaveBeenNthCalledWith(
      1,
      { organization_id: "org_one" },
      { withDeleted: true, order: { created_at: "DESC" }, take: 100, skip: 0 },
      {}
    )
    expect(f.listVehicles).toHaveBeenNthCalledWith(
      2,
      { organization_id: "org_one" },
      { withDeleted: true, order: { created_at: "DESC" }, take: 100, skip: 100 },
      {}
    )

    // Invalid repository results must fail closed rather than being treated
    // as an iterable or leaking malformed archive records to the caller.
    const invalid = fixture()
    invalid.listVehicles.mockResolvedValueOnce({ length: 100 } as never)
    expect(await invalid.service.listAllVehicles("org_one")).toEqual([])
  })

  it("getLiveVehicle returns the single scoped row or null", async () => {
    const f = fixture()
    expect(await f.service.getLiveVehicle("org_one", f.existing.id, f.context)).toEqual(f.existing)
    expect(f.listVehicles).toHaveBeenCalledWith({ id: f.existing.id, organization_id: "org_one", deleted_at: null }, { take: 1 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
    const f2 = fixture(); f2.listVehicles.mockResolvedValueOnce([] as never)
    expect(await f2.service.getLiveVehicle("org_one", "missing", f2.context)).toBeNull()
  })

  it("listVehicleContactLinks filters unlinked rows unless history is included, and paginates via Base", async () => {
    const f = fixture()
    f.listVehicleContactLinksBase.mockResolvedValueOnce([{ id: "l1" }] as never)
    await f.service.listVehicleContactLinks("org_one", "veh_1", false, f.context)
    expect(f.listVehicleContactLinksBase).toHaveBeenCalledWith(
      { organization_id: "org_one", vehicle_id: "veh_1", deleted_at: null, unlinked_at: null }, { take: 100, skip: 0 }, expect.objectContaining({ transactionManager: f.context.transactionManager }),
    )
    const f2 = fixture()
    f2.listVehicleContactLinksBase.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({ id: `l${i}` })) as never)
    f2.listVehicleContactLinksBase.mockResolvedValueOnce([{ id: "last" }] as never)
    const all = await f2.service.listVehicleContactLinks("org_one", "veh_1", true, f2.context)
    expect(all).toHaveLength(101)
    const histFilter = (f2.listVehicleContactLinksBase.mock.calls[0] as any[])[0]
    expect(histFilter).not.toHaveProperty("unlinked_at")
  })

  it("listVehicleOrderAssignments builds scoped filters and paginates via Base", async () => {
    const f = fixture()
    f.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    await f.service.listVehicleOrderAssignments("org_one", { vehicle_id: "veh_1", order_item_id: "oi_1" }, f.context)
    expect(f.listVehicleOrderAssignmentsBase).toHaveBeenCalledWith(
      { organization_id: "org_one", deleted_at: null, vehicle_id: "veh_1", order_item_id: "oi_1", unassigned_at: null }, { take: 100, skip: 0 }, expect.objectContaining({ transactionManager: f.context.transactionManager }),
    )
    const f2 = fixture()
    f2.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    await f2.service.listVehicleOrderAssignments("org_one", { include_history: true }, f2.context)
    const filter = (f2.listVehicleOrderAssignmentsBase.mock.calls[0] as any[])[0]
    expect(filter).not.toHaveProperty("unassigned_at")
  })

  it("linkContactToVehicle creates/updates links with lock, authorization and linked audit+outbox", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f = mk()
    const link = await f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", "note", undefined, f.context)
    expect(link.id).toBe("davlink_one")
    expect(f.context.transactionManager.execute).toHaveBeenCalledWith(
      "SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE", [f.existing.id, "org_one"],
    )
    expect(f.createVehicleContactLinks).toHaveBeenCalledWith(expect.objectContaining({ linked_by_person_id: "person_one", contact_id: "contact_1", role_label: "driver" }), expect.objectContaining({ transactionManager: f.context.transactionManager }))
    const auditArg = (f.createVehicleAuditEvents.mock.calls[0] as any[])[0]
    expect(auditArg.action).toBe("vehicle.contact_linked")
    expect(f.createVehicleAuditOutboxes).toHaveBeenCalledTimes(1)
    const f2 = mk()
    Object.defineProperty(f2.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_existing" }]) })
    await f2.service.linkContactToVehicle("org_one", f2.existing.id, "contact_1", "owner", null, undefined, f2.context)
    expect(f2.updateVehicleContactLinks).toHaveBeenCalledWith(expect.objectContaining({ id: "davlink_existing", role_label: "owner" }), expect.anything())
    expect(f2.createVehicleContactLinks).not.toHaveBeenCalled()
    const f3 = mk()
    Object.defineProperty(f3.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } }); await expect(f3.service.linkContactToVehicle("org_one", f3.existing.id, "contact_1", "driver", null, undefined, {})).rejects.toThrow("VEHICLE_TRANSACTION_REQUIRED")
    const f4 = mk(); f4.service.authorizeMutation_ = jest.fn(async () => ({ ...f4.actor, role: "robot" }))
    await expect(f4.service.linkContactToVehicle("org_one", f4.existing.id, "contact_1", "driver", null, undefined, f4.context)).rejects.toThrow("VEHICLE_ACCESS_DENIED")
    const f5 = mk(); f5.listVehicles.mockResolvedValueOnce([] as never)
    await expect(f5.service.linkContactToVehicle("org_one", f5.existing.id, "contact_1", "driver", null, undefined, f5.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
  })

  it("unlinkContactFromVehicle unlinks with audit, honors expectedLinkId and missing-link errors", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mk()
    const result = await f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)
    expect(result.id).toBe("davlink_one")
    expect(f.updateVehicleContactLinks).toHaveBeenCalledWith(expect.objectContaining({ id: "davlink_one" }), expect.objectContaining({ transactionManager: f.context.transactionManager }))
    expect((f.updateVehicleContactLinks.mock.calls[0] as any[])[0].unlinked_at).toBeInstanceOf(Date)
    expect((f.createVehicleAuditEvents.mock.calls[0] as any[])[0].action).toBe("vehicle.contact_unlinked")
    const f2 = mk()
    expect(await f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context, "davlink_other")).toBeNull()
    expect(f2.updateVehicleContactLinks).not.toHaveBeenCalled()
    expect(f2.createVehicleAuditEvents).not.toHaveBeenCalled()
    const f3 = mk(); Object.defineProperty(f3.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await expect(f3.service.unlinkContactFromVehicle("org_one", f3.existing.id, "contact_1", undefined, f3.context)).rejects.toThrow("VEHICLE_CONTACT_LINK_NOT_FOUND")
    const f4 = mk()
    Object.defineProperty(f4.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } })
    await expect(f4.service.unlinkContactFromVehicle("org_one", f4.existing.id, "contact_1", undefined, {})).rejects.toThrow("VEHICLE_TRANSACTION_REQUIRED")
  })

  const orderInput = (overrides: any = {}) => ({
    organizationId: "org_one", vehicleId: "daveh_one", orderGroupId: "og_1", orderId: "ord_1", orderItemId: "oi_1",
    quantity: 2, lineItemTotalQuantity: 5, itemTitleSnapshot: "Item", orderDisplayIdSnapshot: 7,
    orderStatusSnapshot: "pending", unitPriceSnapshotTry: "100.00", notes: null, ...overrides,
  })

  it("assignOrderItemToVehicle creates/updates assignments with locks, quantity guard and audit", async () => {
    const mk = () => {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
      Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
      return f
    }
    const f = mk()
    const assignment = await f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)
    expect(assignment.id).toBe("davassign_one")
    expect(f.createVehicleOrderAssignments).toHaveBeenCalledWith(expect.objectContaining({ assigned_by_person_id: "person_one", quantity: 2, order_item_id: "oi_1" }), expect.objectContaining({ transactionManager: f.context.transactionManager }))
    expect((f.createVehicleAuditEvents.mock.calls[0] as any[])[0].action).toBe("vehicle.order_assigned")
    const f2 = mk()
    Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_existing", vehicle_id: "daveh_one", quantity: 1 }]) })
    await f2.service.assignOrderItemToVehicle(orderInput({ quantity: 3 }), undefined, f2.context)
    expect(f2.updateVehicleOrderAssignments).toHaveBeenCalledWith(expect.objectContaining({ id: "davassign_existing", quantity: 3 }), expect.anything())
    expect(f2.createVehicleOrderAssignments).not.toHaveBeenCalled()
    const f3 = mk()
    await expect(f3.service.assignOrderItemToVehicle(orderInput({ quantity: 0 }), undefined, f3.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_INVALID")
    const f4 = mk()
    await expect(f4.service.assignOrderItemToVehicle(orderInput({ quantity: 1.5 }), undefined, f4.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_INVALID")
    const f5 = mk()
    Object.defineProperty(f5.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "a1", vehicle_id: "daveh_other", quantity: 4 }]) })
    await expect(f5.service.assignOrderItemToVehicle(orderInput({ quantity: 2 }), undefined, f5.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_EXCEEDED")
    const f6 = mk()
    Object.defineProperty(f6.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } })
    await expect(f6.service.assignOrderItemToVehicle(orderInput(), undefined, {})).rejects.toThrow("VEHICLE_TRANSACTION_REQUIRED")
    const f7 = mk(); f7.listVehicles.mockResolvedValueOnce([] as never)
    await expect(f7.service.assignOrderItemToVehicle(orderInput(), undefined, f7.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
  })

  it("unassignOrderItemFromVehicle unassigns with audit and enforces existence", async () => {
    const mk = () => {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
      Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_one", vehicle_id: "daveh_one", order_item_id: "oi_1" }]) })
      return f
    }
    const f = mk()
    const result = await f.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f.context)
    expect(result.id).toBe("davassign_one")
    expect(f.updateVehicleOrderAssignments).toHaveBeenCalledWith(expect.objectContaining({ id: "davassign_one" }), expect.anything())
    expect((f.updateVehicleOrderAssignments.mock.calls[0] as any[])[0].unassigned_at).toBeInstanceOf(Date)
    expect((f.createVehicleAuditEvents.mock.calls[0] as any[])[0].action).toBe("vehicle.order_unassigned")
    const f2 = mk(); Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await expect(f2.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f2.context)).rejects.toThrow("VEHICLE_ORDER_ASSIGNMENT_NOT_FOUND")
    const f3 = mk(); f3.listVehicles.mockResolvedValueOnce([] as never)
    await expect(f3.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f3.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
    const f4 = mk()
    Object.defineProperty(f4.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } })
    await expect(f4.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, {})).rejects.toThrow("VEHICLE_TRANSACTION_REQUIRED")
  })

  it("audit delivery methods require transactionManager, tolerate empty results and send exact SQL params", async () => {
    const f = fixture()
    const claim = { id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }
    Object.defineProperty(f.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(undefined) } })
    await expect(f.service.claimVehicleAuditOutbox({} as any)).rejects.toThrow("VEHICLE_DELIVERY_TRANSACTION_REQUIRED")
    await expect(f.service.readClaimedVehicleAudit(claim, {} as any)).rejects.toThrow("VEHICLE_DELIVERY_TRANSACTION_REQUIRED")
    Object.defineProperty(f.service, "baseRepository_", { configurable: true, writable: true, value: { transaction: async (cb: any) => cb(f.context.transactionManager) } })
    f.context.transactionManager.execute.mockResolvedValueOnce(undefined as never)
    expect(await f.service.claimVehicleAuditOutbox(f.context)).toBeNull()
    f.context.transactionManager.execute.mockResolvedValueOnce(undefined as never)
    expect(await f.service.readClaimedVehicleAudit(claim, f.context)).toEqual({ state: "lost" })
    f.context.transactionManager.execute.mockResolvedValueOnce([{ source_audit_event_id: "davaud_1", id: "davaud_1", deleted_at: new Date() }])
    expect(await f.service.readClaimedVehicleAudit(claim, f.context)).toEqual({ state: "invalid" })
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    await f.service.acknowledgeVehicleAudit(claim, f.context)
    const ackCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(ackCall[0]).toContain('"status" = \'delivered\'')
    expect(ackCall[1]).toEqual([claim.id, claim.leaseToken])
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    await f.service.deferVehicleAudit(claim, "INDEX_UNAVAILABLE", f.context)
    const deferCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(deferCall[0]).toContain('"next_attempt_at" = now() + (? * interval \'1 second\')')
    expect(deferCall[1]).toEqual([30, "INDEX_UNAVAILABLE", claim.id, claim.leaseToken])
    f.context.transactionManager.execute.mockResolvedValueOnce(undefined as never)
    expect(await f.service.quarantineVehicleAudit(claim, "INDEX_CONFLICT", f.context)).toBe(false)
  })

  it("mutateVehicle_ writes exact changed_fields for create (all fields) and update (diff only)", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    await f.service.mutateVehicle_("create", "org_one", { plate: "34 NEW" }, undefined, undefined, f.context)
    expect((f.createVehicleAuditEvents.mock.calls[0] as any[])[0].changed_fields).toEqual({ fields: ["plate", "vin", "label", "make", "model", "model_year"] })
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    await f2.service.mutateVehicle_("update", "org_one", { label: "changed", plate: "35" }, f2.existing.id, undefined, f2.context)
    expect((f2.createVehicleAuditEvents.mock.calls[0] as any[])[0].changed_fields).toEqual({ fields: ["plate", "label"] })
  })

  it("mutateVehicle_ rejects null audit/outbox results with cardinality errors", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    f.createVehicleAuditEvents.mockResolvedValueOnce(null as never)
    await expect(f.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    f2.createVehicleAuditOutboxes.mockResolvedValueOnce(null as never)
    await expect(f2.service.mutateVehicle_("create", "org_one", { plate: "34" }, undefined, undefined, f2.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("link/unlink write exact audit attribution, changed_fields and outbox envelope fields", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f = mk()
    await f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", "note", undefined, f.context)
    const audit = (f.createVehicleAuditEvents.mock.calls[0] as any[])[0]
    expect(audit).toMatchObject({ module: "dogruadres-vehicle", organization_id: "org_one", actor_person_id: "person_one", actor_type: "user", actor_id: "user_one", role_context: "admin", action: "vehicle.contact_linked", resource: "vehicle", target_id: f.existing.id })
    expect(audit.changed_fields).toEqual({ fields: ["contact_links"], contact_id: "contact_1", role_label: "driver" })
    const outbox = (f.createVehicleAuditOutboxes.mock.calls[0] as any[])[0]
    expect(outbox).toMatchObject({ source_audit_event_id: "davaud_one", source_module: "dogruadres-vehicle", envelope_version: 1, status: "pending" })
    expect(outbox.envelope.action).toBe("vehicle.contact_linked")
    const f2 = mk()
    Object.defineProperty(f2.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) })
    await f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)
    const unlinkAudit = (f2.createVehicleAuditEvents.mock.calls[0] as any[])[0]
    expect(unlinkAudit).toMatchObject({ module: "dogruadres-vehicle", organization_id: "org_one", actor_person_id: "person_one", actor_type: "user", actor_id: "user_one", role_context: "admin", action: "vehicle.contact_unlinked", resource: "vehicle", target_id: f2.existing.id })
    expect(unlinkAudit.changed_fields).toEqual({ fields: ["contact_links"], contact_id: "contact_1" })
  })

  it("assignOrderItemToVehicle takes vehicle, advisory and assignment locks in order and writes exact audit payload", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)
    const calls = f.context.transactionManager.execute.mock.calls as any[][]
    expect(calls).toHaveLength(3)
    expect(calls[0]).toEqual(['SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE', ["daveh_one", "org_one"]])
    expect(calls[1][0]).toContain("pg_advisory_xact_lock(hashtext('da_vehicle_order_item'), hashtext(?))")
    expect(calls[1][1]).toEqual(["org_one:oi_1"])
    expect(calls[2]).toEqual(['SELECT id FROM da_vehicle_order_assignment WHERE organization_id = ? AND order_item_id = ? AND deleted_at IS NULL AND unassigned_at IS NULL FOR UPDATE', ["org_one", "oi_1"]])
    const audit = (f.createVehicleAuditEvents.mock.calls[0] as any[])[0]
    expect(audit).toMatchObject({ module: "dogruadres-vehicle", organization_id: "org_one", actor_person_id: "person_one", actor_type: "user", actor_id: "user_one", role_context: "admin", action: "vehicle.order_assigned", resource: "vehicle", target_id: "daveh_one" })
    expect(audit.changed_fields).toEqual({ fields: ["order_assignments"], order_group_id: "og_1", order_id: "ord_1", order_item_id: "oi_1", quantity: 2 })
  })

  it("assignOrderItemToVehicle update branch carries snapshots and otherQty excludes same-vehicle rows", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_existing", vehicle_id: "daveh_one", quantity: 1, order_item_id: "oi_1" }]) })
    await f.service.assignOrderItemToVehicle(orderInput({ quantity: 3 }), undefined, f.context)
    expect(f.updateVehicleOrderAssignments).toHaveBeenCalledWith({
      id: "davassign_existing", quantity: 3, notes: null,
    }, expect.anything())
    const updatePayload = f.updateVehicleOrderAssignments.mock.calls[0][0]
    expect(updatePayload).not.toHaveProperty("item_title_snapshot")
    expect(updatePayload).not.toHaveProperty("order_display_id_snapshot")
    expect(updatePayload).not.toHaveProperty("order_status_snapshot")
    expect(updatePayload).not.toHaveProperty("unit_price_snapshot_try")
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [
      { id: "same", vehicle_id: "daveh_one", quantity: 1 }, { id: "other", vehicle_id: "daveh_other", quantity: 5 },
    ]) })
    await expect(f2.service.assignOrderItemToVehicle(orderInput({ quantity: 1 }), undefined, f2.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_EXCEEDED")
  })

  it("assignOrderItemToVehicle accepts quantity/total of 1 and rejects fractional total quantity", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await f.service.assignOrderItemToVehicle(orderInput({ quantity: 1, lineItemTotalQuantity: 1 }), undefined, f.context)
    expect(f.createVehicleOrderAssignments).toHaveBeenCalledTimes(1)
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await expect(f2.service.assignOrderItemToVehicle(orderInput({ lineItemTotalQuantity: 2.5 }), undefined, f2.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_INVALID")
  })

  it("unassignOrderItemFromVehicle writes exact audit changed_fields", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_one", vehicle_id: "daveh_one", order_item_id: "oi_1" }]) })
    await f.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f.context)
    const audit = (f.createVehicleAuditEvents.mock.calls[0] as any[])[0]
    expect(audit).toMatchObject({ module: "dogruadres-vehicle", organization_id: "org_one", action: "vehicle.order_unassigned", resource: "vehicle", target_id: "daveh_one" })
    expect(audit.changed_fields).toEqual({ fields: ["order_assignments"], order_item_id: "oi_1" })
  })

  it("listLiveVehicles stops on non-array batch even when its length is >= 100", async () => {
    const f = fixture()
    f.listVehicles.mockResolvedValueOnce({ length: 100 } as never)
    expect(await f.service.listLiveVehicles("org_one", f.context)).toEqual([])
  })

  it("listVehicleContactLinks_ advances skip by full batch size", async () => {
    const f = fixture()
    f.listVehicleContactLinksBase.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({ id: `l${i}` })) as never)
    f.listVehicleContactLinksBase.mockResolvedValueOnce([] as never)
    const all = await f.service.listVehicleContactLinks("org_one", "veh_1", true, f.context)
    expect(all).toHaveLength(100)
    expect((f.listVehicleContactLinksBase.mock.calls[1] as any[])[1]).toEqual({ take: 100, skip: 100 })
  })

  it("listVehicleOrderAssignments builds exact filters for vehicle-only, item-only and org-level scopes", async () => {
    const f = fixture()
    f.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    await f.service.listVehicleOrderAssignments("org_one", { vehicle_id: "veh_1" }, f.context)
    expect((f.listVehicleOrderAssignmentsBase.mock.calls[0] as any[])[0]).toStrictEqual({ organization_id: "org_one", deleted_at: null, vehicle_id: "veh_1", unassigned_at: null })
    const f2 = fixture()
    f2.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    await f2.service.listVehicleOrderAssignments("org_one", { order_item_id: "oi_9" }, f2.context)
    expect((f2.listVehicleOrderAssignmentsBase.mock.calls[0] as any[])[0]).toStrictEqual({ organization_id: "org_one", deleted_at: null, order_item_id: "oi_9", unassigned_at: null })
    const f3 = fixture()
    f3.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    await f3.service.listVehicleOrderAssignments("org_one", {}, f3.context)
    expect((f3.listVehicleOrderAssignmentsBase.mock.calls[0] as any[])[0]).toStrictEqual({ organization_id: "org_one", deleted_at: null, unassigned_at: null })
  })

  it("recordVehicleAudit_ rejects null audit/outbox results via the link path", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f = mk(); f.createVehicleAuditEvents.mockResolvedValueOnce(null as never)
    await expect(f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", null, undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f2 = mk(); f2.createVehicleAuditOutboxes.mockResolvedValueOnce(null as never)
    await expect(f2.service.linkContactToVehicle("org_one", f2.existing.id, "contact_1", "driver", null, undefined, f2.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("assignOrderItemToVehicle authorizes via adapter with update operation and rejects zero total quantity", async () => {
    const f = fixture()
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    const adapter = jest.fn(async () => f.actor)
    await f.service.assignOrderItemToVehicle(orderInput(), adapter, f.context)
    expect(adapter).toHaveBeenCalledWith("update", "org_one", f.context)
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await expect(f2.service.assignOrderItemToVehicle(orderInput({ lineItemTotalQuantity: 0 }), undefined, f2.context)).rejects.toThrow("VEHICLE_ORDER_QUANTITY_INVALID")
  })

  it("unlinkContactFromVehicle locks the vehicle row before authorization", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) })
    await f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)
    expect(f.context.transactionManager.execute).toHaveBeenCalledWith(
      "SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE", [f.existing.id, "org_one"],
    )
    expect(f.listVehicles).toHaveBeenCalledWith({ id: f.existing.id, organization_id: "org_one" }, { take: 2 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
  })

  it("listVehicleContactLinks stops on non-array batch", async () => {
    const f = fixture()
    f.listVehicleContactLinksBase.mockResolvedValueOnce({ length: 100 } as never)
    expect(await f.service.listVehicleContactLinks("org_one", "veh_1", true, f.context)).toEqual([])
  })

  it("acknowledge/defer return false on empty delivery results", async () => {
    const f = fixture()
    const claim = { id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }
    f.context.transactionManager.execute.mockResolvedValueOnce(undefined as never)
    expect(await f.service.acknowledgeVehicleAudit(claim, f.context)).toBe(false)
    f.context.transactionManager.execute.mockResolvedValueOnce(undefined as never)
    expect(await f.service.deferVehicleAudit(claim, "INDEX_UNAVAILABLE", f.context)).toBe(false)
  })

  it("link create/update payloads are exact (no dropped or blanked fields)", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f = mk()
    await f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", "note", undefined, f.context)
    expect((f.createVehicleContactLinks.mock.calls[0] as any[])[0]).toStrictEqual({
      organization_id: "org_one", vehicle_id: f.existing.id, contact_id: "contact_1", role_label: "driver", notes: "note",
      linked_by_person_id: "person_one", unlinked_at: null,
    })
    const f2 = mk()
    Object.defineProperty(f2.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_existing" }]) })
    await f2.service.linkContactToVehicle("org_one", f2.existing.id, "contact_1", "owner", null, undefined, f2.context)
    expect((f2.updateVehicleContactLinks.mock.calls[0] as any[])[0]).toStrictEqual({ id: "davlink_existing", role_label: "owner", notes: null })
  })

  it("link path rejects audit/outbox cardinality mismatches beyond null results", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f = mk(); f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, target_id: "daveh_other" }))
    await expect(f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", null, undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f2 = mk(); f2.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, organization_id: "org_other" }))
    await expect(f2.service.linkContactToVehicle("org_one", f2.existing.id, "contact_1", "driver", null, undefined, f2.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f3 = mk(); f3.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => ({ id: "davob_one", ...v, source_audit_event_id: "davaud_other" }))
    await expect(f3.service.linkContactToVehicle("org_one", f3.existing.id, "contact_1", "driver", null, undefined, f3.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("assign create payload is exact and unlink update payload is exact", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)
    expect((f.createVehicleOrderAssignments.mock.calls[0] as any[])[0]).toStrictEqual({
      organization_id: "org_one", vehicle_id: "daveh_one", order_group_id: "og_1", order_id: "ord_1", order_item_id: "oi_1",
      quantity: 2, item_title_snapshot: "Item", order_display_id_snapshot: 7, order_status_snapshot: "pending",
      unit_price_snapshot_try: "100.00", notes: null, assigned_by_person_id: "person_one", unassigned_at: null,
    })
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    Object.defineProperty(f2.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) })
    await f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)
    expect((f2.updateVehicleContactLinks.mock.calls[0] as any[])[0]).toStrictEqual({ id: "davlink_one", unlinked_at: expect.any(Date) })
  })

  it("unlink inline cardinality checks reject wrong-target audit and wrong-source outbox", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mk(); f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, target_id: "daveh_other" }))
    await expect(f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f2 = mk(); f2.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => ({ id: "davob_one", ...v, source_audit_event_id: "davaud_other" }))
    await expect(f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("assign path rejects wrong-organization audit through recordVehicleAudit_", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, organization_id: "org_other" }))
    await expect(f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    expect(f.createVehicleAuditOutboxes).not.toHaveBeenCalled()
  })

  it("delivery claim/read/quarantine send exact SQL fragments and lease params", async () => {
    const f = fixture()
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1", lease_token: "tok_1", attempt: 1, reconcile_only: false }])
    const claim = await f.service.claimVehicleAuditOutbox(f.context)
    expect(claim?.id).toBe("davob_1")
    const claimCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(claimCall[0]).toContain("FOR UPDATE SKIP LOCKED")
    expect(claimCall[1]).toHaveLength(1)
    expect(typeof claimCall[1][0]).toBe("string")
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    await f.service.quarantineVehicleAudit({ id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }, "INDEX_CONFLICT", f.context)
    const qCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(qCall[1]).toEqual(["INDEX_CONFLICT", "davob_1", "tok_1"])
  })

  it("assign writes outbox envelope with source module and version", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    await f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)
    const outbox = (f.createVehicleAuditOutboxes.mock.calls[0] as any[])[0]
    expect(outbox).toMatchObject({ source_audit_event_id: "davaud_one", source_module: "dogruadres-vehicle", envelope_version: 1, status: "pending" })
    expect(outbox.envelope).toMatchObject({ version: 1, source_module: "dogruadres-vehicle", action: "vehicle.order_assigned" })
  })

  it("unlink inline cardinality rejects wrong-organization audit; assign recordVehicleAudit_ rejects wrong-target audit and wrong-source outbox via unassign", async () => {
    const mkLink = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mkLink(); f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, organization_id: "org_other" }))
    await expect(f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const mkAssign = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f2 = mkAssign(); f2.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, target_id: "daveh_other" }))
    await expect(f2.service.assignOrderItemToVehicle(orderInput(), undefined, f2.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    expect(f2.createVehicleAuditOutboxes).not.toHaveBeenCalled()
    const f3 = fixture(); f3.service.authorizeMutation_ = jest.fn(async () => f3.actor)
    Object.defineProperty(f3.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_one", vehicle_id: "daveh_one", order_item_id: "oi_1" }]) })
    f3.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => ({ id: "davob_one", ...v, source_audit_event_id: "davaud_other" }))
    await expect(f3.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f3.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("link/unlink authorize through adapter with update operation and Raw filter is exact", async () => {
    const f = fixture()
    Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    const adapter = jest.fn(async () => f.actor)
    await f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", null, adapter, f.context)
    expect(adapter).toHaveBeenCalledWith("update", "org_one", f.context)
    const rawFn = (f.service as any).listVehicleContactLinksRaw_
    expect(rawFn).toHaveBeenCalledWith(
      { organization_id: "org_one", vehicle_id: f.existing.id, contact_id: "contact_1", unlinked_at: null, deleted_at: null },
      { take: 1 },
      expect.objectContaining({ transactionManager: f.context.transactionManager }),
    )
    const f2 = fixture()
    Object.defineProperty(f2.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) })
    const adapter2 = jest.fn(async () => f2.actor)
    await f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", adapter2, f2.context)
    expect(adapter2).toHaveBeenCalledWith("update", "org_one", f2.context)
  })

  it("unassign locks the vehicle row (no deleted filter) and readClaimed sends exact lease params", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_one", vehicle_id: "daveh_one", order_item_id: "oi_1" }]) })
    await f.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", undefined, f.context)
    expect(f.context.transactionManager.execute).toHaveBeenCalledWith(
      "SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? FOR UPDATE", ["daveh_one", "org_one"],
    )
    const claim = { id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1", source_audit_event_id: "davaud_1", deleted_at: null, occurred_at: new Date(), organization_id: "org_one", actor_person_id: "person_one", actor_type: "user", actor_id: "user_one", role_context: null, action: "vehicle.created", resource: "vehicle", target_id: "daveh_one" }])
    await f.service.readClaimedVehicleAudit(claim, f.context)
    const readCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(readCall[1]).toEqual([claim.id, claim.leaseToken])
    expect(readCall[0]).toContain('o."lease_token" = ?')
  })

  it("listVehicleOrderAssignments_ advances skip by full batch size", async () => {
    const f = fixture()
    f.listVehicleOrderAssignmentsBase.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({ id: `a${i}` })) as never)
    f.listVehicleOrderAssignmentsBase.mockResolvedValueOnce([] as never)
    const all = await f.service.listVehicleOrderAssignments("org_one", { vehicle_id: "veh_1" }, f.context)
    expect(all).toHaveLength(100)
    expect((f.listVehicleOrderAssignmentsBase.mock.calls[1] as any[])[1]).toEqual({ take: 100, skip: 100 })
  })

  it("pagination loops stop on short batch and never fetch the sentinel batch beyond it", async () => {
    // Sentinel design: a huge third batch sits behind the short second batch.
    // Correct code breaks at the short batch (100+3, exactly 2 calls); a mutant
    // that drops the <take break fetches the sentinel (1102 rows, 3 calls).
    // The separate length===0 break is redundant given the <take break (empty
    // batch is also short), so those clauses are equivalent by construction.
    const hundred = Array.from({ length: 100 }, (_, i) => ({ id: `v${i}` }))
    const three = [{ id: "s1" }, { id: "s2" }, { id: "s3" }]
    const sentinel = Array.from({ length: 999 }, (_, i) => ({ id: `x${i}` }))
    const f = fixture()
    f.listVehicles.mockResolvedValueOnce(hundred as never).mockResolvedValueOnce(three as never).mockResolvedValueOnce(sentinel as never)
    expect(await f.service.listLiveVehicles("org_one", f.context)).toHaveLength(103)
    expect(f.listVehicles).toHaveBeenCalledTimes(2)
    expect((f.listVehicles.mock.calls[1] as any[])[1]).toEqual({ take: 100, skip: 100 })
    const f2 = fixture()
    f2.listVehicleContactLinksBase.mockResolvedValueOnce(hundred as never).mockResolvedValueOnce(three as never).mockResolvedValueOnce(sentinel as never)
    expect(await f2.service.listVehicleContactLinks("org_one", "veh_1", true, f2.context)).toHaveLength(103)
    expect(f2.listVehicleContactLinksBase).toHaveBeenCalledTimes(2)
    expect((f2.listVehicleContactLinksBase.mock.calls[1] as any[])[1]).toEqual({ take: 100, skip: 100 })
    const f3 = fixture()
    f3.listVehicleOrderAssignmentsBase.mockResolvedValueOnce(hundred as never).mockResolvedValueOnce(three as never).mockResolvedValueOnce(sentinel as never)
    expect(await f3.service.listVehicleOrderAssignments("org_one", { vehicle_id: "veh_1" }, f3.context)).toHaveLength(103)
    expect(f3.listVehicleOrderAssignmentsBase).toHaveBeenCalledTimes(2)
    expect((f3.listVehicleOrderAssignmentsBase.mock.calls[1] as any[])[1]).toEqual({ take: 100, skip: 100 })
  })

  it("link reads vehicle with take-2 scoped config; unlink rejects deleted vehicle and honors matching expectedLinkId", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mk()
    await f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", null, undefined, f.context)
    expect(f.listVehicles).toHaveBeenCalledWith({ id: f.existing.id, organization_id: "org_one" }, { take: 2 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
    const f2 = mk(); f2.listVehicles.mockResolvedValueOnce([{ ...f2.existing, deleted_at: new Date() }] as never)
    await expect(f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
    const f3 = mk()
    const unlinked = await f3.service.unlinkContactFromVehicle("org_one", f3.existing.id, "contact_1", undefined, f3.context, "davlink_one")
    expect(unlinked.id).toBe("davlink_one")
    const rawFn = (f3.service as any).listVehicleContactLinksRaw_
    expect(rawFn).toHaveBeenCalledWith(
      { organization_id: "org_one", vehicle_id: f3.existing.id, contact_id: "contact_1", unlinked_at: null, deleted_at: null },
      { take: 1 },
      expect.objectContaining({ transactionManager: f3.context.transactionManager }),
    )
  })

  it("unlink rejects wrong-target audit and missing-id outbox; assign rejects null audit and wrong-source outbox via recordVehicleAudit_", async () => {
    const mkLink = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mkLink(); f.createVehicleAuditEvents.mockImplementationOnce(async (v: any) => ({ id: "davaud_one", ...v, target_id: "daveh_other" }))
    await expect(f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f2 = mkLink(); f2.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => ({ ...v, id: undefined }))
    await expect(f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
    const mkAssign = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) }); return f }
    const f3 = mkAssign(); f3.createVehicleAuditEvents.mockResolvedValueOnce(null as never)
    await expect(f3.service.assignOrderItemToVehicle(orderInput(), undefined, f3.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f4 = mkAssign(); f4.createVehicleAuditOutboxes.mockImplementationOnce(async (v: any) => ({ id: "davob_one", ...v, source_audit_event_id: "davaud_other" }))
    await expect(f4.service.assignOrderItemToVehicle(orderInput(), undefined, f4.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
  })

  it("assign reads vehicle take-2 and assignments with exact live filter; duplicate same-vehicle rows take create branch", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    const assignmentsFn = jest.fn(async () => [])
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: assignmentsFn })
    await f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)
    expect(f.listVehicles).toHaveBeenCalledWith({ id: "daveh_one", organization_id: "org_one" }, { take: 2 }, expect.objectContaining({ transactionManager: f.context.transactionManager }))
    expect(assignmentsFn).toHaveBeenCalledWith(
      { organization_id: "org_one", order_item_id: "oi_1", unassigned_at: null, deleted_at: null },
      expect.objectContaining({ transactionManager: f.context.transactionManager }),
    )
    const f2 = fixture(); f2.service.authorizeMutation_ = jest.fn(async () => f2.actor)
    Object.defineProperty(f2.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [
      { id: "a1", vehicle_id: "daveh_one", quantity: 1 }, { id: "a2", vehicle_id: "daveh_one", quantity: 1 },
    ]) })
    await f2.service.assignOrderItemToVehicle(orderInput({ quantity: 1, lineItemTotalQuantity: 5 }), undefined, f2.context)
    expect(f2.createVehicleOrderAssignments).toHaveBeenCalledTimes(1)
    expect(f2.updateVehicleOrderAssignments).not.toHaveBeenCalled()
  })

  it("unassign authorizes via adapter, requires a live vehicle and applies the exact assignments filter; quarantine SQL names quarantined status", async () => {
    const f = fixture()
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davassign_one", vehicle_id: "daveh_one", order_item_id: "oi_1" }]) })
    const adapter = jest.fn(async () => f.actor)
    await f.service.unassignOrderItemFromVehicle("org_one", "daveh_one", "oi_1", adapter, f.context)
    expect(adapter).toHaveBeenCalledWith("update", "org_one", f.context)
    expect(f.listVehicles).toHaveBeenCalledWith(
      { id: "daveh_one", organization_id: "org_one", deleted_at: null },
      { take: 2 },
      expect.objectContaining({ transactionManager: f.context.transactionManager })
    )
    expect((f.service as any).listVehicleOrderAssignments_).toHaveBeenCalledWith(
      { organization_id: "org_one", vehicle_id: "daveh_one", order_item_id: "oi_1", unassigned_at: null, deleted_at: null },
      expect.objectContaining({ transactionManager: f.context.transactionManager }),
    )
    const claim = { id: "davob_1", leaseToken: "tok_1", attempt: 1, reconcileOnly: false }
    f.context.transactionManager.execute.mockResolvedValueOnce([{ id: "davob_1" }])
    await f.service.quarantineVehicleAudit(claim, "INDEX_CONFLICT", f.context)
    const qCall = f.context.transactionManager.execute.mock.calls.at(-1) as any[]
    expect(qCall[0]).toContain('"status" = \'quarantined\'')
  })

  it("assign update branch targets the same-vehicle row when other-vehicle quantity leaves room", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => [
      { id: "same_row", vehicle_id: "daveh_one", quantity: 1 }, { id: "other_row", vehicle_id: "daveh_other", quantity: 3 },
    ]) })
    await f.service.assignOrderItemToVehicle(orderInput({ quantity: 2, lineItemTotalQuantity: 5 }), undefined, f.context)
    // otherQty excludes same-vehicle (3+2<=5); a flipped filter would update other_row instead.
    expect(f.updateVehicleOrderAssignments).toHaveBeenCalledWith(expect.objectContaining({ id: "same_row", quantity: 2 }), expect.anything())
    expect(f.createVehicleOrderAssignments).not.toHaveBeenCalled()
  })

  it("unlink rejects multi-row vehicle reads and null audit/outbox results with cardinality errors", async () => {
    const mk = () => { const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor); Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => [{ id: "davlink_one" }]) }); return f }
    const f = mk(); f.listVehicles.mockResolvedValueOnce([{ id: "a" }, { id: "b" }] as never)
    await expect(f.service.unlinkContactFromVehicle("org_one", f.existing.id, "contact_1", undefined, f.context)).rejects.toThrow("VEHICLE_NOT_FOUND")
    const f2 = mk(); f2.createVehicleAuditEvents.mockResolvedValueOnce(null as never)
    await expect(f2.service.unlinkContactFromVehicle("org_one", f2.existing.id, "contact_1", undefined, f2.context)).rejects.toThrow("VEHICLE_AUDIT_CARDINALITY")
    const f3 = mk(); f3.createVehicleAuditOutboxes.mockResolvedValueOnce(null as never)
    await expect(f3.service.unlinkContactFromVehicle("org_one", f3.existing.id, "contact_1", undefined, f3.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
    const f4 = mk()
    await f4.service.unlinkContactFromVehicle("org_one", f4.existing.id, "contact_1", undefined, f4.context)
    expect((f4.createVehicleAuditOutboxes.mock.calls[0] as any[])[0]).toMatchObject({ status: "pending", envelope_version: 1, source_module: "dogruadres-vehicle" })
  })

  it("assign rejects null outbox via recordVehicleAudit_; order assignments stop on non-array batch", async () => {
    const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => f.actor)
    Object.defineProperty(f.service, "listVehicleOrderAssignments_", { configurable: true, writable: true, value: jest.fn(async () => []) })
    f.createVehicleAuditOutboxes.mockResolvedValueOnce(null as never)
    await expect(f.service.assignOrderItemToVehicle(orderInput(), undefined, f.context)).rejects.toThrow("VEHICLE_OUTBOX_CARDINALITY")
    const f2 = fixture()
    f2.listVehicleOrderAssignmentsBase.mockResolvedValueOnce({ length: 100 } as never)
    expect(await f2.service.listVehicleOrderAssignments("org_one", { vehicle_id: "veh_1" }, f2.context)).toEqual([])
  })

  it("shared actor validator rejects each clause through the link path", async () => {
    const bad: Array<[string, any]> = [
      ["org mismatch", { organizationId: "org_other" }],
      ["bad actor type", { actorType: "robot" }],
      ["bad role", { role: "superadmin" }],
    ]
    for (const [label, patch] of bad) {
      const f = fixture(); f.service.authorizeMutation_ = jest.fn(async () => ({ ...f.actor, ...patch }))
      Object.defineProperty(f.service, "listVehicleContactLinksRaw_", { configurable: true, writable: true, value: jest.fn(async () => []) })
      await expect(f.service.linkContactToVehicle("org_one", f.existing.id, "contact_1", "driver", null, undefined, f.context)).rejects.toThrow("VEHICLE_ACCESS_DENIED")
      expect(f.createVehicleContactLinks).not.toHaveBeenCalled()
      void label
    }
  })
})
