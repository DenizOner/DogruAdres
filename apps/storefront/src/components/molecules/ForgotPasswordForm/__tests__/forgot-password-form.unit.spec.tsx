import { describe, expect, it, mock } from '../../../../../../../quality/testing/bun-test.mjs'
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

// Replace the exact server-action module before the component is imported.
// Use a test-file-relative path so Bun resolves the mock to the same physical
// module as the aliased production import. Its cookies/server-only dependency
// must never be evaluated by this render-only navigation contract.
mock.module("../../../../lib/data/customer-password-reset.ts", () => ({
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
