import { GET, POST } from "../owner-removals/route"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

const ORG = "daorg_01M0TESTORGANIZATION123456"
const MEM = "daomem_01M0TESTMEMBERSHIP12345"
const REM = "daorem_01M0TESTREMOVAL123456"

describe("owner-removals route (DR-01 FND-07)", () => {
  let res: any
  let service: any
  const makeRes = () => {
    const r: any = {}
    r.setHeader = jest.fn()
    r.status = jest.fn(() => r)
    r.json = jest.fn(() => r)
    return r
  }

  beforeEach(() => {
    jest.clearAllMocks()
    res = makeRes()
    service = {
      personalListOwnerRemovals: jest.fn(),
      personalInitiateOwnerRemoval: jest.fn(),
      personalObjectOwnerRemoval: jest.fn(),
      personalExecuteOwnerRemoval: jest.fn(),
      personalRequestOwnerRemovalReview: jest.fn(),
      personalDecideOwnerRemovalReview: jest.fn(),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("synthetic-token")
  })

  it("GET lists removals for the organization; 403 when scope denies", async () => {
    service.personalListOwnerRemovals.mockResolvedValue([
      { id: REM, state: "pending_objection", target_person_id: "daprs_t" },
    ])
    await GET({ headers: {}, query: { organization: ORG } } as never, res)
    expect(service.personalListOwnerRemovals).toHaveBeenCalledWith("synthetic-token", ORG)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ removals: [expect.objectContaining({ id: REM })] }))

    res = makeRes()
    service.personalListOwnerRemovals.mockResolvedValue(null)
    await GET({ headers: {}, query: { organization: ORG } } as never, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("POST initiate delegates with organization/membership/reason and returns 201", async () => {
    service.personalInitiateOwnerRemoval.mockResolvedValue({ id: REM, state: "pending_objection" })
    await POST({ headers: {}, body: { action: "initiate", organization_id: ORG, membership_id: MEM, reason: "güven kaybı" } } as never, res)
    expect(service.personalInitiateOwnerRemoval).toHaveBeenCalledWith("synthetic-token", {
      organization_id: ORG, membership_id: MEM, reason: "güven kaybı",
    })
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("POST object/execute/review delegate; invalid body and CSRF fail closed", async () => {
    service.personalObjectOwnerRemoval.mockResolvedValue({ state: "objected" })
    await POST({ headers: {}, body: { action: "object", removal_id: REM } } as never, res)
    expect(service.personalObjectOwnerRemoval).toHaveBeenCalledWith("synthetic-token", { removal_id: REM })

    res = makeRes()
    service.personalExecuteOwnerRemoval.mockResolvedValue({ state: "executed" })
    await POST({ headers: {}, body: { action: "execute", removal_id: REM } } as never, res)
    expect(service.personalExecuteOwnerRemoval).toHaveBeenCalledWith("synthetic-token", { removal_id: REM })

    res = makeRes()
    service.personalRequestOwnerRemovalReview.mockResolvedValue({ state: "review_requested" })
    await POST({ headers: {}, body: { action: "request_review", removal_id: REM, reason: "haksız" } } as never, res)
    expect(service.personalRequestOwnerRemovalReview).toHaveBeenCalledWith("synthetic-token", { removal_id: REM, reason: "haksız" })

    res = makeRes()
    await POST({ headers: {}, body: { action: "nope", removal_id: REM } } as never, res)
    expect(res.status).toHaveBeenCalledWith(400)

    res = makeRes()
    ;(csrf as jest.Mock).mockResolvedValue(false)
    await POST({ headers: {}, body: { action: "object", removal_id: REM } } as never, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalObjectOwnerRemoval).toHaveBeenCalledTimes(1)
  })

  it("POST decide_review requires outcome upheld|reversed and delegates", async () => {
    service.personalDecideOwnerRemovalReview.mockResolvedValue({ state: "review_reversed" })
    await POST({ headers: {}, body: { action: "decide_review", removal_id: REM, outcome: "reversed", reason: "kanıt yetersiz" } } as never, res)
    expect(service.personalDecideOwnerRemovalReview).toHaveBeenCalledWith("synthetic-token", {
      removal_id: REM, outcome: "reversed", reason: "kanıt yetersiz",
    })
    res = makeRes()
    await POST({ headers: {}, body: { action: "decide_review", removal_id: REM, outcome: "maybe" } } as never, res)
    expect(res.status).toHaveBeenCalledWith(400)
  })
})
