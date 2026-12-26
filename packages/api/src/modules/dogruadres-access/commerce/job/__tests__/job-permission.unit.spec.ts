import { effectiveJobAllowed, isJobPermission } from "../job-permission"

function database(personalMode: string | null, groupActions: string[]) {
  return {
    execute: async (statement: string) => {
      if (statement.includes("da_organization_personal_permission")) {
        return personalMode === null ? [] : [{ mode: personalMode }]
      }
      if (statement.includes("da_organization_permission_group_member")) {
        return groupActions.length ? [{ actions: groupActions }] : []
      }
      throw new Error("Unexpected Job Board permission SQL")
    },
  } as any
}

describe("Job Board central Organization permissions", () => {
  const membership = "daomem_job_permission"

  it("recognizes only the three catalogued Job Board actions", () => {
    expect(isJobPermission("job.listings.manage")).toBe(true)
    expect(isJobPermission("job.applications.read")).toBe(true)
    expect(isJobPermission("job.applications.manage")).toBe(true)
    expect(isJobPermission("hr.documents.read")).toBe(false)
    expect(isJobPermission("job.moderate")).toBe(false)
    expect(isJobPermission(undefined)).toBe(false)
  })

  it("requires an explicit normal permission-group grant for every non-Owner action", async () => {
    expect(await effectiveJobAllowed(database(null, []), membership, "job.listings.manage")).toBe(false)
    expect(await effectiveJobAllowed(database(null, ["job.listings.manage"]), membership, "job.listings.manage")).toBe(true)
    expect(await effectiveJobAllowed(database(null, ["job.applications.read"]), membership, "job.applications.manage")).toBe(false)
  })

  it("personal deny overrides a group grant", async () => {
    expect(await effectiveJobAllowed(
      database("deny", ["job.applications.read"]), membership, "job.applications.read",
    )).toBe(false)
  })

  it("personal allow cannot grant sensitive Job Board access", async () => {
    for (const action of ["job.listings.manage","job.applications.read","job.applications.manage"] as const) {
      expect(await effectiveJobAllowed(database("allow", []), membership, action)).toBe(false)
    }
  })

  it("group union still applies when a personal decision inherits", async () => {
    expect(await effectiveJobAllowed(
      database("inherit", ["job.listings.manage"]), membership, "job.listings.manage",
    )).toBe(true)
    expect(await effectiveJobAllowed(
      database("inherit", ["vehicle.read"]), membership, "job.listings.manage",
    )).toBe(false)
  })
})
