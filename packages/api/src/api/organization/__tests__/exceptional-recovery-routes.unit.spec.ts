import { POST as personalPOST } from "../../personal/exceptional-recovery/route"
import { GET as staffGET, POST as staffPOST } from "../../platform/staff-grants/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** DR-03 (#780) route contracts: shape + delegation only; two-proof and
 * reviewer rules live in the service. */
describe("DR-03 exceptional-recovery route contracts (mock-only)", () => {
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalRequestExceptionalRecovery: jest.fn().mockResolvedValue({ id: "r1", state: "pending_proof" }),
      personalProveExceptionalRecovery: jest.fn().mockResolvedValue({ id: "r1", state: "pending_review" }),
      personalConsumeExceptionalRecovery: jest.fn().mockResolvedValue({ id: "r1", state: "consumed", native_password_reset_required: true }),
      personalCancelExceptionalRecovery: jest.fn().mockResolvedValue({ id: "r1", state: "cancelled" }),
      personalDecideExceptionalRecovery: jest.fn().mockResolvedValue({ id: "r1", state: "approved" }),
      personalListExceptionalRecoveries: jest.fn().mockResolvedValue([{ id: "r1", state: "pending_review" }]),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: {}, body: {}, headers: {}, scope: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("personal request delegates and returns 201 pending", async () => {
    req.body = { action: "request" }
    await personalPOST(req, res)
    expect(service.personalRequestExceptionalRecovery).toHaveBeenCalledWith("synthetic-token")
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("personal prove delegates fingerprint (never echoed back)", async () => {
    req.body = { action: "prove", request_id: "r1", secondary_proof_fingerprint: "fp-123" }
    await personalPOST(req, res)
    expect(service.personalProveExceptionalRecovery).toHaveBeenCalledWith("synthetic-token", { request_id: "r1", secondary_proof_fingerprint: "fp-123" })
    const body = (res.json as jest.Mock).mock.calls.at(-1)[0]
    expect(JSON.stringify(body)).not.toContain("fp-123")
  })

  it("staff decide delegates outcome+reason under organization.review gate", async () => {
    req.body = { action: "decide_exceptional_recovery", request_id: "r1", outcome: "approved", reason: "kanıtlar tam" }
    await staffPOST(req, res)
    expect(service.personalDecideExceptionalRecovery).toHaveBeenCalledWith("synthetic-token", { request_id: "r1", outcome: "approved", reason: "kanıtlar tam" })
  })

  it("staff GET ?view=recoveries lists the reviewer queue", async () => {
    req.query = { view: "recoveries" }
    await staffGET(req, res)
    expect(service.personalListExceptionalRecoveries).toHaveBeenCalledWith("synthetic-token")
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ recoveries: expect.any(Array) }))
  })

  it("staff decide denies (403) without the review grant", async () => {
    service.personalDecideExceptionalRecovery.mockResolvedValue(null)
    req.body = { action: "decide_exceptional_recovery", request_id: "r1", outcome: "rejected" }
    await staffPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("personal POST rejects malformed bodies at the edge", async () => {
    req.body = { action: "prove", request_id: "r1" }
    await personalPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalProveExceptionalRecovery).not.toHaveBeenCalled()
  })

  it("personal POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "request" }
    await personalPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalRequestExceptionalRecovery).not.toHaveBeenCalled()
  })
})
