import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, existsSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn } from "node:child_process"
import { ManagedChrome, killProcessTree } from "../chrome-cdp.ts"
import { FailureCategory, TerminalTestError, Deadline } from "../timing.ts"
import { sanitizeDiagnosticRecord, formatSanitizedDiagnostic, classifyFailureCategory } from "../diagnostics.ts"

test("ManagedChrome: send rejects immediately if not started or closed", async () => {
  const mc = new ManagedChrome({ profilePrefix: "chrome-unit-test-" })
  assert.equal(existsSync(mc.root), true)

  await assert.rejects(
    () => mc.send("Runtime.evaluate", { expression: "1" }, 500),
    (err: unknown) => err instanceof TerminalTestError && err.category === FailureCategory.BROWSER_PROCESS_EXITED,
  )

  const cleaned = await mc.close()
  assert.equal(cleaned, true)
  assert.equal(existsSync(mc.root), false)
})

test("ManagedChrome: send rejects with CANCELLED after close()", async () => {
  const mc = new ManagedChrome({ profilePrefix: "chrome-unit-close-" })
  await mc.close()
  await assert.rejects(
    () => mc.send("Runtime.evaluate", { expression: "1" }, Deadline.fromTimeout(500)),
    (err: unknown) => err instanceof TerminalTestError && err.category === FailureCategory.CANCELLED,
  )
})

test("killProcessTree: terminates spawned child process cleanly", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    detached: process.platform !== "win32",
  })
  assert.ok(child.pid)
  killProcessTree(child)
  await new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    child.once("exit", () => resolve())
    setTimeout(resolve, 2000)
  })
  assert.ok(child.exitCode !== null || child.signalCode !== null)
})

test("diagnostics: strict allowlist strips secrets, tokens, and unknown fields", () => {
  const canary = "CANARY_SECRET_999"
  const raw = {
    scenario: "b06-select",
    phase: "native-challenge-login",
    elapsedMs: 120,
    remainingMs: 34880,
    chromeAlive: true,
    cdpConnected: false,
    failureCategory: FailureCategory.CDP_CONNECTION_LOST,
    cookie: "da_session=SECRET_TOKEN",
    mfaSeed: "JBSWY3DPEHPK3PXP",
    password: "my-password",
    rawHtml: "<div>leak</div>",
    headSha: `sha-${canary}`,
  }
  const sanitized = sanitizeDiagnosticRecord(raw, [canary])
  assert.equal("cookie" in sanitized, false)
  assert.equal("mfaSeed" in sanitized, false)
  assert.equal("password" in sanitized, false)
  assert.equal("rawHtml" in sanitized, false)
  assert.equal(sanitized.headSha, "[REDACTED]")
  const formatted = formatSanitizedDiagnostic("B06 diag", raw, [canary])
  assert.equal(formatted.includes("SECRET_TOKEN"), false)
  assert.equal(formatted.includes(canary), false)
  assert.equal(classifyFailureCategory(new TerminalTestError("x", FailureCategory.BROWSER_PROCESS_EXITED)), FailureCategory.BROWSER_PROCESS_EXITED)
})
