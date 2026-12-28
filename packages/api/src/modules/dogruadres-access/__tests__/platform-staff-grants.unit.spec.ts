import type { Context } from "@medusajs/framework/types"
import { IdentitySessions } from "../sessions/identity-session"
import { PLATFORM_STAFF_TASKS, PlatformStaffOperations } from "../platform/staff-grants"
import type { FoundationAuditInput } from "../foundation-types"

const manager = {
  person_id: "daprs_manager",
  actor_type: "user",
  actor_id: "user_manager",
}

function fixture() {
  const execute = jest.fn(async (sql: string, parameters?: unknown[]): Promise<unknown[]> => { void sql; void parameters; return [] })
  const flush = jest.fn(async () => undefined)
  const context = { transactionManager: { execute, flush } } as unknown as Context
  const persistAudit = jest.fn(async (events: FoundationAuditInput[], ctx: Context) => {
    void events
    void ctx
    return [{ id: "daaud_staff_grant_test" }]
  })
  const operations = new PlatformStaffOperations(persistAudit)
  const staff = jest.spyOn(IdentitySessions.prototype, "staff").mockResolvedValue(manager as never)
  return { execute, flush, context, persistAudit, operations, staff }
}

describe("PlatformStaffOperations (KM-16/KM-17)", () => {
  it("fails fast when the canonical audit writer is not supplied", () => {
    expect(() => new PlatformStaffOperations(
      undefined as unknown as (
        events: FoundationAuditInput[],
        context: Context,
      ) => Promise<Array<{ id: string }>>,
    )).toThrow("PlatformStaffOperations requires the canonical audit writer")
  })

  it("registers Job Board moderation as a grantable platform task", () => {
    expect(PLATFORM_STAFF_TASKS).toContain("job.moderate")
  })

  afterEach(() => jest.restoreAllMocks())

  it("settles an expired grant before assigning the replacement and records the old grant in audit", async () => {
    const f = fixture()
    f.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) return []
      if (sql.includes("from da_person where id = ?")) return [{ id: "daprs_target" }]
      if (sql.includes("select id from da_platform_staff_grant")) return []
      if (sql.includes("update da_platform_staff_grant set revoked_at = clock_timestamp()")) {
        return [{ id: "dastaff_expired" }]
      }
      if (sql.includes("insert into da_security_outbox")) return []
      if (sql.includes("insert into da_platform_staff_grant")) return [{ id: "dastaff_replacement" }]
      return []
    })

    const result = await f.operations.personalAssignStaffGrant(
      "synthetic-manager-token",
      { person_id: "daprs_target", task: "catalog.merge", reason: "Expired grant renewal" },
      f.context,
    )

    expect(result).toMatchObject({ id: "dastaff_replacement", person_id: "daprs_target", task: "catalog.merge" })
    expect(f.persistAudit).toHaveBeenCalledWith(
      [expect.objectContaining({
        action: "platform.staff_grant_assigned",
        previous_values: { settled_expired_grant_ids: ["dastaff_expired"] },
      })],
      f.context,
    )
    expect(f.flush).toHaveBeenCalledTimes(1)
    expect(f.execute).toHaveBeenCalledWith(
      expect.stringContaining("update da_platform_staff_grant set revoked_at = clock_timestamp()"),
      ["daprs_target", "catalog.merge"],
    )
  })

  it("assigns a new task grant without an expired-row audit note when no expired grant exists", async () => {
    const f = fixture()
    f.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) return []
      if (sql.includes("select id from da_person where id = ?")) return [{ id: "daprs_target" }]
      if (sql.includes("select id from da_platform_staff_grant")) return []
      if (sql.includes("update da_platform_staff_grant set revoked_at = clock_timestamp()")) return []
      if (sql.includes("insert into da_security_outbox")) return []
      if (sql.includes("insert into da_platform_staff_grant")) return [{ id: "dastaff_new_grant" }]
      return []
    })

    const result = await f.operations.personalAssignStaffGrant(
      "synthetic-manager-token",
      { person_id: "daprs_target", task: "job.moderate", reason: "Job Board moderation" },
      f.context,
    )

    expect(result).toMatchObject({
      id: "dastaff_new_grant",
      person_id: "daprs_target",
      task: "job.moderate",
      revoked_at: null,
    })
    expect(f.persistAudit).toHaveBeenCalledTimes(1)
    const auditCall = f.persistAudit.mock.calls[0]
    expect(auditCall).toBeDefined()
    const auditEvent = auditCall?.[0][0]
    expect(auditEvent?.action).toBe("platform.staff_grant_assigned")
    expect(auditEvent?.target_id).toBe("daprs_target")
    expect(auditEvent?.previous_values).toBeUndefined()
    expect(auditEvent?.new_values).toMatchObject({
      person_id: "daprs_target",
      task: "job.moderate",
      resource: "platform",
      expires_at: null,
      reason: "Job Board moderation",
    })
    expect(auditCall?.[1]).toBe(f.context)
  })

  it("fails closed when the grant insert does not return exactly one row", async () => {
    const f = fixture()
    f.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("pg_advisory_xact_lock")) return []
      if (sql.includes("select id from da_person where id = ?")) return [{ id: "daprs_target" }]
      if (sql.includes("select id from da_platform_staff_grant")) return []
      if (sql.includes("update da_platform_staff_grant set revoked_at = clock_timestamp()")) return []
      if (sql.includes("insert into da_security_outbox")) return []
      if (sql.includes("insert into da_platform_staff_grant")) return []
      return []
    })

    await expect(f.operations.personalAssignStaffGrant(
      "synthetic-manager-token",
      { person_id: "daprs_target", task: "catalog.merge", reason: "Grant insert failure" },
      f.context,
    )).rejects.toThrow("Access denied")
    expect(f.persistAudit).toHaveBeenCalledTimes(1)
    expect(f.flush).toHaveBeenCalledTimes(1)
  })

  it("maps grant rows to active, revoked and expired states and returns null for a non-manager", async () => {
    const f = fixture()
    f.execute.mockResolvedValue([
      { id: "g_active", person_id: "daprs_active", task: "catalog.merge", resource: "platform", granted_by_person_id: null, reason: null, created_at: "2026-12-01", revoked_at: null, expires_at: null, is_revoked: false, is_expired: false },
      { id: "g_revoked", person_id: "daprs_revoked", task: "store.approve", resource: "platform", granted_by_person_id: "daprs_manager", reason: "done", created_at: "2026-12-02", revoked_at: "2026-12-03", expires_at: null, is_revoked: true, is_expired: false },
      { id: "g_expired", person_id: "daprs_expired", task: "organization.review", resource: "platform", granted_by_person_id: "daprs_manager", reason: "temp", created_at: "2026-12-04", revoked_at: null, expires_at: "2026-12-05", is_revoked: false, is_expired: true },
    ])
    const list = await f.operations.personalListStaffGrants("synthetic-manager-token", f.context)

    expect(list?.map(row => row.status)).toEqual(["active", "revoked", "expired"])
    expect(list?.[0]).toMatchObject({ granted_by_person_id: null, reason: null, revoked_at: null, expires_at: null })
    f.staff.mockResolvedValueOnce(null as never)
    await expect(f.operations.personalListStaffGrants("synthetic-outsider-token", f.context)).resolves.toBeNull()
  })

  it("filters and maps the task-scoped Person directory without leaking Organization data", async () => {
    const f = fixture()
    f.execute.mockImplementation(async (sql: string) => {
      if (sql.includes("select count(*)::int as total")) return [{ total: 3 }]
      if (sql.includes("select p.id, p.display_name")) {
        return [{
          id: "daprs_person",
          display_name: "Ali Kaya",
          mobile_phone: null,
          disabled_at: "2026-12-01T00:00:00.000Z",
          actor_count: "2",
          created_at: "2026-11-01T00:00:00.000Z",
        }]
      }
      return []
    })

    const result = await f.operations.personalListPersons(
      "synthetic-review-token",
      { limit: 1, offset: 1, q: "Ali" },
      f.context,
    )

    expect(result).toMatchObject({
      persons: [{
        id: "daprs_person",
        display_name: "Ali Kaya",
        mobile_phone: null,
        disabled: true,
        actor_count: 2,
      }],
      total: 3,
      limit: 1,
      offset: 1,
      has_more: true,
    })
    expect(f.execute).toHaveBeenCalledWith(
      expect.stringContaining("p.display_name ilike ?"),
      ["%Ali%", "%Ali%", "%Ali%"],
    )
  })
})
