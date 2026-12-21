import { AccountLifecycleOperations } from "../platform/account-lifecycle"
import { IdentitySessions } from "../sessions/identity-session"

const TOKEN = "A".repeat(43)
const PERSON = "daprs_account_lifecycle"
const REQUEST = "dapdel_account_lifecycle"
const STAFF = {
  person_id: "daprs_platform_staff",
  actor_type: "user",
  actor_id: "user_platform_staff",
}

function makeHarness(options: { failAppearanceDelete?: boolean } = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const execute = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (options.failAppearanceDelete && sql.startsWith("delete from da_person_appearance")) {
      throw new Error("synthetic appearance deletion failure")
    }
    if (sql.includes("select id, person_id, state, version from da_person_deletion_request")) {
      return [{ id: REQUEST, person_id: PERSON, state: "requested", version: 1 }]
    }
    if (sql.includes("select id, deleted_at from da_person where id = ? for share")) {
      return [{ id: PERSON, deleted_at: null }]
    }
    if (sql.includes("count(*)::int as n from")) return [{ n: 0 }]
    if (sql.includes("to_regclass('public.\"order\"')")) return [{ present: true }]
    if (sql.includes("select actor_id from da_actor_mapping")) return []
    if (sql.startsWith("insert into da_person_security")) return [{ epoch: 2 }]
    if (sql.startsWith("update da_person set display_name")) return [{ id: PERSON }]
    if (sql.startsWith("update da_person_deletion_request")) return [{ id: REQUEST }]
    return []
  })
  const manager = { execute, flush: jest.fn().mockResolvedValue(undefined) }
  const persistAuditEventsWithOutbox = jest.fn().mockResolvedValue([{ id: "daaudit_account_lifecycle" }])
  const operations = new AccountLifecycleOperations({}, persistAuditEventsWithOutbox)
  return { operations, manager, calls, persistAuditEventsWithOutbox }
}

describe("AccountLifecycleOperations appearance retirement", () => {
  afterEach(() => jest.restoreAllMocks())

  it("deletes the canonical appearance row during the real anonymization method", async () => {
    jest.spyOn(IdentitySessions.prototype, "staff").mockResolvedValue(STAFF as any)
    const h = makeHarness()

    const result = await h.operations.personalProcessAccountDeletion(
      TOKEN,
      { request_id: REQUEST },
      { transactionManager: h.manager } as any,
    )

    expect(result).toMatchObject({ state: "anonymized" })
    const personUpdate = h.calls.findIndex(call => call.sql.startsWith("update da_person set display_name"))
    const appearanceDelete = h.calls.findIndex(call => call.sql.startsWith("delete from da_person_appearance"))
    const bindingRetirement = h.calls.findIndex(call => call.sql.startsWith("update da_login_binding"))
    const requestCompletion = h.calls.findIndex(call => call.sql.startsWith("update da_person_deletion_request"))
    expect(appearanceDelete).toBeGreaterThan(personUpdate)
    expect(appearanceDelete).toBeLessThan(bindingRetirement)
    expect(bindingRetirement).toBeLessThan(requestCompletion)
    expect(h.calls[appearanceDelete].params).toEqual([PERSON])
    expect(h.manager.flush).toHaveBeenCalledTimes(1)
    expect(h.persistAuditEventsWithOutbox).toHaveBeenCalledTimes(1)
  })

  it("stops anonymization and propagates the appearance deletion error", async () => {
    jest.spyOn(IdentitySessions.prototype, "staff").mockResolvedValue(STAFF as any)
    const h = makeHarness({ failAppearanceDelete: true })

    await expect(h.operations.personalProcessAccountDeletion(
      TOKEN,
      { request_id: REQUEST },
      { transactionManager: h.manager } as any,
    )).rejects.toThrow("synthetic appearance deletion failure")

    expect(h.calls.some(call => call.sql.startsWith("update da_login_binding"))).toBe(false)
    expect(h.calls.some(call => call.sql.startsWith("update da_person_deletion_request"))).toBe(false)
  })
})
