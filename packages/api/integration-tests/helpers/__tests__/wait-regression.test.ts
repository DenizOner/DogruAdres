import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { ManagedChrome } from "../chrome-cdp"
import { B19Chrome } from "../../postgres/managed-chrome-browser"
import { B06Chrome } from "../../postgres/mfa-enrollment-ui-browser"
import { BrowserEvalError, Deadline, FailureCategory, TerminalTestError, TestTimeoutError, until } from "../timing"

test("B06Chrome.wait uses the extended default timeout with an immediately ready page", async () => {
  // Construct only the prototype: no Chrome process, profile directory or
  // network connection is created by this default-argument contract check.
  const chrome = Object.create(B06Chrome.prototype) as B06Chrome
  let probes = 0
  Object.defineProperty(chrome, "evalForWait", { value: async () => {
    probes += 1
    return true
  } })

  await chrome.wait("true")
  assert.equal(probes, 1)
})

test("F01/F05: BrowserEvalError retries cleanly while real AssertionError fails fast", async () => {
  let evalCount = 0
  const ok = await until(
    async () => {
      evalCount++
      if (evalCount < 3) throw new BrowserEvalError("Cannot read properties of null (reading 'hidden')")
      return true
    },
    500,
    "transient DOM eval",
    { intervalMs: 10 },
  )
  assert.equal(ok, true)
  assert.equal(evalCount, 3)

  let assertCount = 0
  await assert.rejects(
    () =>
      until(
        async () => {
          assertCount++
          assert.equal(1, 2, "real assertion")
          return true
        },
        2000,
        "real assertion fast-fail",
      ),
    (err: unknown) => (err as Error)?.name === "AssertionError",
  )
  assert.equal(assertCount, 1)
})

test("F01: real Chrome Page.reload transient DOM absence recovers cleanly and rejects on disconnect", { timeout: 25000 }, async () => {
  let loadCount = 0
  const server = createServer((_req, res) => {
    loadCount++
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
    // On reload (loadCount >= 2), delay rendering #workspace and #notification-count by 350ms
    const delayMs = loadCount >= 2 ? 350 : 0
    res.end(`<!doctype html><html><body><script>
      setTimeout(() => {
        const w = document.createElement('div');
        w.id = 'workspace';
        w.hidden = false;
        const c = document.createElement('span');
        c.id = 'notification-count';
        c.textContent = '(0 okunmamış)';
        w.appendChild(c);
        document.body.appendChild(w);
      }, ${delayMs});
    </script></body></html>`)
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert.ok(address && typeof address !== "string", "The local test server must expose a TCP address")
  const port = address.port
  const chrome = new ManagedChrome({ profilePrefix: "da-b19-reload-" })
  try {
    await chrome.start({ cdpStartupTimeoutMs: 20000 })
    await chrome.send("Page.enable")
    await chrome.send("Runtime.enable")
    await chrome.send("Page.navigate", { url: `http://127.0.0.1:${port}/` })

    const waitForDom = async (timeoutMs: number) => {
      const dl = Deadline.fromTimeout(timeoutMs, "B19 reload DOM")
      try {
        await until(
          async ({ remainingMs, signal }) => {
            const stepDl = dl.child(Math.max(250, Math.min(5000, remainingMs())), "eval")
            try {
              const r = await chrome.send<{
                exceptionDetails?: unknown
                result?: { value?: unknown }
              }>(
                "Runtime.evaluate",
                {
                  expression:
                    "!document.getElementById('workspace').hidden && document.getElementById('notification-count').textContent==='(0 okunmamış)'",
                  returnByValue: true,
                  awaitPromise: true,
                },
                stepDl,
                signal,
              )
              if (r.exceptionDetails) throw new BrowserEvalError("DOM not ready yet")
              return r.result?.value === true
            } catch (err) {
              if (err instanceof TerminalTestError) throw err
              if (err instanceof TestTimeoutError || err instanceof BrowserEvalError) return false
              throw err
            } finally {
              stepDl.dispose()
            }
          },
          dl,
          "B19 reload DOM",
          { intervalMs: 50 },
        )
      } finally {
        dl.dispose()
      }
    }

    await waitForDom(5000)
    await chrome.send("Page.reload")
    await waitForDom(5000)

    // Negative: closing WS must cause TerminalTestError immediately (not 5s timeout)
    chrome.ws?.close()
    await assert.rejects(
      () => waitForDom(5000),
      (err: unknown) => err instanceof TerminalTestError && err.category === FailureCategory.CDP_CONNECTION_LOST,
    )
  } finally {
    await chrome.close()
    server.closeAllConnections?.()
    server.close()
  }
})

test("F01-R1/F05-R1: direct B19Chrome.wait() handles Page.reload transient DOM & fails fast on ReferenceError", { timeout: 25000 }, async () => {
  let loadCount = 0
  const server = createServer((_req, res) => {
    loadCount++
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
    const delayMs = loadCount >= 2 ? 350 : 0
    res.end(`<!doctype html><html><body><script>
      setTimeout(() => {
        const w = document.createElement('div');
        w.id = 'workspace';
        w.hidden = false;
        const c = document.createElement('span');
        c.id = 'notification-count';
        c.textContent = '(0 okunmamış)';
        w.appendChild(c);
        document.body.appendChild(w);
      }, ${delayMs});
    </script></body></html>`)
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert.ok(address && typeof address !== "string", "The local test server must expose a TCP address")
  const port = address.port
  const b19 = new B19Chrome("https://127.0.0.1:" + port, "F01-R1-direct")
  const managed = (b19 as unknown as { managed: ManagedChrome }).managed
  try {
    await managed.start({ cdpStartupTimeoutMs: 20000 })
    await b19.send("Page.enable")
    await b19.send("Runtime.enable")
    await b19.send("Page.navigate", { url: `http://127.0.0.1:${port}/` })

    await b19.wait("!document.getElementById('workspace').hidden && document.getElementById('notification-count').textContent==='(0 okunmamış)'", 5000)
    await b19.send("Page.reload")
    await b19.wait("!document.getElementById('workspace').hidden && document.getElementById('notification-count').textContent==='(0 okunmamış)'", 5000)

    // F05-R1: real ReferenceError inside B19Chrome.wait() must fail fast as TerminalTestError (not 5s timeout)
    const start = Date.now()
    await assert.rejects(
      () => b19.wait("nonExistentIdentifierForF05R1 === true", 5000),
      (err: unknown) => err instanceof TerminalTestError && err.category === FailureCategory.BROWSER_RUNTIME_ERROR,
    )
    assert.ok(Date.now() - start < 2000, "ReferenceError must fail fast well before 5s deadline")
  } finally {
    await b19.close()
    server.closeAllConnections?.()
    server.close()
  }
})
