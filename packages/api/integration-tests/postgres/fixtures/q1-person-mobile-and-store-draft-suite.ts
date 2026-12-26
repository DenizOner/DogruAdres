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

export async function runQ1PersonMobileAndStoreDraftSuite(input: Record<string, any>): Promise<Record<string, any>> {
  const {
    browser, reviewer, q, until, foundation, container, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate,
      assertWcag22AxeInChrome, browsers, member, otp, reg, secondaryEnrolledCounter, u, verifyInvisibleStoreNameRejection, verifyStoreApplicationInitialReadRetry, verifyStoreDraftPhonePersonLockRace,
  } = input
    // M0 private contact slice uses the already strongly authenticated Person.
    // It does not create a second Customer, Person, Owner or Organization.
    const mobileBrowser=browser
    await mobileBrowser.wait("!document.getElementById('person-mobile-form').hidden")
    await assertWcag22AxeInChrome(mobileBrowser,"#person-mobile-form","authenticated-mobile-form")
    const firstMobile=await mobileBrowser.eval("(async()=>{"+
      "const r=await fetch('/personal/profile');"+
      "return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')}})()")
    assert.equal(firstMobile.status,200)
    assert.equal(firstMobile.body.mobile_phone,null)
    assert.equal(firstMobile.body.version,0)
    assert.equal(firstMobile.body.phone_verified,false)
    assert.match(firstMobile.cache,/no-store/)
    const mobileAuditBefore=Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='person.mobile_updated'",
      [A.person]))[0].n)
    const personalPhone="+905551234567" // synthetic-only CI number
    await mobileBrowser.input("#person-mobile-form input[name=mobile_phone]",personalPhone)
    await mobileBrowser.click("#person-mobile-form button[type=submit]")
    await mobileBrowser.wait("document.getElementById('person-mobile-status').textContent.includes('kayıtlı')")
    const afterMobile=await mobileBrowser.eval("(async()=>{"+
      "const r=await fetch('/personal/profile');return {status:r.status,body:await r.json()}})()")
    assert.deepEqual(afterMobile,{status:200,body:{
      mobile_phone:personalPhone,version:1,phone_verified:false
    }})
    const personMobileRows=await q("select mobile_phone,mobile_version from da_person where id=$1",[A.person])
    assert.deepEqual(personMobileRows,[{mobile_phone:personalPhone,mobile_version:1}])
    assert.equal((await q("select mobile_phone from da_person where id=$1",[B.person]))[0].mobile_phone,null)
    const contactEvents=await q(
      "select e.new_values,o.envelope from da_audit_event e "+
      "join da_audit_outbox o on o.source_audit_event_id=e.id "+
      "where e.actor_person_id=$1 and e.action='person.mobile_updated'",
      [A.person])
    assert.equal(contactEvents.length,mobileAuditBefore+1)
    assert.ok(!JSON.stringify(contactEvents).includes(personalPhone),
      "Neither audit nor outbox may contain private phone")
    const deniedForeign=await mobileBrowser.eval("(async()=>{"+
      "const r=await fetch('/personal/profile?person_id=daprs_foreign');return r.status})()")
    assert.equal(deniedForeign,400)
    const blockedPost=await mobileBrowser.eval("(async()=>{"+
      "const r=await fetch('/personal/profile',{method:'POST',"+
      "headers:{'content-type':'application/json'},body:JSON.stringify({"+
      "mobile_phone:'+905551234568',expected_version:1})});return r.status})()")
    assert.equal(blockedPost,403,"Missing same-origin CSRF must deny a write")
    const staleMobile=await mobileBrowser.eval("(async()=>{"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const r=await fetch('/personal/profile',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({mobile_phone:'+905551234568',expected_version:0})});"+
      "return r.status})()")
    assert.equal(staleMobile,409)
    assert.deepEqual(await q("select mobile_phone,mobile_version from da_person where id=$1",[A.person]),
      [{mobile_phone:personalPhone,mobile_version:1}])
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='person.mobile_updated'",
      [A.person]))[0].n),mobileAuditBefore+1)
    process.stdout.write("PASS B22 Chrome: M0 canonical Person private mobile GET, real UI save and PG16 readback, audit/outbox privacy, foreign query400, CSRF403, stale409, no duplicate mutation\n")

    // Real PG16 row-lock ordering: pause the Person row while a profile POST
    // and an independent internal enrollment-session creation contend.
    // The profile must WAIT for Person BEFORE taking the security epoch lock.
    // This uses real Foundation transactions, not a mocked SQL scheduler.
    const binding=await q(`select auth_identity_id from da_login_binding
      where person_id=$1 and revoked_at is null and verified_at is not null`,[A.person])
    assert.equal(binding.length,1)
    const mobileBarrier=new Client({connectionString:u.toString()})
    const mobileProbe=new Client({connectionString:u.toString()})
    await mobileBarrier.connect();await mobileProbe.connect()
    let mobileBarrierHeld=false
    let mobileProbeHeld=false
    let concurrentMobile:Promise<any>|undefined
    let concurrentSession:Promise<any>|undefined
    try {
      await mobileBarrier.query("BEGIN");mobileBarrierHeld=true
      await mobileBarrier.query("select id from da_person where id=$1 for update",[A.person])
      concurrentMobile=mobileBrowser.eval(`(async()=>{
        const s=await(await fetch('/personal/session')).json();
        const r=await fetch('/personal/profile',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
          body:JSON.stringify({mobile_phone:'+905551234567',expected_version:1})});
        return {status:r.status,body:await r.json()};
      })()`).then(value=>({value}),error=>({error:String(error)}))
      await until(async()=>{
        const rows=await q(`select count(*)::int n from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query ilike '%from da_browser_session s%'
            and query ilike '%for update of p%'`)
        return rows[0].n>=1
      },15000,"M0 mobile POST waits on Person BEFORE session/security")
      // NOWAIT would fail if the profile already held the epoch lock.
      // The barrier above keeps the POST blocked on the Person row for the
      // whole window below, so the POST cannot reach the security row; a
      // NOWAIT failure here can only come from a transient unrelated holder
      // (e.g. a session touch). Retry briefly inside fresh transactions so
      // only a persistent holder — a real ordering violation — fails the
      // stage, and report that case explicitly instead of surfacing raw 55P03.
      let probeAcquired=false
      const probeDeadline=Date.now()+10000
      while(!probeAcquired){
        await mobileProbe.query("BEGIN");mobileProbeHeld=true
        try{
          await mobileProbe.query("select epoch from da_person_security where person_id=$1 for update nowait",[A.person])
          probeAcquired=true
        }catch(error:any){
          await mobileProbe.query("ROLLBACK");mobileProbeHeld=false
          if(error?.code!=="55P03")throw error
          if(Date.now()>=probeDeadline)throw new Error(
            "M0 mobile POST already holds the Person security epoch lock while blocked on Person (lock ordering violated)")
          await new Promise(resolve=>setTimeout(resolve,100))
        }
      }
      await mobileProbe.query("ROLLBACK");mobileProbeHeld=false
      // Same Person sign-in uses IdentitySessions.create() with Person→epoch
      // locking; a task-only enrollment session exercises that exact native
      // creation method without bypassing real visitor MFA credentials.
      concurrentSession=foundation.openPersonalSession(
        binding[0].auth_identity_id,"mfa_enroll"
      ).then((value:unknown)=>({value}),(error:unknown)=>({error:String(error)}))
      await until(async()=>{
        const rows=await q(`select count(*)::int n from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query ilike '%from da_login_binding b%'
            and query ilike '%for update of b,p%'`)
        return rows[0].n>=1
      },15000,"M0 new Person session waits on same Person row")
      await mobileBarrier.query("COMMIT");mobileBarrierHeld=false
      const [mobileResult,createdResult]=await Promise.all([concurrentMobile,concurrentSession])
      assert.equal(mobileResult.value?.status,200,mobileResult.error||"Mobile update must complete")
      assert.equal(mobileResult.value?.body?.version,1,"Identical mobile write is no-op")
      assert.match(createdResult.value?.token??"",/^[A-Za-z0-9_-]{43}$/,
        createdResult.error||"Second native Person session must complete without deadlock")
      await foundation.closePersonalSession(createdResult.value.token,false)
      assert.deepEqual(await q("select mobile_phone,mobile_version from da_person where id=$1",[A.person]),
        [{mobile_phone:personalPhone,mobile_version:1}])
      process.stdout.write("PASS B22 PG16: concurrent Person session creation and mobile POST obey Person-first lock; one no-op write, no deadlock\n")
    }finally {
      if(mobileProbeHeld)await mobileProbe.query("ROLLBACK")
      if(mobileBarrierHeld)await mobileBarrier.query("ROLLBACK")
      await Promise.allSettled([concurrentMobile,concurrentSession].filter(Boolean) as Promise<any>[])
      await mobileProbe.end();await mobileBarrier.end()
    }

    // Real Chrome verifies CSRF403 and profile privacy above. The shipped
    // UI's definite 403 recovery guidance is exercised by the browser-script
    // VM test without changing protected session timestamps.

    // Approved personal workspace has no editable launcher. Its retired
    // Person-only API must not read or write historical preference rows.
    const legacyPrefsBefore=await q("select id,person_id,app_ids,collapsed_ids,version from da_launcher_preference order by id")
    const retiredLauncher=await browser.eval(`(async()=>{
      const get=await fetch('/personal/launcher',{credentials:'same-origin'})
      const post=await fetch('/personal/launcher',{method:'POST',
        credentials:'same-origin',headers:{'content-type':'application/json'},
        body:JSON.stringify({app_ids:['storefront'],collapsed_ids:[],version:0})})
      return {present:!!document.getElementById('launcher-section'),
        get:get.status,post:post.status}
    })()`)
    assert.deepEqual(retiredLauncher,{present:false,get:403,post:403})
    assert.deepEqual(await q("select id,person_id,app_ids,collapsed_ids,version from da_launcher_preference order by id"),legacyPrefsBefore)
    process.stdout.write("PASS B22 Chrome: no personal launcher; old GET/POST 403, historic preference rows untouched\n")
    let cookie=await browser.token()
    assert.match(cookie??"",/^[A-Za-z0-9_-]{43}$/)
    // Execute the INSTALLED native Mercur product workflow on the existing
    // disposable CI DB, before creating any new personal commerce writer.
    // Workflow input is INTERNAL ONLY: it is not a visitor authorization.
    const nativeProductTitle="B22 native draft "+rand
    const {result:products}=await createProductsWorkflow(container).run({
      input:{products:[{title:nativeProductTitle,status:"draft",seller_ids:[stores[0].id]}],
        created_by:stores[0].id}
    })
    assert.equal(products.length,1)
    const draft=products[0]
    assert.ok(/^prod_[A-Za-z0-9_-]+$/.test(draft.id))
    const [actualProduct]=await q("select id,title,status from product where id=$1",[draft.id])
    assert.equal(actualProduct?.title,nativeProductTitle)
    assert.equal(actualProduct?.status,"draft")
    const actualLinks=await q("select seller_id from product_seller where product_id=$1",[draft.id])
    assert.deepEqual(actualLinks.map(x=>x.seller_id),[stores[0].id])
    // A native product workflow does not by itself prove a human's product
    // permission, nor grant the other Seller/Organization access.
    assert.ok(!actualLinks.some(x=>x.seller_id===stores[1].id))
    process.stdout.write("PASS B22 native Mercur product workflow: draft persisted, only selected Seller linked; no visitor writer/permission claim\n")
    const get=async(path:string,additional:Record<string,string>={})=>{
      return browser.eval(`(async()=>{
        const r=await fetch(${JSON.stringify(path)},{headers:${JSON.stringify(additional)}})
        return {status:r.status,body:await r.json(),cache:r.headers.get("cache-control"),
          robots:r.headers.get("x-robots-tag"),vary:r.headers.get("vary")}
      })()`)
    }
    const selected=(org:string)=>"/organization/stores?organization="+encodeURIComponent(org)
    // Native SellerMember is NOT a verified human association. Nothing visible.
    await browser.eval("window.__b22_ui_error='';window.addEventListener('error',event=>{window.__b22_ui_error=String(event.message).slice(0,90)});window.__b22_events=[];['pagehide','visibilitychange','popstate'].forEach(name=>window.addEventListener(name,()=>window.__b22_events.push({type:name,hidden:document.hidden})))")
    // A headless Chrome tab is not entitled to a visible workspace while
    // backgrounded. Bring the actual tab forward; do not bypass its privacy
    // event handlers or fake an active session.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    try {
      await browser.select(organizations[0].name,"owner")
    } catch (error) {
      const info=await browser.eval(`({
        detailValid:(()=>{try{return !!JSON.parse(document.getElementById('detail').textContent).role}catch{return false}})(),
        workspaceVisible:!document.getElementById('workspace').hidden,
        applicationFormExists:!!document.getElementById('store-application-form'),
        applicationRequestReady:typeof applicationRequest==='number',
        sessionStatus:document.getElementById('status').textContent.slice(0,70),
        uiError:String(window.__b22_ui_error||'').replace(/[A-Za-z0-9_-]{20,}/g,'[masked]'),
        visibility:document.visibilityState,
        events:(window.__b22_events||[]).slice(-8),
        selectionForm:(document.querySelector('#organizations button')?.closest('form')?.id||null),
        pathIsPersonal:location.pathname==='/personal'
      })`)
      throw Error("B22 Organization select contract failed: "+JSON.stringify(info))
    }
    await browser.wait("document.getElementById('org-stores-status').textContent.includes('erişim izniniz yok')")
    assert.equal((await get(selected(organizations[0].id))).status,403)
    assert.equal((await q("select count(*)::int n from da_verified_actor_binding where person_id=$1",[A.person]))[0].n,0)
    await notificationSettingsJourney(browser,"/organization",A.person)
    process.stdout.write("\nPASS B22 Chrome: Organization notification settings real keyboard activation, separate personal HTTPS document and authorized preference GET, target focus\n")
    // Exercise supported real secondary password and native TOTP in the personal document.
    await browser.openWorkspace("/personal")
    await browser.wait("!!document.getElementById('link-account')")
    await browser.input("#link-account input[name=email]",memberEmail)
    await browser.input("#link-account input[name=password]",memberPassword)
    await browser.click("#link-account button")
    await browser.wait("!document.getElementById('link-confirm').hidden")
    // Primary Chrome MFA login has advanced the TOTP counter. Never reuse
    // the just-consumed secondary enrollment code within the same window.
    assert.ok(Math.floor(Date.now()/30000)>secondaryEnrolledCounter,
      "Secondary TOTP challenge must not reuse its enrollment window")
    await browser.input("#link-confirm input[name=code]",otp(secondaryMfa.secret))
    await browser.click("#link-confirm button")
    await browser.wait("document.getElementById('status').textContent==='Hesap bağlantısı tamamlandı'")
    const verified=await q("select proof_reference from da_verified_actor_binding where person_id=$1 and actor_type='member' and revoked_at is null",[A.person])
    assert.equal(verified.length,1);assert.match(verified[0].proof_reference,/^dual-proof:/)
    await browser.select(organizations[0].name,"owner")
    // The real Owner UI submits via native Mercur createSellerAccountWorkflow.
    // No extra Store-to-Organization approval or native dashboard login.
    await verifyStoreApplicationInitialReadRetry({
      browser,q,organizationId:organizations[0].id,
      organizationName:organizations[0].name
    })
    await browser.wait("!document.getElementById('store-application-form').hidden")
    // An Owner can create/reopen/edit a PRIVATE Organization Store draft
    // without creating any native Seller or irreversible application claim.
    await browser.wait("!document.getElementById('store-draft-form').hidden")
    // B06Chrome.input inserts at caret; replace existing text via real CDP
    // Ctrl+A key events as the user would, never direct DOM value mutation.
    const replaceStoreDraftText=async(selector:string,value:string)=>{
      await browser.click(selector)
      await browser.send("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",
        modifiers:2,windowsVirtualKeyCode:65})
      await browser.send("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",
        modifiers:2,windowsVirtualKeyCode:65})
      await browser.send("Input.insertText",{text:value})
    }
    const draftName="B22 draft "+rand,draftEdited="B22 revised draft "+rand
    const draftEmail="draft-"+rand+"@example.invalid"
    await browser.input("#store-draft-form input[name=name]",draftName)
    await browser.input("#store-draft-form input[name=email]",draftEmail)
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("document.getElementById('store-application-status').textContent.includes('Taslak kaydedildi')")
    const draftUrl="/organization/store-applications?organization_id="+encodeURIComponent(organizations[0].id)
    const storedDrafts=await get(draftUrl)
    assert.equal(storedDrafts.status,200)
    assert.equal(storedDrafts.body.drafts.length,1)
    const storeDraftId=storedDrafts.body.drafts[0].id
    assert.match(storeDraftId,/^dasdraft_[0-9a-f]{32}$/)
    assert.equal(storedDrafts.body.drafts[0].name,draftName)
    assert.equal(storedDrafts.body.drafts[0].version,1)
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n,0,"Saving drafts may not create a Seller claim")
    await browser.wait("document.querySelector('#store-application-list button')?.textContent==='Taslağı düzenle'")
    await browser.click("#store-application-list button")
    await replaceStoreDraftText("#store-draft-form input[name=name]",draftEdited)
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("document.getElementById('store-application-status').textContent.includes('Taslak kaydedildi')")
    const editedDrafts=await get(draftUrl)
    assert.equal(editedDrafts.body.drafts.length,1)
    assert.equal(editedDrafts.body.drafts[0].id,storeDraftId)
    assert.equal(editedDrafts.body.drafts[0].name,draftEdited)
    assert.equal(editedDrafts.body.drafts[0].version,2)
    const saveDraft=async(payload:Record<string,unknown>,validCsrf=true)=>browser.eval(`(async()=>{
      const s=await (await fetch('/personal/session')).json()
      const r=await fetch('/organization/store-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':${validCsrf?"s.csrf_token":"'invalid'"}},
        body:JSON.stringify(${JSON.stringify(payload)})})
      return {status:r.status,body:await r.json()}
    })()`)
    const draftRequest={action:"save_draft",organization_id:organizations[0].id,
      draft_id:storeDraftId,expected_version:1,name:"Stale draft",email:draftEmail,currency_code:"try"}
    assert.equal((await saveDraft(draftRequest)).status,409,
      "A stale form may not overwrite the latest Organization draft")
    assert.equal((await saveDraft({...draftRequest,expected_version:2},false)).status,403,
      "Native session Owner draft writes still require valid CSRF")
    assert.equal((await saveDraft({...draftRequest,organization_id:organizations[2].id,
      expected_version:2})).status,403,
      "An unrelated Organization cannot read or alter another Store draft")
    assert.equal((await get("/organization/store-applications?organization_id="+
      encodeURIComponent(organizations[2].id))).status,403)
    assert.deepEqual(await q(`select version,name from da_store_application_draft where id=$1`,
      [storeDraftId]),[{version:2,name:draftEdited}],
      "Stale and foreign writes may not change durable draft input")
    const draftAudit=await q(`select e.action,e.target_id,x.id as outbox_id
      from da_audit_event e join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.action='organization.store_application_draft_saved'
        and e.target_id=$2 order by e.occurred_at`,[organizations[0].id,storeDraftId])
    assert.equal(draftAudit.length,2)
    assert.ok(draftAudit.every((x:any)=>x.action==="organization.store_application_draft_saved"&&
      x.target_id===storeDraftId&&typeof x.outbox_id==="string"))
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n,0,
      "Two successful drafts and rejected retries create zero native Store applications")
    process.stdout.write("PASS B22 Chrome: Owner Store draft saved, edited, reloaded with version and audit/outbox; stale409, CSRF403, foreign403; zero native Seller applications\n")
    await verifyStoreDraftPhonePersonLockRace({
      browser,q,connectionString:u.toString(),personId:A.person,
      organizationId:organizations[0].id,storeDraftId,draftEdited,personalPhone
    })
    const applicationName="B22 Owner application "+rand
    const applicationEmail="b22-owner-app-"+rand+"@example.invalid"
    await browser.input("#store-application-form input[name=name]",applicationName)
    await browser.input("#store-application-form input[name=email]",applicationEmail)
    await browser.click("#store-application-form button")
    let observed=""
    await until(async()=>{
      observed=String(await browser.eval("document.getElementById('store-application-status').textContent"))
      return observed.includes("Başvuru kaydedildi") ||
        observed.includes("Başvuru reddedildi") || observed.includes("Sonuç belirsiz")
    },19000,"B22 Owner Store application outcome")
    if(!observed.includes("Başvuru kaydedildi")){
      const state=await q(`select status,seller_id is not null as seller_created
        from da_store_application where organization_id=$1 and person_id=$2`,
        [organizations[0].id,A.person])
      // Never log credentials, Member IDs, application keys or Seller details.
      throw Error("B22 application incomplete: ui_category="+
        (observed.includes("Sonuç belirsiz")?"uncertain":"denied")+
        ",rows="+state.length+",state="+state.map((row:any)=>row.status).join(",")+
        ",seller_written="+state.some((row:any)=>row.seller_created))
    }
    const createdList=await get("/organization/store-applications?organization_id="+encodeURIComponent(organizations[0].id))
    assert.equal(createdList.status,200)
    const ownApplications=createdList.body.applications
    assert.equal(ownApplications.length,1)
    assert.equal(ownApplications[0].status,"created")
    const applicationId=ownApplications[0].id,ownerStoreId=ownApplications[0].seller_id
    assert.match(applicationId,/^daapp_[0-9a-f]{32}$/)
    assert.match(ownerStoreId,/^sel_[A-Za-z0-9_-]+$/)
    const newNative=await native.listSellers({id:ownerStoreId})
    assert.equal(newNative.length,1)
    assert.equal(newNative[0].status,"pending_approval")
    assert.equal(newNative[0].approved_at,null)
    const linked=await q(`select o.organization_id,e.action,e.actor_person_id,
      x.id outbox_id from da_organization_seller_ownership o
      join da_audit_event e on e.id=o.verification_audit_event_id
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where o.seller_id=$1`,[ownerStoreId])
    assert.equal(linked.length,1)
    assert.equal(linked[0].organization_id,organizations[0].id)
    assert.equal(linked[0].actor_person_id,A.person)
    assert.equal(linked[0].action,"organization.store_application_created")
    const submit=async(payload:Record<string,string>)=>browser.eval(`(async()=>{
      const csrf=await (await fetch('/personal/session')).json()
      const response=await fetch('/organization/store-applications',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf.csrf_token},
        body:JSON.stringify(${JSON.stringify(payload)})})
      return {status:response.status,body:await response.json()}
    })()`)
    const data={organization_id:organizations[0].id,application_id:applicationId,
      name:applicationName,email:applicationEmail,currency_code:"try"}
    const replay=await submit(data)
    assert.equal(replay.status,200);assert.equal(replay.body.seller_id,ownerStoreId)
    await verifyInvisibleStoreNameRejection(browser,organizations[0].id,rand,q)
    // A newly submitted name must not impersonate an existing Seller:
    // same Organization, Unicode NFKC equivalent or a legacy native Seller.
    // Each 409 must happen BEFORE creating a second Foundation application.
    const newCollisionApplicationId=()=>("daapp_"+randomBytes(16).toString("hex"))
    const collisionEmail="b22-collision-"+rand+"@example.invalid"
    assert.equal((await submit({...data,
      application_id:newCollisionApplicationId(),email:collisionEmail,
      name:applicationName.toUpperCase()})).status,409)
    assert.equal((await submit({...data,
      application_id:newCollisionApplicationId(),email:collisionEmail,
      name:"Ｂ２２"+applicationName.slice(3)})).status,409,
      "NFKC-compatible fullwidth characters reserve the same Store name")
    assert.equal((await submit({...data,
      application_id:newCollisionApplicationId(),email:collisionEmail,
      name:applicationName.replace("Owner application","Owner\u00a0\u00a0application")})).status,409,
      "Unicode compatibility spaces and repeated blanks cannot bypass the reservation")
    assert.equal((await submit({...data,
      application_id:newCollisionApplicationId(),email:collisionEmail,
      name:stores[0].name.toUpperCase()})).status,409,
      "A legacy native Seller's name cannot be claimed by a new application")
    assert.deepEqual(await q(`select count(*)::int n from da_store_application
      where organization_id=$1`,[organizations[0].id]),[{n:1}],
      "Every equivalent-name conflict must leave no second application or Seller claim")
    const [nameClaim]=await q(`select store_name_hash from da_store_application
      where id=$1`,[applicationId])
    assert.match(nameClaim.store_name_hash,/^[a-f0-9]{64}$/)
    process.stdout.write("PASS B22 PG16/Chrome: global normalized Store name claim; case/NFKC/native legacy conflicts409, no second application or Seller\n")
    assert.equal((await submit({...data,name:applicationName.replace("Owner","Other")})).status,403)
    assert.equal((await submit({...data,organization_id:organizations[2].id,
      application_id:"daapp_"+randomBytes(16).toString("hex")})).status,403)
    assert.equal((await q("select count(*)::int n from da_store_application where person_id=$1",[A.person]))[0].n,1)
    // The Origin link is created at Owner submission, but Seller approval is
    // STILL mandatory. A pending Seller must never enter the active Store list.
    assert.deepEqual((await get(selected(organizations[0].id))).body.stores,[])
    // The Owner cannot impersonate a platform reviewer, even though the
    // workflow created SellerMember.is_owner for this Store.
    const ownerApprovalDenied=await browser.eval(`(async()=>{
      const session=await (await fetch('/personal/session')).json()
      const response=await fetch('/platform/stores',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({application_id:applicationId,seller_id:ownerStoreId})})})
      return response.status
    })()`)
    assert.equal(ownerApprovalDenied,403)
    assert.equal((await get("/platform/stores")).status,403)
    assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"pending_approval")
    // One isolated historical Origin fixture has a real native pending
    // Seller; 30 older records have no native Seller and convey no access.
    // This tests approval of an older page without a second linkage approval.
    const [olderPending]=await native.createSellers([{
      name:"B22 older pending "+rand,
      email:"b22-older-pending-"+rand+"@example.invalid",currency_code:"try"
    }])
    const nativeBeforeOlder=await native.listSellers({id:olderPending.id})
    assert.equal(nativeBeforeOlder.length,1)
    assert.equal(nativeBeforeOlder[0].status,"pending_approval")
    assert.equal(nativeBeforeOlder[0].approved_at,null)
    await native.createSellerMembers([{seller_id:olderPending.id,
      member_id:member.id,is_owner:true}])
    assert.deepEqual((await get(selected(organizations[0].id))).body.stores,[])
    await q(`insert into da_store_application
      (id,organization_id,person_id,member_actor_id,member_auth_identity_id,
       request_fingerprint,status,seller_id,created_at)
      select 'daapp_'||md5('b22-history-'||$1||':'||g.n::text),
        $2,$3,$4,$5,repeat('b',64),'created',
        case when g.n=0 then $7 else 'sel_b22_history_'||g.n::text||'_'||$1 end,
        (select created_at from da_store_application where id=$6)-interval '1 hour'
          +g.n*interval '1 millisecond'
      from generate_series(0,30) g(n)`,
      [rand,organizations[0].id,A.person,member.id,reg.authIdentity.id,applicationId,olderPending.id])
    await q(`insert into da_audit_event
      (id,actor_person_id,actor_type,actor_id,organization_id,action,module,
       resource,target_id,new_values,occurred_at)
      select 'daaud_b22_history_'||g.n::text||'_'||$1,
        $2,'user',$3,$4,'organization.store_application_created',
        'dogruadres-access','store-application',
        case when g.n=0 then $5 else 'sel_b22_history_'||g.n::text||'_'||$1 end,
        jsonb_build_object('application_id',
          'daapp_'||md5('b22-history-'||$1||':'||g.n::text),
          'status','pending_approval'),clock_timestamp()
      from generate_series(0,30) g(n)`,
      [rand,A.person,A.actor,organizations[0].id,olderPending.id])
    await q(`insert into da_audit_outbox(id,source_audit_event_id,source_module,envelope)
      select 'daaob_b22_history_'||g.n::text||'_'||$1,
        'daaud_b22_history_'||g.n::text||'_'||$1,
        'dogruadres-access','{}'::jsonb from generate_series(0,30) g(n)`,[rand])
    await q(`insert into da_organization_seller_ownership
      (id,organization_id,seller_id,verification_audit_event_id,verified_at)
      select 'daown_b22_history_'||g.n::text||'_'||$1,$2,
        case when g.n=0 then $3 else 'sel_b22_history_'||g.n::text||'_'||$1 end,
        'daaud_b22_history_'||g.n::text||'_'||$1,clock_timestamp()
      from generate_series(0,30) g(n)`,[rand,organizations[0].id,olderPending.id])
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n,32)
    // TEST-ONLY disposable scope: an explicit store.approve grant belongs to
    // another Person. It is never inferred from B's native User/Org roles.
    const grantId="da_staff_b22_"+rand
    await q(`insert into da_platform_staff_grant
      (id,person_id,task,resource,granted_by_person_id,reason)
      values($1,$2,'store.approve','platform',$2,'B22 disposable CI platform reviewer fixture')`,[grantId,B.person])
    const reviewer=new B06Chrome(host,"B");browsers.push(reviewer)
    await reviewer.start(crt)
    await reviewer.login(B.email,B.password,B.person)
  return {}
}
