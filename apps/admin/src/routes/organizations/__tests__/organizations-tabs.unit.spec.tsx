import { describe, test, expect } from "vitest"
import { filterApps } from "../filter-apps"

type App = { id: string; status: string }

const apps: App[] = [
  { id: "1", status: "submitted" },
  { id: "2", status: "in_review" },
  { id: "3", status: "approved" },
  { id: "4", status: "rejected" },
  { id: "5", status: "correction_requested" },
  { id: "6", status: "withdrawn" },
]

describe("filterApps", () => {
  test("tab=all returns all", () => {
    expect(filterApps(apps, "all")).toHaveLength(6)
  })

  test("tab=submitted returns only submitted", () => {
    const result = filterApps(apps, "submitted")
    expect(result).toHaveLength(1)
    expect(result[0].status).toBe("submitted")
  })

  test("tab=in_review returns only in_review", () => {
    const result = filterApps(apps, "in_review")
    expect(result).toHaveLength(1)
    expect(result[0].status).toBe("in_review")
  })

  test("tab=processed returns approved+rejected+correction_requested+withdrawn", () => {
    const result = filterApps(apps, "processed")
    expect(result).toHaveLength(4)
    const statuses = result.map((a) => a.status)
    expect(statuses).toContain("approved")
    expect(statuses).toContain("rejected")
    expect(statuses).toContain("correction_requested")
    expect(statuses).toContain("withdrawn")
  })

  test("tab=all preserves order", () => {
    expect(filterApps(apps, "all").map((a) => a.id)).toEqual(["1", "2", "3", "4", "5", "6"])
  })

  test("empty input returns empty for any tab", () => {
    expect(filterApps([], "all")).toHaveLength(0)
    expect(filterApps([], "submitted")).toHaveLength(0)
    expect(filterApps([], "processed")).toHaveLength(0)
  })
})
