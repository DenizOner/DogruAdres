/** B05 adaptation of B04's Chrome/CDP lifecycle. No new browser dependency.
 * Real backend responses and browser-local simulations are reported separately.
 */
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdtempSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findChromeBinary, getFreePort, until, killProcess } from "./native-verification-browser"
import { removeDirWithRetry, toJavaScriptStringLiteral } from "../helpers/chrome-cdp"
import { classifyCdpExceptionDetails, FailureCategory, TerminalTestError } from "../helpers/timing"

interface BrowserTab { type?: string; webSocketDebuggerUrl?: string }
interface BrowserCookie { name: string; value: string }
interface CdpEventParams {
  requestId: string
  networkId: string
  request: { method: string; url: string }
  response: { url: string; status: number; headers: Record<string, string> }
}
interface CdpEventMessage {
  id?: number
  method?: string
  params: CdpEventParams
  result?: unknown
  error?: unknown
}
interface CdpRuntimeEvaluation { exceptionDetails?: unknown; result?: { value?: unknown } }
interface CdpPausedRequest { requestId: string; networkId: string }
interface MousePoint { x: number; y: number }
interface MembershipDto {
  id: string
  person_id: string
  protected_owner: boolean
  role: string
  status: string
}
interface MembershipResponse { memberships: MembershipDto[] }
interface MembershipNetworkResponse {
  phase: string
  method: string
  id: string
  scope: "Org1" | "Org2"
  response: { url: string; status: number; headers: Record<string, string> }
}
interface B05Evidence {
  actor: "Admin" | "Owner"
  engine: string
  observations: Array<{ phase: string; check: string; outcome: "PASS"; evidence: string }>
  http: Array<{
    phase: string
    evidence: "REAL BACKEND"
    method: "GET"
    scope: "Org1" | "Org2"
    status: number
    rows?: number
    dtoKeys?: string[]
    noStore?: boolean
    sqlMatched?: boolean
  }>
  cleanup: boolean
  passed?: boolean
  lastPhase?: string
}
interface B05Report { browsers: B05Evidence[] }


export async function verifyB05Ui(p: {
  origin: string; email: string; password: string; personId: string; actor: "Admin" | "Owner"
  org1: { id: string; name: string }; org2: { id: string; name: string }; report: B05Report
  readback: (rows: MembershipDto[]) => Promise<void>; revoke: () => Promise<void>
  captureSession?: (cookie: string) => void
}) {
  const profile = mkdtempSync(join(tmpdir(), "chrome-da-profile-b05-")), port = await getFreePort()
  let chrome: ChildProcess | undefined, ws: WebSocket | undefined, nextId = 1, phase = "login", holdNext = false
  let held: CdpPausedRequest | undefined, eventError = false
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  const requests = new Map<string, { phase: string; method: string }>(), finished = new Set<string>()
  const responses: MembershipNetworkResponse[] = [], writes: string[] = []
  const evidence: B05Evidence = { actor: p.actor, engine: "real Chrome --headless=new / CDP", observations: [], http: [], cleanup: false }
  p.report.browsers.push(evidence)
  const note = (check: string, simulated = false) => evidence.observations.push({ phase, check, outcome: "PASS", evidence: simulated ? "SIMULATED UI ONLY" : "REAL UI / NATIVE HTTP / SQL" })
  try {
    const binary = findChromeBinary(); assert.match(binary, /chrome|chromium/i)
    chrome = spawn(binary, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1",
      "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" })
    await until(async () => {
      if (chrome!.exitCode !== null || chrome!.signalCode !== null) {
        throw new TerminalTestError("Chrome exited during B05 startup", FailureCategory.BROWSER_PROCESS_EXITED)
      }
      return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).ok
    }, 30000, "B05 CDP readiness")
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json() as BrowserTab[]
    const page = tabs.find(t => t.type === "page")
    assert.ok(page?.webSocketDebuggerUrl, "Chrome page target unavailable")
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => {
      const openTimer = setTimeout(() => reject(new TerminalTestError("CDP WebSocket open timeout", FailureCategory.CDP_CONNECTION_LOST)), 5000)
      ws!.onopen = () => { clearTimeout(openTimer); resolve() }
      ws!.onerror = () => { clearTimeout(openTimer); reject(new TerminalTestError("CDP unavailable", FailureCategory.CDP_CONNECTION_LOST)) }
    })
    const rejectAll = (reason: string, category: FailureCategory) => {
      for (const [id, rpc] of pending.entries()) { clearTimeout(rpc.timer); pending.delete(id); rpc.reject(new TerminalTestError(reason, category)) }
    }
    chrome.once("exit", () => rejectAll("B05 Chrome exited", FailureCategory.BROWSER_PROCESS_EXITED))
    ws.onclose = () => rejectAll("B05 CDP closed", FailureCategory.CDP_CONNECTION_LOST)
    const send = <T = unknown>(method: string, params: object = {}): Promise<T> => new Promise((resolve, reject) => {
      const id = nextId++, timer = setTimeout(() => { pending.delete(id); reject(Error("CDP timeout")) }, 15000)
      pending.set(id, { resolve: value => resolve(value as T), reject, timer }); ws!.send(JSON.stringify({ id, method, params }))
    })
    ws.onmessage = event => {
      const m = JSON.parse(event.data.toString()) as CdpEventMessage
      if (m.id && pending.has(m.id)) {
        const rpc = pending.get(m.id)!; clearTimeout(rpc.timer); pending.delete(m.id)
        if (m.error) rpc.reject(Error("CDP command rejected")); else rpc.resolve(m.result)
      }
      if (m.method === "Network.requestWillBeSent") {
        requests.set(m.params.requestId, { phase, method: m.params.request.method })
        if (m.params.request.method !== "GET") writes.push(new URL(m.params.request.url).pathname)
      }
      if (m.method === "Network.responseReceived") {
        const u = new URL(m.params.response.url), req = requests.get(m.params.requestId)
        if (u.origin === p.origin && u.pathname === "/organization/memberships" && req) {
          responses.push({ ...req, id: m.params.requestId, scope: u.searchParams.get("organization") === p.org1.id ? "Org1" : "Org2", response: m.params.response })
        }
      }
      if (m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed") finished.add(m.params.requestId)
      if (m.method === "Fetch.requestPaused") {
        if (holdNext) { held = m.params; holdNext = false }
        else void send("Fetch.continueRequest", { requestId: m.params.requestId }).catch(() => { eventError = true })
      }
    }
    const evaluate = async <T = unknown>(expression: string): Promise<T> => {
      const r = await send<CdpRuntimeEvaluation>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      assert.ok(!r.exceptionDetails, "Browser evaluation failed"); return r.result?.value as T
    }
    const wait = (expression: string, desc: string) => until(async () => {
      const r = await send<CdpRuntimeEvaluation>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw classifyCdpExceptionDetails(r.exceptionDetails, "B05 wait")
      return r.result?.value === true
    }, 20000, desc)
    const visible = (id: string) => `!!document.getElementById(${toJavaScriptStringLiteral(id)})?.getClientRects().length`
    const click = async (selector: string) => {
      const point = await evaluate<MousePoint | null>(`(()=>{const e=document.querySelector(${toJavaScriptStringLiteral(selector)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`)
      assert.ok(point, "Visible UI control missing")
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 })
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 })
    }
    const input = async (selector: string, value: string) => { await click(selector); await send("Input.insertText", { text: value }) }
    const select = async (org: typeof p.org1) => {
      const role = p.actor === "Owner" ? "owner" : org === p.org1 ? "admin" : "member"
      const label = org.name + " — " + role
      await until(async () => {
        const labels = await evaluate<string[]>("Array.from(document.querySelectorAll('#organizations button'),b=>b.textContent)")
        return Array.isArray(labels) && labels.includes(label)
      }, 20000, "exact authorized Organization chooser entry")
      const labels = await evaluate<string[]>("Array.from(document.querySelectorAll('#organizations button'),b=>b.textContent)")
      const index = labels.indexOf(label)
      assert.ok(index >= 0, "Chooser entry missing"); await click(`#organizations button:nth-child(${index + 1})`)
    }
    const status = (text: string) => `document.getElementById('memberships-status').textContent===${toJavaScriptStringLiteral(text)}`
    const ready = (n: number) => wait(`location.pathname.startsWith('/organization')&&${status('Üyelik listesi güncellendi.')}&&document.querySelectorAll('#memberships p').length===${n}&&document.getElementById('memberships').ariaBusy==='false'`, "B05 visible list")
    const arm = () => { assert.ok(!held && !holdNext, "Interception already armed"); holdNext = true }
    const paused = async (): Promise<CdpPausedRequest> => {
      await until(async () => !!held, 20000, "B05 membership request pause")
      assert.ok(held, "B05 membership request was not paused")
      return held
    }
    const release = async () => { const req = await paused(); held = undefined; await send("Fetch.continueRequest", { requestId: req.requestId }) }
    const loading = async () => {
      await paused()
      assert.equal(await evaluate(`location.pathname.startsWith('/organization')&&${status('Üyelikler yükleniyor…')}&&document.getElementById('memberships').ariaBusy==='true'&&document.querySelectorAll('#memberships p').length===0&&document.getElementById('memberships-status').getAttribute('role')==='status'&&document.getElementById('memberships-status').getAttribute('aria-live')==='polite'`), true, "Accessible loading and stale-list removal")
    }
    const realList = async (n: number) => {
      await ready(n)
      assert.equal(await evaluate(`(()=>{const d=JSON.parse(document.getElementById('detail').textContent);return d.id===${toJavaScriptStringLiteral(p.org1.id)}&&d.role===${toJavaScriptStringLiteral(p.actor.toLowerCase())}})()`), true, "Exact selected role/scope DOM")
      const r = await until(async () => responses.find(r => r.phase === phase && r.response.status === 200 && finished.has(r.id)), 20000, "Genuine membership HTTP200")
      const raw = await send<{ base64Encoded: boolean; body: string }>("Network.getResponseBody", { requestId: r.id })
      const data = JSON.parse(raw.base64Encoded ? Buffer.from(raw.body, "base64").toString() : raw.body) as MembershipResponse
      assert.deepEqual(Object.keys(data), ["memberships"], "Response envelope")
      assert.equal(data.memberships.length, n)
      for (const row of data.memberships) assert.deepEqual(Object.keys(row).sort(), ["id", "person_id", "protected_owner", "role", "status"].sort(), "Exact redacted DTO")
      const h = r.response.headers, cache = Object.keys(h).find(k => k.toLowerCase() === "cache-control")
      assert.equal(String(h[cache!]).toLowerCase(), "no-store", "Membership response caching")
      assert.equal(r.method, "GET")
      assert.equal(r.scope, "Org1")
      await p.readback(data.memberships)
      evidence.http.push({ phase, evidence: "REAL BACKEND", method: "GET", scope: r.scope, status: 200, rows: n, dtoKeys: ["id", "person_id", "role", "status", "protected_owner"], noStore: true, sqlMatched: true })
    }
    const denied = async (org: typeof p.org1, role: "Admin" | "Member") => {
      // Wait for scope DOM and panel concealment without dynamic evaluate interpolation.
      await until(async () => {
        const state = await evaluate<{ path: string; id: string; slug?: string; role: string; concealed: boolean } | null>(`(()=>{
          try {
            const d = JSON.parse(document.getElementById('detail')?.textContent || '{}');
            const noControls = document.querySelectorAll('#memberships p,#memberships button,#memberships select').length === 0;
            const refHidden = !document.getElementById('memberships-refresh')?.getClientRects().length;
            const invHidden = !document.getElementById('invite-member')?.getClientRects().length;
            const auditHidden = !document.getElementById('audit-timeline-section')?.getClientRects().length;
            return { path: location.pathname, id: d.id, slug: d.slug, role: d.role, concealed: noControls && refHidden && invHidden && auditHidden };
          } catch { return null; }
        })()`)
        return !!(state && state.path === '/organization/' + (state.slug || org.id) && state.id === org.id && state.role === role.toLowerCase() && state.concealed)
      }, 20000, role + " scope DOM and concealed panels")
      const forbidden = await evaluate(`fetch('/organization/memberships?organization=' + ${toJavaScriptStringLiteral(org.id)}).then(r => r.status)`)
      assert.equal(forbidden, 403, role + " genuine HTTP403")
      assert.equal(await evaluate(`document.getElementById('memberships').textContent.includes(${toJavaScriptStringLiteral(p.personId)})`), false)
      evidence.http.push({ phase, evidence: "REAL BACKEND", method: "GET", scope: org === p.org1 ? "Org1" : "Org2", status: 403 })
    }
    await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable")
    assert.equal((await send<{ cookies: BrowserCookie[] }>("Network.getCookies", { urls: [p.origin] })).cookies.length, 0, "Fresh isolated Chrome profile")
    await send("Fetch.enable", { patterns: [{ urlPattern: p.origin + "/organization/memberships*", requestStage: "Request" }] })
    await send("Page.navigate", { url: p.origin + "/personal" }); await wait(`location.pathname==='/personal'&&${visible("login")}`, "B05 personal login UI")
    await input('#login input[name="email"]', p.email); await input('#login input[name="password"]', p.password); await click("#login button")
    await wait(`location.pathname==='/personal'&&${visible('workspace')}&&document.getElementById('person').textContent===${toJavaScriptStringLiteral('Person: ' + p.personId)}&&document.querySelectorAll('#organizations button').length===2`, "Exact isolated actor identity")
    if (p.actor === "Admin") {
      phase = "admin-denied"; await select(p.org1); await denied(p.org1, "Admin")
      note("Org1 Admin meaningful denial, no membership/Owner controls or stale rows")
      phase = "member-denied"; await select(p.org2); await denied(p.org2, "Member")
      note("Org2 Member meaningful denial, no membership/Admin controls or stale Org1 rows")
      phase = "member-reload"; await send("Page.reload", { ignoreCache: true }); await denied(p.org2, "Member")
      const reloadedDetail = JSON.parse(await evaluate<string>(`document.getElementById('detail')?.textContent||'{}'`)) as { id: string; slug?: string }
      assert.equal(reloadedDetail.id, p.org2.id)
      assert.equal(await evaluate(`location.pathname`), '/organization/' + (reloadedDetail.slug || p.org2.id))
      note("Actual Member page reload retains correct Org2 scope and safe denial")
      const cookie = (await send<{ cookies: BrowserCookie[] }>("Network.getCookies", { urls: [p.origin] })).cookies.find(c => c.name === "da_session")
      assert.ok(cookie?.value, "Browser session absent"); p.captureSession?.("da_session=" + cookie.value)
    } else {
      phase = "initial-list"; arm(); await select(p.org1); await loading(); await release(); await realList(2)
      note("Visible chooser, accessible loading (browser-held genuine request), two active SQL-matched rows and exact DTO/no-store")
      phase = "refresh"; arm(); await click("#memberships-refresh"); await loading(); await release(); await realList(2)
      note("Visible refresh reauthorizes Org1, clears stale rows, returns genuine HTTP200/SQL list")
      phase = "owner-after-revoke"; await p.revoke(); arm(); await click("#memberships-refresh"); await loading(); await release(); await realList(1)
      note("Native single revoke; Owner genuine HTTP200 list contains only active Owner; revoked row retained in SQL")
      // Browser-local controlled results never go to Foundation or count as DB evidence.
      for (const kind of ["empty", "server-error", "network-error"] as const) {
        phase = "sim-" + kind; arm(); await click("#memberships-refresh"); await loading()
        const req = await paused(); held = undefined
        if (kind === "network-error") await send("Fetch.failRequest", { requestId: req.requestId, errorReason: "Failed" })
        else await send("Fetch.fulfillRequest", { requestId: req.requestId, responseCode: kind === "empty" ? 200 : 503,
          responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(kind === "empty" ? { memberships: [] } : { message: "synthetic upstream error" })).toString("base64") })
        await wait(`${status(kind === 'empty' ? 'Gösterilecek üyelik bulunmuyor.' : 'Üyelik listesi yüklenemedi. Yeniden deneyin.')}&&document.querySelectorAll('#memberships p,#memberships button,#memberships select').length===0&&document.getElementById('memberships').ariaBusy==='false'`, "Simulated state")
        note("Browser-local " + kind + "; no stale rows; distinct accessible status", true)
      }
      phase = "sim-pagehide-late"; arm(); await click("#memberships-refresh"); await loading()
      const req = await paused(); held = undefined
      // Simulated lifecycle event in the actual shipped page, followed by a late response.
      await evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
      await send("Fetch.fulfillRequest", { requestId: req.requestId, responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }],
        body: Buffer.from(JSON.stringify({ memberships: [{ id: "simulated-only", person_id: "simulated-private-marker", role: "member", status: "active", protected_owner: false }] })).toString("base64") })
      await until(async () => finished.has(req.networkId), 20000, "Late simulated response completion")
      assert.equal(await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(document.getElementById('workspace').hidden&&document.getElementById('memberships').textContent===''&&document.getElementById('memberships-status').textContent===''&&document.getElementById('memberships').ariaBusy==='false'&&document.getElementById('memberships-refresh').hidden))))"), true)
      note("Simulated pagehide plus late response cannot restore private rows/status/controls", true)
    }
    assert.deepEqual(writes, ["/personal/session"], "Only one login mutation per isolated profile")
    assert.equal(eventError, false, "CDP event failure")
    evidence.passed = true
  } finally {
    evidence.lastPhase = phase
    for (const rpc of pending.values()) { clearTimeout(rpc.timer); rpc.reject(Error("CDP closed")) }
    ws?.close(); killProcess(chrome)
    if (chrome && chrome.exitCode === null) await new Promise<void>(resolve => { chrome!.once("exit", () => resolve()); setTimeout(resolve, 5000) })
    assert.ok(!chrome || chrome.exitCode !== null || chrome.signalCode !== null, "Task Chrome remains running")
    await removeDirWithRetry(profile, 6000); assert.equal(existsSync(profile), false)
    evidence.cleanup = true
  }
}
