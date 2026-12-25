import { describe, expect, it } from "bun:test"
import { validateJobListingInput } from "../service"

describe("Job Board listing validation", () => {
  const valid = {
    title: "Parça Satış Uzmanı",
    summary: "B2B yedek parça satış ekibi için.",
    description: "Müşteri taleplerinin yönetimi ve teklif hazırlanması.",
    employment_type: "full_time" as const,
    workplace_type: "hybrid" as const,
    location: "İstanbul",
  }

  it("normalizes accepted fields and keeps the allow-listed enum values", () => {
    expect(validateJobListingInput({ ...valid, title: "  Satış Uzmanı  " })).toMatchObject({
      ...valid,
      title: "Satış Uzmanı",
    })
  })

  it.each([
    { title: " ", message: "empty title" },
    { summary: "", message: "empty summary" },
    { description: " ", message: "empty description" },
    { location: "", message: "empty location" },
    { employment_type: "seasonal", message: "unsupported employment type" },
    { workplace_type: "anywhere", message: "unsupported workplace type" },
  ])("rejects invalid listing input ($message)", ({ message, ...override }) => {
    void message
    expect(() => validateJobListingInput({ ...valid, ...override } as typeof valid)).toThrow("INVALID_INPUT")
  })

  it("rejects overlong values rather than silently truncating data", () => {
    expect(() => validateJobListingInput({ ...valid, title: "x".repeat(161) })).toThrow("INVALID_INPUT")
    expect(() => validateJobListingInput({ ...valid, description: "x".repeat(12001) })).toThrow("INVALID_INPUT")
  })
})
