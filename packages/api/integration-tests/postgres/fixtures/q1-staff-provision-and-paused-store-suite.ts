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

export async function runQ1StaffProvisionAndPausedStoreSuite(input: Record<string, any>): Promise<Record<string, any>> {
  const {
    browser, reviewer, q, until, foundation, container, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate,
      draftUrl, get, grantId, member, olderPending, projectFoundationAuditEvent, reg, replaceStoreDraftText, storeDraftId, u, verifyReasonedStoreRejectionDuringPause,
  } = input
    // CR-01: a real strongly authenticated Staff browser provisions a new
    // Organization using the installed personal HTTP route and native Medusa
    // user/Person binding. Its canonical audit/outbox producer must emit the
    // exact Staff role accepted by the strict Index projection contract.
    // This is task-owned CI data; no real company approval is performed.
    assert.equal(await reviewer.eval("(async()=> (await fetch('/platform')).status)()"),403,
      "Native sign-in and Store approval grant do not confer Organization provisioning")
    const staffOrgGrantId="da_staff_org_"+rand
    await q(`insert into da_platform_staff_grant
      (id,person_id,task,resource,granted_by_person_id,reason)
      values($1,$2,'organization.provision','platform',$2,'B22 isolated Staff provision fixture')`,
      [staffOrgGrantId,B.person])
    assert.equal(await reviewer.eval("(async()=> (await fetch('/platform')).status)()"),200)
    assert.equal((await get("/platform")).status,403,
      "Organization Owner cannot acquire separate Staff provision permission")
    const provisionName="B22 Staff provision "+rand
    const provisionBody={name:provisionName,initial_owners:[{actor_type:"user",actor_id:B.actor}]}
    const provision=async(body:unknown, csrfOverride?:string)=>reviewer.eval(`(async()=>{
      const s=await (await fetch('/personal/session')).json()
      const response=await fetch('/platform',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':${JSON.stringify(csrfOverride??"")}||s.csrf_token},
        body:JSON.stringify(${JSON.stringify(body)})
      })
      return {status:response.status,body:await response.json()}
    })()`)
    const forbiddenCsrf=await provision(provisionBody,"invalid-task-csrf")
    assert.equal(forbiddenCsrf.status,403)
    assert.equal((await q("select count(*)::int n from da_organization where name=$1",
      [provisionName]))[0].n,0,"CSRF denial must not write an Organization")
    const forgedOwner=await provision({...provisionBody,
      initial_owners:[{actor_type:"user",actor_id:"usr_foreign_b22_"+rand}]})
    assert.equal(forgedOwner.status,400,
      "Unknown native actor cannot be assigned protected Owner")
    assert.equal((await q("select count(*)::int n from da_organization where name=$1",
      [provisionName]))[0].n,0)
    const created=await provision(provisionBody)
    assert.equal(created.status,201,"Strong Staff grant + verified Owner may provision")
    assert.match(created.body.organization.id,/^daorg_[A-Za-z0-9_-]+$/)
    assert.equal(created.body.organization.name,provisionName)
    assert.equal(created.body.initial_owner_count,1)
    const staffOrgId=created.body.organization.id
    const staffOwner=await q(`select person_id,role,status,protected_owner from
      da_organization_membership where organization_id=$1 and deleted_at is null`,
      [staffOrgId])
    assert.equal(staffOwner.length,1)
    assert.equal(staffOwner[0].person_id,B.person)
    assert.equal(staffOwner[0].role,"owner")
    assert.equal(staffOwner[0].status,"active")
    assert.equal(staffOwner[0].protected_owner,true)
    const staffEvents=await q(`select e.*,x.id as outbox_id,x.envelope
      from da_audit_event e join da_audit_outbox x
      on x.source_audit_event_id=e.id
      where e.organization_id=$1 and
        e.action in ('organization.provisioned','organization.owner_assigned')
      order by e.action`,[staffOrgId])
    assert.deepEqual(staffEvents.map(e=>e.action),
      ["organization.owner_assigned","organization.provisioned"])
    for(const e of staffEvents){
      assert.equal(e.actor_person_id,B.person)
      assert.equal(e.actor_type,"user")
      assert.equal(e.actor_id,B.actor)
      assert.equal(e.role_context,"platform_staff")
      assert.ok(/^daaob_[A-Za-z0-9_-]+$/.test(e.outbox_id))
      const projected=projectFoundationAuditEvent(e)
      assert.equal(projected.actor.role_context,"platform_staff")
      assert.equal(projected.action,e.action)
      assert.equal(projected.organization_id,staffOrgId)
      assert.equal(projected.source_event_id,e.id)
      const envelope=typeof e.envelope==="string"?JSON.parse(e.envelope):e.envelope
      assert.equal(envelope.actor.role_context,"platform_staff")
      assert.equal(envelope.source_audit_event_id,e.id)
      assert.equal((await q("select count(*)::int n from da_security_outbox where audit_event_id=$1",
        [e.id]))[0].n,1,
        "Staff provisioning canonical/security audit must commit together")
    }
    // Existing organization-provision and store-approve grants confer no
    // company application-policy authority without an additional explicit grant.
    const companyPolicyPath='/platform/store-application-policy?organization_id='+
      encodeURIComponent(organizations[0].id)
    assert.equal(await reviewer.callFunction("async function(path){return (await fetch(path)).status}",companyPolicyPath),403,
      "Organization provision and Store approve grants must not authorize policy changes")
    // A platform reviewer with no membership in Alpha cannot read its private
    // notifications, even if they hold organization.provision/store.approve.
    const noticePath="/organization/notifications?organization="+encodeURIComponent(organizations[0].id)
    assert.equal(await reviewer.callFunction(
      "async function(path){return (await fetch(path)).status}",noticePath),403,
      "Platform Staff grant alone must not reveal a company's private notices")
    // Add another real, signed-in Person as a protected Owner of this same
    // company. The reversible task-only membership tests per-Owner delivery;
    // no native Seller right or platform task is inferred from this membership.
    const [temporaryNotificationCoOwner]=await foundation.createMemberships([{
      organization_id:organizations[0].id,person_id:B.person,role:"owner",
      status:"active",protected_owner:true
    }])
    const policyGrantId="da_staff_policy_"+rand
    await q(`insert into da_platform_staff_grant
      (id,person_id,task,resource,granted_by_person_id,reason)
      values($1,$2,'store.application.policy.manage','platform',$2,
        'B22 isolated company policy gate')`,[policyGrantId,B.person])
    // B22 approved independent company policy: an administrator can pause
    // NEW Store requests without suspending an existing native Mercur Store.
    // The pending Seller remains pending and must not be auto-approved on reopen.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.openWorkspace("/platform")
    await notificationSettingsJourney(reviewer,"/platform",B.person)
    process.stdout.write("\nPASS B22 Chrome: Platform notification settings real keyboard activation, separate personal HTTPS document and authorized preference GET, target focus\n")
    await reviewer.openWorkspace("/platform")
    await reviewer.wait("document.readyState === 'complete' && document.getElementById('status').textContent === 'Oturum açık' && !!document.getElementById('platform-store-policy-open') && ![...document.querySelectorAll('[id$=\"-status\"]')].some(n => (n.textContent || '').toLowerCase().includes('yükleniyor'))")
    await reviewer.clickPlatformControlWhenReady("#platform-store-policy-open")
    await reviewer.wait("!document.getElementById('platform-store-policy-panel').hidden")
    await reviewer.input("#platform-store-policy-form input[name=organization_id]",
      organizations[0].id)
    await reviewer.click("#platform-store-policy-read")
    await reviewer.wait("document.getElementById('platform-store-policy-status').textContent.includes('açık.')")
    assert.equal(await reviewer.eval("document.getElementById('platform-store-policy-apply').disabled"),false)
    const companyRight=async(enabled:boolean,expected:boolean,reason:string,
      validCsrf=true,organizationId=organizations[0].id,
      actingBrowser:B06Chrome=reviewer,expectedVersion?:number)=>{
      // Test-only snapshot of current committed revision. Historical replay
      // tests pass an explicit older version; product UI always uses HTTP GET.
      const [current]=await q("select store_application_version from da_organization where id=$1",
        [organizationId])
      assert.ok(current)
      const version=expectedVersion??current.store_application_version
      assert.ok(Number.isSafeInteger(version)&&version>=0&&version<2147483647)
      return actingBrowser.callFunction(
        "async function(org,e,x,reason,valid,version){"+
          "const s=await(await fetch('/personal/session')).json();"+
          "const r=await fetch('/platform/store-application-policy',{method:'POST',"+
            "headers:{'content-type':'application/json','x-csrf-token':valid==='true'?s.csrf_token:'bad'},"+
            "body:JSON.stringify({organization_id:org,expected_enabled:x==='true',expected_version:Number(version),enabled:e==='true',reason})});"+
          "return {status:r.status,body:await r.json()};}",
        organizationId,String(enabled),String(expected),reason,String(validCsrf),String(version))
    }
    const initialCompanyState=await q("select store_application_enabled from da_organization where id=$1",
      [organizations[0].id])
    assert.deepEqual(initialCompanyState,[{store_application_enabled:true}])
    const [initialPolicyRevision]=await q(
      "select store_application_version from da_organization where id=$1",
      [organizations[0].id])
    assert.equal(initialPolicyRevision.store_application_version,0)
    assert.equal((await get("/platform/store-application-policy?organization_id="+
      encodeURIComponent(organizations[0].id))).status,403,
      "Owner cannot read platform-only policy administration")
    assert.equal((await companyRight(false,true,"B22 synthetic suspension",false)).status,403)
    assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
      [organizations[0].id]),initialCompanyState,
      "CSRF failure must not mutate policy")
    await reviewer.input("#platform-store-policy-form input[name=reason]",
      "B22 synthetic company application pause")
    await reviewer.click("#platform-store-policy-apply")
    await reviewer.wait("document.getElementById('platform-store-policy-status').textContent.includes('kapatıldı')")
    assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
      [organizations[0].id]),[{store_application_enabled:false}])
    const stoppedAudit=await q("select e.id,e.action,e.actor_person_id,x.id outbox_id,"+
      "e.new_values->>'reason' reason from da_audit_event e"+
      " join da_audit_outbox x on x.source_audit_event_id=e.id"+
      " where e.organization_id=$1 and e.action='organization.store_application_right_disabled'",
      [organizations[0].id])
    assert.equal(stoppedAudit.length,1)
    assert.equal(stoppedAudit[0].actor_person_id,B.person)
    assert.equal(stoppedAudit[0].reason,"B22 synthetic company application pause")
    const receiptOwners=await q(`select m.person_id from da_organization_membership m
      join da_person p on p.id=m.person_id
      where m.organization_id=$1 and m.role='owner' and m.protected_owner=true
      and m.status='active' and m.deleted_at is null and p.disabled_at is null
      and p.deleted_at is null order by m.person_id`,[organizations[0].id])
    const companyNotices=await q(`select n.person_id from da_notification_receipt n
      where n.audit_event_id=$1 order by n.person_id`,[stoppedAudit[0].id])
    assert.equal(receiptOwners.length,2,
      "Two independently signed-in protected Owners must each receive the policy event")
    assert.deepEqual(companyNotices,receiptOwners,
      "One private policy notice per current protected Owner, no foreign recipient")
    const closedNotices=await get(noticePath)
    assert.equal(closedNotices.status,200)
    assert.equal(closedNotices.body.notifications.filter((n:any)=>
      n.title==="Yeni mağaza başvuru hakkı durduruldu" &&
      n.context===organizations[0].name).length,1)
    const secondOwnerNotices=await reviewer.callFunction(
      "async function(path){const r=await fetch(path);return {status:r.status,body:await r.json()}}",
      noticePath)
    assert.equal(secondOwnerNotices.status,200)
    assert.equal(secondOwnerNotices.body.notifications.filter((n:any)=>
      n.title==="Yeni mağaza başvuru hakkı durduruldu" &&
      n.context===organizations[0].name).length,1,
      "The other current protected Owner must see exactly one private pause notice")
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.click("#notification-bell")
    await browser.wait("document.getElementById('notification-list').textContent.includes('Yeni mağaza başvuru hakkı durduruldu')")
    await browser.click("#notification-bell")
    const appCountBefore=Number((await q(
      "select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n)
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.click("#store-applications-refresh")
    await browser.wait("document.getElementById('store-application-status').textContent.includes('durduruldu')")
    assert.equal(await browser.eval("document.getElementById('store-application-form').hidden"),true)
    // Pausing new Store applications must not destroy/hide an unfinished
    // Organization draft. Its edit is still Owner-authorized but NOT submit.
    await browser.wait("!document.getElementById('store-draft-form').hidden")
    await browser.wait("document.querySelector('#store-application-list button')?.textContent==='Taslağı düzenle'")
    await browser.click("#store-application-list button")
    const pausedDraftName="B22 paused edit "+rand
    await replaceStoreDraftText("#store-draft-form input[name=name]",pausedDraftName)
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("document.getElementById('store-application-status').textContent.includes('Taslak kaydedildi')")
    const [pausedDraft]=await q("select name,version from da_store_application_draft where id=$1",[storeDraftId])
    assert.deepEqual(pausedDraft,{name:pausedDraftName,version:3})
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n,appCountBefore)
    process.stdout.write("PASS B22 Chrome: paused company Store draft remains editable but native Owner submit is denied\n")
    // The native HTTPS request for draft A commits to the disposable PG16 DB,
    // but its browser-visible response arrives after the Owner creates draft B.
    // Keep the authorized request real: hold only the response at window.fetch.
    await browser.wait("!document.getElementById('store-draft-form').hidden")
    await browser.wait("document.querySelector('#store-application-list button')?.textContent==='Taslağı düzenle'")
    await browser.click("#store-application-list button")
    const lateDraftName="B22 late reply "+rand
    await replaceStoreDraftText("#store-draft-form input[name=name]",lateDraftName)
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);window.__daDraftRaceFetch=window.fetch;"+
      "window.__daDraftRaceHeld=false;"+
      "window.fetch=(resource,options)=>{"+
      "const url=typeof resource==='string'?resource:resource?.url;"+
      "if(url==='/organization/store-applications'&&options?.method==='POST'&&"+
      "!window.__daDraftRaceHeld){"+
      "window.__daDraftRaceHeld=true;"+
      "return original(resource,options).then(response=>new Promise(resolve=>{"+
      "window.__daDraftRaceRelease=()=>resolve(response)"+
      "}))}return original(resource,options)"+
      "};return true})()")
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("typeof window.__daDraftRaceRelease==='function'")
    assert.deepEqual(await q("select name,version from da_store_application_draft where id=$1",
      [storeDraftId]),[{name:lateDraftName,version:4}],
      "The native draft A write must commit before the held browser response")
    await browser.click("#store-draft-new")
    const secondDraftName="B22 second draft "+rand
    const secondDraftEmail="second-draft-"+rand+"@example.invalid"
    await browser.input("#store-draft-form input[name=name]",secondDraftName)
    await browser.input("#store-draft-form input[name=email]",secondDraftEmail)
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("document.getElementById('store-application-status').textContent.includes('Taslak kaydedildi')")
    const [secondDraft]=((await get(draftUrl)).body.drafts as any[]).filter(d=>d.name===secondDraftName)
    assert.ok(secondDraft&&/^dasdraft_[0-9a-f]{32}$/.test(secondDraft.id))
    assert.notEqual(secondDraft.id,storeDraftId)
    assert.equal(secondDraft.version,1)
    await browser.eval("(()=>{"+
      "window.__daDraftRaceRelease();window.fetch=window.__daDraftRaceFetch;"+
      "delete window.__daDraftRaceRelease;delete window.__daDraftRaceFetch;return true})()")
    await browser.wait("!document.getElementById('store-draft-form').hidden")
    // Reuse the same B editor after A's late reply. If A has overwritten B's
    // version, the next real HTTPS update gets 409 instead of committing.
    const corruptDraftName="B22 corrupt reply "+rand
    await replaceStoreDraftText("#store-draft-form input[name=name]",corruptDraftName)
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);window.__daDraftMalformedFetch=window.fetch;"+
      "window.__daDraftMalformedPosts=0;"+
      "window.fetch=(resource,options)=>{"+
      "const url=typeof resource==='string'?resource:resource?.url;"+
      "if(url==='/organization/store-applications'&&options?.method==='POST'){"+
      "window.__daDraftMalformedPosts++;"+
      "return original(resource,options).then(response=>"+
      "response.status===200?new Response('{',{status:200,"+
      "headers:{'Content-Type':'application/json'}}):response)"+
      "}return original(resource,options)"+
      "};return true})()")
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("window.__daDraftMalformedPosts===1&&"+
      "document.getElementById('store-application-status').textContent.includes('Taslak sonucu belirsiz')")
    assert.deepEqual(await q("select name,version from da_store_application_draft where id=$1",
      [secondDraft.id]),[{name:corruptDraftName,version:2}],
      "A real successful B update must remain durable despite corrupted browser JSON")
    assert.equal(await browser.eval("document.querySelector('#store-draft-form button[type=submit]').disabled"),
      true,"Unknown HTTP outcome must prevent blind retry")
    await browser.click("#store-draft-form button[type=submit]")
    assert.equal(await browser.eval("window.__daDraftMalformedPosts"),1,
      "Clicking a disabled form must never send a duplicate Store draft write")
    await browser.eval("(()=>{window.fetch=window.__daDraftMalformedFetch;"+
      "delete window.__daDraftMalformedFetch;return true})()")
    await browser.click("#store-applications-refresh")
    await browser.wait("document.getElementById('store-application-list').textContent.includes("+
      JSON.stringify("Kaydedilmiş mağaza taslağı (gönderilmedi) — "+corruptDraftName)+")")
    assert.equal((await q("select count(*)::int n from da_store_application_draft where organization_id=$1",
      [organizations[0].id]))[0].n,2,
      "Two distinct private drafts, no duplicate after ambiguous HTTP response")
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n,appCountBefore,
      "Draft race and corrupt reply must not create a native Seller application")
    process.stdout.write("PASS B22 Chrome: delayed native A draft reply cannot corrupt new B version; B durable update with browser-only malformed 200 remains uncertain, duplicate blocked, two private drafts, no Seller created\n")
    // A valid JSON object with a mismatched draft ID still cannot prove the
    // result of a real committed HTTPS POST. Corrupt only the Chrome-visible
    // response; keep the native service and PostgreSQL writes untouched.
    await browser.wait("document.querySelector('#store-application-list button')?.closest('p')?.textContent.includes("+
      JSON.stringify(corruptDraftName)+")")
    await browser.click("#store-application-list button")
    const semanticDraftEmail="semantic-draft-"+rand+"@example.invalid"
    await replaceStoreDraftText("#store-draft-form input[name=email]",semanticDraftEmail)
    const auditBeforeSemantic=Number((await q(
      "select count(*)::int n from da_audit_event where target_id=$1 and action='organization.store_application_draft_saved'",
      [secondDraft.id]))[0].n)
    assert.equal(auditBeforeSemantic,2,
      "Only the B draft's original create and malformed-response update exist")
    await browser.eval("(()=>{"+
      "const original=window.fetch.bind(window);window.__daDraftSemanticFetch=window.fetch;"+
      "window.__daDraftSemanticPosts=0;"+
      "window.fetch=(resource,options)=>{"+
      "const url=typeof resource==='string'?resource:resource?.url;"+
      "if(url==='/organization/store-applications'&&options?.method==='POST'){"+
      "window.__daDraftSemanticPosts++;"+
      "return original(resource,options).then(async response=>{"+
      "if(response.status!==200)return response;"+
      "const data=await response.clone().json();"+
      "if(data.status!=='draft'||data.version!==3)return response;"+
      "return new Response(JSON.stringify({...data,draft_id:'dasdraft_'+'0'.repeat(32)}),"+
      "{status:200,headers:{'Content-Type':'application/json'}})"+
      "})}return original(resource,options)"+
      "};return true})()")
    await browser.click("#store-draft-form button[type=submit]")
    await browser.wait("window.__daDraftSemanticPosts===1&&"+
      "document.getElementById('store-application-status').textContent.includes('Taslak sonucu belirsiz')")
    assert.deepEqual(await q(
      "select name,email,version from da_store_application_draft where id=$1",
      [secondDraft.id]),[{name:corruptDraftName,email:semanticDraftEmail,version:3}],
      "A valid but mismatched success JSON must not undo the real DB commit")
    assert.equal(await browser.eval("document.querySelector('#store-draft-form button[type=submit]').disabled"),
      true,"A semantically mismatched successful reply must block blind retry")
    await browser.click("#store-draft-form button[type=submit]")
    assert.equal(await browser.eval("window.__daDraftSemanticPosts"),1,
      "A failed contract check must not generate a duplicate HTTPS POST")
    await browser.eval("(()=>{window.fetch=window.__daDraftSemanticFetch;"+
      "delete window.__daDraftSemanticFetch;return true})()")
    const semanticDrafts=(await get(draftUrl)).body.drafts
    assert.equal(semanticDrafts.find((d:any)=>d.id===secondDraft.id)?.version,3,
      "Owner's authorized read can reconcile the durable B draft version")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event where target_id=$1 and action='organization.store_application_draft_saved'",
      [secondDraft.id]))[0].n),auditBeforeSemantic+1,
      "One committed B update must create exactly one canonical audit")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id where e.target_id=$1 and e.action='organization.store_application_draft_saved'",
      [secondDraft.id]))[0].n),auditBeforeSemantic+1,
      "A duplicate click cannot create an extra outbox")
    assert.equal(Number((await q(
      "select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n),appCountBefore,
      "A mismatched success reply must never create a native Seller application")
    process.stdout.write("PASS B22 Chrome: native successful Store draft POST with parseable mismatched 200 JSON remains uncertain; single persistent B v3, one audit/outbox, no duplicate request or Seller application\n")
    const deniedAppId="daapp_"+randomBytes(16).toString("hex")
    const deniedWhilePaused=await browser.callFunction(
      "async function(org,id){"+
      "const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-applications',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({organization_id:org,application_id:id,name:'B22 blocked new Store',"+
      "email:'b22-blocked-new-store@example.invalid',currency_code:'try'})});"+
      "return r.status;}",organizations[0].id,deniedAppId)
    assert.equal(deniedWhilePaused,403,"Active protected Owner cannot bypass platform pause")
    assert.equal(Number((await q("select count(*)::int n from da_store_application where id=$1",
      [deniedAppId]))[0].n),0)
    assert.equal(Number((await q(
      "select count(*)::int n from da_store_application where organization_id=$1",
      [organizations[0].id]))[0].n),appCountBefore)
    assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"pending_approval")
    assert.equal((await native.listSellers({id:stores[0].id}))[0].status,"open",
      "Company application pause cannot suspend a previously approved Seller")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    // The secure workspace conceals private Staff panels in background tabs.
    // Wait for its live, authorized re-render; if still hidden, navigate
    // afresh through the actual session and Store Staff HTTP checks.
    if(!await reviewer.eval("location.pathname==='/platform' && !document.getElementById('workspace').hidden && !document.getElementById('store-approval-panel')?.hidden")){
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      await reviewer.eval("window.__b22ReloadMarker=true;if(location.pathname!=='/platform')location.assign('/platform');else location.reload()")
      await reviewer.wait("window.__b22ReloadMarker!==true && location.pathname==='/platform' && document.readyState==='complete' && document.visibilityState==='visible' && !document.getElementById('workspace').hidden && !document.getElementById('store-approval-panel').hidden")
    }
    await reviewer.click("#store-approval-refresh")
    await reviewer.wait("document.getElementById('store-approval-list').textContent.includes('inceleme bekletiliyor')")
    assert.equal(await reviewer.eval("document.querySelector('#store-approval-list button').disabled"),true)
    const blockedApproval=await reviewer.callFunction(
      "async function(id,seller){const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/platform/stores',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({application_id:id,seller_id:seller})});return r.status;}",
      applicationId,ownerStoreId)
    assert.equal(blockedApproval,409)
    assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"pending_approval")
    await verifyReasonedStoreRejectionDuringPause({
      reviewer,browser,native,q,org:organizations[0].id,
      orgName:organizations[0].name,ownerId:A.person,ownerActor:A.actor,
      memberId:member.id,authIdentityId:reg.authIdentity.id,rand
    })
    assert.equal((await companyRight(false,true,"B22 stale policy switch")).status,409,
      "Stale switch must be rejected while company is already disabled")
    // A private-workspace re-render may legitimately conceal this Staff
    // panel after the preceding native rejection. Reopen it through the
    // real UI and reselect the Organization before the next authorized GET.
    // Never bypass the browser visibility guard or reuse stale form state.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    if(!await reviewer.eval("!document.getElementById('workspace').hidden")){
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.eval("window.__b22ReloadMarker=true")
    await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.wait("window.__b22ReloadMarker!==true && document.readyState==='complete' && document.visibilityState==='visible' && !document.getElementById('workspace').hidden && document.getElementById('status').textContent === 'Oturum açık' && ![...document.querySelectorAll('[id$=\"-status\"]')].some(n => (n.textContent || '').toLowerCase().includes('yükleniyor'))")
    }
    await reviewer.clickPlatformControlWhenReady("#platform-store-policy-open")
    await reviewer.wait("!document.getElementById('platform-store-policy-panel').hidden")
    await reviewer.input("#platform-store-policy-form input[name=organization_id]",
      organizations[0].id)
    await reviewer.click("#platform-store-policy-read")
    await reviewer.wait("document.getElementById('platform-store-policy-apply').textContent.includes('aç')")
    await reviewer.input("#platform-store-policy-form input[name=reason]",
      "B22 synthetic company application reopen")
    await reviewer.click("#platform-store-policy-apply")
    await reviewer.wait("document.getElementById('platform-store-policy-status').textContent.includes('açıldı')")
    assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
      [organizations[0].id]),[{store_application_enabled:true}])
    const [afterReopenRevision]=await q(
      "select store_application_version from da_organization where id=$1",
      [organizations[0].id])
    assert.equal(afterReopenRevision.store_application_version,2)
    const policyAuditBeforeReplay=await q(`select count(*)::int n from da_audit_event
      where organization_id=$1 and action in
      ('organization.store_application_right_disabled','organization.store_application_right_enabled')`,
      [organizations[0].id])
    // Actual ABA replay: TRUE -> FALSE -> TRUE cannot reuse revision zero.
    assert.equal((await companyRight(false,true,"B22 stale pause replay after reopen",
      true,organizations[0].id,reviewer,
      initialPolicyRevision.store_application_version)).status,409)
    assert.deepEqual(await q(
      "select store_application_enabled,store_application_version from da_organization where id=$1",
      [organizations[0].id]),
      [{store_application_enabled:true,store_application_version:2}])
    assert.deepEqual(await q(`select count(*)::int n from da_audit_event
      where organization_id=$1 and action in
      ('organization.store_application_right_disabled','organization.store_application_right_enabled')`,
      [organizations[0].id]),policyAuditBeforeReplay,
      "Stale replay cannot write audit, outbox or private notices")
    assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"pending_approval",
      "Reopen only returns prior application to review queue, never auto-approves")
    const enabledEvents=await q("select e.actor_person_id,x.id outbox_id from da_audit_event e"+
      " join da_audit_outbox x on x.source_audit_event_id=e.id"+
      " where e.organization_id=$1 and e.action='organization.store_application_right_enabled'",
      [organizations[0].id])
    assert.equal(enabledEvents.length,1)
    assert.equal(enabledEvents[0].actor_person_id,B.person)
    const reopenedNotices=await get(noticePath)
    assert.equal(reopenedNotices.status,200)
    assert.equal(reopenedNotices.body.notifications.filter((n:any)=>
      n.title==="Yeni mağaza başvuru hakkı açıldı" &&
      n.context===organizations[0].name).length,1)
    const companyTotal=await q(`select count(*)::int n from da_notification_receipt n
      join da_audit_event e on e.id=n.audit_event_id
      where e.organization_id=$1 and e.action in
      ('organization.store_application_right_enabled','organization.store_application_right_disabled')`,
      [organizations[0].id])
    assert.equal(companyTotal[0].n,receiptOwners.length*2)
    const reopenedForSecondOwner=await reviewer.callFunction(
      "async function(path){const r=await fetch(path);return {status:r.status,body:await r.json()}}",
      noticePath)
    assert.equal(reopenedForSecondOwner.status,200)
    assert.equal(reopenedForSecondOwner.body.notifications.filter((n:any)=>
      n.title==="Yeni mağaza başvuru hakkı açıldı" &&
      n.context===organizations[0].name).length,1,
      "Both protected Owners receive the reopen event without duplicate notices")
    // In this disposable fixture only, change the same real Person's
    // protected Owner membership to an ordinary active Member. The current
    // server authorization must immediately hide old Owner-only notices,
    // while the established B22 Member tests reuse the SAME membership id.
    // This is not the product's protected Owner demotion procedure.
    const formerOwnerMember=await q(`update da_organization_membership
      set role='member',protected_owner=false,updated_at=clock_timestamp()
      where id=$1 and organization_id=$2 and person_id=$3
        and role='owner' and protected_owner=true and status='active'
      returning id`,[temporaryNotificationCoOwner.id,organizations[0].id,B.person])
    assert.equal(formerOwnerMember.length,1)
    const privateAfterRevoke=await reviewer.callFunction(
      "async function(){const r=await fetch('/organization/notifications');"+
      "return {status:r.status,body:await r.json()}}")
    assert.equal(privateAfterRevoke.status,200)
    assert.equal(privateAfterRevoke.body.notifications.some((n:any)=>
      n.context===organizations[0].name),false,
      "Former Owner now ordinary Member may not view previous Owner-only notices")
    const [staleCompanyNotice]=await q(`select id from da_notification_receipt
      where audit_event_id=$1 and person_id=$2`,[stoppedAudit[0].id,B.person])
    assert.ok(staleCompanyNotice?.id)
    assert.equal(await reviewer.callFunction(
      "async function(id){const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/notifications',{method:'POST',headers:{"+
      "'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({id})});return r.status}",staleCompanyNotice.id),403,
      "Former Owner now ordinary Member cannot mark an old Owner-only notice read")
    assert.equal((await companyRight(true,false,"B22 stale policy switch")).status,409)
    // Changing this real Person's Owner membership invalidates the page's
    // loaded organization scope. Its existing visibility/focus observer
    // correctly conceals the old private workspace. Reopen with the live
    // session and newly verified scope, never force hidden=false.
    await reviewer.send("Page.bringToFront")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
    await reviewer.wait("document.visibilityState==='visible'&&!document.getElementById('workspace').hidden")
    await reviewer.wait("!document.getElementById('store-approval-panel').hidden")
    await reviewer.wait("document.querySelector('#store-approval-list button:not([data-store-reject])')?.disabled===false")
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.click("#store-applications-refresh")
    await browser.wait("!document.getElementById('store-application-form').hidden")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    process.stdout.write("PASS B22 Chrome/HTTP/PG16: platform company Store application pause/reopen, private Owner 403, CSRF 403, native pending on hold, old Store open, audit/outbox and no auto-approval\n")

    await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",
      [staffOrgGrantId])
    assert.equal(await reviewer.eval("(async()=> (await fetch('/platform')).status)()"),403)
    assert.equal((await provision({...provisionBody,name:provisionName+" revoked"})).status,403)
    assert.equal((await q("select count(*)::int n from da_organization where name=$1",
      [provisionName+" revoked"]))[0].n,0)
    // Separate store.approve grant remains valid; Staff and Owner roles
    // cannot silently inherit each other's permissions.
    process.stdout.write("PASS B22 Chrome: real Staff Organization provision HTTP201 and protected Owner persisted, two canonical platform_staff audit/outboxes project safely; CSRF/foreign actor/revoked grant denied\n")
    reviewer.phase="platform-store-review"
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.wait("!document.getElementById('store-approval-panel').hidden")
    await reviewer.wait("document.querySelectorAll('#store-approval-list button:not([data-store-reject])').length===1")
    assert.equal(await reviewer.eval(`document.getElementById('store-approval-list').textContent.includes(${JSON.stringify(applicationName)})`),true)
    // Real staff Chrome can approve a native pending Seller on page 2;
    // the remaining 30 fake Seller IDs confer no lifecycle or authority.
    assert.equal(await reviewer.eval("document.getElementById('store-approval-older').hidden"),false)
    await reviewer.click("#store-approval-older")
    await reviewer.wait("!document.getElementById('store-approval-newer').hidden && !document.getElementById('store-approval-list').textContent.includes(" + JSON.stringify(applicationName) + ")")
    assert.equal(await reviewer.eval("document.getElementById('store-approval-newer').hidden"),false)
    assert.equal(await reviewer.eval(`document.getElementById('store-approval-list').textContent.includes(${JSON.stringify(applicationName)})`),false)
    await reviewer.wait("document.querySelectorAll('#store-approval-list button:not([data-store-reject])').length===1")
    assert.equal(await reviewer.eval(`document.getElementById('store-approval-list').textContent.includes(${JSON.stringify(olderPending.name)})`),true)
    await reviewer.click("#store-approval-list button")
    await until(async()=>{
      const rows=await native.listSellers({id:olderPending.id})
      return rows.length===1&&rows[0].status==="open"&&!!rows[0].approved_at
    },19000,"B22 older native pending Seller approval from page 2")
    // Suspend only this older task-owned Seller so the pre-existing Owner
    // and new Seller positive/negative expectations remain independent.
    await suspendSellerWorkflow(container).run({input:{
      seller_id:olderPending.id,reason:"B22 task-only older Store suspension"
    }})
    assert.equal((await native.listSellers({id:olderPending.id}))[0].status,"suspended")
    // The other Chrome window may have taken focus while the *native*
    // suspension workflow ran. Never bypass visibility-based privacy;
    // restore this real reviewer tab before invoking its visible page button.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    // Hidden-tab privacy can conceal the entire workspace. A normal reload
    // must re-authorize the real Staff session; never force hidden=false.
    if(await reviewer.eval("document.getElementById('workspace').hidden")){
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.send("Page.bringToFront")
    }
    await reviewer.wait("!document.getElementById('store-approval-panel').hidden")
    // Privacy-preserving tab restoration may re-run the Staff list from page
    // zero. Do not click a newly hidden page-2 navigation control; use the
    // actual visible refresh action when the browser already reset to page 0.
    if(await reviewer.eval("document.getElementById('store-approval-newer').hidden"))
      await reviewer.click("#store-approval-refresh")
    else
      await reviewer.click("#store-approval-newer")
    // Both pages expose one button: only page-1 Store identity proves the
    // asynchronous page switch completed before approval.
    const pageOneReviewVisible=`document.visibilityState==='visible' &&
      !document.getElementById('workspace').hidden &&
      document.querySelectorAll('#store-approval-list button:not([data-store-reject])').length===1 &&
      document.getElementById('store-approval-list').textContent.includes(${JSON.stringify(applicationName)})`
    try{
      await until(async()=>await reviewer.eval(pageOneReviewVisible)===true,
        8000,"B22 Staff approval first-page navigation")
    }catch{
      // Page focus may re-trigger a stale page-2 request after a prior
      // suspended Seller changes the list. A single normal reload rechecks
      // the same authenticated Staff task; no DOM privacy guard is bypassed.
      await reviewer.send("Page.bringToFront")
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible' && "+
        "!document.getElementById('workspace').hidden && "+
        "!document.getElementById('store-approval-panel').hidden")
      await reviewer.click("#store-approval-refresh")
      try{
        await reviewer.wait(pageOneReviewVisible)
      }catch{
        // Never serialize Store names, Session values or private payloads.
        const safeState=await reviewer.eval(
          "({visible:document.visibilityState==='visible',"+
          "workspaceHidden:document.getElementById('workspace').hidden,"+
          "panelHidden:document.getElementById('store-approval-panel').hidden,"+
          "listCount:document.querySelectorAll('#store-approval-list button').length,"+
          "olderHidden:document.getElementById('store-approval-older').hidden,"+
          "newerHidden:document.getElementById('store-approval-newer').hidden})")
        const statuses=reviewer.http.filter((h:any)=>
          ['/personal','/personal/session','/platform/stores'].includes(h.path))
          .slice(-10).map((h:any)=>({path:h.path,status:h.status}))
        throw Error("B22 Store first page could not revalidate: "+
          JSON.stringify({safeState,statuses}))
      }
    }
    assert.equal(await reviewer.eval(`document.getElementById('store-approval-list').textContent.includes(${JSON.stringify(applicationName)})`),true)
    // The real browser button invokes Mercur's native approval. Hold the
    // task-only seller status UPDATE with an independent PG16 advisory lock,
    // then revoke the current platform Staff task from a second connection.
    // The staff-grant row lock must keep revoke UNCOMMITTED until the native
    // approval and its Foundation authorization completion have finished.
    const staffBarrier=new Client({connectionString:u.toString()})
    const staffRevoker=new Client({connectionString:u.toString()})
    await staffBarrier.connect()
    await staffRevoker.connect()
    let sellerPauseFn=false,sellerPauseTrigger=false,staffBarrierHeld=false
    let staffRevokeDone=false
    let companyPolicySwitchDone=false
    let companyPolicySwitch:Promise<{value?:{status:number};error?:string}>|undefined
    const beforeStoreApprovals=reviewer.http.filter(
      (x:any)=>x.path==="/platform/stores"&&x.method==="POST").length
    try{
      const tables=await q("select count(*)::int n from pg_class where oid=to_regclass('public.seller') and relkind='r'")
      assert.equal(tables[0].n,1,"Installed Mercur native Seller persistence must be a real PG16 relation")
      await q("create function b22_staff_native_seller_pause_v1() returns trigger language plpgsql as $b22$ begin if NEW.id='"+ownerStoreId+"' and NEW.status='open' then perform pg_advisory_xact_lock(hashtext('b22-seller-open-pause'),hashtext('"+ownerStoreId+"')); end if; return NEW; end $b22$")
      sellerPauseFn=true
      await q("create trigger b22_staff_native_seller_pause_v1 after update on seller for each row execute function b22_staff_native_seller_pause_v1()")
      sellerPauseTrigger=true
      await staffBarrier.query("BEGIN")
      staffBarrierHeld=true
      const holderPid=(await staffBarrier.query("select pg_backend_pid()::int pid")).rows[0].pid as number
      const revokePid=(await staffRevoker.query("select pg_backend_pid()::int pid")).rows[0].pid as number
      await staffBarrier.query("select pg_advisory_xact_lock(hashtext('b22-seller-open-pause'),hashtext($1))",[ownerStoreId])
      // Creating the independent PG16 barrier can leave this authenticated
      // Chrome tab in the background. Restore the real tab (never override
      // document.hidden or workspace.hidden), then require the actual
      // authorized Store action to be visible before dispatching its click.
      await reviewer.send("Page.bringToFront")
      // A hidden tab clears its private workspace. Restore only through a
      // real authenticated page reload, never by changing DOM hidden flags.
      if(await reviewer.eval("document.getElementById('workspace').hidden")){
        await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
        await reviewer.send("Page.bringToFront")
      }
      try{
        await reviewer.wait("document.visibilityState==='visible' && !document.getElementById('workspace').hidden && !!document.querySelector('#store-approval-list button')?.getClientRects().length")
      }catch{
        const state=await reviewer.eval("({documentHidden:document.hidden,workspaceHidden:document.getElementById('workspace').hidden,loginHidden:document.getElementById('login').hidden,panelHidden:document.getElementById('store-approval-panel').hidden,visibleButton:!!document.querySelector('#store-approval-list button')?.getClientRects().length})")
        const http=reviewer.http.filter((h:any)=>
          ['/personal','/personal/session','/platform/stores'].includes(h.path))
          .slice(-10).map((h:any)=>({path:h.path,status:h.status}))
        throw Error("B22 Staff Store approval UI restore failed: "+
          JSON.stringify({state,http}))
      }
      await reviewer.click("#store-approval-list button")
      await until(async()=>{
        const [w]=await q("select count(*)::int n from pg_locks h join pg_locks w on w.locktype=h.locktype and w.database=h.database and w.classid=h.classid and w.objid=h.objid and w.objsubid=h.objsubid and w.pid<>h.pid and w.granted=false where h.locktype='advisory' and h.pid=$1 and h.granted=true",[holderPid])
        return w.n===1
      },19000,"Actual Mercur Seller UPDATE waits on independent PG16 barrier")
      assert.equal(reviewer.http.filter(
        (x:any)=>x.path==="/platform/stores"&&x.method==="POST").length,
        beforeStoreApprovals,"Staff approval HTTP has not returned before native write")
      const revokePending=staffRevoker.query(
        "update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1 and revoked_at is null returning revoked_at",
        [grantId]).then((v:any)=>{staffRevokeDone=true;return v},
          (e:unknown)=>{staffRevokeDone=true;throw e})
      await until(async()=>{
        const [w]=await q("select count(*)::int n from pg_locks where pid=$1 and granted=false and locktype='transactionid'",[revokePid])
        return w.n>=1
      },19000,"Real PG16 Staff grant revoke waits on approval's locked grant row")
      assert.equal(staffRevokeDone,false,"Permission revoke cannot commit before approved Store write finishes")
      // The approved company policy must serialize against the REAL native
      // Mercur Seller approval, not only a synthetic SELECT or a revoked grant.
      // Seller's task-only UPDATE is still blocked by our advisory barrier;
      // approval holds the canonical Organization row FOR SHARE in its
      // Foundation transaction until native workflow + readback complete.
      // The approval's Staff session locks its own Person/session epoch.
      // A second request using that same Person would wait on an unrelated
      // session row and could give false race evidence. Give the OTHER actual
      // signed-in Person A an explicitly scoped, synthetic platform task
      // grant for this one test, then revoke that grant in finally.
      const policyCollisionGrantId="da_staff_policy_race_"+rand
      await q(`insert into da_platform_staff_grant
        (id,person_id,task,resource,granted_by_person_id,reason)
        values($1,$2,'store.application.policy.manage','platform',$2,
        'B22 task-only independent platform policy race')`,
        [policyCollisionGrantId,A.person])
      const policyCollisionReason="B22 concurrent native approval policy pause"
      const beforePolicyCollision=await q(`select count(*)::int n from
        da_audit_event where organization_id=$1 and
        action='organization.store_application_right_disabled'
        and new_values->>'reason'=$2`,[organizations[0].id,policyCollisionReason])
      assert.equal(beforePolicyCollision[0].n,0)
      companyPolicySwitch=companyRight(false,true,policyCollisionReason,
        true,organizations[0].id,browser).then(
        value=>{companyPolicySwitchDone=true;return {value}},
        error=>{companyPolicySwitchDone=true;return {error:String(error)}})
      await until(async()=>{
        // The policy request must reach the real PostgreSQL FOR UPDATE and
        // WAIT for the approval transaction's Organization SHARE row lock.
        const [w]=await q(`select count(*)::int n from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query ilike '%store_application_enabled%'
            and query ilike '%da_organization%'
            and query ilike '%for update%'`)
        return w.n>=1
      },19000,"Policy disable waits on native Seller approval Organization lock")
      assert.equal(companyPolicySwitchDone,false,"Company cannot close before native approval commits")
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [organizations[0].id]),[{store_application_enabled:true}],
        "The uncommitted platform pause must not be visible to other readers")
      assert.equal((await q(`select count(*)::int n from da_audit_event
        where organization_id=$1 and action='organization.store_application_right_disabled'
        and new_values->>'reason'=$2`,[organizations[0].id,policyCollisionReason]))[0].n,0,
        "No policy audit/outbox before the canonical company row lock is acquired")
      assert.equal((await q("select count(*)::int n from da_platform_staff_grant where id=$1 and revoked_at is null",[grantId]))[0].n,1)
      assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"pending_approval",
        "The uncommitted native Seller UPDATE is not visible to outside readers")
      await staffBarrier.query("ROLLBACK")
      staffBarrierHeld=false
      await until(async()=>{
        const http=reviewer.http.filter(
          (x:any)=>x.path==="/platform/stores"&&x.method==="POST")
        const rows=await native.listSellers({id:ownerStoreId})
        return http.length===beforeStoreApprovals+1&&http[http.length-1].status===200&&
          rows.length===1&&rows[0].status==="open"&&!!rows[0].approved_at
      },19000,"Real Chrome Staff approval HTTP200 with committed native Seller open")
      const blockedPolicyResult=await companyPolicySwitch
      assert.equal(blockedPolicyResult?.value?.status,200,
        blockedPolicyResult?.error||"Policy pause must commit only after native approval")
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [organizations[0].id]),[{store_application_enabled:false}],
        "A committed policy pause prevents later new Store actions")
      assert.equal((await native.listSellers({id:ownerStoreId}))[0].status,"open",
        "Native approval committed before policy pause; existing Seller stays open")
      const policyCollisionAudit=await q(`select e.id,x.id as outbox_id from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.organization_id=$1 and e.action='organization.store_application_right_disabled'
          and e.new_values->>'reason'=$2`,[organizations[0].id,policyCollisionReason])
      assert.equal(policyCollisionAudit.length,1,"Exactly one canonical pause audit/outbox after racing approval")
      const policyCollisionReceipts=await q(`select n.person_id from da_notification_receipt n
        where n.audit_event_id=$1`,[policyCollisionAudit[0].id])
      assert.deepEqual(policyCollisionReceipts,[{person_id:A.person}],
        "Only the remaining current protected Owner gets the private race notice")
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const blockedSubsequent=await browser.callFunction(
        "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-applications',{method:'POST',headers:{"+
        "'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({organization_id:org,application_id:id,"+
        "name:'B22 concurrent pause post check',"+
        "email:'b22-after-policy-pause@example.invalid',currency_code:'try'})});"+
        "return r.status;}",organizations[0].id,"daapp_"+randomBytes(16).toString("hex"))
      assert.equal(blockedSubsequent,403,
        "New Owner submission must fail after the concurrent pause commits")
      assert.equal((await companyRight(true,false,"B22 post race company resume",
        true,organizations[0].id,browser)).status,200)
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [organizations[0].id]),[{store_application_enabled:true}],
        "Restore the test-only company policy without changing Seller history")
      const revoked=await revokePending
      assert.equal(revoked.rows.length,1)
      assert.ok(revoked.rows[0].revoked_at)
      assert.equal((await q("select count(*)::int n from da_platform_staff_grant where id=$1 and revoked_at is not null",[grantId]))[0].n,1)
      assert.equal(await reviewer.eval("(async()=> (await fetch('/platform/stores')).status)()"),403,
        "Current platform Staff revoke must deny all subsequent Store approvals")
      assert.equal((await q("select count(*)::int n from da_store_application where id=$1 and seller_id=$2 and status='created'",[applicationId,ownerStoreId]))[0].n,1)
      assert.equal((await q("select count(*)::int n from da_organization_seller_ownership where organization_id=$1 and seller_id=$2 and revoked_at is null",[organizations[0].id,ownerStoreId]))[0].n,1)
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: native Mercur Seller approval holds company policy SHARE lock, concurrent platform disable waits then commits, one audit/outbox and current Owner notice; post-disable Owner application403; existing Store open; policy reopened\n")
      process.stdout.write("PASS B22 Chrome: Staff grant revoke waits during real native Seller approval; HTTP200 and Seller open before revoke commit, later Staff HTTP403; authoritative origin retained\n")
    }finally{
      if(staffBarrierHeld)await staffBarrier.query("ROLLBACK")
      if(companyPolicySwitch)await Promise.allSettled([companyPolicySwitch])
      await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",
        ["da_staff_policy_race_"+rand])
      await staffRevoker.end()
      await staffBarrier.end()
      if(sellerPauseTrigger)await q("drop trigger if exists b22_staff_native_seller_pause_v1 on seller")
      if(sellerPauseFn)await q("drop function if exists b22_staff_native_seller_pause_v1()")
      // Restore only this task-created grant to preserve the remaining
      // B22 UI tests; the existing final revoke test still runs below.
      await q("update da_platform_staff_grant set revoked_at=null where id=$1",[grantId])
      await reviewer.send("Page.bringToFront")
    }
    // Verify the real browser network action AND native committed Seller state.
    // A temporary status message is not a durable success contract: the
    // privacy epoch may conceal an inactive browser while the POST completes.
    await until(async()=>{
      const http=reviewer.http.filter((x:any)=>x.path==="/platform/stores"&&x.method==="POST")
      const current=await native.listSellers({id:ownerStoreId})
      return http.some((x:any)=>x.status===200)&&current.length===1&&
        current[0].status==="open"&&!!current[0].approved_at
    },19000,"B22 reviewer HTTP200 and native approval")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
    await reviewer.wait("!document.getElementById('workspace').hidden")
    await reviewer.wait("!document.getElementById('store-approval-panel').hidden")
    // Owner Store was approved, but the 31 historical Origin rows still
    // exist on older pages. Empty CURRENT page must offer older navigation,
    // not falsely imply the whole review backlog is empty.
    await reviewer.wait("document.querySelectorAll('#store-approval-list button').length===0 && document.getElementById('store-approval-status').textContent.includes('önceki başvurulara bakın.') && !document.getElementById('store-approval-older').hidden")
    assert.equal(await reviewer.eval("document.querySelectorAll('#store-approval-list button').length"),0,
      "Approved Store must disappear from the reviewer pending list on reload")
    const afterReview=await native.listSellers({id:ownerStoreId})
    assert.equal(afterReview.length,1)
    assert.equal(afterReview[0].status,"open")
    assert.ok(afterReview[0].approved_at)

    // Store draft delegation uses a real Owner browser and a distinct
    // real Member browser against the SAME disposable HTTPS/PG16 state.
    // A's historical Beta Admin role is temporarily an ordinary Member in
    // this synthetic fixture only; restore it after the narrow acceptance.
    const betaScope=organizations[1].id
    // Synthetic legacy Member originally lacked a human-readable Person
    // label. The Owner may grant only to an identifiable company employee.
    await q("update da_person set display_name=$1 where id=$2",
      ["B22 Yetkili Test Çalışanı",A.person])
    const [legacyBeta]=await q(`select role,protected_owner from da_organization_membership
      where id=$1`,[betaAdminMembership.id])
    assert.deepEqual(legacyBeta,{role:"admin",protected_owner:false})
    const [memberFixture]=await q(`update da_organization_membership
      set role='member',updated_at=clock_timestamp()
      where id=$1 and role='admin' and protected_owner=false
      returning id`,[betaAdminMembership.id])
    assert.equal(memberFixture?.id,betaAdminMembership.id)
    try{
      await browser.send("Page.bringToFront")
      // The real signed-in browser populated its Organization menu before
      // this disposable membership changed. Reload to observe fresh role
      // metadata instead of asking a stale menu to contain "Member".
      await browser.send("Page.reload",{ignoreCache:true})
      await browser.wait("Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent==="+
        JSON.stringify(organizations[1].name+" — member")+")")
      await browser.select(organizations[1].name,"member")
      assert.equal(await browser.callFunction("async function(org){return (await fetch('/organization/store-applications?organization_id='+encodeURIComponent(org))).status}",betaScope),403,
        "An ungranted Member cannot read another private Organization draft")
      await reviewer.send("Page.bringToFront")
      await reviewer.select(organizations[1].name,"owner")
      const grantScope=await reviewer.callFunction(
        "async function(org){const r=await fetch('/organization/store-draft-permissions?organization_id='+encodeURIComponent(org));"+
        "const body=await r.json();return {status:r.status,memberCount:Array.isArray(body.members)?body.members.length:-1,"+
        "grantCount:Array.isArray(body.grants)?body.grants.length:-1}}",
        betaScope)
      assert.deepEqual(grantScope,{status:200,memberCount:1,grantCount:0},
        "Owner native Store draft grant API must return exactly one active Member")
      await reviewer.wait("!document.getElementById('store-draft-grants-panel').hidden")
      assert.equal(await reviewer.eval("document.querySelector('#store-draft-grants-form select[name=membership_id]').value"),
        betaAdminMembership.id)
      assert.equal(await reviewer.callFunction("async function(org,id){const s=await(await fetch('/personal/session')).json();const r=await fetch('/organization/store-draft-permissions',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':'invalid'},body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});return r.status}",betaScope,betaAdminMembership.id),403,
        "A missing valid CSRF cannot issue draft permission")
      const beforeGrantUi=await reviewer.eval("({hidden:document.hidden,workspaceHidden:document.getElementById('workspace').hidden,formReady:typeof document.getElementById('store-draft-grants-form').onsubmit==='function',buttonDisabled:document.querySelector('#store-draft-grants-form button[value=grant]').disabled})")
      assert.deepEqual(beforeGrantUi,{hidden:false,workspaceHidden:false,formReady:true,buttonDisabled:false},
        "Visible Owner must have an enabled, wired draft grant control")
      await reviewer.eval("(()=>{const prior=window.fetch.bind(window);window.__daGrantProbe={starts:0,done:0,status:null};window.__daGrantPriorFetch=window.fetch;window.fetch=(resource,options)=>{const url=typeof resource==='string'?resource:resource?.url;if(url==='/organization/store-draft-permissions'&&options?.method==='POST'){window.__daGrantProbe.starts++;return prior(resource,options).then(response=>{window.__daGrantProbe.done++;window.__daGrantProbe.status=response.status;return response})}return prior(resource,options)};return true})()")
      await reviewer.click("#store-draft-grants-form button[value=grant]")
      const grantProbe=await reviewer.eval("({starts:window.__daGrantProbe.starts,done:window.__daGrantProbe.done,status:window.__daGrantProbe.status})")
      assert.equal(grantProbe.starts,1,
        "Visible Owner grant submit must dispatch exactly one real HTTPS POST")
      await reviewer.wait("window.__daGrantProbe.done===1")
      const grantFeedback=String(await reviewer.eval("document.getElementById('store-draft-grants-status').textContent"))
      const grantHttpStatus=Number(await reviewer.eval("window.__daGrantProbe.status"))
      await reviewer.eval("(()=>{window.fetch=window.__daGrantPriorFetch;delete window.__daGrantPriorFetch;delete window.__daGrantProbe;return true})()")
      assert.equal(grantHttpStatus,200,"Native Owner grant POST status; UI="+grantFeedback)
      assert.ok(grantFeedback.includes('izni verildi'),
        "Owner draft grant outcome must be confirmed: "+grantFeedback)
      const [activeGrant]=await q(`select id,membership_id,revoked_at from da_organization_store_draft_permission
        where person_id=$1 and organization_id=$2 and revoked_at is null`,[A.person,betaScope])
      assert.ok(activeGrant&&/^dasdpg_[A-Za-z0-9_-]+$/.test(activeGrant.id))
      assert.equal(activeGrant.membership_id,betaAdminMembership.id)
      assert.equal(activeGrant.revoked_at,null)
      await browser.send("Page.bringToFront")
      await browser.select(organizations[1].name,"member")
      await browser.wait("!document.getElementById('store-draft-form').hidden")
      assert.equal(await browser.eval("document.getElementById('store-application-form').hidden"),true,
        "An authorized Member gets ONLY the draft form, never official submit")
      assert.equal(await browser.callFunction("async function(org){return (await fetch('/organization/store-draft-permissions?organization_id='+encodeURIComponent(org))).status}",betaScope),403,
        "A delegated Member cannot inspect Owner-only grant management")
      const memberAttempt=await browser.callFunction(
        "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-draft-permissions',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});return r.status}",
        betaScope,betaAdminMembership.id)
      assert.equal(memberAttempt,403,"A Member cannot delegate this permission")
      const forgedStoreId="daapp_"+randomBytes(16).toString("hex")
      const forgedOfficial=await browser.callFunction(
        "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({organization_id:org,application_id:id,name:'Forged Member Store',"+
        "email:'member-forged@example.invalid',currency_code:'try'})});return r.status}",
        betaScope,forgedStoreId)
      assert.equal(forgedOfficial,403,"Member draft permission cannot submit native Seller")
      const delegatedName="B22 delegate "+rand
      const delegatedEmail="delegated-"+rand+"@example.invalid"
      await browser.input("#store-draft-form input[name=name]",delegatedName)
      await browser.input("#store-draft-form input[name=email]",delegatedEmail)
      await browser.click("#store-draft-form button[type=submit]")
      await browser.wait("document.getElementById('store-application-status').textContent.includes('Taslak kaydedildi')")
      const [delegatedDraft]=await q(`select id,version,created_by_person_id,
        updated_by_person_id,name from da_store_application_draft
        where organization_id=$1 and name=$2`,[betaScope,delegatedName])
      assert.equal(delegatedDraft.version,1)
      assert.equal(delegatedDraft.created_by_person_id,A.person)
      assert.equal(delegatedDraft.updated_by_person_id,A.person)
      assert.equal((await q(`select count(*)::int n from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.target_id=$1 and e.action='organization.store_application_draft_saved'
          and e.role_context='member'`,[delegatedDraft.id]))[0].n,1,
        "Exactly one auditable delegated Member draft creation")
      const memberNotices=await browser.callFunction(
        "async function(org){const r=await fetch('/organization/notifications?organization='+encodeURIComponent(org));"+
        "return {status:r.status,body:await r.json()}}",betaScope)
      assert.equal(memberNotices.status,200)
      assert.ok(memberNotices.body.notifications.some((n:any)=>
        n.title==='Mağaza taslağı hazırlama izni verildi'))
      // P2: preserve a genuinely indistinguishable employee, not just the
      // same name: copy the original synthetic Member's visible contact too.
      // With different phones the Owner must instead be able to pick one.
      const [originalContact]=await q(
        "select mobile_phone from da_person where id=$1",[A.person])
      const [lateTwin]=await foundation.createPeople([{
        display_name:"B22 Yetkili Test Çalışanı",
        ...(typeof originalContact?.mobile_phone==="string"?
          {mobile_phone:originalContact.mobile_phone}:{})
      }])
      const [lateTwinMembership]=await foundation.createMemberships([{
        organization_id:betaScope,person_id:lateTwin.id,
        role:"member",status:"active",protected_owner:false
      }])
      assert.ok(lateTwinMembership.id!==betaAdminMembership.id)
      await reviewer.send("Page.bringToFront")
      await reviewer.select(organizations[1].name,"owner")
      await reviewer.wait("document.getElementById('store-application-list').textContent.includes("+
        JSON.stringify(delegatedName)+")")
      // Organization selection resolves before its separate protected grant
      // list finishes loading. Wait for the real panel, not just the role.
      await reviewer.wait("!document.getElementById('store-draft-grants-panel').hidden")
      await reviewer.click("#store-draft-grants-refresh")
      await reviewer.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
        "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length===2")
      const optionsAfterCollision=await reviewer.eval(
        "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options,"+
        "o=>({value:o.value,disabled:o.disabled,text:o.textContent}))")
      assert.equal(optionsAfterCollision.find((o:any)=>
        o.value===betaAdminMembership.id)?.disabled,false,
        "Existing active grant remains selectable only for revocation")
      assert.equal(optionsAfterCollision.find((o:any)=>
        o.value===lateTwinMembership.id)?.disabled,true,
        "New indistinguishable Member cannot receive a grant")
      assert.ok(optionsAfterCollision.every((o:any)=>
        !o.text.includes("daprs_")&&!o.text.includes("daomem_")),
        "Never show technical IDs to distinguish employees")
      await reviewer.eval("(()=>{const s=document.querySelector('#store-draft-grants-form select[name=membership_id]');"+
        "s.value="+JSON.stringify(betaAdminMembership.id)+";"+
        "s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
      await reviewer.wait("document.querySelector('#store-draft-grants-form button[value=grant]').disabled && "+
        "!document.querySelector('#store-draft-grants-form button[value=revoke]').disabled")
      const postCount=reviewer.http.filter((h:any)=>
        h.path==="/organization/store-draft-permissions"&&h.method==="POST").length
      await reviewer.click("#store-draft-grants-form button[value=grant]")
      assert.equal(reviewer.http.filter((h:any)=>
        h.path==="/organization/store-draft-permissions"&&h.method==="POST").length,
        postCount,"Ambiguous new grant must not dispatch an HTTP request")
      assert.equal((await q(`select count(*)::int n
        from da_organization_store_draft_permission
        where person_id=$1 and organization_id=$2 and revoked_at is null`,
        [A.person,betaScope]))[0].n,1,
        "Original grant survives the name collision until revoked")
      assert.equal((await q(`select count(*)::int n
        from da_organization_store_draft_permission
        where person_id=$1 and organization_id=$2`,
        [lateTwin.id,betaScope]))[0].n,0,
        "Late identical-name Member must never receive a grant")
      await reviewer.click("#store-draft-grants-form button[value=revoke]")
      await reviewer.wait("document.getElementById('store-draft-grants-status').textContent.includes('izni kaldırıldı')")
      assert.equal((await q(`select count(*)::int n from da_organization_store_draft_permission
        where id=$1 and revoked_at is not null`,[activeGrant.id]))[0].n,1)
      const lateTwinAudits=await q(`select e.action,x.id as outbox_id
        from da_audit_event e join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.organization_id=$1 and e.target_id=$2
          and e.resource='store-draft-permission'
        order by e.action`,[betaScope,A.person])
      assert.deepEqual(lateTwinAudits.map((e:any)=>e.action),[
        "organization.store_draft_permission_granted",
        "organization.store_draft_permission_revoked"
      ],"One canonical grant and revoke outbox after same-name late joiner")
      assert.equal((await q(`select count(*)::int n from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.organization_id=$1 and e.target_id=$2
          and e.resource='store-draft-permission'`,
        [betaScope,lateTwin.id]))[0].n,0,
        "Late identical-name Member has zero grant/revoke audit/outbox")
      await browser.send("Page.bringToFront")
      await browser.select(organizations[1].name,"member")
      assert.equal(await browser.callFunction(
        "async function(org){return (await fetch('/organization/store-applications?organization_id='+encodeURIComponent(org))).status}",betaScope),403)
      const deniedAfterRevoke=await browser.callFunction(
        "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({action:'save_draft',organization_id:org,draft_id:id,expected_version:1,"+
        "name:'Unauthorized edit',email:'revoke@example.invalid',currency_code:'try'})});return r.status}",
        betaScope,delegatedDraft.id)
      assert.equal(deniedAfterRevoke,403,"Revocation blocks stale HTTP draft writer")
      assert.deepEqual(await q(`select name,version from da_store_application_draft where id=$1`,
        [delegatedDraft.id]),[{name:delegatedName,version:1}],
        "Revocation must retain unchanged Organization draft")
      const revokedNotice=await browser.callFunction(
        "async function(org){const r=await fetch('/organization/notifications?organization='+encodeURIComponent(org));"+
        "return {status:r.status,body:await r.json()}}",betaScope)
      assert.equal(revokedNotice.status,200)
      assert.ok(revokedNotice.body.notifications.some((n:any)=>
        n.title==='Mağaza taslağı hazırlama izni kaldırıldı'))
      assert.equal((await q(`select count(*)::int n from da_store_application where organization_id=$1`,
        [betaScope]))[0].n,0,
        "Owner grants and Member draft edits must never create native Seller")
      process.stdout.write("PASS B22 Chrome: Owner grants and revokes private Member Store draft access; separate signed-in Member saves durable Organization draft, cannot submit/grant, revocation blocks stale GET/POST, audit/outbox/notifications retained, zero Seller\n")
    }finally{
      // Restore only this synthetic legacy role fixture; no protected Owner,
      // Store, or production membership is modified by the test.
      await q(`update da_organization_membership set role='admin',
        updated_at=clock_timestamp() where id=$1 and role='member' and protected_owner=false`,
        [betaAdminMembership.id])
      await browser.send("Page.bringToFront")
      await browser.eval("window.__b22ReloadMarker=true")
      await browser.send("Page.reload",{ignoreCache:true})
      await browser.wait("window.__b22ReloadMarker!==true && document.readyState==='complete' && document.visibilityState==='visible' && !document.getElementById('workspace').hidden")
      await browser.select(organizations[0].name,"owner")
    }
  return {}
}
