import assert from "node:assert/strict"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  Deadline,
  FailureCategory,
  sleep,
  TerminalTestError,
  TestTimeoutError,
  TransientTestError,
  until,
} from "./timing"


/**
 * Serializes a string for safe embedding in JavaScript source sent to CDP.
 *
 * JSON.stringify protects quotes and control characters, but characters such as
 * </script> and JavaScript line separators need additional encoding before the
 * result is concatenated into Runtime.evaluate source text.
 */
export function toJavaScriptStringLiteral(value: string): string {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new TypeError("Unable to serialize JavaScript string literal")
  }

  return serialized.replace(/[<>&\/\u2028\u2029]/g, (character) => {
    switch (character) {
      case "<": return "\\u003C"
      case ">": return "\\u003E"
      case "&": return "\\u0026"
      case "/": return "\\u002F"
      case "\u2028": return "\\u2028"
      case "\u2029": return "\\u2029"
      default: return character
    }
  })
}

export function findChromeBinary(): string {
  for (const envVar of ["CHROME_BIN", "CHROME_PATH"]) {
    const val = process.env[envVar]
    if (val && existsSync(val)) return val
  }
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : [
          "/usr/bin/google-chrome",
          "/usr/bin/google-chrome-stable",
          "/usr/bin/chromium-browser",
          "/usr/bin/chromium",
        ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new TerminalTestError(
    "REFUSED: compatible Chrome/Chromium binary not found on runner",
    FailureCategory.FIXTURE_SETUP_FAILURE,
  )
}

export function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const s = createServer()
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      s.close((err) => (err ? reject(err) : resolvePort(port)))
    })
    s.on("error", reject)
  })
}

/**
 * Reads the port selected by Chrome when launched with --remote-debugging-port=0.
 * Chrome writes the port and browser WebSocket path to DevToolsActivePort only
 * after it has selected a real listening port. This removes the free-port TOCTOU
 * race (time-of-check/time-of-use) between our test process and Chrome.
 */
export function readDevToolsActivePort(userDataDir: string): number | null {
  const activePortFile = join(userDataDir, "DevToolsActivePort")
  if (!existsSync(activePortFile)) return null
  try {
    const [rawPort, browserPath] = readFileSync(activePortFile, "utf8").split(/\r?\n/)
    const port = Number(rawPort)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    if (!/^\/devtools\/browser\/[A-Za-z0-9_-]{8,128}$/.test(browserPath ?? "")) return null
    return port
  } catch {
    // Chrome may be writing the file; the caller retries until its own deadline.
    return null
  }
}

export function killProcessTree(proc: ChildProcess | undefined): void {
  if (!proc) return
  try {
    if (process.platform === "win32" && proc.pid) {
      spawnSync("taskkill", ["/pid", String(proc.pid), "/f", "/t"], { stdio: "ignore" })
      return
    }
    if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
      try {
        process.kill(-proc.pid, "SIGKILL")
      } catch {
        // Process may not be a process-group leader
      }
    }
    if (!proc.killed && proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGKILL")
    }
  } catch {
    // Best-effort process termination
  }
}

export async function removeDirWithRetry(dirPath: string, timeoutMs = 6000): Promise<void> {
  if (!existsSync(dirPath)) return
  const dl = Deadline.fromTimeout(timeoutMs, `cleanup ${dirPath}`)
  try {
    while (existsSync(dirPath) && !dl.isExpired()) {
      try {
        rmSync(dirPath, { recursive: true, force: true })
        if (!existsSync(dirPath)) return
      } catch (err: unknown) {
        const code = (err as { code?: string } | null)?.code
        if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") {
          throw err
        }
      }
      const rem = dl.remainingMs()
      if (rem <= 0) break
      await sleep(Math.min(150, rem))
    }
    if (existsSync(dirPath)) {
      rmSync(dirPath, { recursive: true, force: true })
    }
  } finally {
    dl.dispose()
  }
}

export function installNssTrust(rootDir: string, caCertPath: string, certName = "B06 task CA"): void {
  const nss = join(rootDir, ".pki", "nssdb")
  mkdirSync(nss, { recursive: true })
  for (const args of [
    ["-N", "--empty-password", "-d", "sql:" + nss],
    ["-A", "-d", "sql:" + nss, "-n", certName, "-t", "C,,", "-i", caCertPath],
  ]) {
    const res = spawnSync("certutil", args, { stdio: "ignore" })
    assert.equal(res.status, 0, "Task NSS trust setup")
  }
}

export interface PendingCdpCommand {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  method: string
}

export interface ManagedChromeOptions {
  profilePrefix?: string
  profileBaseDir?: string
  caCertPath?: string
  certName?: string
  cdpStartupTimeoutMs?: number
  initialUrl?: string
  extraArgs?: string[]
  onEvent?: (msg: { method: string; params?: unknown }) => void
}

export class ManagedChrome {
  readonly root: string
  chrome?: ChildProcess
  ws?: WebSocket
  private nextId = 0
  private readonly pending = new Map<number, PendingCdpCommand>()
  private closed = false
  private wsClosed = false
  private chromeExited = false
  private onEvent?: (msg: { method: string; params?: unknown }) => void

  constructor(opts: { profilePrefix?: string; profileBaseDir?: string; onEvent?: (msg: { method: string; params?: unknown }) => void } = {}) {
    this.root = mkdtempSync(join(opts.profileBaseDir || tmpdir(), opts.profilePrefix ?? "chrome-da-profile-"))
    this.onEvent = opts.onEvent
  }

  get isAlive(): boolean {
    return Boolean(this.chrome && this.chrome.exitCode === null && this.chrome.signalCode === null && !this.chromeExited)
  }

  get isConnected(): boolean {
    return Boolean(this.ws && !this.wsClosed && this.ws.readyState === WebSocket.OPEN)
  }

  private rejectAllPending(reason: string, category: FailureCategory): void {
    for (const [id, p] of this.pending.entries()) {
      clearTimeout(p.timer)
      this.pending.delete(id)
      p.reject(new TerminalTestError(`${reason} (method=${p.method})`, category))
    }
  }

  async start(opts: ManagedChromeOptions = {}): Promise<void> {
    if (opts.onEvent) this.onEvent = opts.onEvent
    if (opts.caCertPath) {
      installNssTrust(this.root, opts.caCertPath, opts.certName ?? "B06 task CA")
    }
    let port = 0
    const startupTimeoutMs = opts.cdpStartupTimeoutMs ?? 30000
    const userDataDir = join(this.root, "profile")
    const args = [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      "--remote-debugging-address=127.0.0.1",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--user-data-dir=${userDataDir}`,
      ...(opts.extraArgs ?? []),
      opts.initialUrl ?? "about:blank",
    ]
    let browserId = ""
    let stderrBuf = ""
    this.chrome = spawn(findChromeBinary(), args, {
      stdio: ["ignore", "ignore", "pipe"],
      detached: process.platform !== "win32",
      env: opts.caCertPath ? { ...process.env, HOME: this.root } : process.env,
    })
    this.chrome.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderrBuf.length < 4096) {
        stderrBuf += String(chunk)
        const m = stderrBuf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/([A-Za-z0-9_-]{8,128})/)
        if (m) { port = Number(m[1]); browserId = m[2] }
      }
    })

    this.chrome.once("exit", (code, signal) => {
      this.chromeExited = true
      this.rejectAllPending(
        `Chrome process exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"})`,
        FailureCategory.BROWSER_PROCESS_EXITED,
      )
    })

    let httpDevToolsAvailable = false
    try {
      await until(
        async ({ remainingMs }) => {
          if (!this.isAlive) {
            throw new TerminalTestError("B06 CDP startup failed: Chrome exited", FailureCategory.BROWSER_PROCESS_EXITED)
          }
          if (browserId) return true
          if (!port) port = readDevToolsActivePort(userDataDir) ?? 0
          if (!port) return false
          const reqMs = Math.max(100, Math.min(1500, remainingMs()))
          try {
            const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
              signal: AbortSignal.timeout(reqMs),
            })
            if (res.ok) {
              httpDevToolsAvailable = true
              return true
            }
          } catch {
            // Still starting
          }
          return false
        },
        startupTimeoutMs,
        "Chrome CDP startup",
        { intervalMs: 100, category: FailureCategory.BROWSER_PROCESS_EXITED },
      )
    } catch (err) {
      if (err instanceof TerminalTestError) throw err
      const stopped = !this.isAlive
      throw new TerminalTestError(
        stopped
          ? "B06 CDP startup failed: Chrome exited"
          : "B06 CDP startup timed out: Chrome process still running",
        stopped ? FailureCategory.BROWSER_PROCESS_EXITED : FailureCategory.CDP_CONNECTION_LOST,
        { cause: err },
      )
    }

    let safePageTargetId: string | undefined
    if (!httpDevToolsAvailable) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })
        httpDevToolsAvailable = res.ok
      } catch {
        httpDevToolsAvailable = false
      }
    }

    if (httpDevToolsAvailable) {
      const tabsRes = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })
      const tabs = (await tabsRes.json()) as Array<{ id?: string; type?: string; webSocketDebuggerUrl?: string }>
      let pageTab = tabs.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
      if (!pageTab) {
        const newTabRes = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
          method: "PUT",
          signal: AbortSignal.timeout(3000),
        })
        if (newTabRes.ok) {
          pageTab = (await newTabRes.json()) as { id?: string; type?: string; webSocketDebuggerUrl?: string }
        }
      }
      if (pageTab?.webSocketDebuggerUrl) {
        const parsed = new URL(pageTab.webSocketDebuggerUrl)
        assert.equal(parsed.protocol, "ws:")
        assert.equal(parsed.hostname, "127.0.0.1")
        assert.equal(Number(parsed.port), port)
        const m = parsed.pathname.match(/^\/devtools\/page\/([A-Za-z0-9_-]{8,128})$/)
        if (m) safePageTargetId = m[1]
      }
    } else if (browserId) {
      safePageTargetId = await resolvePageTargetIdFromBrowserWs(port, browserId)
    }

    if (!safePageTargetId || !/^[A-Za-z0-9_-]{8,128}$/.test(safePageTargetId)) {
      throw new TerminalTestError("CDP page target unavailable", FailureCategory.CDP_CONNECTION_LOST)
    }

    const ws = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${safePageTargetId}`)
    this.ws = ws
    await new Promise<void>((resolve, reject) => {
      const openTimer = setTimeout(() => {
        reject(new TerminalTestError("CDP WebSocket open timeout", FailureCategory.CDP_CONNECTION_LOST))
      }, 5000)
      ws.onopen = () => {
        clearTimeout(openTimer)
        resolve()
      }
      ws.onerror = () => {
        clearTimeout(openTimer)
        reject(new TerminalTestError("CDP unavailable", FailureCategory.CDP_CONNECTION_LOST))
      }
    })

    ws.onclose = (ev) => {
      this.wsClosed = true
      if (!this.closed) {
        this.rejectAllPending(
          `CDP WebSocket closed unexpectedly (code=${ev.code})`,
          FailureCategory.CDP_CONNECTION_LOST,
        )
      }
    }

    ws.onerror = () => {
      if (!this.closed) {
        this.rejectAllPending("CDP WebSocket error", FailureCategory.CDP_CONNECTION_LOST)
      }
    }

    ws.onmessage = (e) => {
      let m: { method?: string; params?: unknown; id?: number; error?: { code?: number; message?: string }; result?: unknown }
      try {
        m = JSON.parse(e.data.toString())
      } catch {
        return
      }
      if (m.method && this.onEvent) {
        this.onEvent({ method: m.method, params: m.params })
      }
      if (m.id) {
        const p = this.pending.get(m.id)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(m.id)
        if (m.error) {
          const code = Number.isInteger(m.error.code) ? m.error.code : "unknown"
          const msgText = String(m.error.message ?? "")
          if (msgText.includes("Execution context was destroyed") || msgText.includes("Cannot find context")) {
            p.reject(
              new TransientTestError(
                `CDP rejected method=${p.method} code=${code}: ${msgText}`,
                FailureCategory.NAVIGATION_TIMEOUT,
              ),
            )
          } else {
            p.reject(new Error(`CDP rejected method=${p.method} code=${code}`))
          }
        } else {
          p.resolve(m.result)
        }
      }
    }
  }

  send<T = unknown>(
    method: string,
    params: object = {},
    timeoutOrDeadline: number | Deadline = 20000,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new TerminalTestError(`CDP closed before ${method}`, FailureCategory.CANCELLED))
    }
    if (!this.isAlive) {
      return Promise.reject(
        new TerminalTestError(`Chrome exited before ${method}`, FailureCategory.BROWSER_PROCESS_EXITED),
      )
    }
    if (!this.isConnected) {
      return Promise.reject(
        new TerminalTestError(`CDP WebSocket not connected for ${method}`, FailureCategory.CDP_CONNECTION_LOST),
      )
    }

    const effectiveSignal = signal ?? (timeoutOrDeadline instanceof Deadline ? timeoutOrDeadline.signal : undefined)
    if (effectiveSignal?.aborted) {
      return Promise.reject(
        new TerminalTestError(`CDP aborted before ${method}`, FailureCategory.CANCELLED),
      )
    }

    const timeoutMs =
      typeof timeoutOrDeadline === "number" ? timeoutOrDeadline : Math.max(1, Math.ceil(timeoutOrDeadline.remainingMs()))

    return new Promise<T>((resolve, reject) => {
      const id = ++this.nextId
      let settled = false
      const cleanupAbort = () => {
        if (effectiveSignal && onAbort) {
          effectiveSignal.removeEventListener("abort", onAbort)
        }
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.pending.delete(id)
        cleanupAbort()
        reject(new TerminalTestError(`CDP cancelled ${method}`, FailureCategory.CANCELLED))
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        this.pending.delete(id)
        cleanupAbort()
        reject(
          new TestTimeoutError(
            `CDP timeout ${method}`,
            FailureCategory.CDP_CONNECTION_LOST,
            timeoutMs,
            timeoutMs,
          ),
        )
      }, timeoutMs)

      effectiveSignal?.addEventListener("abort", onAbort, { once: true })

      this.pending.set(id, {
        method,
        timer,
        resolve: (val) => {
          if (settled) return
          settled = true
          cleanupAbort()
          resolve(val as T)
        },
        reject: (err) => {
          if (settled) return
          settled = true
          cleanupAbort()
          reject(err)
        },
      })
      try {
        this.ws!.send(JSON.stringify({ id, method, params }))
      } catch (err) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.pending.delete(id)
        cleanupAbort()
        reject(
          new TerminalTestError(`CDP send failed for ${method}`, FailureCategory.CDP_CONNECTION_LOST, {
            cause: err,
          }),
        )
      }
    })
  }

  async close(): Promise<boolean> {
    this.closed = true
    this.rejectAllPending("Closing", FailureCategory.CANCELLED)
    try {
      this.ws?.close()
    } catch {
      // Ignore WS close errors
    }
    if (this.chrome) {
      killProcessTree(this.chrome)
      await until(
        async () => this.chrome!.exitCode !== null || this.chrome!.signalCode !== null || this.chromeExited,
        8000,
        "Chrome child termination",
        { intervalMs: 50, category: FailureCategory.CLEANUP_FAILURE },
      ).catch(() => {
        killProcessTree(this.chrome)
      })
    }
    await removeDirWithRetry(this.root, 6000)
    assert.ok(!existsSync(this.root), `Chrome profile cleanup failed: ${this.root}`)
    return true
  }
}

async function resolvePageTargetIdFromBrowserWs(port: number, browserId: string): Promise<string> {
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, "Invalid loopback port")
  assert.match(browserId, /^[A-Za-z0-9_-]{8,128}$/, "Invalid browser DevTools ID")
  const ws = new WebSocket(`ws://127.0.0.1:${port}/devtools/browser/${browserId}`)
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new TerminalTestError("Browser WS open timeout", FailureCategory.CDP_CONNECTION_LOST)), 15000)
      ws.onopen = () => {
        clearTimeout(timer)
        resolve()
      }
      ws.onerror = () => {
        clearTimeout(timer)
        reject(new TerminalTestError("Browser WS unavailable", FailureCategory.CDP_CONNECTION_LOST))
      }
    })
    const rpc = <T = unknown>(id: number, method: string, params: object = {}): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new TestTimeoutError(`Browser WS timeout ${method}`, FailureCategory.CDP_CONNECTION_LOST, 5000, 5000)), 5000)
        const onMessage = (ev: MessageEvent) => {
          try {
            const msg = JSON.parse(String(ev.data))
            if (msg.id === id) {
              clearTimeout(timer)
              ws.removeEventListener("message", onMessage)
              if (msg.error) reject(new Error(msg.error.message || method))
              else resolve(msg.result as T)
            }
          } catch {
            // Ignore malformed messages
          }
        }
        ws.addEventListener("message", onMessage)
        ws.send(JSON.stringify({ id, method, params }))
      })

    const targetsRes = await rpc<{ targetInfos?: Array<{ targetId?: string; type?: string }> }>(1, "Target.getTargets")
    const infos = targetsRes.targetInfos ?? []
    let targetId = infos.find((t) => t.type === "page")?.targetId
    if (!targetId) {
      const created = await rpc<{ targetId?: string }>(2, "Target.createTarget", { url: "about:blank" })
      targetId = created?.targetId
    }
    if (!targetId || !/^[A-Za-z0-9_-]{8,128}$/.test(targetId)) {
      throw new TerminalTestError("CDP page target missing from Target.getTargets", FailureCategory.CDP_CONNECTION_LOST)
    }
    return targetId
  } finally {
    try {
      ws.close()
    } catch {
      // Ignore close error
    }
  }
}
