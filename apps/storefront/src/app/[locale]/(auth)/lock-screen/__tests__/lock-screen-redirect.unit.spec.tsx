import { describe, expect, it, mock } from '../../../../../../../../quality/testing/bun-test.mjs'

type TestElement = {
  type: unknown
  props: Record<string, unknown>
}

let activeLocale: "tr" | "en" | "ar" = "tr"
let hookIndex = 0
let hookOverrides = new Map<number, unknown>()
let capturedEffects: Array<() => void | (() => void)> = []

function beginRender(
  locale: "tr" | "en" | "ar",
  overrides: Record<number, unknown> = {},
) {
  activeLocale = locale
  hookIndex = 0
  hookOverrides = new Map(
    Object.entries(overrides).map(([key, value]) => [Number(key), value]),
  )
  capturedEffects = []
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

// These controlled hooks evaluate the production component without a DOM.
// Effects are captured and invoked explicitly by the focused regression tests.
mock.module("react", () => ({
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
  useEffect: (effect: () => void | (() => void)) => {
    capturedEffects.push(effect)
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: (...args: never[]) => unknown) => callback,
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
  usePathname: () => `/${activeLocale}/lock-screen`,
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}))

mock.module("next/link", () => ({
  default: (props: Record<string, unknown>) => createElement("a", props),
}))

const { LockScreenClient } = await import("../LockScreenClient")

function findElement(
  node: unknown,
  predicate: (element: TestElement) => boolean,
): TestElement | null {
  if (!node || typeof node !== "object") return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found) return found
    }
    return null
  }

  const element = node as TestElement
  if (predicate(element)) return element
  return findElement(element.props.children, predicate)
}

function installWindowRedirectCapture(onRedirect: (path: string) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { replace: onRedirect } },
  })
  return () => {
    if (previous) Object.defineProperty(globalThis, "window", previous)
    else Reflect.deleteProperty(globalThis, "window")
  }
}

describe("Issue #611 — lock screen locale redirects", () => {
  it("redirects a failed lock-session probe to the active locale login route", async () => {
    const previousFetch = globalThis.fetch
    let destination = ""
    const restoreWindow = installWindowRedirectCapture(path => { destination = path })
    globalThis.fetch = (async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    })) as unknown as typeof fetch

    try {
      beginRender("ar")
      LockScreenClient()
      expect(capturedEffects).toHaveLength(1)

      capturedEffects[0]()
      await new Promise(resolve => setTimeout(resolve, 0))

      expect(destination).toBe("/ar/login")
    } finally {
      globalThis.fetch = previousFetch
      restoreWindow()
    }
  })

  it("redirects an explicit reauthentication response to the active locale login route", async () => {
    const previousFetch = globalThis.fetch
    let destination = ""
    const restoreWindow = installWindowRedirectCapture(path => { destination = path })
    globalThis.fetch = (async () => ({
      ok: false,
      status: 401,
      json: async () => ({ reauth_required: true }),
    })) as unknown as typeof fetch

    try {
      // LockScreenClient's first useState is the current stage; password
      // renders the real unlock form while keeping React effects inert.
      beginRender("en", { 0: "password" })
      const tree = LockScreenClient()
      const form = findElement(
        tree,
        element => element.type === "form" && typeof element.props.onSubmit === "function",
      )
      expect(form).not.toBeNull()

      const submit = form?.props.onSubmit as
        | ((event: { preventDefault(): void }) => Promise<void>)
        | undefined
      await submit?.({ preventDefault() {} })

      expect(destination).toBe("/en/login")
    } finally {
      globalThis.fetch = previousFetch
      restoreWindow()
    }
  })
})
