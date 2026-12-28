import { describe, test, expect, vi } from '../../../../../../quality/testing/bun-test.mjs'
import { filterApps } from "../filter-apps"

type App = { id: string; status: string }

const apps: App[] = [
  { id: "1", status: "submitted" },
  { id: "2", status: "in_review" },
  { id: "3", status: "submitted" },
  { id: "4", status: "approved" },
  { id: "5", status: "rejected" },
  { id: "6", status: "withdrawn" },
  { id: "7", status: "correction_requested" },
]

describe("filterApps", () => {
  test("tab=all returns all", () => {
    expect(filterApps(apps, "all")).toHaveLength(7)
  })

  test("tab=submitted returns only submitted", () => {
    const result = filterApps(apps, "submitted")
    expect(result).toHaveLength(2)
    expect(result.every((a) => a.status === "submitted")).toBe(true)
  })

  test("tab=in_review returns only in_review", () => {
    const result = filterApps(apps, "in_review")
    expect(result).toHaveLength(1)
    expect(result[0].status).toBe("in_review")
  })

  test("tab=processed returns approved, rejected, withdrawn, correction_requested", () => {
    const result = filterApps(apps, "processed")
    expect(result.map((a) => a.status)).toEqual([
      "approved",
      "rejected",
      "withdrawn",
      "correction_requested",
    ])
  })

  test("tab=all preserves order", () => {
    expect(filterApps(apps, "all").map((a) => a.id)).toEqual(["1", "2", "3", "4", "5", "6", "7"])
  })

  test("empty input returns empty for any tab", () => {
    expect(filterApps([], "all")).toHaveLength(0)
    expect(filterApps([], "submitted")).toHaveLength(0)
    expect(filterApps([], "in_review")).toHaveLength(0)
    expect(filterApps([], "processed")).toHaveLength(0)
  })
})
