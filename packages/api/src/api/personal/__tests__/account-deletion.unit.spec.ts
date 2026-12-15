import { GET, POST } from "../account-deletion/route"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

describe("account deletion route (FND-08)", () => {
  let res: any
  let service: any
  const makeRes = () => {
    const r: any = { headers: {} as Record<string, string> }
    r.setHeader = jest.fn((k: string, v: string) => { r.headers[k] = v })
    r.status = jest.fn(() => r)
    r.json = jest.fn(() => r)
    return r
  }

  beforeEach(() => {
    jest.clearAllMocks()
    res = makeRes()
    service = {
      personalListOwnAccountDeletions: jest.fn(),
      personalRequestAccountDeletion: jest.fn(),
      personalCancelAccountDeletion: jest.fn(),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("synthetic-token")
  })

  it("GET returns at most the caller's own deletions (401 when scope is null)", async () => {
    service.personalListOwnAccountDeletions.mockResolvedValue([
      { id: "dapdel_1", state: "requested", reason: "test", assessment: null, assessed_at: null, executed_at: null, version: 1, created_at: "2026-01-01T00:00:00Z" },
    ])
    await GET({ headers: {} } as never, res)
    expect(service.personalListOwnAccountDeletions).toHaveBeenCalledWith("synthetic-token")
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      deletions: [expect.objectContaining({ id: "dapdel_1", state: "requested" })],
    }))
    expect(res.status).not.toHaveBeenCalledWith(401)
  })

  it("GET denies anonymous/unscopeable callers with 401, never a list", async () => {
    service.personalListOwnAccountDeletions.mockResolvedValue(null)
    await GET({ headers: {} } as never, res)
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Access denied" })
  })

  it("POST still requires CSRF and delegates request/cancel unchanged", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    await POST({ headers: {}, body: { action: "request_deletion" } } as never, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalRequestAccountDeletion).not.toHaveBeenCalled()

    res = makeRes()
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service.personalRequestAccountDeletion.mockResolvedValue({ id: "dapdel_2", state: "requested" })
    await POST({ headers: {}, body: { action: "request_deletion", reason: "ayrılma" } } as never, res)
    expect(service.personalRequestAccountDeletion).toHaveBeenCalledWith("synthetic-token", { reason: "ayrılma" })
    expect(res.status).toHaveBeenCalledWith(201)
  })
})
