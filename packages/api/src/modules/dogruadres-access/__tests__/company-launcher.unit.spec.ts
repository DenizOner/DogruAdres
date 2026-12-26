import {
  CompanyLauncherInvalid, companyLauncherAvailable, companyLauncherProject,
  companyLauncherValidate,
} from "../launchers/company-launcher"
import { LauncherOperations } from "../launchers/launcher-operations"
import { authorizedJobOrganizationDecision, type JobPermission } from "../commerce/job/job-permission"

jest.mock("../commerce/job/job-permission", () => ({
  authorizedJobOrganizationDecision: jest.fn(),
}))

describe("B20 live-only Person x Organization launcher preference contract", () => {
  const owner = companyLauncherAvailable("owner")
  const base = ["organization", "vehicles", "store-applications", "org-stores", "product-drafts", "buyer"]
  const expectedOwner = [
    "organization",
    "vehicles",
    "memberships",
    "store-applications",
    "org-stores",
    "product-drafts",
    "buyer",
    "audit-timeline",
    "job-board",
  ]
  it("exposes organization overview and non-owner modules to ordinary and legacy-admin members", () => {
    expect(companyLauncherAvailable("member")).toEqual(base)
    expect(companyLauncherAvailable("admin")).toEqual(base)
    expect(companyLauncherAvailable("foreign")).toEqual(base)
    expect(owner).toEqual(expectedOwner)
    expect(companyLauncherAvailable("member", true)).toEqual([...base, "job-board"])
    expect(companyLauncherAvailable("member")).not.toContain("job-board")
    expect(owner).not.toContain("vendor")
    expect(owner).not.toContain("storefront")
  })
  it("uses only current permitted functions for an untouched Person x Organization pair", () => {
    expect(companyLauncherProject(null, owner)).toEqual({
      app_ids: owner, collapsed_ids: [], available_ids: owner, version: 0,
    })
  })
  it("projects an old Owner preference to today's lower permission without an automatic rewrite", () => {
    expect(companyLauncherProject({
      app_ids: ["memberships", "organization", "vendor"],
      collapsed_ids: ["memberships", "vendor"], version: 4,
    }, companyLauncherAvailable("member"))).toEqual({
      app_ids: base, collapsed_ids: [],
      available_ids: base, version: 4,
    })
  })
  it("retains independent order, collapse and version for a valid Owner pair", () => {
    const saved = {app_ids:[
      "memberships","store-applications","organization","vehicles",
      "org-stores","product-drafts","buyer","audit-timeline","job-board"
    ],
      collapsed_ids:["store-applications"],version:2}
    expect(companyLauncherProject(saved, owner)).toEqual({
      ...saved, available_ids: owner,
    })
    expect(companyLauncherValidate(saved.app_ids,saved.collapsed_ids,1,owner))
      .toEqual({app_ids:saved.app_ids,collapsed_ids:saved.collapsed_ids,expected_version:1})
  })
  it("never accepts synthetic apps, removed permissions, duplicate or missing IDs", () => {
    for (const ids of [
      ["organization", "memberships", "vendor"],
      ["organization", "memberships", "memberships"],
      ["organization", "memberships"],
      ["organization", "store-applications", "memberships", "unknown"],
    ]) {
      expect(() => companyLauncherValidate(ids, [], 1, owner)).toThrow(CompanyLauncherInvalid)
    }
    expect(() => companyLauncherValidate(["organization"],[],1,companyLauncherAvailable("owner")))
      .toThrow(CompanyLauncherInvalid)
    expect(() => companyLauncherValidate(owner,["memberships","memberships"],1,owner))
      .toThrow(CompanyLauncherInvalid)
    expect(() => companyLauncherValidate(owner,[],2147483647,owner))
      .toThrow(CompanyLauncherInvalid)
  })
  it("does not reflect malformed, legacy-only or extraneous stored IDs", () => {
    expect(companyLauncherProject({app_ids:"not-json",collapsed_ids:"{}",version:3},owner))
      .toEqual({app_ids:owner,collapsed_ids:[],available_ids:owner,version:3})
    expect(() => companyLauncherProject({app_ids:[],collapsed_ids:[],version:0},owner))
      .toThrow(CompanyLauncherInvalid)
  })
})


describe("Job Board Company launcher live permission projection", () => {
  const actions: JobPermission[] = [
    "job.listings.manage",
    "job.applications.read",
    "job.applications.manage",
  ]

  function fixture(granted: JobPermission[]) {
    const manager = {
      execute: jest.fn(async (sql: string, parameters?: unknown[]) => {
        if (sql.includes("select m.id,m.role from da_organization_membership")) {
          return [{ id: "damem_launcher", role: "member" }]
        }
        if (sql.includes("select app_ids,collapsed_ids,version")) return []
        if (sql.includes("insert into da_company_launcher_preference")) {
          return [{
            app_ids: JSON.parse(String(parameters?.[3])),
            collapsed_ids: JSON.parse(String(parameters?.[4])),
            version: 1,
          }]
        }
        return []
      }),
    }
    const readable = jest.fn().mockResolvedValue({
      person_id: "daprs_launcher",
      organizations: [{
        membership_id: "damem_launcher",
        role: "member",
      }],
    })
    ;(authorizedJobOrganizationDecision as jest.Mock).mockImplementation(
      async (_db: unknown, _token: string, _organization: string, action: JobPermission) =>
        granted.includes(action)
          ? {
              person_id: "daprs_launcher",
              organization_id: "daorg_launcher",
              actor_type: "user",
              actor_id: "usr_launcher",
              role: "member",
              membership_id: "damem_launcher",
            }
          : null,
    )
    const operations = new LauncherOperations(manager as any, readable as any, {} as any)
    const context = { transactionManager: manager } as any
    return { manager, readable, operations, context }
  }

  beforeEach(() => {
    ;(authorizedJobOrganizationDecision as jest.Mock).mockReset()
  })

  it.each(actions)("exposes the Company Job Board for the live %s grant", async (action) => {
    const f = fixture([action])
    const result = await f.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      f.context,
    )
    expect(result?.available_ids).toContain("job-board")
    expect(f.readable).toHaveBeenCalledWith(
      "synthetic-token",
      "daorg_launcher",
      true,
      f.context,
    )
    expect(authorizedJobOrganizationDecision).toHaveBeenCalledWith(
      expect.objectContaining({ execute: expect.any(Function) }),
      "synthetic-token",
      "daorg_launcher",
      action,
    )
  })

  it("does not expose the Company Job Board when all three live permissions are absent", async () => {
    const f = fixture([])
    const result = await f.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      f.context,
    )
    expect(result?.available_ids).not.toContain("job-board")
    expect(authorizedJobOrganizationDecision).toHaveBeenCalledTimes(3)
  })

  it("uses the same live permission for launcher writes and refuses a forged Job Board item", async () => {
    const f = fixture(["job.applications.manage"])
    const allowed = companyLauncherAvailable("member", true)
    const saved = await f.operations.personalSaveCompanyLauncher(
      "synthetic-token",
      {
        organization: "daorg_launcher",
        app_ids: allowed,
        collapsed_ids: [],
        expected_version: 0,
      },
      f.context,
    )
    if (!saved) throw new Error("Expected an authorized Company launcher projection")
    expect(saved.available_ids).toEqual(allowed)
    expect(saved.app_ids).toEqual(allowed)

    const denied = fixture([])
    await expect(denied.operations.personalSaveCompanyLauncher(
      "synthetic-token",
      {
        organization: "daorg_launcher",
        app_ids: allowed,
        collapsed_ids: [],
        expected_version: 0,
      },
      denied.context,
    )).rejects.toThrow(CompanyLauncherInvalid)
    expect(denied.manager.execute).toHaveBeenCalledTimes(1)
  })
})
