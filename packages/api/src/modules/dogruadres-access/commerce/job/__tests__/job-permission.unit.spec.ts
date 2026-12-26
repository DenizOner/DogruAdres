import { authorizedJobOrganizationDecision, effectiveJobAllowed, isJobPermission } from "../job-permission"
import { IdentityAccessDenied, isCurrentProtectedOwner } from "../../../sessions/identity-session"
import { verifiedActiveHrMembership } from "../../hr/hr-permission"
import DogruAdresAccessModuleService from "../../../service"

jest.mock("../../../sessions/identity-session", () => ({
  IdentityAccessDenied: class IdentityAccessDenied extends Error {},
  isCurrentProtectedOwner: jest.fn(),
  securitySql: jest.fn((manager: unknown) => manager),
}))
jest.mock("../../hr/hr-permission", () => ({
  verifiedActiveHrMembership: jest.fn(),
}))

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


describe("Job Board single Organization authorization decision", () => {
  const current = {
    person_id: "daprs_actor", organization_id: "daorg_company",
    actor_type: "user", actor_id: "usr_actor", role: "member",
    membership_id: "daomem_actor", protected_owner: false,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("rejects actions outside the Job Board catalog before checking membership", async () => {
    await expect(authorizedJobOrganizationDecision({ execute: jest.fn() } as any, "token", "daorg_company", "hr.employees.read" as any))
      .rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(verifiedActiveHrMembership).not.toHaveBeenCalled()
  })

  it("returns null when the active Organization membership proof is absent", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(null)
    await expect(authorizedJobOrganizationDecision({ execute: jest.fn() } as any, "token", "daorg_company", "job.listings.manage"))
      .resolves.toBeNull()
  })

  it("uses the central protected-Owner catalog and omits the internal proof flag", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue({ ...current, role: "owner", protected_owner: true })
    ;(isCurrentProtectedOwner as jest.Mock).mockResolvedValue(true)
    const db = { execute: jest.fn().mockResolvedValue([{ id: "daorg_company" }]) }
    const result = await authorizedJobOrganizationDecision(db as any, "token", "daorg_company", "job.listings.manage")
    expect(result).toEqual({
      person_id: current.person_id, organization_id: current.organization_id,
      actor_type: current.actor_type, actor_id: current.actor_id,
      role: "owner", membership_id: current.membership_id,
    })
    expect(result).not.toHaveProperty("protected_owner")
    expect(isCurrentProtectedOwner).toHaveBeenCalledWith(expect.anything(), current.person_id, current.organization_id)
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("organization.provisioned"), ["daorg_company"])
  })

  it("does not grant even a protected Owner when canonical platform provisioning is absent", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue({ ...current, role: "owner", protected_owner: true })
    const db = { execute: jest.fn().mockResolvedValue([]) }
    await expect(authorizedJobOrganizationDecision(db as any, "token", "daorg_company", "job.listings.manage"))
      .resolves.toBeNull()
    expect(isCurrentProtectedOwner).not.toHaveBeenCalled()
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("staff_grant_id"), ["daorg_company"])
  })

  it("does not grant an unprotected Owner through group or personal grants", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue({ ...current, role: "owner", protected_owner: false })
    const db = { execute: jest.fn().mockResolvedValue([{ id: "daorg_company" }]) }
    await expect(authorizedJobOrganizationDecision(db as any, "token", "daorg_company", "job.listings.manage"))
      .resolves.toBeNull()
    expect(isCurrentProtectedOwner).not.toHaveBeenCalled()
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("uses the normal group/personal evaluator for non-Owner memberships", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(current)
    const db = { execute: jest.fn()
      .mockResolvedValueOnce([{ id: "daorg_company" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ actions: ["job.applications.read", "job.applications.read", "hr.employees.read"] }]) }
    const result = await authorizedJobOrganizationDecision(db as any, "token", "daorg_company", "job.applications.read")
    expect(result).toMatchObject({ membership_id: current.membership_id, role: "member" })
    expect(result).not.toHaveProperty("protected_owner")
    expect(db.execute).toHaveBeenCalledTimes(3)
    expect(isCurrentProtectedOwner).not.toHaveBeenCalled()
  })

  it("returns null when a non-Owner has no current Job Board permission", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(current)
    const db = { execute: jest.fn()
      .mockResolvedValueOnce([{ id: "daorg_company" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) }
    await expect(authorizedJobOrganizationDecision(db as any, "token", "daorg_company", "job.applications.manage"))
      .resolves.toBeNull()
    expect(db.execute).toHaveBeenCalledTimes(3)
  })
})


describe("Job Board Access module service adapter", () => {
  const adapterActor = {
    person_id:"daprs_adapter",organization_id:"daorg_company",
    actor_type:"user",actor_id:"usr_adapter",role:"member",
    membership_id:"daomem_adapter",protected_owner:false,
  }

  it("passes the module transaction into the canonical Job Board decision", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(adapterActor)
    const db = { execute: jest.fn()
      .mockResolvedValueOnce([{ id: "daorg_company" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ actions: ["job.applications.read"] }]) }
    const service: any = Object.create(DogruAdresAccessModuleService.prototype)
    const result = await service.personalAuthorizedJobDecision(
      "token","daorg_company","job.applications.read",{ transactionManager: db },
    )
    expect(result).toMatchObject({
      person_id:adapterActor.person_id,organization_id:"daorg_company",
      membership_id:adapterActor.membership_id,role:"member",
    })
    expect(db.execute).toHaveBeenCalledTimes(3)
  })
})
