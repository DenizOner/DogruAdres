import { POST } from "../../personal/email-change/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** DR-05 (#780) route contract: shape + delegation only; token/hash and
 * collision semantics live in the service. */
describe("DR-05 email-change route contract (mock-only)", () => {
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalRequestEmailChange: jest.fn().mockResolvedValue({ id: "c1", state: "pending" }),
      personalApplyEmailChange: jest.fn().mockResolvedValue({ id: "c1", state: "applied" }),
      personalCancelEmailChange: jest.fn().mockResolvedValue({ id: "c1", state: "cancelled" }),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: {}, body: {}, headers: {}, scope: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("request delegates and returns 201 pending (no token in response)", async () => {
    req.body = { action: "request", new_email: "Yeni@Example.com" }
    await POST(req, res)
    expect(service.personalRequestEmailChange).toHaveBeenCalledWith("synthetic-token", { new_email: "Yeni@Example.com" }, {}, req.scope)
    expect(res.status).toHaveBeenCalledWith(201)
    const body = (res.json as jest.Mock).mock.calls.at(-1)[0]
    expect(JSON.stringify(body)).not.toContain("verify_token")
  })

  it("apply delegates change_id + token + verified_email", async () => {
    req.body = { action: "apply", change_id: "c1", verify_token: "tok", verified_email: "yeni@example.com" }
    await POST(req, res)
    expect(service.personalApplyEmailChange).toHaveBeenCalledWith("synthetic-token", { change_id: "c1", verify_token: "tok", verified_email: "yeni@example.com" }, {}, req.scope)
  })

  it("denies (403) when the service refuses (collision/expired)", async () => {
    service.personalRequestEmailChange.mockResolvedValue(null)
    req.body = { action: "request", new_email: "taken@example.com" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("rejects malformed bodies at the edge", async () => {
    req.body = { action: "apply", change_id: "c1" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalApplyEmailChange).not.toHaveBeenCalled()
  })

  it("requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "request", new_email: "x@example.com" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalRequestEmailChange).not.toHaveBeenCalled()
  })
})
