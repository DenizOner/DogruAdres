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

export async function runQ2BuyerPurchaseRegionsAndPricelistSuite(input: Record<string, any>): Promise<Record<string, any>> {
  const {
    browser, reviewer, q, until, foundation, container, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate,
      cartService, customerCart, customerEmail, customerEnrollCounter, customerMfa, customerPassword, foreignCart, get, member, nativeCustomer, otp, restoreStorePriceGroupOwnerBrowser, selected, sellerGamma, submit, unapprovedStore,
  } = input
    // B22 buyer.purchase is Organization-scoped and NEVER inferred from
    // Owner/Member roles, native Customer or Store product permission.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.select(organizations[0].name,"owner")
    await browser.wait("!document.getElementById('buyer-grants-panel').hidden")
    const buyerBefore=await get('/organization/buyer-permissions?organization_id='+organizations[0].id)
    assert.equal(buyerBefore.status,200)
    assert.deepEqual(buyerBefore.body.grants,[],"Inherent Owner authority is not an issued grant")
    // Protected Owner is allowed to purchase without any separate grant.
    const ownerBuyerContext=await get('/organization/buyer-context?organization_id='+
      encodeURIComponent(organizations[0].id))
    assert.equal(ownerBuyerContext.status,200)

    assert.equal((await q(`select count(*)::int n from da_organization_buyer_permission
      where organization_id=$1`,[organizations[0].id]))[0].n,0)
    await browser.eval(`document.querySelector('#buyer-grants-form select[name=membership_id]').value=${JSON.stringify(alphaMember.id)}`)
    await browser.click('#buyer-grants-form button[value="grant"]')
    await until(async()=>{
      const rows=await q(`select id from da_organization_buyer_permission
        where person_id=$1 and organization_id=$2 and permission='buyer.purchase'
          and revoked_at is null`,[B.person,organizations[0].id])
      return rows.length===1
    },30000,"B22 real Chrome buyer permission issued")
    const [buyerGrant]=await q(`select id,source_audit_event_id,issued_by_person_id
      from da_organization_buyer_permission where person_id=$1
        and organization_id=$2 and revoked_at is null`,
      [B.person,organizations[0].id])
    assert.equal(buyerGrant.issued_by_person_id,A.person)
    assert.match(buyerGrant.id,/^dabpg_[A-Za-z0-9_-]+$/)
    const buyerProof=await q(`select e.action,e.actor_person_id,e.organization_id,
      e.target_id,x.id as outbox_id from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.id=$1 and e.new_values->>'grant_id'=$2
        and e.new_values->>'person_id'=$3
        and e.new_values->>'permission'='buyer.purchase'`,
      [buyerGrant.source_audit_event_id,buyerGrant.id,B.person])
    assert.equal(buyerProof.length,1)
    assert.equal(buyerProof[0].action,"organization.buyer_permission_granted")
    assert.equal(buyerProof[0].actor_person_id,A.person)
    assert.equal(buyerProof[0].organization_id,organizations[0].id)
    assert.equal(buyerProof[0].target_id,B.person)
    const buyerRequest={action:"grant",organization_id:organizations[0].id,
      membership_id:alphaMember.id}
    const repeatBuyer=await browser.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/buyer-permissions',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify(buyerRequest)})
      });return {status:response.status,body:await response.json()}
    })()`)
    assert.equal(repeatBuyer.status,200)
    assert.equal(repeatBuyer.body.grant_id,buyerGrant.id)
    assert.equal((await q(`select count(*)::int n from da_organization_buyer_permission
      where person_id=$1 and organization_id=$2`,
      [B.person,organizations[0].id]))[0].n,1)
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    const rejectedBuyer=await reviewer.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/buyer-permissions',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify(buyerRequest)})
      });return response.status
    })()`)
    assert.equal(rejectedBuyer,403,
      "Other Org Owner / platform staff cannot issue buyer.purchase in Alpha")
    const foreignBuyer=await reviewer.eval(`(async()=>{
      const response=await fetch('/organization/buyer-permissions?organization_id=${encodeURIComponent(organizations[0].id)}')
      return response.status
    })()`)
    assert.equal(foreignBuyer,403,"Non-Owner cannot enumerate buyer grants")
    // Before secondary dual proof the Alpha buyer grant is not sufficient
    // to establish which current native Customer belongs to Person B.
    const customerContext=(org:string)=>'/organization/buyer-context?organization_id='+
      encodeURIComponent(org)+'&customer=verified'
    const unlinkedCustomer=await reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(customerContext(organizations[0].id))})
      return r.status
    })()`)
    assert.equal(unlinkedCustomer,403,
      "buyer.purchase must not infer Customer from email, native registration or role")
    // Real primary Chrome session + real native secondary password/TOTP
    // via the existing supported dual-proof personal account link.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.openWorkspace("/personal")
    await reviewer.eval("document.querySelector('#link-account select[name=actor_type]').value='customer'")
    await reviewer.input("#link-account input[name=email]",customerEmail)
    await reviewer.input("#link-account input[name=password]",customerPassword)
    await reviewer.click("#link-account button")
    await reviewer.wait("!document.getElementById('link-confirm').hidden")
    await until(async()=>Math.floor(Date.now()/30000)>customerEnrollCounter,
      45000,"Customer TOTP challenge must not reuse enrollment window")
    await reviewer.input("#link-confirm input[name=code]",otp(customerMfa.secret))
    await reviewer.click("#link-confirm button")
    await reviewer.wait("document.getElementById('status').textContent==='Hesap bağlantısı tamamlandı'")
    const verifiedCustomerBinding=await q(`select actor_id,proof_reference
      from da_verified_actor_binding
      where person_id=$1 and actor_type='customer' and revoked_at is null`,
      [B.person])
    assert.equal(verifiedCustomerBinding.length,1)
    assert.equal(verifiedCustomerBinding[0].actor_id,nativeCustomer.id)
    assert.match(verifiedCustomerBinding[0].proof_reference,/^dual-proof:/)
    const secondaryLinks=await reviewer.eval(`(async()=>{
      const r=await fetch('/personal/links');
      const body=await r.json();
      return {status:r.status,bindings:body.bindings};
    })()`)
    assert.equal(secondaryLinks.status,200)
    assert.equal(secondaryLinks.bindings.filter((b:any)=>
      b.actor_type==='customer'&&b.actor_id===nativeCustomer.id&&
      b.is_primary===false&&b.revoked_at===null).length,1,
      "Independently linked Customer must remain a removable secondary")
    await reviewer.wait("document.querySelector('#bindings p')?.textContent.includes('Doğrulanmış ek müşteri hesabı') && document.querySelector('#bindings button')?.disabled===false")
    const readyCustomer=await reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(customerContext(organizations[0].id))})
      return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')}
    })()`)
    assert.equal(readyCustomer.status,200)
    assert.deepEqual(readyCustomer.body,{
      organization_id:organizations[0].id,
      status:"buyer_customer_verified",checkout_ready:false
    })
    assert.match(readyCustomer.cache,/no-store/)
    // The native Cart Module only proves Customer↔Cart; the legal Buyer
    // Organization↔Cart association and per-Store blocks remain unverified.
    const buyerCart=(org:string,cart:string)=>
      customerContext(org)+'&cart_id='+encodeURIComponent(cart)
    const readNativeCart=async(url:string)=>reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(url)})
      return {status:r.status,body:await r.json()}
    })()`)
    const validCart=await readNativeCart(buyerCart(organizations[0].id,customerCart.id))
    assert.equal(validCart.status,200)
    assert.deepEqual(validCart.body,{
      organization_id:organizations[0].id,status:"native_customer_cart_verified",
      checkout_ready:false,organization_attributed:false
    })
    const foreignCartCheck=await readNativeCart(buyerCart(organizations[0].id,foreignCart.id))
    assert.equal(foreignCartCheck.status,403)
    assert.deepEqual(foreignCartCheck.body,{message:"Access denied"})
    const absentCartCheck=await readNativeCart(buyerCart(organizations[0].id,
      "cart_absent_"+rand))
    assert.equal(absentCartCheck.status,403)
    const noCustomerProof=await readNativeCart("/organization/buyer-context?organization_id="+
      encodeURIComponent(organizations[0].id)+"&cart_id="+encodeURIComponent(customerCart.id))
    assert.equal(noCustomerProof.status,400)
    const foreignOrganizationCart=await readNativeCart(
      buyerCart(sellerGamma.id,customerCart.id))
    assert.equal(foreignOrganizationCart.status,403,
      "Another Person's unrelated Organization must not inherit this Customer or purchase rights")
    assert.equal((await cartService.listCarts({
      id:customerCart.id,customer_id:nativeCustomer.id
    })).length,1,"Read-only preflight must not mutate cart")
    process.stdout.write("PASS B22 native cart ownership: real Medusa Cart belongs to verified Customer, foreign and missing carts denied, Org not attributed, no payment or checkout\n")

    // Bind this real native Customer Cart once to legal Organization Alpha.
    // This is a Foundation audit transaction, NOT native cart metadata.
    const claimCart=async(organization_id:string,cart_id:string)=>{
      return reviewer.eval(`(async()=>{
        const s=await(await fetch('/personal/session')).json()
        const r=await fetch('/organization/buyer-context',{
          method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
          body:JSON.stringify(${JSON.stringify({action:"attribute",organization_id,cart_id})})
        })
        return {status:r.status,body:await r.json()}
      })()`)
    }
    const attributionBefore=await q(`select count(*)::int n
      from da_buyer_cart_attribution where cart_id=$1`,[customerCart.id])
    assert.equal(attributionBefore[0].n,0)
    const foreignClaim=await claimCart(organizations[0].id,foreignCart.id)
    assert.equal(foreignClaim.status,403)
    const claimed=await claimCart(organizations[0].id,customerCart.id)
    assert.equal(claimed.status,200)
    assert.deepEqual(claimed.body,{status:"attributed",
      organization_id:organizations[0].id,checkout_ready:false})
    const sameClaim=await claimCart(organizations[0].id,customerCart.id)
    assert.equal(sameClaim.status,200)
    assert.deepEqual(sameClaim.body,claimed.body)
    const [attributed]=await q(`select a.person_id,a.customer_id,a.organization_id,
      a.source_audit_event_id,e.action,e.actor_person_id,e.new_values,
      x.id as outbox_id from da_buyer_cart_attribution a
      join da_audit_event e on e.id=a.source_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where a.cart_id=$1`,[customerCart.id])
    assert.equal(attributed.person_id,B.person)
    assert.equal(attributed.customer_id,nativeCustomer.id)
    assert.equal(attributed.organization_id,organizations[0].id)
    assert.equal(attributed.actor_person_id,B.person)
    assert.equal(attributed.action,"organization.buyer_cart_attributed")
    assert.equal(attributed.new_values.cart_id,customerCart.id)
    assert.equal(attributed.new_values.customer_id,nativeCustomer.id)
    assert.equal((await q(`select count(*)::int n
      from da_buyer_cart_attribution where cart_id=$1`,[customerCart.id]))[0].n,1)
    const afterClaim=await readNativeCart(buyerCart(organizations[0].id,customerCart.id))
    assert.equal(afterClaim.status,200)
    assert.deepEqual(afterClaim.body,{organization_id:organizations[0].id,
      status:"native_customer_cart_verified",
      checkout_ready:false,organization_attributed:true})
    const otherOrgClaim=await claimCart(organizations[1].id,customerCart.id)
    assert.equal(otherOrgClaim.status,403)
    assert.equal((await q(`select count(*)::int n from da_buyer_cart_attribution
      where cart_id=$1 and organization_id=$2`,
      [customerCart.id,organizations[0].id]))[0].n,1)
    const noCsrf=await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/buyer-context',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(${JSON.stringify({action:"attribute",
          organization_id:organizations[0].id,cart_id:customerCart.id})})
      });return r.status
    })()`)
    assert.equal(noCsrf,403)
    assert.equal((await cartService.listCarts({
      id:customerCart.id,customer_id:nativeCustomer.id
    })).length,1,"Attribution must not modify native Cart")
    // Real empty Cart cannot prove sellable Store coverage or buyer block.
    const inspected=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(inspected.status,200)
    assert.deepEqual(inspected.body,{
      organization_id:organizations[0].id,status:"seller_scope_empty",
      seller_count:0,seller_block_verified:false,checkout_ready:false
    })
    assert.equal((await readNativeCart(buyerCart(organizations[1].id,
      customerCart.id)+"&seller_scope=inspect")).status,403)
    assert.equal((await readNativeCart(
      "/organization/buyer-context?organization_id="+
      encodeURIComponent(organizations[0].id)+"&seller_scope=inspect")).status,400)

    // The second participating Store uses the SAME real Owner application
    // and independent platform native approval pathway, not synthetic links.
    // One Organization may own multiple individually approved Stores (#37).
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.select(organizations[0].name,"owner")
    const secondApplicationId="daapp_"+randomBytes(16).toString("hex")
    const secondApplication={
      organization_id:organizations[0].id,application_id:secondApplicationId,
      name:"B22 second Owner Store "+rand,
      email:"b22-second-owner-store-"+rand+"@example.invalid",currency_code:"try"
    }
    const secondSubmission=await submit(secondApplication)
    assert.equal(secondSubmission.status,201,
      "Second Store must use authenticated Owner application path")
    const secondOwnerStoreId=secondSubmission.body.seller_id as string
    assert.match(secondOwnerStoreId,/^sel_[A-Za-z0-9_-]+$/)
    assert.notEqual(secondOwnerStoreId,ownerStoreId)
    const preApproval=await native.listSellers({id:secondOwnerStoreId})
    assert.equal(preApproval.length,1)
    assert.equal(preApproval[0].status,"pending_approval")
    assert.equal(preApproval[0].approved_at,null)
    const secondOrigin=await q(`select o.organization_id,e.action,
      x.id as outbox_id from da_organization_seller_ownership o
      join da_audit_event e on e.id=o.verification_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where o.seller_id=$1 and o.revoked_at is null`,[secondOwnerStoreId])
    assert.equal(secondOrigin.length,1)
    assert.equal(secondOrigin[0].organization_id,organizations[0].id)
    assert.equal(secondOrigin[0].action,"organization.store_application_created")
    assert.equal((await get(selected(organizations[0].id))).body.stores
      .some((store:any)=>store.id===secondOwnerStoreId),false,
      "Pending second Store cannot be used for commerce")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    const secondApproval=await reviewer.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/platform/stores',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          application_id:secondApplicationId,seller_id:secondOwnerStoreId
        })})
      })
      return {status:response.status,body:await response.json()}
    })()`)
    assert.equal(secondApproval.status,200,
      "Only explicit platform staff can approve the second Owner Store")
    assert.equal(secondApproval.body.status,"open")
    const secondApproved=await native.listSellers({id:secondOwnerStoreId})
    assert.equal(secondApproved.length,1)
    assert.equal(secondApproved[0].status,"open")
    assert.ok(secondApproved[0].approved_at)
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    assert.deepEqual(new Set((await get(selected(organizations[0].id)))
      .body.stores.map((store:any)=>store.id)),
      new Set([ownerStoreId,secondOwnerStoreId]),
      "Both platform-linked native approved Stores belong to Alpha only")
    assert.deepEqual((await get(selected(organizations[1].id))).body.stores,[])
    process.stdout.write("PASS B22 second Owner Store: real application and separate platform approval, two audited Org→Store links, native pending denied then approved; no automatic permission\n")

    // Positive REAL native multi-Store Cart, no synthetic Graph mocks:
    // Medusa published master variant, Mercur's per-Seller Offer workflow,
    // and Medusa's native addToCartWorkflow with Mercur's Offer hooks.
    // All resources exist solely in this guarded disposable PG16 CI database.
    // Mercur 2.4.0 needs explicit Seller–Region assignments. These
    // resources are created only inside the disposable B22 PG16 fixture.
    const regions=container.resolve("region")
    const region=await regions.createRegions({
      name:"B22 two-Store region "+rand,currency_code:"eur",countries:[]
    })
    const {result:[b22Profile]}=await createShippingProfilesWorkflow(container).run({
      input:{data:[{name:"B22 two-Store Offer profile "+rand,type:"default"}]}
    })
    assert.match(b22Profile.id,/^sp_[A-Za-z0-9_-]+$/)
    const {result:[sellableProduct]}=await createProductsWorkflow(container).run({
      input:{created_by:stores[0].id,products:[{
        title:"B22 two-Store shared master "+rand,status:"published",
        // Mercur 2.4.1 permits one Seller Offer per variant per Cart.
        // Keep one shared master Product, with distinct native variants for
        // the two-Store positive Cart; never disable the native Offer guard.
        attributes:[{title:"B22 Size",is_variant_axis:true,
          values:["Primary","Secondary"]}],
        variants:[
          {title:"Primary",sku:"B22-NATIVE-A-"+rand,
            options:{"B22 Size":"Primary"}},
          {title:"Secondary",sku:"B22-NATIVE-B-"+rand,
            options:{"B22 Size":"Secondary"}}
        ]
      }]}
    })
    // Mercur's product workflow result is the master product projection;
    // variants are not guaranteed populated. Read the ACTUAL persisted
    // native Medusa Product module, never infer a variant from output shape.
    const persistedVariants=await container.resolve("product").listProductVariants({
      product_id:sellableProduct.id
    })
    assert.equal(persistedVariants.length,2)
    const variant=persistedVariants.find((v:any)=>v.sku==="B22-NATIVE-A-"+rand)
    const secondaryVariant=persistedVariants.find((v:any)=>
      v.sku==="B22-NATIVE-B-"+rand)
    assert.ok(variant&&secondaryVariant)
    assert.match(variant.id,/^variant_[A-Za-z0-9_-]+$/)
    assert.match(secondaryVariant.id,/^variant_[A-Za-z0-9_-]+$/)
    assert.notEqual(secondaryVariant.id,variant.id)
    // Mercur 2.4.0 createOffersWorkflow's seller-inventory step obtains
    // its Seller from offers[0], so use one run per Seller, not a mixed batch.
    const offerRows:Array<{id:string;seller_id:string;variant_id:string}>=[]
    // Both participating native Stores used real Owner application and
    // independent platform approval. Other Sellers are not silently included.
    const cartStoreIds=[ownerStoreId,secondOwnerStoreId]
    await linkSellerRegionsWorkflow(container).run({input:{
      add:cartStoreIds.map(seller_id=>({seller_id,region_id:region.id}))
    }})
    const {data:ownedRegions}=await container.resolve("query").graph({
      entity:"region_seller",fields:["seller_id","region_id"],
      filters:{seller_id:[...cartStoreIds,unapprovedStore.id],region_id:region.id}
    })
    assert.deepEqual(ownedRegions.map((row:any)=>row.seller_id).sort(),
      [...cartStoreIds].sort(),
      "Mercur 2.4 Store regions must include only explicitly linked approved Sellers")
    process.stdout.write("PASS B22 Mercur 2.4 Store regions: two approved task-only Sellers explicitly linked to native Region; unapproved Seller excluded\n")
    for(let i=0;i<2;i++){
      const sku="B22-TWO-STORE-"+i+"-"+rand
      const offerVariant=i===0?variant:secondaryVariant
      const {result:[offer]}=await createOffersWorkflow(container).run({
        input:{offers:[{
          seller_id:cartStoreIds[i],created_by:member.id,
          sku,variant_id:offerVariant.id,shipping_profile_id:b22Profile.id,
          inventory_items:[{sku,stock_levels:[]}],
          prices:[{amount:1000+i*100,currency_code:"eur"}],
          manage_inventory:false,allow_backorder:true
        }]}
      })
      assert.match(offer.id,/^offer_[A-Za-z0-9_-]+$/)
      assert.equal(offer.seller_id,cartStoreIds[i])
      offerRows.push({id:offer.id,seller_id:offer.seller_id,
        variant_id:offerVariant.id})
    }
    // A SECOND published master Product uses the SAME variant-backed native
    // Mercur workflow but direct TRY Offer prices. Different sellers own
    // different Price rows in this shared variant PriceSet. EUR price rows
    // above must NOT be converted into an invented TRY reference amount.
    const {result:[tryProduct]}=await createProductsWorkflow(container).run({
      input:{created_by:stores[0].id,products:[{
        title:"B22 native TRY reference "+rand,status:"published",
        variants:[{title:"One TRY size",sku:"B22-TRY-NATIVE-"+rand}]
      }]}
    })
    const tryVariants=await container.resolve("product").listProductVariants({
      product_id:tryProduct.id
    })
    assert.equal(tryVariants.length,1)
    const tryVariant=tryVariants[0]
    const directTryOffers:Array<{id:string;seller_id:string;amount:number}>=[]
    for(let i=0;i<2;i++){
      const sku="B22-TRY-OFFER-"+i+"-"+rand
      const amount=i===0?1250.5:2000
      const {result:[offer]}=await createOffersWorkflow(container).run({
        input:{offers:[{
          seller_id:cartStoreIds[i],created_by:member.id,
          sku,variant_id:tryVariant.id,shipping_profile_id:b22Profile.id,
          inventory_items:[{sku,stock_levels:[]}],
          prices:[{amount,currency_code:"try"}],
          manage_inventory:false,allow_backorder:true
        }]}
      })
      assert.equal(offer.seller_id,cartStoreIds[i])
      directTryOffers.push({id:offer.id,seller_id:offer.seller_id,amount})
    }
    // Read-only positive B22 discovery: native Mercur Offers (never a public
    // /store route), a published shared master Product and two independently
    // approved Organization-owned Sellers. No prices or checkout enabled.

    // B22 only: native Seller-owned CustomerGroup plus audited legal Buyer Org.
    const {result:[priceGroup]}=await createSellerCustomerGroupsWorkflow(container).run({
      input:{seller_id:ownerStoreId,
        customer_groups:[{name:"B22 Store buyer group "+rand}]}
    })
    assert.match(priceGroup.id,/^cusgroup_[A-Za-z0-9_-]+$/)
    const {data:groupLink}=await container.resolve("query").graph({
      entity:"customer_group_seller",fields:["seller_id","customer_group_id"],
      filters:{seller_id:ownerStoreId,customer_group_id:priceGroup.id}
    })
    assert.equal(groupLink.length,1)
    // Native capability proof for the next Buyer Organization slice. The
    // price list is owned by Seller A and uses a Medusa group rule plus an
    // exact Mercur Offer price rule; it must NEVER affect Seller B's Offer.
    // No Person/Medusa Customer is enrolled in the group in this fixture.
    const groupSpecialAmount=950.25
    const {result:[storeGroupPriceList]}=await createSellerPriceListsWorkflow(container).run({
      input:{seller_id:ownerStoreId,price_lists_data:[{
        title:"B22 Store/Buyer private TRY "+rand,
        description:"Task-only native group price selection proof",
        status:"active",
        rules:{"customer.groups.id":[priceGroup.id]},
        prices:[{variant_id:tryVariant.id,currency_code:"try",
          amount:groupSpecialAmount,rules:{offer_id:directTryOffers[0].id}}]
      }]}
    })
    assert.match(storeGroupPriceList.id,/^plist_[A-Za-z0-9_-]+$/)
    const {data:privateListOwners}=await container.resolve("query").graph({
      entity:"price_list_seller",fields:["seller_id","price_list_id"],
      filters:{price_list_id:storeGroupPriceList.id}
    })
    assert.deepEqual(privateListOwners.map((x:any)=>x.seller_id),[ownerStoreId])
    const {data:privateVariant}=await container.resolve("query").graph({
      entity:"product_variant",fields:["id","price_set.id"],
      filters:{id:tryVariant.id}
    })
    assert.equal(privateVariant.length,1)
    const nativePriceSetId=privateVariant[0]?.price_set?.id
    assert.match(nativePriceSetId,/^pset_[A-Za-z0-9_-]+$/)
    const nativePricing=container.resolve("pricing")
    const calcGroupTry=async(offer_id:string,groupId?:string)=>{
      const [value]=await nativePricing.calculatePrices({id:[nativePriceSetId]},{
        context:{currency_code:"try",offer_id,quantity:1,
          ...(groupId?{"customer.groups.id":groupId}:{})}
      })
      assert.equal(value?.id,nativePriceSetId)
      return value
    }
    const groupSelected=await calcGroupTry(directTryOffers[0].id,priceGroup.id)
    assert.equal(groupSelected.calculated_amount,groupSpecialAmount,
      "Native pricing should select ONLY Seller A group-authorized PriceList")
    assert.equal(groupSelected.calculated_price?.price_list_id,storeGroupPriceList.id)
    assert.equal(groupSelected.is_calculated_price_price_list,true)
    const anonymousPrice=await calcGroupTry(directTryOffers[0].id)
    assert.equal(anonymousPrice.calculated_amount,directTryOffers[0].amount)
    assert.equal(anonymousPrice.is_calculated_price_price_list,false)
    const wrongGroupPrice=await calcGroupTry(directTryOffers[0].id,"cusgroup_foreign")
    assert.equal(wrongGroupPrice.calculated_amount,directTryOffers[0].amount)
    const crossStorePrice=await calcGroupTry(directTryOffers[1].id,priceGroup.id)
    assert.equal(crossStorePrice.calculated_amount,directTryOffers[1].amount)
    assert.equal(crossStorePrice.is_calculated_price_price_list,false)
    process.stdout.write("PASS B22 native Store BuyerOrg group PriceList capability: native group+Offer-scoped TRY override selected only for matching Store/group; anonymous, foreign group and second Store kept base price; no Person Customer enrollment\n")
    const groupInput={organization_id:organizations[0].id,
      seller_id:ownerStoreId,buyer_organization_id:organizations[1].id,
      customer_group_id:priceGroup.id}
    const groupChange=async(action:"grant"|"revoke"|"read",
      input:Record<string,unknown>=groupInput,b=browser)=>{
      return b.eval("(async()=>{"+
        "const s=await(await fetch('/personal/session')).json();"+
        "const action="+JSON.stringify(action)+";"+
        "const input="+JSON.stringify(input)+";"+
        "const method=action==='read'?'GET':'POST';"+
        "const url='/organization/store-price-groups'+(method==='GET'?'?'+new URLSearchParams(input).toString():'');"+
        "const res=await fetch(url,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "...(method==='POST'?{body:JSON.stringify({...input,action})}:{})});"+
        "return {status:res.status,body:await res.json()};})()")
    }
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    // The earlier independent Member/Owner acceptance uses two task-owned
    // Chrome processes. Refresh this real authenticated document before
    // opening the existing price-group workspace; no DOM role spoofing.
    await browser.send("Page.reload",{ignoreCache:true})
    await browser.wait("Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent==="+
      JSON.stringify(organizations[0].name+" — owner")+")")
    await browser.select(organizations[0].name,"owner")
    await browser.wait("!document.getElementById('store-price-group-panel').hidden")
    const groupListAuditStart=Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n)
    const nativeGroupList=async(b:any,orgId:string,sellerId:string)=>b.eval("(async()=>{"+
      "const p=new URLSearchParams({view:'list',"+
      "organization_id:"+JSON.stringify(orgId)+","+
      "seller_id:"+JSON.stringify(sellerId)+"});"+
      "const r=await fetch('/organization/store-price-groups?'+p.toString());"+
      "return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')};})()")
    const ownedGroupList=await nativeGroupList(browser,organizations[0].id,ownerStoreId)
    assert.equal(ownedGroupList.status,200)
    assert.equal(ownedGroupList.body.organization_id,organizations[0].id)
    assert.equal(ownedGroupList.body.seller_id,ownerStoreId)
    assert.match(ownedGroupList.cache,/no-store/)
    assert.ok(ownedGroupList.body.groups.some((g:any)=>g.id===priceGroup.id),
      "Owned native CustomerGroup must be discoverable without typing its ID")
    const secondGroupList=await nativeGroupList(browser,organizations[0].id,secondOwnerStoreId)
    assert.equal(secondGroupList.status,200)
    assert.ok(secondGroupList.body.groups.every((g:any)=>g.id!==priceGroup.id),
      "Another Store may not discover this Store's native group")
    assert.equal((await nativeGroupList(reviewer,organizations[0].id,ownerStoreId)).status,403,
      "Foreign Person may not enumerate native Store CustomerGroups")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),groupListAuditStart,
      "Read-only Store group choices must not write canonical audit")
    await browser.wait("Array.from(document.querySelectorAll('#store-price-group-choice option'))"+
      ".some(o=>o.value==="+JSON.stringify(priceGroup.id)+")")
    const choice=await browser.eval("(()=>{"+
      "const field=document.getElementById('store-price-group-choice');"+
      "field.value="+JSON.stringify(priceGroup.id)+";"+
      "field.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return document.querySelector('#store-price-group-form input[name=customer_group_id]').value;})()")
    assert.equal(choice,priceGroup.id,
      "Real Owner Chrome picker must populate only its selected Store's native group ID")
    await browser.input("#store-price-group-form input[name=buyer_organization_id]",organizations[1].id)
    const groupAuditStart=(await q("select count(*)::int n from da_audit_event"))[0].n
    // Hold the FIRST real signed HTTPS POST response after PostgreSQL has
    // committed. The request, authorization, grant and audit are not mocked.
    // A->B->A while that reply is held must preserve the uncertainty notice,
    // and an authorized subsequent GET must reconcile the durable result.
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);"+
      "window.__daWriteRaceFetch=window.fetch;"+
      "window.__daWriteRaceHeld=false;"+
      "window.fetch=(resource,options)=>{"+
        "const url=typeof resource==='string'?resource:resource?.url;"+
        "if(url==='/organization/store-price-groups'&&options?.method==='POST'&&"+
           "!window.__daWriteRaceHeld){"+
          "window.__daWriteRaceHeld=true;"+
          "return original(resource,options).then(response=>new Promise(resolve=>{"+
            "window.__daWriteRaceRelease=()=>resolve(response)"+
          "}))"+
        "}"+
        "return original(resource,options)"+
      "};return true})()")
    await browser.click('#store-price-group-form button[value="grant"]')
    await browser.wait("typeof window.__daWriteRaceRelease==='function'")
    assert.equal(Number((await q(
      "select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is null",
      [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n),1,
      "Pending Chrome grant must really commit an authorized PG16 BuyerOrg record")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+1,
      "Pending real grant must create one canonical audit before its reply is released")
    const doubleSwitch=await browser.eval("(()=>{"+
      "const form=document.getElementById('store-price-group-form');"+
      "const store=form.elements.namedItem('seller_id');"+
      "store.value="+JSON.stringify(secondOwnerStoreId)+";"+
      "store.dispatchEvent(new Event('change',{bubbles:true}));"+
      "const first=document.getElementById('store-price-group-status').textContent;"+
      "store.value="+JSON.stringify(ownerStoreId)+";"+
      "store.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return {first,second:document.getElementById('store-price-group-status').textContent,"+
        "group:form.elements.namedItem('customer_group_id').value,"+
        "buttons:Array.from(form.querySelectorAll('button'),b=>b.disabled)}"+
      "})()")
    assert.match(doubleSwitch.first,/Önceki mağazadaki işlem/,
      "First Store switch must report unresolved native grant")
    assert.match(doubleSwitch.second,/Önceki mağazadaki işlem/,
      "A->B->A cannot discard an unresolved native grant warning")
    assert.equal(doubleSwitch.group,"",
      "Returning to the first Store must not automatically reuse its stale group selection")
    assert.ok(doubleSwitch.buttons.every((value:boolean)=>value===false),
      "Multiple Store switches cannot strand group action buttons")
    // A real authorized GET can finish while the original successful
    // native POST response is still withheld by Chrome. This early read
    // MUST NOT settle the write; another A->B->A must retain its warning.
    await browser.wait("Array.from(document.querySelectorAll('#store-price-group-choice option'))"+
      ".some(o=>o.value==="+JSON.stringify(priceGroup.id)+")")
    assert.equal(await browser.eval("(()=>{"+
      "const choice=document.getElementById('store-price-group-choice');"+
      "choice.value="+JSON.stringify(priceGroup.id)+";"+
      "choice.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return document.querySelector('#store-price-group-form input[name=customer_group_id]').value"+
      "})()"),priceGroup.id)
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("document.getElementById('store-price-group-status').textContent.includes('kabul edilmiş')&&"+
      "document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    const earlyReadSecondSwitch=await browser.eval("(()=>{"+
      "const s=document.querySelector('#store-price-group-form select[name=seller_id]');"+
      "s.value="+JSON.stringify(secondOwnerStoreId)+";"+
      "s.dispatchEvent(new Event('change',{bubbles:true}));"+
      "s.value="+JSON.stringify(ownerStoreId)+";"+
      "s.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return {status:document.getElementById('store-price-group-status').textContent,"+
      "enabled:Array.from(document.querySelectorAll('#store-price-group-form button'),b=>!b.disabled)}"+
      "})()")
    assert.match(earlyReadSecondSwitch.status,/Önceki mağazadaki işlem/,
      "Early authorized GET and another Store switch cannot erase a pending native POST")
    assert.ok(earlyReadSecondSwitch.enabled.every(Boolean),
      "Another Store switch must keep the controls usable")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+1,
      "Early read and repeated Store switches may not create a second audit")
    process.stdout.write("PASS B22 Chrome: early authorized HTTPS GET plus repeated Store switches cannot clear a still-pending native grant; PG16 one write/one audit\n")
    await browser.eval("(()=>{"+
      "window.__daWriteRaceRelease();"+
      "window.fetch=window.__daWriteRaceFetch;"+
      "delete window.__daWriteRaceRelease;delete window.__daWriteRaceFetch;"+
      "return true})()")
    await browser.wait("priceGroupUncertain.size>0&&"+
      "Array.from(priceGroupUncertain.values()).every(v=>v.settled)")
    assert.match(await browser.eval(
      "document.getElementById('store-price-group-status').textContent"),
      /Önceki mağazadaki işlem/,
      "Late native POST reply must not falsely clear the unresolved notice")
    await browser.wait("Array.from(document.querySelectorAll('#store-price-group-choice option'))"+
      ".some(o=>o.value==="+JSON.stringify(priceGroup.id)+")")
    assert.equal(await browser.eval("(()=>{"+
      "const choice=document.getElementById('store-price-group-choice');"+
      "choice.value="+JSON.stringify(priceGroup.id)+";"+
      "choice.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return document.querySelector('#store-price-group-form input[name=customer_group_id]').value"+
      "})()"),priceGroup.id)
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("document.getElementById('store-price-group-status').textContent.includes('kabul edilmiş')&&"+
      "!document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+1,
      "Authorized recheck after a committed grant must not write another audit")
    process.stdout.write("PASS B22 Chrome: pending native grant POST A-B-A retains warning and unlocked controls; authorized HTTPS record recheck clears only after PG16 grant and single audit are confirmed\n")
    assert.equal((await groupChange("read")).body.status,"active")
    // Deterministic real-Chrome UI scheduling: the authenticated HTTPS GET
    // still reaches Medusa, but its response is held only in this test page
    // until the Store selector changes. No private API or DB is mocked.
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);"+
      "window.__daGroupRaceFetch=window.fetch;"+
      "window.__daGroupRaceHeld=false;"+
      "window.fetch=(resource,options)=>{"+
        "const url=typeof resource==='string'?resource:resource?.url;"+
        "if(typeof url==='string'&&url.startsWith('/organization/store-price-groups?')&&"+
           "url.includes('buyer_organization_id=')&&!window.__daGroupRaceHeld){"+
          "window.__daGroupRaceHeld=true;"+
          "return original(resource,options).then(response=>new Promise(resolve=>{"+
            "window.__daGroupRaceRelease=()=>resolve(response)"+
          "}))"+
        "}"+
        "return original(resource,options)"+
      "};return true})()")
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("typeof window.__daGroupRaceRelease==='function'")
    const switchedGroup=await browser.eval("(()=>{"+
      "const form=document.getElementById('store-price-group-form');"+
      "const store=form.elements.namedItem('seller_id');"+
      "store.value="+JSON.stringify(secondOwnerStoreId)+";"+
      "store.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return {store:store.value,group:form.elements.namedItem('customer_group_id').value,"+
        "disabled:Array.from(form.querySelectorAll('button'),b=>b.disabled),"+
        "status:document.getElementById('store-price-group-status').textContent}"+
    "})()")
    assert.equal(switchedGroup.store,secondOwnerStoreId)
    assert.equal(switchedGroup.group,"",
      "Store switch must erase first Store's group selection")
    assert.ok(switchedGroup.disabled.every((value:boolean)=>value===false),
      "Buttons cannot remain locked while old Store read response is pending")
    assert.match(switchedGroup.status,/Önceki mağazadaki işlem/,
      "Unknown result of old Store action must not be represented as cancelled")
    await browser.eval("(()=>{"+
      "window.__daGroupRaceRelease();"+
      "window.fetch=window.__daGroupRaceFetch;"+
      "delete window.__daGroupRaceRelease;delete window.__daGroupRaceFetch;"+
      "return true})()")
    await browser.wait("document.getElementById('store-price-group-status').textContent"+
      ".includes('Önceki mağazadaki işlem')")
    assert.equal(await browser.eval(
      "Array.from(document.querySelectorAll('#store-price-group-form button'))"+
      ".every(b=>!b.disabled)"),true,
      "Old completed read must not permanently disable next Store controls")
    await browser.eval("(()=>{"+
      "const s=document.querySelector('#store-price-group-form select[name=seller_id]');"+
      "s.value="+JSON.stringify(ownerStoreId)+";"+
      "s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
    await browser.wait("Array.from(document.querySelectorAll('#store-price-group-choice option'))"+
      ".some(o=>o.value==="+JSON.stringify(priceGroup.id)+")")
    assert.equal(await browser.eval("(()=>{"+
      "const choice=document.getElementById('store-price-group-choice');"+
      "choice.value="+JSON.stringify(priceGroup.id)+";"+
      "choice.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return document.querySelector('#store-price-group-form input[name=customer_group_id]').value"+
      "})()"),priceGroup.id)
    process.stdout.write("PASS B22 Chrome: group-picker Store-switch race: pending native HTTPS GET cannot lock new Store controls, previous result remains uncertain, selection resets; original Store works again\n")
    assert.equal((await groupChange("grant")).status,200)
    assert.equal((await q("select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is null",
      [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n,1)
    assert.equal((await q("select count(*)::int n from da_audit_event"))[0].n,
      groupAuditStart+1,"Idempotent grant writes only one canonical audit")
    // F-01: an actual authenticated HTTPS idempotent grant commits before
    // Chrome sees its response. Editing the Buyer input while it is delayed
    // must not apply the OLD scope's success to the NEW visible Buyer.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'&&"+
      "document.querySelector('#store-price-group-form input[name=buyer_organization_id]').value==="+
      JSON.stringify(organizations[1].id))
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);"+
      "window.__daF01Fetch=window.fetch;"+
      "window.fetch=(resource,options)=>{"+
        "const url=typeof resource==='string'?resource:resource?.url;"+
        "if(url==='/organization/store-price-groups'&&options?.method==='POST'&&"+
          "JSON.parse(options.body||'{}').action==='grant'&&!window.__daF01Held){"+
          "window.__daF01Held=true;"+
          "return original(resource,options).then(response=>new Promise(resolve=>{"+
            "window.__daF01Release=()=>resolve(response)"+
          "}))"+
        "}return original(resource,options)"+
      "};return true})()")
    await browser.click('#store-price-group-form button[value="grant"]')
    await browser.wait("typeof window.__daF01Release==='function'")
    assert.equal(Number((await q(
      "select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is null",
      [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n),1,
      "Real original-scope grant remains persisted during delayed browser reply")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+1,
      "Idempotent grant cannot create an extra audit")
    // B06Chrome.input appends text, so clear the prior field first.
    await browser.eval("document.querySelector('#store-price-group-form input[name=buyer_organization_id]').value=''")
    await browser.input("#store-price-group-form input[name=buyer_organization_id]",organizations[0].id)
    assert.equal(await browser.eval(
      "document.querySelector('#store-price-group-form input[name=buyer_organization_id]').value"),
      organizations[0].id)
    await browser.eval("(()=>{"+
      "window.__daF01Release();"+
      "window.fetch=window.__daF01Fetch;"+
      "delete window.__daF01Release;delete window.__daF01Fetch;"+
      "return true})()")
    await browser.wait("priceGroupUncertain.has(JSON.stringify(["+
      JSON.stringify(organizations[0].id)+","+
      JSON.stringify(ownerStoreId)+","+
      JSON.stringify(priceGroup.id)+","+
      JSON.stringify(organizations[1].id)+"]))&&"+
      "document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    assert.equal(await browser.eval(
      "document.getElementById('store-price-group-status').textContent.includes('kabul edilmiş')"),
      false,"Late grant success must not be shown against the edited Buyer")
    // B06Chrome.input appends text, so clear the prior field first.
    await browser.eval("document.querySelector('#store-price-group-form input[name=buyer_organization_id]').value=''")
    await browser.input("#store-price-group-form input[name=buyer_organization_id]",organizations[1].id)
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("document.getElementById('store-price-group-status').textContent.includes('kabul edilmiş')&&"+
      "!document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+1,
      "F-01 scoped authorized GET cannot trigger another POST/audit")
    process.stdout.write("PASS B22 Chrome: F-01 real idempotent native grant + PG16, delayed 200 after same-Store Buyer edit cannot claim success for new Buyer; exact original-scope read reconciles, no extra audit\n")
    assert.equal((await groupChange("grant",{...groupInput,seller_id:secondOwnerStoreId})).status,403)
    assert.equal((await groupChange("grant",groupInput,reviewer)).status,403)
    const missingCsrf=await browser.eval("(async()=>{const r=await fetch('/organization/store-price-groups',{method:'POST',headers:{'content-type':'application/json'},body:"+JSON.stringify(JSON.stringify({...groupInput,action:"grant"}))+"});return r.status})()")
    assert.equal(missingCsrf,403)
    // First real private reference price: only the independently authorized
    // Buyer Organization Beta was granted Seller Alpha's native CustomerGroup.
    // Same native Customer and same shared variant never imply entitlement.
    const privateCatalogBeta=async()=>reviewer.eval("(async()=>{"+
      "const r=await fetch('/organization/catalog?organization_id="+encodeURIComponent(organizations[1].id)+"');"+
      "return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')};})()")
    const privateReadAuditStart=Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n)
    const beforeRevoke=await privateCatalogBeta()
    assert.equal(beforeRevoke.status,200)
    assert.match(beforeRevoke.cache,/no-store/)
    const approvedStorePrivate=beforeRevoke.body.stores.find((st:any)=>st.id===ownerStoreId)
    const otherStorePrivate=beforeRevoke.body.stores.find((st:any)=>st.id===secondOwnerStoreId)
    const alphaOffer=approvedStorePrivate?.products.find((x:any)=>x.offer_id===directTryOffers[0].id)
    const otherStoreTryReference=otherStorePrivate?.products.find((x:any)=>x.offer_id===directTryOffers[1].id)
    assert.deepEqual(alphaOffer?.buyer_reference_try,{
      amount:groupSpecialAmount,currency_code:"try"
    },"Beta BuyerOrg's active Seller A group must select native private TRY reference")
    assert.deepEqual(alphaOffer?.list_price_try,{amount:1250.5,currency_code:"try"})
    assert.equal(otherStoreTryReference?.buyer_reference_try,undefined,
      "Other Store's same native variant never inherits Seller A's group price")
    assert.deepEqual(otherStoreTryReference?.list_price_try,{amount:2000,currency_code:"try"})
    assert.equal(beforeRevoke.body.checkout_ready,false)
    assert.equal(beforeRevoke.body.prices_available,false)
    const buyerAWithoutGroup=await get(
      "/organization/catalog?organization_id="+encodeURIComponent(organizations[0].id))
    assert.equal(buyerAWithoutGroup.status,200)
    const noGroupAlpha=buyerAWithoutGroup.body.stores.find((st:any)=>st.id===ownerStoreId)
      ?.products.find((x:any)=>x.offer_id===directTryOffers[0].id)
    assert.equal(noGroupAlpha?.buyer_reference_try,undefined,
      "Same Seller's separate buyer Organization must not inherit Beta's group")
    assert.equal((await q("select count(*)::int n from da_audit_event"))[0].n,
      privateReadAuditStart,"Real private catalogue read cannot mutate audit")
    // A background tab deliberately conceals private Buyer content.
    // Re-enter the real HTTPS page with the authorized Organization.
    await reviewer.send("Page.bringToFront")
    const buyerPersonalUrl=reviewer.origin+"/organization?organization="+
      encodeURIComponent(organizations[1].id)
    await reviewer.send("Page.navigate",{url:buyerPersonalUrl})
    await reviewer.wait("document.visibilityState==='visible'&&"+
      "!document.getElementById('workspace').hidden&&"+
      "JSON.parse(document.getElementById('detail').textContent||'{}').role==='owner'")
    await reviewer.wait("!document.getElementById('buyer-catalog-panel').hidden")
    await reviewer.click("#buyer-catalog-refresh")
    await reviewer.wait("document.getElementById('buyer-catalog-items').textContent.includes('Bu işletmeye özel TRY referans fiyatı:')")
    const buyerPrivateDom=await reviewer.eval(
      "Array.from(document.querySelectorAll('#buyer-catalog-items li'),el=>el.textContent)")
    assert.ok(buyerPrivateDom.some((line:string)=>
      line.includes(tryProduct.title)&&line.includes('950,25')&&
      line.includes('Bu işletmeye özel TRY referans fiyatı:')&&
      line.includes('(ödenecek tutar değil)')),
      "Real Chrome Beta Owner must display 950,25 TRY as non-payable group reference")
    assert.equal(buyerPrivateDom.filter((line:string)=>
      line.includes('Bu işletmeye özel TRY referans fiyatı:')).length,1,
      "Only Seller Alpha's approved group price may appear")

    // B22 bounded native Seller-window navigation: no Seller IDs/counts are
    // exposed to the Buyer merely because a later page was queried.
    // This real Chrome/HTTPS test checks page switching with disposable PG16.
    // The separate deterministic service test covers the twenty-first Store.
    const buyerPageUrl="/organization/catalog?organization_id="+
      encodeURIComponent(organizations[1].id)
    const laterWindow=await reviewer.eval("(async()=>{"+
      "const r=await fetch("+JSON.stringify(buyerPageUrl+"&page=1")+");"+
      "return {status:r.status,body:await r.json()}})()")
    assert.equal(laterWindow.status,200)
    assert.equal(laterWindow.body.organization_id,organizations[1].id)
    assert.equal(laterWindow.body.page,1)
    assert.ok(Array.isArray(laterWindow.body.stores)&&laterWindow.body.stores.length<=20)
    assert.equal(laterWindow.body.checkout_ready,false)
    assert.equal(laterWindow.body.prices_available,false)
    assert.ok(!Object.prototype.hasOwnProperty.call(laterWindow.body,"count")&&
      !Object.prototype.hasOwnProperty.call(laterWindow.body,"has_more"),
      "A page must not expose the count of unrelated native Sellers")
    assert.equal(await reviewer.eval("(async()=>{"+
      "const r=await fetch("+JSON.stringify(buyerPageUrl+"&page=5")+");"+
      "return r.status})()"),400)
    await reviewer.click('#buyer-catalog-next')
    await reviewer.wait("!document.getElementById('buyer-catalog-panel').hidden&&"+
      "document.getElementById('buyer-catalog-status').textContent.includes('2/5')")
    assert.equal(await reviewer.eval(
      "document.getElementById('buyer-catalog-prev').disabled"),false)
    await reviewer.click('#buyer-catalog-prev')
    await reviewer.wait("!document.getElementById('buyer-catalog-panel').hidden&&"+
      "document.getElementById('buyer-catalog-status').textContent.includes('1/5')&&"+
      "document.getElementById('buyer-catalog-items').textContent.includes('Bu işletmeye özel TRY referans fiyatı:')")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),privateReadAuditStart,
      "Native catalogue page navigation must be read-only")
    process.stdout.write("PASS B22 Chrome: Buyer catalogue native Seller page 1 and back to 0, bounded no-count HTTP and page 5 rejected, private TRY remains scoped, PG16 audit unchanged\n")

    // F-01: a suspended or de-approved Seller must not disclose whether
    // a Buyer Organization has an active membership. Cleanup revoke remains
    // intentionally independent of the Seller's current open state.
    await suspendSellerWorkflow(container).run({input:{
      seller_id:ownerStoreId,reason:"B22 isolated price-group GET suspension negative"
    }})
    try{
      assert.equal((await groupChange("read")).status,403,
        "Suspended Seller must not expose even active group membership")
      const suspendedCatalog=await privateCatalogBeta()
      assert.equal(suspendedCatalog.status,200)
      assert.equal(suspendedCatalog.body.stores.some((x:any)=>x.id===ownerStoreId),false,
        "Suspended Seller must not reveal its formerly eligible BuyerOrg price")
    }finally{
      await unsuspendSellerWorkflow(container).run({input:{seller_id:ownerStoreId}})
    }
    const sellerAfterUnsuspend=(await native.listSellers({id:ownerStoreId}))[0]
    assert.equal(sellerAfterUnsuspend?.status,"open")
    assert.ok(sellerAfterUnsuspend?.approved_at)
    assert.equal((await groupChange("read")).body.status,"active",
      "Authorized Owner read must recover only after Seller is open again")
    const approvalBefore=sellerAfterUnsuspend.approved_at
    await q("update seller set approved_at=null where id=$1",[ownerStoreId])
    try{
      assert.equal((await groupChange("read")).status,403,
        "Open Seller with removed platform approval must also deny membership read")
    }finally{
      await q("update seller set approved_at=$2 where id=$1",
        [ownerStoreId,approvalBefore])
    }
    assert.equal((await groupChange("read")).body.status,"active")
    await q("update da_organization set status='suspended' where id=$1",
      [organizations[1].id])
    try{
      assert.equal((await groupChange("read")).status,403,
        "Suspended Buyer Organization cannot read its former group membership")
    }finally{
      await q("update da_organization set status='active' where id=$1",
        [organizations[1].id])
    }
    assert.equal((await groupChange("read")).body.status,"active")
    // The real authorized native revoke reaches Medusa HTTPS, persists in
    // PostgreSQL and writes the canonical audit first. In this browser only,
    // change its already-successful response to the exact terminal native 503
    // payload. This tests the UI's 503 recovery, NOT an actual server 503.
    const auditBeforeRevoke503=Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n)
    // The preceding Buyer catalogue flow uses a different Chrome window.
    // Re-enter the real Owner page and reselect the exact Store/Group/Buyer.
    // A stale hidden tab cannot count as an active authorization UI test.
    await restoreStorePriceGroupOwnerBrowser({
      browser,organizationName:organizations[0].name,storeId:ownerStoreId,
      groupId:priceGroup.id,buyerOrganizationId:organizations[1].id
    })
    // Intercept only AFTER the helper's possible real Page.reload.
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);"+
      "window.__daRevokeActualFetch=window.fetch;"+
      "window.__daRevokeSynthetic503=false;"+
      "window.fetch=(resource,options)=>{"+
        "const url=typeof resource==='string'?resource:resource?.url;"+
        "if(url==='/organization/store-price-groups'&&options?.method==='POST'&&"+
          "JSON.parse(options.body||'{}').action==='revoke'&&!window.__daRevokeSynthetic503){"+
          "return original(resource,options).then(async response=>{"+
            "const body=await response.clone().json();"+
            "if(response.status!==200||body.status!=='revoked')return response;"+
            "window.__daRevokeSynthetic503=true;"+
            "return new Response(JSON.stringify({message:'Outcome uncertain; recheck group'}),"+
              "{status:503,headers:{'Content-Type':'application/json'}})"+
          "})"+
        "}return original(resource,options)"+
      "};return true})()")
    // Wait for the previously authorized visible control; never bypass UI.
    await browser.wait("(()=>{const e=document.querySelector('#store-price-group-form button[value=\\\"revoke\\\"]');"+
      "return !!e && !!e.getClientRects().length && !e.disabled})()")
    await browser.click('#store-price-group-form button[value="revoke"]')
    await browser.wait("window.__daRevokeSynthetic503&&"+
      "document.getElementById('store-price-group-status').textContent.includes('Sonuç belirsiz')")
    assert.equal(Number((await q(
      "select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is not null",
      [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n),1,
      "The native HTTPS revoke must commit before the synthetic browser 503")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),auditBeforeRevoke503+1,
      "A disguised 503 must not mask a second audit or duplicated write")
    await browser.eval("(()=>{"+
      "window.fetch=window.__daRevokeActualFetch;"+
      "delete window.__daRevokeActualFetch;"+
      "return true})()")
    const revoke503Switch=await browser.eval("(()=>{"+
      "const s=document.querySelector('#store-price-group-form select[name=seller_id]');"+
      "s.value="+JSON.stringify(secondOwnerStoreId)+";"+
      "s.dispatchEvent(new Event('change',{bubbles:true}));"+
      "s.value="+JSON.stringify(ownerStoreId)+";"+
      "s.dispatchEvent(new Event('change',{bubbles:true}));"+
      "return document.getElementById('store-price-group-status').textContent"+
      "})()")
    assert.match(revoke503Switch,/Önceki mağazadaki işlem/,
      "An uncertain native revoke result must survive Store A-B-A")
    await browser.wait("Array.from(document.querySelectorAll('#store-price-group-choice option'))"+
      ".some(o=>o.value==="+JSON.stringify(priceGroup.id)+")")
    await browser.eval("(()=>{"+
      "const choice=document.getElementById('store-price-group-choice');"+
      "choice.value="+JSON.stringify(priceGroup.id)+";"+
      "choice.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("document.getElementById('store-price-group-status').textContent.includes('üyeliği yok')&&"+
      "!document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),auditBeforeRevoke503+1,
      "Authorized recheck after terminal synthetic 503 is read-only")
    process.stdout.write("PASS B22 Chrome: real native HTTPS revoke/PG16 single audit with browser-only synthetic terminal 503; A-B-A warning and authorized subsequent GET recovery, no second write\n")
    assert.equal((await groupChange("read")).body.status,"revoked")
    const afterRevoke=await privateCatalogBeta()
    assert.equal(afterRevoke.status,200)
    const revokedOffer=afterRevoke.body.stores.find((x:any)=>x.id===ownerStoreId)
      ?.products.find((x:any)=>x.offer_id===directTryOffers[0].id)
    assert.equal(revokedOffer?.buyer_reference_try,undefined,
      "Committed Store BuyerOrg group revoke must immediately remove private reference")
    assert.deepEqual(revokedOffer?.list_price_try,{amount:1250.5,currency_code:"try"})
    // Retest after Seller's revoke through a fresh HTTPS Buyer navigation,
    // never by manually undoing the privacy-concealed DOM.
    await reviewer.send("Page.bringToFront")
    await reviewer.send("Page.navigate",{url:buyerPersonalUrl})
    await reviewer.wait("document.visibilityState==='visible'&&"+
      "!document.getElementById('workspace').hidden&&"+
      "JSON.parse(document.getElementById('detail').textContent||'{}').role==='owner'")
    await reviewer.wait("!document.getElementById('buyer-catalog-panel').hidden")
    await reviewer.click("#buyer-catalog-refresh")
    await reviewer.wait("!document.getElementById('buyer-catalog-items').textContent.includes('Bu işletmeye özel TRY referans fiyatı:')")
    process.stdout.write("PASS B22 BuyerOrg native private TRY reference: real Chrome/HTTPS/PG16 active Store group grants only 950.25 TRY to Beta, other Store and Buyer base TRY; revoke and Seller suspension hide price, no checkout or audit writes\n")
    assert.equal((await q("select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is not null",
      [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n,1)
    assert.equal((await q("select count(*)::int n from da_audit_event"))[0].n,
      groupAuditStart+2,"Revocation retains auditable membership history")
    process.stdout.write("PASS B22 audited Store price group: real Owner Chrome grant/revoke, Mercur SellerCustomerGroup link, Buyer Org PG16 audit/outbox, foreign Person/Store/CSRF denied; no checkout\n")

    // F-02: the real native HTTPS revoke returns 200 after a previously
    // committed revoke. Corrupt ONLY the browser-visible body afterward.
    // This does not claim Medusa itself sent corrupt JSON.
    await browser.send("Page.bringToFront")
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);"+
      "window.__daF02Fetch=window.fetch;"+
      "window.__daF02Posts=0;"+
      "window.fetch=(resource,options)=>{"+
        "const url=typeof resource==='string'?resource:resource?.url;"+
        "if(url==='/organization/store-price-groups'&&options?.method==='POST'&&"+
          "JSON.parse(options.body||'{}').action==='revoke'){"+
          "window.__daF02Posts++;"+
          "return original(resource,options).then(async response=>{"+
            "const data=await response.clone().json();"+
            "if(response.status!==200||data.status!=='revoked')return response;"+
            "return new Response('{',{status:200,headers:{'Content-Type':'application/json'}})"+
          "})"+
        "}return original(resource,options)"+
      "};return true})()")
    await browser.click('#store-price-group-form button[value="revoke"]')
    await browser.wait("window.__daF02Posts===1&&"+
      "document.getElementById('store-price-group-status').textContent.includes('Sonuç belirsiz')")
    assert.equal(await browser.eval(
      "document.getElementById('store-price-group-status').textContent.includes('İşlem reddedildi')"),
      false,"Corrupt successful POST response must not falsely claim rejection")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+2,
      "F-02 idempotent native revoke plus malformed browser response creates no new audit")
    await browser.click('#store-price-group-form button[value="revoke"]')
    assert.equal(await browser.eval("window.__daF02Posts"),1,
      "F-02 duplicate write guard must prevent a second HTTPS POST")
    await browser.click('#store-price-group-form button[value="read"]')
    await browser.wait("document.getElementById('store-price-group-status').textContent.includes('Önceki mağazadaki işlem')")
    assert.equal(await browser.eval(
      "priceGroupUncertain.size>0&&Array.from(priceGroupUncertain.values()).some(v=>v.outcomeUnverified===true)"),
      true,"A post-corruption GET alone cannot prove the original POST ended")
    await browser.eval("(()=>{"+
      "window.fetch=window.__daF02Fetch;delete window.__daF02Fetch;"+
      "return true})()")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event"))[0].n),Number(groupAuditStart)+2,
      "Malformed browser reply, duplicate guard and read cannot create an extra audit")
    process.stdout.write("PASS B22 Chrome: F-02 native HTTPS/PG16 idempotent revoke, browser-only malformed 200 JSON remains uncertain; same-key POST blocked and authorized GET does not guess settlement; no extra audit\n")

    const catalogUrl=(org:string)=>"/organization/catalog?organization_id="+
      encodeURIComponent(org)
    const { catalogAuditBefore } = await runScheduledSellerWindowSuite({
      q,
      get,
      catalogUrl,
      organizationId: organizations[0].id,
      ownerStoreId,
      secondOwnerStoreId,
    })
    const scopedCatalog=await get(catalogUrl(organizations[0].id))
    assert.equal(scopedCatalog.status,200,"Protected Buyer Owner sees approved Store product titles")
    assert.match(scopedCatalog.cache,/no-store/)
    assert.equal(scopedCatalog.robots,"noindex, nofollow, noarchive",
      "B22 HTTPS public ingress must not allow private catalogue SEO indexing")
    assert.equal(scopedCatalog.vary,"Cookie",
      "B22 HTTPS public ingress must preserve session-dependent cache partitioning")
    assert.equal(scopedCatalog.body.organization_id,organizations[0].id)
    assert.equal(scopedCatalog.body.prices_available,false)
    assert.equal(scopedCatalog.body.checkout_ready,false)
    assert.deepEqual(new Set(scopedCatalog.body.stores.map((x:any)=>x.id)),new Set(cartStoreIds),
      "Unlinked, pending or non-approved Stores must not enter a Buyer catalogue")
    for(const store of scopedCatalog.body.stores){
      assert.ok(store.products.some((item:any)=>item.product_id===sellableProduct.id&&
        item.title===sellableProduct.title&&
        offerRows.some(o=>o.id===item.offer_id&&o.seller_id===store.id)))
      const euroOnly=store.products.find((p:any)=>
        p.product_id===sellableProduct.id&&offerRows.some(o=>o.id===p.offer_id&&
          o.seller_id===store.id))
      assert.equal(euroOnly?.list_price_try,undefined,
        "Foreign Offer source cannot become an invented TRY price")
      const expectedTry=directTryOffers.find(o=>o.seller_id===store.id)
      assert.ok(expectedTry)
      const direct=store.products.find((p:any)=>
        p.product_id===tryProduct.id&&p.offer_id===expectedTry!.id)
      assert.deepEqual(direct?.list_price_try,{
        amount:expectedTry!.amount,currency_code:"try"
      },"Native Medusa PriceSet must select only the exact Seller Offer's TRY price")
      assert.equal(JSON.stringify(store).includes("calculated_price"),false)
      assert.equal(JSON.stringify(store).includes("inventory_quantity"),false)
    }
    const foreignCatalog=await get(catalogUrl(organizations[2].id))
    assert.equal(foreignCatalog.status,403,
      "Foreign Organization cannot be selected to read private catalogue")
    assert.match(foreignCatalog.cache,/no-store/)
    assert.equal(foreignCatalog.robots,"noindex, nofollow, noarchive",
      "Denied Buyer catalogue must not become indexable at public HTTPS")
    assert.equal(foreignCatalog.vary,"Cookie",
      "Denied Buyer catalogue must keep exact Vary at public HTTPS")
    assert.equal((await get(catalogUrl(organizations[0].id)+"&seller_id="+ownerStoreId)).status,400,
      "Browser cannot forge native Seller scope")
    assert.equal((await get(catalogUrl(organizations[0].id),
      {"x-seller-id":ownerStoreId})).status,400)
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.click("#buyer-catalog-refresh")
    await browser.wait("!document.getElementById('buyer-catalog-panel').hidden && document.getElementById('buyer-catalog-items').children.length>=2")
    assert.equal(await browser.eval("document.getElementById('buyer-catalog-items').textContent.includes("+
      JSON.stringify(sellableProduct.title)+")"),true)
    assert.equal(await browser.eval("document.getElementById('buyer-catalog-items').textContent.includes('TRY referans liste fiyatı:')"),true,
      "Browser must label the native direct TRY price as a reference, not payable")
    // Real Chrome must render both a fractional TRY amount and another Store's
    // distinct integer price, bound to the right Store/Offer product label.
    // This checks the actual generated HTML and browser DOM (not a mocked unit).
    const displayedTryLines=await browser.eval(
      "Array.from(document.querySelectorAll('#buyer-catalog-items li'), li=>li.textContent)")
    assert.ok(Array.isArray(displayedTryLines))
    for(const store of scopedCatalog.body.stores){
      const expected=directTryOffers.find(o=>o.seller_id===store.id)
      assert.ok(expected,"Each approved Store must retain its own native Offer")
      const rows=displayedTryLines.filter((line:string)=>
        line.startsWith(store.name+" — "+tryProduct.title+" — TRY referans liste fiyatı: "))
      assert.equal(rows.length,1,"Chrome must show exactly this Store's TRY Offer")
      assert.ok(rows[0].includes(expected!.amount===1250.5?"1.250,50":"2.000,00"),
        "Chrome tr-TR DOM must show the correct fractional/integer TRY amount")
      assert.ok(rows[0].includes("(ödenecek tutar değil)"),
        "A list price must not be presented as payable")
    }
    assert.deepEqual(await q("select count(*)::int n from da_audit_event"),catalogAuditBefore,
      "Read-only Buyer catalogue cannot write canonical audit")
    process.stdout.write("PASS B22 Buyer catalogue: real Chrome HTTPS and PG16 two published Mercur Offers under approved Buyer Org, foreign and forged scopes 403/400, no private inventory leakage and no audit writes\n")
    process.stdout.write("PASS B22 native TRY Offer list price: two seller-scoped Medusa prices on a shared native variant, EUR-only excluded, browser reference display, no checkout\n")
  return {}
}
