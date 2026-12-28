import { describe, test, expect, vi } from '../../../../../../quality/testing/vitest-test.mjs'

// handleDecision/executeDecision state machine mantığı — DOM bağımsız
type Decision = "approve" | "start_review" | "request_correction" | "reject"
type ConfirmAction = { decision: Decision } | null

function simulateHandleDecision(
  decision: Decision,
  notes: string,
  setConfirmAction: (a: ConfirmAction) => void,
  executeDecision: (d: Decision) => void
) {
  const trimmedNotes = notes.trim()
  if ((decision === "request_correction" || decision === "reject") && trimmedNotes.length < 2) {
    return // validation engeli — not zorunlu
  }
  if (decision === "approve" || decision === "start_review") {
    setConfirmAction({ decision })
    return
  }
  executeDecision(decision)
}

describe("confirmAction state machine (pure, no DOM)", () => {
  test("approve → setConfirmAction çağrılır, executeDecision çağrılmaz", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("approve", "", setConfirmAction, executeDecision)
    expect(setConfirmAction).toHaveBeenCalledWith({ decision: "approve" })
    expect(executeDecision).not.toHaveBeenCalled()
  })

  test("start_review → setConfirmAction çağrılır", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("start_review", "", setConfirmAction, executeDecision)
    expect(setConfirmAction).toHaveBeenCalledWith({ decision: "start_review" })
    expect(executeDecision).not.toHaveBeenCalled()
  })

  test("request_correction not kısa → validation engeller, hiçbir şey çağrılmaz", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("request_correction", " ", setConfirmAction, executeDecision)
    expect(setConfirmAction).not.toHaveBeenCalled()
    expect(executeDecision).not.toHaveBeenCalled()
  })

  test("request_correction not uzun → executeDecision çağrılır (confirm yok)", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("request_correction", "Eksik belge var", setConfirmAction, executeDecision)
    expect(executeDecision).toHaveBeenCalledWith("request_correction")
    expect(setConfirmAction).not.toHaveBeenCalled()
  })

  test("reject not kısa → validation engeller", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("reject", "x", setConfirmAction, executeDecision)
    expect(executeDecision).not.toHaveBeenCalled()
    expect(setConfirmAction).not.toHaveBeenCalled()
  })

  test("reject not uzun → executeDecision çağrılır", () => {
    const setConfirmAction = vi.fn()
    const executeDecision = vi.fn()
    simulateHandleDecision("reject", "Sahte belge tespit edildi", setConfirmAction, executeDecision)
    expect(executeDecision).toHaveBeenCalledWith("reject")
  })
})
