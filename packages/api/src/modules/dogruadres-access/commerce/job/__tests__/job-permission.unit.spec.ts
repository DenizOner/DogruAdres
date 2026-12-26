import {
  authorizedJobOrganizationDecision,
  effectiveJobAllowed,
  isJobPermission,
} from "../job-permission"
import {
  IdentityAccessDenied,
  IdentitySessions,
  isCurrentProtectedOwner,
} from "../../../sessions/identity-session"

const ORG = "daorg_company"
const PERSON = "daprs_member"
const MEMBERSHIP = "damem_member"
const TOKEN = "verified-session-token"

function database(responses: unknown[][] = []) {
  const queue = [...responses]
  const execute = jest.fn(async (_sql: string, _params?: unknown[]) => queue.shift() ?? [])
  return { execute } as any
}

function memberRow(overrides: Record<string, unknown> = {}) {
  return [{
    id: MEMBERSHIP,
    role: "member",
    protected_owner: false,
    status: "active",
    ...overrides,
  }]
}

describe("Job Board central Organization permissions", () => {
  const organizations = jest.spyOn(IdentitySessions.prototype, "organizations")
  const protectedOwner = jest.spyOn(
    require("../../../sessions/identity-session"),
    "isCurrentProtectedOwner",
  ) as jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    organizations.mockResolvedValue({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_member",
      organizations: [{
        id: ORG,
        role: "member",
        membership_id: MEMBERSHIP,
      }],
    } as any)
    protectedOwner.mockResolvedValue(false)
  })

  it("recognizes only the three catalogued Job Board actions", () => {
    expect(isJobPermission("job.listings.manage")).toBe(true)
    expect(isJobPermission("job.applications.read")).toBe(true)
    expect(isJobPermission("job.applications.manage")).toBe(true)
    expect(isJobPermission("hr.documents.read")).toBe(false)
    expect(isJobPermission("job.moderate")).toBe(false)
    expect(isJobPermission(undefined)).toBe(false)
    expect(isJobPermission({ action: "job.listings.manage" })).toBe(false)
  })

  it("requires an explicit normal permission-group grant for every non-Owner action", async () => {
    const noGrant = database([memberRow(), [], []])
    await expect(authorizedJobOrganizationDecision(noGrant, TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()

    const explicitGroup = database([memberRow(), [], [{ actions: ["job.listings.manage"] }]])
    await expect(authorizedJobOrganizationDecision(explicitGroup, TOKEN, ORG, "job.listings.manage"))
      .resolves.toMatchObject({
        person_id: PERSON,
        organization_id: ORG,
        role: "member",
        membership_id: MEMBERSHIP,
      })
  })

  it("personal deny overrides all matching permission-group grants", async () => {
    const db = database([
      memberRow(),
      [{ mode: "deny" }],
      [{ actions: ["job.applications.read", "job.applications.manage"] }],
    ])
    await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.applications.read"))
      .resolves.toBeNull()
  })

  it("personal allow never grants non-delegable Job Board permissions", async () => {
    for (const action of [
      "job.listings.manage",
      "job.applications.read",
      "job.applications.manage",
    ] as const) {
      const db = database([memberRow(), [{ mode: "allow" }], []])
      await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, action)).resolves.toBeNull()
    }
  })

  it("uses the union of current normal permission groups when personal mode inherits or is absent", async () => {
    const inherited = database([
      memberRow(),
      [{ mode: "inherit" }],
      [{ actions: ["vehicle.read"] }, { actions: ["job.listings.manage"] }],
    ])
    await expect(authorizedJobOrganizationDecision(inherited, TOKEN, ORG, "job.listings.manage"))
      .resolves.toMatchObject({ membership_id: MEMBERSHIP })

    const noPersonalRow = database([
      memberRow(),
      [],
      [{ actions: ["job.applications.read"] }],
    ])
    await expect(authorizedJobOrganizationDecision(noPersonalRow, TOKEN, ORG, "job.applications.read"))
      .resolves.toMatchObject({ membership_id: MEMBERSHIP })
  })

  it("ignores malformed group action containers and deduplicates allowed actions", async () => {
    const db = database([
      memberRow(),
      [],
      [
        { actions: "job.listings.manage" },
        { actions: null },
        { actions: ["job.listings.manage", "job.listings.manage", "unknown.permission"] },
      ],
    ])
    await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.listings.manage"))
      .resolves.toMatchObject({ role: "member" })
    expect(db.execute.mock.calls[2][0]).toContain("is_system_owner_group=false")
  })

  it("fails closed when the personal permission query is ambiguous", async () => {
    const db = database([
      memberRow(),
      [{ mode: "allow" }, { mode: "deny" }],
      [{ actions: ["job.applications.manage"] }],
    ])
    await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.applications.manage"))
      .resolves.toMatchObject({ membership_id: MEMBERSHIP })
  })

  it("rejects unknown actions and invalid Organization IDs before identity lookup", async () => {
    const db = database([])
    await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.moderate" as any))
      .rejects.toBeInstanceOf(IdentityAccessDenied)
    await expect(authorizedJobOrganizationDecision(db, TOKEN, "invalid", "job.listings.manage"))
      .rejects.toBeInstanceOf(IdentityAccessDenied)
    expect(organizations).not.toHaveBeenCalled()
    expect(db.execute).not.toHaveBeenCalled()
  })

  it("returns no decision when IdentitySessions has no active session or exactly one selected Organization", async () => {
    organizations.mockResolvedValueOnce(null as any)
    await expect(authorizedJobOrganizationDecision(database([]), TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()

    organizations.mockResolvedValueOnce({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_member",
      organizations: [],
    } as any)
    await expect(authorizedJobOrganizationDecision(database([]), TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()

    organizations.mockResolvedValueOnce({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_member",
      organizations: [
        { id: ORG, role: "member", membership_id: MEMBERSHIP },
        { id: "daorg_other", role: "member", membership_id: "damem_other" },
      ],
    } as any)
    await expect(authorizedJobOrganizationDecision(database([]), TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()

    organizations.mockResolvedValueOnce({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_member",
      organizations: [{ id: "daorg_other", role: "member", membership_id: MEMBERSHIP }],
    } as any)
    await expect(authorizedJobOrganizationDecision(database([]), TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()
  })

  it("requires the current membership row to be unique, active and role-consistent", async () => {
    for (const rows of [
      [],
      [memberRow()[0], memberRow()[0]],
      memberRow({ status: "revoked" }),
      memberRow({ role: "admin" }),
    ]) {
      const db = database([rows])
      await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.listings.manage"))
        .resolves.toBeNull()
      expect(db.execute).toHaveBeenCalledTimes(1)
    }
  })

  it("allows a current protected Owner through the fixed central Owner permission set", async () => {
    organizations.mockResolvedValue({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_owner",
      organizations: [{ id: ORG, role: "owner", membership_id: "damem_owner" }],
    } as any)
    protectedOwner.mockResolvedValue(true)
    const db = database([memberRow({ id: "damem_owner", role: "owner", protected_owner: true })])
    await expect(authorizedJobOrganizationDecision(db, TOKEN, ORG, "job.listings.manage"))
      .resolves.toEqual({
        person_id: PERSON,
        organization_id: ORG,
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
        membership_id: "damem_owner",
      })
    expect(protectedOwner).toHaveBeenCalledWith(db, PERSON, ORG)
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("denies historic or stale Owner rows even when the role label says owner", async () => {
    organizations.mockResolvedValue({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_owner",
      organizations: [{ id: ORG, role: "owner", membership_id: "damem_owner" }],
    } as any)
    const unprotectedDb = database([memberRow({ id: "damem_owner", role: "owner", protected_owner: false })])
    await expect(authorizedJobOrganizationDecision(unprotectedDb, TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()
    expect(protectedOwner).not.toHaveBeenCalled()

    protectedOwner.mockResolvedValue(false)
    const staleDb = database([memberRow({ id: "damem_owner", role: "owner", protected_owner: true })])
    await expect(authorizedJobOrganizationDecision(staleDb, TOKEN, ORG, "job.listings.manage"))
      .resolves.toBeNull()
    expect(protectedOwner).toHaveBeenCalledWith(staleDb, PERSON, ORG)
  })

  it("requires explicit current group grants for legacy Admin members", async () => {
    organizations.mockResolvedValue({
      person_id: PERSON,
      actor_type: "user",
      actor_id: "usr_admin",
      organizations: [{ id: ORG, role: "admin", membership_id: MEMBERSHIP }],
    } as any)
    const noGrant = database([memberRow({ role: "admin" }), [], []])
    await expect(authorizedJobOrganizationDecision(noGrant, TOKEN, ORG, "job.applications.read"))
      .resolves.toBeNull()

    const granted = database([
      memberRow({ role: "admin" }),
      [],
      [{ actions: ["job.applications.read"] }],
    ])
    await expect(authorizedJobOrganizationDecision(granted, TOKEN, ORG, "job.applications.read"))
      .resolves.toMatchObject({ role: "admin", membership_id: MEMBERSHIP })
  })
})
