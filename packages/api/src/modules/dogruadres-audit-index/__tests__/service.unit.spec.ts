import Service from "../service"
import { projectFoundationAuditEvent, projectJobBoardAuditEvent } from "../envelope"
import type { Context } from "@medusajs/framework/types"

// Method doubles prove control flow/context only; SQL uniqueness, transaction
// identity and concurrent delivery require a future isolated PostgreSQL test.
const source = () => ({ id: "daaud_example", module: "dogruadres-access", organization_id: "daorg_example", actor_person_id: "daprs_example",
  actor_type: "user", actor_id: "user_example", role_context: "owner", action: "organization.membership_changed", resource: "membership",
  target_id: "damem_example", occurred_at: new Date("2026-10-18T00:00:00.000Z") })
function persisted() {
  const event = source()
  return { id: "daidx_existing", source_module: event.module, source_event_id: event.id, envelope_version: 1,
    organization_id: event.organization_id, actor_person_id: event.actor_person_id, actor_type: event.actor_type, actor_id: event.actor_id,
    action: event.action, resource: event.resource, target_id: event.target_id, occurred_at: event.occurred_at,
    envelope: projectFoundationAuditEvent(event), deleted_at: null as Date | null }
}
function fixture(existing: Record<string, unknown>[] = []) {
  const service = Object.create(Service.prototype) as Service
  const execute = jest.fn(async () => undefined)
  const list = jest.fn(async (_filter: unknown, _config?: unknown, _context?: Context) => { void _filter; void _config; void _context; return existing })
  const create = jest.fn(async (rows: Record<string, unknown>[], _context?: Context) => { void _context; return rows.map(row => ({ ...row, id: "daidx_example" })) })
  Object.assign(service, { listAuditIndexEntries: list, createAuditIndexEntries: create })
  const context = { transactionManager: { execute } } as unknown as Context
  return { service, execute, list, create, context }
}
describe("Audit Index internal service persistence foundation", () => {
  it("indexes only projected fields with server-owned indexing time and same context", async () => {
    const f = fixture(), before = Date.now()
    const result = await f.service.indexFoundationAuditEvent({ ...source(), indexed_at: "client-value", password: "do-not-project" }, f.context)
    expect(result.created).toBe(true)
    expect(f.execute).toHaveBeenCalledTimes(1)
    expect(f.list.mock.calls[0][1]).toEqual({ withDeleted: true })
    expect(f.list.mock.calls[0][2]).toBe(f.context)
    expect(f.create.mock.calls[0][1]).toBe(f.context)
    const row = f.create.mock.calls[0][0][0]
    expect(row.source_event_id).toBe(source().id)
    expect((row.indexed_at as Date).getTime()).toBeGreaterThanOrEqual(before)
    expect(JSON.stringify(row)).not.toContain("do-not-project")
  })
  it("returns an identical retry without inserting a second identity", async () => {
    const f = fixture([persisted()])
    const result = await f.service.indexFoundationAuditEvent(source(), f.context)
    expect(result.created).toBe(false)
    expect(f.create).not.toHaveBeenCalled()
  })
  it.each(["different-payload", "soft-deleted", "ambiguous"])("rejects duplicate identity with %s", async kind => {
    const entry = { ...persisted(), deleted_at: kind === "soft-deleted" ? new Date() : null }
    const rows = kind === "ambiguous" ? [entry, entry] : [entry]
    const f = fixture(rows)
    await expect(f.service.indexFoundationAuditEvent(kind === "different-payload" ? { ...source(), target_id: "damem_other" } : source(), f.context)).rejects.toThrow()
    expect(f.create).not.toHaveBeenCalled()
  })
  it("rejects invalid input before locking or persistence", async () => {
    const f = fixture()
    await expect(f.service.indexFoundationAuditEvent({}, f.context)).rejects.toThrow()
    expect(f.execute).not.toHaveBeenCalled(); expect(f.create).not.toHaveBeenCalled()
  })
  it("does not swallow an index persistence failure", async () => {
    const f = fixture(); f.create.mockRejectedValueOnce(new Error("synthetic write failure"))
    await expect(f.service.indexFoundationAuditEvent(source(), f.context)).rejects.toThrow("synthetic write failure")
  })
  it("requires matching projection columns as well as envelope/identity", async () => {
    const f = fixture([{ ...persisted(), organization_id: "daorg_wrong" }])
    expect(await f.service.inspectFoundationAuditEvent(source(), f.context)).toBe("conflict")
    await expect(f.service.indexFoundationAuditEvent(source(), f.context)).rejects.toThrow("AUDIT_INDEX_IDENTITY_CONFLICT")
    expect(f.create).not.toHaveBeenCalled()
  })
  it("reports fresh committed identity inspection without writing", async () => {
    const absent = fixture(), present = fixture([persisted()])
    expect(await absent.service.inspectFoundationAuditEvent(source(), absent.context)).toBe("missing")
    expect(await present.service.inspectFoundationAuditEvent(source(), present.context)).toBe("matching")
    expect(present.create).not.toHaveBeenCalled()
  })


  it("requires an Index-owned transaction before inspecting or persisting a Job Board envelope", async () => {
    const service = Object.create(Service.prototype) as any
    const jobBoardEvent = {
      id: "dajbe_missing_transaction",
      module: "dogruadres-job-board",
      organization_id: "daorg_example",
      actor_person_id: "daprs_example",
      actor_type: "user",
      actor_id: "user_example",
      role_context: "owner",
      action: "listing.created",
      resource: "job_listing",
      target_id: "dajob_example",
      occurred_at: new Date("2026-12-25T12:00:00.000Z"),
      deleted_at: null,
      changed_fields: {},
    }
    const envelope = projectJobBoardAuditEvent(jobBoardEvent)

    // Call the undecorated persistence boundaries directly. The public service
    // decorators intentionally require a live Medusa container and inject the
    // Index-owned transaction before entering these methods.
    await expect(service.inspectEnvelope_(envelope, {}))
      .rejects.toThrow("AUDIT_INDEX_TRANSACTION_REQUIRED")
    await expect(service.inspectEnvelope_(envelope, undefined))
      .rejects.toThrow("AUDIT_INDEX_TRANSACTION_REQUIRED")
    await expect(service.indexEnvelope_(envelope, {}))
      .rejects.toThrow("AUDIT_INDEX_TRANSACTION_REQUIRED")
    await expect(service.indexEnvelope_(envelope, undefined))
      .rejects.toThrow("AUDIT_INDEX_TRANSACTION_REQUIRED")
  })

  it("inspects and indexes Job Board audit events through their dedicated source adapters", async () => {
    const jobBoardEvent = {
      id: "dajbe_example",
      module: "dogruadres-job-board",
      organization_id: "daorg_example",
      actor_person_id: "daprs_example",
      actor_type: "user",
      actor_id: "user_example",
      role_context: "owner",
      action: "listing.created",
      resource: "job_listing",
      target_id: "dajob_example",
      occurred_at: new Date("2026-12-25T12:00:00.000Z"),
      deleted_at: null,
    }

    const inspect = fixture()
    expect(await inspect.service.inspectJobBoardAuditEvent(jobBoardEvent, inspect.context)).toBe("missing")
    expect(inspect.list).toHaveBeenCalledWith(
      { source_module: "dogruadres-job-board", source_event_id: "dajbe_example" },
      { withDeleted: true },
      inspect.context,
    )
    expect(inspect.create).not.toHaveBeenCalled()

    const index = fixture()
    const result = await index.service.indexJobBoardAuditEvent(jobBoardEvent, index.context)
    expect(result.created).toBe(true)
    expect(index.create.mock.calls[0][0][0]).toMatchObject({
      source_module: "dogruadres-job-board",
      source_event_id: "dajbe_example",
      organization_id: "daorg_example",
      action: "listing.created",
      resource: "job_listing",
      target_id: "dajob_example",
    })
    expect(index.create.mock.calls[0][1]).toBe(index.context)
  })
})
