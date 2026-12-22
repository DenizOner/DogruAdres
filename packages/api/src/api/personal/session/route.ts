import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IAuthModuleService } from "@medusajs/framework/types"
import { access, csrf, csrfEnrollment, enabled, sessionToken, trustedOrigin, secureCookies, visitorRateAddress } from "../../../infrastructure/http/security"
import { csrfToken, digest, mfaRuntimeEnforced, IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { readNativeMfaSummary } from "../../../modules/dogruadres-access/mfa/native-mfa-summary"
import { z } from "@medusajs/framework/zod"
import { bindServerActor } from "../../../infrastructure/http/server-actor"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
const credentials = z.object({email:z.string().email().max(254),password:z.string().min(1).max(1024)}).strict()

export const AUTHENTICATE = false
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  const token=sessionToken(req)
  // An absent or malformed credential is an ordinary unauthenticated request,
  // not a database-level exception or an unexpected HTTP 500.
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))
    return res.status(401).json({message:"Access denied"})
  let s
  try{s=await access(req).personalSession(token)}
  catch{return res.status(503).json({message:"Service unavailable"})}
  if(!s)return res.status(401).json({message:"Access denied"})
  try{
    if(!await bindServerActor(req,token))
      return res.status(401).json({message:"Access denied"})
  }catch{return res.status(503).json({message:"Service unavailable"})}
  // Native email proof is distinct from password/MFA and real-world identity.
  let emailVerification: "verified" | "not_verified" | "unavailable" = "unavailable"
  try {
    emailVerification = await verifiedEmailForActorContext(req, {
      actor_type: s.actor_type, actor_id: s.actor_id,
      auth_identity_id: s.auth_identity_id, auth_provider: "emailpass",
      user_metadata: {},
    }) ? "verified" : "not_verified"
  } catch {
    // Never assert verification or expose provider details on a failed read.
  }
  return res.json({
    person_id:s.person_id,
    csrf_token:csrfToken(token),
    email_verification:emailVerification,
    idle_timeout_seconds:s.idle_timeout_seconds
  })
}
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  if (!enabled()) return res.status(503).json({message:"Unavailable"})
  if (!trustedOrigin(req)) return res.status(403).json({message:"Access denied"})
  // On first rollout, the immutable DB latch must be explicitly armed.
  // If environment flags and persisted activation disagree, deny password
  // login BEFORE issuing a legacy cookie or native actor binding.
  let activated:boolean
  try{activated=await access(req).personalMfaRuntimeActivation()}
  catch{return res.status(503).json({message:"Authentication temporarily unavailable"})}
  if(activated!==mfaRuntimeEnforced())
    return res.status(503).json({message:"Authentication temporarily unavailable"})
  const parsed = credentials.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({message:"Invalid input"})
  const body = parsed.data
  const source=visitorRateAddress(req)
  if(!source)return res.status(403).json({message:"Access denied"})
  try{
    if(!await access(req).personalLoginAttempt(digest(body.email.toLowerCase()),source))
      return res.status(429).json({message:"Try again later"})
  }catch{return res.status(503).json({message:"Service unavailable"})}
  const auth = (() => {
    try { return req.scope.resolve("auth") as IAuthModuleService }
    catch { return null }
  })()
  if (!auth) return res.status(503).json({message:"Authentication temporarily unavailable"})
  const result = await (async () => {
    try {
      return await auth.authenticate("emailpass",{body:{email:body.email,password:body.password},headers:{},query:{},url:req.url,protocol:req.protocol})
    } catch {
      // Native provider outages are transient infrastructure failures, not bad
      // credentials. Never surface the upstream exception or turn it into 500.
      return null
    }
  })()
  if (!result) return res.status(503).json({message:"Authentication temporarily unavailable"})
  const authIdentity = result.authIdentity
  if (!result.success || !authIdentity) return res.status(401).json({message:"Access denied"})
  const authIdentityId = authIdentity.id
  // Explicit server-verified binding is mandatory. No email-based Person creation.
  // MFA-gated identities are NOT promoted from primary password to strong auth.
  const validation = await (async () => {
    try { return await auth.validateAuthIdentity(authIdentityId,"emailpass",{}) }
    catch { return null }
  })()
  if (!validation) return res.status(503).json({message:"Authentication temporarily unavailable"})
  if (!validation.authIdentity) return res.status(401).json({message:"Additional verification required"})

  // A password proves control of the credential, not mailbox ownership.
  // Refuse to create a Person session until the native email proof is committed.
  const appMetadata=validation.authIdentity.app_metadata??{}
  const actorContext=typeof appMetadata.customer_id==="string"
    ? {actor_type:"customer" as const,actor_id:appMetadata.customer_id}
    : typeof appMetadata.member_id==="string"
      ? {actor_type:"member" as const,actor_id:appMetadata.member_id}
      : typeof appMetadata.user_id==="string"
        ? {actor_type:"user" as const,actor_id:appMetadata.user_id}
        : null
  if(!actorContext)return res.status(403).json({message:"Email verification required"})
  let verifiedEmail:string|null
  try{
    verifiedEmail=await verifiedEmailForActorContext(req,{
      actor_type:actorContext.actor_type,actor_id:actorContext.actor_id,
      auth_identity_id:authIdentityId,auth_provider:"emailpass",
      user_metadata:validation.authIdentity.user_metadata??{},
    })
  }catch{return res.status(503).json({message:"Email verification status unavailable"})}
  if(!verifiedEmail)return res.status(403).json({message:"Email verification required"})

  const mfaChallenge = validation.mfaChallenge
  if (mfaChallenge) {
    const pending = await (async () => {
      try { return await access(req).pendingPersonalChallenge(authIdentityId,mfaChallenge.id) }
      catch { return null }
    })()
    if (!pending) return res.status(503).json({message:"Authentication temporarily unavailable"})
    res.cookie("da_challenge",pending.token,{httpOnly:true,secure:secureCookies(),sameSite:"strict",path:"/personal",maxAge:300000})
    return res.status(202).json({challenge_required:true,csrf_token:pending.csrf})
  }
  let purpose:"legacy"|"mfa_enroll"|"full"="legacy"
  let expectedRevision:Readonly<{platform:number;person:number}>|undefined
  if(mfaRuntimeEnforced()){
    let native
    try{native=await readNativeMfaSummary(auth,authIdentityId)}
    catch{return res.status(503).json({message:"Native MFA state unavailable"})}
    // A pending or enabled native factor cannot be promoted without a
    // completed native challenge; recovery is a distinct, audited flow.
    if(native.state==="enabled")
      return res.status(401).json({message:"Additional verification required"})
    try{
      const decision=await access(req).personalLoginMfaDecision(authIdentityId,native.state)
      purpose=decision.purpose
      expectedRevision=decision.expectedRevision
    }catch(error){
      return error instanceof IdentityAccessDenied
        ? res.status(403).json({message:"Access denied"})
        : res.status(503).json({message:"Authentication temporarily unavailable"})
    }
  }
  const session = await (async () => {
    try { return await access(req).openPersonalSession(authIdentityId,purpose,expectedRevision) }
    catch { return null }
  })()
  if (!session) return res.status(503).json({message:"Authentication temporarily unavailable"})
  if(purpose!=="mfa_enroll"){
    try { if(!await bindServerActor(req,session.token))throw new Error("Session unavailable") }
    catch {
      // Do not return the newly minted credential even if compensation fails.
      try{await access(req).closePersonalSession(session.token,false)}catch{}
      return res.status(503).json({message:"Service unavailable"})
    }
  }
  // Never return a new full or setup-only cookie when retiring the prior
  // browser session failed. Rollback is best effort, not a cross-DB guarantee.
  const previous=sessionToken(req)
  if(previous && previous!==session.token){
    try{
      await access(req).closePersonalSession(previous,false)
    }catch{
      try{await access(req).closePersonalSession(session.token,false)}catch{}
      return res.status(503).json({message:"Service unavailable"})
    }
  }
  res.cookie("da_session",session.token,{httpOnly:true,secure:secureCookies(),sameSite:"strict",path:"/",maxAge:43200000})
  return purpose==="mfa_enroll"
    ? res.status(202).json({enrollment_required:true,csrf_token:session.csrf})
    : res.json({csrf_token:session.csrf})
}
export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  const token=sessionToken(req)
  if(!enabled() || !/^[A-Za-z0-9_-]{43}$/.test(token))
    return res.status(403).json({message:"Access denied"})
  let authorized=false
  try{authorized=await csrf(req) || await csrfEnrollment(req)}
  catch{return res.status(503).json({message:"Service unavailable"})}
  if(!authorized)return res.status(403).json({message:"Access denied"})
  if(req.query.all!==undefined && req.query.all!=="true")
    return res.status(400).json({message:"Invalid input"})
  if(Object.keys(req.query).some(k=>k!=="all"&&k!=="action") ||
    (req.query.action!==undefined && req.query.action!=="lock") ||
    (req.query.action==="lock" && req.query.all!==undefined))
    return res.status(400).json({message:"Invalid input"})
  if(req.query.action==="lock"){
    // A lock keeps the da_session cookie: the canonical lock screen needs
    // the still-valid locked session to unlock by password. Only a logout
    // or revoke clears it.
    let locked:boolean
    try{locked=await access(req).lockPersonalSession(token)}
    catch{return res.status(503).json({message:"Service unavailable"})}
    if(!locked)return res.status(401).json({message:"Access denied"})
    return res.json({success:true})
  }
  try{
    await access(req).closePersonalSession(token,req.query.all==="true")
  }
  catch{return res.status(503).json({message:"Service unavailable"})}
  res.clearCookie("da_session",{httpOnly:true,secure:secureCookies(),sameSite:"strict",path:"/"})
  return res.json({success:true})
}
