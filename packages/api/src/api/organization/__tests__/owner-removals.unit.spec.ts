import { GET, POST } from "../owner-removals/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** DR-01 (#780) route contract: shape validation + delegation only;
 * all process authorization lives in the service. */
describe("DR-01 owner-removals route contract (mock-only)", () => {
  const org = "daorg_testorg"
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalListOwnerRemovals: jest.fn().mockResolvedValue([{ id: "r1", state: "pending_objection" }]),
      personalInitiateOwnerRemoval: jest.fn().mockResolvedValue({ id: "r1", state: "pending_objection", seniority_days: 40 }),
      personalObjectOwnerRemoval: jest.fn().mockResolvedValue({ id: "r1", state: "objected" }),
      personalExecuteOwnerRemoval: jest.fn().mockResolvedValue({ id: "r1", state: "executed" }),
      personalRequestOwnerRemovalReview: jest.fn().mockResolvedValue({ id: "r1", state: "review_requested" }),
      personalDecideOwnerRemovalReview: jest.fn().mockResolvedValue({ id: "r1", outcome: "reversed", state: "review_reversed" }),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: { organization: org }, body: {}, headers: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("GET lists removals for an authorized Owner", async () => {
    await GET(req, res)
    expect(service.personalListOwnerRemovals).toHaveBeenCalledWith("synthetic-token", org)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ removals: expect.any(Array) }))
  })

  it("GET denies (403) when the service refuses", async () => {
    service.personalListOwnerRemovals.mockResolvedValue(null)
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("POST initiate delegates with membership_id only", async () => {
    req.body = { action: "initiate", organization_id: org, membership_id: "daomem_x", reason: "Süreç" }
    await POST(req, res)
    expect(service.personalInitiateOwnerRemoval).toHaveBeenCalledWith("synthetic-token", { organization_id: org, membership_id: "daomem_x", reason: "Süreç" })
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("POST decide_review delegates outcome", async () => {
    req.body = { action: "decide_review", removal_id: "r1", outcome: "reversed" }
    await POST(req, res)
    expect(service.personalDecideOwnerRemovalReview).toHaveBeenCalledWith("synthetic-token", { removal_id: "r1", outcome: "reversed", reason: undefined })
  })

  it("POST rejects unknown actions at the edge", async () => {
    req.body = { action: "demote_now", removal_id: "r1" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
  })

  it("POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "object", removal_id: "r1" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalObjectOwnerRemoval).not.toHaveBeenCalled()
  })
})
