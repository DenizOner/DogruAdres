import { GET, POST } from "../../personal/appearance/route"
import { MedusaError } from "@medusajs/framework/utils"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** KM-20 (#780) route contract: GET returns canonical prefs; POST forwards
 * only the supplied partial fields to the atomic Person-scoped upsert. */
describe("KM-20 appearance route contract (mock-only)", () => {
  const current = { ui_locale: "tr", display_currency: "TRY", navigation_country: "TR", theme_mode: "system" }
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalAppearance: jest.fn().mockResolvedValue({ ...current }),
      personalSaveAppearance: jest.fn().mockImplementation(async (_t: string, input: any) => ({ ...current, ...input })),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: {}, body: {}, headers: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("GET returns canonical preferences for the session person", async () => {
    await GET(req, res)
    expect(service.personalAppearance).toHaveBeenCalledWith("synthetic-token")
    expect(res.json).toHaveBeenCalledWith({ preferences: current })
  })

  it("GET denies (403) without a session", async () => {
    service.personalAppearance.mockResolvedValue(null)
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("POST forwards only supplied fields and returns the canonical merged result", async () => {
    req.body = { ui_locale: "ar", theme_mode: "dark" }
    await POST(req, res)
    expect(service.personalSaveAppearance).toHaveBeenCalledWith("synthetic-token", { ui_locale: "ar", theme_mode: "dark" })
    expect(service.personalAppearance).not.toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ preferences: expect.objectContaining({ ui_locale: "ar", theme_mode: "dark", display_currency: "TRY" }) }))
  })

  it("POST rejects unknown preference values at the edge", async () => {
    req.body = { ui_locale: "xx" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalSaveAppearance).not.toHaveBeenCalled()
  })

  it("POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { theme_mode: "dark" }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalSaveAppearance).not.toHaveBeenCalled()
  })

  it("GET is no-store and returns 503 when the appearance feature is disabled", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    await GET(req, res)
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    expect(res.status).toHaveBeenCalledWith(503)
    expect(service.personalAppearance).not.toHaveBeenCalled()
  })

  it.each([
    [new IdentityAccessDenied(), 403],
    [new MedusaError(MedusaError.Types.FORBIDDEN, "forbidden"), 403],
    [new MedusaError(MedusaError.Types.UNAUTHORIZED, "unauthorized"), 403],
    [new MedusaError(MedusaError.Types.NOT_FOUND, "missing"), 404],
    [new MedusaError(MedusaError.Types.INVALID_DATA, "invalid"), 400],
    [new Error("database unavailable"), 503],
  ])("GET maps service error %s to HTTP %i without exposing internals", async (error, status) => {
    service.personalAppearance.mockRejectedValue(error)
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(status)
    const payload = res.json.mock.calls[res.json.mock.calls.length - 1]?.[0]
    expect(payload).toEqual({ message: status === 400 ? "Invalid input" : status === 404 ? "Not found" : status === 503 ? "Unavailable" : "Access denied" })
    expect(JSON.stringify(payload)).not.toContain("database unavailable")
  })

  it("POST is no-store, short-circuits disabled feature before CSRF and service access", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    req.body = { theme_mode: "dark" }
    await POST(req, res)
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    expect(res.status).toHaveBeenCalledWith(403)
    expect(csrf).not.toHaveBeenCalled()
    expect(access).not.toHaveBeenCalled()
  })

  it("POST denies when the save operation has no live session", async () => {
    service.personalSaveAppearance.mockResolvedValue(null)
    req.body = { theme_mode: "dark" }
    await POST(req, res)
    expect(service.personalSaveAppearance).toHaveBeenCalledWith("synthetic-token", { theme_mode: "dark" })
    expect(service.personalAppearance).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("POST maps persistence errors to safe unavailable response", async () => {
    service.personalSaveAppearance.mockRejectedValue(new Error("database unavailable"))
    req.body = { theme_mode: "dark" }
    await POST(req, res)
    expect(service.personalSaveAppearance).toHaveBeenCalledWith("synthetic-token", { theme_mode: "dark" })
    expect(service.personalAppearance).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenLastCalledWith({ message: "Unavailable" })
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("database unavailable")
  })

  it("POST rejects a failed persistence result without claiming success", async () => {
    service.personalSaveAppearance.mockResolvedValue(null)
    req.body = { ui_locale: "en" }
    await POST(req, res)
    expect(service.personalSaveAppearance).toHaveBeenCalledWith("synthetic-token", { ui_locale: "en" })
    expect(res.status).toHaveBeenCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({ message: "Access denied" })
  })
})
