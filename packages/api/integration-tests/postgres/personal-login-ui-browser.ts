/** B04-only real Chrome UI, reusing the installed native verification CDP lifecycle.
 * No endpoint calls substitute for UI actions. Only sanitized predicates leave Chrome.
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
interface CdpEventParams {
  requestId?: string
  request?: { method: string; url: string }
  response?: { url: string; status: number }
}
interface CdpEventMessage {
  id?: number
  method?: string
  params?: CdpEventParams
  result?: unknown
  error?: unknown
}
interface CdpRuntimeEvaluation { exceptionDetails?: unknown; result?: { value?: unknown } }
interface MousePoint { x: number; y: number }
interface OrganizationPageInfo {
  id: string
  slug?: string
  role: string
  search: string
  path: string
}
interface B04Report {
  browser: {
    engine: string
    observations: Array<{ phase: string; check: string; passed: true }>
    cleanup: boolean
    checksPassed?: boolean
    lastPhase?: string
  }
  http: Array<{ phase: string; path: string; status: number }>
  execution?: string
  errorType?: string
}


export async function verifyB04Ui(p: {
  origin: string; email: string; password: string; personId: string
  org1: { id: string; name: string }; org2: { id: string; name: string }
  revoke: () => Promise<void>; suspend: () => Promise<void>; report: B04Report
}) {
  const profile = mkdtempSync(join(tmpdir(), "chrome-da-profile-b04-"))
  const port = await getFreePort()
  let chrome: ChildProcess | undefined, ws: WebSocket | undefined
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  let nextId = 1, phase = "startup"
  const responses: { phase: string; path: string; status: number }[] = []
  const requests = new Map<string, string>()
  const posts: string[] = []
  p.report.browser = { engine: "real Chrome --headless=new / CDP", observations: [], cleanup: false }
  const observation = (name: string) => p.report.browser.observations.push({ phase, check: name, passed: true })
  const alias = (url: string) => {
    const u = new URL(url)
    if (u.origin !== p.origin) return "external"
    // Never retain raw query strings, identifiers, credentials, headers or bodies.
    return u.pathname + (u.searchParams.get("id") === p.org1.id || u.searchParams.get("organization") === p.org1.id ? "?scope=Org1" :
      u.searchParams.get("id") === p.org2.id || u.searchParams.get("organization") === p.org2.id ? "?scope=Org2" : "")
  }
  try {
    const binary = findChromeBinary()
    assert.match(binary, /chrome|chromium/i, "B04 requires Chrome/Chromium")
    chrome = spawn(binary, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1",
      "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" })
    await until(async () => {
      if (chrome!.exitCode !== null || chrome!.signalCode !== null) {
        throw new TerminalTestError("Chrome exited during B04 startup", FailureCategory.BROWSER_PROCESS_EXITED)
      }
      return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).ok
    }, 30000, "B04 Chrome CDP")
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json() as BrowserTab[]
    const page = tabs.find(t => t.type === "page")
    assert.ok(page?.webSocketDebuggerUrl)
    ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise<void>((resolve, reject) => {
      const openTimer = setTimeout(() => reject(new TerminalTestError("CDP WebSocket open timeout", FailureCategory.CDP_CONNECTION_LOST)), 5000)
      ws!.onopen = () => { clearTimeout(openTimer); resolve() }
      ws!.onerror = () => { clearTimeout(openTimer); reject(new TerminalTestError("CDP connection failed", FailureCategory.CDP_CONNECTION_LOST)) }
    })
    const rejectAll = (reason: string, category: FailureCategory) => {
      for (const [id, rpc] of pending.entries()) { clearTimeout(rpc.timer); pending.delete(id); rpc.reject(new TerminalTestError(reason, category)) }
    }
    chrome.once("exit", () => rejectAll("B04 Chrome exited", FailureCategory.BROWSER_PROCESS_EXITED))
    ws.onclose = () => rejectAll("B04 CDP closed", FailureCategory.CDP_CONNECTION_LOST)
    ws.onmessage = event => {
      const m = JSON.parse(event.data.toString()) as CdpEventMessage
      const params = m.params
      if (typeof m.id === "number" && pending.has(m.id)) {
        const rpc = pending.get(m.id)!
        clearTimeout(rpc.timer)
        pending.delete(m.id)
        if (m.error) rpc.reject(Error("CDP command rejected"))
        else rpc.resolve(m.result)
      }
      if (m.method === "Network.requestWillBeSent" && params?.requestId && params.request) {
        requests.set(params.requestId, phase)
        if (params.request.method !== "GET") posts.push(alias(params.request.url))
      }
      if (m.method === "Network.responseReceived" && params?.requestId && params.response) {
        responses.push({
          phase: requests.get(params.requestId) ?? phase,
          path: alias(params.response.url),
          status: params.response.status,
        })
      }
    }
    const send = <T = unknown>(method: string, params: object = {}): Promise<T> => new Promise((resolve, reject) => {
      const id = nextId++
      const timer = setTimeout(() => { pending.delete(id); reject(Error("CDP command timeout")) }, 15000)
      pending.set(id, { resolve: value => resolve(value as T), reject, timer }); ws!.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async <T = unknown>(expression: string): Promise<T> => {
      const r = await send<CdpRuntimeEvaluation>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      assert.ok(!r.exceptionDetails, "Chrome evaluation failed")
      return r.result?.value as T
    }
    const wait = async (expression: string, desc: string) => until(async ({ remainingMs }) => {
      const stepMs = Math.max(250, Math.min(10000, remainingMs()))
      const r = await send<CdpRuntimeEvaluation>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw classifyCdpExceptionDetails(r.exceptionDetails, "B04 wait")
      return r.result?.value === true && stepMs >= 0
    }, 20000, desc)
    const visible = (id: string) => `!!document.getElementById(${toJavaScriptStringLiteral(id)})?.getClientRects().length`
    const click = async (selector: string) => {
      const point = await evaluate<MousePoint | null>(`(()=>{const e=document.querySelector(${toJavaScriptStringLiteral(selector)});if(!e) return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`)
      assert.ok(point, "Required visible UI control missing")
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 })
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 })
    }
    const input = async (selector: string, value: string) => { await click(selector); await send("Input.insertText", { text: value }) }
    const network = async (path: string, status: number) => until(async () => responses.some(r => r.phase === phase && r.path === path && r.status === status), 20000, "UI network status")
    const scoped = async (org: typeof p.org1, role: string) => {
      await until(async () => {
        const info = await evaluate<OrganizationPageInfo | null>(`(()=>{try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');return {id:d.id,slug:d.slug,role:d.role,search:location.search,path:location.pathname}}catch{return null}})()`)
        return !!(info && info.path === '/organization/' + (info.slug || org.id) && info.id === org.id && info.role === role)
      }, 20000, "scoped role DOM and URL")
      await network(`/personal/organizations?scope=${org === p.org1 ? "Org1" : "Org2"}`, 200)
    }
    const managementConcealment = async (orgId: string, desc: string) => {
      // Wait for panel concealment — do NOT rely on specific status text because a concurrent
      // selectOrg (request guard) may skip setting the text. Concealment is the product contract.
      await wait(`!(${visible('invite-member')})&&!(${visible('audit-timeline-section')})&&!document.querySelector('#memberships button,#memberships select')`, desc + " management panels concealed")
      // Prove the backend enforces the policy with a direct HTTP 403 probe.
      const forbidden = await evaluate(`fetch('/organization/memberships?organization=' + ${toJavaScriptStringLiteral(orgId)}).then(r => r.status)`)
      assert.equal(forbidden, 403, desc + " genuine HTTP403")
    }
    const memberConcealment = async () => {
      await managementConcealment(p.org2.id, "Member")
      assert.equal(await evaluate(`['detail','memberships','audit-timeline-entries','invite-result'].some(id=>document.getElementById(id).textContent.includes(${toJavaScriptStringLiteral(p.org1.id)})||document.getElementById(id).textContent.includes(${toJavaScriptStringLiteral(p.org1.name)}))`), false, "Stale Org1 private data")
    }
    await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable")
    phase = "login"
    await send("Page.navigate", { url: p.origin + "/personal" })
    await wait(`location.pathname==='/personal'&&${visible("login")}`, "personal login UI")
    await input('#login input[name="email"]', p.email)
    await input('#login input[name="password"]', p.password)
    await click("#login button")
    await wait(`location.pathname==='/personal'&&${visible('workspace')}&&document.getElementById('person').textContent===${toJavaScriptStringLiteral("Person: " + p.personId)}&&document.querySelectorAll('#organizations button').length===2`, "Person B workspace")
    await network("/personal/session", 200)
    observation("UI credential input and one submit; Person B identity; two authorized chooser entries")
    phase = "admin"
    // Chooser order is not a product contract: select the exact visible name.
    const select = async (org: typeof p.org1) => {
      const label = org.name + " — " + (org === p.org1 ? "admin" : "member")
      // Both personal and company documents expose the real authorized chooser.
      await until(async () => {
        const labels = await evaluate<string[]>("Array.from(document.querySelectorAll('#organizations button'),b=>b.textContent)")
        return Array.isArray(labels) && labels.includes(label)
      }, 20000, "exact authorized Organization chooser entry")
      const labels = await evaluate<string[]>("Array.from(document.querySelectorAll('#organizations button'),b=>b.textContent)")
      const index = labels.indexOf(label)
      assert.ok(index >= 0, "Authorized chooser entry missing")
      await click(`#organizations button:nth-child(${index + 1})`)
    }
    await select(p.org1); await scoped(p.org1, "admin")
    await managementConcealment(p.org1.id, "Admin")
    observation("Org1 selected by visible chooser; Admin role, management controls safely concealed under #253")
    phase = "member"
    await select(p.org2); await scoped(p.org2, "member"); await memberConcealment()
    observation("Org2 selected by visible chooser; Member role; management concealed; no stale Org1 private panel data")
    phase = "reload-member"
    await send("Page.reload", { ignoreCache: true })
    await scoped(p.org2, "member"); await memberConcealment()
    observation("Actual Page.reload retained Org2 URL, Member role and concealed management DOM")
    // Reopen Admin private content before revocation, then use actual reload
    // for revalidation. No dependence on the 5s observer leaving a form visible.
    phase = "admin-before-revoke"
    await select(p.org1); await scoped(p.org1, "admin")
    await managementConcealment(p.org1.id, "Admin")
    phase = "revoked"
    await p.revoke()
    await send("Page.reload", { ignoreCache: true })
    await network("/personal/organizations?scope=Org1", 403)
    await wait(`location.pathname.startsWith('/organization')&&document.getElementById('detail').textContent===''&&document.getElementById('memberships').textContent===''&&!(${visible('invite-member')})&&!(${visible('audit-timeline-section')})&&location.search===''`, "revoked scope private DOM removal")
    observation("Revoked Org1 reload returned 403 and removed previously displayed private detail/membership/management DOM")
    phase = "unaffected-member"
    await wait(`document.querySelectorAll('#organizations button').length===1&&document.querySelector('#organizations button').textContent===${toJavaScriptStringLiteral(p.org2.name + " — member")}`, "chooser hides revoked Org1")
    await select(p.org2); await scoped(p.org2, "member"); await memberConcealment()
    observation("Reloaded chooser hides revoked Org1; Org2 Member access unchanged")
    phase = "suspended"
    await p.suspend()
    await send("Page.reload", { ignoreCache: true })
    await network("/personal/organizations?scope=Org2", 403)
    await wait(`location.pathname.startsWith('/organization')&&${visible('workspace')}&&document.querySelectorAll('#organizations button').length===0&&document.getElementById('detail').textContent===''&&document.getElementById('memberships').textContent===''&&!(${visible('invite-member')})&&!(${visible('audit-timeline-section')})&&location.search===''`, "suspended private DOM removal and empty chooser")
    observation("Suspended Org2 reload returned 403; empty chooser and cleared private DOM")
    assert.deepEqual(posts, ["/personal/session"], "Exactly one browser mutation: credential login")
    p.report.http = responses
    p.report.browser.checksPassed = true
  } finally {
    p.report.browser.lastPhase = phase
    for (const rpc of pending.values()) { clearTimeout(rpc.timer); rpc.reject(Error("CDP closed")) }
    ws?.close()
    killProcess(chrome)
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
      await until(async () => chrome!.exitCode !== null || chrome!.signalCode !== null, 15000, "Task Chrome exit")
    }
    assert.ok(!chrome || chrome.exitCode !== null || chrome.signalCode !== null, "Task Chrome still running")
    // mkdtemp created this exact directory; wait for file locks to clear before removal.
    await removeDirWithRetry(profile, 15000)
    assert.equal(existsSync(profile), false)
    p.report.browser.cleanup = true
    p.report.http = responses
  }
}
