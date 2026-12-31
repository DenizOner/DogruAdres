import { describe, expect, test } from '../../../../../quality/testing/bun-test.mjs'
import { safeWorkspaceReturnTo } from "./safe-workspace-return"

const origin = "https://workspace.example.invalid"
describe("lock screen workspace return allowlist", () => {
  test.each([
    "/personal", "/personal/", "/organization", "/organization/",
    "/platform", "/platform/", "/organization?organization=daorg_test",
    "/organization/atlas-lojistik", "/organization/daorg_test123",
    "/organization/atlas-lojistik?section=notification-preferences#target",
    "/personal?section=notification-preferences#settings",
    "/platform/?tab=review#target", "/organization?organization=one&filter=two",
    "/personal?next=https%3A%2F%2Felsewhere.example.invalid",
  ])("preserves legitimate workspace document %s", (raw: string) => {
    expect(safeWorkspaceReturnTo(raw)).toBe(raw)
    const url = new URL(safeWorkspaceReturnTo(raw), origin)
    expect(url.origin).toBe(origin)
    expect(url.protocol).toBe("https:")
  })

  test.each([
    null, "", "https://elsewhere.example.invalid/personal",
    "//elsewhere.example.invalid/personal", "javascript:void(0)",
    "data:text/html,synthetic", "/\\elsewhere.example.invalid",
    "/personal\\other", "/personal\n", "/personal\t?x=1",
    "/platform\u0000", "/organization\u007f", "/personal/contexts",
    "/organization/memberships", "/organization/store-rename-requests",
    "/organization/Atlas", "/organization/atlas/extra", "/platform/smtp", "/personal//other",
    "/personal/../admin", "/personal%2fother", "/personal%3fother",
    "/%70ersonal", "/PERSONAL", " /personal", "/personal ", "/login",
  ])("rejects non-workspace or malformed input %s", (raw: string | null) => {
    expect(safeWorkspaceReturnTo(raw)).toBe("/personal")
    expect(new URL(safeWorkspaceReturnTo(raw), origin).href).toBe(origin + "/personal")
  })
})
