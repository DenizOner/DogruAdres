import { GET, POST } from "../staff-grants/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** KM-17/KM-16 (#780) route contract: shape validation + delegation only;
 * authorization (live staff grant, no-self-elevation, no ladder) lives in
 * the service. Denials map to 403 without leaking rows. */
describe("KM-17 staff-grants route contract (mock-only)", () => {
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalListStaffGrants: jest.fn().mockResolvedValue([{ id: "g1", task: "catalog.merge", status: "active" }]),
      personalAssignStaffGrant: jest.fn().mockResolvedValue({ id: "g2", person_id: "daprs_x", task: "catalog.merge", resource: "platform", expires_at: null, revoked_at: null }),
      personalRevokeStaffGrant: jest.fn().mockResolvedValue({ id: "g2", revoked: true }),
      personalListPersons: jest.fn().mockResolvedValue({ persons: [], total: 0, limit: 50, offset: 0, has_more: false }),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: {}, body: {}, headers: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("GET lists grants for an authorized manager", async () => {
    await GET(req, res)
    expect(service.personalListStaffGrants).toHaveBeenCalledWith("synthetic-token")
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ grants: expect.any(Array) }))
  })

  it("GET denies (403) when the caller lacks the management grant", async () => {
    service.personalListStaffGrants.mockResolvedValue(null)
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("GET ?view=persons delegates pagination to the task-scoped directory", async () => {
    req.query = { view: "persons", limit: "10", offset: "20", q: "Ali" }
    await GET(req, res)
    expect(service.personalListPersons).toHaveBeenCalledWith("synthetic-token", { limit: 10, offset: 20, q: "Ali" })
  })

  it("POST assign delegates and returns 201", async () => {
    req.body = { action: "assign", person_id: "daprs_targetperson", task: "catalog.merge", reason: "Katalog birleştirme görevi" }
    await POST(req, res)
    expect(service.personalAssignStaffGrant).toHaveBeenCalledWith("synthetic-token", expect.objectContaining({ person_id: "daprs_targetperson", task: "catalog.merge" }))
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("POST rejects unknown tasks at the edge", async () => {
    req.body = { action: "assign", person_id: "daprs_targetperson", task: "platform.fly", reason: "x" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalAssignStaffGrant).not.toHaveBeenCalled()
  })

  it("POST revoke delegates by grant id only", async () => {
    req.body = { action: "revoke", grant_id: "dastaff_1" }
    await POST(req, res)
    expect(service.personalRevokeStaffGrant).toHaveBeenCalledWith("synthetic-token", { grant_id: "dastaff_1", reason: undefined })
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ revoked: true }) }))
  })

  it("POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "revoke", grant_id: "dastaff_1" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalRevokeStaffGrant).not.toHaveBeenCalled()
  })
})
