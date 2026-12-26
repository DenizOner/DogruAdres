import { projectJobBoardAudit } from "../audit-envelope"
import { isValidJobDateOnly, validateJobListingInput } from "../service"

describe("Job Board listing validation", () => {
  const valid = {
    title: "Parça Satış Uzmanı",
    summary: "B2B yedek parça satış ekibi için.",
    description: "Müşteri taleplerinin yönetimi ve teklif hazırlanması.",
    employment_type: "full_time" as const,
    workplace_type: "hybrid" as const,
    location: "İstanbul",
  }

  it("normalizes accepted fields and keeps the allow-listed enum values", () => {
    expect(validateJobListingInput({ ...valid, title: "  Satış Uzmanı  " })).toMatchObject({
      ...valid,
      title: "Satış Uzmanı",
    })
  })

  it.each([
    { title: " ", message: "empty title" },
    { summary: "", message: "empty summary" },
    { description: " ", message: "empty description" },
    { location: "", message: "empty location" },
    { employment_type: "seasonal", message: "unsupported employment type" },
    { workplace_type: "anywhere", message: "unsupported workplace type" },
  ])("rejects invalid listing input ($message)", ({ message, ...override }) => {
    void message
    expect(() => validateJobListingInput({ ...valid, ...override } as typeof valid)).toThrow("INVALID_INPUT")
  })

  it("rejects overlong values rather than silently truncating data", () => {
    expect(() => validateJobListingInput({ ...valid, title: "x".repeat(161) })).toThrow("INVALID_INPUT")
    expect(() => validateJobListingInput({ ...valid, description: "x".repeat(12001) })).toThrow("INVALID_INPUT")
  })

  it("accepts only real calendar dates for candidate employment history", () => {
    expect(isValidJobDateOnly("2024-02-29")).toBe(true)
    expect(isValidJobDateOnly("2025-02-29")).toBe(false)
    expect(isValidJobDateOnly("2026-02-30")).toBe(false)
    expect(isValidJobDateOnly("2026-13-01")).toBe(false)
    expect(isValidJobDateOnly("2026/12/25")).toBe(false)
  })


  it("projects the minimum append-only audit envelope without copying private changes", () => {
    const projected = projectJobBoardAudit({
      id: "dajbe_event", module: "dogruadres-job-board", organization_id: "daorg_example",
      actor_person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
      role_context: "owner", action: "listing.created", resource: "job_listing",
      target_id: "dajob_example", occurred_at: new Date("2026-12-25T12:00:00.000Z"),
      changed_fields: { private_reason: "must-not-be-projected" },
    })
    expect(projected.source_module).toBe("dogruadres-job-board")
    expect(projected.action).toBe("listing.created")
    expect(JSON.stringify(projected)).not.toContain("must-not-be-projected")
  })

  it("fails closed for malformed, foreign, deleted and invalid-time audit source rows", () => {
    expect(() => projectJobBoardAudit(null)).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAudit([])).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAudit({
      id: "dajbe_event", module: "dogruadres-access", organization_id: "daorg_example",
      actor_person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
      role_context: "owner", action: "listing.created", resource: "job_listing",
      target_id: "dajob_example", occurred_at: new Date("2026-12-25T12:00:00.000Z"),
    })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    const valid = {
      id: "dajbe_event", module: "dogruadres-job-board", organization_id: "daorg_example",
      actor_person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
      role_context: "owner", action: "listing.created", resource: "job_listing",
      target_id: "dajob_example", occurred_at: new Date("2026-12-25T12:00:00.000Z"),
    }
    expect(() => projectJobBoardAudit({ ...valid, deleted_at: new Date() })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAudit({ ...valid, occurred_at: new Date(Number.NaN) })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(projectJobBoardAudit({ ...valid, occurred_at: "2026-12-25T12:00:00.000Z" }).occurred_at)
      .toBe("2026-12-25T12:00:00.000Z")
  })

  it("accepts only the approved Owner, Member, candidate and Staff role/action/scope combinations", () => {
    const base = {
      id: "dajbe_event", module: "dogruadres-job-board", organization_id: "daorg_example",
      actor_person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
      role_context: "owner", action: "listing.created", resource: "job_listing",
      target_id: "dajob_example", occurred_at: new Date("2026-12-25T12:00:00.000Z"),
    }
    const staff = projectJobBoardAudit({
      ...base, role_context: "platform_staff", action: "listing.approved",
    })
    expect(staff.actor.role_context).toBe("platform_staff")
    const candidateProfile = projectJobBoardAudit({
      ...base, organization_id: "platform", role_context: "candidate",
      action: "candidate_profile.updated", resource: "job_candidate_profile",
    })
    expect(candidateProfile.organization_id).toBe("platform")
    const candidateApplication = projectJobBoardAudit({
      ...base, role_context: "candidate", action: "application.submitted",
      resource: "job_application",
    })
    expect(candidateApplication.actor.role_context).toBe("candidate")
    const memberListing = projectJobBoardAudit({ ...base, role_context: "member" })
    expect(memberListing.actor.role_context).toBe("member")
    expect(() => projectJobBoardAudit({
      ...base, role_context: "platform_staff", action: "listing.created",
    })).toThrow("INVALID_JOB_BOARD_AUDIT_ENVELOPE")
    expect(() => projectJobBoardAudit({
      ...base, role_context: "candidate", action: "candidate_profile.updated",
      resource: "job_candidate_profile",
    })).toThrow("INVALID_JOB_BOARD_AUDIT_ENVELOPE")
    expect(() => projectJobBoardAudit({
      ...base, role_context: "member", action: "listing.approved",
    })).toThrow("INVALID_JOB_BOARD_AUDIT_ENVELOPE")
  })

  it("rejects a moderator action attributed to a non-staff actor", () => {
    expect(() => projectJobBoardAudit({
      id: "dajbe_event", module: "dogruadres-job-board", organization_id: "daorg_example",
      actor_person_id: "daprs_actor", actor_type: "user", actor_id: "usr_actor",
      role_context: "owner", action: "listing.approved", resource: "job_listing",
      target_id: "dajob_example", occurred_at: new Date("2026-12-25T12:00:00.000Z"),
    })).toThrow("INVALID_JOB_BOARD_AUDIT_ENVELOPE")
  })
})
