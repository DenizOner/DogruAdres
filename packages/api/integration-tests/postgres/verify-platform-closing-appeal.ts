import {assert, createHash, randomBytes, B06Chrome, verifyB20CompanyLauncher, runPlatformClosingEmailTick, read, write, Db} from "./helpers-platform-closing-appeal";
import {verifySmtpTestCredentialScopeOverHttps} from "./verify-smtp-test-credential-scope-over-https";
import {verifyStaffMailRealHttpSelectionRace} from "./verify-staff-mail-real-http-selection-race";
import {verifyCrossSessionClosingReason} from "./verify-cross-session-closing-reason";
import {verifyDualRolePlatformOwnerLockOrder} from "./verify-dual-role-platform-owner-lock-order";
import {assertStaffBlockers} from "./assert-staff-blockers";
export async function verifyB22PlatformClosingAppeal(input:{
  browser:B06Chrome;staff:B06Chrome;q:Db;foundation:any;
  ownerPersonId:string;staffPersonId:string;
  ownerOrgId:string;ownerOrgName:string;sellerId:string;
  buyer:B06Chrome;buyerScopePath:string;buyerOrganizationId:string;
  checkoutCartId:string;customerId:string;query:any;auth:any;ownerEmail:string;
  ownerPassword:string;foreignEmail:string;foreignPassword:string;
  foreignPersonId:string;foreignOrgName:string;pgUrl:string;container:any
}):Promise<string>{
  const {browser,staff,q,foundation,ownerPersonId,staffPersonId,
    ownerOrgId,ownerOrgName,sellerId,buyer,buyerScopePath,
    buyerOrganizationId,checkoutCartId,customerId,query,auth,ownerEmail,
    ownerPassword,foreignEmail,foreignPassword,foreignPersonId,foreignOrgName,container}=input
  await verifySmtpTestCredentialScopeOverHttps(staff,browser,staffPersonId,q)
  const path="/platform/store-closings"
  const privatePath="/organization/store-platform-closing"
  const mailPath="/platform/store-closing-email-readiness?"+
    new URLSearchParams({organization_id:ownerOrgId,seller_id:sellerId}).toString()
  const readPath=privatePath+"?"+new URLSearchParams({
    organization_id:ownerOrgId,seller_id:sellerId}).toString()
  const before=(await q("select id,status,name,handle from seller where id=$1",[sellerId]))[0]
  assert.equal(before?.id,sellerId)
  assert.equal(before?.status,"open","Source Store must be trading before Staff closes")
  const initialOwnerPause=await read(browser,"/organization/store-owner-pause?"+
    new URLSearchParams({organization_id:ownerOrgId,seller_id:sellerId}))
  assert.equal(initialOwnerPause.status,200,
    "Protected Owner can check the actual native Store before Staff closes it")
  assert.equal(initialOwnerPause.body.platform_closed,false,
    "A native-open Store without a platform closure must remain available")
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),true)
  assert.equal((await q("select count(*)::int n from da_store_platform_closing where seller_id=$1",
    [sellerId]))[0].n,0)
  // A currently authorized real Beta Buyer can inspect an attributed
  // Alpha/Gamma Cart and has a separate eligible native Gamma-only Cart.
  const availableBuyer=await read(buyer,buyerScopePath)
  assert.equal(availableBuyer.status,200,
    "Authorized Buyer scope must be visible over HTTPS before Staff closes Gamma")
  assert.equal(availableBuyer.body?.seller_count,2)
  // seller_scope=inspect is read-only Cart-to-Seller mapping, never an
  // availability or checkout grant. Prove real Buyer catalogue visibility
  // independently BEFORE closing, on the exact native Seller page.
  const catalogBase="/organization/catalog?organization_id="+
    encodeURIComponent(buyerOrganizationId)
  let sellerPage=-1
  for(let page=0;page<5;page++){
    const candidate=await read(buyer,catalogBase+"&page="+page)
    assert.equal(candidate.status,200)
    assert.ok(Array.isArray(candidate.body?.stores))
    if(candidate.body.stores.some((store:any)=>store.id===sellerId)){
      sellerPage=page
      break
    }
  }
  assert.notEqual(sellerPage,-1,
    "Gamma Store must be visible to the real Buyer before platform closure")
  const catalogPage=catalogBase+"&page="+sellerPage
  assert.equal(await foundation.authorizeBuyerCheckout(
    checkoutCartId,customerId,[sellerId]),true,
    "Exact current Buyer Cart must pass the final L before platform closure")
  assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
    [checkoutCartId]))[0].n,0)
  const orderBefore=Number((await q('select count(*)::int n from "order"'))[0].n)
  // Having store.approve or a native member does NOT authorize platform closure.
  assert.equal((await read(staff,path)).status,403)
  assert.equal((await read(staff,mailPath)).status,403,
    "Foreign Staff cannot enumerate protected Owner email readiness")
  let requestId="dascp_"+randomBytes(16).toString("hex")
  const reason="B22 sentetik mağaza için gerekçeli platform kapatma denetimi"
  assert.equal((await write(browser,path,{
    organization_id:ownerOrgId,seller_id:sellerId,request_id:requestId,reason})).status,403)
  const grantId="da_staff_closing_"+randomBytes(8).toString("hex")
  await q(`insert into da_platform_staff_grant
    (id,person_id,task,resource,granted_by_person_id,reason)
    values ($1,$2,'store.closing.manage','platform',$2,
      'B22 disposable platform closing security fixture')`,[grantId,staffPersonId])
  // Exercise the exact legacy Origin (not an application audit) over real
  // Staff HTTPS before the existing successful browser closure.
  const liveLegacy=await q(`select o.id,e.action,e.resource
    from da_organization_seller_ownership o
    join da_audit_event e on e.id=o.verification_audit_event_id
    where o.organization_id=$1 and o.seller_id=$2
      and o.revoked_at is null`,[ownerOrgId,sellerId])
  assert.equal(liveLegacy.length,1)
  assert.deepEqual([liveLegacy[0].action,liveLegacy[0].resource],
    ["organization.store_association_approved","store-association"])
  const legacyAuditBefore=Number((await q(`select count(*)::int n
    from da_audit_event where action='organization.store_platform_closing_started'
      and target_id=$1`,[sellerId]))[0].n)
  assert.equal((await write(staff,path,{
    organization_id:buyerOrganizationId,seller_id:sellerId,
    request_id:requestId,reason})).status,403,
    "Foreign Organization cannot claim another Store's legacy Origin")
  await q("update da_organization_seller_ownership set revoked_at=clock_timestamp() where id=$1",[liveLegacy[0].id])
  try{
    assert.equal((await write(staff,path,{
      organization_id:ownerOrgId,seller_id:sellerId,
      request_id:requestId,reason})).status,403,
      "Revoked legacy ownership must deny independent strong Staff")
    assert.equal((await read(staff,path)).status,200,
      "Strong Staff can still inspect other authorized Stores")
  }finally{
    const restored=await q("update da_organization_seller_ownership set revoked_at=null where id=$1 and revoked_at is not null returning id",[liveLegacy[0].id])
    assert.equal(restored.length,1)
  }
  assert.equal(Number((await q(`select count(*)::int n
    from da_audit_event where action='organization.store_platform_closing_started'
      and target_id=$1`,[sellerId]))[0].n),legacyAuditBefore,
    "Revoked and foreign Store attempts must add no closing audit")
  // Native Store fixture has >30 earlier applications. Inspect the existing
  // bounded Staff queue across actual server pages, not only the newest 30.
  let found=false,foundPage=-1
  for(let page=0;page<50;page++){
    const list=await read(staff,path+"?page="+page)
    assert.equal(list.status,200,"Strong independently authorized Staff lists Stores")
    assert.ok(Array.isArray(list.body?.candidates))
    if(list.body.candidates.some((x:any)=>
      x.organization_id===ownerOrgId&&x.seller_id===sellerId)){found=true;foundPage=page;break}
    if(list.body.has_more!==true)break
  }
  assert.equal(found,true,"Existing approved source Store must remain accessible in Staff pagination")
  assert.equal((await read(staff,mailPath)).status,403,
    "Staff cannot inspect email readiness before the verified closure exists")
  const count=async()=>Number((await q(`select count(*)::int n from da_audit_event
    where resource='store-platform-closing' and target_id=$1`,[sellerId]))[0].n)
  const auditBefore=await count()
  assert.equal((await write(staff,path,{
    organization_id:ownerOrgId,seller_id:sellerId,request_id:requestId,reason},true)).status,403,
    "Forged CSRF must not create a closure")
  assert.equal(await count(),auditBefore)
  // Real native Medusa verification precedes the first real Staff Chrome
  // form submit. The UI itself must show the server-derived count of ONE.
  // Only this disposable Medusa 2.22.3 AuthVerification record is created
  // and confirmed. No browser-claimed email and no production verification
  // shortcuts: the native Auth module issues and consumes its own code.
  const ownerBindings=await q("select auth_identity_id from da_login_binding where person_id=$1 and actor_type='user' and revoked_at is null and verified_at is not null",[ownerPersonId])
  assert.equal(ownerBindings.length,1)
  const authId=ownerBindings[0].auth_identity_id
  const existingProof=await auth.listAuthVerifications({
    auth_identity_id:authId,entity_type:"email"
  },{take:null})
  const verifiedRecord=existingProof.find((v:any)=>v.entity_id===ownerEmail&&Boolean(v.verified_at))
  let challengeId:string
  if(verifiedRecord){
    challengeId=verifiedRecord.id
  }else{
    const challenge=await auth.requestAuthVerification({
      auth_identity_id:authId,entity_id:ownerEmail,entity_type:"email",code_provider:"token"
    })
    assert.ok(typeof challenge.code==="string"&&challenge.code.length>=16)
    const pending=await auth.listAuthVerifications({
      auth_identity_id:authId,entity_type:"email"
    },{take:null})
    assert.equal(pending.some((v:any)=>v.id===challenge.id&&!v.verified_at),true)
    await auth.confirmAuthVerification({auth_identity_id:authId,code:challenge.code,
      code_provider:"token"})
    const nativeProof=await auth.listAuthVerifications({
      auth_identity_id:authId,entity_type:"email"
    },{take:null})
    assert.equal(nativeProof.some((v:any)=>v.id===challenge.id&&v.verified_at),true)
    challengeId=challenge.id
  }
  await staff.send("Page.bringToFront")
  await staff.openWorkspace("/platform")
  await staff.eval("window.__b22ReloadMarker=true")
  await staff.send("Page.reload",{ignoreCache:true})
  await staff.wait("window.__b22ReloadMarker!==true && "+
    "document.readyState==='complete' && "+
    "!document.getElementById('workspace').hidden && "+
    "!document.getElementById('platform-closing-panel').hidden")
  for(let page=0;page<foundPage;page++){
    assert.equal(await staff.eval("!document.getElementById('platform-closing-more').hidden"),true)
    await staff.click("#platform-closing-more")
    await staff.wait("document.getElementById('platform-closing-status').textContent!=='Yetkili mağazalar doğrulanıyor…'")
  }
  const canSelect=await staff.eval("(()=>{const e=document.querySelector('#platform-closing-form select[name=seller_id]');"+
    "if(!e||!Array.from(e.options).some(o=>o.value==="+JSON.stringify(sellerId)+"))return false;"+
    "e.value="+JSON.stringify(sellerId)+";e.dispatchEvent(new Event('change',{bubbles:true}));return e.value==="+JSON.stringify(sellerId)+"})()")
  assert.equal(canSelect,true,"Real Staff UI must offer the same paginated Seller")
  await staff.input("#platform-closing-form textarea[name=reason]",reason)
  await staff.click("#platform-closing-form input[name=confirmed]")
  await staff.click("#platform-closing-form button[type=submit]")
  // The POST's first mail-read is followed by a live Store-list refresh,
  // which starts a second authorized mail-read. Assert the FINAL refresh,
  // not its transient first result while the second displays "loading".
  await staff.wait("document.getElementById('platform-closing-status').textContent.includes('Gerekçe ile yeni satışları derhal durdurabilirsiniz.')&&"+
    "document.getElementById('platform-closing-mail-status').textContent.includes('doğrulanmış e-posta kimliği 1')")
  const mailUi=await staff.eval("(()=>{const e=document.getElementById('platform-closing-mail-status');return {text:e.textContent,role:e.getAttribute('role'),live:e.getAttribute('aria-live')}})()")
  assert.match(mailUi.text,/Korunan Owner 1, doğrulanmış e-posta kimliği 1/)
  assert.match(mailUi.text,/Owner 1: .*deneme [0-4]\/4/)
  assert.match(mailUi.text,/itiraz saati henüz başlamadı/)
  assert.match(mailUi.text,/Kesin kapatma engelleri:/)
  assert.match(mailUi.text,/mali ve hukuki yükümlülüklerin temizlendiği doğrulanmadı/)
  assert.match(mailUi.text,/bu mağazaya bağlı gerçek geçmiş sipariş kaydı saptandı/,
    "Prior native Seller OrderGroup must be signposted to authorized Staff")
  assert.match(mailUi.text,/geri dönüşsüz kapatma kapalıdır/)
  assert.equal(mailUi.role,"status")
  assert.equal(mailUi.live,"polite")
  await verifyStaffMailRealHttpSelectionRace(staff,sellerId,foundPage)
  const createdRows=await q("select request_id,state,version from da_store_platform_closing where seller_id=$1 and organization_id=$2",[sellerId,ownerOrgId])
  assert.equal(createdRows.length,1)
  assert.equal(createdRows[0].state,"notification_unverified")
  assert.equal(Number(createdRows[0].version),1)
  assert.match(createdRows[0].request_id,/^dascp_[a-f0-9]{32}$/)
  requestId=createdRows[0].request_id
  const mailReadiness=await read(staff,mailPath)
  assert.equal(mailReadiness.status,200)
  assert.equal(mailReadiness.body?.status,"not_ready")
  assert.equal(mailReadiness.body?.protected_owner_count,1)
  assert.equal(mailReadiness.body?.private_receipt_count,1)
  assert.equal(mailReadiness.body?.verified_email_identity_count,1,
    "Native-confirmed Owner email is visible to the real Staff HTTPS route")
  assert.equal(mailReadiness.body?.mailbox_delivery_verified_count,0)
  assert.equal(mailReadiness.body?.deadline_started,false)
  assert.equal(mailReadiness.body?.native_order_history_observed,true,
    "Real prior Mercur OrderGroup is observed, not financially cleared")
  // B22 terminal-finance prerequisite: prove that the actual installed
  // Mercur/Medusa query graph can expose a Seller-linked native Order's
  // payment/refund relations. The checkout fixture uses zero external money;
  // observing no payment here proves NOTHING about Seller-wide debt or legal
  // clearance. Do not wire this probe into a production authorization gate.
  const nativeSeller=container.resolve("seller") as {
    listOrderGroups(filter:{seller_id:string},config:{take:number}):
      Promise<Array<{id:string}>>
  }
  const nativeSellerGroups=await nativeSeller.listOrderGroups(
    {seller_id:sellerId},{take:2})
  assert.ok(Array.isArray(nativeSellerGroups)&&nativeSellerGroups.length>0,
    "The authorized Store has a real native Seller-linked OrderGroup")
  const groupId=nativeSellerGroups[0]?.id
  assert.match(groupId??"",/^og_[A-Za-z0-9_-]{1,123}$/)
  const nativeFinance=await query.graph({
    entity:"order_group",filters:{id:groupId},
    fields:["id","orders.id","orders.payment_collections.id",
      "orders.payment_collections.payments.id",
      "orders.payment_collections.payments.refunds.id"]
  })
  assert.ok(Array.isArray(nativeFinance.data)&&nativeFinance.data.length===1)
  assert.equal(nativeFinance.data[0]?.id,groupId)
  const linkedOrders=nativeFinance.data[0]?.orders
  assert.ok(Array.isArray(linkedOrders)&&linkedOrders.length>0,
    "Native Seller OrderGroup must retain real Seller Order links")
  for(const order of linkedOrders){
    assert.match(order?.id??"",/^order_[A-Za-z0-9_-]+$/)
    assert.ok(Object.prototype.hasOwnProperty.call(order,"payment_collections"),
      "Native Medusa must explicitly project the payment collection relation")
    assert.ok(Array.isArray(order.payment_collections),
      "An empty native payment collection list is not financial clearance")
    for(const collection of order.payment_collections){
      assert.ok(Array.isArray(collection.payments))
      for(const payment of collection.payments)
        assert.ok(Array.isArray(payment.refunds),
          "Native refund relation must be queryable, even when empty")
    }
  }
  assert.equal(mailReadiness.body?.terminal_preflight.financial_legal_clearance_verified,false,
    "A native payment/refund graph can never imply complete legal clearance")
  process.stdout.write("PASS B22 real PG16 native finance graph: Seller-scoped OrderGroup and Order payment/refund relations queried read-only; financial/legal clearance stays false, no payment/return execution\n")
  assert.equal(JSON.stringify(mailReadiness.body).includes("og_"),false,
    "Native OrderGroup IDs are not exposed to Staff")
  assert.deepEqual(mailReadiness.body?.terminal_preflight,{
    appeal_window_elapsed:false,appeal_review_pending:false,
    appeal_accepted:false,notification_exception_review_required:false,
    financial_legal_clearance_verified:false,
    permanent_finalization_enabled:false
  },"No delivery/clock or finance verification can permit terminal closure")
  assert.equal(mailReadiness.body?.permanent_finalization_enabled,false)
  assert.equal(JSON.stringify(mailReadiness.body).includes("@example.invalid"),false)
  assert.equal(JSON.stringify(mailReadiness.body).includes(reason),false)

  const verifiedReadiness=await read(staff,mailPath)
  assert.equal(verifiedReadiness.status,200)
  assert.equal(verifiedReadiness.body?.protected_owner_count,1)
  assert.equal(verifiedReadiness.body?.verified_email_identity_count,1,
    "One genuinely native-confirmed protected Owner email must count as 1")
  assert.equal(verifiedReadiness.body?.mailbox_delivery_verified_count,0)
  assert.equal(verifiedReadiness.body?.mandatory_email_verified,false)
  assert.equal(verifiedReadiness.body?.deadline_started,false)
  assert.equal(JSON.stringify(verifiedReadiness.body).includes(ownerEmail),false)
  assert.equal(JSON.stringify(verifiedReadiness.body).includes(reason),false)
  // A real verified proof without its canonical Person→Actor mapping is
  // ambiguous and must not be counted. The mutation is limited to the task's
  // disposable native mapping row, restored before any Owner operation.
  const ownerMappings=await q("select id from da_actor_mapping where person_id=$1 and actor_type='user' and deleted_at is null",[ownerPersonId])
  assert.equal(ownerMappings.length,1)
  await q("update da_actor_mapping set deleted_at=clock_timestamp() where id=$1",[ownerMappings[0].id])
  try{
    const unresolved=await read(staff,mailPath)
    assert.equal(unresolved.status,200)
    assert.equal(unresolved.body?.verified_email_identity_count,0)
    assert.equal(unresolved.body?.unresolved_identity_count,1)
    assert.equal(unresolved.body?.deadline_started,false)
  }finally{
    await q("update da_actor_mapping set deleted_at=null where id=$1",[ownerMappings[0].id])
  }
  const mappingRestored=await read(staff,mailPath)
  assert.equal(mappingRestored.status,200)
  assert.equal(mappingRestored.body?.verified_email_identity_count,1,
    "Canonical mapping restoration must restore positive native proof counting")
  // Native soft-delete simulates only this test-owned proof's revocation.
  // The Owner's actual login, MFA and Store authorization stay untouched.
  await q("update auth_verification set deleted_at=clock_timestamp() where id=$1 and auth_identity_id=$2",[challengeId,authId])
  try{
    const revokedReadiness=await read(staff,mailPath)
    assert.equal(revokedReadiness.status,200)
    assert.equal(revokedReadiness.body?.verified_email_identity_count,0,
      "Soft-deleted native email proof must not be treated as verified")
    assert.equal(revokedReadiness.body?.mandatory_email_verified,false)
    assert.equal(revokedReadiness.body?.deadline_started,false)
  }finally{
    await q("update auth_verification set deleted_at=null where id=$1 and auth_identity_id=$2",[challengeId,authId])
  }
  assert.equal((await read(browser,mailPath)).status,403,
    "Protected Owner cannot use independent platform Staff preflight")
  assert.equal((await read(staff,mailPath+"&unknown=1")).status,400)
  const state=await read(browser,readPath)
  assert.equal(state.status,200)
  assert.equal(state.body?.reason,reason)
  assert.equal(state.body?.state,"notification_unverified")
  assert.equal(state.body?.deadline_started,false)
  assert.equal(state.body?.permanent_finalization_enabled,false)
  assert.equal((await read(staff,readPath)).status,403,
    "Staff task cannot read an unrelated Owner's private reason screen")
  const replay=await write(staff,path,{
    organization_id:ownerOrgId,seller_id:sellerId,request_id:requestId,reason})
  assert.equal(replay.status,200)
  assert.equal(replay.body?.replayed,true)
  assert.equal(await count(),auditBefore+1)
  assert.equal((await write(staff,path,{
    organization_id:ownerOrgId,seller_id:sellerId,
    request_id:"dascp_"+randomBytes(16).toString("hex"),reason})).status,409)
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),false,
    "Platform closure blocks Store sales even though native Seller is still open")
  assert.deepEqual((await q("select id,status,name,handle from seller where id=$1",
    [sellerId]))[0],before,"Closure must not rewrite native Seller/name/URL")
  // A real HTTPS Buyer catalogue must stop advertising Gamma's existing
  // Offer immediately. The mapped historical Cart stays readable but its
  // read-only seller-scope is NOT permission to buy or start checkout.
  const closedCatalog=await read(buyer,catalogPage)
  assert.equal(closedCatalog.status,200)
  assert.ok(Array.isArray(closedCatalog.body?.stores))
  assert.equal(closedCatalog.body.stores.some((store:any)=>store.id===sellerId),false,
    "Platform-closed Gamma must disappear from the real Buyer HTTPS catalogue")
  assert.equal(closedCatalog.body?.checkout_ready,false)
  const mappedCart=await read(buyer,buyerScopePath)
  assert.equal(mappedCart.status,200,
    "Read-only attribution mapping does not bypass sale/checkout restrictions")
  assert.equal(mappedCart.body?.checkout_ready,false)
  assert.equal(await foundation.authorizeBuyerCheckout(
    checkoutCartId,customerId,[sellerId]),false,
    "Platform closure must independently deny final L for the previously authorized Cart")
  const [attribution]=await q(`select organization_id,customer_id
    from da_buyer_cart_attribution where cart_id=$1`,[checkoutCartId])
  assert.equal(attribution.organization_id,buyerOrganizationId)
  assert.equal(attribution.customer_id,customerId)
  assert.equal((await q("select count(*)::int n from order_group where cart_id=$1",
    [checkoutCartId]))[0].n,0,
    "Denied checkout may not create an OrderGroup")
  const {data:orderLinks}=await query.graph({
    entity:"order_cart",fields:["order_id"],filters:{cart_id:checkoutCartId}
  })
  assert.equal(orderLinks.length,0,"Denied Cart may not create any Order link")
  const {data:paymentLinks}=await query.graph({
    entity:"cart_payment_collection",fields:["payment_collection_id"],
    filters:{cart_id:checkoutCartId}
  })
  assert.equal(paymentLinks.length,0,
    "Denied Cart may not attach a native payment collection")
  const notifications=await q(`select count(*)::int n from da_notification_receipt n
    join da_audit_event e on e.id=n.audit_event_id
    where e.target_id=$1 and e.action='organization.store_platform_closing_started'
      and n.person_id=$2`,[sellerId,ownerPersonId])
  assert.equal(notifications[0].n,1,"Every active protected Owner receives durable private receipt")
  const notices=await read(browser,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.equal(notices.status,200)
  const closureNotice=notices.body.notifications?.find((x:any)=>
    x.title==="Platform mağaza kapatma incelemesi başladı")
  assert.ok(closureNotice,
    "The real current protected Owner must read the closure security receipt")
  assert.match(closureNotice.description,/platform kararıyla yeni satışlar durduruldu/)
  assert.match(closureNotice.description,/güvenli şirket alanınızda/)
  assert.match(closureNotice.description,/İtiraz saatini ve gerekçeyi/)
  assert.equal(closureNotice.description.includes("Mevcut faal mağazalar etkilenmez"),false)
  assert.equal(JSON.stringify(notices.body).includes(reason),false,
    "Private closure explanation never enters a generic notification payload")
  const foreignNotices=await read(staff,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.ok(foreignNotices.status===200||foreignNotices.status===403)
  assert.equal(JSON.stringify(foreignNotices.body).includes(
    "Platform mağaza kapatma incelemesi başladı"),false,
    "An unrelated Staff/Organization role must not read Owner-only receipts")
  // Real browser Owner UI: normal HTTPS reload, Organization selection and
  // CDP mouse/keyboard submit. No synthetic .onsubmit() or hidden DOM override.
  await browser.send("Page.bringToFront")
  await browser.eval("window.__b22ReloadMarker=true")
  await browser.send("Page.reload",{ignoreCache:true})
  await browser.wait("window.__b22ReloadMarker!==true&&document.readyState==='complete'&&document.visibilityState==='visible'&&!document.getElementById('workspace').hidden")
  await browser.select(ownerOrgName,"owner")
  await browser.wait("!document.getElementById('store-owner-pause-panel').hidden")
  await browser.click("#notification-bell")
  await browser.wait("!document.getElementById('notification-panel').hidden && "+
    "document.getElementById('notification-list').textContent.includes('platform kararıyla yeni satışlar durduruldu')")
  assert.equal(await browser.eval(
    "Array.from(document.querySelectorAll('#notification-list li')).some("+
    "li=>li.querySelector('h3')?.textContent==='Platform mağaza kapatma incelemesi başladı' && "+
    "li.querySelector('p')?.textContent.includes('Mevcut faal mağazalar etkilenmez'))"),false)
  await browser.click("#notification-close")
  const selected=await browser.eval(`(()=>{
    const x=document.querySelector('#store-owner-pause-form select[name=seller_id]');
    if(!x||!Array.from(x.options).some(o=>o.value===${JSON.stringify(sellerId)}))return false;
    x.value=${JSON.stringify(sellerId)};x.dispatchEvent(new Event('change',{bubbles:true}));
    return x.value===${JSON.stringify(sellerId)};
  })()`)
  assert.equal(selected,true)
  await browser.wait("!document.getElementById('store-platform-appeal-panel').hidden")
  // #307 P2: although native Seller remains 'open', the actual protected
  // Owner's personal HTTPS pause state must honor the separate platform
  // closure; all voluntary controls stay disabled after a real page reload.
  const pausePath="/organization/store-owner-pause?"+
    new URLSearchParams({organization_id:ownerOrgId,seller_id:sellerId})
  const ownerPauseRead=await read(browser,pausePath)
  assert.equal(ownerPauseRead.status,200)
  assert.equal(ownerPauseRead.body.store_status,"open",
    "Native Seller remains open; separate platform closure blocks sales")
  assert.equal(ownerPauseRead.body.platform_closed,true)
  assert.equal((await read(staff,pausePath)).status,403,
    "Unrelated Staff cannot obtain protected Owner pause state")
  await browser.wait("document.getElementById('store-owner-pause-status')."+
    "textContent.includes('Mağaza platform kararıyla kapatıldı') && "+
    "document.querySelector('#store-owner-pause-form button[value=pause]').disabled && "+
    "document.querySelector('#store-owner-pause-form button[value=resume]').disabled && "+
    "document.querySelector('#store-owner-closing-form button[value=start]').disabled")
  const closedOwnerUi=await browser.eval("(()=>{const s=document.getElementById("+
    "'store-owner-pause-status');const a=document.querySelector("+
    "'#store-owner-closing-form input[name=consequences_acknowledged]');"+
    "a.checked=true;a.dispatchEvent(new Event('change',{bubbles:true}));"+
    "return {text:s.textContent,role:s.getAttribute('role'),"+
    "live:s.getAttribute('aria-live'),"+
    "pause:document.querySelector('#store-owner-pause-form button[value=pause]').disabled,"+
    "resume:document.querySelector('#store-owner-pause-form button[value=resume]').disabled,"+
    "start:document.querySelector('#store-owner-closing-form button[value=start]').disabled}})()")
  assert.ok(!closedOwnerUi.text.includes("Mağaza satışa açık"),
    "Platform-closed Store must never be described as open for sales")
  assert.deepEqual([closedOwnerUi.role,closedOwnerUi.live,
    closedOwnerUi.pause,closedOwnerUi.resume,closedOwnerUi.start],
    ["status","polite",true,true,true],
    "Accessible live status and all unavailable controls fail closed")
  const voluntaryWrites=()=>q(`select
    (select count(*)::int from da_audit_event e where e.target_id=$1
      and e.resource in ('store-owner-pause','store-owner-closing')) audits,
    (select count(*)::int from da_audit_outbox x
      join da_audit_event e on e.id=x.source_audit_event_id
      where e.target_id=$1 and e.resource in
        ('store-owner-pause','store-owner-closing')) outbox,
    (select count(*)::int from da_store_owner_pause where seller_id=$1) pauses,
    (select count(*)::int from da_store_owner_closing where seller_id=$1) closings`,
    [sellerId])
  const voluntaryBefore=await voluntaryWrites()
  assert.equal((await write(browser,"/organization/store-owner-pause",{
    action:"resume",organization_id:ownerOrgId,seller_id:sellerId,
    request_id:"dasp_"+randomBytes(16).toString("hex"),
    expected_version:ownerPauseRead.body.version})).status,403,
    "Owner cannot resume platform-closed sales even through direct HTTPS")
  assert.equal((await write(browser,"/organization/store-owner-closing",{
    action:"start",organization_id:ownerOrgId,seller_id:sellerId,
    request_id:"dasc_"+randomBytes(16).toString("hex"),
    expected_version:0,consequences_acknowledged:true})).status,409,
    "Owner cannot start a conflicting separate closing clock")
  assert.deepEqual(await voluntaryWrites(),voluntaryBefore,
    "Denied Owner controls may not create pause/closing/audit/outbox")
  await browser.eval("(()=>{const a=document.querySelector("+
    "'#store-owner-closing-form input[name=consequences_acknowledged]');"+
    "a.checked=false;a.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: platform-closed native-open Seller Owner sale-status accessible and consistent, pause/resume/second closing disabled, direct HTTP403+409, zero voluntary audit/outbox\n")
  const ui=await browser.eval(`({
    reason:document.getElementById('store-platform-appeal-reason').textContent,
    status:document.getElementById('store-platform-appeal-status').getAttribute('role'),
    live:document.getElementById('store-platform-appeal-status').getAttribute('aria-live'),
    enabled:!document.querySelector('#store-platform-appeal-form button').disabled
  })`)
  assert.equal(ui.reason,"Platform karar gerekçesi: "+reason)
  assert.equal(ui.status,"status")
  assert.equal(ui.live,"polite")
  assert.equal(ui.enabled,true)
  await verifyCrossSessionClosingReason({
    browser,staff,reason,ownerOrgName,foreignOrgName,privatePath:readPath,
    ownerEmail,ownerPassword,ownerPersonId,
    foreignEmail,foreignPassword,foreignPersonId
  })
  // Re-revoke Owner A's proof (restored temporarily for verifyCrossSessionClosingReason login)
  // and clear any pre-existing proof for the soon-to-be second Owner so this section starts
  // with zero verified email proofs as originally asserted below.
  await q("update auth_verification set deleted_at=clock_timestamp() where id=$1 and auth_identity_id=$2",[challengeId,authId])
  const preSecondBindings=await q("select auth_identity_id from da_login_binding "+
    "where person_id=$1 and actor_type='user' and revoked_at is null "+
    "and verified_at is not null",[staffPersonId])
  if(preSecondBindings.length===1){
    await q("update auth_verification set deleted_at=clock_timestamp() where auth_identity_id=$1 and entity_type='email' and deleted_at is null",
      [preSecondBindings[0].auth_identity_id])
  }
  // Add B as the genuine second protected Gamma Owner only AFTER all foreign
  // Staff/Owner denial checks. This reuses the later fixture's same membership
  // and never relaxes any production Owner-protection or Staff permission.
  const [secondOwnerMembership]=await foundation.createMemberships([{
    organization_id:ownerOrgId,person_id:staffPersonId,
    role:"owner",status:"active",protected_owner:true
  }])
  assert.match(secondOwnerMembership.id,/^[A-Za-z0-9_-]+$/)
  assert.notEqual(staffPersonId,ownerPersonId)
  const newlyProtected=await read(staff,mailPath)
  assert.equal(newlyProtected.status,200)
  assert.equal(newlyProtected.body?.protected_owner_count,2)
  assert.equal(newlyProtected.body?.private_receipt_count,1,
    "Only the initial Owner may hold the original closure audit receipt")
  // The first Owner's native proof was deliberately soft-deleted in the earlier
  // negative acceptance. Keep it revoked; the second Owner must obtain their
  // own proof without changing the first Owner's state.
  // The SECOND protected Owner must acquire their OWN native Medusa email
  // verification, not inherit the first Owner's proof. This test uses the
  // existing real Chrome HTTPS route and disposable Medusa Auth/PG16 state.
  assert.equal(newlyProtected.body?.verified_email_identity_count,0,
    "New protected Owner cannot inherit another Person's verified email")
  const secondaryBindings=await q("select auth_identity_id from da_login_binding "+
    "where person_id=$1 and actor_type='user' and revoked_at is null "+
    "and verified_at is not null",[staffPersonId])
  assert.equal(secondaryBindings.length,1)
  const secondaryAuthId=secondaryBindings[0].auth_identity_id
  assert.notEqual(secondaryAuthId,authId,
    "Two protected Owners must use independent native Auth identities")
  const priorSecond=await auth.listAuthVerifications({
    auth_identity_id:secondaryAuthId,entity_type:"email"
  },{take:null})
  assert.equal(priorSecond.some((v:any)=>!!v.verified_at),false,
    "The second Owner starts with no native verified email proof")
  const secondaryChallenge=await auth.requestAuthVerification({
    auth_identity_id:secondaryAuthId,entity_id:foreignEmail,
    entity_type:"email",code_provider:"token"
  })
  assert.ok(typeof secondaryChallenge.code==="string"&&
    secondaryChallenge.code.length>=16)
  try{
    const result=await staff.callFunction(
      "async function(code){const send=async(method)=>{"+
      "const r=await fetch('/auth/verify-email'+(method==='GET'?"+
      "'?token='+encodeURIComponent(code):''),{method,"+
      "headers:method==='POST'?{'content-type':'application/json'}:{},"+
      "body:method==='POST'?JSON.stringify({token:code}):undefined,"+
      "cache:'no-store'});const b=await r.json();"+
      "return {http:r.status,ok:b.ok,state:b.status}};"+
      "return {before:await send('GET'),confirmed:await send('POST'),"+
      "after:await send('GET'),replay:await send('POST')}}",
      secondaryChallenge.code)
    assert.deepEqual(result.before,{http:200,ok:true,state:"pending"},
      "Real Chrome GET must never consume the native verification code")
    assert.deepEqual(result.confirmed,{http:200,ok:true,state:"confirmed"},
      "Explicit real Chrome POST must consume the native verification code")
    assert.deepEqual(result.after,{http:200,ok:false,state:"consumed"},
      "Real Chrome GET must reflect the consumed native email proof")
    assert.ok([400,409].includes(result.replay.http)&&result.replay.ok===false,
      "Native email confirmation token must deny a second POST")
    const proof=await auth.listAuthVerifications({
      auth_identity_id:secondaryAuthId,entity_type:"email"
    },{take:null})
    assert.equal(proof.some((v:any)=>v.id===secondaryChallenge.id&&!!v.verified_at),
      true,"The second Person's real Medusa proof must persist in PostgreSQL")
    const twoVerified=await read(staff,mailPath)
    assert.equal(twoVerified.status,200)
    assert.equal(twoVerified.body?.protected_owner_count,2)
    assert.equal(twoVerified.body?.verified_email_identity_count,1,
      "Staff readiness must count only the second Owner while the first is revoked")
    assert.equal(twoVerified.body?.private_receipt_count,1,
      "Verification may not invent another Owner's original closing receipt")
    assert.equal(twoVerified.body?.mailbox_delivery_verified_count,0)
    assert.equal(twoVerified.body?.deadline_started,false)
    assert.equal(twoVerified.body?.permanent_finalization_enabled,false)
    assert.equal(JSON.stringify(twoVerified.body).includes(foreignEmail),false,
      "Aggregate Staff readiness must not expose the second Owner's email")
  }finally{
    // The second proof belongs only to this disposable test. Restore the
    // original unverified identity before subsequent B22 acceptance checks.
    const retired=await q("update auth_verification set "+
      "deleted_at=clock_timestamp() where id=$1 and auth_identity_id=$2 "+
      "and deleted_at is null returning id",
      [secondaryChallenge.id,secondaryAuthId])
    assert.deepEqual(retired,[{id:secondaryChallenge.id}])
  }
  const restoredVerification=await read(staff,mailPath)
  assert.equal(restoredVerification.status,200)
  assert.equal(restoredVerification.body?.verified_email_identity_count,0)
  assert.equal(restoredVerification.body?.protected_owner_count,2)
  assert.equal(restoredVerification.body?.private_receipt_count,1)
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: second protected Owner native email verification from pending through real GET/POST to consumed; first Owner revoked proof unchanged, readiness 0-to-1 then cleanup restores 0; private receipts immutable, no mailbox delivery or finalizer\n")
  // The existing Owner A already has the genuine native SellerMember link.
  // B receives its native Member linkage only later in B22; do NOT invent it.
  // Grant A the same real platform task temporarily in this disposable DB,
  // then revoke it even if the forced lock race fails.
  const dualRoleGrantId="da_staff_dual_"+randomBytes(8).toString("hex")
  const dualGrant=await q(`insert into da_platform_staff_grant
    (id,person_id,task,resource,granted_by_person_id,reason)
    values($1,$2,'store.closing.manage','platform',$2,
      'B22 disposable same Person Staff-Owner lock race')
    returning id`,[dualRoleGrantId,ownerPersonId])
  assert.deepEqual(dualGrant,[{id:dualRoleGrantId}])
  try{
    await verifyDualRolePlatformOwnerLockOrder({
      staff:browser,q,pgUrl:input.pgUrl,personId:ownerPersonId,
      organizationId:ownerOrgId,sellerId
    })
  }finally{
    const revoked=await q(`update da_platform_staff_grant
      set revoked_at=clock_timestamp()
      where id=$1 and revoked_at is null returning id`,[dualRoleGrantId])
    assert.deepEqual(revoked,[{id:dualRoleGrantId}],
      "Task-only dual Staff grant must never survive this isolated race")
  }
  await runPlatformClosingEmailTick(container)
  const originalRecipients=await q(`select n.person_id
    from da_notification_receipt n
    join da_store_platform_closing c on c.source_audit_event_id=n.audit_event_id
    where c.seller_id=$1 order by n.person_id`,[sellerId])
  assert.deepEqual(originalRecipients,[{person_id:ownerPersonId}],
    "Late Owner must NEVER be inserted into the original Staff decision recipient history")
  const currentOwnerNotices=await read(staff,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.equal(currentOwnerNotices.status,200)
  const lateNotice=currentOwnerNotices.body.notifications?.find((n:any)=>
    n.title==="Sorumluluğunuza yeni geçen mağazada kapatma süreci var")
  assert.ok(lateNotice,"New protected Owner must receive a separately dated current closure notice")
  assert.equal(lateNotice.read_at,null)
  assert.equal(new Date(lateNotice.created_at).getTime()>=
    new Date((await q("select started_at from da_store_platform_closing where seller_id=$1",
      [sellerId]))[0].started_at).getTime(),true)
  assert.equal((await read(browser,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))).body.notifications.some((n:any)=>
      n.id===lateNotice.id),false,
    "Other Owner must not read a newly promoted person's private notice")
  const readLate=await write(staff,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId),{id:lateNotice.id})
  assert.equal(readLate.status,200)
  const afterRead=await read(staff,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.ok(afterRead.body.notifications.some((n:any)=>
    n.id===lateNotice.id&&n.read_at!==null),
    "Late Owner's new notice has an independent persistent read state")
  assert.equal(newlyProtected.body?.mandatory_email_verified,false)
  assert.equal(newlyProtected.body?.deadline_started,false)
  // Isolated synthetic sent-link record: this proves the real Owner HTTPS
  // callback, NOT SMTP transport or mailbox delivery. Scheduled job and
  // four-send retry require their own actual execution evidence.
  const emailToken=randomBytes(32).toString("hex")
  const tokenDigest=createHash("sha256").update(emailToken).digest("hex")
  const visitPath="/organization/store-platform-closing-email-visit"
  const queue=await q(`select person_id,attempts from da_store_platform_closing_email
    where seller_id=$1 and person_id=$2`,[sellerId,ownerPersonId])
  assert.equal(queue.length,1,"Closing must create exactly one Owner mail queue row")
  await q(`insert into da_store_platform_closing_email_link
    (seller_id,person_id,attempt,token_sha256) values ($1,$2,4,$3)`,
    [sellerId,ownerPersonId,tokenDigest])
  assert.equal((await read(browser,visitPath)).status,401,
    "GET scanner cannot activate or disclose the email link")
  assert.equal((await write(staff,visitPath,{token:emailToken})).status,403,
    "Another protected Owner must not use the first Owner's link")
  assert.equal((await write(browser,visitPath,{token:emailToken},true)).status,403,
    "Forged CSRF cannot confirm notification")
  assert.equal((await write(browser,visitPath,{token:randomBytes(32).toString("hex")})).status,403,
    "Unrecognized random link must reveal no closure")
  const proof=await write(browser,visitPath,{token:emailToken})
  assert.equal(proof.status,200)
  assert.equal(proof.body?.viewed,true)
  assert.equal(proof.body?.reason,reason)
  assert.equal(proof.body?.deadline_started,true)
  const clockRows=await q(`select deadline_started_at,deadline_basis,
    admin_alert_at from da_store_platform_closing where seller_id=$1`,[sellerId])
  assert.equal(clockRows.length,1)
  assert.equal(clockRows[0].deadline_basis,"owner_delivery")
  assert.equal(clockRows[0].admin_alert_at,null)
  assert.ok(clockRows[0].deadline_started_at)
  const originalStart=new Date(clockRows[0].deadline_started_at).toISOString()
  const deadlineAudit=await q(`select e.id,e.new_values
    from da_audit_event e join da_audit_outbox x
      on x.source_audit_event_id=e.id
      and x.source_module='dogruadres-access' and x.deleted_at is null
    where e.organization_id=$1 and e.target_id=$2
      and e.action='organization.store_platform_closing_deadline_started'
      and e.resource='store-platform-closing'
      and e.role_context='owner' and e.deleted_at is null
      and e.new_values->>'basis'='owner_delivery'
      and (e.new_values->>'deadline_started_at')::timestamptz=$3::timestamptz`,
      [ownerOrgId,sellerId,originalStart])
  assert.equal(deadlineAudit.length,1,
    "Owner delivery clock and one canonical Foundation audit/outbox must commit together")
  assert.equal(JSON.stringify(deadlineAudit).includes(emailToken),false,
    "Email link secret must not be copied to Foundation audit")
  assert.equal(JSON.stringify(deadlineAudit).includes(reason),false,
    "Private closing reason must not be copied to Foundation audit")
  const secondVisit=await write(browser,visitPath,{token:emailToken})
  assert.equal(secondVisit.status,200,"Same authorized Owner may reread notice")
  assert.equal((await q(`select deadline_started_at from da_store_platform_closing
    where seller_id=$1`,[sellerId]))[0].deadline_started_at.toISOString(),originalStart,
    "Revisiting must not restart 10+20 appeal time")
  const auditedReplays=await q(`select count(*)::int as n
    from da_audit_event where organization_id=$1 and target_id=$2
      and action='organization.store_platform_closing_deadline_started'
      and deleted_at is null`,[ownerOrgId,sellerId])
  assert.equal(Number(auditedReplays[0].n),1,
    "Replaying the Owner link must not create a duplicate deadline audit")
  const during=await read(browser,readPath)
  assert.equal(during.status,200)
  assert.equal(during.body.deadline_started,true)
  assert.equal(during.body.deadline_basis,"owner_delivery")
  assert.equal(new Date(during.body.first_appeal_until).getTime()-
    new Date(during.body.deadline_started_at).getTime(),10*86400000)
  assert.equal(new Date(during.body.final_review_until).getTime()-
    new Date(during.body.deadline_started_at).getTime(),30*86400000)
  assert.equal(during.body.permanent_finalization_enabled,false)
  const deliveryStatus=await read(staff,mailPath)
  assert.equal(deliveryStatus.status,200)
  assert.equal(deliveryStatus.body.mailbox_delivery_verified_count,1)
  assert.equal(deliveryStatus.body.deadline_started,true)
  assert.equal(deliveryStatus.body.deadline_basis,"owner_delivery")
  assert.equal(deliveryStatus.body.terminal_preflight.appeal_window_elapsed,false)
  assert.equal(deliveryStatus.body.terminal_preflight.financial_legal_clearance_verified,false)
  assert.equal(deliveryStatus.body.terminal_preflight.permanent_finalization_enabled,false)
  assert.equal(deliveryStatus.body.smtp_accepted_count,
    deliveryStatus.body.email_statuses.filter((x:any)=>x.smtp_accepted===true).length,
    "An Owner link visit must not erase an earlier SMTP acceptance or fabricate one")
  assert.equal(deliveryStatus.body.email_statuses.some((x:any)=>x.link_visited_at),true)
  assert.equal(JSON.stringify(deliveryStatus.body).includes(emailToken),false)
  assert.equal(JSON.stringify(deliveryStatus.body).includes(reason),false)
  // A delayed fourth email-slot result must not add an admin alert or
  // restart an already-proved Owner-delivery clock.
  await q(`update da_store_platform_closing_email
    set attempts=4,last_result='delivered',claim_id=null,lease_until=null,
      next_attempt_at=clock_timestamp()-interval '1 hour'
    where seller_id=$1 and person_id=$2 and delivered_at is not null`,
    [sellerId,ownerPersonId])
  assert.equal(await foundation.settlePlatformClosingAdminFallback(),0,
    "Exhaustion must not override a previously started Owner-delivery clock")
  const lateAdminNotices=await q(`select count(*)::int as n
    from da_store_platform_closing_admin_notice where seller_id=$1`,[sellerId])
  assert.equal(Number(lateAdminNotices[0].n),0,
    "No bogus admin failure notification after verified Owner delivery")
  assert.equal((await q(`select deadline_started_at from da_store_platform_closing
    where seller_id=$1`,[sellerId]))[0].deadline_started_at.toISOString(),originalStart,
    "Delayed email worker must never reset the canonical appeal clock")
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),false)
  assert.equal(await foundation.authorizeBuyerCheckout(checkoutCartId,customerId,[sellerId]),false)
  assert.equal(Number((await q('select count(*)::int n from "order"'))[0].n),orderBefore)
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: synthetic hashed email link strong Owner POST, foreign/forged CSRF/scanner GET denied, 10+20 server clock starts once, no finalizer or sales reopening\n")
  // An authenticated Owner link started the canonical server clock.
  // The first appeal must stay actionable in the real Chrome interface.
  await browser.click("#store-platform-appeal-refresh")
  await browser.wait("document.getElementById('store-platform-appeal-status').textContent.includes('10+20 günlük itiraz saati başladı')")
  assert.equal(await browser.eval(
    "!document.querySelector('#store-platform-appeal-form button').disabled"),true,
    "A started clock must not disable the protected Owner's first appeal")
  const appealReason="B22 sentetik yetkili Owner kapatma kararına itiraz ediyor"
  await browser.input("#store-platform-appeal-form textarea[name=reason]",appealReason)
  await browser.click("#store-platform-appeal-form button")
  await browser.wait("document.getElementById('store-platform-appeal-status').textContent.includes('İtiraz kaydedildi')")
  const appealed=await read(browser,readPath)
  assert.equal(appealed.status,200)
  assert.equal(appealed.body?.state,"appealed")
  assert.equal(appealed.body?.appeal_reason,appealReason)
  assert.equal(appealed.body?.deadline_started,true,
    "Submitting an appeal must preserve the already-started server clock")
  assert.equal(appealed.body?.permanent_finalization_enabled,false)
  const pendingFirst=await read(staff,mailPath)
  assert.equal(pendingFirst.status,200)
  assert.deepEqual(pendingFirst.body?.terminal_preflight,{
    appeal_window_elapsed:false,appeal_review_pending:true,
    appeal_accepted:false,notification_exception_review_required:false,
    financial_legal_clearance_verified:false,
    permanent_finalization_enabled:false
  },"Real first Owner appeal must remain undecided in Staff preflight")
  assert.equal((await q("select count(*)::int n from da_audit_event "+
    "where organization_id=$1 and target_id=$2 and "+
    "action='organization.store_platform_closing_deadline_started'",
    [ownerOrgId,sellerId]))[0].n,1,
    "Owner appeal must not create a second clock or deadline audit")
  const appealNotices=await read(browser,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.equal(appealNotices.status,200)
  const appealNotice=appealNotices.body.notifications?.find((x:any)=>
    x.title==="Mağaza kapatma itirazı kaydedildi")
  assert.ok(appealNotice,"Owner must receive a real private appeal receipt")
  assert.match(appealNotice.description,/Şirketinizin mağazası için itiraz kaydedildi/)
  assert.equal(appealNotice.description.includes("itirazınız kaydedildi"),false,
    "The actor-neutral message must not tell a co-Owner they made the appeal")
  assert.match(appealNotice.description,/yeni satışlar kapalı kalır/)
  assert.equal(appealNotice.description.includes("Mevcut faal mağazalar etkilenmez"),false)
  assert.equal(JSON.stringify(appealNotices.body).includes(appealReason),false)
  const appealRecipients=await q(`select n.person_id,n.id
    from da_notification_receipt n
    join da_audit_event e on e.id=n.audit_event_id
    where e.organization_id=$1 and e.target_id=$2
      and e.action='organization.store_platform_closing_appealed'
    order by n.person_id`,[ownerOrgId,sellerId])
  assert.equal(appealRecipients.length,2,
    "One genuine appeal must create exactly two private protected-Owner receipts")
  assert.deepEqual(new Set(appealRecipients.map((row:any)=>row.person_id)),
    new Set([ownerPersonId,staffPersonId]))
  assert.equal(appealRecipients.some((row:any)=>
    row.person_id===ownerPersonId&&row.id===appealNotice.id),true)
  const otherOwnerNotices=await read(staff,"/organization/notifications?organization="+
    encodeURIComponent(ownerOrgId))
  assert.equal(otherOwnerNotices.status,200,
    "Second protected Owner must read their own private appeal receipt over HTTPS")
  const otherOwnerAppeal=otherOwnerNotices.body.notifications?.find((x:any)=>
    x.title==="Mağaza kapatma itirazı kaydedildi")
  assert.ok(otherOwnerAppeal,"Non-appealing Owner must receive the same neutral notice")
  assert.equal(otherOwnerAppeal.description,appealNotice.description)
  assert.notEqual(otherOwnerAppeal.id,appealNotice.id,
    "Owners receive separate private receipts for the same canonical event")
  assert.equal(appealRecipients.some((row:any)=>
    row.person_id===staffPersonId&&row.id===otherOwnerAppeal.id),true)
  assert.equal(JSON.stringify(otherOwnerNotices.body).includes(appealReason),false)
  assert.equal(JSON.stringify(otherOwnerNotices.body).includes(reason),false)
  await browser.click("#notification-bell")
  await browser.wait("!document.getElementById('notification-panel').hidden && "+
    "document.getElementById('notification-list').textContent.includes('yeni satışlar kapalı kalır')")
  assert.equal(await browser.eval(
    "Array.from(document.querySelectorAll('#notification-list li')).some("+
    "li=>li.querySelector('h3')?.textContent==='Mağaza kapatma itirazı kaydedildi' && "+
    "li.querySelector('p')?.textContent.includes('Mevcut faal mağazalar etkilenmez'))"),false)
  await browser.click("#notification-close")
  // A's real Chrome UI has just displayed the notice. B did not submit
  // the appeal: their separate authenticated Chrome must display the SAME
  // impersonal description, never a forged action attribution or reason.
  await staff.send("Page.bringToFront")
  await staff.eval("window.__b22ReloadMarker=true;if(location.pathname!=='/platform')location.assign('/platform');else location.reload()")
  await staff.wait("window.__b22ReloadMarker!==true&&location.pathname==='/platform'&&document.readyState==='complete'&&document.visibilityState==='visible'&&!document.getElementById('workspace').hidden","F10-second-owner-platform-ready")
  await staff.select(ownerOrgName,"owner")
  await staff.wait("document.getElementById('notification-bell')&&!document.getElementById('notification-bell').hidden","F10-second-owner-bell-ready")
  await staff.click("#notification-bell")
  await staff.wait("!document.getElementById('notification-panel').hidden && "+
    "document.getElementById('notification-list').textContent.includes('Şirketinizin mağazası için itiraz kaydedildi')","F10-second-owner-appeal-notice")
  const secondOwnerUi=await staff.eval(`(()=>{
    const item=Array.from(document.querySelectorAll('#notification-list li'))
      .find(li=>li.querySelector('h3')?.textContent==='Mağaza kapatma itirazı kaydedildi');
    return item?{text:item.textContent,description:item.querySelector('p')?.textContent}:null;
  })()`)
  assert.ok(secondOwnerUi)
  assert.match(secondOwnerUi.description,/Şirketinizin mağazası için itiraz kaydedildi/)
  assert.equal(secondOwnerUi.description.includes("itirazınız kaydedildi"),false)
  assert.equal(secondOwnerUi.text.includes(appealReason),false)
  assert.equal(secondOwnerUi.text.includes(reason),false)
  await staff.click("#notification-close")
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  assert.equal(await count(),auditBefore+3)
  const [ledger]=await q(`select version,request_id,appeal_request_id,
    started_at,appealed_at from da_store_platform_closing where seller_id=$1`,[sellerId])
  assert.equal(ledger.version,2)
  assert.equal(ledger.request_id,requestId)
  assert.match(ledger.appeal_request_id,/^dapa_[a-f0-9]{32}$/)
  assert.ok(ledger.appealed_at&&ledger.started_at)
  const appealReplay=await write(browser,privatePath,{
    organization_id:ownerOrgId,seller_id:sellerId,
    request_id:ledger.appeal_request_id,expected_version:1,reason:appealReason})
  assert.equal(appealReplay.status,200)
  assert.equal(appealReplay.body.replayed,true)
  assert.equal((await write(browser,privatePath,{
    organization_id:ownerOrgId,seller_id:sellerId,
    request_id:"dapa_"+randomBytes(16).toString("hex"),
    expected_version:1,reason:appealReason})).status,409)
  assert.equal((await q("select count(*)::int n from da_store_platform_closing where seller_id=$1",
    [sellerId]))[0].n,1)
  assert.equal(await count(),auditBefore+3)
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),false,
    "Appeal does not re-enable sales or release the Store name")
  const appealedCatalog=await read(buyer,catalogPage)
  assert.equal(appealedCatalog.status,200)
  assert.equal(appealedCatalog.body?.stores?.some((store:any)=>store.id===sellerId),false,
    "Owner appeal must not restore Gamma to the real Buyer HTTPS catalogue")
  assert.equal(await foundation.authorizeBuyerCheckout(
    checkoutCartId,customerId,[sellerId]),false,
    "Owner appeal must not re-enable the final Buyer L")
  assert.equal(Number((await q('select count(*)::int n from "order"'))[0].n),orderBefore)
  assert.deepEqual((await q("select id,status,name,handle from seller where id=$1",
    [sellerId]))[0],before)
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: independent strong platform closing Staff stops sales, protected Owner sees private reason and submits real UI appeal; wrong Staff/Owner/CSRF/replay rejected, audit/outbox and Owner receipt durable, canonical 10+20 clock started on authenticated Owner link before first appeal; external mailbox delivery unverified and no finalization/native Order changes; Beta Buyer HTTPS catalogue Gamma visible-to-hidden, read-only Cart mapping unchanged, final L false, no OrderGroup/Order/payment; closing and appeal notification texts verified; two separate protected Owner Person sessions show actor-neutral appeal receipts in HTTPS/Chrome, no private reason; platform Staff Chrome verified Owner email 1, native ambiguous mapping 0/restored 1/revoked proof 0, 1-to-2 Owners during scheduled receipt reconciliation, no external mailbox delivery claim; one immutable clock, foreign denied\n")
  // Suspended Organization must NOT hide a durable platform-staff alert
  // after the real Foundation fallback commits its canonical clock/audit.
  // Every row below is a synthetic, disposable CI-only fixture.
  const suspendedSeller="sel_b22_suspended_mail_"+randomBytes(10).toString("hex")
  const suspendedRequest="dascp_"+randomBytes(16).toString("hex")
  const suspendedAudit="daaud_"+randomBytes(16).toString("hex")
  const suspendedOutbox="daaob_"+randomBytes(16).toString("hex")
  const suspendedReason="Sentetik askıya alınmış şirket güvenlik bildirim testi"
  const suspendedStart=new Date(Date.now()-73*3600000).toISOString()
  const sourceRows=await q(`select e.actor_person_id,e.actor_type,e.actor_id
    from da_store_platform_closing c
    join da_audit_event e on e.id=c.source_audit_event_id
    where c.seller_id=$1`,[sellerId])
  assert.equal(sourceRows.length,1)
  const source=sourceRows[0]
  assert.equal(source.actor_person_id,staffPersonId)
  await q(`insert into da_audit_event
    (id,actor_person_id,actor_type,actor_id,role_context,organization_id,
     action,module,resource,target_id,new_values,occurred_at)
    values ($1,$2,$3,$4,'platform_staff',$5,
      'organization.store_platform_closing_started','dogruadres-access',
      'store-platform-closing',$6,
      jsonb_build_object('request_id',$7::text,'state','notification_unverified',
        'reason_sha256',$8::text),$9::timestamptz)`,[
    suspendedAudit,source.actor_person_id,source.actor_type,source.actor_id,
    ownerOrgId,suspendedSeller,suspendedRequest,
    createHash("sha256").update(suspendedReason).digest("hex"),suspendedStart
  ])
  const sourceEnvelope={
    version:1,source_module:"dogruadres-access",
    source_audit_event_id:suspendedAudit,organization_id:ownerOrgId,
    actor:{person_id:source.actor_person_id,type:source.actor_type,
      id:source.actor_id,role_context:"platform_staff"},
    action:"organization.store_platform_closing_started",
    resource:"store-platform-closing",target_id:suspendedSeller,
    occurred_at:suspendedStart
  }
  await q(`insert into da_audit_outbox
    (id,source_audit_event_id,source_module,envelope_version,envelope,status)
    values ($1,$2,'dogruadres-access',1,$3::jsonb,'pending')`,
    [suspendedOutbox,suspendedAudit,JSON.stringify(sourceEnvelope)])
  await q(`insert into da_store_platform_closing
    (seller_id,organization_id,state,version,request_id,reason,
     source_audit_event_id,started_at)
    values ($1,$2,'notification_unverified',1,$3,$4,$5,$6::timestamptz)`,
    [suspendedSeller,ownerOrgId,suspendedRequest,suspendedReason,
      suspendedAudit,suspendedStart])
  for(const person of [ownerPersonId,staffPersonId]){
    await q(`insert into da_store_platform_closing_email
      (seller_id,person_id,next_attempt_at,attempts,last_result)
      values ($1,$2,$3::timestamptz,4,'unverified_identity')`,
      [suspendedSeller,person,suspendedStart])
  }
  const oldOrg=await q("select status from da_organization where id=$1",[ownerOrgId])
  assert.deepEqual(oldOrg,[{status:"active"}])
  await q("update da_organization set status='suspended' where id=$1",[ownerOrgId])
  try{
    assert.equal(await foundation.settlePlatformClosingAdminFallback(),1,
      "Real fallback must start the 10+20 clock even for suspended Organization")
    const nowClosed=await q(`select deadline_basis,deadline_started_at,
      admin_alert_at,deadline_audit_event_id from da_store_platform_closing
      where seller_id=$1`,[suspendedSeller])
    assert.equal(nowClosed.length,1)
    assert.equal(nowClosed[0].deadline_basis,"admin_alert")
    assert.ok(nowClosed[0].deadline_started_at&&nowClosed[0].deadline_audit_event_id)
    const fallbackPath="/platform/store-closing-email-readiness?"+
      new URLSearchParams({organization_id:ownerOrgId,seller_id:suspendedSeller})
    const fallback=await read(staff,fallbackPath)
    assert.equal(fallback.status,200)
    assert.equal(fallback.body.deadline_basis,"admin_alert")
    assert.deepEqual(fallback.body.terminal_preflight,{
      appeal_window_elapsed:false,appeal_review_pending:false,
      appeal_accepted:false,notification_exception_review_required:true,
      financial_legal_clearance_verified:false,permanent_finalization_enabled:false
    },"Exhausted Owner email must flag Staff exception, not delivery")
    assert.equal(fallback.body.mailbox_delivery_verified_count,0)
    assert.equal((await read(browser,fallbackPath)).status,403)
    const visible=await q(`select id,read_at from
      da_store_platform_closing_admin_notice where seller_id=$1
      and person_id=$2`,[suspendedSeller,staffPersonId])
    assert.equal(visible.length,1)
    const adminRead=await read(staff,"/organization/notifications")
    assert.equal(adminRead.status,200)
    assert.ok(adminRead.body.notifications.some((n:any)=>
      n.id===visible[0].id &&
      n.title==="Kapatma e-postaları teslim edilemedi — yönetici uyarısı"),
      "Staff's personal bell must show the alert despite suspended Organization")
    const foreignRead=await read(browser,"/organization/notifications")
    assert.equal(foreignRead.status,200)
    assert.equal(foreignRead.body.notifications.some((n:any)=>
      n.id===visible[0].id),false,
      "An Owner without a platform closing grant must never see Staff alert")
    assert.equal((await write(browser,"/organization/notifications",
      {id:visible[0].id})).status,403,
      "Foreign Owner must not mark Staff alert as read")
    assert.equal((await write(staff,"/organization/notifications",
      {id:visible[0].id})).status,200)
    assert.ok((await q(`select read_at from
      da_store_platform_closing_admin_notice where id=$1`,
      [visible[0].id]))[0].read_at)
    process.stdout.write("PASS B22 Chrome/HTTPS/PG16: suspended Organization real Admin fallback starts one audited 10+20 clock and visible private Staff notification; Owner list/read denied\n")
  }finally{
    await q("update da_organization set status='active' where id=$1",[ownerOrgId])
  }
  await assertStaffBlockers(staff,sellerId,
    "sonuçlanmamış itiraz veya üst inceleme mevcut",
    ["itiraz kabul edildi; ayrıca kapatma uygulanamaz"])

  // Isolated source-backed synthetic PostgreSQL boundary. No native Seller,
  // money, name release, or mutable production event; live Staff HTTP reads.
  const ownerActors=await q("select e.actor_person_id,e.actor_type,e.actor_id "+
    "from da_store_platform_closing c join da_audit_event e "+
    "on e.id=c.deadline_audit_event_id where c.seller_id=$1",[sellerId])
  assert.equal(ownerActors.length,1)
  const [clock]=await q("select clock_timestamp() as now_at")
  const boundary=new Date(new Date(clock.now_at).getTime()-720*3600000)
  for(const edge of [
    {tag:"before",date:new Date(boundary.getTime()+600000),elapsed:false},
    {tag:"at",date:boundary,elapsed:true}
  ]){
    const syntheticSeller="sel_b22_preflight_"+edge.tag+"_"+
      randomBytes(10).toString("hex")
    const sourceId="daaud_"+randomBytes(16).toString("hex")
    const deadlineId="daaud_"+randomBytes(16).toString("hex")
    const request="dascp_"+randomBytes(16).toString("hex")
    const reason="B22 sentetik otuz gün sınırında Staff ön kontrolü"
    const deadline=edge.date.toISOString()
    const sourceAt=new Date(edge.date.getTime()-3600000).toISOString()
    const events=[
      {id:sourceId,actor:source,role:"platform_staff",
       action:"organization.store_platform_closing_started",at:sourceAt,
       data:{request_id:request,state:"notification_unverified",
        reason_sha256:createHash("sha256").update(reason).digest("hex")}},
      {id:deadlineId,actor:ownerActors[0],role:"owner",
       action:"organization.store_platform_closing_deadline_started",at:deadline,
       data:{basis:"owner_delivery",deadline_started_at:deadline}}
    ]
    for(const event of events){
      await q("insert into da_audit_event "+
        "(id,actor_person_id,actor_type,actor_id,role_context,organization_id,"+
        "action,module,resource,target_id,new_values,occurred_at) "+
        "values ($1,$2,$3,$4,$5,$6,$7,'dogruadres-access',"+
        "'store-platform-closing',$8,$9::jsonb,$10::timestamptz)",[
        event.id,event.actor.actor_person_id,event.actor.actor_type,
        event.actor.actor_id,event.role,ownerOrgId,event.action,
        syntheticSeller,JSON.stringify(event.data),event.at])
      const envelope={version:1,source_module:"dogruadres-access",
        source_audit_event_id:event.id,organization_id:ownerOrgId,
        actor:{person_id:event.actor.actor_person_id,
          type:event.actor.actor_type,id:event.actor.actor_id,
          role_context:event.role},action:event.action,
        resource:"store-platform-closing",target_id:syntheticSeller,
        occurred_at:event.at}
      await q("insert into da_audit_outbox "+
        "(id,source_audit_event_id,source_module,envelope_version,envelope,status) "+
        "values ($1,$2,'dogruadres-access',1,$3::jsonb,'pending')",[
        "daaob_"+randomBytes(16).toString("hex"),event.id,
        JSON.stringify(envelope)])
    }
    await q("insert into da_store_platform_closing "+
      "(seller_id,organization_id,state,version,request_id,reason,"+
      "source_audit_event_id,started_at,deadline_started_at,deadline_basis,"+
      "deadline_audit_event_id) values "+
      "($1,$2,'notification_unverified',1,$3,$4,$5,"+
      "$6::timestamptz,$7::timestamptz,'owner_delivery',$8)",[
      syntheticSeller,ownerOrgId,request,reason,sourceId,
      sourceAt,deadline,deadlineId])
    const path="/platform/store-closing-email-readiness?"+
      new URLSearchParams({organization_id:ownerOrgId,
        seller_id:syntheticSeller})
    const result=await read(staff,path)
    assert.equal(result.status,200)
    assert.equal(result.body.terminal_preflight.appeal_window_elapsed,
      edge.elapsed,"PostgreSQL source-backed 720-hour boundary: "+edge.tag)
    assert.equal(result.body.terminal_preflight.appeal_review_pending,false)
    assert.equal(result.body.terminal_preflight.appeal_accepted,false)
    assert.equal(result.body.native_order_history_observed,false,
      "Synthetic closing with no native Seller/OrderGroup must stay unknown")
    assert.equal(result.body.terminal_preflight.financial_legal_clearance_verified,false)
    assert.equal(result.body.terminal_preflight.permanent_finalization_enabled,false)
    assert.equal((await read(browser,path)).status,403)
    assert.equal((await q("select count(*)::int n from seller where id=$1",
      [syntheticSeller]))[0].n,0)
  }
  // REAL native Seller with OrderGroup: reject a forged elapsed +31d clock,
  // then restore the audit-bound clock and prove finance/appeal blockers.
  // Prior independent Seller-less source-backed fixtures prove the 720h edge.
  // Never modify the append-only Foundation audit or outbox.
  // Restore the original closing row exactly before following test stages.
  const realClosingBefore=await q(
    "select * from da_store_platform_closing where seller_id=$1",[sellerId])
  const realSellerBefore=await q(
    "select id,status,name,handle from seller where id=$1",[sellerId])
  const realNameRightsBefore=await q(
    "select * from da_store_name_transfer "+
    "where source_seller_id=$1 or target_seller_id=$1 order by id",[sellerId])
  const realOrderGroupsBefore=await q(
    "select id,cart_id from order_group where id=any($1::text[]) order by id",
    [nativeSellerGroups.map(group=>group.id)])
  const realOrdersBefore=await q('select count(*)::int n from "order"')
  assert.equal(realClosingBefore.length,1)
  assert.equal(realSellerBefore.length,1)
  assert.ok(realOrderGroupsBefore.length>0,
    "30-day native terminal safety needs actual Seller-linked OrderGroup history")
  assert.equal(realClosingBefore[0].deadline_basis,"owner_delivery")
  assert.ok(realClosingBefore[0].deadline_audit_event_id)
  assert.equal(realClosingBefore[0].review_decision,null,
    "The real case must retain its pending appeal, not a silently cleared case")
  // Only the disposable Store clock is fast-forwarded for this negative
  // probe. The existing append-only Foundation audit/outbox are NEVER
  // rewritten or deleted. Earlier source-backed 720-hour fixtures separately
  // prove canonical audit chronology; this probe adds real native history.
  const [historicalTick]=await q("select clock_timestamp() as now")
  const historicalDeadline=new Date(
    new Date(historicalTick.now).getTime()-31*86400000).toISOString()
  const terminalAuditCountBefore=await q("select count(*)::int n from da_audit_event "+
    "where target_id=$1",[sellerId])
  const outboxBefore=await q("select count(*)::int n from da_audit_outbox x "+
    "join da_audit_event e on e.id=x.source_audit_event_id "+
    "where e.target_id=$1",[sellerId])
  let closingShifted=false
  try{
    const moved=await q("update da_store_platform_closing "+
      "set deadline_started_at=$2::timestamptz "+
      "where seller_id=$1 and deadline_audit_event_id=$3 "+
      "returning seller_id",[
      sellerId,historicalDeadline,
      realClosingBefore[0].deadline_audit_event_id])
    closingShifted=moved.length===1
    assert.equal(moved.length,1)
    // The native Store has a real OrderGroup and an immutable accepted
    // Owner-delivery audit. Tampering with only the stored deadline must
    // FAIL CLOSED, never silently turn 30 elapsed days into finalization.
    const tampered=await read(staff,mailPath)
    assert.equal(tampered.status,403,
      "An unaudited +31d clock must fail closed, not claim an elapsed window")
    assert.equal((await read(browser,mailPath)).status,403)
    await assert.rejects(
      ()=>foundation.storeOwnerPauseAcceptingOrders([sellerId]),
      {name:"IdentityAccessDenied",message:"Access denied"},
      "A forged deadline must fail closed at the native Seller trading gate")
    assert.deepEqual(await q(
      "select id,status,name,handle from seller where id=$1",[sellerId]),
      realSellerBefore,"Neither Seller identity nor name/handle may be released")
    assert.deepEqual(await q("select * from da_store_name_transfer "+
      "where source_seller_id=$1 or target_seller_id=$1 order by id",[sellerId]),
      realNameRightsBefore,"A matured clock must not transfer name rights")
    assert.deepEqual(await q(
      "select id,cart_id from order_group where id=any($1::text[]) order by id",
      [nativeSellerGroups.map(group=>group.id)]),realOrderGroupsBefore,
      "Existing Seller Orders must not be deleted or detached after 30 days")
    assert.deepEqual(await q('select count(*)::int n from "order"'),
      realOrdersBefore,"Any historical Order must remain durable")
    process.stdout.write("PASS B22 Chrome/HTTPS/PG16: real native Seller with OrderGroup denies unaudited +31d clock HTTP403; Seller name/handle, name transfers and historic Orders unchanged\n")
  }finally{
    if(closingShifted){
      const restored=await q("update da_store_platform_closing "+
        "set deadline_started_at=$2::timestamptz "+
        "where seller_id=$1 and deadline_audit_event_id=$3 "+
        "returning seller_id",[
        sellerId,realClosingBefore[0].deadline_started_at,
        realClosingBefore[0].deadline_audit_event_id])
      assert.equal(restored.length,1)
    }
  }
  assert.deepEqual(await q("select count(*)::int n from da_audit_event "+
    "where target_id=$1",[sellerId]),terminalAuditCountBefore,
    "Task-only clock must not create or modify append-only audit evidence")
  assert.deepEqual(await q("select count(*)::int n from da_audit_outbox x "+
    "join da_audit_event e on e.id=x.source_audit_event_id "+
    "where e.target_id=$1",[sellerId]),outboxBefore,
    "No task-only clock audit/outbox deletion or fabrication")
  assert.deepEqual(await q(
    "select * from da_store_platform_closing where seller_id=$1",[sellerId]),
    realClosingBefore,"Temporary terminal time fixture must restore exactly")
  const restoredPreflight=await read(staff,mailPath)
  assert.equal(restoredPreflight.status,200,
    "Only the original immutable deadline audit authorizes Staff preflight")
  assert.equal(restoredPreflight.body.native_order_history_observed,true,
    "Real Seller OrderGroup remains visible as historical evidence")
  assert.equal(restoredPreflight.body.terminal_preflight.appeal_window_elapsed,false)
  assert.equal(restoredPreflight.body.terminal_preflight.appeal_review_pending,true)
  assert.equal(restoredPreflight.body.terminal_preflight.financial_legal_clearance_verified,false)
  assert.equal(restoredPreflight.body.terminal_preflight.permanent_finalization_enabled,false)
  assert.equal(restoredPreflight.body.permanent_finalization_enabled,false)
  await assertStaffBlockers(staff,sellerId,
    "sonuçlanmamış itiraz veya üst inceleme mevcut",
    ["itiraz kabul edildi; ayrıca kapatma uygulanamaz"])

  // Restore Owner A's and second Owner B's latest native email proofs before later tests re-login.
  await q("update auth_verification set deleted_at=null where id=$1 and auth_identity_id=$2",[challengeId,authId])
  await q("update auth_verification set deleted_at=null where id=(select id from auth_verification where auth_identity_id=$1 and entity_type='email' order by verified_at desc nulls last, created_at desc limit 1) and not exists (select 1 from auth_verification where auth_identity_id=$1 and entity_type='email' and deleted_at is null)",[secondaryAuthId])

  // The two real strong browser Persons now share this verified Owner Org.
  // Reuse the task's existing isolated PG16 and native Chrome sessions for B20,
  // without editing the shared #263 B22 runner or creating a second test DB.
  await verifyB20CompanyLauncher({
    owner:browser,other:staff,q,
    ownerPersonId,otherPersonId:staffPersonId,
    organizationId:ownerOrgId,organizationName:ownerOrgName,
    ownerEmail,ownerPassword,
  })
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: 720-hour Staff preflight false/true, pending first appeal and SMTP admin exception; permanent finalizer denied\n")
  return secondOwnerMembership.id
}


/**
 * An independent, already ordered native Seller reaches canonical day 31.
 * All dates, audit/outbox and the first appeal belong to this ONE disposable
 * fixture. Existing append-only evidence is never edited or deleted.
 * This is an elapsed-clock test, NOT 31 real days or financial clearance.
 */
