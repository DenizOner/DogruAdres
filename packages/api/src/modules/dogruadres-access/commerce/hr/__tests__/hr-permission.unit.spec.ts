import { effectiveHrAllowed, isHrPermission } from "../hr-permission"

/** HR permission glue (KM personal/group evaluation over hr.* actions).
 * The two SQL reads (personal mode, group actions) are mocked at the
 * SecuritySql seam; the production evaluation helper decides. */

function mockDb(personalMode: string | null, groupActions: string[]) {
  return {
    execute: async (sql: string) => {
      if (sql.includes("da_organization_personal_permission")) {
        return personalMode === null ? [] : [{ mode: personalMode }]
      }
      if (sql.includes("da_organization_permission_group_member")) {
        return groupActions.length ? [{ actions: groupActions }] : []
      }
      throw new Error("unexpected query: " + sql.slice(0, 80))
    },
  } as any
}

describe("HR permission catalog", () => {
  it("recognizes exactly the hr.* actions and rejects others", () => {
    expect(isHrPermission("hr.compensation.read")).toBe(true)
    expect(isHrPermission("hr.leave.decide")).toBe(true)
    expect(isHrPermission("contacts.read")).toBe(false)
    expect(isHrPermission("hr.compensation.export")).toBe(false)
    expect(isHrPermission(undefined)).toBe(false)
  })
})

describe("effectiveHrAllowed (deny > allow > group union)", () => {
  const MID = "daomem_testmembership000001"
  it("personal deny overrides a group allow", async () => {
    const db = mockDb("deny", ["hr.leave.read"])
    expect(await effectiveHrAllowed(db, MID, "hr.leave.read")).toBe(false)
  })
  it("personal allow grants a delegable action", async () => {
    const db = mockDb("allow", [])
    expect(await effectiveHrAllowed(db, MID, "hr.leave.read")).toBe(true)
  })
  it("personal allow NEVER grants non-delegable sensitive actions", async () => {
    const db = mockDb("allow", [])
    expect(await effectiveHrAllowed(db, MID, "hr.compensation.read")).toBe(false)
    expect(await effectiveHrAllowed(db, MID, "hr.compensation.manage")).toBe(false)
    expect(await effectiveHrAllowed(db, MID, "hr.documents.read")).toBe(false)
    expect(await effectiveHrAllowed(db, MID, "hr.documents.manage")).toBe(false)
  })
  it("group union grants sensitive actions to ordinary members", async () => {
    const db = mockDb(null, ["hr.compensation.read", "hr.leave.decide"])
    expect(await effectiveHrAllowed(db, MID, "hr.compensation.read")).toBe(true)
    expect(await effectiveHrAllowed(db, MID, "hr.leave.decide")).toBe(true)
    expect(await effectiveHrAllowed(db, MID, "hr.documents.manage")).toBe(false)
  })
  it("inherit falls back to groups; silence fails closed", async () => {
    expect(await effectiveHrAllowed(mockDb("inherit", []), MID, "hr.employees.read")).toBe(false)
    expect(await effectiveHrAllowed(mockDb(null, []), MID, "hr.employees.read")).toBe(false)
  })
  it("non-HR group actions never leak into HR decisions", async () => {
    const db = mockDb(null, ["contacts.read", "hr.employees.read"])
    expect(await effectiveHrAllowed(db, MID, "hr.employees.read")).toBe(true)
    expect(await effectiveHrAllowed(db, MID, "hr.periods.manage")).toBe(false)
  })
})
