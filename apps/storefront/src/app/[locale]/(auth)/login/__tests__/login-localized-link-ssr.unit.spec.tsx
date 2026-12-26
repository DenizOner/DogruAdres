import * as ReactRuntime from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, mock } from "bun:test"

let activeLocale: "tr" | "en" | "ar" = "tr"
let hookIndex = 0
let hookOverrides = new Map<number, unknown>()

function beginRender(locale: "tr" | "en" | "ar") {
  activeLocale = locale
  hookIndex = 0
  // LoginClient calls useState 18 times; index 16 is its server-session gate.
  // A definitive anonymous state renders the actual credentials page.
  hookOverrides = new Map([[16, "anonymous"]])
}

function createReactElement(
  type: ReactRuntime.ElementType,
  props: Record<string, unknown> | null,
  key?: string,
) {
  return ReactRuntime.createElement(type, {
    ...(props ?? {}),
    ...(key ? { key } : {}),
  })
}

// Preserve real React element objects so ReactDOMServer renders the actual
// production component tree, including the footer's LocalizedClientLink.
// Only hooks and Next navigation/network boundaries are isolated.
mock.module("react", () => ({
  default: ReactRuntime,
  createElement: createReactElement,
  useState: (initial: unknown) => {
    const index = hookIndex++
    const value = hookOverrides.has(index)
      ? hookOverrides.get(index)
      : typeof initial === "function"
        ? (initial as () => unknown)()
        : initial
    return [value, () => undefined]
  },
  useEffect: () => undefined,
}))

mock.module("react/jsx-runtime", () => ({
  jsx: createReactElement,
  jsxs: createReactElement,
  Fragment: ReactRuntime.Fragment,
}))

mock.module("react/jsx-dev-runtime", () => ({
  jsxDEV: createReactElement,
  Fragment: ReactRuntime.Fragment,
}))

mock.module("next/navigation", () => ({
  useParams: () => ({ locale: activeLocale }),
  usePathname: () => `/${activeLocale}`,
  useSearchParams: () => ({
    get: (name: string) => name === "token" ? "synthetic-verification-token" : null,
  }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}))

mock.module("next/link", () => ({
  default: (props: Record<string, unknown>) =>
    ReactRuntime.createElement("a", props),
}))

const { LoginClient } = await import("../LoginClient")

describe("LoginClient localized footer link (#611)", () => {
  it("server-renders the actual home and registration links in TR, EN and AR", () => {
    for (const locale of ["tr", "en", "ar"] as const) {
      beginRender(locale)
      const html = renderToStaticMarkup(
        ReactRuntime.createElement(LoginClient),
      )

      expect(html).toContain(`href="/${locale}"`)
      expect(html).toContain(`href="/${locale}/register"`)
      expect(html).toContain('data-testid="login-to-register-link"')
      expect(html).not.toContain('href="/register"')
    }
  })
})
