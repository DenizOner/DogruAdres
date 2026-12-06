import test from "node:test"
import assert from "node:assert/strict"
import {
  BrowserEvalError,
  classifyCdpExceptionDetails,
  Deadline,
  FailureCategory,
  TerminalTestError,
  TransientTestError,
  TestTimeoutError,
  until,
  raceWithDeadline,
  sleep,
  computeTotp,
  nextSafeTotpWindow,
} from "../timing"

test("Deadline: child budget cannot exceed parent remaining budget", async () => {
  const parent = Deadline.fromTimeout(80, "parent")
  await sleep(30)
  const child = parent.child(500, "child")
  assert.ok(child.remainingMs() <= 60, `Expected child <= 60ms, got ${child.remainingMs()}`)
  parent.abort("parent stopped")
  assert.equal(child.signal.aborted, true)
  child.dispose()
  parent.dispose()
})

test("until: single call exceeding deadline fails promptly with TestTimeoutError", async () => {
  const start = performance.now()
  let abortedObserved = false
  await assert.rejects(
    () =>
      until(
        async ({ signal }) => {
          signal.addEventListener("abort", () => {
            abortedObserved = true
          }, { once: true })
          await new Promise((r) => {
            const t = setTimeout(r, 2000)
            signal.addEventListener("abort", () => clearTimeout(t), { once: true })
          })
          return true
        },
        60,
        "slow single check",
      ),
    (err: unknown) => err instanceof TestTimeoutError && err.category === FailureCategory.UI_STATE_TIMEOUT,
  )
  const elapsed = performance.now() - start
  assert.ok(elapsed < 1000, `Expected prompt timeout (<1000ms vs 2000ms work), got ${elapsed}ms`)
  assert.equal(abortedObserved, true, "AbortSignal must fire on timeout")
})

test("until: AssertionError and TerminalTestError fail immediately without waiting for deadline", async () => {
  const start = performance.now()
  let attempts = 0
  await assert.rejects(
    () =>
      until(
        async () => {
          attempts++
          assert.equal(1, 2, "real assertion failure")
          return true
        },
        2000,
        "assertion test",
      ),
    (err: unknown) => (err as Error)?.name === "AssertionError",
  )
  assert.equal(attempts, 1)
  assert.ok(performance.now() - start < 200)

  attempts = 0
  await assert.rejects(
    () =>
      until(
        async () => {
          attempts++
          throw new TerminalTestError("ws closed", FailureCategory.CDP_CONNECTION_LOST)
        },
        2000,
        "terminal test",
      ),
    (err: unknown) => err instanceof TerminalTestError && err.category === FailureCategory.CDP_CONNECTION_LOST,
  )
  assert.equal(attempts, 1)
})

test("until: TransientTestError retries until success or deadline", async () => {
  let count = 0
  const val = await until(
    async () => {
      count++
      if (count < 3) throw new TransientTestError("navigating", FailureCategory.NAVIGATION_TIMEOUT)
      return "ready"
    },
    500,
    "transient recovery",
    { intervalMs: 10 },
  )
  assert.equal(val, "ready")
  assert.equal(count, 3)

  // Node/Bun fetch() throws TypeError('fetch failed') on ECONNREFUSED during server startup
  let fetchAttempts = 0
  const fetchVal = await until(
    async () => {
      fetchAttempts++
      if (fetchAttempts < 3) throw new TypeError("fetch failed")
      return "connected"
    },
    500,
    "loopback fetch startup",
    { intervalMs: 10 },
  )
  assert.equal(fetchVal, "connected")
  assert.equal(fetchAttempts, 3)

  // Programming TypeError (not fetch failed) MUST remain terminal and fail fast on attempt 1
  let progTypeErrAttempts = 0
  await assert.rejects(
    () =>
      until(
        async () => {
          progTypeErrAttempts++
          throw new TypeError("Cannot read properties of undefined (reading 'foo')")
        },
        2000,
        "programming TypeError fast-fail",
      ),
    (err: unknown) => err instanceof TypeError,
  )
  assert.equal(progTypeErrAttempts, 1)
})

test("raceWithDeadline: cancellation invokes cleanup and ignores late resolution", async () => {
  const deadline = Deadline.fromTimeout(50, "race-cancel")
  let cleaned = false
  let lateResolved = false
  await assert.rejects(
    () =>
      raceWithDeadline(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              lateResolved = true
              resolve("late")
            }, 120)
          }),
        deadline,
        FailureCategory.HTTP_REQUEST_TIMEOUT,
        () => {
          cleaned = true
        },
      ),
    (err: unknown) => err instanceof TestTimeoutError && err.category === FailureCategory.HTTP_REQUEST_TIMEOUT,
  )
  assert.equal(cleaned, true)
  assert.equal(lateResolved, false)
  deadline.dispose()
})

test("computeTotp & nextSafeTotpWindow: deterministic counter prevents 30s boundary skew", async () => {
  const secret = "JBSWY3DPEHPK3PXP"
  // RFC 6238 / standard base32 test: same counter -> identical code, different counter -> distinct
  const c1 = computeTotp(secret, 1000n)
  const c1Repeat = computeTotp(secret, 1000n)
  const c2 = computeTotp(secret, 1001n)
  assert.match(c1, /^\d{6}$/)
  assert.equal(c1, c1Repeat)
  assert.notEqual(c1, c2)

  // Simulated clock at t = 29,990ms (counter 0, only 10ms remaining) -> advances to counter 1 (30,000ms)
  let fakeNow = 29990
  const win = await nextSafeTotpWindow(-1, {
    minRemainingMs: 10000,
    timeoutMs: 1000,
    nowMs: () => {
      const cur = fakeNow
      fakeNow += 20
      return cur
    },
  })
  assert.equal(win.counter, 1)
  assert.ok(win.remainingWindowMs >= 10000)
})

test("F05-R1: classifyCdpExceptionDetails separates transient DOM/context errors from terminal JS bugs", () => {
  const nullDom = classifyCdpExceptionDetails({
    exception: { className: "TypeError", description: "TypeError: Cannot read properties of null (reading 'hidden')" },
  })
  assert.ok(nullDom instanceof BrowserEvalError)
  assert.equal(nullDom.terminal, false)

  const ctxLost = classifyCdpExceptionDetails({
    text: "Uncaught",
    exception: { className: "Error", description: "Execution context was destroyed." },
  })
  assert.ok(ctxLost instanceof BrowserEvalError)
  assert.equal(ctxLost.terminal, false)

  for (const [className, description] of [
    ["ReferenceError", "ReferenceError: secretVar is not defined"],
    ["SyntaxError", "SyntaxError: Unexpected token '}'"],
    ["RangeError", "RangeError: Maximum call stack size exceeded"],
    ["TypeError", "TypeError: window.notAFunction is not a function"],
    ["Error", "Error: arbitrary failure https://secret.example.invalid/?token=abc"],
  ]) {
    const err = classifyCdpExceptionDetails({ exception: { className, description } }, "B19 wait")
    assert.ok(err instanceof TerminalTestError, `${className} must be TerminalTestError`)
    assert.equal(err.terminal, true)
    assert.equal(err.category, FailureCategory.BROWSER_RUNTIME_ERROR)
    assert.ok(!err.message.includes("secret.example.invalid"), "Must never leak URLs or secrets")
    assert.ok(!err.message.includes("secretVar"), "Must never leak raw JS identifiers")
  }
})
