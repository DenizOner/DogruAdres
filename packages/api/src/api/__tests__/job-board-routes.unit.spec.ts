/**
 * HTTP boundary contracts for DA-JOB.
 *
 * These tests exercise each route with the real Zod schemas and HTTP handlers;
 * only the Access decision and Job Board service boundary are mocked.
 */
import { access, csrf, enabled, sessionToken } from "../../infrastructure/http/security"
import { verifiedEmailForActorContext } from "../../modules/dogruadres-access/authorization/actor-email"
import { IdentityAccessDenied } from "../../modules/dogruadres-access/sessions/identity-session"
import { JobBoardError } from "../../modules/dogruadres-job-board/service"
import { GET as getOrganizationJobs, POST as postOrganizationJobs } from "../organization/jobs/route"
import { GET as getPersonalJobs } from "../personal/jobs/route"
import { GET as getPersonalJob, POST as postPersonalJob } from "../personal/jobs/[id]/route"
import { GET as getPersonalProfile, POST as postPersonalProfile } from "../personal/job-profile/route"
import { GET as getPlatformJobs, POST as postPlatformJobs } from "../platform/jobs/route"

jest.mock("../../infrastructure/http/security", () => ({
  access: jest.fn(), csrf: jest.fn(), enabled: jest.fn(), sessionToken: jest.fn(),
}))
jest.mock("../../modules/dogruadres-access/authorization/actor-email", () => ({
  verifiedEmailForActorContext: jest.fn(),
}))
jest.mock("../../modules/dogruadres-access/sessions/identity-session", () => ({
  IdentityAccessDenied: class IdentityAccessDenied extends Error {},
}))
jest.mock("../../modules/dogruadres-job-board", () => ({
  DOGRUADRES_JOB_BOARD_MODULE: "job-board",
}))
jest.mock("../../modules/dogruadres-job-board/service", () => ({
  __esModule: true,
  default: class JobBoardModuleService {},
  JobBoardError: class JobBoardError extends Error {
    code: string
    constructor(code: string) { super(code); this.code = code }
  },
}))

const ORG = "daorg_company"
const LISTING = "dajob_listing"
const APPLICATION = "dajapp_application"
const SESSION = {
  person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
  auth_identity_id: "auth_actor",
}
const DECISION = {
  organization_id: ORG, person_id: SESSION.person_id, actor_type: "user",
  actor_id: SESSION.actor_id, role: "owner",
}
const LISTING_INPUT = {
  title: "Parça Satış Uzmanı",
  summary: "B2B yedek parça satış ekibi.",
  description: "Müşteri taleplerini yönetir.",
  employment_type: "full_time",
  workplace_type: "hybrid",
  location: "İstanbul",
}
const PROFILE_INPUT = {
  summary: "Otomotiv satış deneyimi.",
  no_prior_experience: false,
  expected_version: 0,
  employment_history: [{
    employer_name: "Örnek Otomotiv", position_title: "Satış Danışmanı",
    start_date: "2023-01-01", end_date: "2024-01-01", description: "B2B satış",
  }],
}

function response() {
  const res: any = {}
  for (const method of ["setHeader", "status", "json"]) {
    res[method] = jest.fn().mockReturnValue(res)
  }
  return res
}
function request(service: any, overrides: Record<string, unknown> = {}) {
  return {
    query: {}, params: { id: LISTING }, body: undefined, headers: {},
    scope: { resolve: jest.fn(() => service) },
    ...overrides,
  } as any
}
function serviceDouble() {
  return {
    candidatePreviews: jest.fn().mockResolvedValue([]),
    fullListing: jest.fn().mockResolvedValue({ id: LISTING, title: "Uzman", description: "Ayrıntı" }),
    apply: jest.fn().mockResolvedValue({ id: APPLICATION, status: "submitted" }),
    candidateProfile: jest.fn().mockResolvedValue({ profile: null, employment_history: [] }),
    saveCandidateProfile: jest.fn().mockResolvedValue({ id: "dajcp_profile", version: 1, profile_completed: true }),
    organizationListings: jest.fn().mockResolvedValue([]),
    organizationApplications: jest.fn().mockResolvedValue([]),
    createListing: jest.fn().mockResolvedValue({ id: LISTING, status: "draft", version: 1 }),
    updateListing: jest.fn().mockResolvedValue({ id: LISTING, status: "draft", version: 2 }),
    submitListing: jest.fn().mockResolvedValue({ id: LISTING, status: "pending_review", version: 2 }),
    closeListing: jest.fn().mockResolvedValue({ id: LISTING, status: "closed", version: 2 }),
    updateApplicationStatus: jest.fn().mockResolvedValue({ id: APPLICATION, status: "reviewing", version: 2 }),
    moderationQueue: jest.fn().mockResolvedValue([]),
    moderateListing: jest.fn().mockResolvedValue({ id: LISTING, status: "published", version: 2 }),
  }
}
function configureAccess(options: {
  decision?: any
  session?: any
  staff?: any
} = {}) {
  const port = {
    personalSession: jest.fn().mockResolvedValue(options.session === undefined ? SESSION : options.session),
    personalStaff: jest.fn().mockResolvedValue(options.staff === undefined ? { allowed: true } : options.staff),
    personalAuthorizedJobDecision: jest.fn().mockResolvedValue(options.decision === undefined ? DECISION : options.decision),
  }
  ;(access as jest.Mock).mockReturnValue(port)
  return port
}
function configureDefaults() {
  ;(enabled as jest.Mock).mockReturnValue(true)
  ;(csrf as jest.Mock).mockResolvedValue(true)
  ;(sessionToken as jest.Mock).mockReturnValue("session-token")
  ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
  configureAccess()
}
function expectStatus(res: ReturnType<typeof response>, status: number) {
  expect(res.status).toHaveBeenCalledWith(status)
}

beforeEach(() => {
  jest.resetAllMocks()
  configureDefaults()
})

describe("Organization Job Board HTTP routes", () => {
  it("fails closed for disabled, malformed and incomplete listing/application queries", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await getOrganizationJobs(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: "not-an-org" } }), res)
    expectStatus(res, 400)

    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG, view: "applications" } }), res)
    expectStatus(res, 400)
    expect(svc.organizationApplications).not.toHaveBeenCalled()
  })

  it("returns only the granular listing and application capabilities granted to the Company member", async () => {
    const svc = serviceDouble(), port = configureAccess()
    let res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 200)
    expect(port.personalAuthorizedJobDecision).toHaveBeenNthCalledWith(1, "session-token", ORG, "job.listings.manage")
    expect(port.personalAuthorizedJobDecision).toHaveBeenNthCalledWith(2, "session-token", ORG, "job.applications.read")
    expect(port.personalAuthorizedJobDecision).toHaveBeenNthCalledWith(3, "session-token", ORG, "job.applications.manage")
    expect(res.json).toHaveBeenCalledWith({
      listings: [], can_manage_listings: true, can_read_applications: true, can_manage_applications: true,
    })
    expect(svc.organizationListings).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG }), ORG)
    expect(svc.organizationApplications).not.toHaveBeenCalled()

    // Read-only application reviewers can see the Organization's listing index
    // and applicant details but cannot change the application state.
    port.personalAuthorizedJobDecision.mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...DECISION, role: "member" })
      .mockResolvedValueOnce(null)
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 200)
    expect(res.json).toHaveBeenCalledWith({
      listings: [], can_manage_listings: false, can_read_applications: true, can_manage_applications: false,
    })

    // A manage-only grant is also sufficient to read the application queue.
    port.personalAuthorizedJobDecision.mockReset()
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(DECISION)
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG, view: "applications", listing_id: LISTING } }), res)
    expectStatus(res, 200)
    expect(res.json).toHaveBeenCalledWith({ applications: [], can_manage_applications: true })
    expect(svc.organizationApplications).toHaveBeenCalledWith(expect.objectContaining({ role: "owner" }), ORG, LISTING)

    // A listing-only member must not be told that they can read applications.
    port.personalAuthorizedJobDecision.mockReset()
      .mockResolvedValueOnce(DECISION)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 200)
    expect(res.json).toHaveBeenCalledWith({
      listings: [], can_manage_listings: true, can_read_applications: false, can_manage_applications: false,
    })

    // An application view requires either the read or manage capability.
    port.personalAuthorizedJobDecision.mockReset().mockResolvedValue(null)
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG, view: "applications", listing_id: LISTING } }), res)
    expectStatus(res, 403)
  })

  it("denies missing grants and maps typed, identity and unexpected service errors", async () => {
    const svc = serviceDouble()
    configureAccess({ decision: null })
    let res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 403)

    configureAccess()
    svc.organizationListings.mockRejectedValueOnce(new JobBoardError("NOT_FOUND"))
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 404)

    svc.organizationListings.mockRejectedValueOnce(new IdentityAccessDenied())
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 403)

    svc.organizationListings.mockRejectedValueOnce(new JobBoardError("UNRECOGNIZED_CODE"))
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 503)

    svc.organizationListings.mockRejectedValueOnce(new Error("database unavailable"))
    res = response()
    await getOrganizationJobs(request(svc, { query: { organization_id: ORG } }), res)
    expectStatus(res, 503)
  })

  it("dispatches each validated Organization mutation to its matching service method", async () => {
    const svc = serviceDouble()
    const actions = [
      ["create_listing", { organization_id: ORG, ...LISTING_INPUT }, "createListing"],
      ["update_listing", { organization_id: ORG, listing_id: LISTING, expected_version: 1, ...LISTING_INPUT }, "updateListing"],
      ["submit_listing", { organization_id: ORG, listing_id: LISTING, expected_version: 1 }, "submitListing"],
      ["close_listing", { organization_id: ORG, listing_id: LISTING, expected_version: 1 }, "closeListing"],
      ["update_application", { organization_id: ORG, application_id: APPLICATION, expected_version: 1, status: "reviewing" }, "updateApplicationStatus"],
    ] as const
    for (const [action, body, method] of actions) {
      const res = response()
      await postOrganizationJobs(request(svc, { body: { action, ...body } }), res)
      expectStatus(res, 200)
      expect((svc as any)[method]).toHaveBeenCalled()
    }
  })

  it("requires an enabled route, CSRF, strict body and the relevant exact permission", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing" } }), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(false)
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing" } }), res)
    expectStatus(res, 403)

    ;(csrf as jest.Mock).mockResolvedValue(true)
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT, unexpected: true } }), res)
    expectStatus(res, 400)

    configureAccess({ decision: null })
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 403)
  })

  it("maps typed write conflicts, invalid input and unexpected failures", async () => {
    const svc = serviceDouble()
    svc.createListing.mockRejectedValueOnce(new JobBoardError("INVALID_INPUT"))
    let res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 400)

    svc.createListing.mockRejectedValueOnce(new JobBoardError("PROFILE_INCOMPLETE"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 409)

    svc.createListing.mockRejectedValueOnce(new JobBoardError("REAL_PERSON_IDENTITY_REQUIRED"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 403)

    svc.createListing.mockRejectedValueOnce(new JobBoardError("CONFLICT"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 409)
    expect(svc.createListing).toHaveBeenCalledTimes(4)

    svc.createListing.mockRejectedValueOnce(new JobBoardError("PHONE_REQUIRED"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 409)

    svc.createListing.mockRejectedValueOnce(new JobBoardError("ACCESS_DENIED"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 403)

    svc.createListing.mockRejectedValueOnce(new Error("unexpected"))
    res = response()
    await postOrganizationJobs(request(svc, { body: { action: "create_listing", organization_id: ORG, ...LISTING_INPUT } }), res)
    expectStatus(res, 503)
  })
})

describe("Personal candidate Job Board routes", () => {
  it("gates previews by enabled state, strict query, personal session and verified email", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    res = response()
    await getPersonalJobs(request(svc, { query: { q: "x".repeat(121) } }), res)
    expectStatus(res, 400)

    configureAccess({ session: null })
    res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 401)

    configureAccess()
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(false)
    res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 403)

    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    res = response()
    await getPersonalJobs(request(svc, { query: { q: "Satış" } }), res)
    expectStatus(res, 200)
    expect(svc.candidatePreviews).toHaveBeenCalledWith(SESSION.person_id, "Satış")
  })

  it("returns previews safely and maps candidate access errors", async () => {
    const svc = serviceDouble()
    svc.candidatePreviews.mockResolvedValueOnce([{ id: LISTING, title: "Uzman" }])
    let res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 200)
    expect(res.json).toHaveBeenCalledWith({ listings: [{ id: LISTING, title: "Uzman" }], access_level: "preview" })

    svc.candidatePreviews.mockRejectedValueOnce(new JobBoardError("ACCESS_DENIED"))
    res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 403)

    svc.candidatePreviews.mockRejectedValueOnce(new Error("database unavailable"))
    res = response()
    await getPersonalJobs(request(svc), res)
    expectStatus(res, 503)
  })

  it("serves full listing details only after a verified email session and maps identity denial", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    res = response()
    await getPersonalJob(request(svc, { params: { id: "invalid" } }), res)
    expectStatus(res, 400)

    res = response()
    await getPersonalJob(request(svc, { query: { extra: "no" } }), res)
    expectStatus(res, 400)

    configureAccess({ session: null })
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 403)

    configureAccess()
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(false)
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 403)

    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 200)
    expect(svc.fullListing).toHaveBeenCalledWith(SESSION.person_id, LISTING)

    res = response()
    await getPersonalJob(request(svc, { query: null }), res)
    expectStatus(res, 200)

    svc.fullListing.mockRejectedValueOnce(new JobBoardError("REAL_PERSON_IDENTITY_REQUIRED"))
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 403)

    svc.fullListing.mockRejectedValueOnce(new JobBoardError("NOT_FOUND"))
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 404)

    for (const [code, expected] of [
      ["INVALID_INPUT", 400],
      ["CONFLICT", 409],
      ["PROFILE_INCOMPLETE", 409],
      ["PHONE_REQUIRED", 409],
      ["ACCESS_DENIED", 403],
    ] as const) {
      svc.fullListing.mockRejectedValueOnce(new JobBoardError(code))
      res = response()
      await getPersonalJob(request(svc), res)
      expectStatus(res, expected)
    }

    svc.fullListing.mockRejectedValueOnce(new JobBoardError("UNRECOGNIZED_CODE"))
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 503)

    svc.fullListing.mockRejectedValueOnce(new Error("unknown"))
    res = response()
    await getPersonalJob(request(svc), res)
    expectStatus(res, 503)
  })

  it("validates application writes, enforces identity gates and maps duplicate/profile/phone failures", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await postPersonalJob(request(svc, { body: {} }), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(false)
    await postPersonalJob(request(svc), res)
    expectStatus(res, 403)

    ;(csrf as jest.Mock).mockRejectedValueOnce(new Error("CSRF token inspection failed"))
    res = response()
    await postPersonalJob(request(svc, { body: {} }), res)
    expectStatus(res, 403)

    ;(csrf as jest.Mock).mockResolvedValue(true)
    res = response()
    await postPersonalJob(request(svc, { params: { id: "invalid" }, body: {} }), res)
    expectStatus(res, 400)

    res = response()
    await postPersonalJob(request(svc, { body: { not_allowed: true } }), res)
    expectStatus(res, 400)

    res = response()
    await postPersonalJob(request(svc, { query: { extra: "no" }, body: {} }), res)
    expectStatus(res, 400)

    configureAccess({ session: null })
    res = response()
    await postPersonalJob(request(svc, { body: {} }), res)
    expectStatus(res, 403)

    configureAccess()
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    res = response()
    await postPersonalJob(request(svc, { query: null }), res)
    expectStatus(res, 201)
    expect(svc.apply).toHaveBeenCalledWith(SESSION.person_id, expect.objectContaining({ personId: SESSION.person_id }), LISTING)

    for (const code of ["INVALID_INPUT", "NOT_FOUND", "REAL_PERSON_IDENTITY_REQUIRED", "PHONE_REQUIRED", "PROFILE_INCOMPLETE", "CONFLICT", "ACCESS_DENIED", "UNKNOWN"]) {
      svc.apply.mockRejectedValueOnce(code === "UNKNOWN" ? new Error("unknown") : new JobBoardError(code))
      res = response()
      await postPersonalJob(request(svc, { body: {} }), res)
      expect([400, 404, 403, 409, 503]).toContain(res.status.mock.calls[0][0])
    }

    svc.apply.mockRejectedValueOnce(new JobBoardError("UNRECOGNIZED_CODE"))
    res = response()
    await postPersonalJob(request(svc, { body: {} }), res)
    expectStatus(res, 503)
  })
})

describe("Personal candidate profile routes", () => {
  it("reads profiles only in an enabled, query-free, email-verified session", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await getPersonalProfile(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    res = response()
    await getPersonalProfile(request(svc, { query: { anything: "no" } }), res)
    expectStatus(res, 400)

    configureAccess({ session: null })
    res = response()
    await getPersonalProfile(request(svc), res)
    expectStatus(res, 403)

    configureAccess()
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(false)
    res = response()
    await getPersonalProfile(request(svc), res)
    expectStatus(res, 403)

    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    res = response()
    await getPersonalProfile(request(svc), res)
    expectStatus(res, 200)
    expect(svc.candidateProfile).toHaveBeenCalledWith(SESSION.person_id)

    res = response()
    await getPersonalProfile(request(svc, { query: null }), res)
    expectStatus(res, 200)
  })

  it("maps profile-read typed and unexpected service errors", async () => {
    const svc = serviceDouble()
    for (const [code, expected] of [["INVALID_INPUT", 400], ["CONFLICT", 409], ["PROFILE_INCOMPLETE", 409], ["ACCESS_DENIED", 403], ["UNKNOWN", 503]] as const) {
      svc.candidateProfile.mockRejectedValueOnce(code === "UNKNOWN" ? new Error("unknown") : new JobBoardError(code))
      const res = response()
      await getPersonalProfile(request(svc), res)
      expectStatus(res, expected)
    }

    svc.candidateProfile.mockRejectedValueOnce(new JobBoardError("UNRECOGNIZED_CODE"))
    const res = response()
    await getPersonalProfile(request(svc), res)
    expectStatus(res, 503)
  })

  it("validates profile writes and maps the session and service outcomes", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await postPersonalProfile(request(svc, { body: PROFILE_INPUT }), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(false)
    res = response()
    await postPersonalProfile(request(svc, { body: PROFILE_INPUT }), res)
    expectStatus(res, 403)

    ;(csrf as jest.Mock).mockResolvedValue(true)
    res = response()
    await postPersonalProfile(request(svc, { query: { x: "1" }, body: PROFILE_INPUT }), res)
    expectStatus(res, 400)

    res = response()
    await postPersonalProfile(request(svc, { body: { ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], start_date: "2026-2-31" }] } }), res)
    expectStatus(res, 400)

    configureAccess({ session: null })
    res = response()
    await postPersonalProfile(request(svc, { body: PROFILE_INPUT }), res)
    expectStatus(res, 403)

    configureAccess()
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    res = response()
    await postPersonalProfile(request(svc, { body: PROFILE_INPUT }), res)
    expectStatus(res, 200)
    expect(svc.saveCandidateProfile).toHaveBeenCalledWith(SESSION.person_id, expect.objectContaining({ personId: SESSION.person_id }), PROFILE_INPUT)

    res = response()
    await postPersonalProfile(request(svc, { query: null, body: PROFILE_INPUT }), res)
    expectStatus(res, 200)

    for (const [code, expected] of [["INVALID_INPUT", 400], ["CONFLICT", 409], ["PROFILE_INCOMPLETE", 409], ["ACCESS_DENIED", 403], ["UNKNOWN", 503]] as const) {
      svc.saveCandidateProfile.mockRejectedValueOnce(code === "UNKNOWN" ? new Error("unknown") : new JobBoardError(code))
      res = response()
      await postPersonalProfile(request(svc, { body: PROFILE_INPUT }), res)
      expectStatus(res, expected)
    }
  })
})

describe("Platform Job Board moderation routes", () => {
  it("reads the moderation queue only for a current staff grant", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await getPlatformJobs(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    res = response()
    await getPlatformJobs(request(svc, { query: { extra: "no" } }), res)
    expectStatus(res, 400)

    configureAccess({ staff: null })
    res = response()
    await getPlatformJobs(request(svc), res)
    expectStatus(res, 403)

    configureAccess({ session: null })
    res = response()
    await getPlatformJobs(request(svc), res)
    expectStatus(res, 403)

    const port = configureAccess()
    res = response()
    await getPlatformJobs(request(svc), res)
    expectStatus(res, 200)
    res = response()
    await getPlatformJobs(request(svc, { query: null }), res)
    expectStatus(res, 200)
    expect(port.personalStaff).toHaveBeenCalledWith("session-token", "job.moderate", "platform")
    expect(port.personalSession).toHaveBeenCalledWith("session-token")
    expect(svc.moderationQueue).toHaveBeenCalledWith(expect.objectContaining({ role: "platform_staff" }))
  })

  it("maps queue failures without disclosing internal details", async () => {
    const svc = serviceDouble()
    svc.moderationQueue.mockRejectedValue(new Error("private database detail"))
    const res = response()
    await getPlatformJobs(request(svc), res)
    expectStatus(res, 503)
    expect(res.json).toHaveBeenCalledWith({ message: "Moderation queue unavailable" })
  })

  it("validates moderation requests, enforces CSRF and maps every decision", async () => {
    const svc = serviceDouble()
    ;(enabled as jest.Mock).mockReturnValue(false)
    let res = response()
    await postPlatformJobs(request(svc), res)
    expectStatus(res, 503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(false)
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve" } }), res)
    expectStatus(res, 403)

    ;(csrf as jest.Mock).mockResolvedValue(true)
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1, reason: "x" } }), res)
    expectStatus(res, 400)

    configureAccess({ staff: null })
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 403)

    const port = configureAccess()
    for (const action of ["approve", "reject", "suspend", "remove"] as const) {
      const body = { action, listing_id: LISTING, expected_version: 1, reason: action === "approve" ? null : "Ürün politikası" }
      res = response()
      await postPlatformJobs(request(svc, { body }), res)
      expectStatus(res, 200)
      expect(svc.moderateListing).toHaveBeenLastCalledWith(expect.objectContaining({ role: "platform_staff" }), LISTING, action, 1, body.reason)
    }
    expect(port.personalStaff).toHaveBeenCalledTimes(4)
    for (const call of port.personalStaff.mock.calls) expect(call).toEqual(["session-token", "job.moderate", "platform"])

    svc.moderateListing.mockRejectedValueOnce(new JobBoardError("INVALID_INPUT"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 400)

    svc.moderateListing.mockRejectedValueOnce(new JobBoardError("NOT_FOUND"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 404)

    svc.moderateListing.mockRejectedValueOnce(new JobBoardError("CONFLICT"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 409)

    svc.moderateListing.mockRejectedValueOnce(new JobBoardError("ACCESS_DENIED"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 403)

    svc.moderateListing.mockRejectedValueOnce(new JobBoardError("UNRECOGNIZED_CODE"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 503)

    svc.moderateListing.mockRejectedValueOnce(new Error("unknown"))
    res = response()
    await postPlatformJobs(request(svc, { body: { action: "approve", listing_id: LISTING, expected_version: 1 } }), res)
    expectStatus(res, 503)
  })
})
