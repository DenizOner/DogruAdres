import { POST,GET,DELETE } from "../session/route"
import { access,enabled,sessionToken,trustedOrigin,secureCookies,csrf,csrfEnrollment,visitorRateAddress } from "../../../infrastructure/http/security"
import { bindServerActor } from "../../../infrastructure/http/server-actor"
import { readNativeMfaSummary } from "../../../modules/dogruadres-access/mfa/native-mfa-summary"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

jest.mock("../../../infrastructure/http/security",()=>({
  access:jest.fn(),enabled:jest.fn(),sessionToken:jest.fn(),trustedOrigin:jest.fn(),visitorRateAddress:jest.fn(()=>"private-direct:synthetic"),
  secureCookies:jest.fn(()=>true),csrf:jest.fn(),csrfEnrollment:jest.fn(),
}))
jest.mock("../../../infrastructure/http/server-actor",()=>({bindServerActor:jest.fn()}))
jest.mock("../../../modules/dogruadres-access/authorization/actor-email",()=>({verifiedEmailForActorContext:jest.fn()}))
jest.mock("../../../modules/dogruadres-access/mfa/native-mfa-summary",()=>({
  readNativeMfaSummary:jest.fn(),
}))

describe("M0 login MFA runtime policy (rollout-off unless four flags)",()=>{
  const identity={id:"auth_self",app_metadata:{user_id:"user_self"},user_metadata:{}}
  const service={
    personalLoginAttempt:jest.fn(),pendingPersonalChallenge:jest.fn(),
    personalMfaRuntimeActivation:jest.fn(),
    personalLoginMfaDecision:jest.fn(),openPersonalSession:jest.fn(),
    closePersonalSession:jest.fn(),personalSession:jest.fn(),
  }
  const auth={authenticate:jest.fn(),validateAuthIdentity:jest.fn(),listAuthMfa:jest.fn()}
  beforeEach(()=>{
    jest.resetAllMocks()
    ;(visitorRateAddress as jest.Mock).mockReturnValue("private-direct:synthetic")
    for(const name of ["DOGRUADRES_IDENTITY_ENABLED","DOGRUADRES_MFA_SETTINGS_ENABLED",
      "DOGRUADRES_MFA_ENROLLMENT_ENABLED","DOGRUADRES_MFA_RUNTIME_ENABLED"])
      process.env[name]="true"
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(trustedOrigin as jest.Mock).mockReturnValue(true)
    ;(secureCookies as jest.Mock).mockReturnValue(true)
    ;(access as jest.Mock).mockReturnValue(service)
    ;(sessionToken as jest.Mock).mockReturnValue("")
    ;(bindServerActor as jest.Mock).mockResolvedValue(true)
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue("self@example.invalid")
    service.personalSession.mockResolvedValue(null)
    service.personalLoginAttempt.mockResolvedValue(true)
    service.personalMfaRuntimeActivation.mockResolvedValue(true)
    service.pendingPersonalChallenge.mockResolvedValue({token:"T".repeat(43),csrf:"Z".repeat(43)})
    service.personalLoginMfaDecision.mockResolvedValue({
      purpose:"mfa_enroll",expectedRevision:{platform:0,person:0},
    })
    service.openPersonalSession.mockResolvedValue({token:"S".repeat(43),csrf:"C".repeat(43)})
    auth.authenticate.mockResolvedValue({success:true,authIdentity:identity})
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:identity,mfaChallenge:null})
    ;(readNativeMfaSummary as jest.Mock).mockResolvedValue({enabled:false,state:"not_enrolled"})
  })
  afterEach(()=>{
    for(const name of ["DOGRUADRES_IDENTITY_ENABLED","DOGRUADRES_MFA_SETTINGS_ENABLED",
      "DOGRUADRES_MFA_ENROLLMENT_ENABLED","DOGRUADRES_MFA_RUNTIME_ENABLED"])
      delete process.env[name]
  })
  const call=async(resolve:jest.Mock=jest.fn().mockReturnValue(auth))=>{
    const req:any={body:{email:"self@example.invalid",password:"pw"},socket:{remoteAddress:"127.0.0.1"},
      headers:{},url:"/personal/session",protocol:"https",scope:{resolve}}
    const res:any={setHeader:jest.fn(),status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis(),cookie:jest.fn()}
    await POST(req,res)
    return res
  }
  const callRead=async(kind:"GET"|"DELETE")=>{
    const req:any={headers:{},query:{},scope:{resolve:jest.fn().mockReturnValue(auth)}}
    const res:any={setHeader:jest.fn(),status:jest.fn().mockReturnThis(),
      json:jest.fn().mockReturnThis(),clearCookie:jest.fn(),cookie:jest.fn()}
    await (kind==="GET"?GET:DELETE)(req,res)
    return res
  }
  it("returns controlled HTTP 503 when the auth module cannot be resolved",async()=>{
    const resolve=jest.fn(()=>{throw Error("private container failure")})
    const r=await call(resolve)
    expect(resolve).toHaveBeenCalledWith("auth")
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private container failure")
  })
  it("refuses to create any Personal session before native mailbox ownership is verified",async()=>{
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(null)
    const result=await call()
    expect(result.status).toHaveBeenCalledWith(403)
    expect(result.json).toHaveBeenCalledWith({message:"Email verification required"})
    expect(service.pendingPersonalChallenge).not.toHaveBeenCalled()
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(result.cookie).not.toHaveBeenCalled()
    expect(bindServerActor).not.toHaveBeenCalled()
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.anything(),{
      actor_type:"user",actor_id:"user_self",auth_identity_id:"auth_self",
      auth_provider:"emailpass",user_metadata:{},
    })
  })
  it("returns controlled HTTP 503 when native mailbox proof cannot be read",async()=>{
    ;(verifiedEmailForActorContext as jest.Mock).mockRejectedValue(Error("private native email proof failure"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.json).toHaveBeenCalledWith({message:"Email verification status unavailable"})
    expect(service.pendingPersonalChallenge).not.toHaveBeenCalled()
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(bindServerActor).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private native email proof failure")
  })
  it("returns controlled HTTP 503 when native emailpass authentication is unavailable",async()=>{
    auth.authenticate.mockRejectedValue(Error("private native provider failure"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.json).toHaveBeenCalledWith({message:"Authentication temporarily unavailable"})
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private native provider failure")
  })
  it("rejects a successful native provider result without an AuthIdentity",async()=>{
    auth.authenticate.mockResolvedValue({success:true,authIdentity:null})
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(401)
    expect(auth.validateAuthIdentity).not.toHaveBeenCalled()
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
  })
  it("returns controlled HTTP 503 when native identity validation is unavailable",async()=>{
    auth.validateAuthIdentity.mockRejectedValue(Error("private validation failure"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private validation failure")
  })
  it("rejects native identity validation without an AuthIdentity",async()=>{
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:null})
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(401)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
  })
  it("returns controlled HTTP 503 when native challenge ticket cannot be persisted",async()=>{
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:identity,mfaChallenge:{id:"native_challenge"}})
    service.pendingPersonalChallenge.mockRejectedValue(Error("private challenge store failure"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private challenge store failure")
  })
  it("returns controlled HTTP 503 when the MFA policy store is unavailable",async()=>{
    service.personalLoginMfaDecision.mockRejectedValue(Error("synthetic PostgreSQL outage"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.json).toHaveBeenCalledWith({message:"Authentication temporarily unavailable"})
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("synthetic PostgreSQL outage")
  })
  it("returns controlled HTTP 503 when the policy-bound session cannot be opened",async()=>{
    service.personalLoginMfaDecision.mockResolvedValue({
      purpose:"full",expectedRevision:{platform:0,person:0},
    })
    service.openPersonalSession.mockRejectedValue(Error("private session store failure"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("private session store failure")
  })
  it("returns HTTP 401 for missing GET cookie without touching the database",async()=>{
    const result=await callRead("GET")
    expect(result.status).toHaveBeenCalledWith(401)
    expect(service.personalSession).not.toHaveBeenCalled()
    expect(bindServerActor).not.toHaveBeenCalled()
  })
  it("returns controlled HTTP 503 if session lookup fails for a valid cookie",async()=>{
    ;(sessionToken as jest.Mock).mockReturnValue("S".repeat(43))
    service.personalSession.mockRejectedValue(Error("synthetic PG outage"))
    const result=await callRead("GET")
    expect(result.status).toHaveBeenCalledWith(503)
    expect(bindServerActor).not.toHaveBeenCalled()
  })
  // The normal GET response signs its CSRF token; only these synthetic success
  // fixtures need a temporary test key, never a production secret.
  async function withB16TestCookieSecret<T>(run:()=>Promise<T>):Promise<T>{
    const before=process.env.COOKIE_SECRET
    process.env.COOKIE_SECRET="unit-b16-"+"x".repeat(48)
    try{return await run()}
    finally{
      if(before===undefined)delete process.env.COOKIE_SECRET
      else process.env.COOKIE_SECRET=before
    }
  }
  it.each([
    ["verified","confirmed@example.invalid"],
    ["not_verified",null],
  ])("returns %s only from native actor-bound email proof",async(expected,email)=>{
    ;(sessionToken as jest.Mock).mockReturnValue("S".repeat(43))
    service.personalSession.mockResolvedValue({
      person_id:"daprs_private",auth_identity_id:"auth_self",actor_type:"user",actor_id:"user_self",
    })
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(email)
    const res=await withB16TestCookieSecret(()=>callRead("GET"))
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.anything(),{
      actor_type:"user",actor_id:"user_self",auth_identity_id:"auth_self",
      auth_provider:"emailpass",user_metadata:{},
    })
    expect(res.json).toHaveBeenCalledWith({
      person_id:"daprs_private",csrf_token:expect.any(String),email_verification:expected,
    })
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("confirmed@example.invalid")
  })
  it("reports unavailable rather than verified if native proof read fails",async()=>{
    ;(sessionToken as jest.Mock).mockReturnValue("S".repeat(43))
    service.personalSession.mockResolvedValue({
      person_id:"daprs_private",auth_identity_id:"auth_self",actor_type:"user",actor_id:"user_self",
    })
    ;(verifiedEmailForActorContext as jest.Mock).mockRejectedValue(Error("private provider error"))
    const res=await withB16TestCookieSecret(()=>callRead("GET"))
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({email_verification:"unavailable"}))
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("private provider error")
  })
  it("denies unauthenticated logout without a database call",async()=>{
    const result=await callRead("DELETE")
    expect(result.status).toHaveBeenCalledWith(403)
    expect(csrf).not.toHaveBeenCalled()
    expect(service.closePersonalSession).not.toHaveBeenCalled()
  })
  it("denies logout during CSRF datasource failure without claiming success",async()=>{
    ;(sessionToken as jest.Mock).mockReturnValue("S".repeat(43))
    ;(csrf as jest.Mock).mockRejectedValue(Error("synthetic PG outage"))
    const result=await callRead("DELETE")
    expect(result.status).toHaveBeenCalledWith(503)
    expect(service.closePersonalSession).not.toHaveBeenCalled()
    expect(result.clearCookie).not.toHaveBeenCalled()
  })
  it("does not report successful logout if persistent session revoke fails",async()=>{
    ;(sessionToken as jest.Mock).mockReturnValue("S".repeat(43))
    ;(csrf as jest.Mock).mockResolvedValue(true)
    service.closePersonalSession.mockRejectedValue(Error("synthetic revoke fault"))
    const result=await callRead("DELETE")
    expect(service.closePersonalSession).toHaveBeenCalledWith("S".repeat(43),false)
    expect(result.status).toHaveBeenCalledWith(503)
    expect(result.clearCookie).not.toHaveBeenCalled()
    expect(result.json).not.toHaveBeenCalledWith({success:true})
  })
  it("creates enrollment-only cookie but never binds native bearer/organization authority",async()=>{
    const r=await call()
    expect(service.personalLoginMfaDecision).toHaveBeenCalledWith("auth_self","not_enrolled")
    expect(service.openPersonalSession).toHaveBeenCalledWith("auth_self","mfa_enroll",{platform:0,person:0})
    expect(bindServerActor).not.toHaveBeenCalled()
    expect(r.status).toHaveBeenCalledWith(202)
    expect(r.json).toHaveBeenCalledWith({enrollment_required:true,csrf_token:"C".repeat(43)})
    expect(r.cookie).toHaveBeenCalledWith("da_session","S".repeat(43),
      expect.objectContaining({httpOnly:true,secure:true,sameSite:"strict"}))
  })
  it("uses full policy-bound login only if native has no enabled factor and platform permits",async()=>{
    service.personalLoginMfaDecision.mockResolvedValue({
      purpose:"full",expectedRevision:{platform:5,person:8},
    })
    const r=await call()
    expect(service.openPersonalSession).toHaveBeenCalledWith("auth_self","full",{platform:5,person:8})
    expect(bindServerActor).toHaveBeenCalledWith(expect.anything(),"S".repeat(43))
    expect(r.json).toHaveBeenCalledWith({csrf_token:"C".repeat(43)})
  })
  it.each(["full","mfa_enroll"] as const)(
    "revokes the previous browser session before issuing %s cookie",async(purpose)=>{
      const old="O".repeat(43)
      ;(sessionToken as jest.Mock).mockReturnValue(old)
      service.personalLoginMfaDecision.mockResolvedValue({
        purpose,expectedRevision:{platform:0,person:0},
      })
      const r=await call()
      expect(service.closePersonalSession).toHaveBeenCalledWith(old,false)
      expect(service.closePersonalSession).not.toHaveBeenCalledWith("S".repeat(43),false)
      expect(r.cookie).toHaveBeenCalledWith("da_session","S".repeat(43),expect.anything())
    })
  it.each(["full","mfa_enroll"] as const)(
    "fails closed and revokes newly minted %s session if prior-session retirement fails",async(purpose)=>{
      const old="O".repeat(43)
      ;(sessionToken as jest.Mock).mockReturnValue(old)
      service.personalLoginMfaDecision.mockResolvedValue({
        purpose,expectedRevision:{platform:0,person:0},
      })
      service.closePersonalSession.mockRejectedValueOnce(Error("synthetic stale-session outage"))
        .mockResolvedValueOnce(undefined)
      const r=await call()
      expect(service.closePersonalSession).toHaveBeenNthCalledWith(1,old,false)
      expect(service.closePersonalSession).toHaveBeenNthCalledWith(2,"S".repeat(43),false)
      expect(r.status).toHaveBeenCalledWith(503)
      expect(r.cookie).not.toHaveBeenCalled()
    })
  it("does not return a new login cookie if both stale-session retirement and cleanup fail",async()=>{
    ;(sessionToken as jest.Mock).mockReturnValue("O".repeat(43))
    service.closePersonalSession.mockRejectedValue(Error("synthetic DB outage"))
    const r=await call()
    expect(service.closePersonalSession).toHaveBeenCalledTimes(2)
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.cookie).not.toHaveBeenCalled()
  })
  it("returns a controlled 503 and no cookie if full-session actor binding and compensation fail",async()=>{
    service.personalLoginMfaDecision.mockResolvedValue({
      purpose:"full",expectedRevision:{platform:0,person:0},
    })
    ;(bindServerActor as jest.Mock).mockRejectedValue(Error("synthetic actor-binding fault"))
    service.closePersonalSession.mockRejectedValue(Error("synthetic cleanup fault"))
    const r=await call()
    expect(service.closePersonalSession).toHaveBeenCalledWith("S".repeat(43),false)
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.cookie).not.toHaveBeenCalled()
  })
  it("refuses enabled native factor without Medusa challenge",async()=>{
    ;(readNativeMfaSummary as jest.Mock).mockResolvedValue({enabled:true,state:"enabled"})
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(401)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
  })
  it("does not mint any session if pending native factor meets disabled platform policy",async()=>{
    ;(readNativeMfaSummary as jest.Mock).mockResolvedValue({enabled:false,state:"pending"})
    service.personalLoginMfaDecision.mockRejectedValue(new IdentityAccessDenied())
    const res=await call()
    expect(service.personalLoginMfaDecision).toHaveBeenCalledWith("auth_self","pending")
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(bindServerActor).not.toHaveBeenCalled()
    expect(res.cookie).not.toHaveBeenCalled()
  })
  it("issues setup-only session for an unfinished pending TOTP after password proof",async()=>{
    ;(readNativeMfaSummary as jest.Mock).mockResolvedValue({enabled:false,state:"pending"})
    const res=await call()
    expect(res.status).toHaveBeenCalledWith(202)
    expect(service.personalLoginMfaDecision).toHaveBeenCalledWith("auth_self","pending")
    expect(service.openPersonalSession).toHaveBeenCalledWith(
      "auth_self","mfa_enroll",{platform:0,person:0})
    expect(bindServerActor).not.toHaveBeenCalled()
  })
  it("honors real Medusa MFA challenge instead of creating a password-only session",async()=>{
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:identity,mfaChallenge:{id:"native_challenge"}})
    const r=await call()
    expect(service.pendingPersonalChallenge).toHaveBeenCalledWith("auth_self","native_challenge")
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.status).toHaveBeenCalledWith(202)
  })
  it("preserves legacy sessions only while all runtime flags are not enabled",async()=>{
    delete process.env.DOGRUADRES_MFA_RUNTIME_ENABLED
    service.personalMfaRuntimeActivation.mockResolvedValue(false)
    await call()
    expect(service.openPersonalSession).toHaveBeenCalledWith("auth_self","legacy",undefined)
    expect(service.personalLoginMfaDecision).not.toHaveBeenCalled()
  })
  it("refuses login when rollout flags are enabled before DB activation",async()=>{
    service.personalMfaRuntimeActivation.mockResolvedValue(false)
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(auth.authenticate).not.toHaveBeenCalled()
    expect(service.openPersonalSession).not.toHaveBeenCalled()
  })
  it("refuses legacy login if persisted activation remains true after flag rollback",async()=>{
    delete process.env.DOGRUADRES_MFA_RUNTIME_ENABLED
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(auth.authenticate).not.toHaveBeenCalled()
  })
  it("denies login when native factor source is unavailable",async()=>{
    ;(readNativeMfaSummary as jest.Mock).mockRejectedValue(Error("Medusa offline"))
    expect((await call()).status).toHaveBeenCalledWith(503)
    expect(service.openPersonalSession).not.toHaveBeenCalled()
  })
  it("returns a controlled 503 when the MFA policy store is unavailable",async()=>{
    service.personalLoginMfaDecision.mockRejectedValue(Error("stale policy"))
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.json).toHaveBeenCalledWith({message:"Authentication temporarily unavailable"})
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
    expect(JSON.stringify(r.json.mock.calls)).not.toContain("stale policy")
  })
  it("maps a native Customer identity to the actor-bound email proof",async()=>{
    const customerIdentity={id:"auth_self",app_metadata:{customer_id:"cus_self"},user_metadata:{}}
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:customerIdentity,mfaChallenge:null})
    const r=await call()
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.anything(),{
      actor_type:"customer",actor_id:"cus_self",auth_identity_id:"auth_self",
      auth_provider:"emailpass",user_metadata:{},
    })
    expect(r.status).toHaveBeenCalledWith(202)
  })
  it("maps a native Member identity to the actor-bound email proof",async()=>{
    const memberIdentity={id:"auth_self",app_metadata:{member_id:"mem_self"},user_metadata:{}}
    auth.validateAuthIdentity.mockResolvedValue({authIdentity:memberIdentity,mfaChallenge:null})
    const r=await call()
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.anything(),{
      actor_type:"member",actor_id:"mem_self",auth_identity_id:"auth_self",
      auth_provider:"emailpass",user_metadata:{},
    })
    expect(r.status).toHaveBeenCalledWith(202)
  })
  it("fails closed when native identity metadata is absent",async()=>{
    auth.validateAuthIdentity.mockResolvedValue({
      authIdentity:{id:"auth_self",app_metadata:null,user_metadata:{}},mfaChallenge:null,
    })
    const r=await call()
    expect(r.status).toHaveBeenCalledWith(403)
    expect(r.json).toHaveBeenCalledWith({message:"Email verification required"})
    expect(verifiedEmailForActorContext).not.toHaveBeenCalled()
    expect(service.openPersonalSession).not.toHaveBeenCalled()
    expect(bindServerActor).not.toHaveBeenCalled()
    expect(r.cookie).not.toHaveBeenCalled()
  })
  it("fails closed when a full session cannot bind the verified server actor",async()=>{
    service.personalLoginMfaDecision.mockResolvedValue({
      purpose:"full",expectedRevision:{platform:0,person:0},
    })
    ;(bindServerActor as jest.Mock).mockResolvedValue(false)
    const r=await call()
    expect(service.openPersonalSession).toHaveBeenCalledWith("auth_self","full",{platform:0,person:0})
    expect(service.closePersonalSession).toHaveBeenCalledWith("S".repeat(43),false)
    expect(r.status).toHaveBeenCalledWith(503)
    expect(r.cookie).not.toHaveBeenCalled()
  })

})
