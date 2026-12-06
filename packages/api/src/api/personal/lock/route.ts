import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IAuthModuleService } from "@medusajs/framework/types"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, secureCookies, sessionToken, trustedOrigin, visitorRateAddress } from "../../../infrastructure/http/security"
import { digest, mfaRuntimeEnforced } from "../../../modules/dogruadres-access/sessions/identity-session"
import { bindServerActor } from "../../../infrastructure/http/server-actor"

const unlockSchema = z.object({ password: z.string().min(1).max(1024) }).strict()

async function resolveEmailForAuthIdentity(req: MedusaRequest, authIdentityId: string): Promise<string | null> {
  const auth: IAuthModuleService = req.scope.resolve("auth")
  const identities = await auth.listAuthIdentities({ id: [authIdentityId] }, { relations: ["provider_identities"] })
  const emailpass = identities[0]?.provider_identities?.find((p) => p.provider === "emailpass")
  return typeof emailpass?.entity_id === "string" && emailpass.entity_id ? emailpass.entity_id : null
}

export const AUTHENTICATE = false

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const token = sessionToken(req)
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(401).json({ message: "Access denied" })
  let state
  try { state = await access(req).personalLockState(token) }
  catch { return res.status(503).json({ message: "Service unavailable" }) }
  if (!state) return res.status(401).json({ message: "Access denied" })
  let email: string | null = null
  try { email = await resolveEmailForAuthIdentity(req, state.auth_identity_id) }
  catch { return res.status(503).json({ message: "Service unavailable" }) }
  if (!email) return res.status(401).json({ message: "Access denied" })
  return res.json({
    locked: state.status === "locked",
    display_name: state.display_name,
    email,
    mfa_required_on_unlock: state.mfa_expired,
  })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!trustedOrigin(req)) return res.status(403).json({ message: "Access denied" })
  const token = sessionToken(req)
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(401).json({ message: "Access denied" })
  let activated: boolean
  try { activated = await access(req).personalMfaRuntimeActivation() }
  catch { return res.status(503).json({ message: "Authentication temporarily unavailable" }) }
  if (activated !== mfaRuntimeEnforced()) {
    return res.status(503).json({ message: "Authentication temporarily unavailable" })
  }
  const parsed = unlockSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  let state
  try { state = await access(req).personalLockState(token) }
  catch { return res.status(503).json({ message: "Service unavailable" }) }
  if (!state) return res.status(401).json({ message: "Access denied" })
  let email: string | null = null
  try { email = await resolveEmailForAuthIdentity(req, state.auth_identity_id) }
  catch { return res.status(503).json({ message: "Service unavailable" }) }
  if (!email) return res.status(401).json({ message: "Access denied" })
  const source = visitorRateAddress(req)
  if (!source) return res.status(403).json({ message: "Access denied" })
  try {
    if (!await access(req).personalLoginAttempt(digest(email.toLowerCase()), source)) {
      return res.status(429).json({ message: "Try again later" })
    }
  } catch { return res.status(503).json({ message: "Service unavailable" }) }
  const auth: IAuthModuleService = req.scope.resolve("auth")
  const result = await auth.authenticate("emailpass", {
    body: { email, password: parsed.data.password },
    headers: {},
    query: {},
    url: req.url,
    protocol: req.protocol,
  })
  if (!result.success || !result.authIdentity || result.authIdentity.id !== state.auth_identity_id) {
    return res.status(401).json({ message: "Access denied" })
  }
  const validation = await auth.validateAuthIdentity(result.authIdentity.id, "emailpass", {})
  if (!validation.authIdentity) return res.status(401).json({ message: "Additional verification required" })
  if (state.mfa_expired && validation.mfaChallenge) {
    const pending = await access(req).pendingPersonalChallenge(result.authIdentity.id, validation.mfaChallenge.id)
    res.cookie("da_challenge", pending.token, {
      httpOnly: true,
      secure: secureCookies(),
      sameSite: "strict",
      path: "/personal",
      maxAge: 300000,
    })
    return res.status(202).json({ challenge_required: true, csrf_token: pending.csrf })
  }
  if (state.mfa_expired) {
    return res.status(401).json({ message: "Session expired; please sign in again", reauth_required: true })
  }
  let unlocked
  try { unlocked = await access(req).unlockPersonalSession(token, result.authIdentity.id) }
  catch { return res.status(401).json({ message: "Access denied" }) }
  try {
    if (!await bindServerActor(req, token)) throw new Error("Session unavailable")
  } catch {
    return res.status(503).json({ message: "Service unavailable" })
  }
  return res.json({ unlocked: true, csrf_token: unlocked.csrf })
}

export const PUT = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const token = sessionToken(req)
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(403).json({ message: "Access denied" })
  let authorized = false
  try { authorized = await csrf(req) } catch { return res.status(503).json({ message: "Service unavailable" }) }
  if (!authorized) return res.status(403).json({ message: "Access denied" })
  try {
    const locked = await access(req).lockPersonalSessionIdle(token)
    if (!locked) return res.status(401).json({ message: "Access denied" })
    return res.json({ success: true })
  } catch {
    return res.status(503).json({ message: "Service unavailable" })
  }
}

export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!trustedOrigin(req)) return res.status(403).json({ message: "Access denied" })
  const token = sessionToken(req)
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    try { await access(req).closePersonalSession(token, false) }
    catch { return res.status(503).json({ message: "Service unavailable" }) }
  }
  res.clearCookie("da_session", { httpOnly: true, secure: secureCookies(), sameSite: "strict", path: "/" })
  return res.json({ success: true })
}
