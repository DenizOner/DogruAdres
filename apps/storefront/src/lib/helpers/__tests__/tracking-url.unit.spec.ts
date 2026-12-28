import { describe, expect, it } from '../../../../../../quality/testing/bun-test.mjs'
import { getSafeTrackingUrl } from "../tracking-url"

describe("getSafeTrackingUrl (#378 / #374)", () => {
  it("accepts valid https and http tracking URLs", () => {
    expect(getSafeTrackingUrl("https://cargo.example.com/track/123")).toBe(
      "https://cargo.example.com/track/123"
    )
    expect(getSafeTrackingUrl("  https://track.example.com/?id=abc  ")).toBe(
      "https://track.example.com/?id=abc"
    )
  })

  it("rejects javascript:, data:, file: and other unsafe schemes", () => {
    for (const unsafe of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(document.cookie)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(getSafeTrackingUrl(unsafe)).toBeNull()
    }
  })

  it("rejects URLs with embedded credentials and plain tracking codes", () => {
    expect(getSafeTrackingUrl("https://user:pass@cargo.example.com/1")).toBeNull()
    expect(getSafeTrackingUrl("TR-123456789")).toBeNull()
    expect(getSafeTrackingUrl("")).toBeNull()
    expect(getSafeTrackingUrl(null)).toBeNull()
  })
})
