import { projectJobBoardAuditEvent } from "../envelope"
import AuditIndexModuleService from "../service"

const source = {
  id: "dajbe_test",
  module: "dogruadres-job-board",
  organization_id: "daorg_company",
  actor_person_id: "daprs_actor",
  actor_type: "user",
  actor_id: "usr_actor",
  role_context: "owner",
  action: "listing.created",
  resource: "job_listing",
  target_id: "dajob_listing",
  occurred_at: new Date("2026-12-25T12:00:00.000Z"),
  deleted_at: null,
  changed_fields: { private_reason: "DO_NOT_COPY_TO_TIMELINE", description: "private full text" },
}

describe("Job Board audit-index contract", () => {
  it("accepts the canonical ISO timestamp form as well as Date values", () => {
    const occurredAt = "2026-12-25T12:00:00.000Z"
    const projected = projectJobBoardAuditEvent({ ...source, occurred_at: occurredAt })
    expect(projected.occurred_at).toBe(occurredAt)
  })

  it("projects only the canonical identity and approved timeline fields", () => {
    const projected = projectJobBoardAuditEvent(source)
    expect(projected).toMatchObject({
      source_module: "dogruadres-job-board",
      source_event_id: "dajbe_test",
      organization_id: "daorg_company",
      action: "listing.created",
      resource: "job_listing",
      target_id: "dajob_listing",
    })
    expect(JSON.stringify(projected)).not.toContain("DO_NOT_COPY_TO_TIMELINE")
    expect(JSON.stringify(projected)).not.toContain("private full text")
  })

  it("rejects a platform moderation event attributed to a company Owner", () => {
    expect(() => projectJobBoardAuditEvent({
      ...source,
      action: "listing.approved",
      role_context: "owner",
    })).toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
  })

  it("accepts Person-owned candidate profile evidence only in platform scope", () => {
    const projected = projectJobBoardAuditEvent({
      ...source,
      organization_id: "platform",
      actor_person_id: "daprs_candidate",
      actor_id: "usr_candidate",
      role_context: "candidate",
      action: "candidate_profile.updated",
      resource: "job_candidate_profile",
      target_id: "dajcp_profile",
    })
    expect(projected.organization_id).toBe("platform")
  })

  it("accepts platform moderation and candidate application source events with their exact role scopes", () => {
    const staff = projectJobBoardAuditEvent({
      ...source,
      role_context: "platform_staff",
      action: "listing.approved",
    })
    expect(staff.actor.role_context).toBe("platform_staff")
    const candidateApplication = projectJobBoardAuditEvent({
      ...source,
      role_context: "candidate",
      action: "application.submitted",
      resource: "job_application",
    })
    expect(candidateApplication.actor.role_context).toBe("candidate")
    expect(candidateApplication.resource).toBe("job_application")
    const memberListing = projectJobBoardAuditEvent({
      ...source,
      role_context: "member",
      action: "listing.closed",
    })
    expect(memberListing.actor.role_context).toBe("member")
  })

  it("rejects resource mismatches, malformed scopes, unsupported actions and invalid source shapes", () => {
    expect(() => projectJobBoardAuditEvent(null)).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAuditEvent([])).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAuditEvent({ ...source, action: "listing.created", resource: "job_application" }))
      .toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
    expect(() => projectJobBoardAuditEvent({ ...source, role_context: "platform_staff", action: "listing.created" }))
      .toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
    expect(() => projectJobBoardAuditEvent({ ...source, role_context: "platform_staff", organization_id: "platform", action: "listing.approved" }))
      .toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
    expect(() => projectJobBoardAuditEvent({
      ...source, role_context: "candidate", action: "candidate_profile.updated", organization_id: "daorg_company",
      resource: "job_candidate_profile",
    })).toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
    expect(() => projectJobBoardAuditEvent({
      ...source, role_context: "member", action: "listing.approved",
    })).toThrow("INVALID_AUDIT_INDEX_ENVELOPE")
    expect(() => projectJobBoardAuditEvent({ ...source, occurred_at: new Date(Number.NaN) }))
      .toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
  })

  it("rejects deleted or foreign-module source rows", () => {
    expect(() => projectJobBoardAuditEvent({ ...source, deleted_at: new Date() })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAuditEvent({ ...source, module: "dogruadres-access" })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
  })
})


describe("Job Board Audit Index service adapters", () => {
  it("inspects a real projected envelope inside the index-owned transaction", async () => {
    const service: any = Object.create(AuditIndexModuleService.prototype)
    const transaction = { execute: jest.fn().mockResolvedValue([]) }
    const context = { transactionManager: transaction }
    service.listAuditIndexEntries = jest.fn().mockResolvedValue([])
    const result = await service.inspectJobBoardAuditEvent(source, context)
    expect(result).toBe("missing")
    expect(transaction.execute).toHaveBeenCalledWith(
      expect.stringContaining("pg_advisory_xact_lock"),
      [expect.stringContaining("dogruadres-job-board")],
    )
    expect(service.listAuditIndexEntries).toHaveBeenCalledWith(
      { source_module:"dogruadres-job-board", source_event_id:"dajbe_test" },
      { withDeleted:true },
      context,
    )
  })

  it("persists the projected Job Board envelope through the idempotent index writer", async () => {
    const service: any = Object.create(AuditIndexModuleService.prototype)
    const transaction = { execute: jest.fn().mockResolvedValue([]) }
    const context = { transactionManager: transaction }
    const entry = { id:"daai_job_board",source_module:"dogruadres-job-board",source_event_id:"dajbe_test" }
    service.listAuditIndexEntries = jest.fn().mockResolvedValue([])
    service.createAuditIndexEntries = jest.fn().mockResolvedValue([entry])
    const result = await service.indexJobBoardAuditEvent(source, context)
    expect(result).toEqual({ entry,created:true })
    expect(service.createAuditIndexEntries).toHaveBeenCalledWith([
      expect.objectContaining({
        source_module:"dogruadres-job-board",source_event_id:"dajbe_test",
        organization_id:"daorg_company",actor_person_id:"daprs_actor",
        action:"listing.created",resource:"job_listing",target_id:"dajob_listing",
      }),
    ],context)
  })

  it("does not create a second index row when a matching source identity already exists", async () => {
    const service: any = Object.create(AuditIndexModuleService.prototype)
    const transaction = { execute: jest.fn().mockResolvedValue([]) }
    const context = { transactionManager: transaction }
    const envelope = projectJobBoardAuditEvent(source)
    const existing = {
      id:"daai_job_board",source_module:envelope.source_module,
      source_event_id:envelope.source_event_id,organization_id:envelope.organization_id,
      actor_person_id:envelope.actor.person_id,actor_type:envelope.actor.type,actor_id:envelope.actor.id,
      action:envelope.action,resource:envelope.resource,target_id:envelope.target_id,
      occurred_at:new Date(envelope.occurred_at),envelope_version:envelope.version,
      // Idempotency requires the persisted envelope and projection columns to
      // match, not merely the source identity.
      envelope,deleted_at:null,indexed_at:new Date(envelope.occurred_at),
    }
    service.listAuditIndexEntries = jest.fn().mockResolvedValue([existing])
    service.createAuditIndexEntries = jest.fn()
    const result = await service.indexJobBoardAuditEvent(source,context)
    expect(result).toEqual({ entry:existing,created:false })
    expect(service.createAuditIndexEntries).not.toHaveBeenCalled()
  })
})
