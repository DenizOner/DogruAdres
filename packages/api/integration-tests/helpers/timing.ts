import assert from "node:assert/strict"
import { createHmac } from "node:crypto"

export const FailureCategory = {
  CDP_CONNECTION_LOST: "CDP_CONNECTION_LOST",
  BROWSER_PROCESS_EXITED: "BROWSER_PROCESS_EXITED",
  NAVIGATION_TIMEOUT: "NAVIGATION_TIMEOUT",
  HTTP_REQUEST_TIMEOUT: "HTTP_REQUEST_TIMEOUT",
  UI_STATE_TIMEOUT: "UI_STATE_TIMEOUT",
  AUTHENTICATION_REJECTED: "AUTHENTICATION_REJECTED",
  SESSION_CONTEXT_MISMATCH: "SESSION_CONTEXT_MISMATCH",
  DATABASE_LOCK_TIMEOUT: "DATABASE_LOCK_TIMEOUT",
  FIXTURE_SETUP_FAILURE: "FIXTURE_SETUP_FAILURE",
  ASSERTION_FAILURE: "ASSERTION_FAILURE",
  BROWSER_RUNTIME_ERROR: "BROWSER_RUNTIME_ERROR",
  RESOURCE_EXHAUSTION: "RESOURCE_EXHAUSTION",
  CLEANUP_FAILURE: "CLEANUP_FAILURE",
  CANCELLED: "CANCELLED",
} as const

export type FailureCategory = (typeof FailureCategory)[keyof typeof FailureCategory]

export class TerminalTestError extends Error {
  readonly terminal = true
  readonly category: FailureCategory
  constructor(
    message: string,
    category: FailureCategory = FailureCategory.ASSERTION_FAILURE,
    options?: { cause?: unknown },
  ) {
    super(message)
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause
    this.name = "TerminalTestError"
    this.category = category
  }
}

export class TransientTestError extends Error {
  readonly terminal = false
  readonly category: FailureCategory
  constructor(
    message: string,
    category: FailureCategory = FailureCategory.UI_STATE_TIMEOUT,
    options?: { cause?: unknown },
  ) {
    super(message)
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause
    this.name = "TransientTestError"
    this.category = category
  }
}

export class BrowserEvalError extends TransientTestError {
  constructor(message = "Browser evaluation failed", options?: { cause?: unknown }) {
    super(message, FailureCategory.UI_STATE_TIMEOUT, options)
    this.name = "BrowserEvalError"
  }
}

const TRANSIENT_CDP_NULL_DOM_PATTERNS = [
  "Cannot read properties of null",
  "Cannot read properties of undefined",
  "Cannot read property ",
  "null is not an object",
  "undefined is not an object",
]

const TRANSIENT_CDP_CONTEXT_PATTERNS = [
  "Execution context was destroyed",
  "Cannot find context with specified id",
  "Cannot find context",
  "Inspected target navigated or closed",
]

/**
 * Classifies CDP Runtime.evaluate exceptionDetails into either a bounded
 * transient BrowserEvalError (only known navigation/context loss or null-DOM
 * readiness TypeError) or a fail-fast TerminalTestError for JS programming
 * bugs (ReferenceError, SyntaxError, RangeError, non-DOM TypeError, unknown).
 * Emits sanitized error classes only; never leaks DOM text, URLs, or payloads.
 */
export function classifyCdpExceptionDetails(
  exceptionDetails: { text?: string; exception?: { className?: string; description?: string } } | undefined,
  label = "Browser evaluation",
): BrowserEvalError | TerminalTestError {
  const className = exceptionDetails?.exception?.className ?? "Unknown"
  const rawDesc = String(exceptionDetails?.exception?.description ?? exceptionDetails?.text ?? "")

  if (TRANSIENT_CDP_CONTEXT_PATTERNS.some((p) => rawDesc.includes(p))) {
    return new BrowserEvalError(`${label}: transient navigation context`)
  }
  if (className === "TypeError" && TRANSIENT_CDP_NULL_DOM_PATTERNS.some((p) => rawDesc.includes(p))) {
    return new BrowserEvalError(`${label}: transient DOM readiness TypeError`)
  }
  return new TerminalTestError(
    `${label} failed (${className})`,
    FailureCategory.BROWSER_RUNTIME_ERROR,
  )
}

export class TestTimeoutError extends Error {
  readonly category: FailureCategory
  readonly elapsedMs: number
  readonly timeoutMs: number
  constructor(
    message: string,
    category: FailureCategory,
    elapsedMs: number,
    timeoutMs: number,
    options?: { cause?: unknown },
  ) {
    super(message)
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause
    this.name = "TestTimeoutError"
    this.category = category
    this.elapsedMs = elapsedMs
    this.timeoutMs = timeoutMs
  }
}

export function isTerminalError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  if ((err as { terminal?: unknown }).terminal === true) return true
  if ((err as { terminal?: unknown }).terminal === false) return false
  const name = (err as { name?: unknown }).name
  const code = (err as { code?: unknown }).code
  if (name === "TypeError") {
    const msg = (err as { message?: unknown }).message
    const causeCode = (err as { cause?: { code?: unknown } }).cause?.code
    const isNetworkFetchError =
      msg === "fetch failed" ||
      (typeof causeCode === "string" &&
        ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND"].includes(causeCode))
    return !isNetworkFetchError
  }
  if (
    name === "AssertionError" ||
    code === "ERR_ASSERTION" ||
    name === "ReferenceError" ||
    name === "SyntaxError" ||
    name === "RangeError"
  ) {
    return true
  }
  return false
}

export class Deadline {
  readonly startMs: number
  readonly endMs: number
  readonly timeoutMs: number
  readonly label: string
  private readonly controller = new AbortController()
  private readonly cleanupFns: Array<() => void> = []
  private disposed = false

  private constructor(
    timeoutMs: number,
    label: string,
    startMs = performance.now(),
    endMs = startMs + timeoutMs,
  ) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new TerminalTestError(`Invalid timeoutMs: ${timeoutMs}`, FailureCategory.ASSERTION_FAILURE)
    }
    this.timeoutMs = timeoutMs
    this.label = label
    this.startMs = startMs
    this.endMs = endMs
  }

  static fromTimeout(timeoutMs: number, label = "operation"): Deadline {
    return new Deadline(timeoutMs, label)
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  elapsedMs(): number {
    return Math.max(0, performance.now() - this.startMs)
  }

  remainingMs(): number {
    if (this.controller.signal.aborted) return 0
    return Math.max(0, this.endMs - performance.now())
  }

  isExpired(): boolean {
    return this.controller.signal.aborted || performance.now() >= this.endMs
  }

  assertNotExpired(category: FailureCategory = FailureCategory.UI_STATE_TIMEOUT): void {
    if (this.controller.signal.aborted) {
      throw new TerminalTestError(
        `Cancelled ${this.label}: ${String(this.controller.signal.reason ?? "aborted")}`,
        FailureCategory.CANCELLED,
      )
    }
    if (performance.now() >= this.endMs) {
      throw new TestTimeoutError(
        `Timeout waiting for ${this.label} (${this.timeoutMs}ms)`,
        category,
        Math.round(this.elapsedMs()),
        this.timeoutMs,
      )
    }
  }

  child(maxChildMs: number, label?: string): Deadline {
    const now = performance.now()
    const boundedMs = Math.max(0, Math.min(maxChildMs, Math.max(0, this.endMs - now)))
    const child = new Deadline(boundedMs, label ?? this.label, now, now + boundedMs)
    if (this.controller.signal.aborted) {
      child.abort(this.controller.signal.reason)
      return child
    }
    const onParentAbort = () => child.abort(this.controller.signal.reason)
    this.controller.signal.addEventListener("abort", onParentAbort, { once: true })
    child.cleanupFns.push(() => this.controller.signal.removeEventListener("abort", onParentAbort))
    return child
  }

  abort(reason: unknown = "Deadline aborted"): void {
    if (!this.controller.signal.aborted) {
      this.controller.abort(reason)
    }
    this.dispose()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    while (this.cleanupFns.length > 0) {
      const fn = this.cleanupFns.pop()!
      try {
        fn()
      } catch {
        // Best-effort listener cleanup
      }
    }
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  if (signal?.aborted) {
    return Promise.reject(
      new TerminalTestError(`Aborted before sleep: ${String(signal.reason ?? "aborted")}`, FailureCategory.CANCELLED),
    )
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      reject(new TerminalTestError(`Aborted during sleep: ${String(signal?.reason ?? "aborted")}`, FailureCategory.CANCELLED))
    }
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort)
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export async function raceWithDeadline<T>(
  operation: (signal: AbortSignal, remainingMs: number) => Promise<T>,
  deadline: Deadline,
  category: FailureCategory = FailureCategory.UI_STATE_TIMEOUT,
  onTimeoutOrAbort?: () => void,
): Promise<T> {
  deadline.assertNotExpired(category)
  const rem = deadline.remainingMs()
  if (rem <= 0) {
    throw new TestTimeoutError(
      `Timeout waiting for ${deadline.label} (${deadline.timeoutMs}ms)`,
      category,
      Math.round(deadline.elapsedMs()),
      deadline.timeoutMs,
    )
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const localController = new AbortController()
  const onParentAbort = () => localController.abort(deadline.signal.reason)
  deadline.signal.addEventListener("abort", onParentAbort, { once: true })

  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => {
        if (settled) return
        settled = true
        localController.abort("Deadline expired")
        try {
          onTimeoutOrAbort?.()
        } catch {
          // Ignore cleanup errors on timeout
        }
        reject(
          new TestTimeoutError(
            `Timeout waiting for ${deadline.label} (${deadline.timeoutMs}ms)`,
            category,
            Math.round(deadline.elapsedMs()),
            deadline.timeoutMs,
          ),
        )
      }, rem)

      const onAbort = () => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        try {
          onTimeoutOrAbort?.()
        } catch {
          // Ignore cleanup errors on abort
        }
        reject(
          new TerminalTestError(
            `Cancelled ${deadline.label}: ${String(deadline.signal.reason ?? "aborted")}`,
            FailureCategory.CANCELLED,
          ),
        )
      }
      deadline.signal.addEventListener("abort", onAbort, { once: true })

      Promise.resolve()
        .then(() => operation(localController.signal, rem))
        .then(
          (val) => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            deadline.signal.removeEventListener("abort", onAbort)
            resolve(val)
          },
          (err) => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            deadline.signal.removeEventListener("abort", onAbort)
            reject(err)
          },
        )
    })
  } finally {
    if (timer) clearTimeout(timer)
    deadline.signal.removeEventListener("abort", onParentAbort)
  }
}

export interface UntilContext {
  signal: AbortSignal
  remainingMs: () => number
  elapsedMs: () => number
  attempt: number
  deadline: Deadline
}

export interface UntilOptions {
  intervalMs?: number
  category?: FailureCategory
}

export async function until<T>(
  check: (ctx: UntilContext) => Promise<T | false | null | undefined>,
  timeoutOrDeadline: number | Deadline = 30000,
  desc = "condition",
  options: UntilOptions = {},
): Promise<T> {
  const ownsDeadline = typeof timeoutOrDeadline === "number"
  const deadline = ownsDeadline
    ? Deadline.fromTimeout(timeoutOrDeadline, desc)
    : timeoutOrDeadline.child(timeoutOrDeadline.remainingMs(), desc)
  const intervalMs = Math.max(5, options.intervalMs ?? 100)
  const category = options.category ?? FailureCategory.UI_STATE_TIMEOUT

  let lastError: unknown
  let attempt = 0

  try {
    while (!deadline.isExpired()) {
      attempt++
      try {
        const result = await raceWithDeadline(
          (signal) =>
            check({
              signal,
              remainingMs: () => deadline.remainingMs(),
              elapsedMs: () => deadline.elapsedMs(),
              attempt,
              deadline,
            }),
          deadline,
          category,
        )
        if (result !== false && result !== null && result !== undefined) return result as T
      } catch (err) {
        if (err instanceof TestTimeoutError) {
          throw new TestTimeoutError(
            `Timeout waiting for ${desc} (${deadline.timeoutMs}ms)${lastError ? `: ${formatErrorMessage(lastError)}` : ""}`,
            category,
            Math.round(deadline.elapsedMs()),
            deadline.timeoutMs,
            { cause: lastError ?? err },
          )
        }
        if (isTerminalError(err)) {
          throw err
        }
        lastError = err
      }

      const rem = deadline.remainingMs()
      if (rem <= 0) break
      await sleep(Math.min(intervalMs, rem), deadline.signal)
    }

    if (deadline.signal.aborted) {
      throw new TerminalTestError(
        `Cancelled waiting for ${desc}: ${String(deadline.signal.reason ?? "aborted")}`,
        FailureCategory.CANCELLED,
        { cause: lastError },
      )
    }
    throw new TestTimeoutError(
      `Timeout waiting for ${desc} (${deadline.timeoutMs}ms)${lastError ? `: ${formatErrorMessage(lastError)}` : ""}`,
      category,
      Math.round(deadline.elapsedMs()),
      deadline.timeoutMs,
      { cause: lastError },
    )
  } finally {
    if (ownsDeadline) deadline.abort("until finished")
    else deadline.dispose()
  }
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

export function computeTotp(secret: string, counterOrNowMs: bigint | number = Date.now()): string {
  let bits = ""
  for (const c of secret.toUpperCase().replace(/=+$/, "")) {
    const n = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c)
    assert.ok(n >= 0, "B18_INVALID_OTP_SEED")
    bits += n.toString(2).padStart(5, "0")
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
  const counterVal =
    typeof counterOrNowMs === "bigint" ? counterOrNowMs : BigInt(Math.floor(counterOrNowMs / 30000))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(counterVal)
  const h = createHmac("sha1", key).update(counter).digest()
  const i = h[h.length - 1] & 15
  return ((h.readUInt32BE(i) & 0x7fffffff) % 1000000).toString().padStart(6, "0")
}

export interface SafeTotpWindow {
  counter: number
  remainingWindowMs: number
}

export async function nextSafeTotpWindow(
  lastCounter: number,
  opts: {
    minRemainingMs?: number
    timeoutMs?: number
    deadline?: Deadline
    nowMs?: () => number
    desc?: string
  } = {},
): Promise<SafeTotpWindow> {
  const minRemainingMs = opts.minRemainingMs ?? 10000
  assert.ok(minRemainingMs > 0 && minRemainingMs < 30000, "minRemainingMs must be in (0, 30000)")
  const nowFn = opts.nowMs ?? (() => Date.now())
  const timeout = opts.deadline ?? opts.timeoutMs ?? 60000
  const desc = opts.desc ?? "Fresh native TOTP window"

  return until(
    async () => {
      const now = nowFn()
      const counter = Math.floor(now / 30000)
      const remainingWindowMs = 30000 - (now % 30000)
      if (counter > lastCounter && remainingWindowMs >= minRemainingMs) {
        return { counter, remainingWindowMs }
      }
      return false
    },
    timeout,
    desc,
    { intervalMs: 100, category: FailureCategory.AUTHENTICATION_REJECTED },
  )
}
