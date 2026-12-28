import { relayOneJobBoardAudit } from "../relay"

const validEvent = {
  id: "dajbe_event",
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
}

function fixture(event: Record<string, unknown> = validEvent, inspection: "missing" | "matching" | "conflict" = "missing", reconcileOnly = false) {
  const calls = { indexed: 0, ack: 0, deferred: 0, quarantined: [] as string[] }
  const source = {
    claimJobBoardAuditOutbox: async () => ({ id: "outbox", leaseToken: "lease", attempt: reconcileOnly ? 5 : 1, reconcileOnly }),
    readClaimedJobBoardAudit: async () => ({ state: "valid" as const, event }),
    acknowledgeJobBoardAudit: async () => { calls.ack++; return true },
    deferJobBoardAudit: async (_claim: unknown, code: string) => { calls.deferred++; calls.quarantined.push(code); return true },
    quarantineJobBoardAudit: async (_claim: unknown, code: string) => { calls.quarantined.push(code); return true },
  }
  const index = {
    inspectJobBoardAuditEvent: async () => inspection,
    indexJobBoardAuditEvent: async () => { calls.indexed++ },
  }
  return { source, index, calls }
}

describe("Job Board source audit relay", () => {
  it("indexes a valid canonical event before acknowledging its outbox row", async () => {
    const f = fixture()
    expect(await relayOneJobBoardAudit(f.source, f.index)).toBe("delivered")
    expect(f.calls.indexed).toBe(1)
    expect(f.calls.ack).toBe(1)
  })

  it("acknowledges an already-matching event without duplicating the index row", async () => {
    const f = fixture(validEvent, "matching")
    expect(await relayOneJobBoardAudit(f.source, f.index)).toBe("delivered")
    expect(f.calls.indexed).toBe(0)
    expect(f.calls.ack).toBe(1)
  })

  it("defers the lease when the canonical Audit Index is temporarily unavailable", async () => {
    const f = fixture()
    f.index.inspectJobBoardAuditEvent = async () => { throw new Error("synthetic index outage") }
    expect(await relayOneJobBoardAudit(f.source, f.index)).toBe("deferred")
    expect(f.calls.indexed).toBe(0)
    expect(f.calls.deferred).toBe(1)
    expect(f.calls.quarantined).toContain("RECONCILIATION_DEFERRED")
    expect(f.calls.ack).toBe(0)
  })

  it("quarantines a source event whose actor role cannot perform its action", async () => {
    const f = fixture({ ...validEvent, role_context: "owner", action: "listing.approved" })
    expect(await relayOneJobBoardAudit(f.source, f.index)).toBe("quarantined")
    expect(f.calls.indexed).toBe(0)
    expect(f.calls.quarantined).toContain("ENVELOPE_INVALID")
  })

  it("never performs a sixth index write during reconciliation-only retry", async () => {
    const f = fixture(validEvent, "missing", true)
    expect(await relayOneJobBoardAudit(f.source, f.index)).toBe("quarantined")
    expect(f.calls.indexed).toBe(0)
    expect(f.calls.quarantined).toContain("ATTEMPTS_EXHAUSTED")
  })
})
