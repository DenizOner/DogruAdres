jest.mock("@medusajs/framework/utils", () => {
  const actual = jest.requireActual("@medusajs/framework/utils")
  return {
    ...actual,
    // Exercise the real service methods with an explicit SQL transaction
    // manager; no Medusa container or database process is required here.
    InjectTransactionManager: () => () => undefined,
    MedusaContext: () => () => undefined,
    MedusaService: () => class {},
  }
})

import JobBoardModuleService, { JobBoardError } from "../service"

const ORG = "daorg_unit"
const PERSON = "daprs_unit"
const LISTING = "dajob_unit"
const APP = "dajapp_unit"
const OWNER = {
  organizationId: ORG,
  personId: PERSON,
  actorType: "user" as const,
  actorId: "usr_unit",
  role: "owner" as const,
}
const MEMBER = {
  organizationId: ORG,
  personId: PERSON,
  actorType: "member" as const,
  actorId: "mem_unit",
  role: "member" as const,
}
const CANDIDATE = {
  personId: PERSON,
  actorType: "user" as const,
  actorId: "usr_unit",
}
const MODERATOR = {
  personId: PERSON,
  actorType: "user" as const,
  actorId: "usr_unit",
  role: "platform_staff" as const,
}
const LISTING_INPUT = {
  title: "Parça Satış Uzmanı",
  summary: "B2B yedek parça ekibi.",
  description: "Teklif ve müşteri taleplerini yönetir.",
  employment_type: "full_time" as const,
  workplace_type: "hybrid" as const,
  location: "İstanbul",
}
const PROFILE_INPUT = {
  summary: "Otomotiv satış deneyimi.",
  no_prior_experience: false,
  expected_version: 0,
  employment_history: [{
    employer_name: "Örnek Otomotiv",
    position_title: "Satış Danışmanı",
    start_date: "2023-01-01",
    end_date: "2024-06-30",
    description: "B2B satış",
  }],
}

type SqlDatabase = {
  execute: jest.Mock<Promise<unknown[]>, [string, unknown[]?]>
}

function makeDb(responses: unknown[][] = []): SqlDatabase {
  const queue = [...responses]
  return {
    execute: jest.fn(async (_sql: string, _params?: unknown[]) => queue.shift() ?? []),
  }
}

function context(db: SqlDatabase) {
  return { transactionManager: db } as any
}

function service() {
  return new JobBoardModuleService() as any
}

const ownerRow = () => [{ id: ORG, role: "owner", protected_owner: true }]
const memberRow = () => [{ id: ORG, role: "member", protected_owner: false }]
const auditWrites = () => [[], []]

function deniedCode(promise: Promise<unknown>, code: string) {
  return expect(promise).rejects.toMatchObject({ name: "JobBoardError", code })
}

function profileInput(overrides: Record<string, unknown> = {}) {
  return { ...PROFILE_INPUT, ...overrides } as any
}

function profilePersonRow() {
  return [{ id: PERSON }]
}

function proofRow() {
  return [{ id: "dajpp_proof" }]
}

function moderatorListingRow(overrides: Record<string, unknown> = {}) {
  return [{
    id: LISTING,
    organization_id: ORG,
    status: "pending_review",
    version: 1,
    organization_status: "active",
    platform_approved: true,
    ...overrides,
  }]
}

describe("Job Board service primitives and transaction boundary", () => {
  it("exposes a stable domain error contract", () => {
    const error = new JobBoardError("INVALID_INPUT")
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe("JobBoardError")
    expect(error.message).toBe("INVALID_INPUT")
    expect(error.code).toBe("INVALID_INPUT")
  })

  it("fails closed without a transaction manager or when SQL returns a non-array", async () => {
    const instance = service()
    await deniedCode(instance.organizationListings(OWNER, ORG), "ACCESS_DENIED")

    const noExecute = { transactionManager: {} }
    await deniedCode(instance.organizationListings(OWNER, ORG, noExecute), "ACCESS_DENIED")

    const malformed = { execute: jest.fn().mockResolvedValue({ rows: [] }) }
    await deniedCode(
      instance.organizationListings(OWNER, ORG, { transactionManager: malformed }),
      "ACCESS_DENIED",
    )
  })

  it("rejects an invalid Organization reference and a cross-Organization actor before SQL", async () => {
    const instance = service()
    const db = makeDb([])
    await deniedCode(instance.organizationListings(OWNER, "invalid", context(db)), "ACCESS_DENIED")
    await deniedCode(
      instance.organizationListings({ ...OWNER, organizationId: "daorg_other" }, ORG, context(db)),
      "ACCESS_DENIED",
    )
    expect(db.execute).not.toHaveBeenCalled()
  })

  it("requires exactly one live provisioned membership with a matching protected role", async () => {
    const instance = service()
    await deniedCode(instance.organizationListings(OWNER, ORG, context(makeDb([[]]))), "ACCESS_DENIED")
    await deniedCode(
      instance.organizationListings(OWNER, ORG, context(makeDb([[ownerRow()[0], ownerRow()[0]]]))),
      "ACCESS_DENIED",
    )
    await deniedCode(
      instance.organizationListings({ ...OWNER, role: "admin" }, ORG, context(makeDb(ownerRow()))),
      "ACCESS_DENIED",
    )
    await deniedCode(
      instance.organizationListings(OWNER, ORG, context(makeDb([[
        { id: ORG, role: "owner", protected_owner: false },
      ]]))),
      "ACCESS_DENIED",
    )
    const memberDb = makeDb([memberRow(), []])
    await instance.organizationListings(MEMBER, ORG, context(memberDb))
    expect(memberDb.execute).toHaveBeenCalledTimes(2)
    expect(memberDb.execute.mock.calls[0][0]).toContain("organization.provisioned")
  })

  it("requires a live valid Person and rejects duplicate Person rows", async () => {
    const instance = service()
    await deniedCode(instance.candidatePreviews("invalid", undefined, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.candidatePreviews(PERSON, undefined, context(makeDb([[]]))), "ACCESS_DENIED")
    await deniedCode(
      instance.candidatePreviews(PERSON, undefined, context(makeDb([[{ id: PERSON }, { id: PERSON }]]))),
      "ACCESS_DENIED",
    )
  })
})

describe("Job Board organization listing lifecycle", () => {
  it("lists only the selected Organization's live listings", async () => {
    const instance = service()
    const rows = [{ id: LISTING, title: LISTING_INPUT.title, status: "draft" }]
    const db = makeDb([ownerRow(), rows])
    await expect(instance.organizationListings(OWNER, ORG, context(db))).resolves.toEqual(rows)
    expect(db.execute.mock.calls[1][0]).toContain("where organization_id=? and deleted_at is null")
    expect(db.execute.mock.calls[1][1]).toEqual([ORG])
  })

  it("creates a normalized draft and writes source audit plus outbox in the same transaction", async () => {
    const instance = service()
    const db = makeDb([ownerRow(), [], ...auditWrites()])
    const result = await instance.createListing(
      OWNER,
      ORG,
      { ...LISTING_INPUT, title: "  Uzman  ", location: " İstanbul " },
      context(db),
    )
    expect(result).toMatchObject({
      id: expect.stringMatching(/^dajob_[0-9a-f]{32}$/),
      status: "draft",
      version: 1,
    })
    expect(db.execute).toHaveBeenCalledTimes(4)
    expect(db.execute.mock.calls[1][0]).toContain("insert into da_job_listing")
    expect(db.execute.mock.calls[1][1]).toEqual([
      result.id, ORG, "Uzman", LISTING_INPUT.summary, LISTING_INPUT.description,
      "full_time", "hybrid", "İstanbul", PERSON, PERSON,
    ])
    const audit = db.execute.mock.calls[2]
    expect(audit[0]).toContain("insert into da_job_audit_event")
    expect(audit[1][1]).toBe(ORG)
    expect(audit[1][6]).toBe("job.listing_created")
    expect(audit[1][9]).toContain("title")
    expect(db.execute.mock.calls[3][0]).toContain("insert into da_job_audit_outbox")
  })

  it("rejects invalid text and unsupported employment/workplace values", async () => {
    const instance = service()
    const invalidInputs = [
      { ...LISTING_INPUT, title: " " },
      { ...LISTING_INPUT, summary: "" },
      { ...LISTING_INPUT, description: null },
      { ...LISTING_INPUT, location: " " },
      { ...LISTING_INPUT, title: "x".repeat(161) + "y" },
      { ...LISTING_INPUT, summary: "x".repeat(501) },
      { ...LISTING_INPUT, description: "x".repeat(12001) },
      { ...LISTING_INPUT, employment_type: "casual" },
      { ...LISTING_INPUT, workplace_type: "anywhere" },
    ]
    for (const input of invalidInputs) {
      await deniedCode(
        instance.createListing(OWNER, ORG, input as any, context(makeDb([ownerRow()]))),
        "INVALID_INPUT",
      )
    }
  })

  it("updates a draft with an optimistic version and audits only changed field names", async () => {
    const instance = service()
    const db = makeDb([
      ownerRow(),
      [{ status: "draft", version: 1 }],
      [{ status: "draft", version: 2 }],
      ...auditWrites(),
    ])
    await expect(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(db)))
      .resolves.toMatchObject({ id: LISTING, status: "draft", version: 2 })
    expect(db.execute.mock.calls[2][1]).toContain(1)
    expect(db.execute.mock.calls[3][0]).toContain("insert into da_job_audit_event")
    expect(db.execute.mock.calls[3][1][9]).toContain("description")
  })

  it("returns a published listing to moderation after a material edit", async () => {
    const instance = service()
    const db = makeDb([
      ownerRow(),
      [{ status: "published", version: 4 }],
      [{ status: "pending_review", version: 5 }],
      ...auditWrites(),
    ])
    await expect(instance.updateListing(OWNER, ORG, LISTING, 4, LISTING_INPUT, context(db)))
      .resolves.toMatchObject({ status: "pending_review", version: 5 })
    expect(db.execute.mock.calls[2][1][6]).toBe("pending_review")
    expect(db.execute.mock.calls[2][0]).toContain("published_at=case when ?='pending_review' then null")
  })

  it("rejects invalid ID/version, missing rows, stale versions, locked states and write races", async () => {
    const instance = service()
    await deniedCode(instance.updateListing(OWNER, ORG, "invalid", 1, LISTING_INPUT, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 0, LISTING_INPUT, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1.5, LISTING_INPUT, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(makeDb([ownerRow(), []]))), "NOT_FOUND")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 2, LISTING_INPUT, context(makeDb([ownerRow(), [{ status: "draft", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(makeDb([ownerRow(), [{ status: "pending_review", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.updateListing(OWNER, ORG, LISTING, 1, LISTING_INPUT, context(makeDb([
      ownerRow(), [{ status: "draft", version: 1 }], [],
    ]))), "CONFLICT")
  })

  it("submits complete drafts or rejected/closed listings for moderation", async () => {
    const instance = service()
    for (const status of ["draft", "rejected", "closed"]) {
      const db = makeDb([ownerRow(), [{ version: 2 }], ...auditWrites()])
      await expect(instance.submitListing(OWNER, ORG, LISTING, 1, context(db)))
        .resolves.toMatchObject({ id: LISTING, status: "pending_review", version: 2 })
      expect(db.execute.mock.calls[1][0]).toContain("status in ('draft','rejected','closed')")
    }
  })

  it("rejects invalid submit IDs/versions and stale or disallowed transitions", async () => {
    const instance = service()
    await deniedCode(instance.submitListing(OWNER, ORG, "invalid", 1, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.submitListing(OWNER, ORG, LISTING, 0, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.submitListing(OWNER, ORG, LISTING, 1, context(makeDb([ownerRow(), []]))), "CONFLICT")
  })

  it("closes only published listings with a matching version", async () => {
    const instance = service()
    const db = makeDb([ownerRow(), [{ version: 3 }], ...auditWrites()])
    await expect(instance.closeListing(OWNER, ORG, LISTING, 2, context(db)))
      .resolves.toMatchObject({ id: LISTING, status: "closed", version: 3 })
    expect(db.execute.mock.calls[1][0]).toContain("status='published'")
  })

  it("rejects invalid close IDs/versions and unsuccessful close writes", async () => {
    const instance = service()
    await deniedCode(instance.closeListing(OWNER, ORG, "invalid", 1, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.closeListing(OWNER, ORG, LISTING, 0, context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.closeListing(OWNER, ORG, LISTING, 1, context(makeDb([ownerRow(), []]))), "CONFLICT")
  })
})

describe("Job Board moderation state machine", () => {
  it("returns only the eligible provisioned-Organization moderation queue", async () => {
    const instance = service()
    const rows = [{ id: LISTING, organization_id: ORG, status: "pending_review" }]
    const db = makeDb([rows])
    await expect(instance.moderationQueue(MODERATOR, context(db))).resolves.toEqual(rows)
    expect(db.execute.mock.calls[0][0]).toContain("organization.provisioned")
    expect(db.execute.mock.calls[0][0]).toContain("order by case l.status")
    await deniedCode(instance.moderationQueue({ ...MODERATOR, personId: "invalid" }, context(makeDb([]))), "ACCESS_DENIED")
  })

  it("approves only a current pending-review listing from an active provisioned Organization", async () => {
    const instance = service()
    const db = makeDb([
      moderatorListingRow(),
      [{ version: 2 }],
      ...auditWrites(),
    ])
    await expect(instance.moderateListing(MODERATOR, LISTING, "approve", 1, null, context(db)))
      .resolves.toMatchObject({ id: LISTING, status: "published", version: 2 })
    expect(db.execute.mock.calls[1][0]).toContain("published_at=case")
    expect(db.execute.mock.calls[2][1][6]).toBe("job.listing_approve")
  })

  it("rejects, suspends and removes only the documented source states", async () => {
    const instance = service()
    const decisions = [
      { action: "reject" as const, sourceStatus: "pending_review", resultStatus: "rejected" },
      { action: "suspend" as const, sourceStatus: "published", resultStatus: "suspended" },
      { action: "remove" as const, sourceStatus: "published", resultStatus: "removed" },
      { action: "remove" as const, sourceStatus: "suspended", resultStatus: "removed" },
      { action: "remove" as const, sourceStatus: "closed", resultStatus: "removed" },
    ]
    for (const item of decisions) {
      const db = makeDb([
        moderatorListingRow({ status: item.sourceStatus, version: 7 }),
        [{ version: 8 }],
        ...auditWrites(),
      ])
      await expect(instance.moderateListing(
        MODERATOR, LISTING, item.action, 7, "Gerekçeli platform kararı.", context(db),
      )).resolves.toMatchObject({ status: item.resultStatus, version: 8 })
    }
  })

  it("requires a reason for destructive moderation decisions", async () => {
    const instance = service()
    for (const [decision, reason] of [
      ["reject", null], ["reject", "no"], ["suspend", "x".repeat(501)], ["remove", " "],
    ] as const) {
      await deniedCode(instance.moderateListing(
        MODERATOR, LISTING, decision, 1, reason, context(makeDb([])),
      ), "INVALID_INPUT")
    }
  })

  it("rejects invalid IDs, stale versions, missing rows and non-canonical Organizations", async () => {
    const instance = service()
    await deniedCode(instance.moderateListing(MODERATOR, "invalid", "approve", 1, null, context(makeDb([]))), "INVALID_INPUT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 0, null, context(makeDb([]))), "INVALID_INPUT")
    await deniedCode(instance.moderateListing(MODERATOR, LISTING, "approve", 1, null, context(makeDb([[]]))), "NOT_FOUND")
    await deniedCode(instance.moderateListing(
      MODERATOR, LISTING, "approve", 2, null,
      context(makeDb([moderatorListingRow({ version: 1 })])),
    ), "CONFLICT")
    await deniedCode(instance.moderateListing(
      MODERATOR, LISTING, "approve", 1, null,
      context(makeDb([moderatorListingRow({ platform_approved: false })])),
    ), "ACCESS_DENIED")
    await deniedCode(instance.moderateListing(
      MODERATOR, LISTING, "approve", 1, null,
      context(makeDb([moderatorListingRow({ organization_status: "suspended" })])),
    ), "ACCESS_DENIED")
    await deniedCode(instance.moderateListing(
      MODERATOR, LISTING, "suspend", 1, "Valid reason",
      context(makeDb([moderatorListingRow({ status: "pending_review" })])),
    ), "CONFLICT")
    await deniedCode(instance.moderateListing(
      MODERATOR, LISTING, "approve", 1, null,
      context(makeDb([moderatorListingRow(), []])),
    ), "CONFLICT")
  })
})

describe("Job Board candidate disclosure and profile data", () => {
  it("returns only published preview rows for a live Person and safely normalizes search", async () => {
    const instance = service()
    const rows = [{ id: LISTING, title: LISTING_INPUT.title, summary: LISTING_INPUT.summary }]
    const db = makeDb([profilePersonRow(), rows])
    await expect(instance.candidatePreviews(PERSON, "  Uzman  ", context(db))).resolves.toEqual(rows)
    expect(db.execute.mock.calls[1][1]).toEqual(["Uzman", "Uzman", "Uzman", "Uzman"])
    expect(db.execute.mock.calls[1][0]).not.toContain("description")
    const noQuery = makeDb([profilePersonRow(), rows])
    await instance.candidatePreviews(PERSON, undefined, context(noQuery))
    expect(noQuery.execute.mock.calls[1][1]).toEqual(["", "", "", ""])
    await deniedCode(instance.candidatePreviews("invalid", undefined, context(makeDb([]))), "ACCESS_DENIED")
  })

  it("requires current real-person proof before returning full listing details", async () => {
    const instance = service()
    await deniedCode(instance.fullListing(PERSON, LISTING, context(makeDb([profilePersonRow(), []]))), "REAL_PERSON_IDENTITY_REQUIRED")
    const full = { id: LISTING, description: LISTING_INPUT.description }
    const db = makeDb([profilePersonRow(), proofRow(), [full]])
    await expect(instance.fullListing(PERSON, LISTING, context(db))).resolves.toEqual(full)
    await deniedCode(instance.fullListing(PERSON, "invalid", context(makeDb([profilePersonRow(), proofRow()]))), "INVALID_INPUT")
    await deniedCode(instance.fullListing(PERSON, LISTING, context(makeDb([profilePersonRow(), proofRow(), []]))), "NOT_FOUND")
  })

  it("returns an empty profile and ordered history, rejecting duplicate active profiles", async () => {
    const instance = service()
    await expect(instance.candidateProfile(PERSON, context(makeDb([profilePersonRow(), []]))))
      .resolves.toEqual({ profile: null, employment_history: [] })
    const profile = { id: "dajcp_unit", version: 2, summary: "Deneyim" }
    const history = [{ id: "dajce_unit", employer_name: "Örnek Otomotiv" }]
    const db = makeDb([profilePersonRow(), [profile], history])
    await expect(instance.candidateProfile(PERSON, context(db)))
      .resolves.toEqual({ profile, employment_history: history })
    expect(db.execute.mock.calls[2][1]).toEqual([profile.id, PERSON])
    await deniedCode(
      instance.candidateProfile(PERSON, context(makeDb([profilePersonRow(), [profile, profile]]))),
      "ACCESS_DENIED",
    )
  })

  it("creates a first profile with no prior experience and privacy-safe audit field names", async () => {
    const instance = service()
    const input = {
      summary: null,
      no_prior_experience: true,
      expected_version: 0,
      employment_history: [],
    }
    const db = makeDb([profilePersonRow(), [], [{ version: 1 }], ...auditWrites()])
    const result = await instance.saveCandidateProfile(PERSON, CANDIDATE, input, context(db))
    expect(result).toMatchObject({ id: expect.stringMatching(/^dajcp_/), version: 1, profile_completed: true })
    expect(db.execute).toHaveBeenCalledTimes(5)
    expect(db.execute.mock.calls[2][1][2]).toBeNull()
    expect(db.execute.mock.calls.some(([sql]) => String(sql).includes("insert into da_job_candidate_employment"))).toBe(false)
    const audit = db.execute.mock.calls[3]
    expect(audit[1][6]).toBe("job.candidate_profile_updated")
    expect(audit[1][9]).toContain("employment_history")
    expect(audit[1][9]).not.toContain("Örnek Otomotiv")
  })

  it("creates structured employment rows with nullable dates/descriptions", async () => {
    const instance = service()
    const input = profileInput({
      employment_history: [{
        employer_name: "Örnek Otomotiv",
        position_title: "Satış Danışmanı",
        start_date: "2023-01-01",
        end_date: null,
        description: null,
      }],
    })
    const db = makeDb([profilePersonRow(), [], [{ version: 1 }], [], ...auditWrites()])
    const result = await instance.saveCandidateProfile(PERSON, CANDIDATE, input, context(db))
    expect(result.version).toBe(1)
    const insert = db.execute.mock.calls.find(([sql]) => String(sql).includes("insert into da_job_candidate_employment"))
    expect(insert?.[1]?.[6]).toBeNull()
    expect(insert?.[1]?.[7]).toBeNull()
    expect(insert?.[1]?.[8]).toBe(0)
  })

  it("updates a profile using optimistic locking and soft-replaces employment history", async () => {
    const instance = service()
    const input = profileInput({ expected_version: 1, summary: "Yeni özet" })
    const db = makeDb([
      profilePersonRow(),
      [{ id: "dajcp_existing", version: 1 }],
      [{ version: 2 }],
      [],
      [],
      ...auditWrites(),
    ])
    await expect(instance.saveCandidateProfile(PERSON, CANDIDATE, input, context(db)))
      .resolves.toMatchObject({ id: "dajcp_existing", version: 2, profile_completed: true })
    expect(db.execute.mock.calls[3][0]).toContain("update da_job_candidate_employment set deleted_at")
    expect(db.execute.mock.calls[4][0]).toContain("insert into da_job_candidate_employment")
  })

  it("rejects incomplete, contradictory, oversized and invalid employment history", async () => {
    const instance = service()
    const candidates = [
      [{ ...PROFILE_INPUT, no_prior_experience: true }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [] }, "PROFILE_INCOMPLETE"],
      [{ ...PROFILE_INPUT, summary: "" }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], employer_name: " " }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], position_title: "" }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], start_date: "2023-02-30" }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], end_date: "2022-12-31" }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], end_date: "2024-13-01" }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: [{ ...PROFILE_INPUT.employment_history[0], description: "x".repeat(1001) }] }, "INVALID_INPUT"],
      [{ ...PROFILE_INPUT, employment_history: Array.from({ length: 31 }, () => PROFILE_INPUT.employment_history[0]) }, "INVALID_INPUT"],
    ] as const
    for (const [input, code] of candidates) {
      await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, input as any, context(makeDb([profilePersonRow()]))), code)
    }
    await deniedCode(
      instance.saveCandidateProfile(PERSON, { ...CANDIDATE, personId: "daprs_other" }, PROFILE_INPUT, context(makeDb([profilePersonRow()]))),
      "INVALID_INPUT",
    )
    await deniedCode(
      instance.saveCandidateProfile(PERSON, CANDIDATE, profileInput({ expected_version: -1 }), context(makeDb([profilePersonRow()]))),
      "INVALID_INPUT",
    )
  })

  it("rejects stale/duplicate profiles and failed update cardinality", async () => {
    const instance = service()
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, profileInput({ expected_version: 1 }), context(makeDb([
      profilePersonRow(), [],
    ]))), "CONFLICT")
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, profileInput({ expected_version: 1 }), context(makeDb([
      profilePersonRow(), [{ id: "profile", version: 2 }],
    ]))), "CONFLICT")
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, profileInput({ expected_version: 1 }), context(makeDb([
      profilePersonRow(), [{ id: "profile", version: 1 }], [],
    ]))), "CONFLICT")
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, profileInput({ expected_version: 1 }), context(makeDb([
      profilePersonRow(), [{ id: "profile", version: 1 }, { id: "profile-2", version: 1 }],
    ]))), "CONFLICT")
  })

  it("requires a single inserted profile version row and maps unique first-write races", async () => {
    const instance = service()
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(makeDb([
      profilePersonRow(), [], [],
    ]))), "CONFLICT")

    const unique = Object.assign(new Error("duplicate key violates unique constraint"), { code: "23505" })
    const raceDb = {
      execute: jest.fn()
        .mockResolvedValueOnce(profilePersonRow())
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(unique),
    }
    await deniedCode(instance.saveCandidateProfile(PERSON, CANDIDATE, PROFILE_INPUT, context(raceDb)), "CONFLICT")
  })
})

describe("Job Board application lifecycle", () => {
  const applicationPrerequisites = (overrides: {
    person?: unknown[]
    proof?: unknown[]
    phone?: unknown[]
    profile?: unknown[]
    employment?: unknown[]
    listing?: unknown[]
  } = {}) => [
    overrides.person ?? profilePersonRow(),
    overrides.proof ?? proofRow(),
    overrides.phone ?? [{ mobile_phone: "+905551112233" }],
    overrides.profile ?? [{ id: "dajcp_profile", version: 2, no_prior_experience: true }],
    overrides.employment ?? [],
    overrides.listing ?? [{ id: LISTING, organization_id: ORG }],
  ]

  it("submits a candidate application only after identity, phone and completed-profile gates", async () => {
    const instance = service()
    const db = makeDb([...applicationPrerequisites(), [], ...auditWrites()])
    const result = await instance.apply(PERSON, CANDIDATE, LISTING, context(db))
    expect(result).toMatchObject({ id: expect.stringMatching(/^dajapp_/), status: "submitted" })
    expect(db.execute.mock.calls[6][0]).toContain("insert into da_job_application")
    expect(db.execute.mock.calls[6][1]).toContain(2)
    expect(db.execute.mock.calls[7][0]).toContain("insert into da_job_audit_event")
    expect(db.execute.mock.calls[7][1][6]).toBe("job.application_submitted")
  })

  it("requires verified identity, a valid phone, complete profile, experience and a published listing", async () => {
    const instance = service()
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), [],
    ]))), "REAL_PERSON_IDENTITY_REQUIRED")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), proofRow(), [{ mobile_phone: null }],
    ]))), "PHONE_REQUIRED")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), proofRow(), [{ mobile_phone: "not-a-phone" }],
    ]))), "PHONE_REQUIRED")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), proofRow(), [{ mobile_phone: "+905551112233" }], [],
    ]))), "PROFILE_INCOMPLETE")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), proofRow(), [{ mobile_phone: "+905551112233" }],
      [{ id: "profile", version: 1, no_prior_experience: false }], [],
    ]))), "PROFILE_INCOMPLETE")
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(makeDb([
      profilePersonRow(), proofRow(), [{ mobile_phone: "+905551112233" }],
      [{ id: "profile", version: 1, no_prior_experience: true }], [],
      [],
    ]))), "NOT_FOUND")
    await deniedCode(instance.apply("invalid", CANDIDATE, LISTING, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.apply(PERSON, { ...CANDIDATE, personId: "daprs_other" }, LISTING, context(makeDb([
      profilePersonRow(),
    ]))), "ACCESS_DENIED")
  })

  it("maps duplicate applications to conflict but preserves unrelated database failures", async () => {
    const instance = service()
    const duplicate = Object.assign(new Error("duplicate key violates unique constraint"), { code: "23505" })
    const duplicateDb = {
      execute: jest.fn()
        .mockResolvedValueOnce(profilePersonRow())
        .mockResolvedValueOnce(proofRow())
        .mockResolvedValueOnce([{ mobile_phone: "+905551112233" }])
        .mockResolvedValueOnce([{ id: "profile", version: 2, no_prior_experience: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }])
        .mockRejectedValueOnce(duplicate),
    }
    await deniedCode(instance.apply(PERSON, CANDIDATE, LISTING, context(duplicateDb)), "CONFLICT")

    const outage = new Error("database unavailable")
    const outageDb = {
      execute: jest.fn()
        .mockResolvedValueOnce(profilePersonRow())
        .mockResolvedValueOnce(proofRow())
        .mockResolvedValueOnce([{ mobile_phone: "+905551112233" }])
        .mockResolvedValueOnce([{ id: "profile", version: 2, no_prior_experience: true }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: LISTING, organization_id: ORG }])
        .mockRejectedValueOnce(outage),
    }
    await expect(instance.apply(PERSON, CANDIDATE, LISTING, context(outageDb))).rejects.toBe(outage)
  })

  it("does not permit a candidate to apply with another Person identity", async () => {
    const instance = service()
    await deniedCode(instance.apply(PERSON, { ...CANDIDATE, personId: "daprs_other" }, LISTING, context(makeDb([profilePersonRow()]))), "ACCESS_DENIED")
  })
})

describe("Job Board Organization applications", () => {
  it("reads listing-scoped applications and the whole Organization inbox only for authorized members", async () => {
    const instance = service()
    const listingRows = [{ id: APP, listing_id: LISTING, status: "submitted" }]
    const listingDb = makeDb([ownerRow(), listingRows])
    await expect(instance.organizationApplications(OWNER, ORG, LISTING, context(listingDb))).resolves.toEqual(listingRows)
    expect(listingDb.execute.mock.calls[1][1]).toEqual([ORG, LISTING])
    const inboxRows = [{ id: APP, listing_title: LISTING_INPUT.title, status: "reviewing" }]
    const inboxDb = makeDb([ownerRow(), inboxRows])
    await expect(instance.organizationApplicationInbox(OWNER, ORG, context(inboxDb))).resolves.toEqual(inboxRows)
    expect(inboxDb.execute.mock.calls[1][0]).toContain("where a.organization_id=? and a.deleted_at is null")
  })

  it("rejects cross-Organization, malformed listing and missing memberships", async () => {
    const instance = service()
    await deniedCode(instance.organizationApplications(OWNER, "daorg_other", LISTING, context(makeDb([]))), "ACCESS_DENIED")
    await deniedCode(instance.organizationApplications(OWNER, ORG, "invalid", context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.organizationApplicationInbox(OWNER, ORG, context(makeDb([[]]))), "ACCESS_DENIED")
  })

  it("updates only valid application status transitions with optimistic locking and audit", async () => {
    const instance = service()
    const db = makeDb([
      ownerRow(),
      [{ status: "submitted", version: 1 }],
      [{ version: 2, listing_id: LISTING, person_id: PERSON }],
      ...auditWrites(),
    ])
    await expect(instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(db)))
      .resolves.toMatchObject({ id: APP, status: "reviewing", version: 2 })
    expect(db.execute.mock.calls[2][0]).toContain("where id=? and organization_id=? and version=?")
    expect(db.execute.mock.calls[3][1][6]).toBe("job.application_reviewing")
  })

  it("rejects invalid IDs/versions, missing rows, stale writes and invalid transitions", async () => {
    const instance = service()
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, "invalid", 1, "reviewing", context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 0, "reviewing", context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 1.2, "reviewing", context(makeDb([ownerRow()]))), "INVALID_INPUT")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([ownerRow(), []]))), "NOT_FOUND")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 2, "reviewing", context(makeDb([ownerRow(), [{ status: "submitted", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([ownerRow(), [{ status: "accepted", version: 1 }]]))), "CONFLICT")
    await deniedCode(instance.updateApplicationStatus(OWNER, ORG, APP, 1, "reviewing", context(makeDb([ownerRow(), [{ status: "submitted", version: 1 }], []]))), "CONFLICT")
  })
})

describe("Job Board durable audit outbox", () => {
  const claim = { id: "dajobx_unit", leaseToken: "lease-unit", attempt: 2 }

  it("claims due work with a fenced lease and marks exhausted work reconciliation-only", async () => {
    const instance = service()
    const db = makeDb([[{ id: claim.id, attempt_count: 2, previous_attempt: 1 }]])
    await expect(instance.claimJobBoardAuditOutbox(context(db))).resolves.toMatchObject({
      id: claim.id, attempt: 2, reconcileOnly: false, leaseToken: expect.stringMatching(/^[0-9a-f]{32}$/),
    })
    expect(db.execute.mock.calls[0][0]).toContain("for update skip locked")
    const exhausted = await instance.claimJobBoardAuditOutbox(context(makeDb([[
      { id: claim.id, attempt_count: 5, previous_attempt: 5 },
    ]])))
    expect(exhausted).toMatchObject({ attempt: 5, reconcileOnly: true })
    await expect(instance.claimJobBoardAuditOutbox(context(makeDb([])))).resolves.toBeNull()
  })

  it("distinguishes lost, invalid and valid claimed audit source rows", async () => {
    const instance = service()
    await expect(instance.readClaimedJobBoardAudit(claim, context(makeDb([]))))
      .resolves.toEqual({ state: "lost" })
    await expect(instance.readClaimedJobBoardAudit(claim, context(makeDb([[
      { id: null, deleted_at: null },
    ]])))).resolves.toEqual({ state: "invalid" })
    await expect(instance.readClaimedJobBoardAudit(claim, context(makeDb([[
      { id: "dajev_source", deleted_at: new Date() },
    ]])))).resolves.toEqual({ state: "invalid" })
    const event = { id: "dajev_source", action: "job.listing_created", deleted_at: null }
    await expect(instance.readClaimedJobBoardAudit(claim, context(makeDb([[event]]))))
      .resolves.toEqual({ state: "valid", event })
  })

  it("acknowledges, defers and quarantines only the current live lease", async () => {
    const instance = service()
    await expect(instance.acknowledgeJobBoardAudit(claim, context(makeDb([[{ id: claim.id }]])))).resolves.toBe(true)
    await expect(instance.acknowledgeJobBoardAudit(claim, context(makeDb([])))).resolves.toBe(false)
    const deferred = makeDb([[{ id: claim.id }]])
    await expect(instance.deferJobBoardAudit(claim, "INDEX_UNAVAILABLE", context(deferred))).resolves.toBe(true)
    expect(deferred.execute.mock.calls[0][1][0]).toBeGreaterThan(0)
    expect(deferred.execute.mock.calls[0][1][1]).toBe("INDEX_UNAVAILABLE")
    await expect(instance.deferJobBoardAudit(claim, "INDEX_UNAVAILABLE", context(makeDb([])))).resolves.toBe(false)
    await expect(instance.quarantineJobBoardAudit(claim, "SOURCE_INVALID", context(makeDb([[{ id: claim.id }]])))).resolves.toBe(true)
    await expect(instance.quarantineJobBoardAudit(claim, "SOURCE_INVALID", context(makeDb([])))).resolves.toBe(false)
  })
})
