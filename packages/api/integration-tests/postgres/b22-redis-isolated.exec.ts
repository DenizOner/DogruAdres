/**
 * B22 independent Redis Cart recovery fixture.
 * Runs only in a random disposable PostgreSQL 16 database and job-owned Redis.
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { createServer as plainServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { Client } from "@medusajs/framework/pg"
import { approveSellerWorkflow, createOffersWorkflow, createProductsWorkflow, linkSellerRegionsWorkflow } from "@mercurjs/core/workflows"
import { createShippingProfilesWorkflow } from "@medusajs/medusa/core-flows"
import { createPersonalHttpApp } from "../../src/scripts/personal-http-runtime"
import { otp } from "./managed-chrome-browser"
import { runB22NativeRedisCartCrashRecovery } from "./store-commerce-multiorg.accept"

function cookies(response: Response): string[] {
  const headers=response.headers as Headers & {getSetCookie?:()=>string[]}
  return headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""]
}
function cookie(response: Response,name:string):string {
  const entry=cookies(response).find(x=>x.split(";",1)[0]?.startsWith(name+"="))
  assert.ok(entry,"Missing native personal session cookie "+name)
  return entry.split(";",1)[0]
}

export default async function({container}:any) {
  const u=new URL(process.env.DATABASE_URL ?? "postgres://invalid/invalid")
  const auto=process.env.GITHUB_EVENT_NAME==="pull_request" && process.env.B22_REDIS_AUTO_SCOPE==="b22-redis"
  const dispatch=process.env.GITHUB_EVENT_NAME==="workflow_dispatch" && process.env.B22_REDIS_DISPATCH_SCOPE==="b22-redis"
  assert.ok(process.env.CI==="true" && process.env.GITHUB_ACTIONS==="true" &&
    process.env.GITHUB_REPOSITORY==="DenizOner/DogruAdres" && (auto||dispatch) &&
    process.env.PG_MFA_TEST_SCOPE==="b22-redis" &&
    process.env.PG_MFA_TEST_SENTINEL==="mfa-pg16-disposable-ci-v1" &&
    process.env.PG_MFA_NATIVE_TEST_DATABASE===u.pathname.slice(1) &&
    /^mfa_cli_ci_[a-f0-9]{16}$/.test(u.pathname.slice(1)) &&
    u.hostname==="127.0.0.1" && u.port==="5432" && u.username==="mfa_test" &&
    u.password==="ci-disposable-only-not-a-real-secret" &&
    process.env.DOGRUADRES_IDENTITY_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_RUNTIME_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_SETTINGS_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_ENROLLMENT_ENABLED==="true" &&
    process.env.DOGRUADRES_B22_PG_LOCK_TEST!=="true" &&
    process.env.DOGRUADRES_B22_REDIS_LOCK_TEST!=="true",
    "REFUSED: isolated Redis fixture requires its exact disposable CI scope and PG16 DB")

  const pg=new Client({connectionString:u.toString()})
  await pg.connect()
  const q=async(sql:string,args:unknown[]=[])=>(await pg.query(sql,args)).rows
  const suffix=randomBytes(8).toString("hex")
  let app:Awaited<ReturnType<typeof createPersonalHttpApp>>|undefined
  let server:ReturnType<typeof plainServer>|undefined

  try {
    const db=(await q("select current_database() as db,current_setting('server_version_num') as version"))[0]
    assert.equal(db.db,process.env.PG_MFA_NATIVE_TEST_DATABASE)
    assert.match(String(db.version),/^16\\d{4}$/)
    assert.equal((await q("select mfa_activated from da_session_policy where id='current'"))[0]?.mfa_activated,true)
    const auth=container.resolve("auth") as any
    const users=container.resolve("user") as any
    const foundation=container.resolve("dogruadresAccess") as any
    const native=container.resolve("seller") as any
    const customerService=container.resolve("customer") as any
    const cartService=container.resolve("cart") as any
    const query=container.resolve("query") as any

    assert.ok(auth && users && foundation && native && customerService && cartService && query)

    // Synthetic primary User + canonical Person/ActorMapping. This is the
    // existing guarded B22 fixture pattern; secondary bindings use public HTTP.
    const ownerEmail="b22-redis-owner-"+suffix+"@example.invalid"
    const ownerPassword=randomBytes(32).toString("base64url")
    const ownerUser=await users.createUsers({email:ownerEmail})
    assert.ok(ownerUser?.id)
    const ownerRegistration=await auth.register("emailpass",{body:{email:ownerEmail,password:ownerPassword}})
    assert.ok(ownerRegistration.success && ownerRegistration.authIdentity?.id)
    await auth.updateAuthIdentities({id:ownerRegistration.authIdentity.id,app_metadata:{user_id:ownerUser.id}})
    const [ownerPerson]=await foundation.createPeople([{}])
    assert.ok(ownerPerson?.id)
    await foundation.createActorMappings([{
      actor_type:"user",actor_id:ownerUser.id,person_id:ownerPerson.id,
      created_by_actor_type:"user",created_by_actor_id:ownerUser.id
    }])
    const binding=await q(
      "insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values($1,$2,'user',$3,now()) returning auth_identity_id",
      [ownerRegistration.authIdentity.id,ownerPerson.id,ownerUser.id]
    )
    assert.equal(binding.length,1)
    const ownerMfa=await auth.startAuthMfa({
      auth_identity_id:ownerRegistration.authIdentity.id,
      provider:"totp",issuer:"B22 isolated Redis Owner"
    })
    assert.ok(ownerMfa?.mfa?.id && ownerMfa?.secret)
    await auth.verifyAuthMfa({
      id:ownerMfa.mfa.id,auth_identity_id:ownerRegistration.authIdentity.id,
      code:otp(ownerMfa.secret)
    })

    // Real personal API route server on the private loopback port. The route
    // checks the configured exact public Origin and never exposes actor JWTs.
    process.env.DOGRUADRES_PRIVATE_API="http://127.0.0.1:19042"
    const require=createRequire(import.meta.url)
    const mercurApi=join(dirname(require.resolve("@mercurjs/core")),"api")
    app=await createPersonalHttpApp(container,[mercurApi])
    server=plainServer(app.app)
    await new Promise<void>((resolve,reject)=>{
      server!.once("error",reject)
      server!.listen(19042,"127.0.0.1",()=>resolve())
    })
    const origin=process.env.DOGRUADRES_PUBLIC_ORIGIN
    assert.equal(origin,"http://127.0.0.1:19041")
    const request=async(route:string,body:unknown,cookieHeader?:string,csrf?:string)=>{
      const headers:Record<string,string>={origin:origin!,"content-type":"application/json"}
      if(cookieHeader)headers.cookie=cookieHeader
      if(csrf)headers["x-csrf-token"]=csrf
      const response=await fetch("http://127.0.0.1:19042"+route,{
        method:"POST",headers,body:JSON.stringify(body)
      })
      return {response,body:await response.json().catch(()=>({})) as any}
    }
    const login=await request("/personal/session",{email:ownerEmail,password:ownerPassword})
    assert.equal(login.response.status,202)
    assert.equal(login.body.challenge_required,true)
    const challengeCookie=cookie(login.response,"da_challenge")
    const challenge=await request("/personal/challenge",
      {method:"totp",code:otp(ownerMfa.secret)},challengeCookie,login.body.csrf_token)
    assert.equal(challenge.response.status,200)
    const sessionCookie=cookie(challenge.response,"da_session")
    const sessionToken=sessionCookie.slice("da_session=".length)
    const sessionCsrf=challenge.body.csrf_token
    assert.match(sessionToken,/^[A-Za-z0-9_-]{43}$/)
    assert.match(sessionCsrf,/^[A-Za-z0-9_-]{43}$/)

    // A native secondary actor receives no Person authority until the real
    // /personal/links password + TOTP dual-proof transaction completes.
    const linkSecondary=async(actorType:"member"|"customer",email:string,password:string,secret:string)=>{
      const begin=await request("/personal/links",{
        action:"begin",actor_type:actorType,email,password
      },sessionCookie,sessionCsrf)
      assert.equal(begin.response.status,202)
      assert.match(begin.body.intent,/^[A-Za-z0-9_-]{43}$/)
      const completed=await request("/personal/links",{
        action:"complete",intent:begin.body.intent,code:otp(secret)
      },sessionCookie,sessionCsrf)
      assert.equal(completed.response.status,201)
    }

    const memberEmail="b22-redis-member-"+suffix+"@example.invalid"
    const memberPassword=randomBytes(32).toString("base64url")
    const [member]=await native.createMembers([{email:memberEmail,is_active:true}])
    assert.ok(member?.id)
    const memberRegistration=await auth.register("emailpass",{
      body:{email:memberEmail,password:memberPassword}
    })
    assert.ok(memberRegistration.success && memberRegistration.authIdentity?.id)
    await auth.updateAuthIdentities({
      id:memberRegistration.authIdentity.id,app_metadata:{member_id:member.id}
    })
    const memberMfa=await auth.startAuthMfa({
      auth_identity_id:memberRegistration.authIdentity.id,
      provider:"totp",issuer:"B22 isolated Redis verified Member"
    })
    assert.ok(memberMfa?.mfa?.id && memberMfa?.secret)
    await auth.verifyAuthMfa({
      id:memberMfa.mfa.id,auth_identity_id:memberRegistration.authIdentity.id,
      code:otp(memberMfa.secret)
    })
    await linkSecondary("member",memberEmail,memberPassword,memberMfa.secret)

    const customerEmail="b22-redis-customer-"+suffix+"@example.invalid"
    const customerPassword=randomBytes(32).toString("base64url")
    const [nativeCustomer]=await customerService.createCustomers([{email:customerEmail}])
    assert.ok(nativeCustomer?.id)
    const customerRegistration=await auth.register("emailpass",{
      body:{email:customerEmail,password:customerPassword}
    })
    assert.ok(customerRegistration.success && customerRegistration.authIdentity?.id)
    await auth.updateAuthIdentities({
      id:customerRegistration.authIdentity.id,
      app_metadata:{customer_id:nativeCustomer.id}
    })
    const customerMfa=await auth.startAuthMfa({
      auth_identity_id:customerRegistration.authIdentity.id,
      provider:"totp",issuer:"B22 isolated Redis verified Customer"
    })
    assert.ok(customerMfa?.mfa?.id && customerMfa?.secret)
    await auth.verifyAuthMfa({
      id:customerMfa.mfa.id,auth_identity_id:customerRegistration.authIdentity.id,
      code:otp(customerMfa.secret)
    })
    await linkSecondary("customer",customerEmail,customerPassword,customerMfa.secret)

    // Each Organization and protected Owner record is created through the
    // canonical Access API; no Organization/Membership table is directly seeded.
    const organizations:any[]=[]
    for(const name of [
      "B22 Redis Alpha "+suffix,
      "B22 Redis Beta "+suffix,
      "B22 Redis Foreign "+suffix
    ]){
      const provisioned=await foundation.provisionOrganization({
        name,
        provisioned_by:{actor_type:"user",actor_id:ownerUser.id},
        initial_owners:[{actor_type:"user",actor_id:ownerUser.id}]
      })
      assert.ok(provisioned.organization?.id)
      assert.equal(provisioned.memberships?.length,1)
      organizations.push(provisioned.organization)
    }

    // The Store's legal ownership is produced by the same protected Owner
    // application/claim/completion flow used by the B22 Store UI, then by
    // Mercur's native approval workflow.
    const storeRequest={
      organization_id:organizations[1].id,
      application_id:"daapp_"+randomBytes(16).toString("hex"),
      name:"B22 Redis Seller "+suffix,
      email:"b22-redis-seller-"+suffix+"@example.invalid",
      currency_code:"eur"
    }
    const reserved=await foundation.reserveStoreApplication(sessionToken,storeRequest)
    assert.equal(reserved?.status,"reserved")
    const claimed=await foundation.claimStoreApplication(sessionToken,storeRequest)
    assert.ok(claimed?.member_id===member.id)
    const nativeSeller=await foundation.personalWithStoreApplicationOwnerLock(
      sessionToken,storeRequest,async(context:any)=>{
        const [seller]=await native.createSellers([{
          name:storeRequest.name,email:storeRequest.email,
          currency_code:storeRequest.currency_code
        }])
        assert.ok(seller?.id)
        await native.createSellerMembers([{
          seller_id:seller.id,member_id:member.id,is_owner:true
        }])
        const finished=await foundation.finishStoreApplication(
          sessionToken,storeRequest,seller.id,context
        )
        assert.equal(finished?.seller_id,seller.id)
        return seller
      }
    )
    assert.ok(nativeSeller?.id)
    await approveSellerWorkflow(container).run({input:{seller_id:nativeSeller.id}})
    const approved=await native.listSellers({id:nativeSeller.id})
    assert.equal(approved.length,1)
    assert.equal(approved[0].status,"open")
    assert.ok(approved[0].approved_at)

    // Real native Region/Sales Channel/Product/Variant/Shipping Profile and
    // Mercur Offer. A zero-EUR price plus requires_shipping=false keeps this
    // recovery proof entirely outside payment collection and capture.
    const regions=container.resolve("region") as any
    const region=await regions.createRegions({
      name:"B22 Redis Region "+suffix,currency_code:"eur",countries:[]
    })
    const sales=container.resolve("sales_channel") as any
    const market=await sales.createSalesChannels({
      name:"B22 Redis Sales Channel "+suffix
    })
    const {result:[profile]}=await createShippingProfilesWorkflow(container).run({
      input:{data:[{name:"B22 Redis Offer Profile "+suffix,type:"default"}]}
    })
    assert.match(profile.id,/^sp_[A-Za-z0-9_-]+$/)
    await linkSellerRegionsWorkflow(container).run({
      input:{add:[{seller_id:nativeSeller.id,region_id:region.id}]}
    })
    const sku="B22-REDIS-"+suffix
    const {result:[product]}=await createProductsWorkflow(container).run({
      input:{
        created_by:nativeSeller.id,
        products:[{
          title:"B22 Redis Product "+suffix,
          status:"published",
          variants:[{title:"Default",sku}]
        }]
      }
    })
    assert.ok(product?.id)
    const persistedVariants=await container.resolve("product").listProductVariants({
      product_id:product.id
    })
    assert.equal(persistedVariants.length,1)
    const [variant]=persistedVariants
    assert.ok(variant?.id)
    const {result:[offer]}=await createOffersWorkflow(container).run({
      input:{
        offers:[{
          seller_id:nativeSeller.id,
          created_by:member.id,
          sku,
          variant_id:variant.id,
          shipping_profile_id:profile.id,
          inventory_items:[{sku,stock_levels:[]}],
          prices:[{amount:0,currency_code:"eur"}],
          manage_inventory:false,
          allow_backorder:true
        }]
      }
    })
    assert.ok(offer?.id)
    assert.equal(offer.seller_id,nativeSeller.id)

    const claimCart=async(organizationId:string,cartId:string)=>{
      const attributed=await foundation.personalClaimBuyerCart(
        sessionToken,organizationId,cartId,nativeCustomer.id
      )
      return attributed
        ? {status:200,body:{...attributed,checkout_ready:false}}
        : {status:403,body:{}}
    }
    const redisKey="b22-redis-process-exit:"+suffix
    const redisEnv:NodeJS.ProcessEnv={
      ...process.env,
      REDIS_URL:undefined,
      PG_MFA_TEST_SCOPE:"b22-redis",
      B22_REDIS_AUTO_SCOPE:process.env.B22_REDIS_AUTO_SCOPE,
      B22_REDIS_DISPATCH_SCOPE:process.env.B22_REDIS_DISPATCH_SCOPE,
      DOGRUADRES_B22_PG_LOCK_TEST:"false",
      DOGRUADRES_B22_REDIS_LOCK_TEST:"true",
      LOCKING_REDIS_URL:"redis://127.0.0.1:6379",
      B22_REDIS_PROBE_KEY:redisKey,
      B22_REDIS_PROBE_MODE:"native-complete",
      B22_REDIS_NATIVE_CART_ID:"cart_b22_placeholder"
    }
    const cmd=[
      "run","medusa","exec",
      "./integration-tests/postgres/store-ui.exec.ts"
    ]
    process.stdout.write(
      "PASS B22 isolated Redis fixture: strong native TOTP Owner session, dual-proof Member and Customer, protected legal Buyer, audited Store ownership, approved Seller and zero-price native Mercur Offer\\n"
    )
    const outcome=await runB22NativeRedisCartCrashRecovery(
      container,u,cartService,nativeCustomer,organizations,foundation,
      q,query,region,market,variant,offer,nativeSeller.id,
      claimCart,redisKey,redisEnv,cmd
    )
    process.stdout.write(
      "PASS B22 isolated Redis crash containment: exact detached native Cart worker SIGKILLed before OrderGroup INSERT, active Redis lock denied, real 120s TTL elapsed, zero payment invariant held; native retry outcome="+outcome+"\\n"
    )

  } finally {
    if(server) await new Promise<void>(resolve=>server!.close(()=>resolve()))
    if(app) await app.close()
    await pg.end()
  }
}
