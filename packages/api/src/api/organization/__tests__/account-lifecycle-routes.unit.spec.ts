import { POST as personalPOST } from "../../personal/account-deletion/route"
import { GET as staffGET, POST as staffPOST } from "../../platform/staff-grants/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

/** DR-04 (#780) route contracts: shape + delegation only; task gates and
 * retention assessment live in the service. */
describe("DR-04 account lifecycle route contracts (mock-only)", () => {
  let service: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service = {
      personalSuspendAccount: jest.fn().mockResolvedValue({ person_id: "daprs_t", disabled: true, epoch: 1 }),
      personalReactivateAccount: jest.fn().mockResolvedValue({ person_id: "daprs_t", disabled: false }),
      personalProcessAccountDeletion: jest.fn().mockResolvedValue({ id: "r1", state: "blocked_retention" }),
      personalListAccountDeletions: jest.fn().mockResolvedValue([{ id: "r1", state: "requested" }]),
      personalRequestAccountDeletion: jest.fn().mockResolvedValue({ id: "r1", state: "requested" }),
      personalCancelAccountDeletion: jest.fn().mockResolvedValue({ id: "r1", state: "cancelled" }),
    }
    ;(access as jest.Mock).mockReturnValue(service)
    req = { query: {}, body: {}, headers: {} }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  it("staff POST suspend_account delegates and returns result", async () => {
    req.body = { action: "suspend_account", person_id: "daprs_target", reason: "Kötüye kullanım" }
    await staffPOST(req, res)
    expect(service.personalSuspendAccount).toHaveBeenCalledWith("synthetic-token", { person_id: "daprs_target", reason: "Kötüye kullanım" })
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ disabled: true }) }))
  })

  it("staff POST process_deletion delegates by request id", async () => {
    req.body = { action: "process_deletion", request_id: "dapdel_1" }
    await staffPOST(req, res)
    expect(service.personalProcessAccountDeletion).toHaveBeenCalledWith("synthetic-token", { request_id: "dapdel_1" })
  })

  it("staff GET ?view=deletions lists requests for the suspend task holder", async () => {
    req.query = { view: "deletions" }
    await staffGET(req, res)
    expect(service.personalListAccountDeletions).toHaveBeenCalledWith("synthetic-token")
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ deletions: expect.any(Array) }))
  })

  it("staff POST denies (403) when the service refuses (no task grant)", async () => {
    service.personalSuspendAccount.mockResolvedValue(null)
    req.body = { action: "suspend_account", person_id: "daprs_target", reason: "x" }
    await staffPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("personal POST request_deletion delegates self-service request", async () => {
    req.body = { action: "request_deletion" }
    await personalPOST(req, res)
    expect(service.personalRequestAccountDeletion).toHaveBeenCalledWith("synthetic-token", { reason: undefined })
    expect(res.status).toHaveBeenCalledWith(201)
  })

  it("personal POST rejects unknown actions at the edge", async () => {
    req.body = { action: "delete_now" }
    await personalPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalRequestAccountDeletion).not.toHaveBeenCalled()
  })

  it("personal POST requires CSRF before any service call", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    req.body = { action: "request_deletion" }
    await personalPOST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalRequestAccountDeletion).not.toHaveBeenCalled()
  })
})
