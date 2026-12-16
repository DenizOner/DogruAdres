import { GET, POST } from "../../personal/appearance/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** KM-20 (#780) route contract: GET returns canonical prefs; POST merges
 * partial updates over current server values (never Org authority). */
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

  it("POST merges a partial update over current server values", async () => {
    req.body = { ui_locale: "ar", theme_mode: "dark" }
    await POST(req, res)
    expect(service.personalSaveAppearance).toHaveBeenCalledWith("synthetic-token", { ...current, ui_locale: "ar", theme_mode: "dark" })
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
})
