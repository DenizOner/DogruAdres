import { resolveMedusaWorkerMode } from "../worker-mode"

describe("resolveMedusaWorkerMode", () => {
  it("enables worker mode only for the exact supported value", () => {
    expect(resolveMedusaWorkerMode("worker")).toBe("worker")
  })

  it.each([undefined, "", "shared", "WORKER", "admin", "true"])(
    "keeps the shared process for unsupported input %s",
    (value) => {
      expect(resolveMedusaWorkerMode(value)).toBe("shared")
    },
  )
})
