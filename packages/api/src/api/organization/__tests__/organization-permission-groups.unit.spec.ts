import { GET, POST } from "../permission-groups/route"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))

describe("permission-groups route (#778 Slice 2)", () => {
  const token = "da_test_session_token_12345678901234567890123"
  const orgId = "daorg_01M0TESTORGANIZATION123456"
  const groupId = "dapgrp_01M0TESTGROUP123456789"
  const memberId = "daomem_01M0TESTMEMBERSHIP12345"

  let mockService: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    mockService = {
      personalListPermissionGroups: jest.fn().mockResolvedValue({ groups: [], delegable_actions: ["buyer.purchase"] }),
      personalEffectivePermissions: jest.fn().mockResolvedValue({ membership_id: memberId, effective: {} }),
      personalCreatePermissionGroup: jest.fn().mockResolvedValue({ id: groupId, name: "Satis" }),
      personalRenamePermissionGroup: jest.fn().mockResolvedValue({ id: groupId, name: "Yeni" }),
      personalDeletePermissionGroup: jest.fn().mockResolvedValue({ id: groupId, status: "deleted" }),
      personalAssignGroupAction: jest.fn().mockResolvedValue({ group_id: groupId, action: "buyer.purchase" }),
      personalUnassignGroupAction: jest.fn().mockResolvedValue({ group_id: groupId, action: "buyer.purchase" }),
      personalAddGroupMember: jest.fn().mockResolvedValue({ group_id: groupId, membership_id: memberId }),
      personalRemoveGroupMember: jest.fn().mockResolvedValue({ group_id: groupId, membership_id: memberId }),
      personalSetPersonalOverride: jest.fn().mockResolvedValue({ membership_id: memberId, decision: "deny" }),
    }
    ;(access as jest.Mock).mockReturnValue(mockService)
    req = { headers: { host: "127.0.0.1:19102", cookie: `da_session=${token}` }, query: {}, body: {}, scope: { resolve: jest.fn(() => mockService) } }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  describe("GET", () => {
    it("lists groups in groups mode", async () => {
      req.query = { organization: orgId, mode: "groups" }
      await GET(req, res)
      expect(mockService.personalListPermissionGroups).toHaveBeenCalledWith(token, orgId)
      expect(res.json).toHaveBeenCalledWith({ groups: [], delegable_actions: ["buyer.purchase"] })
    })

    it("projects effective permissions in effective mode", async () => {
      req.query = { organization: orgId, mode: "effective", membership_id: memberId }
      await GET(req, res)
      expect(mockService.personalEffectivePermissions).toHaveBeenCalledWith(token, orgId, memberId)
    })

    it.each([
      { organization: orgId },
      { organization: orgId, mode: "unknown" },
      { organization: orgId, mode: "groups", extra: "1" },
      { organization: orgId, mode: "effective" },
      { organization: "bad", mode: "groups" },
    ])("rejects query %j with 400", async (query) => {
      req.query = query
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
    })
  })

  describe("POST", () => {
    it("creates a group", async () => {
      req.body = { action: "create_group", organization_id: orgId, name: "Satis" }
      await POST(req, res)
      expect(mockService.personalCreatePermissionGroup).toHaveBeenCalledWith(token, orgId, "Satis")
      expect(res.json).toHaveBeenCalledWith({ result: { id: groupId, name: "Satis" } })
    })

    it("assigns a delegable action", async () => {
      req.body = { action: "assign_action", organization_id: orgId, group_id: groupId, permission: "buyer.purchase" }
      await POST(req, res)
      expect(mockService.personalAssignGroupAction).toHaveBeenCalledWith(token, orgId, groupId, "buyer.purchase")
    })

    it("rejects management actions at the schema layer", async () => {
      req.body = { action: "assign_action", organization_id: orgId, group_id: groupId, permission: "membership.manage" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalAssignGroupAction).not.toHaveBeenCalled()
    })

    it("maps inherit override to null decision", async () => {
      req.body = { action: "set_override", organization_id: orgId, membership_id: memberId, permission: "buyer.purchase", decision: "inherit" }
      await POST(req, res)
      expect(mockService.personalSetPersonalOverride).toHaveBeenCalledWith(token, orgId, memberId, "buyer.purchase", null)
    })

    it("forwards deny override", async () => {
      req.body = { action: "set_override", organization_id: orgId, membership_id: memberId, permission: "buyer.purchase", decision: "deny" }
      await POST(req, res)
      expect(mockService.personalSetPersonalOverride).toHaveBeenCalledWith(token, orgId, memberId, "buyer.purchase", "deny")
    })

    it("denies when CSRF validation fails", async () => {
      ;(csrf as jest.Mock).mockResolvedValue(false)
      req.body = { action: "create_group", organization_id: orgId, name: "Satis" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
      expect(mockService.personalCreatePermissionGroup).not.toHaveBeenCalled()
    })

    it("rejects injected authority fields via strict schema", async () => {
      req.body = { action: "create_group", organization_id: orgId, name: "Satis", role: "owner" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
    })
  })
})
