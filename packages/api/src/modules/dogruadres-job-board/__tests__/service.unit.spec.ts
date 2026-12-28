jest.mock("@medusajs/framework/utils", () => {
  const actual = jest.requireActual("@medusajs/framework/utils")
  return {
    ...actual,
    // Unit tests call the service boundary with an explicit transaction
    // manager, avoiding a Medusa container while retaining production logic.
    InjectTransactionManager: () => () => undefined,
    MedusaContext: () => () => undefined,
    MedusaService: () => class {},
  }
})

jest.mock("../../dogruadres-access/sessions/identity-session", () => {
  const actual = jest.requireActual("../../dogruadres-access/sessions/identity-session")
  return { ...actual, securitySql: jest.fn() }
})
jest.mock("../../dogruadres-access/commerce/job/job-permission", () => {
  const actual = jest.requireActual("../../dogruadres-access/commerce/job/job-permission")
  return {
    ...actual,
    authorizedJobOrganizationDecision: jest.fn(),
  }
})

import type { Context } from "@medusajs/framework/types"
import type { OutboxClaim } from "../../dogruadres-audit-index/delivery-policy"
import JobBoardModuleService, {
  JobBoardError,
  isValidJobDateOnly,
  validateJobListingInput,
  type JobActor,
  type JobModeratorActor,
  type JobListingInput,
} from "../service"
import DogruAdresAccessModuleService from "../../dogruadres-access/service"
import { securitySql } from "../../dogruadres-access/sessions/identity-session"
import { authorizedJobOrganizationDecision } from "../../dogruadres-access/commerce/job/job-permission"

const ORG = "daorg_unit"
const PERSON = "daprs_unit"
const LISTING = "dajob_unit"
const APP = "dajapp_unit"
const OWNER = {
  organizationId: ORG, personId: PERSON, actorType: "user" as const,
  actorId: "usr_unit", role: "owner" as const,
  lockAuthorizationScope: jest.fn().mockResolvedValue(true),
  authorizeAction: jest.fn().mockResolvedValue(true),
}
const CANDIDATE = { personId: PERSON, actorType: "user" as const, actorId: "usr_unit" }
const MODERATOR = { personId: PERSON, actorType: "user" as const, actorId: "usr_unit", role: "platform_staff" as const }
const LISTING_INPUT = {
  title: "Parça Satış Uzmanı", summary: "B2B yedek parça ekibi.",
  description: "Teklif ve müşteri taleplerini yönetir.",
  employment_type: "full_time" as const, workplace_type: "hybrid" as const, location: "İstanbul",
}
const PROFILE_INPUT = {
  summary: "Otomotiv satış deneyimi.", no_prior_experience: false, expected_version: 0,
  employment_history: [{
    employer_name: "Örnek Otomotiv", position_title: "Satış Danışmanı",
    start_date: "2023-01-01", end_date: "2024-06-30", description: "B2B satış",
  }],
}

function makeDb(responses: unknown[][] = []) {
  const queue = [...responses]
  const execute = jest.fn(async (sql: string, params?: unknown[]) => {
    const next = queue.shift() ?? []
    if (sql.includes("select o.id,m.id as membership_id,m.role")) {
      return next.map(row => ({
        ...(row as Record<string, unknown>),
        membership_id: (row as Record<string, unknown>).membership_id ?? "damem_unit",
      }))
    }
    // The service's audit INSERT uses RETURNING *. Reconstruct that persisted
    // row from the real bound parameters so the canonical envelope projector
    // receives a valid source record, not an ID-only placeholder.
    if (sql.includes("insert into da_job_board_audit_event") && next.length > 0) {
      const values = params ?? []
      return [{
        id: values[0],
        module: values[1],
        organization_id: values[2],
        actor_person_id: values[3],
        actor_type: values[4],
        actor_id: values[5],
        role_context: values[6],
        action: values[7],
        resource: values[8],
        target_id: values[9],
        occurred_at: new Date("2026-12-25T12:00:00.000Z"),
        deleted_at: null,
        changed_fields: JSON.parse(String(values[10] ?? "{}")),
      }]
    }
    if (sql.includes("insert into da_job_board_audit_outbox") && next.length > 0) {
      const values = params ?? []
      return [{ ...(next[0] as Record<string, unknown>), source_audit_event_id: values[1] }]
    }
    return next
  })
  return { execute }
}
function context(db: ReturnType<typeof makeDb>) {
  return { transactionManager: db } as unknown as Context
}
function service() {
  return new JobBoardModuleService()
}
function auditRows(eventId = "dajbe_unit") {
  return [
    [{ id: eventId }],
    [{ id: "dajbo_unit", source_audit_event_id: eventId }],
  ]
}
function deniedCode(promise: Promise<unknown>, code: string) {
  return expect(promise).rejects.toMatchObject({ name: "JobBoardError", code })
}

describe("Job Board input and date validation", () => {
  it("constructs a stable typed domain error without leaking internal details", () => {
    const error = new JobBoardError("INVALID_INPUT")
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe("JobBoardError")
    expect(error.message).toBe("INVALID_INPUT")
    expect(error.code).toBe("INVALID_INPUT")
  })

  it("normalizes a valid listing and rejects missing/oversized or unknown fields", () => {
    expect(validateJobListingInput({ ...LISTING_INPUT, title: "  Uzman  " }).title).toBe("Uzman")
    expect(() => validateJobListingInput({ ...LISTING_INPUT, summary: " " })).toThrow("INVALID_INPUT")
    expect(() => validateJobListingInput({ ...LISTING_INPUT, title: "x".repeat(161) })).toThrow("INVALID_INPUT")
    expect(() => validateJobListingInput({ ...LISTING_INPUT, employment_type: "casual" as unknown as JobListingInput["employment_type"] })).toThrow("INVALID_INPUT")
    expect(() => validateJobListingInput({ ...LISTING_INPUT, workplace_type: "anywhere" as unknown as JobListingInput["workplace_type"] })).toThrow("INVALID_INPUT")
  })

  it("accepts real calendar dates only", () => {
    expect(isValidJobDateOnly("2024-02-29")).toBe(true)
    expect(isValidJobDateOnly("2023-02-29")).toBe(false)
    expect(isValidJobDateOnly("2024-13-01")).toBe(false)
    expect(isValidJobDateOnly("2024-1-01")).toBe(false)
    expect(isValidJobDateOnly(null)).toBe(false)
  })
})

describe("Job Board transaction and organization boundaries", () => {
  it("requires a Medusa transaction manager and validates live provisioned membership", async () => {
    const instance = service()
    await deniedCode(instance.organizationListings(OWNER, ORG, {}), "TRANSACTION_REQUIRED")
    const db = makeDb([[{ id: ORG, role: "owner" }], []])
    await instance.organizationListings(OWNER, ORG, context(db))
    expect(db.execute).toHaveBeenCalledTimes(2)
    expect(db.execute.mock.calls[0][0]).toContain("organization.provisioned")
    await deniedCode(instance.organizationListings({ ...OWNER, role: "guest" } as unknown as JobActor, ORG, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.organizationListings({ ...OWNER, organizationId: "daorg_other" }, ORG, context(makeDb([]))), "ACCESS_DENIED")
  })

  it("denies inactive or cross-Person candidate access", async () => {
    const instance = service()
    await deniedCode(instance.candidatePreviews("invalid", undefined, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.candidatePreviews(PERSON, undefined, context(makeDb([[]]))), "ACCESS_DENIED")
  })

  it("locks the Access authorization scope before reading Organization state and delegates exact transaction actions", async () => {
    const instance = service()
    OWNER.lockAuthorizationScope.mockClear()
    OWNER.authorizeAction.mockClear()

    const listingDb=makeDb([[{id:ORG,role:"owner"}],[]])
    await instance.organizationListings(OWNER,ORG,context(listingDb))
    expect(OWNER.lockAuthorizationScope).toHaveBeenCalledWith(expect.objectContaining({execute:expect.any(Function)}))
    expect(OWNER.authorizeAction).toHaveBeenLastCalledWith(
      "job.listings.manage",expect.objectContaining({execute:expect.any(Function)}),
    )
    expect(listingDb.execute.mock.calls[0][0]).toContain("organization.provisioned")

    const inboxDb=makeDb([[{id:ORG,role:"owner"}],[]])
    await instance.organizationApplicationInbox(OWNER,ORG,context(inboxDb))
    expect(OWNER.authorizeAction).toHaveBeenLastCalledWith(
      "job.applications.read",expect.objectContaining({execute:expect.any(Function)}),
    )

    OWNER.authorizeAction.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await deniedCode(
      instance.updateApplicationStatus(OWNER,ORG,APP,1,"reviewing",context(makeDb([[{id:ORG,role:"owner"}]]))),
      "ACCESS_DENIED",
    )
    expect(OWNER.authorizeAction).toHaveBeenCalledWith(
      "job.applications.read",expect.anything(),
    )
    expect(OWNER.authorizeAction).toHaveBeenCalledWith(
      "job.applications.manage",expect.anything(),
    )
  })

  it("lists and creates Company drafts with an audit event and outbox in the same transaction", async () => {
    const instance = service()
    const listDb = makeDb([[{ id: ORG, role: "owner" }], [{ id: LISTING, title: LISTING_INPUT.title }]])
    const rows = await instance.organizationListings(OWNER, ORG, context(listDb))
    expect(rows).toHaveLength(1)

    const db = makeDb([[{ id: ORG, role: "owner" }], [], ...auditRows("dajbe_created")])
    const result = await instance.createListing(OWNER, ORG, LISTING_INPUT, context(db))
    expect(result).toMatchObject({ id: expect.stringMatching(/^dajob_/), status: "draft", version: 1 })
    expect(db.execute).toHaveBeenCalledTimes(4)
    expect(db.execute.mock.calls[1][0]).toContain("insert into da_job_listing")
  })

  it("updates drafts, resubmits closed listings and closes published listings with optimistic versions", async () => {
    const instance = service()
    const updateDb = makeDb([
      [{ id: ORG, role: "owner" }],
      [{ status: "draft", version: 1 }],
      [{ version: 2, status: "draft" }],
      ...auditRows("dajbe_updated"),
    ])
    expect(await instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(updateDb)))
      .toMatchObject({ status: "draft", version: 2 })

    const submitDb = makeDb([[{ id: ORG, role: "owner" }], [{ version: 3 }], ...auditRows("dajbe_submitted")])
    expect(await instance.submitListing(OWNER, ORG, LISTING, 2, context(submitDb)))
      .toMatchObject({ status: "pending_review", version: 3 })

    const closeDb = makeDb([[{ id: ORG, role: "owner" }], [{ version: 4 }], ...auditRows("dajbe_closed")])
    expect(await instance.closeListing(OWNER, ORG, LISTING, 3, context(closeDb)))
      .toMatchObject({ status: "closed", version: 4 })
  })

  it("rejects stale, missing and non-editable listings without writing", async () => {
    const instance = service()
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }], []]))), "NOT_FOUND")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 2, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }], [{ status: "draft", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }], [{ status: "pending_review", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.submitListing(OWNER, ORG, LISTING, 1, context(makeDb([[{ id: ORG, role: "owner" }], []]))), "CONFLICT")
    await deniedCode(instance.closeListing(OWNER, ORG, LISTING, 1, context(makeDb([[{ id: ORG, role: "owner" }], []]))), "CONFLICT")
    await deniedCode(instance.createListing(OWNER, ORG, { ...LISTING_INPUT, description: "" }, context(makeDb([[{ id: ORG, role: "owner" }]]))), "INVALID_INPUT")
  })

  it("loads the moderation queue and enforces the Platform Staff decision state machine", async () => {
    const instance = service()
    const queueDb = makeDb([[{ id: "dastaff_unit" }],[]])
    expect(await instance.moderationQueue(MODERATOR, context(queueDb))).toEqual([])
    await deniedCode(instance.moderationQueue({ ...MODERATOR, role: "member" } as unknown as JobModeratorActor, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.moderationQueue(MODERATOR, context(makeDb([[]]))), "ACCESS_DENIED")

    const db = makeDb([
      [{ id: "dastaff_unit" }],
      [{ organization_id: ORG, status: "pending_review", version: 2 }],
      [{ version: 3 }],
      ...auditRows("dajbe_approved"),
    ])
    expect(await instance.moderateListing(MODERATOR, LISTING, "approve", 2, null, context(db)))
      .toMatchObject({ status: "published", version: 3 })
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "reject", 2, "no", context(makeDb([]))), "INVALID_INPUT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "suspend", 2, "x".repeat(501), context(makeDb([]))), "INVALID_INPUT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 0, null, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 2, null, context(makeDb([[{ id: "dastaff_unit" }],[]]))), "NOT_FOUND")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 3, null, context(makeDb([[{ id: "dastaff_unit" }],[{ organization_id: ORG, status: "pending_review", version: 2 }]]))), "CONFLICT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 2, null, context(makeDb([[{ id: "dastaff_unit" }],[{ organization_id: ORG, status: "published", version: 2 }]]))), "CONFLICT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "suspend", 2, "Yetkili karar gerekçesi.", context(makeDb([[{ id: "dastaff_unit" }],[{ organization_id: ORG, status: "pending_review", version: 2 }]]))), "CONFLICT")
  })
})

describe("Job Board candidate profile and applications", () => {
  it("returns allow-listed previews and requires current real-person proof for full detail", async () => {
    const instance = service()
    const preview = { id: LISTING, title: LISTING_INPUT.title, summary: LISTING_INPUT.summary }
    const previewDb = makeDb([[{ id: PERSON }], [preview]])
    expect(await instance.candidatePreviews(PERSON, "Uzman", context(previewDb))).toEqual([preview])

    await deniedCode(instance.fullListing(PERSON, LISTING, context(makeDb([[{ id: PERSON }], []]))), "REAL_PERSON_IDENTITY_REQUIRED")
    const full = { id: LISTING, description: LISTING_INPUT.description }
    const fullDb = makeDb([[{ id: PERSON }], [{ id: "proof" }], [full]])
    expect(await instance.fullListing(PERSON, LISTING, context(fullDb))).toEqual(full)
    await deniedCode(instance.fullListing(PERSON, "wrong-id", context(makeDb([[{ id: PERSON }], [{ id: "proof" }]]))), "INVALID_INPUT")
    await deniedCode(instance.fullListing(PERSON, LISTING, context(makeDb([[{ id: PERSON }], [{ id: "proof" }], []]))), "NOT_FOUND")
  })

  it("reads empty and populated Person-owned profiles with ordered employment history", async () => {
    const instance = service()
    expect(await instance.candidateProfile(PERSON, context(makeDb([[{ id: PERSON }], []]))))
      .toEqual({ profile: null, employment_history: [] })
    const profile = { id: "dajcp_unit", summary: "Deneyim", version: 1 }
    const employment = [{ id: "dajce_unit", employer_name: "Örnek Otomotiv" }]
    const readDb = makeDb([[{ id: PERSON }], [profile], employment])
    expect(await instance.candidateProfile(PERSON, context(readDb)))
      .toEqual({ profile, employment_history: employment })
    expect(readDb.execute.mock.calls[2][0]).toContain("profile_version=?")
    expect(readDb.execute.mock.calls[2][1]).toEqual([PERSON, profile.id, profile.version])
    await deniedCode(instance.candidateProfile(PERSON, context(makeDb([[{ id: PERSON }], [profile, profile]]))), "ACCESS_DENIED")
  })

  it("creates a candidate profile, stores structured history and audits only the version", async () => {
    const instance = service()
    const db = makeDb([
      [{ id: PERSON }], [], [{ version: 1 }], [{ id: "dajcpv_profile_v1" }], [],
      ...auditRows("dajbe_profile"),
    ])
    expect(await instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(db)))
      .toMatchObject({ id: expect.stringMatching(/^dajcp_/), version: 1, profile_completed: true })
    expect(db.execute.mock.calls.some(call => String(call[0]).includes("insert into da_job_candidate_profile_version"))).toBe(true)
    expect(db.execute.mock.calls.some(call => String(call[0]).includes("insert into da_job_candidate_employment"))).toBe(true)
    const profileInsert = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_profile("))
    const profileId = profileInsert?.[1]?.[0]
    expect(profileId).toEqual(expect.stringMatching(/^dajcp_/))
    const snapshotCall = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_profile_version"))
    expect(snapshotCall?.[1]).toEqual([
      expect.stringMatching(/^dajcpv_/), profileId, PERSON, 1,
      PROFILE_INPUT.summary, false, "job-candidate-profile",
    ])
    const employmentInsert = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_employment"))
    expect(employmentInsert?.[0]).toContain("values(?,?,?,?,?,?,?::timestamptz,?::timestamptz,?,?)")
    expect(employmentInsert?.[1]).toEqual([
      expect.stringMatching(/^dajce_/), profileId, PERSON, 1,
      PROFILE_INPUT.employment_history[0].employer_name,
      PROFILE_INPUT.employment_history[0].position_title,
      "2023-01-01T00:00:00.000Z", "2024-06-30T00:00:00.000Z",
      PROFILE_INPUT.employment_history[0].description, 0,
    ])
    const auditCall = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_board_audit_event"))
    const auditPayload = auditCall?.[1]?.[10]
    expect(auditPayload).toContain("version")
    expect(String(auditPayload)).not.toContain("Örnek Otomotiv")
  })

  it("preserves previous employment rows and writes a new immutable version when a Person edits their profile", async () => {
    const instance = service()
    const input = { ...PROFILE_INPUT, summary: "Güncel profil özeti.", expected_version: 1 }
    const db = makeDb([
      [{ id: PERSON }],
      [{ id: "dajcp_unit", version: 1 }],
      [{ version: 2 }],
      [{ id: "dajcpv_profile_v2" }],
      [],
      ...auditRows("dajbe_profile_v2"),
    ])
    expect(await instance.saveCandidateProfile(PERSON, CANDIDATE, input, context(db)))
      .toMatchObject({ id: "dajcp_unit", version: 2, profile_completed: true })

    const snapshotCall = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_profile_version"))
    expect(snapshotCall?.[1]).toEqual([
      expect.stringMatching(/^dajcpv_/), "dajcp_unit", PERSON, 2,
      input.summary, false, "job-candidate-profile",
    ])
    const employmentInsert = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_employment"))
    expect(employmentInsert?.[0]).toContain("profile_version")
    expect(employmentInsert?.[1]).toContain(2)
    expect(db.execute.mock.calls.some(call => String(call[0]).includes("update da_job_candidate_employment set deleted_at"))).toBe(false)
  })

  it("maps a concurrent first-profile unique-index race to an optimistic conflict", async () => {
    const instance = service()
    const uniqueError = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" })
    const raceDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }]) // live Person
        .mockResolvedValueOnce([]) // no profile yet
        .mockRejectedValueOnce(uniqueError), // competing first writer wins
    }
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, { transactionManager: raceDb }),
      "CONFLICT",
    )
    expect(raceDb.execute).toHaveBeenCalledTimes(3)

    const unrelatedError = new Error("synthetic database connection failure")
    const failedDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(unrelatedError),
    }
    await expect(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, { transactionManager: failedDb }),
    ).rejects.toBe(unrelatedError)
  })

  it("rejects incomplete, contradictory, invalid-date and stale profile input", async () => {
    const instance = service()
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, expected_version: 1 }, context(makeDb([[{ id: PERSON }], []]))), "CONFLICT")
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, no_prior_experience: true }, context(makeDb([[{ id: PERSON }]]))), "INVALID_INPUT")
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], start_date: "2023-02-30" }] }, context(makeDb([[{ id: PERSON }]]))), "INVALID_INPUT")
    await deniedCode(instance.saveCandidateProfile(PERSON, { ...CANDIDATE, personId: "daprs_other" }, PROFILE_INPUT, context(makeDb([[{ id: PERSON }]]))), "INVALID_INPUT")
  })

  it("submits one application only after proof, phone and completed profile gates pass", async () => {
    const instance = service()
    const db = makeDb([
      [{ id: PERSON }], [{ id: "proof" }], [{ mobile_phone: "+905555123456" }],
      [{ id: "dajcp_profile", version: 1, no_prior_experience: false }], [{ id: "employment" }],
      [{ id: LISTING, organization_id: ORG }], [], ...auditRows("dajbe_application"),
    ])
    expect(await instance.apply(PERSON, CANDIDATE, LISTING, context(db)))
      .toMatchObject({ id: expect.stringMatching(/^dajapp_/), status: "submitted" })
    const applicationInsert = db.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_application"))
    expect(applicationInsert?.[0]).toContain("candidate_profile_id")
    expect(applicationInsert?.[1]).toContain("dajcp_profile")
    expect(applicationInsert?.[1]).toContain(1)
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([[{ id: PERSON }], []]))), "REAL_PERSON_IDENTITY_REQUIRED")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([[{ id: PERSON }], [{ id: "proof" }], [{ mobile_phone: null }]]))), "PHONE_REQUIRED")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([[{ id: PERSON }], [{ id: "proof" }], [{ mobile_phone: "+905555123456" }], []]))), "PROFILE_INCOMPLETE")
  })

  it("maps duplicate application inserts to a conflict without hiding unrelated failures", async () => {
    const instance = service()
    const beforeInsert = () => ({
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }]) // candidate Person
        .mockResolvedValueOnce([{ id: "proof" }]) // real-person proof adapter boundary
        .mockResolvedValueOnce([{ mobile_phone: "+905555123456" }]) // syntactically valid Person phone
        .mockResolvedValueOnce([{ id: "profile", version: 1, no_prior_experience: true }])
        .mockResolvedValueOnce([]) // no employment history is valid for no-prior-experience
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }]), // published listing
    })
    const uniqueError = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" })
    const duplicateDb = beforeInsert()
    duplicateDb.execute.mockRejectedValueOnce(uniqueError)
    await deniedCode(
      instance.apply(PERSON, CANDIDATE, LISTING, { transactionManager: duplicateDb }),
      "CONFLICT",
    )
    expect(duplicateDb.execute).toHaveBeenCalledTimes(7)

    const unrelatedError = new Error("synthetic application database failure")
    const failedDb = beforeInsert()
    failedDb.execute.mockRejectedValueOnce(unrelatedError)
    await expect(
      instance.apply(PERSON, CANDIDATE, LISTING, { transactionManager: failedDb }),
    ).rejects.toBe(unrelatedError)
  })

  it("limits applicants to the posting Organization and applies optimistic application transitions", async () => {
    const instance = service()
    const apps = [{ id: APP, candidate_name: "Aday" }]
    const applicationsDb = makeDb([[{ id: ORG, role: "owner" }], apps])
    expect(await instance.organizationApplications(OWNER, ORG, LISTING, context(applicationsDb))).toEqual(apps)
    const applicationSql = applicationsDb.execute.mock.calls[1][0] as string
    expect(applicationSql).toContain("pv.version=a.profile_version_at_submission")
    expect(applicationSql).toContain("e.profile_version=pv.version")
    expect(applicationSql).toContain("a.candidate_profile_id")

    const inboxRows = [{ id: APP, listing_id: LISTING, listing_title: "Uzman" }]
    const inboxDb = makeDb([[{ id: ORG, role: "owner" }], inboxRows])
    expect(await instance.organizationApplicationInbox(OWNER, ORG, context(inboxDb))).toEqual(inboxRows)
    const inboxSql = inboxDb.execute.mock.calls[1][0] as string
    expect(inboxSql).toContain("where a.organization_id=? and a.deleted_at is null")
    expect(inboxSql).toContain("l.title as listing_title")
    expect(inboxSql).toContain("a.profile_version_at_submission")
    expect(inboxSql).toContain("limit 200")
    expect(inboxDb.execute.mock.calls[1][1]).toEqual([ORG])

    const db = makeDb([
      [{ id: ORG, role: "owner" }], [{ status: "submitted", version: 1 }], [{ version: 2 }],
      ...auditRows("dajbe_status"),
    ])
    expect(await instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(db)))
      .toMatchObject({ status: "reviewing", version: 2 })
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 1, "rejected", context(makeDb([[{ id: ORG, role: "owner" }], [{ status: "submitted", version: 2 }]]))), "CONFLICT")
  })
})

describe("Job Board durable audit outbox API", () => {
  it("claims work, reads its source, acknowledges, defers and quarantines with lease fencing", async () => {
    const instance = service()
    const claim = { id: "outbox", lease_token: "lease", attempt_count: 1, previous_attempt: 0 }
    const claimDb = makeDb([[claim]])
    const claimed = await instance.claimJobBoardAuditOutbox(context(claimDb))
    expect(claimed).toMatchObject({ id: "outbox", attempt: 1, reconcileOnly: false })

    const event = { id: "dajbe_unit", deleted_at: null, module: "dogruadres-job-board" }
    expect(await instance.readClaimedJobBoardAudit({ id: "outbox", leaseToken: "lease", attempt: 1, reconcileOnly: false }, context(makeDb([[event]]))))
      .toEqual({ state: "valid", event })
    expect(await instance.readClaimedJobBoardAudit({ id: "outbox", leaseToken: "bad", attempt: 1, reconcileOnly: false }, context(makeDb([]))))
      .toEqual({ state: "lost" })
    const ack = await instance.acknowledgeJobBoardAudit(
      { id: "outbox", leaseToken: "lease", attempt: 1, reconcileOnly: false },
      context(makeDb([[{ id: "outbox" }]])),
    )
    const deferred = await instance.deferJobBoardAudit(
      { id: "outbox", leaseToken: "lease", attempt: 1, reconcileOnly: false },
      "INDEX_UNAVAILABLE",
      context(makeDb([[{ id: "outbox" }]])),
    )
    const quarantined = await instance.quarantineJobBoardAudit(
      { id: "outbox", leaseToken: "lease", attempt: 1, reconcileOnly: false },
      "SOURCE_INVALID",
      context(makeDb([[{ id: "outbox" }]])),
    )
    expect(ack).toBe(true)
    expect(deferred).toBe(true)
    expect(quarantined).toBe(true)
    expect(await instance.claimJobBoardAuditOutbox(context(makeDb([])))).toBeNull()
  })

  it("fails closed when audit source or outbox insertion cardinality is wrong", async () => {
    const instance = service()
    await deniedCode(instance.createListing(OWNER, ORG, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }], [], []]))), "AUDIT_SOURCE_CARDINALITY")
    await deniedCode(instance.createListing(OWNER, ORG, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }], [], [{ id: "event" }], []]))), "AUDIT_OUTBOX_CARDINALITY")
  })
})


describe("Access service Job Board authorization adapter", () => {
  it("creates the transaction-scoped SQL adapter and delegates the fresh permission decision", async () => {
    const service = Object.create(DogruAdresAccessModuleService.prototype) as DogruAdresAccessModuleService
    const manager = { execute: jest.fn().mockResolvedValue([]) }
    const sql = { execute: jest.fn().mockResolvedValue([]) }
    const expected = { organization_id: ORG, person_id: PERSON, role: "owner", membership_id: "damem_unit" }

    ;(securitySql as jest.Mock).mockReturnValue(sql)
    ;(authorizedJobOrganizationDecision as jest.Mock).mockResolvedValue(expected)

    const result = await service.personalAuthorizedJobDecision(
      "session-token",
      ORG,
      "job.listings.manage",
      { transactionManager: manager },
    )

    expect(result).toBe(expected)
    expect(securitySql).toHaveBeenCalledWith(manager)
    expect(authorizedJobOrganizationDecision).toHaveBeenCalledWith(
      sql,
      "session-token",
      ORG,
      "job.listings.manage",
    )
  })
})


describe("Job Board lifecycle and failure-path contracts", () => {
  it("rejects a live-membership row whose role does not match the current actor", async () => {
    const instance = service()
    await deniedCode(
      instance.organizationListings(OWNER, ORG, context(makeDb([[{ id: ORG, role: "admin" }]]))),
      "ACCESS_DENIED",
    )
  })

  it("covers listing update and transition validation alternatives", async () => {
    const instance = service()

    await deniedCode(
      instance.updateListing(OWNER, ORG, "invalid", 1, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.updateListing(OWNER, ORG, LISTING, 0, LISTING_INPUT, context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )

    const publishedUpdate = makeDb([
      [{ id: ORG, role: "owner" }],
      [{ status: "published", version: 4 }],
      [{ version: 5, status: "pending_review" }],
      ...auditRows("dajbe_published_edit"),
    ])
    expect(await instance.updateListing(OWNER, ORG, LISTING, 4, LISTING_INPUT, context(publishedUpdate)))
      .toMatchObject({ status: "pending_review", version: 5 })
    expect(publishedUpdate.execute.mock.calls[2]?.[1]?.[6]).toBe("pending_review")

    await deniedCode(
      instance.updateListing(OWNER, ORG, LISTING, 4, LISTING_INPUT, context(makeDb([
        [{ id: ORG, role: "owner" }],
        [{ status: "draft", version: 4 }],
        [],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.submitListing(OWNER, ORG, "invalid", 1, context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.closeListing(OWNER, ORG, "invalid", 1, context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.closeListing(OWNER, ORG, LISTING, 0, context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
  })

  it("covers every permitted platform moderation decision and an optimistic update race", async () => {
    const instance = service()
    const decisions = [
      { decision: "reject" as const, sourceStatus: "pending_review", resultStatus: "rejected" },
      { decision: "suspend" as const, sourceStatus: "published", resultStatus: "suspended" },
      { decision: "remove" as const, sourceStatus: "closed", resultStatus: "removed" },
    ]
    for (const item of decisions) {
      const db = makeDb([
        [{ id: "dastaff_unit" }],
        [{ organization_id: ORG, status: item.sourceStatus, version: 7 }],
        [{ version: 8 }],
        ...auditRows("dajbe_" + item.decision),
      ])
      expect(await instance.moderateListing(
        MODERATOR, LISTING, item.decision, 7, "Platform karar gerekçesi.", context(db),
      )).toMatchObject({ status: item.resultStatus, version: 8 })
    }

    await deniedCode(
      instance.moderateListing(MODERATOR, LISTING, "reject", 7, "Gerekçeli karar.", context(makeDb([
        [{ id: "dastaff_unit" }],
        [{ organization_id: ORG, status: "pending_review", version: 7 }],
        [],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.moderateListing(MODERATOR, LISTING, "remove", 7, null, context(makeDb([]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.moderationQueue({ ...MODERATOR, actorId: "" }, context(makeDb([]))),
      "ACCESS_DENIED",
    )
  })

  it("covers unfiltered candidate previews and duplicated candidate-profile protection", async () => {
    const instance = service()
    const rows = [{ id: LISTING, title: LISTING_INPUT.title }]
    expect(await instance.candidatePreviews(PERSON, undefined, context(makeDb([[{ id: PERSON }], rows])))).toEqual(rows)
    const db = makeDb([[{ id: PERSON }], [{ id: "profile-1" }, { id: "profile-2" }]])
    await deniedCode(instance.candidateProfile(PERSON, context(db)), "ACCESS_DENIED")
  })

  it("covers no-prior-experience profile creation and profile write cardinality failures", async () => {
    const instance = service()
    const noPriorInput = {
      summary: null,
      no_prior_experience: true,
      expected_version: 0,
      employment_history: [],
    }
    const createDb = makeDb([
      [{ id: PERSON }],
      [],
      [{ version: 1 }],
      [{ id: "dajcpv_no_experience" }],
      ...auditRows("dajbe_no_experience"),
    ])
    expect(await instance.saveCandidateProfile(PERSON, CANDIDATE, noPriorInput, context(createDb)))
      .toMatchObject({ version: 1, profile_completed: true })
    const profileInsert = createDb.execute.mock.calls.find(call => String(call[0]).includes("insert into da_job_candidate_profile("))
    expect(profileInsert?.[1]?.[2]).toBeNull()
    expect(createDb.execute.mock.calls.some(call => String(call[0]).includes("insert into da_job_candidate_employment"))).toBe(false)

    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, summary: "" }, context(makeDb([[{ id: PERSON }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, {
        ...PROFILE_INPUT,
        employment_history: [{ ...PROFILE_INPUT.employment_history[0], end_date: "2022-12-31" }],
      }, context(makeDb([[{ id: PERSON }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, employment_history: [] }, context(makeDb([[{ id: PERSON }]]))),
      "PROFILE_INCOMPLETE",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, expected_version: 1 }, context(makeDb([
        [{ id: PERSON }],
        [{ id: "dajcp_existing", version: 2 }],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, { ...PROFILE_INPUT, expected_version: 1 }, context(makeDb([
        [{ id: PERSON }],
        [{ id: "dajcp_existing", version: 1 }],
        [],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(makeDb([
        [{ id: PERSON }],
        [],
        [{ version: 1 }],
        [],
      ]))),
      "PROFILE_VERSION_SNAPSHOT_CARDINALITY",
    )
  })

  it("covers application identity, phone, employment-history and listing failure branches", async () => {
    const instance = service()
    await deniedCode(
      instance.apply(PERSON, { ...CANDIDATE, personId: "daprs_other" }, LISTING, context(makeDb([[{ id: PERSON }]]))),
      "ACCESS_DENIED",
    )
    await deniedCode(
      instance.apply(PERSON, CANDIDATE, "invalid", context(makeDb([[{ id: PERSON }]]))),
      "ACCESS_DENIED",
    )
    await deniedCode(
      instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
        [{ id: PERSON }],
        [{ id: "proof" }],
        [{ mobile_phone: "not-a-phone" }],
      ]))),
      "PHONE_REQUIRED",
    )
    await deniedCode(
      instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
        [{ id: PERSON }],
        [{ id: "proof" }],
        [{ mobile_phone: "+905555123456" }],
        [{ id: "profile", version: 1, no_prior_experience: false }],
        [],
      ]))),
      "PROFILE_INCOMPLETE",
    )
    await deniedCode(
      instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
        [{ id: PERSON }],
        [{ id: "proof" }],
        [{ mobile_phone: "+905555123456" }],
        [{ id: "profile", version: 1, no_prior_experience: true }],
        [],
        [],
      ]))),
      "NOT_FOUND",
    )
  })

  it("covers Organization application status validation and persistence conflicts", async () => {
    const instance = service()
    await deniedCode(
      instance.organizationApplications(OWNER, ORG, "invalid", context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.updateApplicationStatus(OWNER, ORG, "invalid", 1, "reviewing", context(makeDb([[{ id: ORG, role: "owner" }]]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([
        [{ id: ORG, role: "owner" }],
        [],
      ]))),
      "NOT_FOUND",
    )
    await deniedCode(
      instance.updateApplicationStatus(OWNER, ORG, APP, 2, "reviewing", context(makeDb([
        [{ id: ORG, role: "owner" }],
        [{ status: "submitted", version: 1 }],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([
        [{ id: ORG, role: "owner" }],
        [{ status: "accepted", version: 1 }],
      ]))),
      "CONFLICT",
    )
    await deniedCode(
      instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([
        [{ id: ORG, role: "owner" }],
        [{ status: "submitted", version: 1 }],
        [],
      ]))),
      "CONFLICT",
    )
  })

  it("covers lost and invalid audit leases plus failed state transitions", async () => {
    const instance = service()
    const staleClaim: OutboxClaim = { id: "outbox", leaseToken: "stale", attempt: 5, reconcileOnly: true }
    const fifthClaim = await instance.claimJobBoardAuditOutbox(context(makeDb([[
      { id: "outbox-5", attempt_count: 5, previous_attempt: 5 },
    ]])))
    expect(fifthClaim).toMatchObject({ attempt: 5, reconcileOnly: true })
    expect(await instance.readClaimedJobBoardAudit(staleClaim, context(makeDb([[{ id: null, deleted_at: null }]]))))
      .toEqual({ state: "invalid" })

    expect(await instance.acknowledgeJobBoardAudit(staleClaim, context(makeDb([])))).toBe(false)
    expect(await instance.deferJobBoardAudit(staleClaim, "INDEX_UNAVAILABLE", context(makeDb([])))).toBe(false)
    expect(await instance.quarantineJobBoardAudit(staleClaim, "SOURCE_INVALID", context(makeDb([])))).toBe(false)
  })
})
  
describe("Job Board transaction defaults and write failure branches", () => {
  it("requires an explicit module transaction for every public operation", async () => {
    const instance = service()
    const claim: OutboxClaim = { id: "outbox", leaseToken: "lease", attempt: 1, reconcileOnly: false }
    const operations = [
      () => instance.organizationListings(OWNER, ORG),
      () => instance.createListing(OWNER, ORG, LISTING_INPUT),
      () => instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT),
      () => instance.submitListing(OWNER, ORG, LISTING, 1),
      () => instance.closeListing(OWNER, ORG, LISTING, 1),
      () => instance.moderationQueue(MODERATOR),
      () => instance.moderateListing(MODERATOR, LISTING, "approve", 1, null),
      () => instance.candidatePreviews(PERSON, undefined),
      () => instance.fullListing(PERSON, LISTING),
      () => instance.candidateProfile(PERSON),
      () => instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT),
      () => instance.apply(PERSON, CANDIDATE, LISTING),
      () => instance.organizationApplications(OWNER, ORG, LISTING),
      // Cover the default empty Context branch as well as an explicit transaction.
      () => instance.organizationApplicationInbox(OWNER, ORG),
      () => instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing"),
      () => instance.claimJobBoardAuditOutbox(),
      () => instance.readClaimedJobBoardAudit(claim),
      () => instance.acknowledgeJobBoardAudit(claim),
      () => instance.deferJobBoardAudit(claim, "INDEX_UNAVAILABLE"),
      () => instance.quarantineJobBoardAudit(claim, "SOURCE_INVALID"),
    ]

    for (const operation of operations) {
      await deniedCode(operation(), "TRANSACTION_REQUIRED")
    }
  })

  it("persists nullable employment fields and classifies initial-profile conflicts safely", async () => {
    const instance = service()
    const nullableInput = {
      ...PROFILE_INPUT,
      employment_history: [{
        ...PROFILE_INPUT.employment_history[0],
        end_date: null,
        description: null,
      }],
    }
    const nullableDb = makeDb([
      [{ id: PERSON }], [], [{ version: 1 }], [{ id: "dajcpv_nullable" }], [],
      ...auditRows("dajbe_nullable_profile"),
    ])
    await instance.saveCandidateProfile(PERSON, CANDIDATE, nullableInput, context(nullableDb))
    const employmentInsert = nullableDb.execute.mock.calls.find(call =>
      String(call[0]).includes("insert into da_job_candidate_employment"),
    )
    expect(employmentInsert?.[1]?.[7]).toBeNull()
    expect(employmentInsert?.[1]?.[8]).toBeNull()

    const duplicateByMessage = Object.assign(
      new Error("duplicate key violates unique constraint da_job_candidate_profile_person_unique"),
      { code: "23503" },
    )
    const duplicateDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(duplicateByMessage),
    } as unknown as ReturnType<typeof makeDb>
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(duplicateDb)),
      "CONFLICT",
    )

    const duplicateByCode = Object.assign(
      new Error("synthetic profile insert race"),
      { code: "23505" },
    )
    const codeDuplicateDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(duplicateByCode),
    } as unknown as ReturnType<typeof makeDb>
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(codeDuplicateDb)),
      "CONFLICT",
    )

    const invalidVersionDb = makeDb([
      [{ id: PERSON }], [], [{ version: "not-a-number" }],
    ])
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(invalidVersionDb)),
      "CONFLICT",
    )

    const infrastructureFailure = new Error("synthetic profile database outage")
    const failedInsertDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(infrastructureFailure),
    } as unknown as ReturnType<typeof makeDb>
    await expect(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(failedInsertDb)),
    ).rejects.toBe(infrastructureFailure)

    const noMessageFailure = {
      message: undefined,
      toString: () => "synthetic profile database outage without a message property",
    }
    const noMessageDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(noMessageFailure),
    } as unknown as ReturnType<typeof makeDb>
    await expect(
      instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(noMessageDb)),
    ).rejects.toBe(noMessageFailure)
  })

  it("classifies duplicate application writes as an optimistic conflict without hiding other errors", async () => {
    const instance = service()
    const duplicate = new Error("duplicate key violates unique constraint da_job_application_person_listing_unique")
    const duplicateDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([{ id: "proof" }])
        .mockResolvedValueOnce([{ mobile_phone: "+905551112233" }])
        .mockResolvedValueOnce([{ id: "profile", version: 1, no_prior_experience: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }])
        .mockRejectedValueOnce(duplicate),
    } as unknown as ReturnType<typeof makeDb>
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(duplicateDb)), "CONFLICT")

    const infrastructureFailure = new Error("synthetic application database outage")
    const failedInsertDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([{ id: "proof" }])
        .mockResolvedValueOnce([{ mobile_phone: "+905551112233" }])
        .mockResolvedValueOnce([{ id: "profile", version: 1, no_prior_experience: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }])
        .mockRejectedValueOnce(infrastructureFailure),
    } as unknown as ReturnType<typeof makeDb>
    await expect(
      instance.apply(PERSON, CANDIDATE, LISTING, context(failedInsertDb)),
    ).rejects.toBe(infrastructureFailure)

    const noMessageFailure = {
      message: undefined,
      toString: () => "synthetic application database outage without a message property",
    }
    const noMessageDb = {
      execute: jest.fn()
        .mockResolvedValueOnce([{ id: PERSON }])
        .mockResolvedValueOnce([{ id: "proof" }])
        .mockResolvedValueOnce([{ mobile_phone: "+905551112233" }])
        .mockResolvedValueOnce([{ id: "profile", version: 1, no_prior_experience: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }])
        .mockRejectedValueOnce(noMessageFailure),
    } as unknown as ReturnType<typeof makeDb>
    await expect(
      instance.apply(PERSON, CANDIDATE, LISTING, context(noMessageDb)),
    ).rejects.toBe(noMessageFailure)
  })
})



describe("Job Board moderator identity and grant cardinality", () => {
  it.each([
    ["non-Staff role", { role: "member" }],
    ["invalid Person identifier", { personId: "invalid" }],
    ["missing actor identifier", { actorId: "" }],
    ["unsupported native actor type", { actorType: "service" }],
  ])("rejects a moderator with %s before querying staff grants", async (_label, overrides) => {
    const instance = service()
    const db = makeDb([])
    await deniedCode(
      instance.moderationQueue(
        { ...MODERATOR, ...overrides } as unknown as JobModeratorActor,
        context(db),
      ),
      "ACCESS_DENIED",
    )
    expect(db.execute).not.toHaveBeenCalled()
  })

  it("rejects ambiguous active moderator grant rows", async () => {
    const instance = service()
    const db = makeDb([[
      { id: "dastaff_grant_a" },
      { id: "dastaff_grant_b" },
    ]])
    await deniedCode(instance.moderationQueue(MODERATOR, context(db)), "ACCESS_DENIED")
    expect(db.execute).toHaveBeenCalledTimes(1)
    expect(db.execute.mock.calls[0][0]).toContain("g.task='job.moderate'")
    expect(db.execute.mock.calls[0][0]).toContain("g.resource='platform'")
  })
})
