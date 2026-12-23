import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IAuthModuleService } from "@medusajs/framework/types"
import { z } from "@medusajs/framework/zod"
import { createCustomerAccountWorkflow } from "@medusajs/medusa/core-flows"
import { requestVerificationWorkflow } from "@medusajs/core-flows"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import { access, enabled, trustedOrigin, visitorRateAddress } from "../../../infrastructure/http/security"
import { digest } from "../../../modules/dogruadres-access/sessions/identity-session"
import { isStrongPassword } from "../../../infrastructure/http/password-policy"

export const AUTHENTICATE = false

// A Customer is a native authentication adapter, never the legal buyer or
// the canonical DoğruAdres Person. The browser never receives an actor JWT.
const form = z.object({
  first_name:z.string().trim().min(1).max(50),
  last_name:z.string().trim().min(1).max(50),
  email:z.string().trim().email().max(254),
  password:z.string().min(1),
  mobile_phone:z.string().regex(/^\+?[0-9]{6,20}$/),
}).strict()

export const POST = async (req:MedusaRequest,res:MedusaResponse) => {
  res.setHeader("Cache-Control","no-store")
  res.setHeader("Referrer-Policy","no-referrer")
  if(!enabled())return res.status(503).json({message:"Unavailable"})
  if(!trustedOrigin(req))return res.status(403).json({message:"Access denied"})
  if(Object.keys(req.query??{}).length || req.headers.authorization)
    return res.status(400).json({message:"Invalid request"})
  const parsed=form.safeParse(req.body)
  if(!parsed.success)return res.status(400).json({message:"Invalid registration information"})
  const {first_name,last_name,password,mobile_phone}=parsed.data
  // Canonical policy counts Unicode code points; the zod schema above
  // intentionally has no UTF-16 .max(128) so astral-bearing passwords
  // are judged by the same rule on both sides.
  if(!isStrongPassword(password))return res.status(400).json({message:"Invalid registration information"})
  const email=parsed.data.email.trim().toLowerCase()
  const source=visitorRateAddress(req)
  if(!source)return res.status(403).json({message:"Access denied"})
  const service=access(req)
  try{
    if(!await service.personalLoginAttempt(digest("person-register:"+email),source))
      return res.status(429).json({message:"Try again later"})
  }catch{return res.status(503).json({message:"Service unavailable"})}

  const auth:IAuthModuleService=req.scope.resolve("auth")
  const proof={body:{email,password},headers:{},query:{},url:req.url,protocol:req.protocol}
  // Native emailpass registration can commit before its response is lost.
  // Authenticating the same credential also permits safe retry/resumption,
  // without guessing ownership from email or creating a second Person.
  try{await auth.register("emailpass",proof)}catch{}
  let authenticated
  try{authenticated=await auth.authenticate("emailpass",proof)}
  catch{return res.status(503).json({message:"Registration could not be confirmed"})}
  if(!authenticated.success || !authenticated.authIdentity)
    return res.status(409).json({message:"Account could not be created with these credentials"})
  const identity=authenticated.authIdentity
  const metadata=identity.app_metadata??{}
  if(metadata.user_id || metadata.member_id)
    return res.status(409).json({message:"Use the existing account and authorized linking flow"})
  try{
    const validation=await auth.validateAuthIdentity(identity.id,"emailpass",{})
    if(!validation.authIdentity || validation.mfaChallenge)
      return res.status(403).json({message:"Additional identity verification required"})
  }catch{return res.status(503).json({message:"Registration verification unavailable"})}

  let createdCustomer=false
  if(!metadata.customer_id){
    try{
      // Native Customer is only the authentication adapter. Canonical Person
      // and login/verified bindings are created only after mailbox ownership.
      await createCustomerAccountWorkflow(req.scope).run({
        input:{authIdentityId:identity.id,customerData:{email,first_name,last_name}},
      })
      createdCustomer=true
    }catch{return res.status(503).json({message:"Registration is not yet complete; sign in to resume"})}
  }
  try{
    const rechecked=await auth.authenticate("emailpass",proof)
    const verifiedIdentity=rechecked.authIdentity
    if(!rechecked.success || !verifiedIdentity || verifiedIdentity.id!==identity.id)
      return res.status(403).json({message:"Access denied"})
    if(verifiedIdentity.app_metadata?.user_id ||
       verifiedIdentity.app_metadata?.member_id)
      return res.status(409).json({message:"Use the authorized account linking flow"})
    const actorId=verifiedIdentity.app_metadata?.customer_id
    if(typeof actorId!=="string" || !/^cus_[A-Za-z0-9_-]+$/.test(actorId))
      return res.status(503).json({message:"Native account binding unavailable"})
    const customerModule=req.scope.resolve("customer") as {
      retrieveCustomer(id:string):Promise<{id:string;email:string}>
    }
    const customer=await customerModule.retrieveCustomer(actorId)
    if(customer.id!==actorId || customer.email.trim().toLowerCase()!==email)
      return res.status(403).json({message:"Access denied"})

    // Password authentication proves control of the credential, not the
    // mailbox. Do this native proof read BEFORE any canonical Person binding.
    const verifiedEmail=await verifiedEmailForActorContext(req,{
      actor_type:"customer",actor_id:actorId,auth_identity_id:verifiedIdentity.id,
      auth_provider:"emailpass",user_metadata:{},
    })
    if(!verifiedEmail){
      // Only the native Customer/AuthIdentity may exist while pending. In
      // particular, no da_person/login binding/verified binding is created.
      // The same-credential retry after native email confirmation finalizes it.
      await requestVerificationWorkflow(req.scope).run({input:{
        auth_identity_id:verifiedIdentity.id,entity_id:email,
        entity_type:"email",code_provider:"token",
      }})
      return res.status(createdCustomer?201:200).json({
        registered:true,next_step:"email_verification",
      })
    }

    // The canonical Person and verified actor bindings are created only after
    // the actual native AuthVerification proof above has been read successfully.
    const result=await service.personalRegisterCustomer(
      identity.id,actorId,mobile_phone,first_name+" "+last_name)
    // No native JWT, personal session, phone, Person ID, Organization or Store
    // authority leaks to the browser.
    return res.status(result.created?201:200).json({
      registered:true,next_step:"personal_login",
    })
  }catch{return res.status(503).json({message:"Registration result could not be confirmed; sign in to check"})}
}
