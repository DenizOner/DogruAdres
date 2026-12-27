/** #241/6414213572: only the SMTP harness's one native identity, in its guarded CI DB. */
import assert from "node:assert/strict"
import { createHash, randomBytes, randomInt } from "node:crypto"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { ApiLoader, expressLoader } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, getResolvedPlugins } from "@medusajs/framework/utils"
import type { MedusaContainer } from "@medusajs/framework/types"
import { createApiKeysWorkflow, createRegionsWorkflow, createSalesChannelsWorkflow, linkSalesChannelsToApiKeyWorkflow } from "@medusajs/medusa/core-flows"
import { verifyNativeBrowser, getFreePort } from "./native-verification-browser"

const nodeRequire = createRequire(__filename)
const medusaPackageJson = nodeRequire.resolve("@medusajs/medusa/package.json")

// Reuse Medusa's installed Express dependency; do not add a project dependency.
const express = nodeRequire(nodeRequire.resolve("express", { paths: [medusaPackageJson] }))

export async function verificationBoundarySnapshot(pg: any) {
  // Snapshot the authoritative identity, membership, grant, permission and
  // append-only audit records. Do not include mutable delivery/outbox worker
  // progress: unrelated scheduled retries must not make this privacy boundary flaky.
  const protectedTables = [
    "da_person",
    "da_person_security",
    "da_organization",
    "da_organization_membership",
    "da_actor_mapping",
    "da_login_binding",
    "da_verified_actor_binding",
    "da_platform_staff_grant",
    "da_organization_personal_permission",
    "da_organization_permission_group",
    "da_organization_permission_group_member",
    "da_audit_event",
  ]
  const tables = await pg("information_schema.tables")
    .where({ table_schema: "public", table_type: "BASE TABLE" })
    .whereIn("table_name", protectedTables)
    .orderBy("table_name")
  const snapshot: Record<string, string> = {}
  for (const { table_name } of tables) {
    const rows = (await pg(table_name).select("*")).map((row: any) => JSON.stringify(row)).sort()
    snapshot[table_name] = createHash("sha256").update(JSON.stringify(rows)).digest("hex")
  }
  return snapshot
}

export async function verifyNativeHttp(
  container: MedusaContainer,
  message: string,
  recipient: string,
  identityId: string,
  registration?: Readonly<{
    password: string
    messages: string[]
    smtpRecipients: string[]
    previousMessage: string
  }>,
) {
  const target = new URL(process.env.DATABASE_URL || "postgres://invalid/invalid")
  assert.ok(process.env.CI === "true" && process.env.NODE_ENV === "test" &&
    process.env.PG_MFA_TEST_SENTINEL === "mfa-pg16-disposable-ci-v1" &&
    target.hostname === "127.0.0.1" && target.port === "5432" && target.username === "mfa_test" &&
    target.password === "ci-disposable-only-not-a-real-secret" && /^\/mfa_cli_ci_[a-f0-9]{16}$/.test(target.pathname) &&
    process.env.PG_MFA_NATIVE_TEST_DATABASE === target.pathname.slice(1), "REFUSED: exact disposable verification CI database required")
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const url = message.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
  assert.ok(url, "Native SMTP message must contain its verification link")
  const token = decodeURIComponent(url[1])
  const tokenHash = createHash("sha256").update(token).digest("hex")
  const registrationContext = registration
  assert.ok(registrationContext, "Native verification acceptance requires a registration context")
  const oldLink = registrationContext.previousMessage.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
  assert.ok(oldLink, "Original registration email must contain its verification link")
  const staleToken = decodeURIComponent(oldLink[1])
  const staleTokenHash = createHash("sha256").update(staleToken).digest("hex")
  const owned = () => pg("auth_verification").where({ auth_identity_id: identityId, entity_id: recipient }).whereRaw("provider_metadata->>'token_hash' = ?", [tokenHash])
  const initial = await owned().first()
  assert.ok(initial && !initial.verified_at && initial.provider_metadata.token_hash === tokenHash &&
    !JSON.stringify(initial).includes(token), "Native PostgreSQL record must store a hash, not the delivered bearer token")
  const logger = container.resolve("logger")
  const originals = new Map<string, (...args: unknown[]) => void>()
  const logs: string[] = []
  const originalConsoleError = console.error
  console.error = (...args: unknown[]) => {
    if (args[0] === "[DogruAdres] native verification confirmation failed") {
      const details = args[1] && typeof args[1] === "object" ? args[1] as Record<string, unknown> : {}
      // Capture only the deliberately sanitized diagnostic contract.
      logs.push("[DogruAdres] native verification confirmation failed " + JSON.stringify({
        stage: typeof details.stage === "string" ? details.stage : "unknown",
        name: typeof details.name === "string" ? details.name : "Error",
        code: typeof details.code === "string" && details.code.length <= 64 ? details.code : undefined,
      }))
      return
    }
    originalConsoleError(...args)
  }
  for (const level of ["info", "warn", "error", "http", "debug"]) {
    originals.set(level, (logger as unknown as Record<string, (...args: unknown[]) => void>)[level])
    ;(logger as unknown as Record<string, (...args: unknown[]) => void>)[level] = (...args: unknown[]) => { logs.push(args.map(arg => arg instanceof Error ? arg.message : typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ")) }
  }
  const app = express()
  const server = createServer(app)
  let shutdown: (() => Promise<void>) | undefined
  try {
    // Allocate loopback Storefront port and configure real Medusa authCors.
    const storefrontPort = await getFreePort()
    const storefrontOrigin = `http://127.0.0.1:${storefrontPort}`

    // Standard Medusa Express scope initialization: NO test wildcard or manual OPTIONS bypass.
    app.use((req: any, _res, next) => { req.scope = container.createScope(); req.requestId = "synthetic-verification"; next() })
    shutdown = (await expressLoader({ app, container })).shutdown
    const config = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
    config.projectConfig.http.authCors = [config.projectConfig.http.authCors, storefrontOrigin].filter(Boolean).join(",")
    try {
      const { configManager } = nodeRequire(nodeRequire.resolve("@medusajs/framework/config", { paths: [nodeRequire.resolve("@medusajs/framework/package.json")] }))
      if (configManager?.config?.projectConfig?.http) {
        configManager.config.projectConfig.http.authCors = config.projectConfig.http.authCors
      }
    } catch {
      // Medusa config-manager internals are optional; request-local config above remains authoritative.
    }
    const plugins = await getResolvedPlugins(process.cwd(), config, true)
    const sourceDir = [join(dirname(medusaPackageJson), "dist/api"), ...plugins.map(plugin => join(plugin.resolve, "api"))]
    assert.ok(sourceDir.includes(join(process.cwd(), "src/api")), "Project API middleware must be part of native route discovery")
    await new ApiLoader({ app, sourceDir, container, baseRestrictedFields: config.projectConfig.http.restrictedFields?.store, storeRelationsLimit: config.projectConfig.http.storeRelationsLimit }).load()
    // OS chooses an unoccupied loopback-only port; no existing listener is reused.
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve) })
    const address = server.address()
    assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1", "Native HTTP listener must be isolated loopback")
    const origin = `http://127.0.0.1:${address.port}`

    // Create a second, independent Person via the same public registration route.
    const crossEmail = "smtp-cross-" + randomBytes(8).toString("hex") + "@example.invalid"
    const crossPassword = "Cross9!" + randomBytes(24).toString("base64url")
    const crossMobile = "+90555" + String(randomInt(1_000_000, 9_999_999))
    const crossRegistration = await verifyPersonalRegistrationHttp(container, {
      email: crossEmail,
      password: crossPassword,
      mobilePhone: crossMobile,
      messages: registrationContext.messages,
      smtpRecipients: registrationContext.smtpRecipients,
    })
    const crossLink = crossRegistration.message.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
    assert.ok(crossLink, "Second Person's SMTP message must contain its own verification link")
    const crossToken = decodeURIComponent(crossLink[1])
    const crossTokenHash = createHash("sha256").update(crossToken).digest("hex")
    const crossOwned = () => pg("auth_verification")
      .where({ auth_identity_id: crossRegistration.identityId, entity_type: "email", entity_id: crossEmail })
      .whereRaw("provider_metadata->>'token_hash' = ?", [crossTokenHash])
      .whereNull("deleted_at")
    const crossPending = await crossOwned().first()
    assert.ok(crossPending && !crossPending.verified_at,
      "Second Person must have a separate pending native proof")

    const domainBeforeCross = await verificationBoundarySnapshot(pg)
    const authBeforeCross = JSON.stringify(await pg("auth_identity").orderBy("id"))
    const providersBeforeCross = JSON.stringify(await pg("provider_identity").orderBy("id"))
    const notificationsBeforeCross = JSON.stringify(await pg("notification").orderBy("id"))
    const verificationCountBeforeCross =
      Number((await pg("auth_verification").count("*").first())!.count)
    const confirmCross = () => fetch(origin + "/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: crossToken }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    })
    const concurrent = await Promise.all([confirmCross(), confirmCross()])
    const concurrentBodies = await Promise.all(concurrent.map(async response => ({
      status: response.status,
      body: await response.json() as Record<string, unknown>,
      cache: response.headers.get("cache-control") ?? "",
      referrer: response.headers.get("referrer-policy"),
      hasCookie: response.headers.has("set-cookie"),
    })))
    assert.equal(concurrentBodies.filter(result =>
      result.status === 200 && result.body.ok === true && result.body.status === "confirmed").length, 1,
    "Concurrent confirmations for one token must have exactly one winner; responses=" + JSON.stringify(concurrentBodies.map(result => ({ status: result.status, statusField: result.body.status, message: result.body.message }))) +
      "; sanitizedDiagnostics=" + JSON.stringify(logs.filter(line => line.startsWith("[DogruAdres] native verification confirmation failed "))) )
    assert.equal(concurrentBodies.filter(result =>
      result.status === 409 && result.body.ok === false && result.body.status === "consumed").length, 1,
    "Concurrent losing confirmation must observe consumed state")
    for (const result of concurrentBodies) {
      assert.ok(/no-store/.test(result.cache) && result.referrer === "no-referrer" && !result.hasCookie)
      assert.ok(!JSON.stringify(result.body).includes(crossToken) &&
        !JSON.stringify(result.body).includes(crossTokenHash) &&
        !JSON.stringify(result.body).includes(crossEmail) &&
        !JSON.stringify(result.body).includes(crossRegistration.identityId))
    }
    const crossConfirmed = await pg("auth_verification").where({ id: crossPending.id }).first()
    assert.ok(crossConfirmed?.verified_at, "Second Person's proof must commit for its exact identity")
    assert.equal(Number((await crossOwned().count("*").first())!.count), 1)
    const firstStillPending = await owned().first()
    assert.ok(firstStillPending && !firstStillPending.verified_at &&
      firstStillPending.provider_metadata?.token_hash === tokenHash,
    "Another Person's token must not verify the original registrant")
    assert.equal(Number((await pg("auth_verification").count("*").first())!.count),
      verificationCountBeforeCross, "Concurrent confirmation must update existing rows only")
    assert.equal(JSON.stringify(await verificationBoundarySnapshot(pg)), JSON.stringify(domainBeforeCross),
      "Email confirmation cannot alter Person/Organization/membership/staff authority")
    assert.equal(JSON.stringify(await pg("auth_identity").orderBy("id")), authBeforeCross)
    assert.equal(JSON.stringify(await pg("provider_identity").orderBy("id")), providersBeforeCross)
    assert.equal(JSON.stringify(await pg("notification").orderBy("id")), notificationsBeforeCross)

    // The built-in Medusa confirm path is public too. Ensure the project
    // route override applies the same row lock, so it cannot bypass Storefront.
    const nativeEmail = "native-confirm-" + randomBytes(8).toString("hex") + "@example.invalid"
    const nativePassword = "Native9!" + randomBytes(16).toString("base64url")
    const nativeMobile = "+90555" + String(randomInt(1_000_000, 9_999_999))
    const nativeRegistration = await verifyPersonalRegistrationHttp(container, {
      email: nativeEmail,
      password: nativePassword,
      mobilePhone: nativeMobile,
      messages: registrationContext.messages,
      smtpRecipients: registrationContext.smtpRecipients,
    })
    const nativeLink = nativeRegistration.message.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
    assert.ok(nativeLink, "Native endpoint probe registration must receive its own SMTP verification link")
    const nativeToken = decodeURIComponent(nativeLink[1])
    const nativeTokenHash = createHash("sha256").update(nativeToken).digest("hex")
    const nativePending = await pg("auth_verification")
      .where({ auth_identity_id: nativeRegistration.identityId, entity_type: "email", entity_id: nativeEmail })
      .whereRaw("provider_metadata->>'token_hash' = ?", [nativeTokenHash])
      .whereNull("deleted_at").first()
    assert.ok(nativePending && !nativePending.verified_at)
    const confirmNative = () => fetch(origin + "/auth/verification/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: nativeToken, code_provider: "token" }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    })
    const nativeConcurrent = await Promise.all([confirmNative(), confirmNative()])
    const nativeBodies = await Promise.all(nativeConcurrent.map(async response => ({
      status: response.status,
      body: await response.json() as Record<string, unknown>,
      cache: response.headers.get("cache-control") ?? "",
      referrer: response.headers.get("referrer-policy"),
      hasCookie: response.headers.has("set-cookie"),
    })))
    assert.equal(nativeBodies.filter(result => result.status === 200 &&
      result.body.entity_type === "email" && result.body.code_provider === "token").length, 1,
    "Native Medusa confirmation must allow exactly one concurrent winner")
    assert.equal(nativeBodies.filter(result => result.status === 409).length, 1,
      "Native Medusa confirmation must reject the losing replay")
    for (const result of nativeBodies) {
      assert.ok(/no-store/.test(result.cache) && result.referrer === "no-referrer" && !result.hasCookie)
      assert.ok(!JSON.stringify(result.body).includes(nativeToken) &&
        !JSON.stringify(result.body).includes(nativeTokenHash) &&
        !JSON.stringify(result.body).includes(nativeRegistration.identityId))
    }
    const nativeConfirmed = await pg("auth_verification").where({ id: nativePending.id }).first()
    assert.ok(nativeConfirmed?.verified_at, "Native Medusa route must durably consume its token")
    process.stdout.write("PASS native verification route race: one native confirmation winner and one consumed replay across concurrent requests\\n")

    const sessionsBeforeUnverifiedLogin = Number((await pg("da_browser_session").count("*").first())!.count)
    const firstLogin = await fetch(origin + "/personal/session", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: recipient, password: registrationContext.password }),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(firstLogin.status, 403,
      "Password authentication alone must not create a Personal session before native mailbox proof")
    assert.ok(!firstLogin.headers.has("set-cookie"),
      "Unverified mailbox login must not return a browser session cookie")
    assert.equal(Number((await pg("da_browser_session").count("*").first())!.count),
      sessionsBeforeUnverifiedLogin,
      "Unverified mailbox login must not persist a browser session")
    process.stdout.write("PASS verification login boundary: password-only identity remains unable to create a Personal session before mailbox proof\\n")

    const previousCrossPublicOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    const crossMfaFlagNames = [
      "DOGRUADRES_MFA_SETTINGS_ENABLED",
      "DOGRUADRES_MFA_ENROLLMENT_ENABLED",
      "DOGRUADRES_MFA_RUNTIME_ENABLED",
    ] as const
    const previousCrossMfaFlags = new Map(crossMfaFlagNames.map(name => [name, process.env[name]]))
    try {
      // The nested registration harness restores its caller's environment.
      // Re-establish this server's exact trusted Origin for the resume/login
      // journey, and keep MFA flags disabled only while testing mailbox proof.
      process.env.DOGRUADRES_PUBLIC_ORIGIN = origin
      const crossPolicy = await pg("da_session_policy").where({ id: "current" }).first()
      assert.ok(!crossPolicy || String(crossPolicy.mfa_activated) !== "true",
        "Cross-account registration acceptance requires the disposable MFA activation latch to remain off")
      for (const name of crossMfaFlagNames) delete process.env[name]

      // Native mailbox proof is only the first half of signup. The same
      // credentials must resume registration before a canonical Person/login
      // binding exists; verification alone must not create a Personal session.
      const crossMessagesBeforeResume = registrationContext.messages.length
      const crossNotificationsBeforeResume = Number(
        (await pg("notification").where({ to: crossEmail, status: "success" }).count("*").first())!.count
      )
      const crossResume = await fetch(origin + "/personal/register", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: "SMTP",
          last_name: "Acceptance",
          email: crossEmail,
          password: crossPassword,
          mobile_phone: crossMobile,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      })
      const crossResumeBody = await crossResume.json() as Record<string, unknown>
      assert.equal(
        crossResume.status,
        201,
        `Confirmed native mailbox proof must create the canonical Person and resume login; received HTTP ${crossResume.status}: ${JSON.stringify(crossResumeBody)}`,
      )
      assert.deepEqual(crossResumeBody, {
        registered: true, next_step: "personal_login",
      }, "Only the confirmed same-credential retry may finish canonical Person binding")
      assert.equal(registrationContext.messages.length, crossMessagesBeforeResume,
        "Confirmed registration resume must not send another verification message")
      assert.equal(Number(
        (await pg("notification").where({ to: crossEmail, status: "success" }).count("*").first())!.count
      ), crossNotificationsBeforeResume,
      "Confirmed registration resume must not create another SMTP notification")
  
      const crossLogin = await fetch(origin + "/personal/session", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: crossEmail, password: crossPassword }),
        redirect: "error", signal: AbortSignal.timeout(20000),
      })
      assert.equal(crossLogin.status, 200)
      const crossLoginBody = await crossLogin.json() as { csrf_token?: string }
      const crossCookie = crossLogin.headers.getSetCookie().find(value => value.startsWith("da_session="))
      assert.ok(crossCookie && crossLoginBody.csrf_token)
      const crossSession = await fetch(origin + "/personal/session", {
        headers: { Cookie: crossCookie.split(";")[0] }, redirect: "error",
        signal: AbortSignal.timeout(10000),
      })
      assert.equal(crossSession.status, 200)
      assert.equal((await crossSession.json() as { email_verification?: string }).email_verification, "verified")
      const crossLogout = await fetch(origin + "/personal/session", {
        method: "DELETE",
        headers: { Origin: origin, Cookie: crossCookie.split(";")[0],
          "x-csrf-token": crossLoginBody.csrf_token },
        redirect: "error", signal: AbortSignal.timeout(10000),
      })
      assert.equal(crossLogout.status, 200)
      process.stdout.write("PASS verification cross-identity race: one concurrent confirmation success, one replay denial; another Person's token leaves the first identity unverified\n")
    } finally {
      if (previousCrossPublicOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN = previousCrossPublicOrigin
      for (const [name, value] of previousCrossMfaFlags) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }

    let protectedBefore: Awaited<ReturnType<typeof verificationBoundarySnapshot>> | undefined
    let authBefore: string | undefined
    let providersBefore: string | undefined
    let notificationsBefore: string | undefined
    let verificationCount: number | undefined
    let beforeIdentityCount: number | undefined
    let beforeCustomerCount: number | undefined
    let beforePersonCount: number | undefined
    let beforeMappingCount: number | undefined
    let beforeLoginBindingCount: number | undefined
    let beforeVerifiedBindingCount: number | undefined
    let beforeAuditCount: number | undefined
    let beforeOutboxCount: number | undefined
    const captureBeforeFirstConfirmation = async () => {
      protectedBefore = await verificationBoundarySnapshot(pg)
      authBefore = JSON.stringify(await pg("auth_identity").orderBy("id"))
      providersBefore = JSON.stringify(await pg("provider_identity").orderBy("id"))
      notificationsBefore = JSON.stringify(await pg("notification").orderBy("id"))
      verificationCount = Number((await pg("auth_verification").count("*").first())!.count)
      beforeIdentityCount = Number((await pg("auth_identity").count("*").first())!.count)
      beforeCustomerCount = Number((await pg("customer").count("*").first())!.count)
      beforePersonCount = Number((await pg("da_person").count("*").first())!.count)
      beforeMappingCount = Number((await pg("da_actor_mapping").count("*").first())!.count)
      beforeLoginBindingCount = Number((await pg("da_login_binding").count("*").first())!.count)
      beforeVerifiedBindingCount = Number((await pg("da_verified_actor_binding").count("*").first())!.count)
      beforeAuditCount = Number((await pg("da_audit_event").count("*").first())!.count)
      beforeOutboxCount = Number((await pg("da_security_outbox").count("*").first())!.count)
    }

    // Real Medusa CORS preflight verification: loopback Storefront origin gets 204 with credentials; unauthorized origin denied.
    const preflight = await fetch(origin + "/auth/verify-email", {
      method: "OPTIONS",
      headers: {
        "Origin": storefrontOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type",
      },
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(preflight.status, 204, "Real Medusa CORS preflight must return 204")
    assert.equal(preflight.headers.get("access-control-allow-origin"), storefrontOrigin, "Real Medusa CORS must authorize loopback Storefront origin")
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true", "Real Medusa CORS must allow credentials")

    const unauthorizedPreflight = await fetch(origin + "/auth/verify-email", {
      method: "OPTIONS",
      headers: {
        "Origin": "http://unauthorized.example.invalid",
        "Access-Control-Request-Method": "POST",
      },
      signal: AbortSignal.timeout(5000),
    })
    assert.notEqual(unauthorizedPreflight.headers.get("access-control-allow-origin"), "http://unauthorized.example.invalid", "Unauthorized origin must not receive Access-Control-Allow-Origin")
    process.stdout.write("PASS verification CORS: real Medusa authCors enforcement, loopback Storefront origin authorized, unauthorized origin denied\n")

    let requests = 0
    async function request(method: string, value: string, expectedCode: number, expectedStatus: string) {
      const response = await fetch(origin + "/auth/verify-email" + (method === "GET" ? "?token=" + encodeURIComponent(value) : ""), {
        method, headers: method === "POST" ? { "Content-Type": "application/json" } : {},
        body: method === "POST" ? JSON.stringify({ token: value }) : undefined, redirect: "error", signal: AbortSignal.timeout(10000),
      })
      const body = await response.text()
      assert.ok(response.status === expectedCode && JSON.parse(body).status === expectedStatus, "Native HTTP verification status mismatch")
      assert.ok(response.headers.get("referrer-policy") === "no-referrer" && /no-store/.test(response.headers.get("cache-control") || ""), "Real HTTP privacy/cache headers missing")
      assert.ok(!response.headers.has("location") &&
        [token, tokenHash, staleToken, staleTokenHash, recipient, identityId, initial.id]
          .every(secret => !body.includes(secret)),
      "Private verification data leaked into HTTP response")
      assert.ok(!response.headers.has("set-cookie"), "Anonymous verification must not create a login session")
      requests++
    }
    const unchanged = async (before: any) => assert.ok(JSON.stringify(await owned().first()) === JSON.stringify(before), "Read/denied HTTP request unexpectedly mutated verification")
    await request("GET", staleToken, 404, "invalid")
    await request("POST", staleToken, 409, "consumed")
    await request("GET", token, 200, "pending")
    await request("GET", token, 200, "pending")
    await unchanged(initial)
    process.stdout.write("PASS verification HTTP GET: real Medusa route/middleware, pending twice, hash-only storage, no row mutation, no-store/no-referrer and minimized body\n")
    const invalid = "invalid-" + createHash("sha256").update(token).digest("hex")
    await request("GET", invalid, 404, "invalid")
    await request("POST", invalid, 409, "consumed")
    await unchanged(initial)
    // Only this task-owned row's clock is prepared. No global clock or protected fixture changes.
    await owned().update({ requested_at: new Date(Date.now() - 16 * 60 * 1000) })
    const expired = await owned().first()
    // KM-13 (#780): expired probe is 410 ok:false (never a success shape),
    // while POST confirm stays the single authoritative semantic result.
    await request("GET", token, 410, "expired")
    await request("POST", token, 410, "expired")
    await unchanged(expired)
    await owned().update({ requested_at: initial.requested_at })
    await request("GET", token, 200, "pending")
    await unchanged(initial)
    process.stdout.write("PASS verification HTTP negatives: invalid GET/POST and prepared expired GET/POST rejected without confirmation or unintended writes\n")

    // Real Chrome -> Next.js Storefront -> native Medusa verification -> PostgreSQL acceptance.
    // Token is still pending; real Chrome performs the explicit single-use confirmation click.
    const browserRegistrationEmail = "chrome-register-" + randomBytes(8).toString("hex") + "@example.invalid"
    const browserRegistrationPassword = "Br0wser9!Chrome" + randomBytes(6).toString("hex")
    const browserRegistrationMobile = "+90555" +
      String(randomInt(1_000_000, 9_999_999))
    // The real Storefront middleware resolves /store/regions on a first visit.
    // Create a scoped disposable publishable key in this PostgreSQL-backed Medusa
    // container and associate it with a real sales channel before opening Chrome.
    let salesChannel = await pg("sales_channel").whereNull("deleted_at").first("id")
    if (!salesChannel) {
      const { result: [createdChannel] } = await createSalesChannelsWorkflow(container).run({
        input: { salesChannelsData: [{ name: "Native verification browser acceptance" }] },
      })
      salesChannel = { id: createdChannel.id }
    }
    const existingRegion = await pg("region").whereNull("deleted_at").first("id")
    if (!existingRegion) {
      await createRegionsWorkflow(container).run({
        input: { regions: [{
          name: "Native verification browser acceptance",
          currency_code: "try",
          countries: ["tr"],
          payment_providers: ["pp_system_default"],
        }] },
      })
    }
    const { result: [browserPublishableKey] } = await createApiKeysWorkflow(container).run({
      input: { api_keys: [{
        title: "Native verification browser acceptance",
        type: "publishable",
        created_by: "",
      }] },
    })
    await linkSalesChannelsToApiKeyWorkflow(container).run({
      input: { id: browserPublishableKey.id, add: [salesChannel.id] },
    })
    const regionProbe = await fetch(origin + "/store/regions", {
      headers: { "x-publishable-api-key": browserPublishableKey.token },
      signal: AbortSignal.timeout(15000),
    })
    assert.equal(regionProbe.status, 200,
      "Disposable Storefront publishable key must resolve the real Medusa region endpoint")
    assert.ok((await regionProbe.json() as { regions?: unknown[] }).regions?.length,
      "Disposable Medusa region must be available to Storefront middleware")

    await verifyNativeBrowser({
      apiOrigin: origin,
      publishableKey: browserPublishableKey.token,
      storefrontPort,
      token,
      recipient,
      identityId,
      initialRow: initial,
      pg,
      logs,
      registrationForm: {
        firstName: "Chrome",
        lastName: "Registration",
        email: browserRegistrationEmail,
        password: browserRegistrationPassword,
        mobilePhone: browserRegistrationMobile,
        messages: registrationContext.messages,
        smtpRecipients: registrationContext.smtpRecipients,
        afterRegistration: captureBeforeFirstConfirmation,
      },
    })
    assert.ok(
      protectedBefore !== undefined && authBefore !== undefined && providersBefore !== undefined &&
      notificationsBefore !== undefined && verificationCount !== undefined &&
      beforeIdentityCount !== undefined && beforeCustomerCount !== undefined && beforePersonCount !== undefined,
      "Chrome registration must complete and establish the PostgreSQL pre-confirmation boundary",
    )

    // Chrome click consumed the token; verify committed state in PostgreSQL.
    const confirmed = await owned().first()
    assert.ok(confirmed.verified_at && Number.isFinite(new Date(confirmed.verified_at).getTime()), "Native POST must durably persist verified_at")
    // A separate SQL connection observes committed state, outside the Auth module's manager/cache.
    await pg.transaction(async (trx: any) => {
      const row = await trx("auth_verification").where({ id: initial.id }).first()
      assert.ok(row.verified_at && new Date(row.verified_at).getTime() === new Date(confirmed.verified_at).getTime(), "Independent SQL transaction must observe committed verification")
    })
    await request("GET", token, 200, "consumed")
    await request("POST", token, 409, "consumed")
    await unchanged(confirmed)
    assert.ok(requests === 11, "Expected native HTTP acceptance request count including two stale-link negatives")
    assert.ok(Number((await pg("auth_verification").count("*").first())!.count) === verificationCount, "HTTP inspection/confirmation must not create extra verification records")
    assert.ok(JSON.stringify(await pg("auth_identity").orderBy("id")) === authBefore && JSON.stringify(await pg("provider_identity").orderBy("id")) === providersBefore, "HTTP verification changed identities/provider mappings")
    assert.ok(JSON.stringify(await pg("notification").orderBy("id")) === notificationsBefore, "HTTP inspection/confirmation sent another notification")
    assert.ok(JSON.stringify(await verificationBoundarySnapshot(pg)) === JSON.stringify(protectedBefore), "HTTP verification mutated domain identities/organizations/memberships/grants/audit")

    if (registration) {
      const previousPublicOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
      const mfaFlagNames = [
        "DOGRUADRES_MFA_SETTINGS_ENABLED",
        "DOGRUADRES_MFA_ENROLLMENT_ENABLED",
        "DOGRUADRES_MFA_RUNTIME_ENABLED",
      ] as const
      const previousMfaFlags = new Map(mfaFlagNames.map(name => [name, process.env[name]]))
      try {
        process.env.DOGRUADRES_PUBLIC_ORIGIN = origin
        const policy = await pg("da_session_policy").where({ id: "current" }).first()
        assert.ok(!policy || String(policy.mfa_activated) !== "true",
          "Isolated registration retry requires the MFA activation latch to remain off")
        for (const name of mfaFlagNames) delete process.env[name]

        const messagesBeforeRetry = registration.messages.length
        const notificationsBeforeRetry = Number(
          (await pg("notification").where({ to: recipient, status: "success" }).count("*").first())!.count
        )
        const verificationRowsBeforeRetry = await pg("auth_verification")
          .select("id", "auth_identity_id", "entity_type", "verified_at", "deleted_at")
        const registrationProofBeforeRetry = verificationRowsBeforeRetry.filter((row: any) =>
          row.auth_identity_id === identityId && row.entity_type === "email" && !row.deleted_at)
        assert.equal(registrationProofBeforeRetry.length, 1,
          "Confirmed registrant must retain exactly one active native email proof before finalization")
        assert.equal(registrationProofBeforeRetry[0].id, initial.id)
        assert.ok(registrationProofBeforeRetry[0].verified_at,
          "Only a committed native verification proof may finalize this registration")
        const retry = await fetch(origin + "/personal/register", {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({
            first_name: "SMTP",
            last_name: "Acceptance",
            email: recipient,
            password: registration.password,
            mobile_phone: "+905551234567",
          }),
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        })
        assert.equal(retry.status, 201, "Confirmed registration must create the canonical Person after native mailbox proof")
        assert.deepEqual(await retry.json(), { registered: true, next_step: "personal_login" },
          "Confirmed native AuthVerification must move the retry to the personal-login step")
        assert.equal(registration.messages.length, messagesBeforeRetry,
          "A verified registration retry must not send another verification email")
        assert.equal(Number(
          (await pg("notification").where({ to: recipient, status: "success" }).count("*").first())!.count
        ), notificationsBeforeRetry)
        assert.equal(Number((await pg("auth_identity").count("*").first())!.count), beforeIdentityCount)
        assert.equal(Number((await pg("customer").count("*").first())!.count), beforeCustomerCount)
        assert.equal(Number((await pg("da_person").count("*").first())!.count), beforePersonCount! + 1,
          "Only the verified retry may create the canonical Person")
        assert.equal(Number((await pg("da_actor_mapping").count("*").first())!.count), beforeMappingCount! + 1)
        assert.equal(Number((await pg("da_login_binding").count("*").first())!.count), beforeLoginBindingCount! + 1)
        assert.equal(Number((await pg("da_verified_actor_binding").count("*").first())!.count), beforeVerifiedBindingCount! + 1)
        assert.equal(Number((await pg("da_audit_event").count("*").first())!.count), beforeAuditCount! + 1)
        assert.equal(Number((await pg("da_security_outbox").count("*").first())!.count), beforeOutboxCount! + 1)
        const verificationRowsAfterRetry = await pg("auth_verification")
          .select("id", "auth_identity_id", "entity_type", "verified_at", "deleted_at")
        const beforeVerificationIds = new Set(verificationRowsBeforeRetry.map((row: any) => row.id))
        const afterVerificationIds = new Set(verificationRowsAfterRetry.map((row: any) => row.id))
        const removedVerificationRows = verificationRowsBeforeRetry.filter((row: any) => !afterVerificationIds.has(row.id))
        const addedVerificationRows = verificationRowsAfterRetry.filter((row: any) => !beforeVerificationIds.has(row.id))
        const registrationProofAfterRetry = verificationRowsAfterRetry.filter((row: any) =>
          row.auth_identity_id === identityId && row.entity_type === "email" && !row.deleted_at)
        assert.deepEqual({
          addedRows: addedVerificationRows.length,
          removedRows: removedVerificationRows.length,
          removedTargetRows: removedVerificationRows.filter((row: any) => row.auth_identity_id === identityId).length,
          removedOtherRows: removedVerificationRows.filter((row: any) => row.auth_identity_id !== identityId).length,
          activeTargetProofs: registrationProofAfterRetry.length,
          sameVerifiedProof: registrationProofAfterRetry.length === 1 &&
            registrationProofAfterRetry[0].id === initial.id &&
            Boolean(registrationProofAfterRetry[0].verified_at) &&
            new Date(registrationProofAfterRetry[0].verified_at).getTime() ===
              new Date(registrationProofBeforeRetry[0].verified_at).getTime(),
        }, {
          addedRows: 0, removedRows: 0, removedTargetRows: 0, removedOtherRows: 0,
          activeTargetProofs: 1, sameVerifiedProof: true,
        }, "Verified registration finalization must preserve the exact native AuthVerification row and must not add/remove unrelated verification proofs")

        const customer = await pg("customer").where({ email: recipient }).whereNull("deleted_at").first()
        assert.ok(customer?.id, "Verified retry must resolve the same native Customer")
        const loginBinding = await pg("da_login_binding").where({
          auth_identity_id: identityId, actor_type: "customer", actor_id: customer.id,
        }).whereNull("revoked_at").first()
        assert.ok(loginBinding?.person_id && loginBinding.verified_at,
          "Canonical login binding must be created only after mailbox proof")
        const verifiedBinding = await pg("da_verified_actor_binding").where({
          person_id: loginBinding.person_id, auth_identity_id: identityId,
          actor_type: "customer", actor_id: customer.id,
        }).whereNull("revoked_at").first()
        assert.equal(verifiedBinding?.proof_reference, "native-email-verification")
        assert.ok(verifiedBinding?.verified_at)
        const personAudit = await pg("da_audit_event").where({
          action: "person.registered", target_id: loginBinding.person_id,
        }).first()
        assert.equal(personAudit?.new_values?.email_verification_claimed, true,
          "Person registration audit must record the confirmed native email proof")
        assert.ok(await pg("da_security_outbox").where({ audit_event_id: personAudit.id }).first(),
          "Verified Person registration must persist the matching security outbox record")

        const secondVerifiedRetry = await fetch(origin + "/personal/register", {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({
            first_name: "SMTP", last_name: "Acceptance", email: recipient,
            password: registration.password, mobile_phone: "+905551234567",
          }),
          redirect: "error", signal: AbortSignal.timeout(20000),
        })
        assert.equal(secondVerifiedRetry.status, 200)
        assert.deepEqual(await secondVerifiedRetry.json(), { registered: true, next_step: "personal_login" })
        assert.equal(Number((await pg("da_person").count("*").first())!.count), beforePersonCount! + 1,
          "Repeated verified retry must not create another Person")
        assert.equal(Number((await pg("da_login_binding").count("*").first())!.count), beforeLoginBindingCount! + 1)
        assert.equal(Number((await pg("da_verified_actor_binding").count("*").first())!.count), beforeVerifiedBindingCount! + 1)
        assert.equal(Number((await pg("da_audit_event").count("*").first())!.count), beforeAuditCount! + 1)
        assert.equal(Number((await pg("da_security_outbox").count("*").first())!.count), beforeOutboxCount! + 1)
        assert.equal(registration.messages.length, messagesBeforeRetry,
          "Repeated verified retry must not send another verification email")

        const login = await fetch(origin + "/personal/session", {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: recipient, password: registration.password }),
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        })
        assert.equal(login.status, 200, "Verified account must be able to open a fresh Personal session")
        const loginBody = await login.json() as { csrf_token?: string }
        const cookieHeader = login.headers.getSetCookie().find(value => value.startsWith("da_session="))
        assert.ok(cookieHeader && loginBody.csrf_token, "Verified login must issue an opaque session and CSRF token")
        const session = await fetch(origin + "/personal/session", {
          headers: { Cookie: cookieHeader.split(";")[0] },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        })
        assert.equal(session.status, 200)
        const sessionBody = await session.json() as { email_verification?: string }
        assert.equal(sessionBody.email_verification, "verified",
          "A second Personal session must read the committed native AuthVerification, not the binding timestamp")
        const logout = await fetch(origin + "/personal/session", {
          method: "DELETE",
          headers: {
            Origin: origin,
            Cookie: cookieHeader.split(";")[0],
            "x-csrf-token": loginBody.csrf_token,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        })
        assert.equal(logout.status, 200, "Verified Personal session must remain revocable")
        process.stdout.write("PASS verification registration completion: confirmed retry reuses one identity/Customer/Person, sends no duplicate email, and a second session reads native email_verification=verified\n")
      } finally {
        if (previousPublicOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
        else process.env.DOGRUADRES_PUBLIC_ORIGIN = previousPublicOrigin
        for (const [name, value] of previousMfaFlags) {
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
        }
      }
    }
    assert.ok([token, tokenHash, staleToken, staleTokenHash, recipient, identityId, initial.id,
      crossEmail, crossPassword, crossToken, crossTokenHash, crossRegistration.identityId,
      browserRegistrationEmail, browserRegistrationPassword,
      nativeEmail, nativePassword, nativeToken, nativeTokenHash, nativeRegistration.identityId,
      registrationContext.password].every(secret => logs.every(line => !line.includes(secret))),
    "Private verification data entered native test logs")
    process.stdout.write("PASS verification HTTP POST: explicit confirmation, committed PostgreSQL verified_at readback, consumed GET and replay rejection, stable identity/domain/notification snapshots\n")
    process.stdout.write("PASS verification HTTP privacy: nine real requests, no bearer/recipient/internal IDs in response or test logs; NODE_ENV=test HTTP logger disabled by framework\n")
  } finally {
    server.closeAllConnections()
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    await shutdown?.()
    for (const [level, original] of originals) logger[level] = original
    console.error = originalConsoleError
  }
}

export async function verifyPersonalRegistrationHttp(
  container: MedusaContainer,
  input: Readonly<{
    email: string
    password: string
    mobilePhone: string
    messages: string[]
    smtpRecipients: string[]
  }>,
): Promise<{ identityId: string; message: string; previousMessage: string }> {
  const target = new URL(process.env.DATABASE_URL || "postgres://invalid/invalid")
  assert.ok(process.env.CI === "true" && process.env.NODE_ENV === "test" &&
    process.env.PG_MFA_TEST_SENTINEL === "mfa-pg16-disposable-ci-v1" &&
    target.hostname === "127.0.0.1" && target.port === "5432" && target.username === "mfa_test" &&
    target.password === "ci-disposable-only-not-a-real-secret" &&
    /^\/mfa_cli_ci_[a-f0-9]{16}$/.test(target.pathname) &&
    process.env.PG_MFA_NATIVE_TEST_DATABASE === target.pathname.slice(1),
  "REFUSED: exact disposable registration CI database required")

  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)
  const count = async (table: string) => Number((await pg(table).count("*").first())!.count)
  const before = {
    identities: await count("auth_identity"),
    customers: await count("customer"),
    people: await count("da_person"),
    mappings: await count("da_actor_mapping"),
    loginBindings: await count("da_login_binding"),
    verifiedBindings: await count("da_verified_actor_binding"),
    organizations: await count("da_organization"),
    memberships: await count("da_organization_membership"),
    staffGrants: await count("da_platform_staff_grant"),
    audits: await count("da_audit_event"),
    outbox: await count("da_security_outbox"),
    sessions: await count("da_browser_session"),
    verifications: await count("auth_verification"),
  }
  const messageStart = input.messages.length
  const recipientStart = input.smtpRecipients.length
  const previousPublicOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
  const mfaFlagNames = [
    "DOGRUADRES_MFA_SETTINGS_ENABLED",
    "DOGRUADRES_MFA_ENROLLMENT_ENABLED",
    "DOGRUADRES_MFA_RUNTIME_ENABLED",
  ] as const
  const previousMfaFlags = new Map(mfaFlagNames.map(name => [name, process.env[name]]))

  const app = express()
  const server = createServer(app)
  let shutdown: (() => Promise<void>) | undefined
  try {
    const storefrontPort = await getFreePort()
    const storefrontOrigin = "http://127.0.0.1:" + storefrontPort
    app.use((req: any, _res, next) => {
      req.scope = container.createScope()
      req.requestId = "synthetic-personal-registration"
      next()
    })
    shutdown = (await expressLoader({ app, container })).shutdown
    const config = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
    config.projectConfig.http.authCors =
      [config.projectConfig.http.authCors, storefrontOrigin].filter(Boolean).join(",")
    try {
      const { configManager } = nodeRequire(nodeRequire.resolve("@medusajs/framework/config", {
        paths: [nodeRequire.resolve("@medusajs/framework/package.json")],
      }))
      if (configManager?.config?.projectConfig?.http) {
        configManager.config.projectConfig.http.authCors = config.projectConfig.http.authCors
      }
    } catch {
      // Medusa config-manager internals are optional; request-local config above remains authoritative.
    }
    const plugins = await getResolvedPlugins(process.cwd(), config, true)
    const sourceDir = [
      join(dirname(medusaPackageJson), "dist/api"),
      ...plugins.map(plugin => join(plugin.resolve, "api")),
    ]
    assert.ok(sourceDir.includes(join(process.cwd(), "src/api")),
      "Project API middleware must be part of native route discovery")
    await new ApiLoader({
      app,
      sourceDir,
      container,
      baseRestrictedFields: config.projectConfig.http.restrictedFields?.store,
      storeRelationsLimit: config.projectConfig.http.storeRelationsLimit,
    }).load()
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", resolve)
    })
    const address = server.address()
    assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1",
      "Registration API must bind only to task-owned loopback")
    const origin = "http://127.0.0.1:" + address.port
    process.env.DOGRUADRES_PUBLIC_ORIGIN = origin

    // This harness verifies mailbox ownership independently of MFA. The
    // disposable DB's immutable latch must remain off; no production policy
    // flag or persisted state is changed to manufacture a test pass.
    const policy = await pg("da_session_policy").where({ id: "current" }).first()
    assert.ok(!policy || String(policy.mfa_activated) !== "true",
      "Registration acceptance requires the isolated MFA activation latch to be off")
    for (const name of mfaFlagNames) delete process.env[name]

    const response = await fetch(origin + "/personal/register", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "SMTP",
        last_name: "Acceptance",
        email: input.email,
        password: input.password,
        mobile_phone: input.mobilePhone,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(response.status, 201, "Real native /personal/register route must commit the account")
    const body = await response.json() as Record<string, unknown>
    assert.deepEqual(body, { registered: true, next_step: "email_verification" },
      "New registration must report pending mailbox verification, never verified")
    assert.ok(!response.headers.has("set-cookie"), "Registration must not create a browser session")
    assert.ok(!JSON.stringify(body).includes(input.password), "Registration response must not echo credentials")
    assert.equal(await count("da_person"), before.people,
      "Initial unverified registration response must not create a canonical Person")
    assert.equal(await count("da_security_outbox"), before.outbox,
      "Initial unverified registration response must not emit Person security outbox")
    assert.equal(await count("da_audit_event"), before.audits,
      "Initial unverified registration response must not emit a Person audit")
    assert.equal(await count("da_browser_session"), before.sessions,
      "Initial unverified registration response must not persist a browser session")

    const waitFor = async (check: () => Promise<boolean>, message: string) => {
      const end = Date.now() + 15000
      while (Date.now() < end) {
        if (await check()) return
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      throw Error(message)
    }
    await waitFor(async () =>
      input.messages.length === messageStart + 1 &&
      (await pg("notification").where({ to: input.email, status: "success" })).length === 1,
    "The real registration workflow did not dispatch exactly one verification notification")
    const previousMessage = input.messages[messageStart]
    assert.ok(previousMessage.includes(input.email) &&
      previousMessage.includes("/auth/verify-email?token=") &&
      previousMessage.includes("tek kullanımlıktır"),
    "Initial registration SMTP message must contain its native single-use verification link")
    const firstLink = previousMessage.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
    assert.ok(firstLink, "Initial registration e-mail must contain a parseable verification link")
    const firstToken = decodeURIComponent(firstLink[1])
    const firstTokenHash = createHash("sha256").update(firstToken).digest("hex")
    assert.equal(input.smtpRecipients.length, recipientStart + 1)
    assert.equal(input.smtpRecipients[recipientStart], "<" + input.email + ">")

    const customer = await pg("customer").where({ email: input.email }).whereNull("deleted_at").first()
    assert.ok(customer?.id, "Registration must create one native Customer")
    const identities = await pg("auth_identity as a")
      .join("provider_identity as p", "p.auth_identity_id", "a.id")
      .where({ "p.provider": "emailpass", "p.entity_id": input.email })
      .whereNull("a.deleted_at")
      .select("a.id")
    assert.equal(identities.length, 1, "Registration must resolve exactly one native AuthIdentity")
    const identityId = String(identities[0].id)
    const provider = await pg("provider_identity")
      .where({ auth_identity_id: identityId, provider: "emailpass" }).first()
    assert.equal(provider?.entity_id, input.email, "Provider identity must bind the same email")
    const verificationRows = await pg("auth_verification")
      .where({ auth_identity_id: identityId, entity_type: "email", entity_id: input.email })
      .whereNull("deleted_at")
    assert.equal(verificationRows.length, 1, "Exactly one pending native AuthVerification must exist")
    const firstPending = verificationRows[0]
    assert.ok(!firstPending.verified_at &&
      firstPending.provider_metadata?.token_hash === firstTokenHash &&
      /^[a-f0-9]{64}$/i.test(firstPending.provider_metadata?.token_hash ?? ""),
    "Native provider must store only the first pending token hash")
    assert.ok(!JSON.stringify(firstPending).includes(firstToken),
      "Native AuthVerification row must not persist the first delivery bearer")

    const resend = await fetch(origin + "/personal/register", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: "SMTP", last_name: "Acceptance", email: input.email,
        password: input.password, mobile_phone: input.mobilePhone,
      }),
      redirect: "error", signal: AbortSignal.timeout(20000),
    })
    assert.equal(resend.status, 200, "Same-credential retry must request a replacement verification email")
    assert.deepEqual(await resend.json(), { registered: true, next_step: "email_verification" })
    assert.ok(!resend.headers.has("set-cookie"), "Resend must not mint a Personal session")
    await waitFor(async () =>
      input.messages.length === messageStart + 2 &&
      (await pg("notification").where({ to: input.email, status: "success" })).length === 2,
    "Pending registration retry did not deliver a replacement verification email")
    const message = input.messages[messageStart + 1]
    const newLink = message.match(/https:\/\/shop\.example\.invalid\/auth\/verify-email\?token=([^\s"<>]+)/)
    assert.ok(newLink && message.includes(input.email),
      "Replacement verification email must target the same recipient")
    const newToken = decodeURIComponent(newLink[1])
    const newTokenHash = createHash("sha256").update(newToken).digest("hex")
    assert.notEqual(newTokenHash, firstTokenHash,
      "Resend must rotate the verification token, not reissue the old bearer")
    const refreshedRows = await pg("auth_verification")
      .where({ auth_identity_id: identityId, entity_type: "email", entity_id: input.email })
      .whereNull("deleted_at")
    assert.equal(refreshedRows.length, 1, "Resend must update one native AuthVerification row, not create another")
    const initial = refreshedRows[0]
    assert.equal(initial.id, firstPending.id, "Resend must preserve the same verification row")
    assert.ok(!initial.verified_at && initial.provider_metadata?.token_hash === newTokenHash,
      "Only the replacement token hash may remain pending")
    assert.ok(!JSON.stringify(initial).includes(newToken) && !JSON.stringify(initial).includes(firstToken),
      "Native verification storage must persist hashes only")
    assert.equal(Number((await pg("auth_verification")
      .whereRaw("provider_metadata->>'token_hash' = ?", [firstTokenHash]).count("*").first())!.count), 0,
    "Original e-mail link must no longer resolve to an AuthVerification")
    assert.equal(input.smtpRecipients.length, recipientStart + 2)
    assert.deepEqual(input.smtpRecipients.slice(recipientStart),
      ["<" + input.email + ">", "<" + input.email + ">"])
    assert.equal(await count("auth_identity"), before.identities + 1)
    assert.equal(await count("customer"), before.customers + 1)
    assert.equal(await count("da_person"), before.people,
      "Unverified registration must not create a canonical Person")
    assert.equal(await count("da_actor_mapping"), before.mappings,
      "Unverified registration must not create an actor mapping")
    assert.equal(await count("da_login_binding"), before.loginBindings,
      "Unverified registration must not create a login binding")
    assert.equal(await count("da_verified_actor_binding"), before.verifiedBindings,
      "Unverified registration must not create a verified actor binding")
    assert.equal(await count("auth_verification"), before.verifications + 1)
    assert.equal(await count("da_audit_event"), before.audits,
      "Unverified registration must not emit person.registered audit")
    assert.equal(await count("da_security_outbox"), before.outbox,
      "Unverified registration must not emit Person registration outbox")
    assert.equal(await count("da_browser_session"), before.sessions,
      "Unverified registration must not create a Personal session")
    process.stdout.write("PASS verification registration resend: same-credential retry rotates one native AuthVerification token, invalidates the previous link and sends one replacement; no Person, bindings, audit, security outbox or session before mailbox proof\\n")

    assert.equal(await count("da_organization"), before.organizations,
      "Personal registration must not create an Organization")
    assert.equal(await count("da_organization_membership"), before.memberships,
      "Personal registration must not create Organization membership")
    assert.equal(await count("da_platform_staff_grant"), before.staffGrants,
      "Personal registration must not create platform authority")

    const unverifiedLogin = await fetch(origin + "/personal/session", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: input.email, password: input.password }),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(unverifiedLogin.status, 403,
      "Password-only authentication must not open a Personal session before native mailbox ownership")
    assert.ok(!unverifiedLogin.headers.has("set-cookie"),
      "Unverified native Customer must not receive a Personal session cookie")
    assert.equal(await count("da_browser_session"), before.sessions,
      "Rejected pre-verification login must not persist a browser session")
    process.stdout.write("PASS verification registration resend: same-credential retry rotates one native AuthVerification token, invalidates the previous link and sends one replacement; no Person, bindings, audit, security outbox or session before mailbox proof\\n")
    process.stdout.write("PASS verification registration: real HTTP -> native Customer/AuthIdentity -> SMTP pending AuthVerification; no Person/bindings/audit/session before mailbox proof\\n")
    return { identityId, message, previousMessage }
  } finally {
    if (previousPublicOrigin === undefined) delete process.env.DOGRUADRES_PUBLIC_ORIGIN
    else process.env.DOGRUADRES_PUBLIC_ORIGIN = previousPublicOrigin
    for (const [name, value] of previousMfaFlags) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    server.closeAllConnections()
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    await shutdown?.()
  }
}
