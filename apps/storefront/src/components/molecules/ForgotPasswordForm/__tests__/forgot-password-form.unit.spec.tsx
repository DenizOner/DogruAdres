import { describe, expect, it, mock } from "bun:test"
import React from "react"

let activeLocale = "tr"

mock.module("next/link", () => ({
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    React.createElement("a", { href: String(href), ...props }, children as React.ReactNode),
}))

mock.module("next/navigation", () => ({
  useParams: () => ({ locale: activeLocale }),
  usePathname: () => `/${activeLocale}`,
  useSearchParams: () => ({
    get: (name: string) => name === "token" ? "synthetic-verification-token" : null,
  }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  redirect: () => undefined,
  notFound: () => undefined,
}))

// This isolated render test never invokes customer/session server actions.
// The Next server-only marker package is not installed in the Storefront test runtime.
mock.module("server-only", () => ({}))

// Isolate the data action as an additional boundary; only link rendering is under test.
mock.module("@/lib/data/customer", () => ({
  sendResetPasswordEmail: async () => ({ success: true }),
}))

import { renderToString } from "react-dom/server"

const { ForgotPasswordForm } = await import("../ForgotPasswordForm")

describe("ForgotPasswordForm locale navigation (#611)", () => {
  it("keeps home and login links under the active locale", () => {
    for (const locale of ["tr", "en", "ar"]) {
      activeLocale = locale
      const html = renderToString(<ForgotPasswordForm />)

      expect(html).toContain(`href="/${locale}"`)
      expect(html).toContain(`href="/${locale}/login"`)
      expect(html).not.toContain('href="/"')
      expect(html).not.toContain('href="/login"')
    }

    activeLocale = "tr"
  })
})
