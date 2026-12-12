import type { Context } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import AccessService from "../service"
import { IdentitySessions } from "../sessions/identity-session"

describe("B05 active membership listing service boundary (mock-only)", () => {
  const service = Object.create(AccessService.prototype) as AccessService
  // KM-06 (#780): listing now projects canonical Person + company-card
  // fields via SQL (no ORM listMemberships). The mock transactionManager
  // answers the count query with total=0 and the page query with no rows,
  // which preserves the denial/empty-list contract the B05 tests assert.
  const context = { transactionManager: { execute: jest.fn(async(sql:string)=> {
    if (sql.includes("count(*)::int as total")) return [{ total: 0 }]
    if (sql.includes("m.protected_owner=true")) return [{id:"damem_valid"}]
    return []
  }) } } as unknown as Context
  afterEach(() => jest.restoreAllMocks())

  it("authorizes current Owner and queries only the exact Organization", async () => {
    const role="owner"
    const authorize = jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue({ person_id: "daprs_p", organizations: [{ id: "daorg_test", role }] } as any)
    await expect(service.personalMemberships("synthetic", "daorg_test", context)).resolves.toEqual([])
    expect(authorize).toHaveBeenCalledWith("synthetic", "daorg_test")
  })

  it("paginates beyond the default 100-row boundary via page offsets (F6 #780)", async () => {
    const authorize = jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue({ person_id: "daprs_p", organizations: [{ id: "daorg_test", role: "owner" }] } as any)
    // Stateful mock over the NEW SQL path: page size 2 over 3 rows proves
    // offset pagination actually walks >1 page (the pre-F6 test only saw
    // an empty page). The SQL is asserted to carry deleted/disabled guards.
    const allRows = [0, 1, 2].map(i => ({
      id: `daomem_${i}`, person_id: `daprs_${i}`, role: "member", status: "active",
      protected_owner: false, display_name: `Üye ${i}`, mobile_phone: null,
      invitation_email: null, contact_display_name: null, contact_business_email: null,
      contact_business_phone: null, contact_status: null,
    }))
    const seenSql: string[] = []
    const pagingContext = { transactionManager: { execute: jest.fn(async (sql: string, params: any[] = []) => {
      seenSql.push(sql)
      // isCurrentProtectedOwner proof query runs BEFORE the directory SQL;
      // it checks "m.protected_owner=true and m.status='active'" (see identity-session.ts).
      if (sql.includes("protected_owner=true")) return [{ id: "damem_valid" }]
      if (sql.includes("count(*)::int as total")) return [{ total: allRows.length }]
      if (sql.includes("from da_organization_membership m")) {
        const limit = params[params.length - 2] as number
        const offset = params[params.length - 1] as number
        return allRows.slice(offset, offset + limit)
      }
      return []
    }), flush: jest.fn(async () => undefined) } } as unknown as Context
    const page1 = await service.personalMembershipsPage("synthetic", "daorg_test", { limit: 2, offset: 0 }, pagingContext)
    const page2 = await service.personalMembershipsPage("synthetic", "daorg_test", { limit: 2, offset: 2 }, pagingContext)
    expect(authorize).toHaveBeenCalledWith("synthetic", "daorg_test")
    expect(page1).toMatchObject({ total: 3, limit: 2, offset: 0, has_more: true })
    expect(page1?.memberships).toHaveLength(2)
    expect(page2).toMatchObject({ total: 3, limit: 2, offset: 2, has_more: false })
    expect(page2?.memberships).toHaveLength(1)
    // F5 guards are present in every directory query.
    expect(seenSql.join("\n")).toContain("m.deleted_at is null")
    expect(seenSql.join("\n")).toContain("p.disabled_at is null")
    // Wrapper contract: active-only, walks both pages.
    const all = await service.personalMemberships("synthetic", "daorg_test", pagingContext)
    expect(all).toHaveLength(3)
  })

  it("ignores obsolete deployment narrowing for protected Owner lists, but not legacy Admin",async()=>{
    const previous=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    const authorize=jest.spyOn(IdentitySessions.prototype,"organizations").mockResolvedValue(
      {person_id:"daprs_p",organizations:[{id:"daorg_test",role:"owner"}]} as any)
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase,products.edit"
      await expect(service.personalMemberships("synthetic","daorg_test",context)).resolves.toEqual([])
      authorize.mockResolvedValue({person_id:"daprs_p",
        organizations:[{id:"daorg_test",role:"admin"}]} as any)
      await expect(service.personalMemberships("synthetic","daorg_test",context))
        .rejects.toThrow("Access denied")
    }finally{
      if(previous===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=previous
    }
    authorize.mockResolvedValue({person_id:"daprs_p",
      organizations:[{id:"daorg_test",role:"owner"}]} as any)
    await expect(service.personalMemberships("synthetic","daorg_test",context)).resolves.toEqual([])
  })

  it.each([null, { person_id: "p", organizations: [{ id: "daorg_test", role: "member" }] }])("does not disclose the list after a denied identity/scope/role decision", async decision => {
    jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue(decision as any)
    const exec = jest.fn(async (sql: string) => {
      if (sql.includes("count(*)::int as total")) return [{ total: 0 }]
      if (sql.includes("m.protected_owner=true")) return [{ id: "damem_valid" }]
      return []
    })
    const deniedContext = { transactionManager: { execute: exec } } as unknown as Context
    await expect(service.personalMembershipsPage("synthetic", "daorg_test", { limit: 50, offset: 0 }, deniedContext)).resolves.toBeNull()
    await expect(service.personalMemberships("synthetic", "daorg_test", deniedContext)).rejects.toThrow("Access denied")
    // F6 (#780): no directory rows were ever queried or disclosed.
    expect(exec.mock.calls.some(([sql]: any[]) => String(sql).toLowerCase().includes("from da_organization_membership"))).toBe(false)
  })
})

describe("M0 B06 personal membership role change service boundary", () => {
  const token = "da_test_session_token_12345678901234567890123"
  const orgId = "daorg_01M0TESTORGANIZATION123456"
  const memberId = "daomem_01M0TESTMEMBERSHIP12345"

  const service = Object.create(AccessService.prototype) as AccessService
  const context = {
    transactionManager: {
      execute: jest.fn(async(sql:string)=>sql.includes("m.protected_owner=true")?[{id:"damem_valid"}]:[]),
      flush: jest.fn(async () => undefined),
    },
  } as unknown as Context

  const actorIdentity = {
    person_id: "daprs_owner",
    actor_type: "user",
    actor_id: "user_owner",
    auth_identity_id: "auth_owner",
  } as any

  const orgDecisionOwner = {
    person_id: "daprs_owner",
    actor_type: "member" as string | undefined,
    actor_id: "actr_owner" as string | undefined,
    organizations: [{ id: orgId, name: "Test Org", role: "owner" as any, membership_id: "daomem_owner" }],
  }

  const orgDecisionAdmin = {
    person_id: "daprs_owner",
    actor_type: "member" as string | undefined,
    actor_id: "actr_admin" as string | undefined,
    organizations: [{ id: orgId, name: "Test Org", role: "admin" as any, membership_id: "daomem_admin" }],
  }

  const orgDecisionMember = {
    person_id: "daprs_owner",
    actor_type: "member" as string | undefined,
    actor_id: "actr_member" as string | undefined,
    organizations: [{ id: orgId, name: "Test Org", role: "member" as any, membership_id: "daomem_member" }],
  }

  const targetMember = {
    id: memberId,
    organization_id: orgId,
    person_id: "daprs_target",
    role: "member",
    status: "active",
    protected_owner: false,
  }

  const targetAdmin = {
    id: memberId,
    organization_id: orgId,
    person_id: "daprs_target",
    role: "admin",
    status: "active",
    protected_owner: false,
  }

  const targetOwner = {
    id: "daomem_owner_target",
    organization_id: orgId,
    person_id: "daprs_owner_2",
    role: "owner",
    status: "active",
    protected_owner: true,
  }

  let currentSpy: jest.SpyInstance
  let organizationsSpy: jest.SpyInstance
  let getMembershipSpy: jest.SpyInstance
  let changeMembershipSpy: jest.SpyInstance

  beforeEach(() => {
    currentSpy = jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(actorIdentity)
    organizationsSpy = jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue(orgDecisionOwner)
    getMembershipSpy = jest.spyOn(service as any, "getMembershipInOrganization").mockResolvedValue(targetMember)
    changeMembershipSpy = jest.spyOn(service as any, "changeMembership").mockResolvedValue({
      id: memberId,
      role: "member",
      status: "active",
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it("denies direct service assignment of retired company Admin by protected Owner",async()=>{
    await expect(service.personalChangeMembershipRole(token,orgId,memberId,"admin",context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.FORBIDDEN,"Access denied"))
    expect(currentSpy).not.toHaveBeenCalled()
    expect(getMembershipSpy).not.toHaveBeenCalled()
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("allows protected Owner to convert an existing legacy Admin into Member",async()=>{
    getMembershipSpy.mockResolvedValue(targetAdmin)
    const result=await service.personalChangeMembershipRole(token,orgId,memberId,"member",context)
    expect(currentSpy).toHaveBeenCalledWith(token,true)
    expect(organizationsSpy).toHaveBeenCalledWith(token,orgId)
    expect(getMembershipSpy).toHaveBeenCalledWith(memberId,orgId,context)
    expect(changeMembershipSpy).toHaveBeenCalledWith({
      organization_id:orgId,membership_id:memberId,actor_person_id:"daprs_owner",
      actor_type:"user",actor_id:"user_owner",role:"member"
    },context)
    expect(result).toEqual({id:memberId,role:"member",status:"active"})
  })

  it("does not narrow protected Owner membership operations with legacy deployment settings",async()=>{
    const previous=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase,products.edit,invitation.manage"
      await expect(service.personalChangeMembershipRole(token,orgId,memberId,"member",context))
        .resolves.toBeDefined()
      await expect(service.personalRevokeMembership(token,orgId,memberId,context))
        .resolves.toBeDefined()
      await expect(service.personalManageProtectedOwner(token,orgId,memberId,"owner",context))
        .resolves.toBeDefined()
      expect(getMembershipSpy).toHaveBeenCalled()
      expect(changeMembershipSpy).toHaveBeenCalled()
    }finally{
      if(previous===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=previous
    }
  })

  it("rejects ungranted Admin role changes before target reads and writes", async () => {
    organizationsSpy.mockResolvedValue(orgDecisionAdmin)
    getMembershipSpy.mockResolvedValue(targetAdmin)
    await expect(service.personalChangeMembershipRole(token,orgId,memberId,"member",context))
      .rejects.toThrow("Access denied")
    await expect(service.personalRevokeMembership(token,orgId,memberId,context))
      .rejects.toThrow("Access denied")
    expect(getMembershipSpy).not.toHaveBeenCalled()
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("denies an ungranted Admin manager selector while preserving protected Owner",async()=>{
    organizationsSpy.mockResolvedValue(orgDecisionAdmin)
    await expect(service.personalManagerOrganization(token,orgId,context)).resolves.toBeNull()
    organizationsSpy.mockResolvedValue(orgDecisionOwner)
    await expect(service.personalManagerOrganization(token,orgId,context))
      .resolves.toMatchObject(orgDecisionOwner)
  })

  it("denies ordinary Member from changing membership roles (403 Forbidden)", async () => {
    organizationsSpy.mockResolvedValue(orgDecisionMember)
    await expect(service.personalChangeMembershipRole(token, orgId, memberId, "member", context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied"))
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("denies request when session is expired or lacks recent strong auth (403 Forbidden)", async () => {
    currentSpy.mockResolvedValue(null)
    await expect(service.personalChangeMembershipRole(token, orgId, memberId, "member", context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied"))
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("denies request when target membership does not exist in the Organization (404 Not Found)", async () => {
    getMembershipSpy.mockResolvedValue(null)
    await expect(service.personalChangeMembershipRole(token, orgId, memberId, "member", context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization"))
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("prevents changing protected Owner status through ordinary role controls (403 Forbidden)", async () => {
    getMembershipSpy.mockResolvedValue(targetOwner)
    await expect(service.personalChangeMembershipRole(token, orgId, "daomem_owner_target", "member", context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.FORBIDDEN, "Protected Owner cannot be changed through ordinary role controls"))
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })

  it("rejects invalid role values with INVALID_DATA", async () => {
    await expect(service.personalChangeMembershipRole(token, orgId, memberId, "owner" as any, context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid role"))
    await expect(service.personalChangeMembershipRole(token, orgId, memberId, "invalid" as any, context))
      .rejects.toThrow(new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid role"))
    expect(changeMembershipSpy).not.toHaveBeenCalled()
  })
})

describe("M0 B07 protected Owner session gateway (mock-only)", () => {
  const token = "da_test_session_token_12345678901234567890123"
  const orgId = "daorg_01M0TESTORGANIZATION123456"
  const membershipId = "daomem_01M0TESTMEMBERSHIP12345"
  const service = Object.create(AccessService.prototype) as AccessService
  const context = { transactionManager: { execute: jest.fn(async(sql:string)=>sql.includes("m.protected_owner=true")?[{id:"damem_valid"}]:[]) } } as unknown as Context
  const identity = { person_id: "daprs_owner", actor_type: "user", actor_id: "user_owner" } as any
  const ownerDecision = { organizations: [{ id: orgId, role: "owner" }] } as any
  const activeMember = { id: membershipId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false } as any
  const protectedOwner = { ...activeMember, role: "owner", protected_owner: true }

  let current: jest.SpyInstance
  let orgs: jest.SpyInstance
  let target: jest.SpyInstance
  let change: jest.SpyInstance

  beforeEach(() => {
    current = jest.spyOn(IdentitySessions.prototype, "current").mockResolvedValue(identity)
    orgs = jest.spyOn(IdentitySessions.prototype, "organizations").mockResolvedValue(ownerDecision)
    target = jest.spyOn(service as any, "getMembershipInOrganization").mockResolvedValue(activeMember)
    change = jest.spyOn(service as any, "changeMembership").mockResolvedValue({
      id: membershipId, role: "owner", status: "active", protected_owner: true,
    })
  })
  afterEach(() => jest.restoreAllMocks())

  it("routes promotion of an existing active member through the existing transactional owner policy", async () => {
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "owner", context))
      .resolves.toEqual({ id: membershipId, role: "owner", status: "active", protected_owner: true })
    expect(current).toHaveBeenCalledWith(token, true)
    expect(orgs).toHaveBeenCalledWith(token, orgId)
    expect(target).toHaveBeenCalledWith(membershipId, orgId, context)
    expect(change).toHaveBeenCalledWith({
      organization_id: orgId, membership_id: membershipId, actor_person_id: "daprs_owner",
      actor_type: "user", actor_id: "user_owner", role: "owner",
    }, context)
  })

  it("blocks the legacy direct Owner demotion even with valid strong session and another Owner", async () => {
    target.mockResolvedValue(protectedOwner)
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "admin", context))
      .rejects.toThrow("Protected Owner reduction requires the approved safety workflow")
    expect(target).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
  })

  it.each(["admin", "member"])("denies %s actors before touching the target", async role => {
    orgs.mockResolvedValue({ organizations: [{ id: orgId, role }] })
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "owner", context))
      .rejects.toThrow("Access denied")
    expect(target).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
  })

  it("denies stale strong sessions and foreign targets without writing", async () => {
    current.mockResolvedValue(null)
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "owner", context))
      .rejects.toThrow("Access denied")
    expect(change).not.toHaveBeenCalled()
    current.mockResolvedValue(identity)
    target.mockResolvedValue(null)
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "owner", context))
      .rejects.toThrow("Membership not found")
    expect(change).not.toHaveBeenCalled()
  })

  it("denies revoked, duplicate promotion, non-owner demotion and arbitrary role", async () => {
    for (const entry of [{ ...activeMember, status: "revoked" }, protectedOwner]) {
      target.mockResolvedValue(entry)
      await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "owner", context))
        .rejects.toThrow("Owner operation denied")
    }
    target.mockResolvedValue(activeMember)
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "admin", context))
      .rejects.toThrow("Protected Owner reduction requires the approved safety workflow")
    await expect(service.personalManageProtectedOwner(token, orgId, membershipId, "member" as any, context))
      .rejects.toThrow("Invalid Owner operation")
    expect(change).not.toHaveBeenCalled()
  })
})
