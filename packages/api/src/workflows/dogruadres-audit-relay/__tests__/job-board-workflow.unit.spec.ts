/**
 * Exercises the Job Board source resolver and workflow adapter separately
 * from the lower-level relay contract tests.
 */
let mockWorkflowContainer: any = null

jest.mock("@medusajs/framework/workflows-sdk", () => {
  class StepResponse {
    result: unknown
    constructor(result: unknown) { this.result = result }
  }
  class WorkflowResponse {
    result: any
    constructor(result: any) { this.result = result }
  }
  return {
    createStep: (_name: string, handler: any) => (input: unknown) => handler(input, { container: mockWorkflowContainer }),
    createWorkflow: (_name: string, handler: any) => (container: any) => ({
      run: async () => {
        mockWorkflowContainer = container
        const result = handler()
        const stepResponse = await result.result
        return { result: stepResponse?.result }
      },
    }),
    StepResponse,
    WorkflowResponse,
  }
})
jest.mock("../relay", () => ({
  relayOneFoundationAudit: jest.fn(),
  relayOneVehicleAudit: jest.fn(),
  relayOneRehberAudit: jest.fn(),
  relayOneInventoryAudit: jest.fn(),
  relayOneQuoteAudit: jest.fn(),
  relayOneCatalogMergeAudit: jest.fn(),
  relayOneHrAudit: jest.fn(),
  relayOneJobBoardAudit: jest.fn(),
}))
jest.mock("../../../modules/dogruadres-job-board", () => ({ DOGRUADRES_JOB_BOARD_MODULE: "job-board" }))
jest.mock("../../../modules/dogruadres-audit-index", () => ({ DOGRUADRES_AUDIT_INDEX_MODULE: "audit-index" }))

import { relayJobBoardAuditWorkflow } from "../index"
import { relayOneJobBoardAudit } from "../relay"

describe("Job Board audit workflow wiring", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockWorkflowContainer = null
  })

  it("resolves the Job Board source and central Audit Index and invokes the relay", async () => {
    const source = { claimJobBoardAuditOutbox: jest.fn() }
    const index = { inspectJobBoardAuditEvent: jest.fn() }
    const resolve = jest.fn((key: string) => key === "job-board" ? source : key === "audit-index" ? index : null)
    ;(relayOneJobBoardAudit as jest.Mock).mockResolvedValue("delivered")

    const result = await relayJobBoardAuditWorkflow({ resolve } as any).run()

    expect(result.result).toBe("delivered")
    expect(resolve).toHaveBeenCalledWith("job-board")
    expect(resolve).toHaveBeenCalledWith("audit-index")
    expect(relayOneJobBoardAudit).toHaveBeenCalledWith(source, index)
  })

  it("propagates a source-unavailable outcome without inventing delivery", async () => {
    const source = {}
    const index = {}
    const resolve = jest.fn((key: string) => key === "job-board" ? source : index)
    ;(relayOneJobBoardAudit as jest.Mock).mockResolvedValue("source_unavailable")

    const result = await relayJobBoardAuditWorkflow({ resolve } as any).run()

    expect(result.result).toBe("source_unavailable")
    expect(relayOneJobBoardAudit).toHaveBeenCalledWith(source, index)
  })
})
