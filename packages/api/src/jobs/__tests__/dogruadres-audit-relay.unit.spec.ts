import dogruadresAuditRelayJob, { config, resolveAuditRelaySchedule, runDogruadresAuditRelayJob, runAuditRelayBatch, runVehicleAuditRelayBatch, runRehberAuditRelayBatch, runInventoryAuditRelayBatch, runQuoteAuditRelayBatch, runCatalogMergeAuditRelayBatch, runJobBoardAuditRelayBatch } from "../dogruadres-audit-relay"
import { relayFoundationAuditWorkflow, relayVehicleAuditWorkflow, relayRehberAuditWorkflow, relayInventoryAuditWorkflow, relayQuoteAuditWorkflow, relayCatalogMergeAuditWorkflow, relayJobBoardAuditWorkflow } from "../../workflows/dogruadres-audit-relay"

jest.mock("../../workflows/dogruadres-audit-relay", () => ({
  relayFoundationAuditWorkflow: jest.fn(),
  relayVehicleAuditWorkflow: jest.fn(),
  relayRehberAuditWorkflow: jest.fn(),
  relayInventoryAuditWorkflow: jest.fn(),
  relayQuoteAuditWorkflow: jest.fn(),
  relayCatalogMergeAuditWorkflow: jest.fn(),
  relayJobBoardAuditWorkflow: jest.fn(),
}))

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe("dogruadres-audit-relay scheduled job", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("exports valid Medusa scheduled job configuration", () => {
    const observed = { name: config.name, schedule: config.schedule, handlerType: typeof dogruadresAuditRelayJob };
    reportTestContext({
      scenario: { name: "Audit relay scheduled job configuration", contract: "valid Medusa cron export" },
      initialState: { expectedScheduleKind: "cron", runner: "Medusa scheduled job" },
      inputData: { expectedName: "dogruadres-audit-relay", expectedSchedule: "* * * * *", expectedHandlerType: "function" },
      intermediateGateResults: [
        { gate: "job-name", expected: "dogruadres-audit-relay", actual: observed.name, status: observed.name === "dogruadres-audit-relay" ? "PASS" : "FAIL" },
        { gate: "cron-schedule", expected: "* * * * *", actual: observed.schedule, status: observed.schedule === "* * * * *" ? "PASS" : "FAIL" },
        { gate: "handler-export", expected: "function", actual: observed.handlerType, status: observed.handlerType === "function" ? "PASS" : "FAIL" },
      ],
      expected: { name: "dogruadres-audit-relay", schedule: "* * * * *", handlerType: "function" },
      actual: observed,
    });

    expect(config.name).toBe("dogruadres-audit-relay")
    expect(config.schedule).toBe("* * * * *")
    expect(typeof dogruadresAuditRelayJob).toBe("function")
  })

  it("pauses cron only for the explicitly scoped isolated audit-recovery CI fixture", () => {
    const pullRequestEnv = {
      CI: "true",
      PG_MFA_TEST_SCOPE: "b22-audit",
      GITHUB_EVENT_NAME: "pull_request",
      B22_AUDIT_AUTO_SCOPE: "b22-audit",
      DOGRUADRES_AUDIT_RELAY_TEST_PAUSE: "true",
    }

    expect(resolveAuditRelaySchedule(pullRequestEnv)).toBe("0 0 1 1 *")
    expect(resolveAuditRelaySchedule({
      ...pullRequestEnv,
      GITHUB_EVENT_NAME: "workflow_dispatch",
      B22_AUDIT_AUTO_SCOPE: undefined,
      B22_AUDIT_DISPATCH_SCOPE: "b22-audit",
    })).toBe("0 0 1 1 *")
    expect(resolveAuditRelaySchedule({
      ...pullRequestEnv,
      DOGRUADRES_AUDIT_RELAY_TEST_PAUSE: "false",
    })).toBe("* * * * *")
    expect(resolveAuditRelaySchedule({
      ...pullRequestEnv,
      GITHUB_EVENT_NAME: "push",
    })).toBe("* * * * *")
    expect(resolveAuditRelaySchedule({
      ...pullRequestEnv,
      CI: "false",
    })).toBe("* * * * *")
  })

  it("does not execute relay handlers while an authorized CI pause is active", async () => {
    const pullRequestEnv = {
      CI: "true",
      PG_MFA_TEST_SCOPE: "b22-audit",
      GITHUB_EVENT_NAME: "pull_request",
      B22_AUDIT_AUTO_SCOPE: "b22-audit",
      DOGRUADRES_AUDIT_RELAY_TEST_PAUSE: "true",
    }

    await runDogruadresAuditRelayJob({} as any, pullRequestEnv)

    // Capture observed calls after the handler returns so the diagnostic record
    // describes what the test actually measured, not what it expects to happen.
    const actual = {
      foundation: (relayFoundationAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      vehicle: (relayVehicleAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      rehber: (relayRehberAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      inventory: (relayInventoryAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      quote: (relayQuoteAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      catalogMerge: (relayCatalogMergeAuditWorkflow as unknown as jest.Mock).mock.calls.length,
      jobBoard: (relayJobBoardAuditWorkflow as unknown as jest.Mock).mock.calls.length,
    }
    const expected = {
      foundation: 0,
      vehicle: 0,
      rehber: 0,
      inventory: 0,
      quote: 0,
      catalogMerge: 0,
      jobBoard: 0,
    }
    reportTestContext({
      scenario: {
        name: "Authorized CI pause prevents scheduled audit relay execution",
        contract: "The isolated fixture pause prevents every relay source from being invoked",
      },
      initialState: {
        ci: true,
        testScope: "b22-audit",
        event: "pull_request",
        pauseEnabled: true,
      },
      inputData: {
        handler: "dogruadresAuditRelayJob",
        authorizedPause: pullRequestEnv.DOGRUADRES_AUDIT_RELAY_TEST_PAUSE,
      },
      intermediateGateResults: Object.entries(actual).map(([source, calls]) => ({
        gate: source + " relay invocation",
        expected: 0,
        actual: calls,
        status: calls === 0 ? "PASS" : "FAIL",
      })),
      expected,
      actual,
    })

    // The handler-level guard is the safety boundary; a paused cron expression
    // is only scheduling metadata and must not be relied on for isolation.
    expect(relayFoundationAuditWorkflow).not.toHaveBeenCalled()
    expect(relayVehicleAuditWorkflow).not.toHaveBeenCalled()
    expect(relayRehberAuditWorkflow).not.toHaveBeenCalled()
    expect(relayInventoryAuditWorkflow).not.toHaveBeenCalled()
    expect(relayQuoteAuditWorkflow).not.toHaveBeenCalled()
    expect(relayCatalogMergeAuditWorkflow).not.toHaveBeenCalled()
    expect(relayJobBoardAuditWorkflow).not.toHaveBeenCalled()
  })

  it("stops when relay is idle", async () => {
    const runSpy = jest.fn().mockResolvedValue({ result: "idle" })
    ;(relayFoundationAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: runSpy })

    const fakeContainer = {} as any
    const outcome = await runAuditRelayBatch(fakeContainer, 10)

    expect(runSpy).toHaveBeenCalledTimes(1)
    expect(outcome.delivered).toBe(0)
    expect(outcome.idle).toBe(true)
  })

  it("relays up to batch limit and counts delivered items", async () => {
    let callCount = 0
    const runSpy = jest.fn().mockImplementation(async () => {
      callCount++
      if (callCount <= 3) return { result: "delivered" }
      return { result: "idle" }
    })
    ;(relayFoundationAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: runSpy })

    const fakeContainer = {} as any
    const outcome = await runAuditRelayBatch(fakeContainer, 10)

    expect(runSpy).toHaveBeenCalledTimes(4)
    expect(outcome.delivered).toBe(3)
    expect(outcome.idle).toBe(true)
  })

  it("stops on source_unavailable without throwing unhandled error", async () => {
    const runSpy = jest.fn().mockResolvedValue({ result: "source_unavailable" })
    ;(relayFoundationAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: runSpy })

    const fakeContainer = {} as any
    const outcome = await runAuditRelayBatch(fakeContainer, 5)

    expect(runSpy).toHaveBeenCalledTimes(1)
    expect(outcome.delivered).toBe(0)
    expect(outcome.idle).toBe(false)
    expect(outcome.lastOutcome).toBe("source_unavailable")
  })

  it("default job handler executes all seven source relay batches", async () => {
    const runSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const vehicleRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const rehberRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const inventoryRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const quoteRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const catalogRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    const jobBoardRunSpy = jest.fn().mockResolvedValue({ result: "idle" })
    ;(relayFoundationAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: runSpy })
    ;(relayVehicleAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: vehicleRunSpy })
    ;(relayRehberAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: rehberRunSpy })
    ;(relayInventoryAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: inventoryRunSpy })
    ;(relayQuoteAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: quoteRunSpy })
    ;(relayCatalogMergeAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: catalogRunSpy })
    ;(relayJobBoardAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: jobBoardRunSpy })

    const fakeContainer = {} as any
    await dogruadresAuditRelayJob(fakeContainer)
    expect(runSpy).toHaveBeenCalled()
    expect(vehicleRunSpy).toHaveBeenCalled()
    expect(rehberRunSpy).toHaveBeenCalled()
    expect(inventoryRunSpy).toHaveBeenCalled()
    expect(quoteRunSpy).toHaveBeenCalled()
    expect(catalogRunSpy).toHaveBeenCalled()
    expect(jobBoardRunSpy).toHaveBeenCalled()
  })

  it("runQuoteAuditRelayBatch relays quote items and stops when idle", async () => {
    let callCount = 0
    const quoteRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayQuoteAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: quoteRunSpy })

    const outcome = await runQuoteAuditRelayBatch({} as any, 10)
    expect(quoteRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })

  it("runInventoryAuditRelayBatch relays inventory items and stops when idle", async () => {
    let callCount = 0
    const invRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayInventoryAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: invRunSpy })

    const outcome = await runInventoryAuditRelayBatch({} as any, 10)
    expect(invRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })

  it("runRehberAuditRelayBatch relays rehber items and stops when idle", async () => {
    let callCount = 0
    const rehberRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayRehberAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: rehberRunSpy })

    const outcome = await runRehberAuditRelayBatch({} as any, 10)
    expect(rehberRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })

  it("runVehicleAuditRelayBatch relays vehicle items and stops when idle", async () => {
    let callCount = 0
    const vehicleRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayVehicleAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: vehicleRunSpy })

    const outcome = await runVehicleAuditRelayBatch({} as any, 10)
    expect(vehicleRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })

  it("runJobBoardAuditRelayBatch relays Job Board items and stops when idle", async () => {
    let callCount = 0
    const jobBoardRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayJobBoardAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: jobBoardRunSpy })

    const outcome = await runJobBoardAuditRelayBatch({} as any)
    expect(jobBoardRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })

  it("runCatalogMergeAuditRelayBatch relays catalog-merge items and stops when idle (#761 GAP-FND-INT-01)", async () => {
    let callCount = 0
    const catalogRunSpy = jest.fn().mockImplementation(async () => {
      callCount++
      return callCount <= 2 ? { result: "delivered" } : { result: "idle" }
    })
    ;(relayCatalogMergeAuditWorkflow as unknown as jest.Mock).mockReturnValue({ run: catalogRunSpy })

    const outcome = await runCatalogMergeAuditRelayBatch({} as any, 10)
    expect(catalogRunSpy).toHaveBeenCalledTimes(3)
    expect(outcome.delivered).toBe(2)
    expect(outcome.idle).toBe(true)
  })
})
