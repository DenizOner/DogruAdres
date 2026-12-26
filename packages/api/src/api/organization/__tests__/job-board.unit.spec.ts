import { GET, POST } from "../jobs/route"
import { JobBoardError } from "../../../modules/dogruadres-job-board/service"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(), csrf: jest.fn(), enabled: jest.fn(), sessionToken: jest.fn(),
}))

const organization = "daorg_company"
const person = "daprs_member"
const listing = "dajob_listing"
const token = "t".repeat(43)
const actor = {
  person_id: person, organization_id: organization, actor_type: "member",
  actor_id: "mem_member", role: "member",
}
const service = {
  personalAuthorizedJobDecision: jest.fn(),
  organizationListings: jest.fn(),
  organizationApplications: jest.fn(),
  organizationApplicationInbox: jest.fn(),
  createListing: jest.fn(),
  updateListing: jest.fn(),
  submitListing: jest.fn(),
  closeListing: jest.fn(),
  updateApplicationStatus: jest.fn(),
}
const request = (query: unknown = {}, body: unknown = {}) => ({
  query, body, headers: {}, scope: { resolve: jest.fn(() => service) },
}) as any
const response = () => {
  const res: any = {}
  res.setHeader = jest.fn().mockReturnValue(res)
  res.status = jest.fn().mockReturnValue(res)
  res.json = jest.fn().mockReturnValue(res)
  return res
}

describe("Organization Job Board API scope and actions", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    ;(access as jest.Mock).mockReturnValue(service)
    service.personalAuthorizedJobDecision.mockResolvedValue(actor)
    service.organizationListings.mockResolvedValue([{ id: listing, status: "draft" }])
    service.organizationApplications.mockResolvedValue([])
    service.organizationApplicationInbox.mockResolvedValue([])
    service.createListing.mockResolvedValue({ id: listing, status: "draft", version: 1 })
  })

  it("requires the listings permission before reading Organization listings", async () => {
    const res = response()
    await GET(request({ organization_id: organization }), res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(
      token, organization, "job.listings.manage",
    )
    expect(service.organizationListings).toHaveBeenCalledWith(
      expect.objectContaining({ personId: person }), organization,
    )
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token,organization,"job.applications.read")
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token,organization,"job.applications.manage")
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      access_level:"listings",can_read_applications:true,can_manage_applications:true,
    }))
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it("requires the separate applications-read permission", async () => {
    const res = response()
    await GET(request({
      organization_id: organization, view: "applications", listing_id: listing,
    }), res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(
      token, organization, "job.applications.read",
    )
    expect(service.organizationApplications).toHaveBeenCalledWith(
      expect.objectContaining({ personId: person }), organization, listing,
    )
    expect(res.json).toHaveBeenCalledWith({applications:[],can_manage_applications:true})
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it("allows an applications-only member to read the tenant-scoped inbox without listing-edit access", async () => {
    service.personalAuthorizedJobDecision.mockImplementation(async (_token,_org,action) =>
      action === "job.applications.read" ? actor : null)
    service.organizationApplicationInbox.mockResolvedValue([{id:"dajapp_one",listing_id:listing}])
    const res=response()
    await GET(request({organization_id:organization}),res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token,organization,"job.listings.manage")
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token,organization,"job.applications.read")
    expect(service.organizationApplicationInbox).toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      access_level:"applications",can_manage_applications:false,
      applications:[{id:"dajapp_one",listing_id:listing}],
    }))
  })

  it("does not expose application controls when listing manager lacks application-read permission", async () => {
    service.personalAuthorizedJobDecision.mockImplementation(async (_token,_org,action) =>
      action === "job.listings.manage" ? actor : null)
    const res=response()
    await GET(request({organization_id:organization}),res)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      can_read_applications:false,can_manage_applications:false,
    }))
    expect(service.organizationListings).toHaveBeenCalled()
  })

  it("cannot change an application with manage-only permission without read permission", async () => {
    service.personalAuthorizedJobDecision.mockImplementation(async (_token,_org,action) =>
      action === "job.applications.manage" ? actor : null)
    const res=response()
    await POST(request({},{
      action:"update_application",organization_id:organization,
      application_id:"dajapp_one",expected_version:1,status:"reviewing",
    }),res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token,organization,"job.applications.read")
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("does not allow an Organization selector without an active authorized membership", async () => {
    service.personalAuthorizedJobDecision.mockResolvedValue(null)
    const res = response()
    await GET(request({ organization_id: organization }), res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.organizationListings).not.toHaveBeenCalled()
  })

  it("uses CSRF and listings permission before creating a listing", async () => {
    const input = {
      action: "create_listing", organization_id: organization, title: "Mechanic",
      summary: "Workshop", description: "Job description", employment_type: "full_time",
      workplace_type: "on_site", location: "Istanbul",
    }
    const res = response()
    await POST(request({}, input), res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(
      token, organization, "job.listings.manage",
    )
    expect(service.createListing).toHaveBeenCalledWith(
      expect.objectContaining({ personId: person }), organization, expect.objectContaining({ title: "Mechanic" }),
    )
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it("uses the separate applications-manage permission for applicant decisions", async () => {
    const res = response()
    await POST(request({}, {
      action: "update_application", organization_id: organization,
      application_id: "dajapp_one", expected_version: 1, status: "reviewing",
    }), res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(
      token, organization, "job.applications.manage",
    )
  })

  it("does not accept extra query/body fields and rejects CSRF before service access", async () => {
    const extraQuery = response()
    await POST(request({ unexpected: "1" }, {
      action: "create_listing", organization_id: organization, title: "Mechanic",
      summary: "Workshop", description: "Job description", employment_type: "full_time",
      workplace_type: "on_site", location: "Istanbul",
    }), extraQuery)
    expect(extraQuery.status).toHaveBeenCalledWith(400)
    const denied = response()
    ;(csrf as jest.Mock).mockResolvedValue(false)
    await POST(request({}, { action: "create_listing" }), denied)
    expect(denied.status).toHaveBeenCalledWith(403)
  })

  it("fails closed when the feature is disabled or the GET query is malformed", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    const disabled = response()
    await GET(request({ organization_id: organization }), disabled)
    expect(disabled.status).toHaveBeenCalledWith(503)
    expect(service.personalAuthorizedJobDecision).not.toHaveBeenCalled()

    ;(enabled as jest.Mock).mockReturnValue(true)
    for (const query of [
      {},
      { organization_id: "invalid" },
      { organization_id: organization, view: "unknown" },
      { organization_id: organization, listing_id: "dajob_one" },
      { organization_id: organization, unexpected: "1" },
    ]) {
      const res = response()
      await GET(request(query), res)
      expect(res.status).toHaveBeenCalledWith(400)
    }
    expect(service.organizationListings).not.toHaveBeenCalled()
  })

  it("rejects an applications inbox when the separate read permission is absent", async () => {
    service.personalAuthorizedJobDecision.mockResolvedValue(null)
    const res = response()
    await GET(request({ organization_id: organization, view: "applications" }), res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.organizationApplicationInbox).not.toHaveBeenCalled()
  })

  it("rejects malformed or mismatched actor decisions before calling the module service", async () => {
    const decisions = [
      { ...actor, organization_id: "daorg_other" },
      { ...actor, actor_type: "platform_staff" },
      { ...actor, role: "guest" },
      { ...actor, actor_id: "" },
      { ...actor, person_id: "" },
    ]
    for (const decision of decisions) {
      service.personalAuthorizedJobDecision.mockResolvedValue(decision)
      const res = response()
      await GET(request({ organization_id: organization }), res)
      expect(res.status).toHaveBeenCalledWith(403)
    }
    expect(service.organizationListings).not.toHaveBeenCalled()
  })

  it.each([
    ["INVALID_INPUT", 400],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["PROFILE_INCOMPLETE", 409],
    ["PHONE_REQUIRED", 409],
    ["ACCESS_DENIED", 403],
    ["REAL_PERSON_IDENTITY_REQUIRED", 403],
    ["UNEXPECTED_DATABASE_FAILURE", 503],
  ])("maps the %s service failure to HTTP %i on GET", async (code, expectedStatus) => {
    service.organizationListings.mockRejectedValueOnce(new JobBoardError(code))
    const res = response()
    await GET(request({ organization_id: organization }), res)
    expect(res.status).toHaveBeenCalledWith(expectedStatus)
  })

  it("maps the central identity boundary failure to HTTP 403 on GET", async () => {
    service.personalAuthorizedJobDecision.mockRejectedValueOnce(new IdentityAccessDenied())
    const res = response()
    await GET(request({ organization_id: organization }), res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("rejects disabled, query-contaminated, invalid-body and CSRF-failing POST requests", async () => {
    const valid = {
      action: "create_listing", organization_id: organization, title: "Mechanic",
      summary: "Workshop", description: "Job description", employment_type: "full_time",
      workplace_type: "on_site", location: "Istanbul",
    }
    ;(enabled as jest.Mock).mockReturnValue(false)
    const disabled = response()
    await POST(request({}, valid), disabled)
    expect(disabled.status).toHaveBeenCalledWith(503)

    ;(enabled as jest.Mock).mockReturnValue(true)
    const contaminated = response()
    await POST(request({ unexpected: "1" }, valid), contaminated)
    expect(contaminated.status).toHaveBeenCalledWith(400)

    const malformed = response()
    await POST(request({}, { ...valid, unknown: true }), malformed)
    expect(malformed.status).toHaveBeenCalledWith(400)

    ;(csrf as jest.Mock).mockRejectedValueOnce(new Error("csrf validation unavailable"))
    const csrfError = response()
    await POST(request({}, valid), csrfError)
    expect(csrfError.status).toHaveBeenCalledWith(403)
    expect(service.createListing).not.toHaveBeenCalled()
  })

  it("dispatches update, submit and close actions to their corresponding service operations", async () => {
    service.updateListing = jest.fn().mockResolvedValue({ id: listing, status: "draft", version: 2 })
    service.submitListing = jest.fn().mockResolvedValue({ id: listing, status: "pending_review", version: 3 })
    service.closeListing = jest.fn().mockResolvedValue({ id: listing, status: "closed", version: 4 })
    const common = { organization_id: organization, listing_id: listing, expected_version: 1 }
    const requests = [
      {
        body: { action: "update_listing", ...common, title: "Mechanic", summary: "Workshop",
          description: "Job description", employment_type: "full_time", workplace_type: "on_site", location: "Istanbul" },
        method: "updateListing",
      },
      { body: { action: "submit_listing", ...common }, method: "submitListing" },
      { body: { action: "close_listing", ...common }, method: "closeListing" },
    ]
    for (const item of requests) {
      const res = response()
      await POST(request({}, item.body), res)
      expect(service[item.method as "updateListing" | "submitListing" | "closeListing"]).toHaveBeenCalled()
      expect(res.status).toHaveBeenCalledWith(200)
    }
  })

  it("dispatches an application decision only when both read and manage permissions are present", async () => {
    const res = response()
    await POST(request({}, {
      action: "update_application", organization_id: organization,
      application_id: "dajapp_one", expected_version: 1, status: "accepted",
    }), res)
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token, organization, "job.applications.read")
    expect(service.personalAuthorizedJobDecision).toHaveBeenCalledWith(token, organization, "job.applications.manage")
    expect(service.updateApplicationStatus).toHaveBeenCalledWith(
      expect.objectContaining({ personId: person }), organization, "dajapp_one", 1, "accepted",
    )
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it.each([
    ["INVALID_INPUT", 400],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["PROFILE_INCOMPLETE", 409],
    ["PHONE_REQUIRED", 409],
    ["ACCESS_DENIED", 403],
    ["REAL_PERSON_IDENTITY_REQUIRED", 403],
    ["UNEXPECTED_DATABASE_FAILURE", 503],
  ])("maps the %s service failure to HTTP %i on POST", async (code, expectedStatus) => {
    service.createListing.mockRejectedValueOnce(new JobBoardError(code))
    const res = response()
    await POST(request({}, {
      action: "create_listing", organization_id: organization, title: "Mechanic",
      summary: "Workshop", description: "Job description", employment_type: "full_time",
      workplace_type: "on_site", location: "Istanbul",
    }), res)
    expect(res.status).toHaveBeenCalledWith(expectedStatus)
  })

})
