import { describe, it, expect, mock, beforeAll } from "bun:test"
import React from "react"

// Shared locale switch for Next navigation mocks used by the Storefront test run.
const getTestLocale = () =>
  (globalThis as typeof globalThis & { __daTestLocale?: string }).__daTestLocale ?? "tr"

mock.module("next/link", () => ({
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    React.createElement("a", { href: String(href), ...props }, children as React.ReactNode),
}))

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => `/${getTestLocale()}/lock-screen`,
  useParams: () => ({ locale: getTestLocale() }),
  useSearchParams: () => ({ get: () => "synthetic-verification-token" }),
  redirect: () => {},
}))

import { renderToString } from "react-dom/server"

// DA-FOUNDATION-COMPLETE-02 §2.2 / §14.6: the canonical lock screen is
// the single password-only screen (no username/email input). SSR paint
// is the loading stage only; after the session check settles to
// "password" the form must contain exactly one password input — proven
// here by source-level stage structure plus the rendered loading paint
// carrying no credential fields at all.
describe("canonical lock screen (password-only, no username)", () => {
  let LockScreenClient: React.ComponentType
  let source: string

  beforeAll(async () => {
    const mod = await import("../LockScreenClient")
    LockScreenClient = mod.LockScreenClient
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    source = readFileSync(join(__dirname, "..", "LockScreenClient.tsx"), "utf8")
  })

  it("paints no credential input before the lock state settles", () => {
    const html = renderToString(<LockScreenClient />)
    expect(html).not.toContain('type="email"')
    expect(html).not.toContain('name="email"')
    expect(html).not.toContain('data-testid="lock-unlock-form"')
  })

  it("password stage has exactly one input and it is the password field", () => {
    const start = source.indexOf('{stage === "password" && (')
    const end = source.indexOf('{stage === "challenge" && (')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const passwordStage = source.slice(start, end)
    const inputs = passwordStage.match(/<input[\s\S]*?\/>/g) ?? []
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toContain('id="lock-password"')
    expect(inputs[0]).toContain('type={showPassword ? "text" : "password"}')
    expect(passwordStage).not.toContain('type="email"')
    expect(passwordStage).not.toContain('name="email"')
    expect(passwordStage).not.toContain('name="username"')
  })

  it("user identity is shown as a badge, never an editable credential field", () => {
    // The badge renders display_name/email as text (data fetched from
    // /personal/lock); there is no username/email input anywhere in the
    // component outside the MFA challenge code field.
    expect(source).not.toContain('name="username"')
    const emailInputs = source.match(/type="email"/g) ?? []
    expect(emailInputs).toHaveLength(0)
  })
})
