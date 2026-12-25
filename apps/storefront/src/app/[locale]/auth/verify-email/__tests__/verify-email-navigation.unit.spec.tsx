import { describe, expect, it, mock } from "bun:test"

type ElementNode = {
  type: unknown
  props: Record<string, any>
}

const createElement = (type: unknown, props: Record<string, any> | null) => ({
  type,
  props: props ?? {},
})

let activeLocale = "tr"

const hookState = (() => {
  let cursor = 0
  let values: unknown[] = []

  return {
    begin(locale: string, state: string) {
      activeLocale = locale
      cursor = 0
      // VerifyEmailPage useState order: locale, verification state, error, token.
      values = [locale, state, "", "synthetic-verification-token"]
    },
    useState(initial: unknown) {
      const index = cursor++
      if (!(index in values)) {
        values[index] = typeof initial === "function"
          ? (initial as () => unknown)()
          : initial
      }
      return [
        values[index],
        (next: unknown) => {
          values[index] = typeof next === "function"
            ? (next as (previous: unknown) => unknown)(values[index])
            : next
        },
      ]
    },
    useRef(initial: unknown) {
      return { current: initial }
    },
    useEffect(_callback: () => unknown) {
      // This contract test is deliberately render-only. Browser effects and
      // verification API calls are exercised by the separate acceptance suite.
    },
  }
})()

mock.module("react", () => ({
  default: {},
  useState: (initial: unknown) => hookState.useState(initial),
  useRef: (initial: unknown) => hookState.useRef(initial),
  useEffect: (callback: () => unknown) => hookState.useEffect(callback),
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
  useSearchParams: () => ({ get: () => "synthetic-verification-token" }),
  useParams: () => ({ locale: activeLocale }),
  usePathname: () => `/${activeLocale}/auth/verify-email`,
}))

mock.module("next/link", () => ({
  default: function Link(props: Record<string, any>) {
    return createElement("a", props)
  },
}))

const { default: VerifyEmailPage } = await import("../page")
const { default: LocalizedClientLink } = await import(
  "@/components/molecules/LocalizedLink/LocalizedLink"
)

function collectLocalizedHrefs(node: any, result: string[] = []): string[] {
  if (!node) return result

  if (Array.isArray(node)) {
    for (const child of node) collectLocalizedHrefs(child, result)
    return result
  }

  if (typeof node !== "object") return result

  const element = node as ElementNode
  if (element.type === LocalizedClientLink) {
    // Execute the real shared link helper so the assertion covers the final
    // href that Next Link receives, not only its unlocalized input prop.
    const rendered = (element.type as (props: Record<string, any>) => ElementNode)(
      element.props,
    )
    result.push(String(rendered.props.href))
    return result
  }

  collectLocalizedHrefs(element.props?.children, result)
  return result
}

function renderPage(locale: string, state: string): string[] {
  hookState.begin(locale, state)
  const tree = VerifyEmailPage()
  return collectLocalizedHrefs(tree)
}

describe("VerifyEmailPage locale navigation (#611)", () => {
  it("localizes the home and login links in every terminal state", () => {
    for (const locale of ["tr", "en", "ar"]) {
      for (const state of ["confirmed", "expired", "consumed"]) {
        const hrefs = renderPage(locale, state)
        expect(hrefs).toContain(`/${locale}`)
        expect(hrefs).toContain(`/${locale}/login`)
        expect(hrefs).not.toContain("/")
        expect(hrefs).not.toContain("/login")
      }

      for (const state of ["invalid", "unavailable", "loading", "pending"]) {
        const hrefs = renderPage(locale, state)
        expect(hrefs).toContain(`/${locale}`)
        expect(hrefs).not.toContain("/")
        expect(hrefs).not.toContain("/login")
      }
    }
  })
})
