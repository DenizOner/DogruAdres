import { GET, POST } from "../jobs/[id]/route"
import { access, enabled, sessionToken } from "../../../infrastructure/http/security"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import { JobBoardError } from "../../../modules/dogruadres-job-board/service"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))
jest.mock("../../../modules/dogruadres-access/authorization/actor-email", () => ({
  verifiedEmailForActorContext: jest.fn(),
}))

const token = "candidate-session-token"
const person = "daprs_candidate"
const listing = "dajob_listing"
const session = {
  person_id: person,
  actor_type: "user",
  actor_id: "usr_candidate",
  auth_identity_id: "auth_candidate",
}
const moduleService = {
  fullListing: jest.fn(),
}
const accessService = {
  personalSession: jest.fn(),
}
const request = (id = listing, query: unknown = {}) => ({
  params: { id },
  query,
  headers: {},
  scope: { resolve: jest.fn(() => moduleService) },
}) as any
const response = () => {
  const res: any = {}
  res.setHeader = jest.fn().mockReturnValue(res)
  res.status = jest.fn().mockReturnValue(res)
  res.json = jest.fn().mockReturnValue(res)
  return res
}

describe("Personal Job Board full-detail disclosure route", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    ;(access as jest.Mock).mockReturnValue(accessService)
    accessService.personalSession.mockResolvedValue(session)
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    moduleService.fullListing.mockResolvedValue({ id: listing, description: "Private full description" })
  })

  it("fails closed when Job Board is disabled", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    const res = response()
    await GET(request(), res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(accessService.personalSession).not.toHaveBeenCalled()
    expect(moduleService.fullListing).not.toHaveBeenCalled()
  })

  it("rejects malformed listing IDs and extra query fields before reading a session", async () => {
    const invalidId = response()
    await GET(request("invalid"), invalidId)
    expect(invalidId.status).toHaveBeenCalledWith(400)

    const extraQuery = response()
    await GET(request(listing, { email: "private@example.invalid" }), extraQuery)
    expect(extraQuery.status).toHaveBeenCalledWith(400)
    expect(accessService.personalSession).not.toHaveBeenCalled()
  })

  it("requires a current personal session and verified email", async () => {
    accessService.personalSession.mockResolvedValueOnce(null)
    const missingSession = response()
    await GET(request(), missingSession)
    expect(missingSession.status).toHaveBeenCalledWith(403)
    expect(verifiedEmailForActorContext).not.toHaveBeenCalled()

    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValueOnce(false)
    const unverified = response()
    await GET(request(), unverified)
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.any(Object), {
      actor_type: session.actor_type,
      actor_id: session.actor_id,
      auth_identity_id: session.auth_identity_id,
      auth_provider: "emailpass",
      user_metadata: {},
    })
    expect(unverified.status).toHaveBeenCalledWith(403)
    expect(moduleService.fullListing).not.toHaveBeenCalled()
  })

  it("returns full listing content only after the verified-email session gate", async () => {
    const res = response()
    await GET(request(), res)
    expect(moduleService.fullListing).toHaveBeenCalledWith(person, listing)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      listing: { id: listing, description: "Private full description" },
      access_level: "full",
    })
  })

  it.each([
    ["ACCESS_DENIED", 403],
    ["REAL_PERSON_IDENTITY_REQUIRED", 403],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["PROFILE_INCOMPLETE", 409],
    ["PHONE_REQUIRED", 409],
    ["INVALID_INPUT", 400],
    ["UNEXPECTED_DATABASE_FAILURE", 503],
  ])("maps service failure %s to HTTP %i", async (code, expectedStatus) => {
    moduleService.fullListing.mockRejectedValueOnce(new JobBoardError(code))
    const res = response()
    await GET(request(), res)
    expect(res.status).toHaveBeenCalledWith(expectedStatus)
  })

  it("returns a controlled 503 for unexpected identity-provider infrastructure errors", async () => {
    accessService.personalSession.mockRejectedValueOnce(new Error("identity session database unavailable"))
    const res = response()
    await GET(request(), res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(moduleService.fullListing).not.toHaveBeenCalled()
  })

  it("keeps the candidate application write route disabled independently of client input", async () => {
    const res = response()
    await POST({ body: { action: "apply", listing_id: listing } } as any, res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: "JOB_APPLICATION_RETENTION_POLICY_REQUIRED",
    }))
    expect(accessService.personalSession).not.toHaveBeenCalled()
    expect(moduleService.fullListing).not.toHaveBeenCalled()
  })
})
