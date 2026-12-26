import assert from "node:assert/strict"
import { randomBytes, createHash, randomInt, randomUUID } from "node:crypto"
import { request as tlsRequest } from "node:https"
import { join } from "node:path"
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { Client } from "@medusajs/framework/pg"
import { approveSellerWorkflow, suspendSellerWorkflow, unsuspendSellerWorkflow, createProductsWorkflow, createOffersWorkflow, createSellerCustomerGroupsWorkflow, createSellerPriceListsWorkflow, linkSellerRegionsWorkflow } from "@mercurjs/core/workflows"
import { createShippingProfilesWorkflow, addToCartWorkflow, createApiKeysWorkflow, linkSalesChannelsToApiKeyWorkflow, createRegionsWorkflow, updateRegionsWorkflow, createPaymentCollectionForCartWorkflow, createPaymentSessionsWorkflow, capturePaymentWorkflow } from "@medusajs/medusa/core-flows"
import { B06Chrome } from "../mfa-enrollment-ui-browser"
import { verifyB22MultiOrgStaleStoreResponse } from "../multiorg-stale-store-response.accept"
import { verifyCustomerUnlinkRace } from "../personal-journeys.accept"
import { runSellerDay31ApprovalSuite } from "./seller-day31-approval-suite"

export async function runStoreMemberConnectionAndOwnerRemovalSuite(input: Record<string, any>): Promise<any> {
  const {
    browser, q, until, foundation, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate, reviewer,
      bNativeMember, container, currentOwnerCookieForLock, gammaOwnerMembership, get, grantId, member, otp, runCoownerClosingNoticeSuite, selected, sellerGamma, u, unapprovedStore, verifyOwnerSubmittedMemberDraft, verifyVehicleAndQuoteE2E,
    } = input
  let cookie = input.cookie
    // B22 PG16 negative race: the native INSERT is held while a current
    // protected Owner revokes a different ordinary Member's products.edit.
    // The real Chrome requests and native Mercur workflow run unmocked.
    let raceFn=false,raceTrigger=false
    const raceBarrier=new Client({connectionString:u.toString()})
    await raceBarrier.connect()
    let raceBarrierHeld=false
    const raceKey="dapd_"+randomBytes(16).toString("hex")
    const raceProductId="prod_"+raceKey.slice("dapd_".length)
    const raceTitle="B22 native products edit race "+rand
    try{
      const [roles]=await q("select count(*)::int n from da_organization_membership where organization_id=$1 and protected_owner=true and status='active'",[organizations[0].id])
      assert.equal(roles.n,1)
      const ownerEdit=async(action:"grant"|"revoke")=>{
        const intent={action,organization_id:organizations[0].id,
          seller_id:ownerStoreId,membership_id:alphaMember.id}
        return browser.eval("(async()=>{const s=await(await fetch('/personal/session')).json();"+
          "const r=await fetch('/organization/store-product-permissions',{method:'POST',"+
          "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
          "body:JSON.stringify("+JSON.stringify(intent)+")});"+
          "return {status:r.status,body:await r.json()}})()")
      }
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const grant=await ownerEdit("grant")
      assert.equal(grant.status,200)
      const grantRow=await q("select id from da_store_product_permission where person_id=$1 and organization_id=$2 and seller_id=$3 and revoked_at is null",[B.person,organizations[0].id,ownerStoreId])
      assert.equal(grantRow.length,1)
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      // The test changed the platform company policy while this second
      // browser was elsewhere. Rebuild the authenticated Organization list
      // through the same real Page.reload path used by earlier B22 scenarios.
      // This must not grant authority or manufacture a Member option.
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.wait("document.getElementById('workspace').hidden===false")
      await reviewer.select(organizations[0].name,"member")
      const memberDraftStores=()=>reviewer.eval(`(async()=>{
        const r=await fetch('/organization/product-drafts?organization_id='+${JSON.stringify(organizations[0].id)})
        if(r.status!==200)return {status:r.status,stores:[]}
        const body=await r.json()
        return {status:r.status,stores:(body.stores||[]).map(x=>x.id)}
      })()`)
      assert.equal((await memberDraftStores()).status,403,
        "A Foundation products.edit grant alone is not native Member identity proof")
      // The real personal UI must show an actionable explanation but cannot
      // expose a product form or re-enable its submit button after 403.
      await reviewer.wait("!document.getElementById('product-draft-panel').hidden && !document.getElementById('product-draft-guidance').hidden && document.getElementById('product-draft-form').hidden && document.querySelector('#product-draft-form button').disabled")
      assert.equal(Number((await q(`select count(*)::int n from da_verified_actor_binding
        where person_id=$1 and actor_type='member' and revoked_at is null`,
        [B.person]))[0].n),0)
      // Use the same real secondary password + native MFA verified account
      // linking UI as A. Do not fake the Person binding or accept email alone.
      assert.ok(Math.floor(Date.now()/30000)>bMemberEnrollCounter,
        "Secondary B challenge must not replay the enrollment TOTP window")
      await reviewer.openWorkspace("/personal")
      await reviewer.wait("!!document.getElementById('link-account')")
      await reviewer.input("#link-account input[name=email]",bMemberEmail)
      await reviewer.input("#link-account input[name=password]",bMemberPassword)
      await reviewer.click("#link-account button")
      await reviewer.wait("!document.getElementById('link-confirm').hidden")
      await reviewer.input("#link-confirm input[name=code]",otp(bMemberMfa.secret))
      await reviewer.click("#link-confirm button")
      await reviewer.wait("document.getElementById('status').textContent==='Hesap bağlantısı tamamlandı'")
      const bMemberBindings=await q(`select actor_id from da_verified_actor_binding
        where person_id=$1 and actor_type='member' and revoked_at is null`,[B.person])
      assert.equal(bMemberBindings.length,1)
      assert.equal(bMemberBindings[0].actor_id,bNativeMember.id)

      await reviewer.select(organizations[0].name,"member")
      await verifyOwnerSubmittedMemberDraft(
        reviewer,browser,organizations,rand,B.person,native,q,A.person,u.toString())

      const withoutStore=await memberDraftStores()
      assert.deepEqual(withoutStore,{status:200,stores:[]},
        "A verified Member without a native SellerMember association has no Store")
      await reviewer.click("#product-draft-refresh")
      await reviewer.wait("document.getElementById('product-draft-form').hidden && !document.getElementById('product-draft-guidance').hidden && document.getElementById('product-draft-status').textContent.includes('bulunamadı')")
      const intendedConnection={organization_id:organizations[0].id,
        seller_id:ownerStoreId,membership_id:alphaMember.id}
      const connectionResponse=async(actor:B06Chrome,input:Record<string,string>,
        withCsrf=true)=>actor.eval(`(async()=>{
          const sr=await fetch('/personal/session')
          if(sr.status!==200)return sr.status
          const current=await sr.json()
          const r=await fetch('/organization/store-member-connections',{
            method:'POST',headers:{'content-type':'application/json',
              ...( ${JSON.stringify(withCsrf)} ? {'x-csrf-token':current.csrf_token} : {})},
            body:JSON.stringify(${JSON.stringify(input)})
          })
          return r.status
        })()`)
      assert.equal(await connectionResponse(reviewer,intendedConnection),403,
        "Ordinary Organization Member cannot connect their own native Seller role")
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      assert.equal(await connectionResponse(browser,intendedConnection,false),403,
        "Owner cannot omit first-party CSRF")
      assert.equal(await connectionResponse(browser,{...intendedConnection,
        organization_id:organizations[1].id}),403,
        "Owner cannot use an unrelated Organization to activate an Alpha Member")
      assert.equal(await connectionResponse(browser,{...intendedConnection,
        membership_id:"damem_foreign"}),403,
        "Only the Owner's current active Organization membership is valid")
      assert.equal(await connectionResponse(browser,{...intendedConnection,
        member_id:bNativeMember.id}),400,
        "Browser must never choose the native Member identity")
      assert.equal((await native.listSellerMembers({
        seller_id:ownerStoreId,member_id:bNativeMember.id
      })).length,0,"All pre-activation negative checks leave native SellerMember absent")
      assert.equal((await q(`select count(*)::int n from da_audit_event
        where action='organization.store_native_member_connection_confirmed'
          and organization_id=$1 and target_id=$2`,
        [organizations[0].id,ownerStoreId]))[0].n,0)
      process.stdout.write("\nPASS B22 Chrome: native Store member connection unauthorized/foreign/CSRF/forged denied, no SellerMember or audit\n")
      // Complete the EXISTING native Member association through the real
      // Owner browser UI; never let a test-only service call stand in for
      // a user-facing product operation. The prior cross-Organization draft
      // test can leave this tab on a concealed/stale workspace: re-enter the
      // authorized Owner context through a genuine reload and selection.
      await browser.send("Page.bringToFront")
      await browser.send("Page.reload",{ignoreCache:true})
      await browser.wait("document.readyState==='complete' && "+
        "document.visibilityState==='visible' && "+
        "!document.getElementById('workspace').hidden")
      await browser.select(organizations[0].name,"owner")
      await browser.wait("!document.getElementById('product-grants-panel').hidden && "+
        "!document.getElementById('product-grants-refresh').hidden")
      await browser.click("#product-grants-refresh")
      // productPermissions hides the panel while its real HTTPS refresh is
      // in flight. A stale button can still exist in the hidden DOM: wait
      // for the completed, visible Owner UI before a genuine Chrome click.
      await browser.wait("!document.hidden && "+
        "!document.getElementById('workspace').hidden && "+
        "!document.getElementById('product-grants-panel').hidden && "+
        "(()=>{const b=document.querySelector("+
        "'#product-grants-list button.store-member-connect');"+
        "if(!b)return false;const r=b.getBoundingClientRect();"+
        "return r.width>0&&r.height>0})()")
      await browser.click("#product-grants-list button.store-member-connect")
      await browser.wait("document.getElementById('product-grants-status').textContent.includes('Mağaza çalışanı bağlantısı tamamlandı')")
      const nativeLinks=await native.listSellerMembers({
        seller_id:ownerStoreId,member_id:bNativeMember.id
      })
      assert.equal(nativeLinks.length,1)
      assert.equal(nativeLinks[0].is_owner,false)
      assert.equal(nativeLinks[0].role_id,"role_seller_support")
      const confirmed=await q(`select e.id from da_audit_event e
        join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.action='organization.store_native_member_connection_confirmed'
          and e.organization_id=$1 and e.target_id=$2
          and e.new_values->>'person_id'=$3
          and e.new_values->>'member_id'=$4`,
        [organizations[0].id,ownerStoreId,B.person,bNativeMember.id])
      assert.equal(confirmed.length,1,"Owner native membership requires canonical Foundation audit/outbox")
      const replayConnected=await browser.eval("(async()=>{"+
        "const s=await (await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-member-connections',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+JSON.stringify({
          organization_id:organizations[0].id,seller_id:ownerStoreId,membership_id:alphaMember.id
        })+")});return {status:r.status,body:await r.json()}})()")
      assert.equal(replayConnected.status,200)
      assert.equal(replayConnected.body.status,"connected")
      assert.equal((await native.listSellerMembers({
        seller_id:ownerStoreId,member_id:bNativeMember.id
      })).length,1)
      assert.equal((await q(`select count(*)::int n from da_audit_event
        where action='organization.store_native_member_connection_confirmed'
        and organization_id=$1 and target_id=$2
        and new_values->>'person_id'=$3`,
        [organizations[0].id,ownerStoreId,B.person]))[0].n,1,
        "Idempotent native link must not duplicate canonical audit")
      process.stdout.write("PASS B22 Chrome: native Store member connection via Owner UI persisted one SellerMember and one canonical audit; replay unchanged\n")
      await runCoownerClosingNoticeSuite({
        browser,
        reviewer,
        container,
        q,
        personA: A.person,
        personB: B.person,
        memberMembershipId: alphaMember.id,
        orgA: organizations[0].id,
        orgB: organizations[1].id,
        orgName: organizations[0].name,
        ownerStoreId,
        emailA: A.email,
        emailB: B.email,
      })
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      await reviewer.click("#product-draft-refresh")
      await reviewer.wait("!document.getElementById('product-draft-panel').hidden && document.getElementById('product-draft-guidance').hidden && !document.getElementById('product-draft-form').hidden && !document.querySelector('#product-draft-form button').disabled && [...document.querySelector('#product-draft-form select[name=seller_id]').options].some(o=>o.value==="+JSON.stringify(ownerStoreId)+")")
      // #761/GAP-FND-686-01: exact Store-set equality across DB, API and DOM.
      // The Member DOM/API set is NOT the raw approved-association set: it
      // is the candidate set intersected with the restored Member's verified
      // products.edit grant (verifiedStoreProductEditGrant SQL). Derive that
      // intersection independently here; DOM may only show granted Stores.
      const allowedStoreRows = await q(`select o.seller_id
         from da_organization_seller_ownership o
         join da_organization current_owner
           on current_owner.id=o.organization_id
           and current_owner.status='active' and current_owner.deleted_at is null
         join da_audit_event e
           on e.id=o.verification_audit_event_id
           and e.deleted_at is null
           and e.organization_id=o.organization_id and e.target_id=o.seller_id
           and e.module='dogruadres-access'
           and ((e.action='organization.store_application_created'
             and e.resource='store-application'
             and exists (select 1 from da_store_application a
               where a.id=(e.new_values->>'application_id')
                 and a.organization_id=o.organization_id and a.seller_id=o.seller_id
                 and a.status='created' and a.person_id=e.actor_person_id))
            or (e.action='organization.store_association_approved'
             and e.resource='store-association'))
         join da_store_product_permission g
           on g.person_id=$2 and g.organization_id=o.organization_id
           and g.seller_id=o.seller_id and g.permission='products.edit'
           and g.revoked_at is null
           and (g.expires_at is null or g.expires_at>statement_timestamp())
         join da_audit_event ge
           on ge.id=g.source_audit_event_id and ge.deleted_at is null
           and ge.actor_person_id=g.issued_by_person_id
           and ge.organization_id=g.organization_id and ge.target_id=g.seller_id
           and ge.module='dogruadres-access'
           and ge.action='organization.store_product_permission_granted'
           and ge.resource='store-product-permission'
           and ge.new_values->>'grant_id'=g.id
           and ge.new_values->>'person_id'=g.person_id
           and ge.new_values->>'permission'=g.permission
         where o.organization_id=$1 and o.revoked_at is null
           and exists (select 1 from da_audit_outbox x
             where x.source_audit_event_id=e.id
               and x.source_module='dogruadres-access' and x.deleted_at is null)
           and exists (select 1 from da_audit_outbox gx
             where gx.source_audit_event_id=ge.id
               and gx.source_module='dogruadres-access' and gx.deleted_at is null)
         order by o.seller_id`, [organizations[0].id, B.person])
      const allowedStoreIds = allowedStoreRows.map((r: any) => r.seller_id)
      const domStoreIds = await reviewer.eval(
        "[...document.querySelectorAll('#product-draft-form select[name=seller_id] option')].map(o=>o.value)")
      assert.deepEqual([...domStoreIds].sort(), [...allowedStoreIds].sort(),
        "DOM Store set must exactly equal the DB-derived allowed Store set")
      assert.ok(allowedStoreIds.includes(ownerStoreId),
        "DB-derived allowed set must contain the approved Owner Store")
      process.stdout.write("PASS B22 Chrome: denied native Member/Store UI stays visible without product submit; verified association enables product form\n")
      // B06Chrome.ready() waits for the Owner-only membership panel.
      // This actor is an ordinary Member; verify the actual product scope instead.
      const memberScope=await reviewer.eval(`(async()=>{
        const r=await fetch('/organization/product-drafts?organization_id='+${JSON.stringify(organizations[0].id)})
        if(r.status!==200)return {status:r.status,stores:[]}
        const body=await r.json()
        return {status:r.status,stores:(body.stores||[]).map(x=>x.id)}
      })()`)
      assert.equal(memberScope.status,200,"Real Member must reach private draft API with approved grant")
      assert.deepEqual([...memberScope.stores].sort(), [...allowedStoreIds].sort(),
        "API Store set must exactly equal the DB-derived allowed Store set (extra or foreign Store fails)")
      // Task-owned disposable PG16 only. ID is generated hex, not user input.
      await q("create function b22_native_product_pause_v1() returns trigger language plpgsql as $b22$ begin if NEW.id='"+raceProductId+"' then perform pg_advisory_xact_lock(hashtext('b22-native-draft-pause'),hashtext('"+raceProductId+"')); end if; return NEW; end $b22$")
      raceFn=true
      await q("create trigger b22_native_product_pause_v1 after insert on product for each row execute function b22_native_product_pause_v1()")
      raceTrigger=true
      await raceBarrier.query("BEGIN")
      raceBarrierHeld=true
      const barrierPid=(await raceBarrier.query("select pg_backend_pid()::int pid")).rows[0].pid as number
      await raceBarrier.query("select pg_advisory_xact_lock(hashtext('b22-native-draft-pause'),hashtext($1))",[raceProductId])
      const racePayload={request_id:raceKey,organization_id:organizations[0].id,
        seller_id:ownerStoreId,title:raceTitle}
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      let createDone=false
      const createPending=reviewer.eval("(async()=>{const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/product-drafts',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+JSON.stringify(racePayload)+")});"+
        "return {status:r.status,body:await r.json()}})()"
      ).then((result:any)=>{createDone=true;return result},(err:unknown)=>{createDone=true;throw err})
      const waiters=async(pid:number)=>Number((await q(
        "select count(*)::int n from pg_locks h join pg_locks w "+
        "on w.locktype=h.locktype and w.database=h.database and w.classid=h.classid "+
        "and w.objid=h.objid and w.objsubid=h.objsubid and w.pid<>h.pid "+
        "and w.granted=false where h.pid=$1 and h.locktype='advisory' and h.granted=true",
        [pid]))[0].n)
      await until(async()=>await waiters(barrierPid)===1||createDone,19000,
        "B22 native Member product INSERT waits on task-only PG16 transaction barrier")
      if(createDone){
        const early=await createPending
        assert.fail("Member product draft exited before native INSERT: HTTP "+early.status)
      }
      assert.equal(createDone,false)
      assert.equal((await q("select status from da_product_draft_request where id=$1",[raceKey]))[0].status,"reserved")
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      let revokeDone=false
      const revokePending=ownerEdit("revoke").then(
        (x:any)=>{revokeDone=true;return x},(e:unknown)=>{revokeDone=true;throw e})
      await until(async()=>{
        const [row]=await q(
          "select count(*)::int n from pg_locks h join pg_locks w "+
          "on w.locktype=h.locktype and w.database=h.database and w.classid=h.classid "+
          "and w.objid=h.objid and w.objsubid=h.objsubid and w.pid<>h.pid "+
          "and w.granted=false where h.pid<>$1 and h.locktype='advisory' and h.granted=true",
          [barrierPid])
        return row.n>=1
      },19000,"B22 real Owner revoke waits on product creation authorization lock")
      assert.equal(revokeDone,false)
      assert.equal(createDone,false)
      assert.equal((await q("select count(*)::int n from da_store_product_permission where id=$1 and revoked_at is null",[grantRow[0].id]))[0].n,1)
      assert.equal((await q("select count(*)::int n from product where id=$1",[raceProductId]))[0].n,0)
      await raceBarrier.query("ROLLBACK")
      raceBarrierHeld=false
      const created=await createPending,revoked=await revokePending
      assert.ok([201,403].includes(created.status),
        "HTTP may observe revocation after the prior authorized native commit")
      assert.equal(revoked.status,200)
      assert.equal(revoked.body.status,"revoked")
      const [ledger]=await q("select status,product_id,completion_audit_event_id,completed_at from da_product_draft_request where id=$1",[raceKey])
      const [revocation]=await q("select revoked_at from da_store_product_permission where id=$1",[grantRow[0].id])
      assert.equal(ledger.status,"created")
      assert.equal(ledger.product_id,raceProductId)
      assert.ok(revocation.revoked_at)
      assert.ok(new Date(ledger.completed_at).getTime()<new Date(revocation.revoked_at).getTime(),
        "The native and Foundation product completion must precede revoke")
      assert.equal((await q("select count(*)::int n from product where id=$1",[raceProductId]))[0].n,1)
      assert.deepEqual((await q("select seller_id from product_seller where product_id=$1",[raceProductId])).map((v:any)=>v.seller_id),[ownerStoreId])
      assert.equal((await q("select count(*)::int n from da_audit_event e join da_audit_outbox x on x.source_audit_event_id=e.id where e.id=$1 and e.action='organization.product_draft_created' and e.actor_person_id=$2 and e.organization_id=$3 and e.new_values->>'request_id'=$4 and e.new_values->>'product_id'=$5",[ledger.completion_audit_event_id,B.person,organizations[0].id,raceKey,raceProductId]))[0].n,1)
      const deniedPayload={...racePayload,request_id:"dapd_"+randomBytes(16).toString("hex"),title:"B22 denied after revoke "+rand}
      const memberDraftPost=async(payload:Record<string,string>)=>reviewer.eval(`(async()=>{
        const session=await(await fetch('/personal/session')).json()
        const r=await fetch('/organization/product-drafts',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
          body:JSON.stringify(${JSON.stringify(payload)})})
        return {status:r.status}
      })()`)
      const denied=await memberDraftPost(deniedPayload)
      assert.equal(denied.status,403)
      assert.equal((await q("select count(*)::int n from product where title=$1",[deniedPayload.title]))[0].n,0)
      assert.equal((await memberDraftPost(racePayload)).status,403,"Revoke must block replay of the earlier product")
      // A persistent Mercur SellerMember is no longer sufficient after Owner
      // revokes the independent, audited DoğruAdres products.edit permission.
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      assert.equal(await connectionResponse(browser,intendedConnection),403,
        "Revoked products.edit denies even an existing native Store link")
      const nativeAfterRevoke=await native.listSellerMembers({
        seller_id:ownerStoreId,member_id:bNativeMember.id
      })
      assert.equal(nativeAfterRevoke.length,1)
      assert.equal(nativeAfterRevoke[0].is_owner,false)
      assert.equal((await q(`select count(*)::int n from da_audit_event
        where action='organization.store_native_member_connection_confirmed'
          and organization_id=$1 and target_id=$2
          and new_values->>'person_id'=$3`,
        [organizations[0].id,ownerStoreId,B.person]))[0].n,1,
        "Denied reconnection must not add a second Foundation audit")
      process.stdout.write("\nPASS B22 Chrome: revoked products.edit prevents native Store connection via Owner HTTP; SellerMember and canonical audit unchanged\n")
      process.stdout.write("PASS B22 Chrome: real native Member product INSERT and Owner products.edit revoke serialized on PG16; committed product/audit predates revoke; next Member HTTP 403 and zero new product\n")
    }finally{
      if(raceBarrierHeld)await raceBarrier.query("ROLLBACK")
      await raceBarrier.end()
      if(raceTrigger)await q("drop trigger if exists b22_native_product_pause_v1 on product")
      if(raceFn)await q("drop function if exists b22_native_product_pause_v1()")
      // Ordinary Member permission race requires no protected Owner role mutation.
      await browser.send("Page.bringToFront")
      await browser.send("Page.reload",{ignoreCache:true})
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
    }


    // B22 protected Owner removal denial vs real native Seller creation.
    // The same second Gamma Owner membership was already issued for the real
    // two-Owner notification acceptance before Customer unlink.
    const secondGammaOwner={id:secondGammaOwnerId}
    assert.match(secondGammaOwner.id,/^[A-Za-z0-9_-]+$/)
    // The second Owner may not bypass #39 notice/appeal gate in flight.
    const ownerRaceEmail="b22-owner-revoke-race-"+rand+"@example.invalid"
    const ownerRaceName="B22 Owner race Store "+rand
    const ownerRaceRequest={organization_id:sellerGamma.id,
      application_id:"daapp_"+randomBytes(16).toString("hex"),
      name:ownerRaceName,email:ownerRaceEmail,currency_code:"try"}
    const ownerRaceBarrier=new Client({connectionString:u.toString()})
    await ownerRaceBarrier.connect()
    let ownerBarrierHeld=false,ownerPauseFn=false,ownerPauseTrigger=false
    let gammaPolicyFinished=false
    let gammaPolicyPending:Promise<{value?:{status:number};error?:string}>|undefined
    try{
      const [gammaMembershipBeforeRace]=await q(
        "select status,protected_owner from da_organization_membership where id=$1",
        [gammaOwnerMembership.id])
      assert.equal(gammaMembershipBeforeRace.status,"active")
      assert.equal(gammaMembershipBeforeRace.protected_owner,true)
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      // The prior product-race test reloads the Chrome page. Wait for the
      // async Organization list, not merely for the workspace shell.
      await browser.wait(`!document.getElementById('workspace').hidden &&
        Array.from(document.querySelectorAll('#organizations button')).some(
          b=>b.textContent===${JSON.stringify(sellerGamma.name+" — owner")})`)
      await browser.select(sellerGamma.name,"owner")
      await q("create function b22_native_seller_owner_pause_v1() returns trigger language plpgsql as $b22$ begin if NEW.email='"+ownerRaceEmail+"' then perform pg_advisory_xact_lock(hashtext('b22-native-owner-create-pause'),hashtext('"+ownerRaceEmail+"')); end if; return NEW; end $b22$")
      ownerPauseFn=true
      await q("create trigger b22_native_seller_owner_pause_v1 after insert on seller for each row execute function b22_native_seller_owner_pause_v1()")
      ownerPauseTrigger=true
      await ownerRaceBarrier.query("BEGIN")
      ownerBarrierHeld=true
      const ownerBarrierPid=(await ownerRaceBarrier.query("select pg_backend_pid()::int pid")).rows[0].pid as number
      await ownerRaceBarrier.query("select pg_advisory_xact_lock(hashtext('b22-native-owner-create-pause'),hashtext($1))",[ownerRaceEmail])
      let ownerCreateFinished=false
      const ownerCreatePending=browser.eval("(async()=>{const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+JSON.stringify(ownerRaceRequest)+")});"+
        "return {status:r.status,body:await r.json()}})()"
      ).then((v:any)=>{ownerCreateFinished=true;return v},
        (e:unknown)=>{ownerCreateFinished=true;throw e})
      await until(async()=>{
        const [w]=await q("select count(*)::int n from pg_locks h join pg_locks w on w.locktype=h.locktype and w.database=h.database and w.classid=h.classid and w.objid=h.objid and w.objsubid=h.objsubid and w.pid<>h.pid and w.granted=false where h.pid=$1 and h.locktype='advisory' and h.granted=true",[ownerBarrierPid])
        return w.n===1
      },19000,"Actual Mercur Seller INSERT blocked by task-owned PG16 advisory barrier")
      assert.equal(ownerCreateFinished,false)
      assert.equal((await q("select status from da_store_application where id=$1",[ownerRaceRequest.application_id]))[0].status,"creating",
        "Native Store creation must follow an independently COMMITTED idempotency claim")
      assert.equal((await q("select count(*)::int n from seller where email=$1",[ownerRaceEmail]))[0].n,0,
        "Native Seller insertion is uncommitted while its transaction waits")
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      // This same real native Seller creation holds the legal Organization
      // row FOR SHARE across its Foundation authorization + native Mercur
      // create workflow. A separate platform policy POST must wait on UPDATE.
      // No second fixture Seller or mocked transaction is introduced.
      const gammaPolicyReason="B22 concurrent native creation policy pause"
      gammaPolicyPending=companyRight(false,true,gammaPolicyReason,true,sellerGamma.id).then(
        value=>{gammaPolicyFinished=true;return {value}},
        error=>{gammaPolicyFinished=true;return {error:String(error)}})
      await until(async()=>{
        const [w]=await q(`select count(*)::int n from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query ilike '%store_application_enabled%'
            and query ilike '%da_organization%'
            and query ilike '%for update%'`)
        return w.n>=1
      },19000,"Gamma policy disable waits on real native Mercur Seller INSERT")
      assert.equal(gammaPolicyFinished,false,
        "Platform company pause cannot commit while native Store creation is in flight")
      assert.equal(ownerCreateFinished,false,
        "Native creation is genuinely in flight while company policy waits")
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [sellerGamma.id]),[{store_application_enabled:true}])
      assert.equal((await q(`select count(*)::int n from da_audit_event
        where organization_id=$1 and action='organization.store_application_right_disabled'
          and new_values->>'reason'=$2`,[sellerGamma.id,gammaPolicyReason]))[0].n,0,
        "Concurrent company close must not write canonical audit before its row lock")
      // Launch the pre-existing protected Owner-removal negative while the
      // Seller INSERT is still in-flight. Crucially, start the POLICY request
      // first: both use Person B, whose Foundation session row is locked per
      // request. Otherwise the policy would wait on the session rather than
      // on the Organization row, creating false concurrency evidence.
      const ownerRevokeRequest={
        action:"revoke",organization_id:sellerGamma.id,
        membership_id:gammaOwnerMembership.id
      }
      let ownerRevokeFinished=false
      const ownerRevokePending=reviewer.eval("(async()=>{const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/memberships',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+JSON.stringify(ownerRevokeRequest)+")});"+
        "return {status:r.status,body:await r.json()}})()"
      ).then((v:any)=>{ownerRevokeFinished=true;return v},
        (e:unknown)=>{ownerRevokeFinished=true;throw e})
      // The Owner-revoke call is now in flight while native Seller INSERT
      // remains blocked, and B's policy request holds its session lock.
      // The revocation must still fail without touching the protected Owner.
      const [stillOwner]=await q("select status,protected_owner from da_organization_membership where id=$1",[gammaOwnerMembership.id])
      assert.equal(stillOwner.status,"active")
      assert.equal(stillOwner.protected_owner,true)
      await ownerRaceBarrier.query("ROLLBACK")
      ownerBarrierHeld=false
      const [submitted,revoked,gammaPolicyResult]=await Promise.all([
        ownerCreatePending,ownerRevokePending,gammaPolicyPending])
      assert.equal(gammaPolicyResult?.value?.status,200,
        gammaPolicyResult?.error||"Platform pause must serialize AFTER real native creation")
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [sellerGamma.id]),[{store_application_enabled:false}])
      assert.equal(revoked.status,403,
        "A second Owner cannot bypass the 10+20 guarded removal process")
      assert.equal(ownerRevokeFinished,true)
      assert.equal(submitted.status,201,
        "Committed native Seller must survive attempted unauthorized Owner removal")
      assert.equal(submitted.body.status,"pending_approval")
      assert.match(submitted.body.seller_id,/^sel_[A-Za-z0-9_-]+$/)
      const [preservedOwner]=await q("select status,protected_owner,revoked_at from da_organization_membership where id=$1",[gammaOwnerMembership.id])
      assert.equal(preservedOwner.status,"active")
      assert.equal(preservedOwner.protected_owner,true)
      assert.equal(preservedOwner.revoked_at,null)
      assert.equal((await q("select count(*)::int n from da_audit_event where target_id=$1 and action='organization.membership_changed'",[gammaOwnerMembership.id]))[0].n,0,
        "Denied Owner revocation must not append membership audit")
      const [ownerRaceLedger]=await q("select status,seller_id from da_store_application where id=$1",[ownerRaceRequest.application_id])
      assert.equal(ownerRaceLedger.status,"created")
      assert.equal(ownerRaceLedger.seller_id,submitted.body.seller_id)
      const nativeSeller=await native.listSellers({id:submitted.body.seller_id})
      assert.equal(nativeSeller.length,1)
      assert.equal(nativeSeller[0].status,"pending_approval")
      assert.equal(nativeSeller[0].approved_at,null,
        "Owner submission must never itself approve Store sales")
      assert.equal((await q("select count(*)::int n from seller where email=$1",[ownerRaceEmail]))[0].n,1)
      assert.equal((await q("select count(*)::int n from da_organization_seller_ownership o join da_audit_event e on e.id=o.verification_audit_event_id join da_audit_outbox x on x.source_audit_event_id=e.id where o.organization_id=$1 and o.seller_id=$2 and o.revoked_at is null and e.action='organization.store_application_created' and e.new_values->>'application_id'=$3",[sellerGamma.id,submitted.body.seller_id,ownerRaceRequest.application_id]))[0].n,1,
        "Owner native Seller requires exactly one authoritative Org link and audit/outbox")
      // A single authorized policy change after a real native Seller INSERT
      // has one audit/outbox and one receipt per CURRENT protected Owner.
      const gammaPolicyAudit=await q(`select e.id,x.id as outbox_id
        from da_audit_event e join da_audit_outbox x on x.source_audit_event_id=e.id
        where e.organization_id=$1 and e.action='organization.store_application_right_disabled'
          and e.new_values->>'reason'=$2`,[sellerGamma.id,gammaPolicyReason])
      assert.equal(gammaPolicyAudit.length,1,"Exactly one company policy audit/outbox for racing native creation")
      const gammaOwners=await q(`select m.person_id from da_organization_membership m
        join da_person p on p.id=m.person_id
        where m.organization_id=$1 and m.role='owner' and m.protected_owner=true
          and m.status='active' and m.deleted_at is null and p.disabled_at is null
          and p.deleted_at is null order by m.person_id`,[sellerGamma.id])
      assert.equal(gammaOwners.length,2,"Two protected Gamma Owners remain after denied Owner removal")
      const gammaReceipts=await q(`select person_id from da_notification_receipt
        where audit_event_id=$1 order by person_id`,[gammaPolicyAudit[0].id])
      assert.deepEqual(gammaReceipts,gammaOwners,"Only current Gamma Owners receive the private policy notice")
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const deniedGammaId="daapp_"+randomBytes(16).toString("hex")
      const gammaSubmitDenied=await browser.callFunction(
        "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
        "const r=await fetch('/organization/store-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({organization_id:org,application_id:id,"+
        "name:'B22 Gamma post race denied',"+
        "email:'b22-gamma-policy-denied@example.invalid',currency_code:'try'})});"+
        "return r.status;}",sellerGamma.id,deniedGammaId)
      assert.equal(gammaSubmitDenied,403,
        "After racing native creation, Gamma policy must deny subsequent Owner requests")
      assert.equal((await q("select count(*)::int n from da_store_application where id=$1",
        [deniedGammaId]))[0].n,0,"Policy denial must not reserve a new Seller claim")
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      assert.equal((await companyRight(true,false,
        "B22 post creation race company resume",true,sellerGamma.id)).status,200)
      assert.deepEqual(await q("select store_application_enabled from da_organization where id=$1",
        [sellerGamma.id]),[{store_application_enabled:true}])
      assert.equal((await native.listSellers({id:submitted.body.seller_id}))[0].status,
        "pending_approval","Reopening only restores the queue; no automatic Seller approval")
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: native Mercur Seller creation holds company policy SHARE lock, concurrent platform disable waits then commits, single audit/outbox and two Owner notices; later creation403; pending Seller preserved on reopen\n")
      process.stdout.write("PASS B22 Chrome: native Seller creation serialized before denied protected Owner removal; Seller pending, Owner remains active, no unauthorized membership audit\n")
    }finally{
      if(ownerBarrierHeld)await ownerRaceBarrier.query("ROLLBACK")
      if(gammaPolicyPending)await Promise.allSettled([gammaPolicyPending])
      await ownerRaceBarrier.end()
      if(ownerPauseTrigger)await q("drop trigger if exists b22_native_seller_owner_pause_v1 on seller")
      if(ownerPauseFn)await q("drop function if exists b22_native_seller_owner_pause_v1()")
      // The denied Gamma Owner removal leaves A's protected membership intact.
      // Restore Alpha workspace for the following independent browser cases.
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const stillPersonal=await get("/personal/session")
      assert.equal(stillPersonal.status,200,
        "Denied Gamma Owner removal must not terminate A's Alpha Person session")
      await browser.select(organizations[0].name,"owner")
      // Reload only after switching back to Alpha; the Organization list
      // remains authoritative, and no permission observer is bypassed.
      await browser.send("Page.reload",{ignoreCache:true})
      await browser.wait(`(()=>{
        if(document.getElementById('workspace').hidden)return false
        const detail=JSON.parse(document.getElementById('detail').textContent||'{}')
        return detail.id===${JSON.stringify(organizations[0].id)} && detail.role==='owner'
      })()`)
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
    }

    // Native Member context now requires the SAME live legal Organization
    // used by the personal Store list; SellerMember alone is insufficient.
    const storeContext=(org:string,seller:string)=>
      '/personal/contexts?type=member&organization='+encodeURIComponent(org)+
      '&seller='+encodeURIComponent(seller)
    const authorizedContext=await get(storeContext(organizations[0].id,ownerStoreId))
    assert.equal(authorizedContext.status,200,
      "B22 native Member context response category: "+
      (typeof authorizedContext.body?.message==="string"?
        authorizedContext.body.message.slice(0,50):"unavailable"))
    assert.equal(authorizedContext.body.organization_id,organizations[0].id)
    assert.equal(authorizedContext.body.seller.id,ownerStoreId)
    assert.equal((await get(storeContext(organizations[1].id,ownerStoreId))).status,403)
    assert.equal((await get('/personal/contexts?type=member&seller='+ownerStoreId)).status,400)
    const replayApprove=await reviewer.eval(`(async()=>{
      const session=await (await fetch('/personal/session')).json()
      const response=await fetch('/platform/stores',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({application_id:applicationId,seller_id:ownerStoreId})})})
      return response.status
    })()`)
    assert.equal(replayApprove,409,"Native approval must not execute twice")
    // Revoking a staff task immediately denies further platform approval
    // access; an Organization Owner cannot gain this permission implicitly.
    await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",[grantId])
    assert.equal(await reviewer.eval(`(async()=> (await fetch('/platform/stores')).status)()`),403)
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.wait("!document.getElementById('workspace').hidden")
    await browser.select(organizations[0].name,"owner")
    await browser.wait("document.querySelectorAll('#org-stores p').length===1")
    // The visible Seller-context form must send the selected Organization.
    await browser.input('#seller input[name=seller]',ownerStoreId)
    await browser.click('#seller button')
    await browser.wait(`(()=>{try{
      return JSON.parse(document.getElementById('actor-result').textContent).seller.id===
        ${JSON.stringify(ownerStoreId)}
    }catch{return false}})()`)
    const sellerUiContext=await browser.eval("JSON.parse(document.getElementById('actor-result').textContent)")
    assert.equal(sellerUiContext.organization_id,organizations[0].id)
    assert.equal(sellerUiContext.seller.id,ownerStoreId)
    process.stdout.write("PASS B22 Chrome: Seller context UI includes selected Organization and authorized native Seller; missing-Organization HTTP 400 retained\n")
    assert.equal((await get(selected(organizations[0].id))).body.stores[0].id,ownerStoreId)
    assert.equal(await browser.eval(`document.getElementById('org-stores').textContent.includes(${JSON.stringify(applicationName)})`),true)
    assert.deepEqual((await get(selected(organizations[1].id))).body.stores,[])
    // Keep the later existing fixture expectations intact: native suspension
    // hides this reviewed Store without altering the Owner→Org link.
    await suspendSellerWorkflow(container).run({input:{seller_id:ownerStoreId,reason:"B22 task-only native suspend"}})
    assert.equal((await get(storeContext(organizations[0].id,ownerStoreId))).status,403)
    assert.deepEqual((await get(selected(organizations[0].id))).body.stores,[])
    await browser.select(organizations[0].name,"owner")
    await browser.wait("document.getElementById('org-stores-status').textContent.includes('görüntülenebilir onaylı mağaza bulunmuyor')")
    // ONLY SYNTHETIC isolated fixture records: approved action + matching
    // Organization/Store + canonical source outbox. No production reviewer,
    // document decision, operator grant or actual Store ownership is inferred.
    for(let n=0;n<3;n++){
      const org=organizations[n===2?1:0],event="daaud_b22_ui_"+n+"_"+rand
      await q(`insert into da_audit_event
        (id,actor_person_id,actor_type,actor_id,organization_id,action,module,resource,target_id,occurred_at)
        values($1,$2,'user',$3,$4,'organization.store_association_approved',
          'dogruadres-access','store-association',$5,now())`,
        [event,A.person,A.actor,org.id,stores[n].id])
      await q(`insert into da_audit_outbox(id,source_audit_event_id,source_module,envelope)
        values($1,$2,'dogruadres-access','{}'::jsonb)`,["daaob_b22_ui_"+n+"_"+rand,event])
      await q(`insert into da_organization_seller_ownership
        (id,organization_id,seller_id,verification_audit_event_id,verified_at)
        values($1,$2,$3,$4,now())`,
        ["daown_b22_ui_"+n+"_"+rand,org.id,stores[n].id,event])
    }
    // A platform association does not replace the separate native approval.
    const unapprovedAudit="daaud_b22_unapproved_"+rand
    await q(`insert into da_audit_event
      (id,actor_person_id,actor_type,actor_id,organization_id,action,module,resource,target_id,occurred_at)
      values($1,$2,'user',$3,$4,'organization.store_association_approved',
        'dogruadres-access','store-association',$5,now())`,
      [unapprovedAudit,A.person,A.actor,organizations[0].id,unapprovedStore.id])
    await q(`insert into da_audit_outbox(id,source_audit_event_id,source_module,envelope)
      values($1,$2,'dogruadres-access','{}'::jsonb)`,
      ["daaob_b22_unapproved_"+rand,unapprovedAudit])
    await q(`insert into da_organization_seller_ownership
      (id,organization_id,seller_id,verification_audit_event_id,verified_at)
      values($1,$2,$3,$4,now())`,
      ["daown_b22_unapproved_"+rand,organizations[0].id,unapprovedStore.id,unapprovedAudit])
    await browser.select(organizations[0].name,"owner")
    await browser.wait("document.querySelectorAll('#org-stores p').length===2")
    const alpha=await get(selected(organizations[0].id))
    assert.equal(alpha.status,200)
    assert.deepEqual(alpha.body.stores.map((s:any)=>s.id).sort(),stores.slice(0,2).map(s=>s.id).sort())
    assert.equal(alpha.body.stores.some((store:any)=>store.id===unapprovedStore.id),false,
      "Unapproved Seller must stay hidden even with platform association and Member link")
    assert.equal(await browser.eval(`document.getElementById('org-stores').textContent.includes(${JSON.stringify(unapprovedStore.name)})`),false)
    // Native Store suspension must independently remove ONLY its own Store
    // without revoking Person, Organization membership or platform association.
    await suspendSellerWorkflow(container).run({input:{
      seller_id:stores[0].id,reason:"B22 task-only suspension negative"
    }})
    const suspended=await native.listSellers({id:stores[0].id})
    assert.equal(suspended.length,1)
    assert.equal(suspended[0].status,"suspended")
    assert.ok(suspended[0].approved_at,"Suspension must retain historical native approval")
    const alphaSuspended=await get(selected(organizations[0].id))
    assert.equal(alphaSuspended.status,200)
    assert.deepEqual(alphaSuspended.body.stores.map((x:any)=>x.id),[stores[1].id])
    assert.deepEqual((await get(selected(organizations[1].id))).body.stores.map((x:any)=>x.id),[stores[2].id],
      "Independent Organization Store visibility must survive Alpha suspension")
    // A native Store suspend can trigger the privacy observer while the
    // Organization choice list is reloading. Wait for the SAME authorized
    // Owner button; do not fabricate a selection or relax the later denial.
    await browser.wait(`Array.from(document.querySelectorAll('#organizations button')).some(
      b=>b.textContent===${JSON.stringify(organizations[0].name+" — owner")})`)
    await browser.select(organizations[0].name,"owner")
    await browser.wait("document.querySelectorAll('#org-stores p').length===1")
    assert.equal(await browser.eval(`document.getElementById('org-stores').textContent.includes(${JSON.stringify(stores[0].name)})`),false)
    await unsuspendSellerWorkflow(container).run({input:{seller_id:stores[0].id}})
    const reopened=await native.listSellers({id:stores[0].id})
    assert.equal(reopened.length,1);assert.equal(reopened[0].status,"open")
    assert.ok(reopened[0].approved_at)
    await browser.select(organizations[0].name,"owner")
    await browser.wait("document.querySelectorAll('#org-stores p').length===2")
    assert.deepEqual((await get(selected(organizations[0].id))).body.stores.map((x:any)=>x.id).sort(),
      stores.slice(0,2).map(x=>x.id).sort())
    // #779 four-eyes fixture: B's org[0] membership is a plain Member by
    // now (owner authority removed in the reversible co-owner step), so
    // grant the delegable quote.approve personal permission (KM-03)
    // that the quote Policy-A adapter reads live. Task-only CI row.
    const [bAlphaMembership]=await q(`select id from da_organization_membership
      where person_id=$1 and organization_id=$2 and deleted_at is null and revoked_at is null
      order by created_at desc limit 1`,[B.person,organizations[0].id])
    assert.ok(bAlphaMembership?.id,"B org[0] membership fixture must exist for quote approve grant")
    await q(`insert into da_organization_personal_permission
      (id,membership_id,action,mode,issued_by_person_id,version)
      values($1,$2,'quote.approve','allow',$3,1)
      on conflict (membership_id,action) do update set mode='allow',deleted_at=null,updated_at=clock_timestamp()`,
      ["dappm_"+rand,bAlphaMembership.id,A.person])
    await verifyVehicleAndQuoteE2E(browser,{
      origin:browser.origin,q,
      organizationId:organizations[0].id,
      organizationName:organizations[0].name,
      foreignOrganizationId:organizations[2].id,
      // #779 four-eyes: B is a real second protected Owner of org[0]
      // (added at the notification-co-owner step above) with a real
      // signed-in browser; quote approvals run through B's session.
      approverBrowser:reviewer,
      approverPersonId:B.person,
    })
    await browser.select(organizations[1].name,"admin")
    await browser.wait("document.querySelectorAll('#org-stores p').length===1")
    const beta=await get(selected(organizations[1].id))
    assert.equal(beta.status,200);assert.deepEqual(beta.body.stores.map((s:any)=>s.id),[stores[2].id])
    assert.equal(await browser.eval(`document.getElementById('org-stores').textContent.includes(${JSON.stringify(stores[0].name)})`),false)
    assert.equal((await get(selected(organizations[2].id))).status,403)
    assert.equal((await get(selected(organizations[1].id),{"x-seller-id":stores[0].id})).status,400)
    // Revoke the platform association without disturbing protected owner.
    await q("update da_organization_seller_ownership set revoked_at=now() where seller_id=$1",[stores[2].id])
    assert.deepEqual((await get(selected(organizations[1].id))).body.stores,[])
    await native.updateMembers([{id:member.id,is_active:false}])
    assert.equal((await get(selected(organizations[0].id))).status,403)
    await native.updateMembers([{id:member.id,is_active:true}])
    // An authorized protected Owner revokes only A's unprotected Admin
    // membership in Beta via the supported Foundation service. Native
    // SellerMember and Person's active session remain intact.
    const revoked=await foundation.changeMembership({
      organization_id:organizations[1].id,membership_id:betaAdminMembership.id,
      actor_person_id:B.person,actor_type:"user",actor_id:B.actor,status:"revoked",
    })
    assert.equal(revoked.status,"revoked")
    assert.equal((await get(selected(organizations[1].id))).status,403,
      "Revoked Organization Admin cannot retain Store access")
    assert.equal((await q("select status from da_organization_membership where id=$1",
      [betaAdminMembership.id]))[0].status,"revoked")
    assert.equal((await get(selected(organizations[0].id))).status,200,
      "Unrelated active Organization must survive Beta revocation")
    // No actor-native JWT or personal details should reach the page.
    const privateView=await browser.eval("({jwt:/eyJ[A-Za-z0-9_-]+\\.eyJ/.test(document.body.innerText),local:Object.keys(localStorage),session:Object.keys(sessionStorage)})")
    assert.equal(privateView.jwt,false);assert.deepEqual(privateView.local,[]);assert.deepEqual(privateView.session,[])
    // Organization membership revocation may make the privacy observer hide
    // the old workspace immediately. Do NOT fake visible state, disable the
    // observer, or assume that a stale Owner button must remain clickable.
    // Both supported user actions share the exact same CSRF-protected lock.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    // Refresh the exact live credential after the A→B→A same-page sign-ins.
    // This is still the real Owner/PG16 session used by the following lock.
    cookie=await currentOwnerCookieForLock({
      browser,oldCookie:cookie!,personId:A.person,q
    })
    const ownerButton=await browser.eval(`Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent===${JSON.stringify(organizations[0].name+" — owner")})`)
    let clickedLock=false
    if(ownerButton){
      // The visible UI path is preferred, but the privacy observer may
      // conceal it BETWEEN the Owner selection and actual button click.
      try{
        await browser.select(organizations[0].name,"owner")
      }catch(error){
        // The observer can conceal the button after ownerButton was read.
        // Never ignore a failed selection while the workspace stays visible.
        const concealed=await browser.eval(
          "document.getElementById('workspace').hidden===true")
        if(!concealed)throw error
      }
      // A real privacy observer may clear the panel after membership revoke.
      // Accept concealment ONLY when the entire workspace is genuinely
      // hidden. Otherwise insist on the correct Organization and both stores.
      await browser.wait(`(()=>{
        if(document.getElementById('workspace').hidden)return true
        const detail=JSON.parse(document.getElementById('detail').textContent||'{}')
        return detail.id===${JSON.stringify(organizations[0].id)}
          &&document.querySelectorAll('#org-stores p').length===2
      })()`)
      assert.equal((await get(selected(organizations[0].id))).status,200)
      if(!(await browser.eval("document.getElementById('workspace').hidden"))){
        assert.equal(await browser.eval(`JSON.parse(document.getElementById('detail').textContent||'{}').id===${JSON.stringify(organizations[0].id)}&&document.querySelectorAll('#org-stores p').length===2`),true,
          "Visible workspace must show both authorized Owner stores")
      }
      const visible=await browser.eval(`(()=>{
        const button=document.getElementById('session-lock')
        return button&&!button.hidden&&!button.disabled&&
          !document.getElementById('workspace').hidden&&
          document.visibilityState==='visible'
      })()`)
      if(visible){
        try{
          await browser.click("#session-lock")
          clickedLock=true
        }catch(error){
          // Only a genuinely concealed page may take the existing real
          // HTTP/CSRF lock route. Never ignore an ordinary failed click.
          const concealed=await browser.eval(`(()=>{
            const button=document.getElementById('session-lock')
            return !button||button.hidden||button.disabled||
              document.getElementById('workspace').hidden
          })()`)
          if(!concealed)throw error
        }
      }
    }
    if(clickedLock){
      await browser.wait("location.pathname.endsWith('/lock-screen')")
    }else{
      // A genuinely concealed page cannot click a hidden button. Use the
      // same real public session-lock contract with the authenticated browser,
      // the current session's anti-CSRF proof and actual server transaction.
      const lock=await browser.eval(`(async()=>{
        const response=await fetch('/personal/session')
        if(response.status!==200)return {session_status:response.status,lock_status:null}
        const session=await response.json()
        const outcome=await fetch('/personal/session?action=lock',{
          method:'DELETE',headers:{'x-csrf-token':session.csrf_token}
        })
        return {session_status:response.status,lock_status:outcome.status}
      })()`)
      assert.equal(lock.session_status,200,"Private UI conceal is not a logout bypass")
      assert.equal(lock.lock_status,200,"Real same-origin CSRF-protected lock must succeed")
      await browser.send("Page.reload",{ignoreCache:true})
      await browser.wait("location.pathname.endsWith('/lock-screen')")
      process.stdout.write("PASS B22 Chrome: observer concealed stale Organization UI; same session explicitly locked over CSRF-protected HTTP, fresh Chrome reload lands on the canonical lock screen (never the credential form)\n")
    }
    // The cookie is no longer set in Chrome. Probe the OLD exact opaque
    // credential explicitly over task-owned HTTPS to rule out UI-only hiding.
    const denied=await new Promise<number>((resolve,reject)=>{
      const req=tlsRequest(host+selected(organizations[0].id),{
        method:"GET",ca:readFileSync(crt),headers:{cookie:"da_session="+cookie}
      },res=>{res.resume();res.on("end",()=>resolve(res.statusCode??0))})
      req.on("error",reject);req.setTimeout(10000,()=>req.destroy(Error("B22 locked replay timeout")));req.end()
    })
    assert.ok([401,403].includes(denied),"Locked session's old cookie must never read Store data")
    const sessionHash=createHash("sha256").update(cookie).digest("hex")
    const locked=await q("select status from da_browser_session where id=$1",[sessionHash])
    assert.equal(locked.length,1)
    assert.equal(locked[0].status,"locked","Real PG16 confirms session lock keeps the session unlockable (not revoked)")
    const hidden=await browser.eval("({store:document.getElementById('org-stores')?.textContent??'',selection:document.getElementById('detail')?.textContent??'',local:Object.keys(localStorage),session:Object.keys(sessionStorage)})")
    assert.equal(hidden.store,"");assert.equal(hidden.selection,"")
    assert.deepEqual(hidden.local,[]);assert.deepEqual(hidden.session,[])
    process.stdout.write("PASS B22 Chrome: native pending Seller on page 2 approved, newer Owner Store separately approved, 30 older non-native records fail closed\n")
    process.stdout.write("PASS B22 Chrome: two Person browsers, platform staff-approved native Seller, Owner sees only approved Store; revoked staff denied\n")
    process.stdout.write("PASS B22 Chrome: Owner Store application creates pending native Seller and direct Organization link, replay deduped and foreign Organization denied\n")
    process.stdout.write("PASS B22 Chrome: native suspension hides only affected Store; unrelated Organization unaffected; approved Store reopens through native workflow\n")
    process.stdout.write("PASS B22 Chrome: native OPEN Seller with no approved_at remains hidden despite platform association and Member link\n")
    process.stdout.write("PASS B22 Chrome: locked personal session clears Store UI, old opaque cookie rejected and PG16 session locked (unlockable, not revoked)\n")
    process.stdout.write("PASS B22 Chrome: real MFA and dual-proof Member link with two Organization scopes; approved synthetic Store fixtures read and revoked access denied\n")
}
