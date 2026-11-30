import { describe, test, expect } from "vitest"
import { filterApps } from "../filter-apps"

type App = { id: string; status: string }

const apps: App[] = [
  { id: "1", status: "submitted" },
  { id: "2", status: "in_review" },
  { id: "3", status: "submitted" },
]

describe("filterApps", () => {
  test("tab=all returns all", () => {
    expect(filterApps(apps, "all")).toHaveLength(3)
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

  test("tab=all preserves order", () => {
    expect(filterApps(apps, "all").map((a) => a.id)).toEqual(["1", "2", "3"])
  })

  test("empty input returns empty for any tab", () => {
    expect(filterApps([], "all")).toHaveLength(0)
    expect(filterApps([], "submitted")).toHaveLength(0)
    expect(filterApps([], "in_review")).toHaveLength(0)
  })
})
