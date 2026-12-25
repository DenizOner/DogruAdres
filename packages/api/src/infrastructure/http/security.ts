import type { MedusaRequest, MedusaResponse, MedusaNextFunction } from "@medusajs/framework/http"
import { timingSafeEqual } from "node:crypto"
import { digest } from "../../modules/dogruadres-access/sessions/identity-session"
import { isStrongPassword } from "./password-policy"
import { VISITOR_RATE_HEADER, verifyVisitorRateSource } from "./visitor-rate-source"
import Access from "../../modules/dogruadres-access/service"

export const enabled = () => process.env.DOGRUADRES_IDENTITY_ENABLED === "true"

type ResponseSecurityRequest = {
  app?: { disable?: (setting: string) => unknown; set?: (setting: string, value: unknown) => unknown }
}
type ResponseSecurityResponse = {
  app?: { disable?: (setting: string) => unknown; set?: (setting: string, value: unknown) => unknown }
  setHeader?: (name: string, value: string) => unknown
  removeHeader?: (name: string) => unknown
}

/**
 * Suppress framework fingerprinting and MIME sniffing on every API response.
 * Express can add X-Powered-By late, while serializing the body. Turn off the
 * app setting and guard the response setter so later framework code cannot
 * re-introduce the header.
 */
export function applyApiResponseSecurityHeaders(req: ResponseSecurityRequest, res: ResponseSecurityResponse): void {
  const app = res.app ?? req.app
  app?.disable?.("x-powered-by")
  app?.set?.("x-powered-by", false)
  res.removeHeader?.("X-Powered-By")
  const originalSetHeader = res.setHeader
  if (typeof originalSetHeader === "function") {
    const setHeader = originalSetHeader.bind(res)
    res.setHeader = ((name: string, value: string) => {
      if (name.toLowerCase() === "x-powered-by") return res
      return setHeader(name, value)
    }) as NonNullable<ResponseSecurityResponse["setHeader"]>
    res.setHeader("X-Content-Type-Options", "nosniff")
  }
}
export const secureCookies = () => process.env.NODE_ENV==='production'||process.env.DOGRUADRES_PUBLIC_ORIGIN?.startsWith('https://')===true
export const access = (req: MedusaRequest): Access => req.scope.resolve("dogruadresAccess")

/** Fail closed on a forged front-door proof; do not trust arbitrary proxy headers.
 * Private/direct requests share their physical socket address quota.
 * A normal public request carries the signed, non-reversible TLS source.
 */
export function visitorRateAddress(req: MedusaRequest): string | null {
  const header=req.headers[VISITOR_RATE_HEADER]
  const remote=req.socket.remoteAddress??"unknown"
  if(header!==undefined){
    if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(remote))return null
    const source=verifyVisitorRateSource(
      header,process.env.COOKIE_SECRET??"",req.method,req.path)
    return source?"frontdoor:"+source:null
  }
  return "private-direct:"+digest(remote)
}
export function sessionToken(req: MedusaRequest): string {
  const entries = (req.headers.cookie ?? "").split(";").map(s=>s.trim()).filter(s=>s.startsWith("da_session="))
  return entries.length === 1 ? entries[0].slice("da_session=".length) : ""
}
export function trustedOrigin(req: MedusaRequest): boolean {
  const expected = process.env.DOGRUADRES_PUBLIC_ORIGIN
  if (!expected || req.headers.origin !== expected) return false
  try {
    const u = new URL(expected)
    return u.protocol === "https:" || (process.env.NODE_ENV !== "production" &&
      u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
  } catch { return false }
}
export async function csrf(req: MedusaRequest): Promise<boolean> {
  if (!trustedOrigin(req)) return false
  const header = req.headers["x-csrf-token"]
  if (typeof header !== "string" || header.length !== 43) return false
  const s = await access(req).personalSession(sessionToken(req))
  if (!s) return false
  return timingSafeEqual(Buffer.from(digest(header)),Buffer.from(s.csrf_hash))
}

/**
 * Only purpose-limited setup and already-authorized full sessions can submit
 * enrollment, using the same exact-origin CSRF requirements.
 */
export async function csrfEnrollment(req:MedusaRequest):Promise<boolean>{
  if(!trustedOrigin(req))return false
  const header=req.headers["x-csrf-token"]
  if(typeof header!=="string"||header.length!==43)return false
  const session=await access(req).personalEnrollmentSession(sessionToken(req))
  if(!session)return false
  return timingSafeEqual(Buffer.from(digest(header)),Buffer.from(session.csrf_hash))
}

/** Explicit native ingress. Only public locale bootstrap/auth remain available; unsupported
 * native actor delegation is CLOSED until a verified credential-binding adapter
 * is implemented. This is NOT a claim of full D9/machine compatibility.
 */
/** #482: legacy /personal/* company routes moved to /organization/* (and
 * /personal/platform/* to /platform/*). Their API stubs answer 410 Gone and
 * export all five methods, so native ingress relays exactly those roots. */
const LEGACY_GONE_PATHS = new Set([
  "/personal/vehicles", "/personal/memberships", "/personal/invitations",
  "/personal/audit-timeline", "/personal/notifications", "/personal/catalog",
  "/personal/buyer-context", "/personal/buyer-permissions",
  "/personal/order-groups", "/personal/return-requests", "/personal/stores",
  "/personal/store-applications", "/personal/store-buyer-blocks",
  "/personal/store-draft-permissions", "/personal/store-follows",
  "/personal/store-member-connections", "/personal/store-owner-closing",
  "/personal/store-owner-pause", "/personal/store-platform-closing",
  "/personal/store-platform-closing-email-visit",
  "/personal/store-platform-closing-final-review",
  "/personal/store-price-groups", "/personal/store-product-permissions",
  "/personal/store-rename-requests", "/personal/platform",
])

export async function nativeIngress(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  // Apply before any path/authorization early return so both success and
  // denial responses receive the same transport-level safety headers.
  applyApiResponseSecurityHeaders(req, res)
  // Disabling the personal UI must NEVER reopen the legacy Bearer bypass.
  let path:string
  try { path=decodeURIComponent(req.originalUrl.split("?")[0]).replace(/\/{2,}/g,"/").replace(/\/$/,"").toLowerCase() }
  catch { return res.status(400).json({message:"Invalid path"}) }
  // Canonical password policy gate (DA-FOUNDATION-COMPLETE-02 §2.1): every
  // password-setting native reset completion (`/update`) must satisfy the
  // same server-side policy as registration before the native reset token
  // is consumed. The gate runs on the SAME normalized path the allowlist
  // below uses, so trailing-slash / double-slash / encoded variants of
  // the route cannot skip it. Direct API callers cannot bypass it.
  // The parsed body is judged raw (never trimmed); the value itself is
  // never logged or echoed.
  if (req.method === "POST" && /^\/auth\/(user|member|customer)\/emailpass\/update$/.test(path)) {
    const candidate = (req.body as { password?: unknown } | undefined)?.password
    if (typeof candidate !== "string" || !isStrongPassword(candidate)) {
      return res.status(400).json({message:"Invalid password"})
    }
  }
  const authorization=req.headers.authorization??""
  const nativeSession = "session" in req && !!(req.session as {auth_context?:unknown}|undefined)?.auth_context
  const anonymous = !authorization && !nativeSession && !("auth_context" in req && req.auth_context)
  // In DoğruAdres single ingress (#217, #252, #255), direct anonymous HTTP auth
  // for legacy 'user' (admin) and 'member' (seller) actors is closed.
  // Interactive sessions MUST authenticate via /personal/session.
  const publicAuth = /^\/auth\/customer\/emailpass(?:\/callback)?$/
  // #217 closed AI4B: a publishable key or native Customer token is not a
  // verified Buyer Organization. Keep only region bootstrap for login locale.
  // All native catalog, Store, Offer, search and checkout routes stay closed
  // until a server-owned Organization-scoped reader is accepted.
  // Mercur 2.4.0 still can capture payment in processPaymentWorkflow BEFORE the
  // split-cart validate hook runs. No configured provider currently proves an
  // authorization -> accepted order -> capture sequence, so callbacks fail
  // closed until that provider-specific sequence is implemented and accepted.
  if (req.method === "POST" && /^\/hooks\/payment\/[^/]+$/.test(path)) {
    return res.status(403).json({message:"Payment callback is not enabled"})
  }
  // Keep the personal appearance route as a separately testable exact-path gate.
  if (path==="/personal/appearance" && ["GET","POST"].includes(req.method)) return next()
  if ((path==="/personal" && req.method==="GET") ||
      (path==="/personal/session" && ["GET","POST","DELETE"].includes(req.method)) ||
      (path==="/personal/lock" && ["GET","POST","PUT","DELETE"].includes(req.method)) ||
      (path==="/personal/challenge" && req.method==="POST") ||
      (anonymous && path==="/personal/register" && req.method==="POST") ||
       (path==="/personal/profile" && ["GET","POST"].includes(req.method)) ||
       (path==="/personal/jobs" && req.method==="GET") ||
       (path==="/personal/job-profile" && ["GET","POST"].includes(req.method)) ||
       (/^\/personal\/jobs\/dajob_[A-Za-z0-9_-]{1,80}$/.test(path) && ["GET","POST"].includes(req.method)) ||
       (path==="/personal/account-deletion" && ["GET","POST"].includes(req.method)) ||
       (path==="/personal/email-change" && req.method==="POST") ||
       (path==="/personal/exceptional-recovery" && req.method==="POST") ||
      (path==="/personal/notification-preferences" && ["GET","POST"].includes(req.method)) ||
      (path==="/personal/organizations" && req.method==="GET") ||
      (path==="/personal/organization-applications" && ["GET","POST"].includes(req.method)) ||
      (path==="/personal/contexts" && req.method==="GET") ||
      (path==="/personal/launcher" && ["GET","POST"].includes(req.method)) ||
       (path==="/personal/links" && ["GET","POST"].includes(req.method)) ||
       (anonymous && LEGACY_GONE_PATHS.has(path) && ["GET","POST","PUT","PATCH","DELETE"].includes(req.method)) ||
      (path==="/organization/product-drafts" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization" && req.method==="GET") ||
       (/^\/organization\/(?!(?:store-[a-z0-9-]+|memberships|invitations|vehicles|quotes|profile|launcher|audit-timeline|notifications|catalog|contacts|inventory|buyer-context|buyer-permissions|order-groups|return-requests|product-drafts|stores|permission-groups|owner-removals|hr|jobs)$)(?:[a-z0-9][a-z0-9-]{1,58}[a-z0-9]|daorg_[A-Za-z0-9_-]{1,80})$/.test(path) && req.method==="GET") ||
      (path==="/organization/vehicles" && ["GET","POST","PATCH","DELETE"].includes(req.method)) ||
      (path==="/organization/vehicles/contacts" && ["GET","POST","DELETE"].includes(req.method)) ||
      (path==="/organization/vehicles/orders" && ["GET","POST","DELETE"].includes(req.method)) ||
      (path==="/organization/quotes" && ["GET","POST","PATCH","DELETE"].includes(req.method)) ||
      (path==="/organization/quotes/export" && req.method==="GET") ||
      (path==="/organization/profile" && ["GET","PATCH"].includes(req.method)) ||
       (path==="/organization/memberships" && ["GET","POST"].includes(req.method)) ||
       (path==="/organization/permission-groups" && ["GET","POST"].includes(req.method)) ||
       (path==="/organization/owner-removals" && ["GET","POST"].includes(req.method)) ||
       (path==="/organization/hr" && ["GET","POST"].includes(req.method)) ||
       (path==="/organization/jobs" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/invitations" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/launcher" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/audit-timeline" && req.method==="GET") ||
      (path==="/organization/notifications" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-applications" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-follows" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-buyer-blocks" && req.method==="POST") ||
      (path==="/organization/store-draft-permissions" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-owner-pause" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-owner-closing" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-platform-closing" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-platform-closing-email-visit" && req.method==="POST") ||
      (path==="/organization/store-platform-closing-final-review" && req.method==="POST") ||
      (path==="/organization/store-rename-requests" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-member-connections" && req.method==="POST") ||
      (path==="/organization/store-price-groups" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/store-product-permissions" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/stores" && req.method==="GET") ||
      (path==="/organization/catalog" && req.method==="GET") ||
      (path==="/organization/catalog/canonical" && req.method==="GET") ||
(path==="/organization/contacts" && ["GET","POST"].includes(req.method)) ||
(path==="/organization/contacts/candidates" && req.method==="GET") ||
(path==="/organization/contacts/merge" && ["GET","POST"].includes(req.method)) ||
(path==="/organization/contacts/import" && req.method==="POST") ||
(/^\/organization\/contacts\/dacnt_[A-Za-z0-9_-]{1,80}\/detail$/.test(path) && req.method==="GET") ||
(/^\/organization\/contacts\/dacnt_[A-Za-z0-9_-]{1,80}$/.test(path) && ["GET","POST","DELETE"].includes(req.method)) ||
      (path==="/organization/inventory" && ["GET","POST"].includes(req.method)) ||
      (/^\/organization\/inventory\/daii_[A-Za-z0-9_-]{1,80}\/(adjust|transfer-to-offer)$/.test(path) && req.method==="POST") ||
      (path==="/organization/buyer-context" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/buyer-permissions" && ["GET","POST"].includes(req.method)) ||
      (path==="/organization/order-groups" && req.method==="GET") ||
      (path==="/organization/return-requests" && req.method==="GET") ||
      (path==="/platform" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/session-policy" && ["GET","POST"].includes(req.method)) ||
       (path==="/platform/smtp" && ["GET","POST"].includes(req.method)) ||
       (path==="/platform/staff-grants" && ["GET","POST"].includes(req.method)) ||
       (path==="/platform/jobs" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/launcher" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/stores" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/store-renames" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/store-name-transfers" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/store-closings" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/store-closing-reviews" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/store-closing-email-readiness" && req.method==="GET") ||
      (path==="/platform/store-application-policy" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/organization-applications" && ["GET","POST"].includes(req.method)) ||
      (path==="/platform/catalog-merges" && ["GET","POST"].includes(req.method)) ||
      (/^\/platform\/catalog-merges\/dacpm_[A-Za-z0-9_-]{1,80}\/unmerge$/.test(path) && req.method==="POST") ||
      (path==="/personal/mfa" && ["GET","POST"].includes(req.method)) ||
      (path==="/personal/mfa/enroll" && ["GET","POST"].includes(req.method)) ||
      (path==="/personal/mfa/manage" && req.method==="POST") ||
      ((path==="/health" || path==="/cloud/auth") && req.method==="GET") ||
      // MİMARİ NOT (DA-ARCH-INGRESS-001 - Issue #217, #252, #482, #255):
      // DoğruAdres mimarisinde bağımsız Admin (/dashboard) veya Satıcı (/seller) giriş kapıları
      // kaldırılmıştır. Bu rotaların GET isteklerine yalnız 'apps/admin' ve 'apps/vendor' içindeki
      // bilgilendirme ve '/personal' tek giriş kapısına yönlendirme ekranını sunabilmeleri için
      // anonim GET izni verilir. Tüm gerçek operasyonlar tek girişli Kişisel Çalışma Alanı (/personal),
      // Şirket Çalışma Alanı (/organization) ve Platform Operatörü (/platform) üzerinden yürütülür.
      (anonymous && /^\/(?:dashboard|seller)(?:\/.*)?$/.test(path) && req.method==="GET") ||
       (anonymous && publicAuth.test(path) && ["GET","POST"].includes(req.method)) ||
       // KM-11 (#780): canonical recovery initiation for every native
       // primary a Person may hold (customer/user/member). The native
       // Auth workflow binds the reset token to that identity; the
       // subscriber emails it only to the identity's own address. Reset
       // grants no membership/actor authority by itself.
       (anonymous && /^\/auth\/(customer|user|member)\/emailpass\/reset-password$/.test(path) && req.method==="POST") ||
      (anonymous && /^\/auth\/customer\/providers$/.test(path) && req.method==="GET") ||
      // Confirm accepts an anonymous single-use verification code. Request does NOT.
      (anonymous && path==="/auth/verification/confirm" && req.method==="POST") ||
      (anonymous && path==="/auth/verify-email" && ["GET","POST"].includes(req.method)) ||
      // Medusa validateToken verifies signature, purpose=reset and atomically
      // consumes the persisted jti. A session JWT cannot pass that middleware.
      (!nativeSession && /^\/auth\/(user|member|customer)\/emailpass\/update$/.test(path) && req.method==="POST") ||
      (path==="/store/regions" && req.method==="GET")) return next()
  // A machine key is still authenticated by the native framework. No staff or
  // Organization authority is inferred from it. Only this read-only operation.
  if (path === "/admin/api-keys" && req.method === "GET" && /^Basic /i.test(req.headers.authorization ?? "")) {
    const auth="auth_context" in req?req.auth_context:null
    try {
      if(auth && typeof auth==="object" && "actor_type" in auth && auth.actor_type==="api-key" &&
        "actor_id" in auth && typeof auth.actor_id==="string" && await access(req).personalMachineGrant(auth.actor_id,req.method,path))return next()
    } catch { return res.status(503).json({message:"Service unavailable"}) }
    return res.status(403).json({message:"Machine scope denied"})
  }
  if ((["/admin/users/me","/vendor/members/me","/store/customers/me"].includes(path) && req.method==="GET" ||
       ["/auth/token/refresh","/auth/verification/request","/auth/verification/confirm"].includes(path) && req.method==="POST") && /^Bearer /i.test(authorization)) {
    try {
      const session=await access(req).personalNativeCredential(digest(authorization.slice(7)))
      if(session)return next() // Native framework still verifies JWT and actor type.
    } catch { return res.status(503).json({message:"Service unavailable"}) }
  }
  // Unknown plugin namespaces are closed too. Static dashboards/assets are
  // served by their existing loaders outside this API route middleware; no
  // wildcard namespace or OPTIONS exception can authorize a future handler.
  return res.status(401).json({message:"Personal session ingress required"})
}
