import type { Context } from "@medusajs/framework/types"
import {
  CompanyLauncherConflict, CompanyLauncherInvalid, companyLauncherAvailable, companyLauncherProject,
  companyLauncherValidate,
} from "../launchers/company-launcher"
import { LauncherOperations } from "../launchers/launcher-operations"
import { authorizedJobOrganizationDecision, type JobPermission } from "../commerce/job/job-permission"
import { IdentityAccessDenied, type SecuritySql } from "../sessions/identity-session"

jest.mock("../commerce/job/job-permission", () => ({
  authorizedJobOrganizationDecision: jest.fn(),
}))

describe("B20 live-only Person x Organization launcher preference contract", () => {
  const owner = companyLauncherAvailable("owner")
  const ownerWithJobBoard = companyLauncherAvailable("owner", true)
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
  ]
  const expectedOwnerWithJobBoard = [...expectedOwner, "job-board"]
  it("exposes organization overview and non-owner modules to ordinary and legacy-admin members", () => {
    expect(companyLauncherAvailable("member")).toEqual(base)
    expect(companyLauncherAvailable("admin")).toEqual(base)
    expect(companyLauncherAvailable("foreign")).toEqual(base)
    expect(owner).toEqual(expectedOwner)
    expect(ownerWithJobBoard).toEqual(expectedOwnerWithJobBoard)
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
    expect(companyLauncherProject(saved, ownerWithJobBoard)).toEqual({
      ...saved, available_ids: ownerWithJobBoard,
    })
    expect(companyLauncherValidate(saved.app_ids,saved.collapsed_ids,1,ownerWithJobBoard))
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
  it("projects JSONB string arrays, preserving permitted order while filtering duplicates and non-string IDs", () => {
    const result = companyLauncherProject({
      app_ids: JSON.stringify(["buyer", "buyer", 42, "vendor", "job-board"]),
      collapsed_ids: JSON.stringify(["buyer", "buyer", 42, "vendor"]),
      version: 3,
    }, owner)
    expect(result).toEqual({
      app_ids: ["buyer", ...owner.filter(id => id !== "buyer")],
      collapsed_ids: ["buyer"],
      available_ids: owner,
      version: 3,
    })
  })

  it("treats non-array non-string stored values as empty legacy preferences", () => {
    expect(companyLauncherProject({
      app_ids: { invalid: true },
      collapsed_ids: null,
      version: 3,
    }, owner)).toEqual({
      app_ids: owner,
      collapsed_ids: [],
      available_ids: owner,
      version: 3,
    })
  })
})


describe("Job Board Company launcher live permission projection", () => {
  const actions: JobPermission[] = [
    "job.listings.manage",
    "job.applications.read",
    "job.applications.manage",
  ]

  function fixture(
    granted: JobPermission[],
    options: {
      role?: string
      readableResult?: unknown
      membershipRows?: Array<{ id: string; role: string }>
      ownerRows?: Array<{ id: string }>
      preferenceRows?: Array<{ app_ids: unknown; collapsed_ids: unknown; version: number }>
      insertRows?: Array<{ app_ids: unknown; collapsed_ids: unknown; version: number }>
      updateRows?: Array<{ app_ids: unknown; collapsed_ids: unknown; version: number }>
    } = {},
  ) {
    const role = options.role ?? "member"
    const manager = {
      execute: jest.fn(async (sql: string, parameters?: unknown[]) => {
        if (sql.includes("select m.id,m.role from da_organization_membership")) {
          return options.membershipRows ?? [{ id: "damem_launcher", role }]
        }
        if (sql.includes("select m.id from da_organization_membership")) {
          return options.ownerRows ?? [{ id: "damem_launcher" }]
        }
        if (sql.includes("select app_ids,collapsed_ids,version")) {
          return options.preferenceRows ?? []
        }
        if (sql.includes("insert into da_company_launcher_preference")) {
          return options.insertRows ?? [{
            app_ids: JSON.parse(String(parameters?.[3])),
            collapsed_ids: JSON.parse(String(parameters?.[4])),
            version: 1,
          }]
        }
        if (sql.includes("update da_company_launcher_preference")) {
          return options.updateRows ?? [{
            app_ids: JSON.parse(String(parameters?.[0])),
            collapsed_ids: JSON.parse(String(parameters?.[1])),
            version: 2,
          }]
        }
        return []
      }),
    }
    const defaultDecision = {
      person_id: "daprs_launcher",
      organizations: [{
        membership_id: "damem_launcher",
        role,
      }],
    }
    const readable = jest.fn().mockResolvedValue(
      options.readableResult === undefined ? defaultDecision : options.readableResult,
    )
    ;(authorizedJobOrganizationDecision as jest.Mock).mockImplementation(
      async (_db: unknown, _token: string, _organization: string, action: JobPermission) =>
        granted.includes(action)
          ? {
              person_id: "daprs_launcher",
              organization_id: "daorg_launcher",
              actor_type: "user",
              actor_id: "usr_launcher",
              role,
              membership_id: "damem_launcher",
            }
          : null,
    )
    const operations = new LauncherOperations(
      manager as unknown as SecuritySql,
      readable as unknown as ConstructorParameters<typeof LauncherOperations>[1],
      {} as Context,
    )
    const context = { transactionManager: manager } as unknown as Context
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

  it("rejects malformed Organization identifiers before reading membership or preferences", async () => {
    const f = fixture(["job.listings.manage"])
    await expect(f.operations.personalCompanyLauncher(
      "synthetic-token",
      "not-an-organization",
      f.context,
    )).rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(f.readable).not.toHaveBeenCalled()
    expect(f.manager.execute).not.toHaveBeenCalled()
  })

  it.each([
    ["missing membership decision", null],
    ["empty Organization decision", { person_id: "daprs_launcher", organizations: [] }],
    ["ambiguous Organization decision", {
      person_id: "daprs_launcher",
      organizations: [
        { membership_id: "damem_a", role: "member" },
        { membership_id: "damem_b", role: "member" },
      ],
    }],
  ])("fails closed for %s", async (_label, readableResult) => {
    const f = fixture(["job.listings.manage"], { readableResult })
    await expect(f.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      f.context,
    )).resolves.toBeNull()
    expect(f.manager.execute).not.toHaveBeenCalled()
    expect(authorizedJobOrganizationDecision).not.toHaveBeenCalled()
  })

  it.each([
    ["revoked or absent membership", []],
    ["role changed after the Organization decision", [{ id: "damem_launcher", role: "admin" }]],
    ["ambiguous active membership", [
      { id: "damem_launcher", role: "member" },
      { id: "damem_duplicate", role: "member" },
    ]],
  ])("does not expose a launcher for %s", async (_label, membershipRows) => {
    const f = fixture(["job.listings.manage"], { membershipRows })
    await expect(f.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      f.context,
    )).resolves.toBeNull()
    expect(authorizedJobOrganizationDecision).not.toHaveBeenCalled()
  })

  it("requires both protected-Owner proof and canonical Organization provisioning before showing Job Board", async () => {
    const deniedOwner = fixture([], {
      role: "owner",
      ownerRows: [],
    })
    await expect(deniedOwner.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      deniedOwner.context,
    )).resolves.toBeNull()
    expect(authorizedJobOrganizationDecision).not.toHaveBeenCalled()

    const unprovisionedOwner = fixture([], {
      role: "owner",
      ownerRows: [{ id: "damem_launcher" }],
    })
    const unprovisioned = await unprovisionedOwner.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      unprovisionedOwner.context,
    )
    expect(unprovisioned?.available_ids).toEqual(companyLauncherAvailable("owner"))
    expect(unprovisioned?.available_ids).not.toContain("job-board")
    expect(authorizedJobOrganizationDecision).toHaveBeenCalledTimes(3)

    const provisionedOwner = fixture(["job.listings.manage"], {
      role: "owner",
      ownerRows: [{ id: "damem_launcher" }],
    })
    const provisioned = await provisionedOwner.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      provisionedOwner.context,
    )
    expect(provisioned?.available_ids).toEqual(companyLauncherAvailable("owner", true))
    expect(provisioned?.available_ids).toContain("job-board")
    expect(authorizedJobOrganizationDecision).toHaveBeenCalledTimes(4)
  })

  it("fails closed when multiple Company launcher preference rows exist", async () => {
    const f = fixture(["job.listings.manage"], {
      preferenceRows: [
        { app_ids: [], collapsed_ids: [], version: 1 },
        { app_ids: [], collapsed_ids: [], version: 2 },
      ],
    })
    await expect(f.operations.personalCompanyLauncher(
      "synthetic-token",
      "daorg_launcher",
      f.context,
    )).rejects.toBeInstanceOf(IdentityAccessDenied)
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

  it("updates an existing Company launcher preference with an optimistic version match", async () => {
    const f = fixture(["job.applications.read"])
    const allowed = companyLauncherAvailable("member", true)
    const saved = await f.operations.personalSaveCompanyLauncher(
      "synthetic-token",
      {
        organization: "daorg_launcher",
        app_ids: allowed,
        collapsed_ids: ["job-board"],
        expected_version: 1,
      },
      f.context,
    )
    if (!saved) throw new Error("Expected an authorized Company launcher projection")
    expect(saved.version).toBe(2)
    expect(saved.app_ids).toEqual(allowed)
    expect(saved.collapsed_ids).toEqual(["job-board"])
    expect(f.manager.execute).toHaveBeenCalledWith(
      expect.stringContaining("update da_company_launcher_preference"),
      expect.any(Array),
    )
  })

  it("returns a version conflict when a Company launcher update affects no row", async () => {
    const f = fixture(["job.listings.manage"], { updateRows: [] })
    const allowed = companyLauncherAvailable("member", true)
    await expect(f.operations.personalSaveCompanyLauncher(
      "synthetic-token",
      {
        organization: "daorg_launcher",
        app_ids: allowed,
        collapsed_ids: [],
        expected_version: 1,
      },
      f.context,
    )).rejects.toBeInstanceOf(CompanyLauncherConflict)
  })

  it("returns a creation conflict when another Company launcher insert wins the race", async () => {
    const f = fixture(["job.listings.manage"], { insertRows: [] })
    const allowed = companyLauncherAvailable("member", true)
    await expect(f.operations.personalSaveCompanyLauncher(
      "synthetic-token",
      {
        organization: "daorg_launcher",
        app_ids: allowed,
        collapsed_ids: [],
        expected_version: 0,
      },
      f.context,
    )).rejects.toBeInstanceOf(CompanyLauncherConflict)
  })
})



describe("Company launcher persisted version boundary", () => {
  const allowed = companyLauncherAvailable("owner")

  it.each([
    ["fractional", 1.5],
    ["negative", -1],
    ["above PostgreSQL integer range", 2147483647],
    ["not a safe integer", Number.MAX_SAFE_INTEGER + 1],
    ["not numeric", Number.NaN],
  ])("rejects a %s persisted version before projecting stored preferences", (_label, version) => {
    expect(() => companyLauncherProject({
      app_ids: ["organization"],
      collapsed_ids: [],
      version,
    }, allowed)).toThrow(CompanyLauncherInvalid)
  })

  it("treats malformed collapsed JSON and non-array JSON as no collapsed preferences", () => {
    expect(companyLauncherProject({
      app_ids: JSON.stringify(["buyer"]),
      collapsed_ids: "{broken-json",
      version: 2,
    }, allowed)).toEqual({
      app_ids: ["buyer", ...allowed.filter(id => id !== "buyer")],
      collapsed_ids: [],
      available_ids: allowed,
      version: 2,
    })

    expect(companyLauncherProject({
      app_ids: JSON.stringify(["buyer"]),
      collapsed_ids: JSON.stringify({ buyer: true }),
      version: 2,
    }, allowed).collapsed_ids).toEqual([])
  })
})
