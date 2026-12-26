import { GET, POST } from "../permission-groups/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** KM-01/KM-02/KM-03 (#780) route contract: the HTTP layer only validates
 * shape and delegates; authorization lives in the service (protected
 * Owner + central catalog). Denials map to 403, never leak rows. */
describe("KM permission-groups route contract (mock-only)", () => {
  const org = "daorg_testorg"
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalListPermissionGroups: jest.fn().mockResolvedValue([{ id: "daggrp_1", name: "Satış", is_system_owner_group: false }]),
      personalCreatePermissionGroup: jest.fn().mockResolvedValue({ id: "daggrp_2", name: "Satış", is_system_owner_group: false, actions: ["vehicle.create", "quote.export", "job.listings.manage", "job.applications.read"], version: 1 }),
      personalUpdatePermissionGroup: jest.fn(),
      personalDeletePermissionGroup: jest.fn(),
      personalChangePermissionGroupMembership: jest.fn(),
      personalSetPersonalPermission: jest.fn().mockResolvedValue({ membership_id: "daomem_1", action: "vehicle.create", mode: "deny" }),
      personalListEffectivePermissions: jest.fn().mockResolvedValue({ membership_id: "daomem_1", permissions: [] }),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: { organization: org }, body: {}, headers: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("GET lists groups for an authorized Owner", async () => {
    await GET(req, res)
    expect(service.personalListPermissionGroups).toHaveBeenCalledWith("synthetic-token", org)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ groups: expect.any(Array) }))
  })

  it("GET denies (403) when the service refuses (non-Owner)", async () => {
    service.personalListPermissionGroups.mockResolvedValue(null)
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("GET with membership_id delegates to the effective-permissions breakdown", async () => {
    req.query = { organization: org, membership_id: "daomem_1" }
    await GET(req, res)
    expect(service.personalListEffectivePermissions).toHaveBeenCalledWith("synthetic-token", org, "daomem_1")
    expect(service.personalListPermissionGroups).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ effective: expect.objectContaining({ membership_id: "daomem_1" }) }))
  })

  it("GET effective denies (403) when the service refuses (non-Owner)", async () => {
    service.personalListEffectivePermissions.mockResolvedValue(null)
    req.query = { organization: org, membership_id: "daomem_1" }
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("GET rejects unexpected extra query keys without calling the service", async () => {
    req.query = { organization: org, membership_id: "daomem_1", extra: "x" }
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalListEffectivePermissions).not.toHaveBeenCalled()
    expect(service.personalListPermissionGroups).not.toHaveBeenCalled()
  })

  it("GET rejects malformed query shapes without calling the service", async () => {
    req.query = { organization: "not-an-org" }
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalListPermissionGroups).not.toHaveBeenCalled()
  })

  it("POST create_group delegates with cataloged actions only", async () => {
    req.body = { action: "create_group", organization_id: org, name: "Satış", actions: ["vehicle.create", "quote.export", "job.listings.manage", "job.applications.read"] }
    await POST(req, res)
    expect(service.personalCreatePermissionGroup).toHaveBeenCalledWith("synthetic-token", {
      organization_id: org, name: "Satış", actions: ["vehicle.create", "quote.export", "job.listings.manage", "job.applications.read"],
    })
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("POST rejects unknown permission actions at the edge", async () => {
    req.body = { action: "create_group", organization_id: org, name: "X", actions: ["vehicle.fly"] }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalCreatePermissionGroup).not.toHaveBeenCalled()
  })

  it("POST set_personal_permission uses immutable membership_id (never person/email)", async () => {
    req.body = {
      action: "set_personal_permission", organization_id: org,
      membership_id: "daomem_1", permission_action: "vehicle.create", mode: "deny",
    }
    await POST(req, res)
    expect(service.personalSetPersonalPermission).toHaveBeenCalledWith("synthetic-token", {
      organization_id: org, membership_id: "daomem_1", action: "vehicle.create", mode: "deny",
    })
  })

  it("POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "create_group", organization_id: org, name: "X", actions: [] }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalCreatePermissionGroup).not.toHaveBeenCalled()
  })
})
