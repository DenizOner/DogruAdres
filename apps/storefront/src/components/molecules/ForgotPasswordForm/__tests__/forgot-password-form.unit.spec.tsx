import { describe, expect, it, mock } from "bun:test"
import React from "react"

mock.module("next/link", () => ({
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    React.createElement("a", { href: String(href), ...props }, children as React.ReactNode),
}))

const setTestLocale = (locale: string) => {
  ;(globalThis as typeof globalThis & { __daTestLocale?: string }).__daTestLocale = locale
}

// The Storefront test runner does not install Next's server-only marker package;
// the component is rendered without invoking any server-side data functions.
mock.module("server-only", () => ({}))

mock.module("@/lib/data/customer", () => ({
  sendResetPasswordEmail: async () => ({ success: true }),
}))

import { renderToString } from "react-dom/server"

const { ForgotPasswordForm } = await import("../ForgotPasswordForm")

describe("ForgotPasswordForm locale navigation (#611)", () => {
  it("keeps home and login links under the active locale", () => {
    for (const locale of ["tr", "en", "ar"]) {
      setTestLocale(locale)
      const html = renderToString(<ForgotPasswordForm />)

      expect(html).toContain(`href="/${locale}"`)
      expect(html).toContain(`href="/${locale}/login"`)
      expect(html).not.toContain('href="/"')
      expect(html).not.toContain('href="/login"')
    }

    setTestLocale("tr")
  })
})
