import { projectRehberAudit, REHBER_SOURCE, validateRehberEnvelope } from "../audit-envelope"

describe("dogruadres-rehber audit envelope", () => {
  it("projects valid audit event without leaking PII", () => {
    const occurredAt = new Date("2026-12-02T12:00:00.000Z")
    const envelope = projectRehberAudit({
      id: "dacae_01",
      module: REHBER_SOURCE,
      organization_id: "daorg_01",
      actor_person_id: "daprs_01",
      actor_type: "user",
      actor_id: "usr_01",
      role_context: "owner",
      action: "contact.created",
      resource: "org_contact",
      target_id: "dacnt_01",
      occurred_at: occurredAt,
      deleted_at: null,
    })

    expect(envelope).toEqual({
      version: 1,
      source_module: REHBER_SOURCE,
      source_event_id: "dacae_01",
      organization_id: "daorg_01",
      actor: {
        person_id: "daprs_01",
        type: "user",
        id: "usr_01",
        role_context: "owner",
      },
      action: "contact.created",
      resource: "org_contact",
      target_id: "dacnt_01",
      occurred_at: "2026-12-02T12:00:00.000Z",
    })
  })

  it("rejects soft-deleted or wrong-module audit events", () => {
    expect(() =>
      projectRehberAudit({
        id: "dacae_01",
        module: "other",
        deleted_at: null,
      })
    ).toThrow("INVALID_REHBER_SOURCE")

    expect(() => validateRehberEnvelope({ version: 2 })).toThrow("INVALID_REHBER_ENVELOPE")
  })
})
