import { GET, POST } from "../jobs/route"
import { JobBoardError } from "../../../modules/dogruadres-job-board/service"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security",()=>({
  access:jest.fn(),csrf:jest.fn(),enabled:jest.fn(),sessionToken:jest.fn(),
}))

const token="job-moderator-test-token"
const listing="dajob_listing"
const moduleService={
  moderationQueue:jest.fn(),
  moderateListing:jest.fn(),
}
const request=(query:unknown={},body:unknown={})=>({
  query,body,headers:{},scope:{resolve:jest.fn(()=>moduleService)},
}) as any
const response=()=>{
  const res:any={}
  res.setHeader=jest.fn().mockReturnValue(res)
  res.status=jest.fn().mockReturnValue(res)
  res.json=jest.fn().mockReturnValue(res)
  return res
}
const accessService={
  personalStaff:jest.fn(),
  personalSession:jest.fn(),
}

describe("Platform Job Board moderation API",()=>{
  beforeEach(()=>{
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    ;(access as jest.Mock).mockReturnValue(accessService)
    accessService.personalStaff.mockResolvedValue(null)
    accessService.personalSession.mockResolvedValue({
      person_id:"daprs_moderator",actor_type:"user",actor_id:"user_moderator",
    })
    moduleService.moderationQueue.mockResolvedValue([{id:listing,status:"pending_review"}])
    moduleService.moderateListing.mockResolvedValue({id:listing,status:"published",version:2})
  })

  it("denies the queue without the exact platform moderator task",async()=>{
    const res=response()
    await GET(request(),res)
    expect(accessService.personalStaff).toHaveBeenCalledWith(token,"job.moderate","platform")
    expect(moduleService.moderationQueue).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("returns the moderation queue only after the service confirms the exact task",async()=>{
    accessService.personalStaff.mockResolvedValue({person_id:"daprs_moderator"})
    const res=response()
    await GET(request(),res)
    expect(accessService.personalSession).toHaveBeenCalledWith(token)
    expect(moduleService.moderationQueue).toHaveBeenCalledWith(expect.objectContaining({
      personId:"daprs_moderator",role:"platform_staff",
    }))
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({listings:[{id:listing,status:"pending_review"}]})
  })

  it("requires CSRF before any moderation mutation",async()=>{
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const res=response()
    await POST(request(),res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(accessService.personalStaff).not.toHaveBeenCalled()
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
  })

  it("uses optimistic listing version and canonical actor for a decision",async()=>{
    accessService.personalStaff.mockResolvedValue({person_id:"daprs_moderator"})
    const res=response()
    await POST(request(),res)
    // A missing request body is rejected before actor/service access.
    expect(res.status).toHaveBeenCalledWith(400)
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
    const valid=response()
    await POST(request({},{
      action:"approve",listing_id:listing,expected_version:1,reason:null,
    }),valid)
    expect(moduleService.moderateListing).toHaveBeenCalledWith(
      expect.objectContaining({personId:"daprs_moderator",role:"platform_staff"}),
      listing,"approve",1,null,
    )
    expect(valid.status).toHaveBeenCalledWith(200)
  })

  it("fails closed when disabled and rejects query contamination", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    const disabledGet = response()
    await GET(request(), disabledGet)
    expect(disabledGet.status).toHaveBeenCalledWith(503)
    const disabledPost = response()
    await POST(request({}, {
      action: "approve", listing_id: listing, expected_version: 1,
    }), disabledPost)
    expect(disabledPost.status).toHaveBeenCalledWith(503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    const invalidGet = response()
    await GET(request({ unexpected: "1" }), invalidGet)
    expect(invalidGet.status).toHaveBeenCalledWith(400)

    const invalidPostQuery = response()
    await POST(request({ unexpected: "1" }, {
      action: "approve", listing_id: listing, expected_version: 1,
    }), invalidPostQuery)
    expect(invalidPostQuery.status).toHaveBeenCalledWith(400)
    expect(accessService.personalStaff).not.toHaveBeenCalled()
  })

  it("requires a current supported personal session after the moderator task", async () => {
    accessService.personalStaff.mockResolvedValue({ person_id: "daprs_moderator" })
    for (const session of [
      null,
      { person_id: "daprs_moderator", actor_type: "administrator", actor_id: "admin_1" },
      { person_id: "daprs_moderator", actor_type: "user", actor_id: "" },
      { actor_type: "user", actor_id: "user_1" },
    ]) {
      accessService.personalSession.mockResolvedValue(session)
      const res = response()
      await GET(request(), res)
      expect(res.status).toHaveBeenCalledWith(403)
    }
    expect(moduleService.moderationQueue).not.toHaveBeenCalled()
  })

  it("returns 503 when moderation queue infrastructure fails", async () => {
    accessService.personalStaff.mockResolvedValue({ person_id: "daprs_moderator" })
    moduleService.moderationQueue.mockRejectedValueOnce(new Error("database unavailable"))
    const res = response()
    await GET(request(), res)
    expect(res.status).toHaveBeenCalledWith(503)
  })

  it("handles CSRF exceptions and malformed moderation bodies before privilege lookup", async () => {
    accessService.personalStaff.mockResolvedValue({ person_id: "daprs_moderator" })
    ;(csrf as jest.Mock).mockRejectedValueOnce(new Error("CSRF secret missing"))
    const csrfFailure = response()
    await POST(request(), csrfFailure)
    expect(csrfFailure.status).toHaveBeenCalledWith(403)
    expect(accessService.personalStaff).not.toHaveBeenCalled()

    ;(csrf as jest.Mock).mockResolvedValue(true)
    for (const body of [
      { action: "approve", listing_id: "invalid", expected_version: 1 },
      { action: "approve", listing_id: listing, expected_version: 0 },
      { action: "approve", listing_id: listing, expected_version: 1, unexpected: true },
      { action: "reject", listing_id: listing, expected_version: 1, reason: "x".repeat(501) },
      { action: "remove", listing_id: listing, expected_version: 1, reason: "short" },
    ]) {
      const res = response()
      await POST(request({}, body), res)
      expect(res.status).toHaveBeenCalledWith(400)
    }
    expect(accessService.personalStaff).not.toHaveBeenCalled()
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
  })

  it.each([
    ["INVALID_INPUT", 400],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["ACCESS_DENIED", 403],
    ["REAL_PERSON_IDENTITY_REQUIRED", 503],
    ["UNEXPECTED_DATABASE_FAILURE", 503],
  ])("maps moderation service error %s to HTTP %i", async (code, expectedStatus) => {
    accessService.personalStaff.mockResolvedValue({ person_id: "daprs_moderator" })
    moduleService.moderateListing.mockRejectedValueOnce(new JobBoardError(code))
    const res = response()
    await POST(request({}, {
      action: "approve", listing_id: listing, expected_version: 1,
    }), res)
    expect(res.status).toHaveBeenCalledWith(expectedStatus)
  })

  it("passes the exact decision reason and optimistic version for reject, suspend and remove", async () => {
    accessService.personalStaff.mockResolvedValue({ person_id: "daprs_moderator" })
    for (const action of ["reject", "suspend", "remove"] as const) {
      const res = response()
      const reason = "Platform denetim kararı için gerekçe."
      await POST(request({}, {
        action, listing_id: listing, expected_version: 7, reason,
      }), res)
      expect(moduleService.moderateListing).toHaveBeenCalledWith(
        expect.objectContaining({ personId: "daprs_moderator", role: "platform_staff" }),
        listing, action, 7, reason,
      )
      expect(res.status).toHaveBeenCalledWith(200)
    }
  })

  it("returns a controlled 503 when moderator identity infrastructure throws", async () => {
    accessService.personalStaff.mockRejectedValueOnce(new Error("session service unavailable"))
    const res = response()
    await POST(request({}, {
      action: "approve", listing_id: listing, expected_version: 1,
    }), res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
  })

})
