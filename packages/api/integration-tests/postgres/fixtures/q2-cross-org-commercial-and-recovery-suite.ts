import assert from "node:assert/strict"
import { randomBytes, createHash, randomInt, randomUUID } from "node:crypto"
import { request as tlsRequest } from "node:https"
import { join } from "node:path"
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { spawn, spawnSync } from "node:child_process"
import { Client } from "@medusajs/framework/pg"
import { completeCartWithSplitOrdersWorkflow, approveSellerWorkflow, suspendSellerWorkflow, unsuspendSellerWorkflow, createProductsWorkflow, createOffersWorkflow, createSellerCustomerGroupsWorkflow, createSellerPriceListsWorkflow, linkSellerRegionsWorkflow } from "@mercurjs/core/workflows"
import { createShippingProfilesWorkflow, addToCartWorkflow, createApiKeysWorkflow, linkSalesChannelsToApiKeyWorkflow, createRegionsWorkflow, updateRegionsWorkflow, createPaymentCollectionForCartWorkflow, createPaymentSessionsWorkflow, capturePaymentWorkflow } from "@medusajs/medusa/core-flows"
import { B06Chrome } from "../mfa-enrollment-ui-browser"
import { notificationSettingsJourney } from "../personal-journeys.accept"
import { verifyB22MultiOrgStaleStoreResponse } from "../multiorg-stale-store-response.accept"
import { runStoreNameTransferSuite } from "./store-name-transfer-suite"
import { runStoreNameRaceSuite } from "./store-name-race-suite"
import { createB22CompletedSourceOrderFixture } from "../store-name-transfer.accept"
import { runScheduledSellerWindowSuite } from "./scheduled-seller-window-suite"
import { verifyRepeatedApprovedStoreRenameHistory } from "../repeated-rename-history.accept"
import { prepareRenameBeforeStoreReactivation, verifyReactivationClaimFreezesRenames } from "../reactivation-rename-claim.accept"
import { runPlatformClosingAppealSuite } from "./platform-closing-appeal-suite"
import { runBuyerOrderHistorySuite } from "./buyer-order-history-suite"

export async function runQ2CrossOrgCommercialAndRecoverySuite(input: Record<string, any>): Promise<Record<string, any>> {
  const {
    browser, reviewer, q, until, foundation, container, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate,
      b22Profile, buyerCart, cartService, claimCart, customerCart, get, market, member, nativeCustomer, nativePort, offerRows, query, readNativeCart, secondApplicationId, secondOwnerStoreId, secondaryVariant, selected, sellerGamma, submit, temp, u, variant, verifyConcurrentOwnerStoreRenameRequests, verifyOwnerRenameTargetRefresh, verifyOwnerStoreRenameRequest, verifyOwnerWithdrawPendingStoreRename, verifyPlatformStoreRenameApproval, verifyRealNextStorefrontRenameUrls, verifyStaffReopensSuspendedStore, verifySuspendedStoreRenameBeforeReopen,
      completedOrder, users, auth, browsers,
  } = input
    // B22 cross-Organization commercial scope: independent seller companies
    // Alpha and Gamma, third independent legal Buyer Beta. Person A is a
    // real protected Owner of BOTH seller Orgs via separate memberships.
    // B is Beta Owner and the same dual-proof Customer, without a separate
    // buyer login or any automatic buyer.purchase permission.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    // The same signed-in Owner's workspace can be stale after prior
    // dual-proof/Buyer switches. Refresh the real Chrome document at most
    // once, without spoofing session, Person or Organization membership.
    const gammaButtonReady="!document.getElementById('workspace').hidden && "+
      "Array.from(document.querySelectorAll('#organizations button')).some("+
      "b=>b.textContent==="+JSON.stringify(sellerGamma.name+" — owner")+")"
    if(!await browser.eval(gammaButtonReady)){
      await browser.send("Page.reload",{ignoreCache:true})
    }
    // A still-missing real membership or expired session must fail closed.
    try{
      await browser.wait(gammaButtonReady)
    }catch{
      const state=await browser.callFunction(
        "function(){return {workspace:!document.getElementById('workspace')?.hidden,"+
        "login:!document.getElementById('login')?.hidden,"+
        "challenge:!document.getElementById('challenge')?.hidden,"+
        "organizations:document.querySelectorAll('#organizations button').length}}")
      const recent=browser.http.filter((x:any)=>
        x.path==="/personal/organizations"||x.path==="/personal/session")
        .slice(-5).map((x:any)=>({path:x.path,status:x.status}))
      throw new Error("Gamma Staff/Owner selection unavailable: "+
        JSON.stringify({state,recent}))
    }
    await browser.select(sellerGamma.name,"owner")
    const gammaApplication={
      organization_id:sellerGamma.id,
      application_id:"daapp_"+randomBytes(16).toString("hex"),
      name:"B22 Gamma Store "+rand,
      email:"b22-gamma-store-"+rand+"@example.invalid",currency_code:"try"
    }
    const gammaSubmitted=await submit(gammaApplication)
    assert.equal(gammaSubmitted.status,201)
    // Person A is a genuine Owner of Alpha and Gamma. A second distinct
    // Organization cannot acquire Alpha's reserved name even when its
    // own new Store application would otherwise be authorized.
    const crossOrgName=await submit({...gammaApplication,
      application_id:"daapp_"+randomBytes(16).toString("hex"),
      email:"b22-gamma-name-collision-"+rand+"@example.invalid",
      name:applicationName.toUpperCase()})
    assert.equal(crossOrgName.status,409,
      "Global Store name reservation applies across legal Organizations")
    assert.equal((await q(`select count(*)::int n from da_store_application
      where organization_id=$1`,[sellerGamma.id]))[0].n,1,
      "Name conflict may not create another Gamma application")
    process.stdout.write("PASS B22 Chrome/PG16: separate legal Organization Owner cannot reuse Alpha normalized Store name; Gamma original Seller retained\n")
    const gammaSellerId=gammaSubmitted.body.seller_id as string
    assert.match(gammaSellerId,/^sel_[A-Za-z0-9_-]+$/)
    assert.notEqual(gammaSellerId,ownerStoreId)
    assert.equal((await native.listSellers({id:gammaSellerId}))[0].status,
      "pending_approval")
    const gammaLink=await q(`select o.organization_id,e.action,x.id as outbox_id
      from da_organization_seller_ownership o
      join da_audit_event e on e.id=o.verification_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where o.seller_id=$1 and o.revoked_at is null`,[gammaSellerId])
    assert.equal(gammaLink.length,1)
    assert.equal(gammaLink[0].organization_id,sellerGamma.id)
    assert.equal(gammaLink[0].action,"organization.store_application_created")
    assert.deepEqual((await get(selected(sellerGamma.id))).body.stores,[],
      "Gamma Store must be denied before separate platform approval")
    const wrongGammaApproval=await browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      return (await fetch('/platform/stores',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          application_id:gammaApplication.application_id,
          seller_id:gammaSellerId
        })})
      })).status
    })()`)
    assert.equal(wrongGammaApproval,403,
      "Gamma Owner cannot grant themselves the platform approver task")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    const gammaApproved=await reviewer.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/platform/stores',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          application_id:gammaApplication.application_id,
          seller_id:gammaSellerId
        })})
      })
      return {status:response.status,body:await response.json()}
    })()`)
    assert.equal(gammaApproved.status,200)
    assert.equal(gammaApproved.body.status,"open")
    assert.equal((await native.listSellers({id:gammaSellerId}))[0].status,"open")
    assert.equal((await get(selected(sellerGamma.id))).body.stores[0].id,
      gammaSellerId)
    const alphaAfterGamma=(await get(selected(organizations[0].id))).body.stores
    assert.deepEqual(alphaAfterGamma.map((store:any)=>store.id),
      [ownerStoreId],
      "Gamma must not enter Alpha; previously suspended second Alpha Store stays excluded")
    assert.equal(alphaAfterGamma.some((store:any)=>store.id===gammaSellerId),false)

    const { transferAssignment } = await runStoreNameTransferSuite({
      A,
      organizations,
      sellerGamma,
      ownerStoreId,
      secondOwnerStoreId,
      secondApplicationId,
      gammaSellerId,
      gammaApplication,
      container,
      native,
      browser,
      reviewer,
      q,
      get,
      selected,
      rand,
      query,
      completedOrder,
      customerCartId: customerCart.id,
      customerId: nativeCustomer.id,
      suspendSeller: (seller_id, reason) =>
        suspendSellerWorkflow(container).run({ input: { seller_id, reason } }),
    })

    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.select(organizations[0].name,"owner")
    await verifyOwnerRenameTargetRefresh(
      browser,organizations[0].id,ownerStoreId,secondOwnerStoreId,q)
    await verifyOwnerStoreRenameRequest(
      browser,reviewer,organizations[0].id,sellerGamma.id,ownerStoreId,A.person,rand,q)
    // Gamma is a separate already-approved task-only Seller, so this race
    // does not overwrite Alpha's earlier UI-submitted pending request.
    await browser.select(sellerGamma.name,"owner")
    await browser.wait("!document.getElementById('store-rename-panel').hidden && "+
      "Array.from(document.getElementById('store-rename-form').elements.namedItem('seller_id').options).some(o=>o.value==="+
      JSON.stringify(gammaSellerId)+")")
    await verifyConcurrentOwnerStoreRenameRequests(
      browser,sellerGamma.id,gammaSellerId,A.person,rand,q)
    await verifyPlatformStoreRenameApproval(
      browser,reviewer,sellerGamma.id,gammaSellerId,q,u.toString(),container)
    await verifyStaffReopensSuspendedStore(
      browser,reviewer,sellerGamma.id,sellerGamma.name,gammaSellerId,container,q)
    await verifySuspendedStoreRenameBeforeReopen(
      browser,reviewer,sellerGamma.id,sellerGamma.name,gammaSellerId,rand,container,q)
    await browser.select(organizations[0].name,"owner")
    const gammaSku="B22-GAMMA-BETA-"+rand
    const {result:[gammaOffer]}=await createOffersWorkflow(container).run({
      input:{offers:[{
        seller_id:gammaSellerId,created_by:member.id,
        sku:gammaSku,variant_id:secondaryVariant.id,
        shipping_profile_id:b22Profile.id,
        inventory_items:[{sku:gammaSku,stock_levels:[]}],
        prices:[{amount:1200,currency_code:"eur"}],
        manage_inventory:false,allow_backorder:true
      }]}
    })
    assert.equal(gammaOffer.seller_id,gammaSellerId)
    const betaTwoSellerCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(betaTwoSellerCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    // Two Stores, two variants. Mercur 2.4.1 rejects competing Offers
    // for the SAME variant within one Cart; retain that native protection.
    for(const offer of [offerRows[0],
      {id:gammaOffer.id,variant_id:secondaryVariant.id}]){
      await addToCartWorkflow(container).run({input:{
        cart_id:betaTwoSellerCart.id,
        items:[{variant_id:offer.variant_id,offer_id:offer.id,
          quantity:1,requires_shipping:true,
          metadata:{offer_id:offer.id}} as any]
      }})
    }
    const betaNative=await cartService.retrieveCart(betaTwoSellerCart.id,{
      relations:["items"]
    })
    assert.equal(betaNative.items?.length,2)
    assert.equal(betaNative.customer_id,nativeCustomer.id)
    assert.equal(betaNative.completed_at,null)
    const {data:betaGraph}=await query.graph({
      entity:"cart",fields:["id","items.id","items.offer.id",
        "items.offer.seller_id"],
      filters:{id:betaTwoSellerCart.id}
    })
    assert.equal(betaGraph.length,1)
    assert.deepEqual(new Set(betaGraph[0].items.map((line:any)=>
      line.offer?.seller_id)),new Set([ownerStoreId,gammaSellerId]))
    await q("update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'")
    const betaClaim=await claimCart(organizations[1].id,betaTwoSellerCart.id)
    assert.equal(betaClaim.status,200)
    assert.equal(betaClaim.body.organization_id,organizations[1].id)
    assert.equal(betaClaim.body.checkout_ready,false)
    const betaAttribution=await q(`select a.organization_id,e.action,
      x.id as outbox_id from da_buyer_cart_attribution a
      join da_audit_event e on e.id=a.source_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where a.cart_id=$1`,[betaTwoSellerCart.id])
    assert.equal(betaAttribution.length,1)
    assert.equal(betaAttribution[0].organization_id,organizations[1].id)
    assert.equal(betaAttribution[0].action,"organization.buyer_cart_attributed")
    const alphaPreflight=await readNativeCart(
      buyerCart(organizations[0].id,betaTwoSellerCart.id))
    assert.equal(alphaPreflight.status,200,
      "Native Customer preflight is not a Cart ownership or checkout grant")
    assert.equal(alphaPreflight.body.organization_attributed,false)
    assert.equal((await readNativeCart(
      buyerCart(organizations[0].id,betaTwoSellerCart.id)+
      "&seller_scope=inspect")).status,403,
      "Explicit Alpha buyer grant cannot inspect Beta's attributed Seller Cart")
    const betaScopeUrl=buyerCart(organizations[1].id,betaTwoSellerCart.id)+
      "&seller_scope=inspect"
    const betaOpenScope=await readNativeCart(betaScopeUrl)
    assert.equal(betaOpenScope.status,200)
    assert.deepEqual(betaOpenScope.body,{
      organization_id:organizations[1].id,status:"seller_scope_mapped",
      seller_count:2,seller_block_verified:true,checkout_ready:false
    })
    // B22 native checkout ingress boundary: Mercur 2.3.7 overrides
    // POST /store/carts/:id/complete with its split-order writer. Before
    // any financial/provider or order flow is authorized, the existing
    // personal ingress must reject this native route, even for a valid
    // signed-in Buyer, a Store Owner and a forged native Bearer.
    // No payment session is created; a nonzero two-Offer Cart remains open.
    const nativeCompletePath="/store/carts/"+
      encodeURIComponent(betaTwoSellerCart.id)+"/complete"
    // Without an API key, Medusa rejects the request before the DoğruAdres
    // ingress can run. Use its supported native workflow and a disposable
    // test-only publishable key to prove the INNER security boundary too.
    const {result:[b22PublishableKey]}=await createApiKeysWorkflow(container).run({
      input:{api_keys:[{title:"B22 isolated native checkout denial "+rand,
        type:"publishable",created_by:""}]}
    })
    assert.equal(typeof b22PublishableKey.id,"string")
    assert.equal(typeof b22PublishableKey.token,"string")
    assert.ok(b22PublishableKey.token.length>20)
    await linkSalesChannelsToApiKeyWorkflow(container).run({input:{
      id:b22PublishableKey.id,add:[market.id]
    }})
    // Medusa's API Key module distinguishes the internal apk_ ID from the
    // public pk_ token used in the Store HTTP header. Never log the token.
    await verifyRealNextStorefrontRenameUrls(container,
      process.env.DOGRUADRES_PRIVATE_API!,b22PublishableKey.token,
      gammaSellerId,temp,q)
    // The new withdrawal test has its own audit/state writes. Run it only
    // AFTER the previously accepted isolated Next HTTP proof so its fixture
    // cannot affect the unchanged old/new Seller URL acceptance.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.select(sellerGamma.name,"owner")
    await browser.wait("!document.getElementById('store-rename-panel').hidden")
    await verifyOwnerWithdrawPendingStoreRename(
      browser,reviewer,sellerGamma.id,gammaSellerId,A.person,rand,q)
    // Existing Gamma first/second rename, old/new URL and withdrawal tests
    // have now finished; only now consume B's exceptional native name right.
    // Preserve all earlier first-rename and concurrent request tests before
    // B acquires the transferred native name in this same disposable DB.
    await runStoreNameRaceSuite({
      owner: browser,
      reviewer,
      reviewerPersonId: B.person,
      origin: host,
      ca: crt,
      rand,
      sourceApplicationId: secondApplicationId,
      secondOwnerStoreId,
      targetApplicationId: gammaApplication.application_id,
      gammaSellerId,
      gammaOrganizationId: sellerGamma.id,
      gammaOrganizationName: sellerGamma.name,
      alphaApplicationId: applicationId,
      ownerStoreId,
      alphaOrganizationId: organizations[0].id,
      alphaOrganizationName: organizations[0].name,
      transferAssignment,
      users,
      auth,
      foundation,
      browsers,
      q,
      suspendSeller: (seller_id, reason) =>
        suspendSellerWorkflow(container).run({ input: { seller_id, reason } }),
    })
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.select(organizations[0].name,"owner")
    const keyHeaders={"x-publishable-api-key":b22PublishableKey.token}
    assert.equal((await q(`select count(*)::int n from order_group
      where cart_id=$1`,[betaTwoSellerCart.id]))[0].n,0)
    const tryNativeCompletion=async(actor:B06Chrome,
      additionalHeaders:Record<string,string>={})=>actor.eval(`(async()=>{
      const response=await fetch(${JSON.stringify(nativeCompletePath)},{
        method:"POST",headers:${JSON.stringify(additionalHeaders)}
      })
      return {status:response.status,body:await response.json()}
    })()`)
    const missingKey=await tryNativeCompletion(reviewer)
    assert.equal(missingKey.status,400,
      "No-key request should fail Medusa's publishable-key preflight")
    assert.equal(missingKey.body?.type,"not_allowed")
    assert.match(missingKey.body?.message??"",/Publishable API key required/)
    for(const actor of [reviewer,browser]){
      const denied=await tryNativeCompletion(actor,keyHeaders)
      assert.equal(denied.status,401,
        "Native checkout with valid Store key returned "+denied.status+
        "; body="+JSON.stringify(denied.body).slice(0,380)+
        "; only the personal ingress denial proves checkout is closed")
      assert.deepEqual(denied.body,{
        message:"Personal session ingress required"
      })
    }
    const forgedNative=await tryNativeCompletion(reviewer,{
      ...keyHeaders,authorization:"Bearer b22-untrusted-not-a-token"
    })
    assert.equal(forgedNative.status,401,
      "An unverified native credential cannot enter the order writer")
    assert.deepEqual(forgedNative.body,{
      message:"Personal session ingress required"
    })
    assert.equal((await q(`select count(*)::int n from order_group
      where cart_id=$1`,[betaTwoSellerCart.id]))[0].n,0,
      "No OrderGroup is created by a denied checkout attempt")
    const afterDenied=await cartService.retrieveCart(betaTwoSellerCart.id,{
      relations:["items"]
    })
    assert.equal(afterDenied.completed_at,null)
    assert.equal(afterDenied.items?.length,2)
    assert.equal((await readNativeCart(betaScopeUrl)).status,200,
      "A denied native checkout must not damage valid read-only Buyer scope")
    process.stdout.write("PASS B22 Mercur native split-order POST ingress: real Buyer/Owner/forged Bearer 401, zero OrderGroups, unchanged two-item Cart; no payment or checkout writer\n")

    // Mercur 2.3.7 processPaymentWorkflow can capture BEFORE the split-order
    // validate hook. Verify the active native HTTP callback boundary itself
    // (not only the public frontdoor), without a provider session or money.
    const callbackPath="/hooks/payment/pp_system_default"
    const callbackOrigin="http://127.0.0.1:"+nativePort
    for(const authorization of [undefined,"Bearer b22-untrusted-not-a-token"]){
      const callbackResponse=await fetch(callbackOrigin+callbackPath,{
        method:"POST",headers:{"content-type":"application/json",
          ...(authorization?{authorization}:{})},
        body:JSON.stringify({b22_disposable_probe:true}),
        signal:AbortSignal.timeout(15000)
      })
      assert.equal(callbackResponse.status,403,
        "Native payment callback must fail closed before provider/workflow dispatch")
      assert.deepEqual(await callbackResponse.json(),
        {message:"Payment callback is not enabled"})
    }
    const chromeCallback=await reviewer.eval(`(async()=>{
      const response=await fetch('/hooks/payment/pp_system_default',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({b22_disposable_probe:true})
      })
      return {status:response.status,body:await response.json()}
    })()`)
    assert.equal(chromeCallback.status,403,
      "Signed-in Chrome must not enable the native payment callback")
    assert.deepEqual(chromeCallback.body,
      {message:"Payment callback is not enabled"})
    assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
      [betaTwoSellerCart.id]))[0].n,0,
      "Denied callback cannot create an OrderGroup")
    const {data:callbackPaymentLinks}=await query.graph({
      entity:"cart_payment_collection",fields:["payment_collection_id"],
      filters:{cart_id:betaTwoSellerCart.id}
    })
    assert.equal(callbackPaymentLinks.length,0,
      "Denied callback cannot attach a Cart payment collection")
    assert.equal((await cartService.retrieveCart(betaTwoSellerCart.id)).completed_at,
      null,"Denied callback must preserve the native open Cart")
    process.stdout.write("\nPASS B22 Chrome: native private HTTP and signed-in HTTPS payment callbacks return 403; Cart open, zero OrderGroup and payment links; no provider/capture\n")


    const betaSellerBlock=async(action:"block"|"unblock",
      sellerOrg:string,sellerId:string)=>browser.eval(`(async()=>{
        const session=await(await fetch('/personal/session')).json()
        const response=await fetch('/organization/store-buyer-blocks',{
          method:'POST',headers:{'content-type':'application/json',
            'x-csrf-token':session.csrf_token},
          body:JSON.stringify(${JSON.stringify({
            action,organization_id:sellerOrg,seller_id:sellerId,
            buyer_organization_id:organizations[1].id
          })})
        })
        return {status:response.status,body:await response.json()}
      })()`)
    assert.equal((await betaSellerBlock("block",organizations[0].id,
      gammaSellerId)).status,403,
      "Alpha Owner scope cannot issue Gamma Store's policy")
    const wrongBetaIssuer=await reviewer.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      return (await fetch('/organization/store-buyer-blocks',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          action:"block",organization_id:sellerGamma.id,
          seller_id:gammaSellerId,
          buyer_organization_id:organizations[1].id
        })})
      })).status
    })()`)
    assert.equal(wrongBetaIssuer,403,
      "Buyer Organization Owner and staff may not control Gamma Seller policy")
    const activeBetaBlocks=async()=>{
      const [row]=await q(`select count(*)::int n
        from da_store_buyer_organization_block
        where buyer_organization_id=$1 and revoked_at is null`,
        [organizations[1].id])
      return row.n as number
    }
    assert.equal(await activeBetaBlocks(),0)
    assert.equal((await betaSellerBlock("block",organizations[0].id,
      ownerStoreId)).status,200)
    assert.equal(await activeBetaBlocks(),1)
    assert.equal((await readNativeCart(betaScopeUrl)).status,403)
    // Alpha's earlier two-Store cart has its second Seller deliberately
    // suspended. Its native Customer/Organization ownership preflight still
    // works; do NOT expect sellable Seller scope from a suspended Store.
    const alphaBuyerPreflight=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id))
    assert.equal(alphaBuyerPreflight.status,200)
    assert.equal(alphaBuyerPreflight.body.organization_attributed,true)
    assert.equal((await q(`select count(*)::int n from
      da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is null`,
      [organizations[0].id]))[0].n,0,
      "Beta-only Store policy must not create a block on Buyer Alpha")
    assert.equal((await betaSellerBlock("block",sellerGamma.id,
      gammaSellerId)).status,200)
    assert.equal(await activeBetaBlocks(),2)
    assert.equal((await betaSellerBlock("unblock",organizations[0].id,
      ownerStoreId)).status,200)
    assert.equal(await activeBetaBlocks(),1)
    assert.equal((await readNativeCart(betaScopeUrl)).status,403,
      "Gamma Store's Beta block survives Alpha Store's independent unblock")
    assert.equal((await betaSellerBlock("unblock",sellerGamma.id,
      gammaSellerId)).status,200)
    assert.equal(await activeBetaBlocks(),0)
    assert.deepEqual((await readNativeCart(betaScopeUrl)).body,
      betaOpenScope.body)
    assert.equal((await cartService.retrieveCart(betaTwoSellerCart.id,{
      relations:["items"]
    })).items?.length,2,
      "No partial Cart mutation across separate seller companies")
    const [history]=await q(`select count(*)::int n
      from da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is not null`,
      [organizations[1].id])
    assert.equal(history.n,2)
    assert.equal((await q(`select organization_id from
      da_buyer_cart_attribution where cart_id=$1`,
      [betaTwoSellerCart.id]))[0].organization_id,organizations[1].id)
    process.stdout.write("PASS B22 Alpha/Gamma separate legal Seller Organizations and Beta legal Buyer: two native Offers/Cart, two platform-approved Owner-origin links, wrong issuer 403, each Store block denies full scope, cross-Buyer isolation, independent unblock and audit history, checkout closed\n")
    // Prepare a real, fully authorized Beta cart against Gamma while Beta buyer.purchase is still active.
    // The same cart will be completed only after the subsequent real Owner revocation.
    const hookProbeSku="B22-HOOK-REVOKED-GRANT-"+rand
    const {result:[hookProbeOffer]}=await createOffersWorkflow(container).run({
      input:{offers:[{
        seller_id:gammaSellerId,created_by:member.id,sku:hookProbeSku,
        variant_id:variant.id,shipping_profile_id:b22Profile.id,
        inventory_items:[{sku:hookProbeSku,stock_levels:[]}],
        prices:[{amount:0,currency_code:"eur"}],
        manage_inventory:false,allow_backorder:true
      }]}
    })
    assert.match(hookProbeOffer.id,/^offer_[A-Za-z0-9_-]+$/)
    assert.equal(hookProbeOffer.seller_id,gammaSellerId)
    const hookProbeSeller=await native.listSellers({id:gammaSellerId})
    assert.equal(hookProbeSeller.length,1)
    assert.equal(hookProbeSeller[0].status,"open")
    assert.ok(hookProbeSeller[0].approved_at)
    const hookProbeCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(hookProbeCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:hookProbeCart.id,
      items:[{variant_id:variant.id,offer_id:hookProbeOffer.id,quantity:1,
        requires_shipping:true,metadata:{offer_id:hookProbeOffer.id}} as any]
    }})
    const {data:hookProbeBefore}=await query.graph({
      entity:"cart",fields:["id","total","completed_at","customer.id",
        "items.id","items.offer.id","items.offer.seller_id"],
      filters:{id:hookProbeCart.id}
    })
    assert.equal(hookProbeBefore.length,1)
    assert.equal(hookProbeBefore[0].customer?.id,nativeCustomer.id)
    assert.equal(Number(hookProbeBefore[0].total),0)
    assert.equal(hookProbeBefore[0].completed_at,null)
    assert.equal(hookProbeBefore[0].items.length,1)
    assert.equal(hookProbeBefore[0].items[0].offer?.id,hookProbeOffer.id)
    assert.equal(hookProbeBefore[0].items[0].offer?.seller_id,gammaSellerId)
    const hookProbeClaim=await claimCart(organizations[1].id,hookProbeCart.id)
    assert.equal(hookProbeClaim.status,200)
    assert.equal(hookProbeClaim.body.organization_id,organizations[1].id)
    assert.equal(hookProbeClaim.body.checkout_ready,false)
    const hookProbeAttribution=await q(`select a.person_id,a.customer_id,a.organization_id,
      e.action,x.id as outbox_id from da_buyer_cart_attribution a
      join da_audit_event e on e.id=a.source_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where a.cart_id=$1`,[hookProbeCart.id])
    assert.equal(hookProbeAttribution.length,1)
    assert.equal(hookProbeAttribution[0].person_id,B.person)
    assert.equal(hookProbeAttribution[0].customer_id,nativeCustomer.id)
    assert.equal(hookProbeAttribution[0].organization_id,organizations[1].id)
    assert.equal(hookProbeAttribution[0].action,"organization.buyer_cart_attributed")
    assert.equal(await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Before revocation L must allow the exact attributed Beta→Gamma cart")
    // On THIS disposable Medusa/PG16 execution only, narrow the trusted
    // default Owner role policy, without altering Member grants or DB data.
    // HTTP and final one-statement checkout L must both deny the same
    // otherwise-eligible Cart; the old policy is restored in finally.
    const priorBuyerOwnerActions=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="products.edit"
      const narrowed=await readNativeCart(buyerCart(organizations[1].id,hookProbeCart.id))
      assert.equal(narrowed.status,200,"Protected Owner purchase cannot be narrowed by deployment")
      assert.equal(await foundation.authorizeBuyerCheckout(
        hookProbeCart.id,nativeCustomer.id,[gammaSellerId]
      ),true,"Final checkout L retains fixed protected Owner entitlement")
      assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
        [hookProbeCart.id]))[0].n,0)
    }finally{
      if(priorBuyerOwnerActions===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=priorBuyerOwnerActions
    }
    assert.equal(await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Restored approved role default must allow the same attributed Cart")
    process.stdout.write("PASS B22 Owner role policy: fixed buyer.purchase keeps eligible HTTPS and PG16 checkout L despite legacy setting; zero OrderGroup\n")
    process.stdout.write("PASS B22 pre-revocation control: real Customer + immutable Beta Cart attribution + approved Gamma Store + active buyer.purchase passes Foundation L; zero-value Cart remains open\n")
    // A real Owner's Store-specific Buyer Organization block must deny the
    // native Mercur completion at L, not only the read-only Seller scope.
    // Restore only this task-owned block before the separate permission race.
    const gammaBlock=await betaSellerBlock("block",sellerGamma.id,gammaSellerId)
    assert.equal(gammaBlock.status,200,"Gamma Owner Store block via authenticated Chrome")
    assert.equal(await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,nativeCustomer.id,[gammaSellerId]
    ),false,"Store Buyer Organization block committed before L must deny")
    const storeBlockRun=await completeCartWithSplitOrdersWorkflow(container).run({
      input:{cart_id:hookProbeCart.id},throwOnError:false
    })
    const storeBlockError=(storeBlockRun.errors??[]).map((entry:any)=>
      String(entry.error?.message??entry.error??entry.message??"")).join("\n")
    assert.match(storeBlockError,/B22_CHECKOUT_AUTHORIZATION_DENIED/,
      "Native Mercur validate must reject blocked Buyer before OrderGroup creation")
    assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
      [hookProbeCart.id]))[0].n,0)
    const {data:blockOrderLinks}=await query.graph({
      entity:"order_cart",fields:["order_id"],filters:{cart_id:hookProbeCart.id}
    })
    const {data:blockPaymentLinks}=await query.graph({
      entity:"cart_payment_collection",fields:["payment_collection_id"],
      filters:{cart_id:hookProbeCart.id}
    })
    assert.equal(blockOrderLinks.length,0)
    assert.equal(blockPaymentLinks.length,0)
    assert.equal((await cartService.retrieveCart(hookProbeCart.id)).completed_at,
      null,"Blocked Store cannot complete previously valid Cart")
    assert.equal((await betaSellerBlock("unblock",sellerGamma.id,gammaSellerId)).status,200)
    assert.equal(await foundation.authorizeBuyerCheckout(
      hookProbeCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Unblock restores L eligibility only while buyer.purchase remains valid")
    process.stdout.write("\nPASS B22 real Mercur validate: real Chrome Gamma Store Buyer block denies attributed Beta Cart before OrderGroup/Order/payment writes; unblock restores L without completing Cart\n")

    // Positive native split-order proof ONLY inside this pre-authorized
    // disposable CI database. Zero-value, non-shipping, no provider or payment
    // collection. Do not expose the native checkout writer to a visitor.
    const zeroOrderCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(zeroOrderCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:zeroOrderCart.id,
      items:[{variant_id:variant.id,offer_id:hookProbeOffer.id,
        quantity:1,requires_shipping:false,
        metadata:{offer_id:hookProbeOffer.id}} as any]
    }})
    const {data:zeroCartBefore}=await query.graph({
      entity:"cart",fields:["id","total","completed_at","customer.id",
        "items.id","items.requires_shipping","items.offer.id",
        "items.offer.seller_id"],
      filters:{id:zeroOrderCart.id}
    })
    assert.equal(zeroCartBefore.length,1)
    assert.equal(Number(zeroCartBefore[0].total),0)
    assert.equal(zeroCartBefore[0].completed_at,null)
    assert.equal(zeroCartBefore[0].customer?.id,nativeCustomer.id)
    assert.equal(zeroCartBefore[0].items.length,1)
    assert.equal(zeroCartBefore[0].items[0].requires_shipping,false,
      "Task-only no-shipping Cart cannot silently require shipping")
    assert.equal(zeroCartBefore[0].items[0].offer?.id,hookProbeOffer.id)
    assert.equal(zeroCartBefore[0].items[0].offer?.seller_id,gammaSellerId)
    const zeroClaim=await claimCart(organizations[1].id,zeroOrderCart.id)
    assert.equal(zeroClaim.status,200)
    assert.equal(zeroClaim.body.checkout_ready,false,
      "This internal proof never authorizes visitor checkout")
    assert.equal(await foundation.authorizeBuyerCheckout(
      zeroOrderCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Real Foundation L must authorize the positive synthetic Cart")
    const zeroGroupResult=await completeCartWithSplitOrdersWorkflow(container).run({
      input:{cart_id:zeroOrderCart.id},throwOnError:false
    })
    assert.equal(zeroGroupResult.errors?.length??0,0,
      "Native split-order must complete the authorized zero-total Cart")
    const zeroOrderGroupId=zeroGroupResult.result?.order_group_id
    assert.equal(typeof zeroOrderGroupId,"string")
    const zeroGroupRows=await q("select id from order_group where cart_id=$1",
      [zeroOrderCart.id])
    assert.equal(zeroGroupRows.length,1)
    assert.equal(zeroGroupRows[0].id,zeroOrderGroupId)
    const {data:zeroOrderLinks}=await query.graph({
      entity:"order_cart",fields:["order_id"],
      filters:{cart_id:zeroOrderCart.id}
    })
    assert.equal(zeroOrderLinks.length,1,
      "One approved Gamma Seller creates exactly one native Order")
    assert.match(zeroOrderLinks[0].order_id,/^order_[A-Za-z0-9_-]+$/)
    const {data:zeroPaymentLinks}=await query.graph({
      entity:"cart_payment_collection",fields:["payment_collection_id"],
      filters:{cart_id:zeroOrderCart.id}
    })
    assert.equal(zeroPaymentLinks.length,0,
      "Zero-total proof must not create payment collection or capture")
    const completedZeroCart=await cartService.retrieveCart(zeroOrderCart.id)
    assert.ok(completedZeroCart.completed_at,
      "Native Cart completion must persist after successful OrderGroup")
    assert.equal(completedZeroCart.customer_id,nativeCustomer.id)
    const zeroAttribution=await q("select organization_id,customer_id from da_buyer_cart_attribution where cart_id=$1",
      [zeroOrderCart.id])
    assert.equal(zeroAttribution.length,1)
    assert.equal(zeroAttribution[0].organization_id,organizations[1].id)
    assert.equal(zeroAttribution[0].customer_id,nativeCustomer.id)
    process.stdout.write("PASS B22 Chrome: authorized zero-value native Mercur split-order persisted one OrderGroup/Order and completed Cart with immutable Beta attribution; no payment or visitor checkout\n")

    // Reuse this one already completed, attributed zero-amount OrderGroup.
    // New historical-reader acceptance performs only HTTPS GET and real
    // Chrome keyboard navigation; no second checkout, capture or SQL write.
    await runBuyerOrderHistorySuite({
      buyer: reviewer,
      buyerOrg: { id: organizations[1].id, name: organizations[1].name },
      orderGroupId: zeroOrderGroupId as string,
      cartId: zeroOrderCart.id,
      nativeCustomerId: nativeCustomer.id,
      q,
      container,
      cartService,
      nativeCustomer,
      region,
      market,
      b22Profile,
      member,
      rand,
      ownerStoreId,
      secondaryVariant,
      hookProbeOffer,
      variant,
      gammaSellerId,
      query,
      claimCart,
      foundation,
      native,
      secondOwnerStoreId,
    })

    // Native Medusa system provider is an in-memory simulator. All writes
    // are in this preauthorized random disposable CI database; no external
    // payment, HTTP checkout route, provider configuration or payout.
    const paymentService=container.resolve("payment")
    const systemProviders=await paymentService.listPaymentProviders({
      id:"pp_system_default",is_enabled:true
    })
    assert.equal(systemProviders.length,1,
      "Only the built-in system simulator is allowed in this acceptance")
    await updateRegionsWorkflow(container).run({input:{
      selector:{id:region.id},
      update:{payment_providers:["pp_system_default"]}
    }})
    const paidCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(paidCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:paidCart.id,
      items:[{variant_id:secondaryVariant.id,offer_id:gammaOffer.id,
        quantity:1,requires_shipping:false,
        metadata:{offer_id:gammaOffer.id}} as any]
    }})
    const {data:[paidCartGraph]}=await query.graph({
      entity:"cart",fields:["id","total","completed_at","customer.id",
        "items.id","items.requires_shipping","items.offer.id",
        "items.offer.seller_id"],filters:{id:paidCart.id}
    })
    assert.ok(Number(paidCartGraph.total)>0,"Simulator must exercise payable Cart")
    assert.equal(paidCartGraph.completed_at,null)
    assert.equal(paidCartGraph.customer?.id,nativeCustomer.id)
    assert.equal(paidCartGraph.items.length,1)
    assert.equal(paidCartGraph.items[0].requires_shipping,false)
    assert.equal(paidCartGraph.items[0].offer?.seller_id,gammaSellerId)
    await q("update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'")
    const paidClaim=await claimCart(organizations[1].id,paidCart.id)
    assert.equal(paidClaim.status,200)
    assert.equal(paidClaim.body.checkout_ready,false,
      "No visitor checkout authority is granted by the simulator")
    assert.equal(await foundation.authorizeBuyerCheckout(
      paidCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Payable Cart must pass the real fresh Foundation decision")
    const {result:payCollection}=await createPaymentCollectionForCartWorkflow(
      container).run({input:{cart_id:paidCart.id}})
    assert.ok(payCollection.id)
    const {result:paySession}=await createPaymentSessionsWorkflow(
      container).run({input:{
        payment_collection_id:payCollection.id,
        provider_id:"pp_system_default"
      }})
    assert.equal(paySession.provider_id,"pp_system_default")
    const simulatedAuthorization=await paymentService.authorizePaymentSession(
      paySession.id,{})
    assert.ok(simulatedAuthorization?.id,
      "Existing payment module must produce pre-order authorization")
    const authorizedSession=await paymentService.retrievePaymentSession(
      paySession.id,{relations:["payment","payment.captures"]}
    )
    assert.equal(authorizedSession.status,"authorized")
    assert.equal(authorizedSession.payment?.id,simulatedAuthorization.id)
    assert.equal(authorizedSession.payment?.captures?.length??0,0,
      "Authorization must not automatically capture before B22 L")
    const payableOrderRun=await completeCartWithSplitOrdersWorkflow(
      container).run({input:{cart_id:paidCart.id},throwOnError:false})
    assert.equal(payableOrderRun.errors?.length??0,0,
      "Native Mercur must accept an already-authorized simulated session")
    const payableGroups=await q(
      "select id from order_group where cart_id=$1",[paidCart.id])
    assert.equal(payableGroups.length,1)
    assert.equal(payableGroups[0].id,payableOrderRun.result?.order_group_id)
    const {data:payableOrderLinks}=await query.graph({
      entity:"order_cart",fields:["order_id"],filters:{cart_id:paidCart.id}
    })
    assert.equal(payableOrderLinks.length,1)
    const beforeCapture=await paymentService.retrievePayment(
      simulatedAuthorization.id,{relations:["captures"]}
    )
    assert.equal(beforeCapture.captures?.length??0,0,
      "Native order acceptance must precede any simulated capture")
    assert.ok((await cartService.retrieveCart(paidCart.id)).completed_at,
      "Payable Cart must be completed before capture")
    const {result:capturedSimulation}=await capturePaymentWorkflow(
      container).run({input:{payment_id:simulatedAuthorization.id}})
    assert.equal(capturedSimulation.id,simulatedAuthorization.id)
    const afterCapture=await paymentService.retrievePayment(
      simulatedAuthorization.id,{relations:["captures"]}
    )
    assert.equal(afterCapture.captures?.length,1,
      "Only one system-provider capture is recorded after Order")
    assert.ok(afterCapture.captured_at)
    const paidAttribution=await q(
      "select organization_id,customer_id from da_buyer_cart_attribution where cart_id=$1",
      [paidCart.id])
    assert.equal(paidAttribution.length,1)
    assert.equal(paidAttribution[0].organization_id,organizations[1].id)
    assert.equal(paidAttribution[0].customer_id,nativeCustomer.id)
    process.stdout.write("\nPASS B22 native payment simulation: system provider authorized before L/order; native Mercur persisted single OrderGroup/Order; only then system capture recorded; no external payment, callback or visitor checkout\n")

    // Mercur stores the split-cart workflow with idempotent:false. Prove that
    // another native invocation cannot create a second order or charge an
    // already-completed Cart. This is serial retry, not concurrent callback
    // replay; the simulated provider has no external financial side effect.
    const replayCompletedPaidCart=await completeCartWithSplitOrdersWorkflow(
      container).run({input:{cart_id:paidCart.id},throwOnError:false})
    const replayCompletedErrors=(replayCompletedPaidCart.errors??[]).map(
      (entry:any)=>String(entry.error?.message??entry.error??entry.message??"")
    ).join("\n")
    assert.match(replayCompletedErrors,/B22_CHECKOUT_AUTHORIZATION_DENIED/,
      "Completed Cart must be rejected by the native B22 validate hook")
    const repeatedGroups=await q(
      "select id from order_group where cart_id=$1",[paidCart.id])
    assert.equal(repeatedGroups.length,1,"Completed Cart replay cannot add Group")
    assert.equal(repeatedGroups[0].id,payableGroups[0].id)
    const {data:repeatedOrderLinks}=await query.graph({
      entity:"order_cart",fields:["order_id"],filters:{cart_id:paidCart.id}
    })
    assert.equal(repeatedOrderLinks.length,1,
      "Completed Cart replay cannot add a duplicate native Order")
    assert.equal(repeatedOrderLinks[0].order_id,payableOrderLinks[0].order_id)
    const replayedPayment=await paymentService.retrievePayment(
      simulatedAuthorization.id,{relations:["captures"]}
    )
    assert.equal(replayedPayment.captures?.length,1,
      "Completed Cart retry must leave exactly one prior capture")
    assert.equal(replayedPayment.captured_at?.valueOf(),
      afterCapture.captured_at?.valueOf())
    assert.ok((await cartService.retrieveCart(paidCart.id)).completed_at)
    process.stdout.write("\nPASS B22 native completed Cart retry: second Mercur split-order invocation denied; original OrderGroup/Order and single system-provider capture unchanged\n")


    // Pre-authorized but NOT capturable: the real Chrome Gamma Owner blocks
    // Beta before Mercur's L. The system provider has no external effects.
    // This is the paid-cart negative counterpart of the positive sequence.
    const deniedPaidCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(deniedPaidCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:deniedPaidCart.id,
      items:[{variant_id:secondaryVariant.id,offer_id:gammaOffer.id,
        quantity:1,requires_shipping:false,
        metadata:{offer_id:gammaOffer.id}} as any]
    }})
    const {data:[deniedPaidGraph]}=await query.graph({
      entity:"cart",fields:["id","total","customer.id","items.id",
        "items.offer.seller_id"],filters:{id:deniedPaidCart.id}
    })
    assert.ok(Number(deniedPaidGraph.total)>0)
    assert.equal(deniedPaidGraph.customer?.id,nativeCustomer.id)
    assert.equal(deniedPaidGraph.items.length,1)
    assert.equal(deniedPaidGraph.items[0].offer?.seller_id,gammaSellerId)
    const deniedPaidClaim=await claimCart(organizations[1].id,deniedPaidCart.id)
    assert.equal(deniedPaidClaim.status,200)
    assert.equal(deniedPaidClaim.body.checkout_ready,false)
    assert.equal(await foundation.authorizeBuyerCheckout(
      deniedPaidCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Paid-cart negative control must start with valid L")
    const {result:deniedPaymentCollection}=
      await createPaymentCollectionForCartWorkflow(container).run({
        input:{cart_id:deniedPaidCart.id}
      })
    const {result:deniedPaymentSession}=
      await createPaymentSessionsWorkflow(container).run({input:{
        payment_collection_id:deniedPaymentCollection.id,
        provider_id:"pp_system_default"
      }})
    const deniedAuthorization=await paymentService.authorizePaymentSession(
      deniedPaymentSession.id,{})
    assert.ok(deniedAuthorization?.id)
    assert.equal((await paymentService.retrievePayment(
      deniedAuthorization.id,{relations:["captures"]}
    )).captures?.length??0,0)
    assert.equal((await betaSellerBlock("block",sellerGamma.id,gammaSellerId)).status,200)
    try{
      assert.equal(await foundation.authorizeBuyerCheckout(
        deniedPaidCart.id,nativeCustomer.id,[gammaSellerId]
      ),false,"Owner Store block committed before L must reject authorized Cart")
      const rejectedPaidRun=await completeCartWithSplitOrdersWorkflow(
        container).run({input:{cart_id:deniedPaidCart.id},throwOnError:false})
      const rejectedPaidMessage=(rejectedPaidRun.errors??[]).map((entry:any)=>
        String(entry.error?.message??entry.error??entry.message??"")).join("\n")
      assert.match(rejectedPaidMessage,/B22_CHECKOUT_AUTHORIZATION_DENIED/,
        "Native Mercur L must reject a pre-authorized blocked Buyer")
      assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
        [deniedPaidCart.id]))[0].n,0)
      const {data:deniedOrderLinks}=await query.graph({
        entity:"order_cart",fields:["order_id"],filters:{cart_id:deniedPaidCart.id}
      })
      assert.equal(deniedOrderLinks.length,0)
      const unchangedPayment=await paymentService.retrievePayment(
        deniedAuthorization.id,{relations:["captures"]}
      )
      assert.equal(unchangedPayment.captures?.length??0,0,
        "No capture before or after failed B22 native checkout")
      assert.equal(unchangedPayment.captured_at??null,null)
      assert.equal((await cartService.retrieveCart(deniedPaidCart.id)).completed_at,
        null,"Failed paid Cart must remain open")
      const deniedAttribution=await q(
        "select organization_id,customer_id from da_buyer_cart_attribution where cart_id=$1",
        [deniedPaidCart.id])
      assert.equal(deniedAttribution.length,1)
      assert.equal(deniedAttribution[0].organization_id,organizations[1].id)
      assert.equal(deniedAttribution[0].customer_id,nativeCustomer.id)
    }finally{
      assert.equal((await betaSellerBlock("unblock",sellerGamma.id,gammaSellerId)).status,200)
    }
    process.stdout.write("\nPASS B22 native payment denial: pre-authorized system-provider Cart blocked by real Store Owner before L; Mercur rejected with zero OrderGroup/Order/capture and preserved immutable Buyer attribution\n")

    // POST-L cutoff: the native Mercur order-group INSERT can be paused by
    // a task-owned PostgreSQL SHARE table lock without blocking earlier
    // SELECTs. A WAITING RowExclusiveLock proves validate/L has finished.
    // Real Chrome Owner commits Store block during that pause; checkout
    // must finish because the Product Owner's L cutoff was already crossed.
    // Zero-value cart only; no payment session, capture, provider or payout.
    const postLCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(postLCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:postLCart.id,
      items:[{variant_id:variant.id,offer_id:hookProbeOffer.id,
        quantity:1,requires_shipping:false,
        metadata:{offer_id:hookProbeOffer.id}} as any]
    }})
    const {data:[postLGraph]}=await query.graph({
      entity:"cart",fields:["id","total","customer.id","completed_at",
        "items.id","items.offer.seller_id"],filters:{id:postLCart.id}
    })
    assert.equal(Number(postLGraph.total),0)
    assert.equal(postLGraph.customer?.id,nativeCustomer.id)
    assert.equal(postLGraph.completed_at,null)
    assert.equal(postLGraph.items.length,1)
    assert.equal(postLGraph.items[0].offer?.seller_id,gammaSellerId)
    const postLClaim=await claimCart(organizations[1].id,postLCart.id)
    assert.equal(postLClaim.status,200)
    assert.equal(postLClaim.body.checkout_ready,false)
    assert.equal(await foundation.authorizeBuyerCheckout(
      postLCart.id,nativeCustomer.id,[gammaSellerId]
    ),true,"Post-L cutoff control must start with a valid Buyer")
    const postLBarrier=new Client({connectionString:u.toString()})
    await postLBarrier.connect()
    let postLBarrierHeld=false
    let postLStoreBlocked=false
    let pendingPostLCheckout:Promise<{run?:any;error?:string}>|undefined
    try{
      await postLBarrier.query("BEGIN")
      postLBarrierHeld=true
      const postLBarrierPid=(await postLBarrier.query(
        "select pg_backend_pid()::int as pid"
      )).rows[0].pid as number
      await postLBarrier.query("LOCK TABLE order_group IN SHARE MODE")
      pendingPostLCheckout=completeCartWithSplitOrdersWorkflow(
        container).run({input:{cart_id:postLCart.id},throwOnError:false}).then(
          (run:any)=>({run}),(error:unknown)=>({error:String(error)})
        )
      await until(async()=>{
        const rows=await q(`select count(*)::int n from pg_locks l
          where l.locktype='relation' and l.relation='order_group'::regclass
            and l.mode='RowExclusiveLock' and l.granted=false
            and l.pid<>$1`,[postLBarrierPid])
        return rows[0].n===1
      },19000,"B22 native OrderGroup INSERT waits AFTER real validate L")
      assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
        [postLCart.id]))[0].n,0,
        "Paused post-L workflow must not yet have an OrderGroup")
      const postLBlock=await betaSellerBlock("block",sellerGamma.id,gammaSellerId)
      assert.equal(postLBlock.status,200,"Real Chrome Owner block after L")
      postLStoreBlocked=true
      assert.equal(await foundation.authorizeBuyerCheckout(
        postLCart.id,nativeCustomer.id,[gammaSellerId]
      ),false,"Next L must see the later committed Store block")
      await postLBarrier.query("ROLLBACK")
      postLBarrierHeld=false
      const completedPostL=await pendingPostLCheckout
      assert.equal(completedPostL.error,undefined)
      assert.equal(completedPostL.run?.errors?.length??0,0,
        "Native checkout already past L must not be retroactively denied")
      const postLGroups=await q("select id from order_group where cart_id=$1",
        [postLCart.id])
      assert.equal(postLGroups.length,1)
      assert.equal(postLGroups[0].id,completedPostL.run?.result?.order_group_id)
      const {data:postLOrderLinks}=await query.graph({
        entity:"order_cart",fields:["order_id"],filters:{cart_id:postLCart.id}
      })
      assert.equal(postLOrderLinks.length,1)
      assert.ok((await cartService.retrieveCart(postLCart.id)).completed_at)
      const {data:postLPaymentLinks}=await query.graph({
        entity:"cart_payment_collection",fields:["payment_collection_id"],
        filters:{cart_id:postLCart.id}
      })
      assert.equal(postLPaymentLinks.length,0,
        "Post-L zero-value checkout must not create a payment collection")
      const postLAttribution=await q(
        "select organization_id,customer_id from da_buyer_cart_attribution where cart_id=$1",
        [postLCart.id])
      assert.equal(postLAttribution.length,1)
      assert.equal(postLAttribution[0].organization_id,organizations[1].id)
      assert.equal(postLAttribution[0].customer_id,nativeCustomer.id)
    }finally{
      if(postLBarrierHeld)await postLBarrier.query("ROLLBACK")
      await postLBarrier.end()
      if(pendingPostLCheckout)await pendingPostLCheckout
      if(postLStoreBlocked)
        assert.equal((await betaSellerBlock("unblock",sellerGamma.id,gammaSellerId)).status,200)
    }
    process.stdout.write("\nPASS B22 post-L cutoff: native OrderGroup INSERT waited after validate L, real Chrome Store block committed during wait; checkout persisted one OrderGroup/Order with unchanged Buyer and zero payment; later L denied\n")

    // Native Mercur already acquires a per-Cart lock and checks the existing
    // OrderGroup. Two independent workflow invocations must not create two
    // orders even when the first is demonstrably past L and waiting to INSERT.
    // Only task-owned zero-total Cart/PG16 are used; no provider or capture.
    const concurrentCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    await cartService.updateCarts(concurrentCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    await addToCartWorkflow(container).run({input:{
      cart_id:concurrentCart.id,
      items:[{variant_id:variant.id,offer_id:hookProbeOffer.id,
        quantity:1,requires_shipping:false,
        metadata:{offer_id:hookProbeOffer.id}} as any]
    }})
    const {data:[concurrentCartGraph]}=await query.graph({
      entity:"cart",fields:["id","total","completed_at","customer.id",
        "items.id","items.offer.seller_id"],filters:{id:concurrentCart.id}
    })
    assert.equal(Number(concurrentCartGraph.total),0)
    assert.equal(concurrentCartGraph.completed_at,null)
    assert.equal(concurrentCartGraph.customer?.id,nativeCustomer.id)
    assert.equal(concurrentCartGraph.items.length,1)
    assert.equal(concurrentCartGraph.items[0].offer?.seller_id,gammaSellerId)
    const concurrentClaim=await claimCart(organizations[1].id,concurrentCart.id)
    assert.equal(concurrentClaim.status,200)
    assert.equal(concurrentClaim.body.checkout_ready,false)
    assert.equal(await foundation.authorizeBuyerCheckout(
      concurrentCart.id,nativeCustomer.id,[gammaSellerId]
    ),true)
    assert.equal(process.env.DOGRUADRES_B22_PG_LOCK_TEST,"true")
    const locking=container.resolve("locking")
    const probeKey="b22-pg-lock-probe:"+rand
    await locking.acquire(probeKey)
    assert.equal((await q("select count(*)::int n from locking where id=$1",
      [probeKey]))[0].n,1,"Native Medusa must use persisted Postgres locking")
    assert.equal(await locking.release(probeKey),true)
    assert.equal((await q("select count(*)::int n from locking where id=$1",
      [probeKey]))[0].n,0,"Task-only provider probe lock must be released")
    // The installed official PG provider persists acquire() locks in a table.
    // Test a short *expired* task-owned key, without a Cart, real worker crash,
    // or protected data. Expiry must not be mistaken for automatic recovery.
    const expiredProbeKey="b22-pg-expiry-probe:"+rand
    await locking.acquire(expiredProbeKey,{expire:1})
    try{
      const activeProbe=await q(
        "select owner_id,expiration>now() as active from locking where id=$1",
        [expiredProbeKey])
      assert.equal(activeProbe.length,1)
      assert.equal(activeProbe[0].owner_id,null)
      assert.equal(activeProbe[0].active,true)
      await until(async()=>{
        const expired=await q(
          "select expiration<=now() as expired from locking where id=$1",
          [expiredProbeKey])
        return expired.length===1 && expired[0].expired===true
      },5000,"B22 task-owned PostgreSQL lock TTL expiration")
      let attemptedReacquire=false
      try{
        await locking.acquire(expiredProbeKey,{expire:1})
        attemptedReacquire=true
      }catch(error){
        assert.match(String(error),/Failed to acquire lock/i,
          "Official Postgres provider must report expired-row conflict")
      }
      assert.equal(attemptedReacquire,false,
        "An expired provider row cannot currently be reacquired automatically")
      assert.equal((await q("select count(*)::int n from locking where id=$1",
        [expiredProbeKey]))[0].n,1,
        "Expired provider row persists without an explicit release")
    }finally{
      // In Medusa 2.21.2 release() deletes an expired row but returns false
      // because its TTL has elapsed. Verify actual deletion below instead.
      assert.equal(await locking.release(expiredProbeKey),false,
        "Expired scoped lock release reports elapsed lease")
    }
    assert.equal((await q("select count(*)::int n from locking where id=$1",
      [expiredProbeKey]))[0].n,0,
      "Only the task-owned expired probe row is deleted")
    process.stdout.write("\nPASS B22 PostgreSQL expired lock behavior: task-owned one-second lock remained after expiration and rejected reacquisition; only explicit scoped release cleared it; crash recovery is NOT proven\n")
    // Independent native Medusa process exits abnormally after acquire().
    // Never terminate a host process, protected worker or Cart transaction.
    const abandonedKey="b22-pg-process-exit:"+rand
    const exitedProvider=spawnSync("bun",[
      "run","medusa","exec","./integration-tests/postgres/store-ui.exec.ts"
    ],{
      cwd:process.cwd(),env:{...process.env,B22_ABRUPT_LOCK_TEST_KEY:abandonedKey},
      encoding:"utf8",timeout:45000,maxBuffer:1024*1024,stdio:["ignore","pipe","pipe"]
    })
    assert.ok(!exitedProvider.error && exitedProvider.status===86 &&
      String(exitedProvider.stdout??"").includes("B22_TASK_PROVIDER_LOCK_BEFORE_ABRUPT_EXIT"),
      "Independent disposable Medusa provider must acquire and exit 86; logs retained only in memory")
    try{
      assert.equal((await q("select count(*)::int n from locking where id=$1",
        [abandonedKey]))[0].n,1,"Exited provider left exact task-owned lock row")
      await until(async()=>{
        const row=await q("select expiration<=now() as expired from locking where id=$1",
          [abandonedKey])
        return row.length===1 && row[0].expired===true
      },5000,"B22 expired provider lock after abrupt process exit")
      let recovered=false
      try{
        await locking.acquire(abandonedKey,{expire:1})
        recovered=true
      }catch(error){
        assert.match(String(error),/Failed to acquire lock/i)
      }
      assert.equal(recovered,false,"Expired lock may not be assumed recoverable")
      assert.equal((await q("select count(*)::int n from locking where id=$1",
        [abandonedKey]))[0].n,1)
    }finally{
      // No Cart key and no global releaseAll: exact synthetic probe key only.
      await locking.release(abandonedKey)
    }
    assert.equal((await q("select count(*)::int n from locking where id=$1",
      [abandonedKey]))[0].n,0,"Synthetic lock cleanup scoped by exact key")
    process.stdout.write("\nOBSERVED B22 abrupt Medusa process exit: expired provider lock persists and rejects reacquisition; exact task-only cleanup; checkout recovery BLOCKED\n")
    // Only installed official Redis is tested: two isolated native processes,
    // no real Cart, order, payment, or production service.
    const redisKey="b22-redis-process-exit:"+rand
    const redisEnv:NodeJS.ProcessEnv={
      ...process.env,
      DOGRUADRES_B22_PG_LOCK_TEST:"false",
      DOGRUADRES_B22_REDIS_LOCK_TEST:"true",
      LOCKING_REDIS_URL:"redis://127.0.0.1:6379",
      B22_REDIS_PROBE_KEY:redisKey,
    }
    const cmd=["run","medusa","exec","./integration-tests/postgres/store-ui.exec.ts"]
    const firstRedis=spawnSync("bun",cmd,{
      cwd:process.cwd(),env:{...redisEnv,B22_REDIS_PROBE_MODE:"crash"},
      encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:45000,maxBuffer:1024*1024
    })
    assert.ok(!firstRedis.error&&firstRedis.status===86&&
      String(firstRedis.stdout??"").includes("B22_REDIS_NATIVE_LOCK_BEFORE_EXIT"),
      "B22 disposable Redis lock acquire and abrupt exit required")
    const secondRedis=spawnSync("bun",cmd,{
      cwd:process.cwd(),env:{...redisEnv,B22_REDIS_PROBE_MODE:"recover"},
      encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:65000,maxBuffer:1024*1024
    })
    assert.ok(!secondRedis.error&&secondRedis.status===0&&
      String(secondRedis.stdout??"").includes("B22_REDIS_NATIVE_LOCK_RECOVERED_AFTER_TTL"),
      "B22 native Redis must deny active key, then recover after expiry")
    process.stdout.write("\nPASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis\n")
  return {}
}
