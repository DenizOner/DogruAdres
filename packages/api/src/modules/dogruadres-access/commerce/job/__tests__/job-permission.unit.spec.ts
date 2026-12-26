import { authorizedJobOrganizationDecision, effectiveJobAllowed, hasCanonicalJobBoardProvisioning, isJobPermission, type JobPermission } from "../job-permission"
import { IdentityAccessDenied, isCurrentProtectedOwner, type SecuritySql } from "../../../sessions/identity-session"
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
  } as unknown as SecuritySql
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
    await expect(authorizedJobOrganizationDecision({ execute: jest.fn() } as unknown as SecuritySql, "token", "daorg_company", "hr.employees.read" as unknown as JobPermission))
      .rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(verifiedActiveHrMembership).not.toHaveBeenCalled()
  })

  it("returns null when the active Organization membership proof is absent", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(null)
    await expect(authorizedJobOrganizationDecision({ execute: jest.fn() } as unknown as SecuritySql, "token", "daorg_company", "job.listings.manage"))
      .resolves.toBeNull()
  })

  it("uses the central protected-Owner catalog and omits the internal proof flag", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue({ ...current, role: "owner", protected_owner: true })
    ;(isCurrentProtectedOwner as jest.Mock).mockResolvedValue(true)
    const db = { execute: jest.fn().mockResolvedValue([{ id: "daorg_company" }]) }
    const result = await authorizedJobOrganizationDecision(db as unknown as SecuritySql, "token", "daorg_company", "job.listings.manage")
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
    await expect(authorizedJobOrganizationDecision(db as unknown as SecuritySql, "token", "daorg_company", "job.listings.manage"))
      .resolves.toBeNull()
    expect(isCurrentProtectedOwner).not.toHaveBeenCalled()
    expect(db.execute).toHaveBeenCalledWith(expect.stringContaining("staff_grant_id"), ["daorg_company"])
  })

  it("does not grant an unprotected Owner through group or personal grants", async () => {
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue({ ...current, role: "owner", protected_owner: false })
    const db = { execute: jest.fn().mockResolvedValue([{ id: "daorg_company" }]) }
    await expect(authorizedJobOrganizationDecision(db as unknown as SecuritySql, "token", "daorg_company", "job.listings.manage"))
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
    const result = await authorizedJobOrganizationDecision(db as unknown as SecuritySql, "token", "daorg_company", "job.applications.read")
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
    await expect(authorizedJobOrganizationDecision(db as unknown as SecuritySql, "token", "daorg_company", "job.applications.manage"))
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
    const service = Object.create(DogruAdresAccessModuleService.prototype) as DogruAdresAccessModuleService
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



describe("Canonical Job Board Organization provisioning proof", () => {
  const organizationId = "daorg_company"

  it("accepts exactly one active Organization with the complete canonical Staff provisioning evidence", async () => {
    const db = { execute: jest.fn().mockResolvedValue([{ id: organizationId }]) }
    await expect(hasCanonicalJobBoardProvisioning(db as unknown as SecuritySql, organizationId)).resolves.toBe(true)

    expect(db.execute).toHaveBeenCalledTimes(1)
    const [sql, parameters] = db.execute.mock.calls[0]
    expect(parameters).toEqual([organizationId])
    for (const required of [
      "o.status='active'",
      "o.deleted_at is null",
      "e.action='organization.provisioned'",
      "e.module='dogruadres-access'",
      "e.role_context='platform_staff'",
      "e.resource='organization'",
      "e.target_id=o.id",
      "e.new_values->>'staff_grant_id' is not null",
      "e.new_values->>'staff_resource'='platform'",
      "e.new_values->>'staff_task' in ('organization.provision','organization.review')",
      "e.deleted_at is null",
      "join da_security_outbox so on so.audit_event_id=e.id",
      "limit 2 for share of o",
    ]) expect(sql).toContain(required)
  })

  it.each([
    ["no active provisioned Organization", []],
    ["a row outside the requested Organization", [{ id: "daorg_other" }]],
    ["ambiguous duplicate Organization rows", [{ id: organizationId }, { id: organizationId }]],
  ])("rejects %s", async (_label, rows) => {
    const db = { execute: jest.fn().mockResolvedValue(rows) }
    await expect(hasCanonicalJobBoardProvisioning(db as unknown as SecuritySql, organizationId)).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledWith(expect.any(String), [organizationId])
  })
})

describe("Job Board permission evaluator defensive branches", () => {
  it("treats duplicate personal rows as no personal decision and still evaluates the group union", async () => {
    const db = fakeDb([
      [{ mode: "deny" }, { mode: "allow" }],
      [{ actions: ["job.applications.read"] }],
    ])
    await expect(effectiveJobAllowed(db, "damem_member", "job.applications.read")).resolves.toBe(true)
  })

  it("ignores malformed group action containers and non-Job-Board actions", async () => {
    const db = fakeDb([
      [],
      [
        { actions: "job.listings.manage" },
        { actions: null },
        { actions: ["hr.employees.read", "job.applications.manage", "job.applications.manage"] },
      ],
    ])
    await expect(effectiveJobAllowed(db, "damem_member", "job.applications.manage")).resolves.toBe(true)
  })

  it("does not treat an unknown personal permission mode as a grant", async () => {
    const db = fakeDb([[{ mode: "unexpected" }], []])
    await expect(effectiveJobAllowed(db, "damem_member", "job.listings.manage")).resolves.toBe(false)
  })
})

describe("Job Board legacy Admin authorization", () => {
  it("requires a current group grant for a legacy Admin and never grants from the role label alone", async () => {
    const legacyAdmin = {
      person_id: "daprs_actor",
      organization_id: "daorg_company",
      actor_type: "user",
      actor_id: "usr_actor",
      role: "admin",
      membership_id: "daomem_actor",
      protected_owner: false,
    }
    ;(verifiedActiveHrMembership as jest.Mock).mockResolvedValue(legacyAdmin)

    const deniedDb = { execute: jest.fn()
      .mockResolvedValueOnce([{ id: "daorg_company" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) }
    await expect(authorizedJobOrganizationDecision(
      deniedDb as unknown as SecuritySql, "token", "daorg_company", "job.applications.read",
    )).resolves.toBeNull()

    const grantedDb = { execute: jest.fn()
      .mockResolvedValueOnce([{ id: "daorg_company" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ actions: ["job.applications.read"] }]) }
    await expect(authorizedJobOrganizationDecision(
      grantedDb as unknown as SecuritySql, "token", "daorg_company", "job.applications.read",
    )).resolves.toMatchObject({ role: "admin", membership_id: "daomem_actor" })
  })
})
