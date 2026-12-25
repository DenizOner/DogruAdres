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

  it("rejects deleted or foreign-module source rows", () => {
    expect(() => projectJobBoardAuditEvent({ ...source, deleted_at: new Date() })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
    expect(() => projectJobBoardAuditEvent({ ...source, module: "dogruadres-access" })).toThrow("INVALID_JOB_BOARD_AUDIT_SOURCE")
  })
})


describe("Job Board Audit Index service adapters", () => {
  it("routes Job Board inspection through the shared projection comparator", async () => {
    const service: any = Object.create(AuditIndexModuleService.prototype)
    const inspect = jest.spyOn(service, "inspectEnvelope_").mockResolvedValue("missing")
    const result = await service.inspectJobBoardAuditEvent(source, { transactionManager: {} })
    expect(result).toBe("missing")
    expect(inspect).toHaveBeenCalledWith(projectJobBoardAuditEvent(source), { transactionManager: {} })
  })

  it("routes Job Board persistence through the shared idempotent index writer", async () => {
    const service: any = Object.create(AuditIndexModuleService.prototype)
    const entry = { id: "daai_job_board" }
    const index = jest.spyOn(service, "indexEnvelope_").mockResolvedValue({ entry, created: true })
    const result = await service.indexJobBoardAuditEvent(source, { transactionManager: {} })
    expect(result).toEqual({ entry, created: true })
    expect(index).toHaveBeenCalledWith(projectJobBoardAuditEvent(source), { transactionManager: {} })
  })
})
