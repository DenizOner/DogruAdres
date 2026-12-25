import { effectiveJobAllowed, isJobPermission } from "../job-permission"

function fakeDb(rows: Array<unknown[]>) {
  let index = 0
  return {
    execute: async () => rows[index++] ?? [],
  } as any
}

describe("Job Board Organization permission evaluation", () => {
  it("recognizes only the three registered Job Board actions", () => {
    expect(isJobPermission("job.listings.manage")).toBe(true)
    expect(isJobPermission("job.applications.read")).toBe(true)
    expect(isJobPermission("job.applications.manage")).toBe(true)
    expect(isJobPermission("hr.employees.read")).toBe(false)
    expect(isJobPermission("job.admin")).toBe(false)
  })

  it("allows a current group grant for a Job Board action", async () => {
    const db = fakeDb([[], [{ actions: ["job.listings.manage"] }]])
    expect(await effectiveJobAllowed(db, "damem_member", "job.listings.manage")).toBe(true)
  })

  it("honors an explicit personal deny over a group grant", async () => {
    const db = fakeDb([[{ mode: "deny" }], [{ actions: ["job.applications.read"] }]])
    expect(await effectiveJobAllowed(db, "damem_member", "job.applications.read")).toBe(false)
  })

  it("does not let personal allow bypass the required permission group", async () => {
    const db = fakeDb([[{ mode: "allow" }], []])
    expect(await effectiveJobAllowed(db, "damem_member", "job.applications.manage")).toBe(false)
  })

  it("fails closed when there is no personal or group permission", async () => {
    const db = fakeDb([[], []])
    expect(await effectiveJobAllowed(db, "damem_member", "job.listings.manage")).toBe(false)
  })
})
