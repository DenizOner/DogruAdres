import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { MedusaError } from "@medusajs/framework/utils"
import { GET, POST } from "../memberships/route"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))

describe("organization memberships route — HTTP contract (moved from /personal/memberships)", () => {
  const token = "da_test_session_token_12345678901234567890123"
  const orgId = "daorg_01M0TESTORGANIZATION123456"
  const memberId = "daomem_01M0TESTMEMBERSHIP12345"

  let mockService: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)

    // GET now uses KM directory paging: personalMembershipsPage returns a
    // page object and the route re-projects each membership row.
    mockService = {
      personalMembershipsPage: jest.fn().mockResolvedValue({
        memberships: [
          { id: "daomem_owner", person_id: "daprs_owner", role: "owner", status: "active", protected_owner: true },
          { id: memberId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false },
        ],
        total: 2, limit: 50, offset: 0, has_more: false,
      }),
      personalMemberships: jest.fn(),
      personalEmployeeList: jest.fn(),
      personalSetMembershipAlias: jest.fn(),
      personalRevokeMembership: jest.fn().mockResolvedValue({ id: memberId, status: "revoked" }),
      personalChangeMembershipRole: jest.fn().mockResolvedValue({ id: memberId, role: "member", status: "active" }),
      personalManageProtectedOwner: jest.fn().mockResolvedValue({ id: memberId, role: "owner", status: "active", protected_owner: true }),
    }
    ;(access as jest.Mock).mockReturnValue(mockService)

    req = {
      headers: { host: "127.0.0.1:19102", cookie: `da_session=${token}`, "x-csrf-token": "valid-csrf-token" },
      query: {},
      body: {},
      scope: { resolve: jest.fn(() => mockService) },
    }
    res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    }
  })

  describe("GET /organization/memberships", () => {
    it("returns membership list for active Organization member with no-store cache header", async () => {
      req.query = { organization: orgId }
      await GET(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
      expect(mockService.personalMembershipsPage).toHaveBeenCalledWith(token, orgId, {
        limit: 50, offset: 0, q: undefined, status: "active", role: undefined,
      })
      const projected = { display_name: null, mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null }
      expect(res.json).toHaveBeenCalledWith({
        memberships: [
          { id: "daomem_owner", person_id: "daprs_owner", role: "owner", status: "active", protected_owner: true, ...projected },
          { id: memberId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false, ...projected },
        ],
        total: 2, limit: 50, offset: 0, has_more: false,
      })
    })

    it("strips implicit ORM relations and private fields from serialized output", async () => {
      req.query = { organization: orgId }
      mockService.personalMembershipsPage.mockResolvedValueOnce({
        memberships: [{
          id: memberId, person_id: "p", role: "member", status: "active", protected_owner: false,
          person: { id: "p", email: "private@example.invalid" }, secret: "must-not-serialize",
        }],
        total: 1, limit: 50, offset: 0, has_more: false,
      })
      await GET(req, res)
      expect(res.json).toHaveBeenCalledWith({
        memberships: [{
          id: memberId, person_id: "p", role: "member", status: "active", protected_owner: false,
          display_name: null, mobile_phone: null, invitation_email: null, current_verified_email: null,
          contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null,
        }],
        total: 1, limit: 50, offset: 0, has_more: false,
      })
    })

    it("returns 400 for malformed organization ID prefix", async () => {
      req.query = { organization: "not_daorg_prefix" }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalMembershipsPage).not.toHaveBeenCalled()
    })

    it("returns 400 when extra query parameters are supplied", async () => {
      req.query = { organization: orgId, extra: "param" }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
    })

    it("returns 503 when service feature flag is disabled", async () => {
      ;(enabled as jest.Mock).mockReturnValue(false)
      req.query = { organization: orgId }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(503)
      expect(res.json).toHaveBeenCalledWith({ message: "Unavailable" })
    })
  })

  describe("POST /organization/memberships", () => {
    it("revokes membership when no role or action is supplied", async () => {
      req.body = { organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(mockService.personalRevokeMembership).toHaveBeenCalledWith(token, orgId, memberId)
      expect(res.json).toHaveBeenCalledWith({ membership: { id: memberId, status: "revoked" } })
    })

    it("revokes membership when action='revoke' is explicit", async () => {
      req.body = { action: "revoke", organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(mockService.personalRevokeMembership).toHaveBeenCalledWith(token, orgId, memberId)
    })

    it("reduces legacy admin to member role when role='member' is supplied", async () => {
      req.body = { organization_id: orgId, membership_id: memberId, role: "member" }
      await POST(req, res)
      expect(mockService.personalChangeMembershipRole).toHaveBeenCalledWith(token, orgId, memberId, "member")
      expect(res.json).toHaveBeenCalledWith({ membership: { id: memberId, role: "member", status: "active" } })
    })

    it("promotes to protected Owner via explicit action='protected_owner'", async () => {
      req.body = { action: "protected_owner", organization_id: orgId, membership_id: memberId, role: "owner" }
      await POST(req, res)
      expect(mockService.personalManageProtectedOwner).toHaveBeenCalledWith(token, orgId, memberId, "owner")
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })

    it("rejects new admin assignments — only 'member' role allowed in role action", async () => {
      req.body = { organization_id: orgId, membership_id: memberId, role: "admin" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })

    it("denies all mutations when CSRF validation fails", async () => {
      ;(csrf as jest.Mock).mockResolvedValue(false)
      req.body = { organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
      expect(res.json).toHaveBeenCalledWith({ message: "Access denied" })
      expect(mockService.personalRevokeMembership).not.toHaveBeenCalled()
    })

    it("rejects injected actor fields via strict schema", async () => {
      req.body = { organization_id: orgId, membership_id: memberId, actor_person_id: "injected" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
    })

    it("denies when service is disabled regardless of CSRF state", async () => {
      ;(enabled as jest.Mock).mockReturnValue(false)
      req.body = { organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
    })

    it("maps MedusaError FORBIDDEN from service to 403 Access denied — not 503", async () => {
      // personalChangeMembershipRole throws MedusaError.Types.FORBIDDEN when the
      // caller is not an Owner with membership.manage permission. The route must
      // return 403 {message:'Access denied'}, not 503, so non-disclosure is maintained.
      mockService.personalChangeMembershipRole.mockRejectedValueOnce(
        new MedusaError(MedusaError.Types.FORBIDDEN, "Access denied")
      )
      req.body = { organization_id: orgId, membership_id: memberId, role: "member" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
      expect(res.json).toHaveBeenCalledWith({ message: "Access denied" })
    })

    it("maps MedusaError NOT_FOUND from service to 404 Not found — not 503", async () => {
      mockService.personalChangeMembershipRole.mockRejectedValueOnce(
        new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
      )
      req.body = { organization_id: orgId, membership_id: memberId, role: "member" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(404)
      expect(res.json).toHaveBeenCalledWith({ message: "Not found" })
    })

    it("maps MedusaError INVALID_DATA from service to 400 Invalid input — not 503", async () => {
      mockService.personalChangeMembershipRole.mockRejectedValueOnce(
        new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid role")
      )
      req.body = { organization_id: orgId, membership_id: memberId, role: "member" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
    })

    it("maps unexpected service error to 503 Unavailable — not 403", async () => {
      mockService.personalRevokeMembership.mockRejectedValueOnce(new Error("DB connection lost"))
      req.body = { organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(503)
      expect(res.json).toHaveBeenCalledWith({ message: "Unavailable" })
    })

    it("sets company alias via explicit action='alias' (#778 Slice 1)", async () => {
      mockService.personalSetMembershipAlias = jest.fn().mockResolvedValue({ id: memberId, company_alias: "Usta Ali" })
      req.body = { action: "alias", organization_id: orgId, membership_id: memberId, company_alias: "Usta Ali" }
      await POST(req, res)
      expect(mockService.personalSetMembershipAlias).toHaveBeenCalledWith(token, orgId, memberId, "Usta Ali")
      expect(res.json).toHaveBeenCalledWith({ membership: { id: memberId, company_alias: "Usta Ali" } })
    })

    it("clears company alias with null", async () => {
      mockService.personalSetMembershipAlias = jest.fn().mockResolvedValue({ id: memberId, company_alias: null })
      req.body = { action: "alias", organization_id: orgId, membership_id: memberId, company_alias: null }
      await POST(req, res)
      expect(mockService.personalSetMembershipAlias).toHaveBeenCalledWith(token, orgId, memberId, null)
    })

    it("rejects alias action with injected authority fields", async () => {
      mockService.personalSetMembershipAlias = jest.fn()
      req.body = { action: "alias", organization_id: orgId, membership_id: memberId, company_alias: "X", role: "owner" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalSetMembershipAlias).not.toHaveBeenCalled()
    })
  })

  describe("GET employees mode (#778 Slice 1)", () => {
    const emp = {
      membership_id: memberId, person_id: "daprs_member", role: "member", status: "active",
      protected_owner: false, display_name: "Ali Yilmaz", mobile_phone: "+905551112233",
      company_alias: "Usta Ali", invitation_email: "ali@invite.example", actor_type: "user", actor_id: "usr_1",
    }

    beforeEach(() => {
      mockService.personalEmployeeList = jest.fn().mockResolvedValue({ employees: [emp], has_more: false, next_cursor: null })
      req.scope = { resolve: jest.fn(() => ({ graph: jest.fn().mockResolvedValue({ data: [{ id: "usr_1", email: "ali@current.example" }] }) })) }
    })

    it("returns enriched employees with pagination envelope", async () => {
      req.query = { organization: orgId, mode: "employees", limit: "30" }
      await GET(req, res)
      expect(mockService.personalEmployeeList).toHaveBeenCalledWith(token, orgId, { search: null, cursor: null, limit: 30, includeRevoked: false })
      expect(res.json).toHaveBeenCalledWith({ employees: [emp], has_more: false, next_cursor: null })
    })

    it("passes search/cursor/include_revoked through", async () => {
      req.query = { organization: orgId, mode: "employees", search: "usta", cursor: memberId, include_revoked: "true", limit: "10" }
      await GET(req, res)
      expect(mockService.personalEmployeeList).toHaveBeenCalledWith(token, orgId, { search: "usta", cursor: memberId, limit: 10, includeRevoked: true })
    })

    it("resolves current emails only on explicit emails=current", async () => {
      req.query = { organization: orgId, mode: "employees", emails: "current" }
      await GET(req, res)
      const body = (res.json as jest.Mock).mock.calls[0][0]
      expect(body.employees[0].current_email).toBe("ali@current.example")
      expect(body.employees[0].current_email_source).toBe("registered_actor")
      expect(body.employees[0].invitation_email).toBe("ali@invite.example")
    })

    it("keeps current_email null when actor cannot be resolved", async () => {
      req.scope = { resolve: jest.fn(() => ({ graph: jest.fn().mockResolvedValue({ data: [] }) })) }
      req.query = { organization: orgId, mode: "employees", emails: "current" }
      await GET(req, res)
      const body = (res.json as jest.Mock).mock.calls[0][0]
      expect(body.employees[0].current_email).toBeNull()
      expect(body.employees[0].current_email_source).toBeNull()
    })

    it.each([
      [{ organization: orgId, mode: "employees", limit: "0" }],
      [{ organization: orgId, mode: "employees", limit: "101" }],
      [{ organization: orgId, mode: "employees", limit: "abc" }],
      [{ organization: orgId, mode: "employees", cursor: "bad cursor!" }],
      [{ organization: orgId, mode: "employees", search: "x".repeat(121) }],
      [{ organization: orgId, mode: "employees", include_revoked: "yes" }],
      [{ organization: orgId, mode: "employees", emails: "verified" }],
      [{ organization: orgId, mode: "employees", unknown: "1" }],
      [{ organization: orgId, mode: "other" }],
      [{ organization: orgId, search: "ali" }],
    ])("rejects invalid employees query %j with 400", async (query) => {
      req.query = query
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalEmployeeList).not.toHaveBeenCalled()
    })
  })
})
