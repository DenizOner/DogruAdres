import { describe, expect, it, mock } from "bun:test"

type TestElement = {
  type: unknown
  props: Record<string, unknown>
}

let activeLocale: "tr" | "en" | "ar" = "tr"
let hookIndex = 0
let hookOverrides = new Map<number, unknown>()

// React hook state is controlled so the actual client components can be
// evaluated without running browser effects, network requests, or a DOM.
function beginRender(
  locale: "tr" | "en" | "ar",
  overrides: Record<number, unknown> = {},
) {
  activeLocale = locale
  hookIndex = 0
  hookOverrides = new Map(Object.entries(overrides).map(([key, value]) => [Number(key), value]))
}

function createElement(
  type: unknown,
  props: Record<string, unknown> | null,
  key?: string,
): TestElement {
  return {
    type,
    props: { ...(props ?? {}), ...(key ? { key } : {}) },
  }
}

mock.module("react", () => ({
  // Components use the named hook exports; JSX is supplied by the runtime mock.
  default: {},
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
  useRef: (initial: unknown) => ({ current: initial }),
}))

mock.module("react/jsx-runtime", () => ({
  jsx: createElement,
  jsxs: createElement,
  Fragment: Symbol.for("react.fragment"),
}))

mock.module("react/jsx-dev-runtime", () => ({
  jsxDEV: createElement,
  Fragment: Symbol.for("react.fragment"),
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
  default: (props: Record<string, unknown>) => createElement("a", props),
}))

const { LoginClient } = await import("../LoginClient")
const verificationModule = await import("../../../auth/verify-email/page")
const VerifyEmailPage = verificationModule.default
const VerificationNavigationLinks = verificationModule.VerificationNavigationLinks
const { default: LocalizedClientLink } = await import(
  "@/components/molecules/LocalizedLink/LocalizedLink"
)

// Walk the JSX object tree and execute only the two navigation components.
// This keeps the test focused while exercising the real locale-aware wrapper.
function collectLocalizedHrefs(
  node: unknown,
  result: string[] = [],
): string[] {
  if (!node || typeof node !== "object") return result

  if (Array.isArray(node)) {
    for (const child of node) collectLocalizedHrefs(child, result)
    return result
  }

  const element = node as TestElement

  if (element.type === LocalizedClientLink) {
    const rendered = (element.type as (props: Record<string, unknown>) => TestElement)(
      element.props,
    )
    result.push(String(rendered.props.href))
    return result
  }

  if (element.type === VerificationNavigationLinks) {
    collectLocalizedHrefs(
      (element.type as (props: Record<string, unknown>) => unknown)(element.props),
      result,
    )
    return result
  }

  collectLocalizedHrefs(element.props.children, result)
  return result
}

describe("Issue #611 — locale-preserving auth navigation", () => {
  it("renders the real LoginClient home and registration links in each locale", () => {
    for (const locale of ["tr", "en", "ar"] as const) {
      // LoginClient uses 18 useState calls; index 16 is its session-state gate.
      // "anonymous" reaches the real credential form while useEffect stays inert.
      beginRender(locale, { 16: "anonymous" })

      const hrefs = collectLocalizedHrefs(LoginClient())

      expect(hrefs).toContain(`/${locale}`)
      expect(hrefs).toContain(`/${locale}/register`)
      expect(hrefs).not.toContain("/")
      expect(hrefs).not.toContain("/register")
    }
  })

  it("executes the no-action verification states and returns no navigation link", () => {
    for (const locale of ["tr", "en", "ar"] as const) {
      for (const state of ["loading", "pending", "submitting"] as const) {
        beginRender(locale)
        expect(
          collectLocalizedHrefs(VerificationNavigationLinks({ locale, state })),
        ).toEqual([])
      }
    }
  })

  it("renders the real VerifyEmailPage header and state-specific actions in each locale", () => {
    const states = [
      "loading",
      "pending",
      "submitting",
      "confirmed",
      "expired",
      "consumed",
      "invalid",
      "unavailable",
    ] as const

    for (const locale of ["tr", "en", "ar"] as const) {
      for (const state of states) {
        // VerifyEmailPage useState order: locale, state, error, token.
        beginRender(locale, {
          0: locale,
          1: state,
          3: "synthetic-verification-token",
        })

        const hrefs = collectLocalizedHrefs(VerifyEmailPage())

        // The brand link is present in every verification state.
        expect(hrefs).toContain(`/${locale}`)

        if (state === "confirmed" || state === "expired" || state === "consumed") {
          expect(hrefs).toContain(`/${locale}/login`)
          expect(hrefs).not.toContain("/login")
        } else if (state === "invalid" || state === "unavailable") {
          expect(hrefs).not.toContain("/")
          expect(hrefs).not.toContain("/login")
        } else {
          // Loading, pending and submitting states do not expose a CTA yet.
          expect(hrefs).not.toContain(`/${locale}/login`)
        }
      }
    }
  })
})
