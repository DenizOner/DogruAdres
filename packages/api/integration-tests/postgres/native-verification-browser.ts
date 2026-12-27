/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Real Chrome -> Next.js Storefront -> native Medusa API -> PostgreSQL verification acceptance.
 * Runs on the existing free runner / loopback network against the disposable PG16 service.
 * No external SaaS, tunnels, paid services, or persistent storage.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import {
  findChromeBinary,
  getFreePort,
  readDevToolsActivePort,
  killProcessTree,
  removeDirWithRetry,
} from "../helpers/chrome-cdp"
import {  until,
  sleep as pause,
  FailureCategory,
  TerminalTestError,
  TestTimeoutError,
} from "../helpers/timing"

export { findChromeBinary, getFreePort, until }

export function killProcess(proc: ChildProcess | undefined) {
  killProcessTree(proc)
}

export interface NativeBrowserParams {
  apiOrigin: string
  publishableKey?: string
  storefrontPort?: number
  token: string
  recipient: string
  identityId: string
  initialRow: any
  pg: any
  logs: string[]
  passwordReset?: { token: string; newPassword: string }
  registrationForm?: {
    firstName: string
    lastName: string
    email: string
    password: string
    mobilePhone: string
    messages: string[]
    smtpRecipients: string[]
    afterRegistration: () => Promise<void>
  }
}

export async function verifyNativeBrowser({
  apiOrigin,
  publishableKey,
  storefrontPort: providedPort,
  token,  initialRow,
  pg,
  logs,
  passwordReset,
  registrationForm,
}: NativeBrowserParams): Promise<void> {
  const chromePath = findChromeBinary()
  const storefrontPort = providedPort ?? (await getFreePort())
  let cdpPort = 0
  const storefrontDir = resolve(process.cwd(), "../../apps/storefront")

  const tempProfile = mkdtempSync(join(tmpdir(), "chrome-da-profile-"))
  let storefront: ChildProcess | undefined
  let chrome: ChildProcess | undefined
  let ws: WebSocket | undefined
  let storefrontLogs = ""

  // Only the two Next dev children of this isolated test belong to us.
  // Next can leave an HTTP-listening worker after killing its parent.
  function stopStorefront() {
    if (!storefront) return
    if (process.platform !== "win32" && storefront.pid) {
      try {
        process.kill(-storefront.pid, "SIGKILL")
        return
      } catch { /* ignore */ }
    }
    killProcess(storefront)
  }

  try {
    // 1. Launch Next.js Storefront in development mode bound to loopback.
    const nextBin = require.resolve("next/dist/bin/next", { paths: [storefrontDir] })
    storefront = spawn(process.execPath, [nextBin, "dev", "-p", String(storefrontPort), "-H", "127.0.0.1"], {
      cwd: storefrontDir,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        PORT: String(storefrontPort),
        HOSTNAME: "127.0.0.1",
        MEDUSA_BACKEND_URL: apiOrigin,
        NEXT_PUBLIC_MEDUSA_BACKEND_URL: apiOrigin,
        ...(publishableKey ? { NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY: publishableKey } : {}),
        NEXT_PUBLIC_DEFAULT_REGION: "tr",
        NODE_ENV: "development",
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    })

    storefront.stdout?.on("data", (d) => { storefrontLogs += d.toString() })
    storefront.stderr?.on("data", (d) => { storefrontLogs += d.toString() })

    // Wait until Next.js Storefront responds on loopback.
    await until(async () => {
      if (storefront!.exitCode !== null) {
        throw Error(`Storefront exited prematurely with code ${storefront!.exitCode}: ${storefrontLogs}`)
      }
      const res = await fetch(`http://127.0.0.1:${storefrontPort}/auth/verify-email?token=probe`, {
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      })
      return res.status === 200 || res.status === 307
    }, 60000, "Next.js Storefront loopback readiness")

    // #244: Keep the page-level data request behind the authenticated-customer
    // decision. This is a source-order regression guard; the HTTP checks below
    // exercise middleware separately and do not prove cross-customer access.
    const orderPage = readFileSync(
      join(storefrontDir, "src/app/[locale]/(main)/user/orders/[id]/page.tsx"),
      "utf8",
    )
    const customerRead = orderPage.indexOf("const user = await retrieveCustomer()")
    const accessDecision = orderPage.indexOf('if (!user) return redirect("/login")')
    const orderRead = orderPage.indexOf("await retrieveOrderGroup(id)")
    assert.ok(
      customerRead >= 0 && customerRead < accessDecision && accessDecision < orderRead,
      "Order detail must check the customer before fetching a private order group",
    )

    // #244: A protected dynamic ID is not a static file or public verification
    // route merely because its URL contains ".pdf" or "verify-email".
    // Exercise the real Next.js middleware with no session before Chrome login.
    if (!passwordReset) {
      for (const protectedPath of [
        "/tr/user/orders/fixture.pdf",
        "/tr/user/orders/verify-email",
      ]) {
        const denied = await fetch(`http://127.0.0.1:${storefrontPort}${protectedPath}`, {
          redirect: "manual",
          signal: AbortSignal.timeout(10000),
        })
        assert.equal(denied.status, 307, "Protected route must redirect before public URL exceptions")
        const location = denied.headers.get("location")
        assert.ok(location, "Protected route must give a login destination")
        const destination = new URL(location, `http://127.0.0.1:${storefrontPort}`)
        assert.equal(destination.pathname, "/personal", "Protected route must not reach the order page")
        assert.equal(destination.searchParams.get("sessionRequired"), "true")
      }
      process.stdout.write("PASS browser protected-route bypass: dotted and verify-email-like order IDs require login\\n")
    }

    // 2. Launch real Chrome in headless mode with remote debugging port.
    chrome = spawn(chromePath, [
      "--headless=new",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--user-data-dir=${tempProfile}`,
      "about:blank",
    ], { stdio: "ignore" })

    // Chrome selects an ephemeral debugging port itself and publishes it in
    // DevToolsActivePort. This avoids a TOCTOU race from pre-allocating a port
    // that another process may bind before Chrome starts listening.
    await until(async () => {
      if (chrome!.exitCode !== null || chrome!.signalCode !== null) {
        throw new TerminalTestError(
          `Chrome exited prematurely (code ${chrome!.exitCode ?? "none"}, signal ${chrome!.signalCode ?? "none"})`,
          FailureCategory.BROWSER_PROCESS_EXITED,
        )
      }
      const announcedPort = readDevToolsActivePort(tempProfile)
      if (!announcedPort) return false
      cdpPort = announcedPort
      try {
        const res = await fetch(`http://127.0.0.1:${announcedPort}/json/version`, {
          signal: AbortSignal.timeout(2000),
        })
        return res.ok
      } catch {
        // The ActivePort file can appear just before the HTTP endpoint accepts connections.
        return false
      }
    }, 30000, "Chrome CDP loopback readiness via DevToolsActivePort")
    assert.ok(Number.isInteger(cdpPort) && cdpPort > 0, "Chrome did not publish a valid CDP port")
    const activeCdpPort = cdpPort

    const tabs = await (await fetch(`http://127.0.0.1:${activeCdpPort}/json/list`, { signal: AbortSignal.timeout(3000) })).json()
    const pageTab = tabs.find((t: any) => t.type === "page") ||
      (await (await fetch(`http://127.0.0.1:${activeCdpPort}/json/new`, { method: "PUT", signal: AbortSignal.timeout(3000) })).json())
    assert.ok(pageTab?.webSocketDebuggerUrl, "Missing Chrome page WebSocket debugger URL")

    ws = new WebSocket(pageTab.webSocketDebuggerUrl)
    await new Promise<void>((resolveWs, rejectWs) => {
      const openTimer = setTimeout(() => rejectWs(new TerminalTestError("CDP WebSocket open timeout", FailureCategory.CDP_CONNECTION_LOST)), 5000)
      ws!.onopen = () => { clearTimeout(openTimer); resolveWs() }
      ws!.onerror = (err) => { clearTimeout(openTimer); rejectWs(err) }
    })

    let rpcId = 1
    const pendingRpc = new Map<number, { resolve: (res: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>()
    const rejectPendingRpc = (reason: string, category: FailureCategory) => {
      for (const [id, entry] of pendingRpc.entries()) {
        clearTimeout(entry.timer)
        pendingRpc.delete(id)
        entry.reject(new TerminalTestError(reason, category))
      }
    }
    chrome.once("exit", () => rejectPendingRpc("Chrome exited unexpectedly", FailureCategory.BROWSER_PROCESS_EXITED))
    ws.onclose = () => rejectPendingRpc("CDP WebSocket closed unexpectedly", FailureCategory.CDP_CONNECTION_LOST)
    const networkRequests: any[] = []
    const rawRequestHeaders: any[] = []
    const networkResponses: any[] = []
    const navigationUrls: string[] = []

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data.toString())
      if (msg.id && pendingRpc.has(msg.id)) {
        const entry = pendingRpc.get(msg.id)!
        clearTimeout(entry.timer)
        pendingRpc.delete(msg.id)
        entry.resolve(msg)
      }
      if (msg.method === "Network.requestWillBeSent") {
        networkRequests.push(msg.params)
      }
      if (msg.method === "Network.requestWillBeSentExtraInfo") {
        rawRequestHeaders.push(msg.params)
      }
      if (msg.method === "Network.responseReceived") {
        networkResponses.push(msg.params)
      }
      if (msg.method === "Page.frameNavigated" && msg.params?.frame?.url) {
        navigationUrls.push(msg.params.frame.url)
      }
      if (msg.method === "Page.navigatedWithinDocument" && msg.params?.url) {
        navigationUrls.push(msg.params.url)
      }
    }

    function cdpSend(method: string, params: Record<string, unknown> = {}, timeoutMs = 20000): Promise<any> {
      if (chrome!.exitCode !== null || chrome!.signalCode !== null) {
        return Promise.reject(new TerminalTestError(`Chrome exited before ${method}`, FailureCategory.BROWSER_PROCESS_EXITED))
      }
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new TerminalTestError(`CDP WebSocket not open for ${method}`, FailureCategory.CDP_CONNECTION_LOST))
      }
      const id = rpcId++
      return new Promise((resolveCmd, rejectCmd) => {
        const timer = setTimeout(() => {
          pendingRpc.delete(id)
          rejectCmd(new TestTimeoutError(`CDP timeout ${method}`, FailureCategory.CDP_CONNECTION_LOST, timeoutMs, timeoutMs))
        }, timeoutMs)
        pendingRpc.set(id, {
          timer,
          reject: rejectCmd,
          resolve: (msg) => {
            if (msg.error) rejectCmd(new Error(msg.error.message || JSON.stringify(msg.error)))
            else resolveCmd(msg.result)
          },
        })
        try {
          ws!.send(JSON.stringify({ id, method, params }))
        } catch (err) {
          clearTimeout(timer)
          pendingRpc.delete(id)
          rejectCmd(err as Error)
        }
      })
    }

    async function evaluate<T = any>(expression: string): Promise<T> {
      const res = await cdpSend("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      return res?.result?.value
    }

    await cdpSend("Page.enable")
    await cdpSend("Network.enable")
    await cdpSend("Runtime.enable")

    if (registrationForm) {
      assert.ok(publishableKey,
        "Native registration browser acceptance requires a disposable Storefront publishable key")
      const start = registrationForm.messages.length
      const envelopeStart = registrationForm.smtpRecipients.length
      const beforeIdentity = Number((await pg("auth_identity").count("*").first())!.count)
      const beforeCustomer = Number((await pg("customer").count("*").first())!.count)
      const beforePerson = Number((await pg("da_person").count("*").first())!.count)
      const beforeMappings = Number((await pg("da_actor_mapping").count("*").first())!.count)
      const beforeLoginBindings = Number((await pg("da_login_binding").count("*").first())!.count)
      const beforeVerifiedBindings = Number((await pg("da_verified_actor_binding").count("*").first())!.count)
      const beforeAudits = Number((await pg("da_audit_event").count("*").first())!.count)
      const beforeOutbox = Number((await pg("da_security_outbox").count("*").first())!.count)
      const beforeOrgs = Number((await pg("da_organization").count("*").first())!.count)
      const beforeMemberships = Number((await pg("da_organization_membership").count("*").first())!.count)
      const beforeStaff = Number((await pg("da_platform_staff_grant").count("*").first())!.count)

      // Exercise the real first-visit middleware before Chromium. A simple
      // /auth/verify-email readiness probe does not cover the /store/regions
      // lookup required by the localized registration page.
      const registrationPage = await fetch("http://127.0.0.1:" + storefrontPort + "/tr/register", {
        redirect: "manual",
        signal: AbortSignal.timeout(90000),
      })
      const registrationHtml = await registrationPage.text()
      assert.equal(registrationPage.status, 200,
        "First-visit Storefront registration route must render without redirect")
      assert.ok(registrationHtml.includes('id="reg-first-name"'),
        "Server-rendered registration form must exist before Chrome hydration")

      await cdpSend("Page.navigate", { url: "http://127.0.0.1:" + storefrontPort + "/tr/register" })
      await until(async () => evaluate<boolean>(
        "(()=>{const e=document.querySelector('#reg-first-name');return !!e&&Object.keys(e).some(k=>k.includes('reactProps'))})()"
      ), 40000, "hydrated Storefront registration form")
      const type = async (selector: string, value: string) => {
        await evaluate("document.querySelector(" + JSON.stringify(selector) + ")?.focus()")
        await cdpSend("Input.insertText", { text: value })
      }
      await type("#reg-first-name", registrationForm.firstName)
      await type("#reg-last-name", registrationForm.lastName)
      await type("#reg-email", registrationForm.email)
      await type("#reg-mobile", registrationForm.mobilePhone)
      await type("#reg-password", registrationForm.password)
      await type("#reg-password-confirm", registrationForm.password)
      await until(async () => evaluate<boolean>(
        "document.querySelector('#reg-password')?.value===" + JSON.stringify(registrationForm.password) +
        "&&document.querySelector('#reg-password-confirm')?.value===" + JSON.stringify(registrationForm.password)
      ), 10000, "Chrome entered registration password")
      // The native route's exact-origin guard observes the browser Origin,
      // not the API listener's port. Keep this disposable loopback Storefront
      // origin for the entire registration/resend journey because both buttons
      // submit to the same protected route; restore it after those requests.
      const previousRegistrationOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
      process.env.DOGRUADRES_PUBLIC_ORIGIN = `http://127.0.0.1:${storefrontPort}`
      try {
        await until(async () => evaluate<boolean>(
          "(()=>{const b=document.querySelector('[data-testid=\"register-submit-btn\"]');return !!b&&b instanceof HTMLButtonElement&&!b.disabled})()"
        ), 10000, "hydrated Storefront registration submit button")
        await evaluate("document.querySelector('[data-testid=\"register-submit-btn\"]')?.click()")
        try {
          await until(async () => evaluate<boolean>(
            "document.querySelector('[data-testid=\"register-success-panel\"]')?.innerText.includes('E-posta Doğrulaması Bekleniyor')===true"
          ), 30000, "pending email verification success UI")
        } catch {
          // Keep diagnostics to status codes and generic UI text; never print
          // entered credentials, email addresses, verification tokens or DOM.
          const state = await evaluate<any>(
            "({formPresent:!!document.querySelector('form[data-testid=\"register-form\"]'),successPanel:document.querySelector('[data-testid=\"register-success-panel\"]')?.innerText||'',alerts:Array.from(document.querySelectorAll('[role=alert]')).map(el=>el.textContent||''),pageReady:document.readyState})"
          )
          const responseStatuses = networkResponses
            .filter(item => {
              try { return new URL(item.response.url).pathname === "/personal/register" }
              catch { return false }
            })
            .map(item => Number(item.response.status))
            .filter(status => status >= 100 && status <= 599)
          throw Error("Storefront registration did not reach the pending-verification state: " +
            JSON.stringify({ state, responseStatuses }))
        }

      const waitMail = async (count: number) => until(async () =>
        registrationForm.messages.length === start + count &&
        Number((await pg("notification").where({ to: registrationForm.email, status: "success" }).count("*").first())!.count) === count,
      15000, "registration SMTP delivery count " + count)
      await waitMail(1)
      const firstMessage = registrationForm.messages[start]
      const firstLink = firstMessage.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
      assert.ok(firstLink && firstMessage.includes(registrationForm.email))
      const firstToken = decodeURIComponent(firstLink[1])
      const firstHash = createHash("sha256").update(firstToken).digest("hex")
      const customer = await pg("customer").where({ email: registrationForm.email }).whereNull("deleted_at").first()
      assert.ok(customer?.id)
      const identities = await pg("auth_identity as a").join("provider_identity as p","p.auth_identity_id","a.id")
        .where({ "p.provider":"emailpass", "p.entity_id":registrationForm.email }).whereNull("a.deleted_at").select("a.id")
      assert.equal(identities.length,1)
      const identityId = String(identities[0].id)
      const rows = await pg("auth_verification").where({
        auth_identity_id:identityId, entity_type:"email", entity_id:registrationForm.email,
      }).whereNull("deleted_at")
      assert.equal(rows.length,1)
      const originalRow = rows[0]
      assert.ok(!originalRow.verified_at && originalRow.provider_metadata?.token_hash === firstHash)
      assert.ok(!JSON.stringify(originalRow).includes(firstToken))
      const pageText = await evaluate<string>("document.body.innerText")
      assert.ok(!pageText.includes(registrationForm.password) && !pageText.includes(firstToken))
      assert.ok(!await evaluate<boolean>("!!document.querySelector('#reg-password')"))
      assert.equal(Number((await pg("auth_identity").count("*").first())!.count),beforeIdentity+1)
      assert.equal(Number((await pg("customer").count("*").first())!.count),beforeCustomer+1)
      assert.equal(Number((await pg("da_person").count("*").first())!.count),beforePerson,
        "Unverified registration must not create a canonical Person")
      assert.equal(Number((await pg("da_actor_mapping").count("*").first())!.count),beforeMappings,
        "Unverified registration must not create an actor mapping")
      assert.equal(Number((await pg("da_login_binding").count("*").first())!.count),beforeLoginBindings,
        "Unverified registration must not create a login binding")
      assert.equal(Number((await pg("da_verified_actor_binding").count("*").first())!.count),beforeVerifiedBindings,
        "Unverified registration must not create a verified actor binding")
      assert.equal(Number((await pg("da_audit_event").count("*").first())!.count),beforeAudits,
        "Unverified registration must not emit person.registered audit")
      assert.equal(Number((await pg("da_security_outbox").count("*").first())!.count),beforeOutbox,
        "Unverified registration must not emit person registration outbox")
      assert.equal(Number((await pg("da_organization").count("*").first())!.count),beforeOrgs)
      assert.equal(Number((await pg("da_organization_membership").count("*").first())!.count),beforeMemberships)
      assert.equal(Number((await pg("da_platform_staff_grant").count("*").first())!.count),beforeStaff)
      assert.equal(registrationForm.smtpRecipients[envelopeStart],"<"+registrationForm.email+">")

      await evaluate("document.querySelector('[data-testid=\"register-resend-verification-btn\"]')?.click()")
      await waitMail(2)
      const secondMessage = registrationForm.messages[start+1]
      const secondLink = secondMessage.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
      assert.ok(secondLink)
      const secondToken = decodeURIComponent(secondLink[1])
      const secondHash = createHash("sha256").update(secondToken).digest("hex")
      assert.notEqual(secondHash,firstHash)
      const currentRows = await pg("auth_verification").where({
        auth_identity_id:identityId, entity_type:"email", entity_id:registrationForm.email,
      }).whereNull("deleted_at")
      assert.equal(currentRows.length,1)
      assert.equal(currentRows[0].id,originalRow.id)
      assert.ok(!currentRows[0].verified_at && currentRows[0].provider_metadata?.token_hash === secondHash)
      assert.equal(Number((await pg("auth_verification")
        .whereRaw("provider_metadata->>'token_hash' = ?",[firstHash]).count("*").first())!.count),0)
      assert.equal(registrationForm.smtpRecipients.length,envelopeStart+2)
      const oldLink = await fetch(apiOrigin+"/auth/verify-email?token="+encodeURIComponent(firstToken))
      assert.equal(oldLink.status,404)
      const newLink = await fetch(apiOrigin+"/auth/verify-email?token="+encodeURIComponent(secondToken))
      assert.equal(newLink.status,200)
      assert.equal((await newLink.json() as {status?:string}).status,"pending")
      assert.ok([registrationForm.email,registrationForm.password,firstToken,secondToken,firstHash,secondHash]
        .every(secret=>logs.every(line=>!line.includes(secret))))
      process.stdout.write("PASS verification storefront registration: real Chrome form -> native Customer/AuthIdentity -> SMTP; no Person/bindings/audit before email proof\n")
      process.stdout.write("PASS verification storefront resend: actual button rotates one AuthVerification row and invalidates old token\n")
      await registrationForm.afterRegistration()
      } finally {
        if (previousRegistrationOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
        else process.env.DOGRUADRES_PUBLIC_ORIGIN = previousRegistrationOrigin
      }
    }

    // Separate real user journey using the existing browser, Next and CDP setup.
    // This mode returns through the normal finally block, which destroys task-owned processes.
    if (passwordReset) {
      const resetUrl = "http://127.0.0.1:" + storefrontPort + "/reset-password?token=" + encodeURIComponent(passwordReset.token)
      const localizedUrl = "http://127.0.0.1:" + storefrontPort + "/tr/reset-password?token=" + encodeURIComponent(passwordReset.token)
      for (const url of [resetUrl, localizedUrl]) {
        const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000) })
        assert.equal(response.status, 200, "Native Next.js reset page must load without catalog regions")
        assert.equal(response.headers.get("referrer-policy"), "no-referrer", "Reset page must use no-referrer")
        assert.ok(/no-store/.test(response.headers.get("cache-control") || ""), "Reset page must use no-store")
        assert.ok(!response.headers.has("location"), "Reset token must not redirect to another URL")
      }
      process.stdout.write("PASS browser reset HTTP headers: unlocalized/locale Next.js responses have no-referrer/no-store without redirect\n")

      await cdpSend("Page.navigate", { url: resetUrl })
      await until(async () => {
        return await evaluate<boolean>(
          "!!document.querySelector('input[name=\"newPassword\"]') && !!document.querySelector('input[name=\"confirmPassword\"]')"
        )
      }, 35000, "real Next.js password form in Chrome")
      const resetResponse = networkResponses.find(item => item.response.url.includes("/reset-password?token="))
      assert.ok(resetResponse, "Chrome never received the real reset response")

      // SSR paints form inputs before hydration. PasswordValidator starts green,
      // then its mounted React effect marks all five rules red for an empty value.
      // Start typing only when real React input listeners have been attached.
      await until(async () => {
        return await evaluate<boolean>(
          "(()=>{const fields=Array.from(document.querySelectorAll('form input[type=password]'));return fields.length===2 && fields.every(el=>Object.keys(el).some(k=>k.startsWith('__reactProps$'))) && document.querySelectorAll('form .text-red-700').length===5})()"
        )
      }, 40000, "hydrated React password validator before Chrome input")

      for (const field of ["newPassword", "confirmPassword"]) {
        await evaluate("document.querySelector(" + JSON.stringify("input[name=" + field + "]") + ")?.focus()")
        await cdpSend("Input.insertText", { text: passwordReset.newPassword })
      }
      await until(async () => {
        const values = await evaluate<any>(
          "Array.from(document.querySelectorAll('form input[type=password]')).map(el=>el.value)"
        )
        return Array.isArray(values) && values.length === 2 &&
          values.every(value => value === passwordReset.newPassword)
      }, 10000, "password inputs received actual Chrome keystrokes")
      // Input.insertText dispatches real browser events, but React Hook Form
      // and the PasswordValidator effect may render asynchronously.
      await until(async () => {
        return await evaluate<boolean>(
          "document.querySelectorAll('form .text-red-700').length === 0"
        )
      }, 10000, "validated reset password in hydrated React UI")
      await pause(350)
      const beforeSubmitRequests = networkRequests.length
      const beforeSubmitResponses = networkResponses.length
      const submitted = await evaluate<boolean>(
        "(()=>{const button=Array.from(document.querySelectorAll('form button')).find(el=>el.textContent?.includes('Set new password'));if(!button)return false;button.click();return true})()"
      )
      assert.ok(submitted, "Real password reset submit button missing")
      try {
        await until(async () => {
          return await evaluate<boolean>("Array.from(document.querySelectorAll('h1')).some(el=>el.textContent?.trim()==='Password changed' && el.getClientRects().length>0)")
        }, 30000, "Next.js real password update action")
      } catch {
        // Diagnostic contains only booleans, counts and HTTP status codes.
        // Never print a bearer URL, password, request body, recipient or DOM HTML.
        const state = await evaluate<any>(
          "({formPresent:!!document.querySelector('form'),invalidRules:document.querySelectorAll('form .text-red-700').length,invalidFields:document.querySelectorAll('form [aria-invalid=true]').length,alertPresent:!!document.querySelector('[role=alert]'),successVisible:document.body.textContent?.includes('Password changed')===true,onResetRoute:location.pathname.endsWith('/reset-password'),pageReady:document.readyState,hasNextError:!!document.querySelector('nextjs-portal')})"
        )
        const postCount = networkRequests.slice(beforeSubmitRequests).filter(r => r.request.method === "POST").length
        const responseStatuses = networkResponses.slice(beforeSubmitResponses)
          .map(r => Number(r.response.status)).filter(status => status >= 100 && status <= 599)
        throw Error("Reset Chrome submission did not complete: " +
          JSON.stringify({ state, postCount, responseStatuses }))
      }
      const loginPath = await evaluate<string>(
        "Array.from(document.querySelectorAll('a[href]')).find(el=>el.textContent?.includes('Log in'))?.getAttribute('href') || ''"
      )
      const expectedLogin = "/tr/login"
      assert.equal(loginPath, expectedLogin, "Successful reset must offer the correct localized login link, not /reset-password/login")
      process.stdout.write("PASS browser reset login link: successful unlocalized recovery links to the legitimate login page\n")
      for (const request of networkRequests) {
        const referer = request.request.headers?.Referer || request.request.headers?.referer || ""
        assert.ok(!String(referer).includes(passwordReset.token), "Reset token leaked in Referer")
      }
      for (const entry of rawRequestHeaders) {
        for (const [key, value] of Object.entries(entry.headers || {})) {
          if (key.toLowerCase() === "referer") {
            assert.ok(!String(value).includes(passwordReset.token), "Reset token leaked in wire Referer")
          }
        }
      }
      assert.ok(logs.every(line => !line.includes(passwordReset.token)), "Reset bearer leaked into Medusa error logs")
      process.stdout.write("PASS browser customer reset: real hydrated Next.js form, Chrome submission, success state, no reset bearer Referer\n")
      return
    }

    // 3. Navigate Chrome to Next.js verification route with the actual token (authorized bearer landing).
    const targetUrl = `http://127.0.0.1:${storefrontPort}/auth/verify-email?token=${encodeURIComponent(token)}`
    await cdpSend("Page.navigate", { url: targetUrl })

    // Wait for the verification route response and verify Next.js middleware headers.
    const routeResponse = await until(async () => {
      return networkResponses.find(r => r.response.url.includes("/auth/verify-email"))
    }, 25000, "Next.js verification route response")

    assert.ok(routeResponse, "Missing Next.js verification response")
    const headers = routeResponse.response.headers || {}
    const refKey = Object.keys(headers).find(k => k.toLowerCase() === "referrer-policy")
    const referrerPolicy = refKey ? headers[refKey] : undefined
    assert.equal(String(referrerPolicy).toLowerCase(), "no-referrer", "Next.js middleware must set Referrer-Policy: no-referrer")
    process.stdout.write("PASS browser Next middleware: real Next.js route rewrite, Referrer-Policy: no-referrer\n")

    // 4. Token preservation & early URL scrub verification.
    // Wait for the button to appear in the DOM (hydration complete).
    await until(async () => {
      const btn = await evaluate("document.getElementById('btn-confirm-email')?.innerText")
      return typeof btn === "string" && btn.length > 0
    }, 25000, "Verify email confirmation button in DOM")

    // Assert that window.location.href does NOT contain the token (early URL scrub).
    const currentHref = await evaluate<string>("window.location.href")
    assert.ok(!currentHref.includes(token), "Token leaked in browser window.location.href after hydration")
    process.stdout.write("PASS browser token preservation: early URL scrub, memory retention across hydration\n")

    // 5. Native GET inspection without database mutation.
    const getRequest = networkRequests.find(r => r.request.url.includes(`${apiOrigin}/auth/verify-email`) && r.request.method === "GET")
    assert.ok(getRequest, "Storefront did not execute native GET inspection to Medusa backend")
    const dbRowBeforeClick = await pg("auth_verification").where({ id: initialRow.id }).first()
    assert.ok(!dbRowBeforeClick.verified_at, "Native GET inspection unexpectedly mutated PostgreSQL verified_at")
    assert.equal(dbRowBeforeClick.provider_metadata.token_hash, initialRow.provider_metadata.token_hash, "Token hash altered during inspection")

    // Assert that NO POST request has been sent before user click.
    const initialPostCount = networkRequests.filter(r => r.request.url.startsWith(`${apiOrigin}/auth/verify-email`) && r.request.method === "POST").length
    assert.equal(initialPostCount, 0, "No POST dispatched to API before explicit user confirmation click")
    process.stdout.write("PASS browser native GET inspection: pending status displayed, PostgreSQL verified_at remains NULL, no POST before click\n")

    // 6. Real browser confirmation click and committed PostgreSQL verified_at.
    await evaluate("document.getElementById('btn-confirm-email').click()")

    // Wait for the confirmed state in the browser DOM.
    await until(async () => {
      const text = await evaluate<string>("document.body?.innerText ?? ''")
      return typeof text === "string" && (text.includes("E-posta Başarıyla Doğrulandı") || text.includes("Email Successfully Verified"))
    }, 15000, "Confirmed UI state in browser DOM")

    // Assert EXACTLY ONE verification POST was triggered by the click.
    const postCountAfterClick = networkRequests.filter(r => r.request.url.startsWith(`${apiOrigin}/auth/verify-email`) && r.request.method === "POST").length
    assert.equal(postCountAfterClick, 1, `Explicit click must trigger exactly one verification POST, found ${postCountAfterClick}`)

    // Verify committed verified_at in PostgreSQL via independent transaction.
    const confirmedRow = await pg("auth_verification").where({ id: initialRow.id }).first()
    assert.ok(confirmedRow.verified_at && Number.isFinite(new Date(confirmedRow.verified_at).getTime()), "PostgreSQL verified_at must be durably committed after Chrome click")
    process.stdout.write("PASS browser explicit confirmation: real Chrome click, exactly one confirmed POST, committed verified_at in PostgreSQL\n")

    // 7. Replay denial: reload page with token URL and check consumed state.
    await cdpSend("Page.navigate", { url: targetUrl })
    await until(async () => {
      const text = await evaluate<string>("document.body?.innerText ?? ''")
      return typeof text === "string" && (text.includes("Bağlantı Daha Önce Kullanılmış") || text.includes("Link Already Used"))
    }, 20000, "Consumed UI state upon replay navigation")

    const btnAfterReplay = await evaluate("document.getElementById('btn-confirm-email')")
    assert.ok(!btnAfterReplay, "Confirm button must not exist in consumed replay state")

    // Duplicate POST directly from browser context must be rejected with 409 consumed.
    const duplicateStatus = await evaluate(`
      fetch("${apiOrigin}/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: ${JSON.stringify(token)} })
      }).then(r => r.status)
    `)
    assert.equal(duplicateStatus, 409, "Duplicate POST in browser context must return 409")
    process.stdout.write("PASS browser replay denial: consumed state on reload, duplicate POST rejected 409\n")

    // 8. Error state inspection: navigate to invalid token URL to verify error DOM.
    const invalidTargetUrl = `http://127.0.0.1:${storefrontPort}/auth/verify-email?token=invalid-synthetic-bearer`
    await cdpSend("Page.navigate", { url: invalidTargetUrl })
    await until(async () => {
      const text = await evaluate<string>("document.body?.innerText ?? ''")
      return typeof text === "string" && (text.includes("Geçersiz") || text.includes("Invalid"))
    }, 15000, "Error UI state in browser DOM")

    // 9. Comprehensive privacy verification:
    // a. Check all Referer headers from both requestWillBeSent and wire rawRequestHeaders.
    for (const req of networkRequests) {
      const referer = req.request.headers["Referer"] || req.request.headers["referer"] || ""
      assert.ok(!referer.includes(token), "Token leaked in HTTP Referer header")
    }
    for (const extra of rawRequestHeaders) {
      const extraHeaders = extra.headers || {}
      for (const [k, v] of Object.entries(extraHeaders)) {
        if (k.toLowerCase().includes("referer")) {
          assert.ok(!String(v).includes(token), "Token leaked in raw wire Referer header")
        }
      }
    }

    // b. Distinguish authorized initial/replay landing URLs from subsequent/secondary navigations.
    const secondaryNavs = navigationUrls.filter(u => u !== targetUrl && u !== invalidTargetUrl)
    for (const navUrl of secondaryNavs) {
      assert.ok(!navUrl.includes(token), "Token leaked in secondary navigation URL")
    }

    // c. Relevant DOM states (confirmed, consumed, error) must not leak bearer secrets.
    const errorDomHtml = await evaluate<string>("document.body.innerHTML")
    assert.ok(!errorDomHtml.includes(token), "Bearer token leaked into error DOM HTML")
    const errorCardText = await evaluate<string>("document.querySelector('main')?.innerText || document.body.innerText")
    assert.ok(!errorCardText.includes(token), "Bearer token leaked in rendered error UI text")
    assert.ok(!errorCardText.includes("invalid-synthetic-bearer"), "Invalid token leaked in rendered error UI text")

    // d. Task-owned Next dev logs: distinguish authorized landing requests from subsequent server traces.
    const nonLandingNextLogs = storefrontLogs.split("\n").filter(line => !line.includes("/auth/verify-email?token="))
    assert.ok(nonLandingNextLogs.every(line => !line.includes(token)), "Bearer token leaked into subsequent Next.js dev server logs")

    // e. Test logger captures must not leak bearer secrets.
    assert.ok(logs.every(line => !line.includes(token)), "Token leaked into captured test logs")

    process.stdout.write("PASS browser privacy: no token in Referer, secondary navigation, rendered DOM or Next logs\n")
    // F-01: the same native Next page must reject missing, self-origin and
    // HTTPS loopback API settings. Only our isolated Next process is restarted.
    async function rejectUntrustedApiOrigin(publicApiOrigin: string, scenario: "missing backend configuration" | "Storefront origin" | "HTTPS localhost" | "IPv4-mapped loopback") {
      stopStorefront()
      await until(async () => {
        try {
          await fetch(`http://127.0.0.1:${storefrontPort}/auth/verify-email`, { signal: AbortSignal.timeout(1000) })
          return false
        } catch {
          return true
        }
      }, 15000, "previous task-owned Storefront stopped")
      storefrontLogs = ""
      storefront = spawn(process.execPath, [nextBin, "dev", "-p", String(storefrontPort), "-H", "127.0.0.1"], {
        cwd: storefrontDir,
        detached: process.platform !== "win32",
        env: {
          ...process.env,
          PORT: String(storefrontPort),
          HOSTNAME: "127.0.0.1",
          MEDUSA_BACKEND_URL: apiOrigin,
          NEXT_PUBLIC_MEDUSA_BACKEND_URL: publicApiOrigin,
          NEXT_PUBLIC_BASE_URL: `http://127.0.0.1:${storefrontPort}`,
          NEXT_PUBLIC_DEFAULT_REGION: "tr",
          NODE_ENV: "development",
          NEXT_TELEMETRY_DISABLED: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      })
      storefront.stdout?.on("data", d => { storefrontLogs += d.toString() })
      storefront.stderr?.on("data", d => { storefrontLogs += d.toString() })
      // Follow the locale rewrite to the actual page. Accepting the first 307
      // only proves middleware is responding; it does not prove that Next has
      // compiled/rendered the localized verification route before Chrome loads it.
      let warmupStatus = 0
      await until(async () => {
        if (storefront!.exitCode !== null) throw Error("Untrusted-origin Storefront exited")
        const res = await fetch(`http://127.0.0.1:${storefrontPort}/auth/verify-email?token=probe`, {
          redirect: "follow",
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        })
        warmupStatus = res.status
        if (!res.ok) return false
        const html = await res.text()
        // The route is a client component. SSR must at least return its known
        // loading state; React then switches to the fail-closed unavailable UI
        // after hydration because NEXT_PUBLIC_MEDUSA_BACKEND_URL is empty or unsafe.
        return html.includes("Bağlantı kontrol ediliyor...") ||
          html.includes("Checking verification link...")
      }, 60000, "untrusted API origin localized Next route SSR readiness")

      await cdpSend("Network.setCacheDisabled", { cacheDisabled: true })
      const requestStart = networkRequests.length
      await cdpSend("Page.navigate", { url: targetUrl })
      try {
        await until(async () => {
          const text = await evaluate<string>("document.body?.innerText ?? ''")
          return typeof text === "string" && (
            text.includes("Doğrulama Şu Anda Kullanılamıyor") ||
            text.includes("Verification Unavailable")
          )
        }, 40000, `fail-closed ${scenario} UI after localized route warmup`)
      } catch (error) {
        // Keep this diagnostic safe: never print the full URL, token, email,
        // headers, request bodies, or unfiltered server logs.
        const redact = (value: string) => value
          .replaceAll(token, "[REDACTED]")
          .replaceAll(encodeURIComponent(token), "[REDACTED]")
        let browserState = { path: "", readyState: "unavailable", bodyText: "" }
        try {
          browserState = await evaluate<{ path: string; readyState: string; bodyText: string }>(
            "({path:location.pathname,readyState:document.readyState,bodyText:(document.body?.innerText??'').slice(0,500)})",
          )
          browserState.bodyText = redact(browserState.bodyText)
        } catch {
          // Preserve the original timeout when CDP diagnostics are unavailable.
        }
        const safeNextLogs = redact(storefrontLogs).slice(-3000)
        throw new Error(
          `fail-closed ${scenario} UI did not hydrate: ${String(error)}; ` +
          JSON.stringify({ warmupStatus, browserState, safeNextLogs }),
        )
      }
      const href = await evaluate<string>("window.location.href")
      assert.ok(!href.includes(token), `${scenario}: URL must scrub the verification bearer`)
      assert.ok(!await evaluate("document.getElementById('btn-confirm-email')"),
        `${scenario}: confirmation button must not exist`)
      const verificationRequests = networkRequests.slice(requestStart).filter(r =>
        ["Fetch", "XHR"].includes(r.type) &&
        (r.request.url.includes("/auth/verify-email") || r.request.url.includes(encodeURIComponent(token))))
      assert.equal(verificationRequests.length, 0,
        `${scenario}: no token-bearing verification fetch may reach any host`)
      const row = await pg("auth_verification").where({ id: initialRow.id }).first()
      assert.equal(new Date(row.verified_at).getTime(), new Date(confirmedRow.verified_at).getTime(),
        `${scenario}: PostgreSQL verified_at must be unchanged`)
      process.stdout.write(`PASS browser ${scenario}: no verification fetch; URL scrubbed, confirmation disabled and PostgreSQL unchanged\n`)
    }
    await rejectUntrustedApiOrigin("", "missing backend configuration")
    await rejectUntrustedApiOrigin(`http://127.0.0.1:${storefrontPort}`, "Storefront origin")
    await rejectUntrustedApiOrigin("https://localhost:9443", "HTTPS localhost")
    await rejectUntrustedApiOrigin("https://[::ffff:7f00:1]:9443", "IPv4-mapped loopback")
  } finally {
    if (ws) {
      try { ws.close() } catch { /* ignore */ }
    }
    killProcess(chrome)
    await removeDirWithRetry(tempProfile, 6000).catch(() => {})
    stopStorefront()
  }
}
