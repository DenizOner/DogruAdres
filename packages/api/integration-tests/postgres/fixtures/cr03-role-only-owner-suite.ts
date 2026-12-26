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

export async function runCr03RoleOnlyOwnerSuite(input: Record<string, any>): Promise<any> {
  const {
    browser, q, until, foundation, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate, reviewer,
      container, get, largeMemberOrg, verifyNativeOrganizationReadPolicy, verifyOwnerAuditTimelinePolicy, verifyOwnerMembershipManagePolicy,
  } = input
    // CR-03: An active role-only "owner" without protected_owner cannot
    // change permissions or Store policy. Only task-owned PG16 rows are
    // temporarily changed; the real protected Alpha Owner stays active.
    const preRole=await q("select role,protected_owner,status from da_organization_membership where id=$1",[alphaMember.id])
    assert.equal(preRole.length,1)
    assert.equal(preRole[0].role,"member")
    assert.equal(preRole[0].protected_owner,false)
    assert.equal(preRole[0].status,"active")
    // Real pending invitation through the installed Medusa/DoğruAdres
    // transaction-aware service. This avoids direct SQL fabrication and
    // never sends an external SMTP message from the test.
    const pendingInvite=await foundation.createOrganizationInvitation({
      organization_id:organizations[0].id,
      actor_person_id:A.person,actor_type:"user",actor_id:A.actor,
      email:"b22-pending-revoke-"+rand+"@example.invalid",role:"member"
    })
    assert.match(pendingInvite.id,/^dainv_[A-Za-z0-9_-]+$/)
    const pendingBefore=await q(`select id,status,revoked_at,expires_at
      from da_organization_invitation
      where id=$1 and organization_id=$2`,
      [pendingInvite.id,organizations[0].id])
    assert.equal(pendingBefore.length,1,"Native invitation must persist")
    assert.equal(pendingBefore[0].status,"pending")
    assert.equal(pendingBefore[0].revoked_at,null)
    assert.ok(new Date(pendingBefore[0].expires_at).getTime()>Date.now(),
      "The target must be a REAL nonexpired pending invitation")
    await q("update da_organization_membership set role='owner',protected_owner=false,updated_at=clock_timestamp() where id=$1",[alphaMember.id])
    try{
      const roleOnly=await q("select role,protected_owner,status from da_organization_membership where id=$1",[alphaMember.id])
      assert.equal(roleOnly.length,1)
      assert.equal(roleOnly[0].role,"owner")
      assert.equal(roleOnly[0].protected_owner,false)
      assert.equal(roleOnly[0].status,"active")
      const realOwner=await q("select role,protected_owner,status from da_organization_membership where id=$1",[memberships[0].id])
      assert.equal(realOwner.length,1)
      assert.equal(realOwner[0].role,"owner")
      assert.equal(realOwner[0].protected_owner,true)
      const snapshot=async()=> (await q(
        "select (select count(*)::int from da_organization_buyer_permission where organization_id=$1) buyer,"+
        "(select count(*)::int from da_store_product_permission where organization_id=$1) products,"+
        "(select count(*)::int from da_store_buyer_organization_block where owner_organization_id=$1) blocks,"+
        "(select count(*)::int from da_audit_event where organization_id=$1) audits,"+
        "(select count(*)::int from da_audit_outbox x join da_audit_event e on e.id=x.source_audit_event_id where e.organization_id=$1) outboxes",
        [organizations[0].id]))[0]
      const before=await snapshot()
      const beforeManager=await q(`select
        (select count(*)::int from da_organization_invitation where organization_id=$1) invitations,
        (select count(*)::int from da_organization_membership where organization_id=$1) memberships,
        (select status from da_organization_membership where id=$2) as target_status`,
        [organizations[0].id,alphaMember.id])
      assert.equal(beforeManager.length,1)
      const beforeInvitations=await q(`select id,status,revoked_at
        from da_organization_invitation where organization_id=$1 order by id`,
        [organizations[0].id])
      // Fixed, real pending target; never replace it with a missing ID.
      const invitationTarget=pendingInvite.id
      assert.ok(beforeInvitations.some((x:any)=>x.id===invitationTarget &&
        x.status==="pending" && x.revoked_at===null),
        "The exact existing pending invitation must be targeted")
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      const token=await reviewer.token()
      assert.match(token??"",/^[A-Za-z0-9_-]{43}$/)
      const script="(async()=>{"+
        "const session=await (await fetch('/personal/session')).json();"+
        "const send=async(path,value)=>{const r=await fetch(path,{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
        "body:JSON.stringify(value)});return r.status};"+
        "const org="+JSON.stringify(organizations[0].id)+";"+
        "const member="+JSON.stringify(alphaMember.id)+";"+
        "const seller="+JSON.stringify(ownerStoreId)+";"+
        "return {buyerList:(await fetch('/organization/buyer-permissions?organization_id='+org)).status,"+
        "productList:(await fetch('/organization/store-product-permissions?organization_id='+org)).status,"+
        "buyerGrant:await send('/organization/buyer-permissions',{action:'grant',organization_id:org,membership_id:member}),"+
        "buyerRevoke:await send('/organization/buyer-permissions',{action:'revoke',organization_id:org,membership_id:member}),"+
        "productGrant:await send('/organization/store-product-permissions',{action:'grant',organization_id:org,seller_id:seller,membership_id:member}),"+
        "productRevoke:await send('/organization/store-product-permissions',{action:'revoke',organization_id:org,seller_id:seller,membership_id:member})"+
        "}})()"
      // Same active but deliberately UNPROTECTED Owner fixture: no native
      // role-only reader or management endpoint may accept its title.
      // Use only this disposable PG16 database, existing authenticated Chrome,
      // and the current server CSRF. Never echo invitation/session secrets.
      const managerDenied=await reviewer.eval(`(async()=>{
        const org=${JSON.stringify(organizations[0].id)}
        const membership=${JSON.stringify(alphaMember.id)}
        const invitation=${JSON.stringify(invitationTarget)}
        const session=await(await fetch('/personal/session')).json()
        const post=async(path,value)=>{
          const response=await fetch(path,{method:'POST',
            headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
            body:JSON.stringify(value)})
          return response.status
        }
        return {
          memberships:(await fetch('/organization/memberships?organization='+org)).status,
          invitations:(await fetch('/organization/invitations?organization='+org)).status,
          audit:(await fetch('/organization/audit-timeline?organization='+org)).status,
          stores:(await fetch('/organization/stores?organization='+org)).status,
          createInvite:await post('/organization/invitations',{action:'create',
            organization_id:org,email:'unprotected-owner@example.invalid',role:'member'}),
          revokeMember:await post('/organization/memberships',{action:'revoke',
            organization_id:org,membership_id:membership}),
          changeRole:await post('/organization/memberships',{action:'role',
            organization_id:org,membership_id:membership,role:'member'}),
          revokeInvite:await post('/organization/invitations',{action:'revoke',
            organization_id:org,invitation_id:invitation})
        }
      })()`)
      for(const [name,status] of Object.entries(managerDenied))
        assert.equal(status,403,"Role-only Owner management/private read denied: "+name)
      assert.deepEqual(await snapshot(),before,
        "Unprotected Owner must not append any domain or audit/outbox writes")
      const afterManager=await q(`select
        (select count(*)::int from da_organization_invitation where organization_id=$1) invitations,
        (select count(*)::int from da_organization_membership where organization_id=$1) memberships,
        (select status from da_organization_membership where id=$2) as target_status`,
        [organizations[0].id,alphaMember.id])
      assert.deepEqual(afterManager,beforeManager,
        "Denied role-only Owner cannot change invitations or membership status")
      // An invitation can be revoked in-place without changing row count.
      // Compare each invitation's status/revocation timestamp as well.
      const afterInvitations=await q(`select id,status,revoked_at
        from da_organization_invitation where organization_id=$1 order by id`,
        [organizations[0].id])
      assert.deepEqual(afterInvitations,beforeInvitations,
        "Role-only Owner must not revoke an invitation or change its state")
      assert.deepEqual(await q(`select id,status,revoked_at,expires_at
        from da_organization_invitation where id=$1 and organization_id=$2`,
        [invitationTarget,organizations[0].id]),pendingBefore,
        "Denied revoke must leave the exact real pending invitation unchanged")
      assert.deepEqual(await snapshot(),before,
        "Denied role-change/invitation-revoke cannot write domain audit/outbox")
      process.stdout.write("PASS B22 protected Owner mutation negatives: role-only Owner HTTP 403 on membership role-change and invitation revoke; membership/invitation states and canonical audit/outbox unchanged\n")
      const denied=await reviewer.eval(script)
      for(const [name,status] of Object.entries(denied))
        assert.equal(status,403,"Role-only Owner denied: "+name)
      // Service-level denial is checked directly: a native Seller edge must
      // not accidentally mask a missing Foundation authorization check.
      for(const action of ["grant","revoke"] as const){
        assert.equal(await foundation.personalChangeBuyerPermission(token,{
          action,organization_id:organizations[0].id,membership_id:alphaMember.id}),null)
        assert.equal(await foundation.personalChangeStoreProductPermission(token,{
          action,organization_id:organizations[0].id,seller_id:ownerStoreId,
          membership_id:alphaMember.id}),null)
      }
      for(const action of ["block","unblock"] as const)
        assert.equal(await foundation.personalChangeStoreBuyerBlock(token,{
          action,organization_id:organizations[0].id,seller_id:ownerStoreId,
          buyer_organization_id:organizations[1].id}),null)
      assert.deepEqual(await snapshot(),before,
        "Role-only Owner must not persist permissions, block policy, audit or outboxes")
      process.stdout.write("PASS B22 protected Owner management: active role-only Owner 403 membership/invitation/audit/Store reads, invitation create and membership revoke; no invitations, membership or audit/outbox writes\n")
      process.stdout.write("PASS B22 CR-03 real Chrome/HTTP/PG16: active unprotected Owner 403 for grants and listings; service denies block and revoke, zero audit/outbox writes\n")
    }finally{
      await q("update da_organization_membership set role='member',protected_owner=false,updated_at=clock_timestamp() where id=$1",[alphaMember.id])
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
    }

    // Narrow only the trusted Owner invitation action while retaining the
    // same real pending invitation for restored-policy positive acceptance.
    const policyInvitations=await q(`select id,status,revoked_at,expires_at
      from da_organization_invitation where organization_id=$1 order by id`,
      [organizations[0].id])
    const policyAudits=await q(`select id from da_audit_event
      where organization_id=$1 order by id`,[organizations[0].id])
    const policyOutboxes=await q(`select x.id from da_audit_outbox x
      join da_audit_event e on e.id=x.source_audit_event_id
      where e.organization_id=$1 order by x.id`,[organizations[0].id])
    const oldInvitationActions=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase,products.edit"
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const ownerInvitationList=await browser.eval(`(async()=>{
        return (await fetch('/organization/invitations?organization='+${JSON.stringify(organizations[0].id)})).status;
      })()`)
      assert.equal(ownerInvitationList,200,
        "Legacy settings cannot remove protected Owner invitation access")
      assert.deepEqual(await q(`select id,status,revoked_at,expires_at
        from da_organization_invitation where organization_id=$1 order by id`,
        [organizations[0].id]),policyInvitations,"Denied invitation must not change any state")
      assert.deepEqual(await q(`select id from da_audit_event
        where organization_id=$1 order by id`,[organizations[0].id]),
        policyAudits,"Denied invitation must not append audit")
      assert.deepEqual(await q(`select x.id from da_audit_outbox x
        join da_audit_event e on e.id=x.source_audit_event_id
        where e.organization_id=$1 order by x.id`,[organizations[0].id]),
        policyOutboxes,"Denied invitation must not append outbox")
    }finally{
      if(oldInvitationActions===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=oldInvitationActions
    }
    const policyRestored=await browser.eval(`(async()=>{
      return (await fetch('/organization/invitations?organization='+${JSON.stringify(organizations[0].id)})).status
    })()`)
    assert.equal(policyRestored,200,"Restored policy permits Owner invitation read")
    // Positive authorization for the *same* pending invitation. The real
    // protected Alpha Owner now revokes it through browser HTTPS/CSRF and
    // the existing Medusa workflow. No test-only SQL mutation of the invite.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    const authorizedRevoke=await browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/invitations',{
        method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          action:"revoke",organization_id:organizations[0].id,
          invitation_id:pendingInvite.id
        })})
      })
      if(response.status!==200)return {status:response.status}
      const data=await response.json()
      return {status:response.status,id:data.invitation?.id,
        state:data.invitation?.status,revoked:!!data.invitation?.revoked_at}
    })()`)
    assert.deepEqual(authorizedRevoke,{
      status:200,id:pendingInvite.id,state:"revoked",revoked:true
    },"Protected Owner must revoke the same real pending invitation via HTTPS")
    const revokedInvite=await q(`select id,status,revoked_at
      from da_organization_invitation where id=$1 and organization_id=$2`,
      [pendingInvite.id,organizations[0].id])
    assert.equal(revokedInvite.length,1)
    assert.equal(revokedInvite[0].status,"revoked")
    assert.ok(revokedInvite[0].revoked_at)
    const revokeEvents=await q(`select e.action,e.actor_person_id,e.organization_id,
      e.target_id,x.id outbox_id from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.target_id=$2
        and e.action='organization.invitation_revoked'`,
      [organizations[0].id,pendingInvite.id])
    assert.equal(revokeEvents.length,1,
      "Exactly one canonical invitation revocation audit/outbox is required")
    assert.equal(revokeEvents[0].actor_person_id,A.person)
    assert.equal(revokeEvents[0].organization_id,organizations[0].id)
    assert.equal(revokeEvents[0].target_id,pendingInvite.id)
    process.stdout.write("PASS B22 protected Owner management: real pending invitation HTTP 403 for role-only Owner with no DB/audit mutation; same invitation HTTPS 200 revoked by protected Owner with single audit/outbox\n")
    process.stdout.write("PASS B22 Owner role policy: fixed invitation.manage keeps Owner HTTPS list200; protected Owner revokes with audit/outbox\n")

    // Positive read-back for the SAME scoped endpoints: a genuine protected
    // Alpha Owner and a current ordinary Alpha Admin remain allowed. Use only
    // task-owned memberships; restore temporary Admin role in every outcome.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    const protectedReads=await browser.eval(`(async()=>{
      const org=${JSON.stringify(organizations[0].id)}
      return {
        memberships:(await fetch('/organization/memberships?organization='+org)).status,
        invitations:(await fetch('/organization/invitations?organization='+org)).status
      }
    })()`)
    assert.deepEqual(protectedReads,{memberships:200,invitations:200},
      "Real protected Alpha Owner keeps approved membership/invitation read access")
    const listPolicyMembershipBefore=await q(`select id,role,status,protected_owner,revoked_at
      from da_organization_membership where organization_id=$1 order by id`,[organizations[0].id])
    const listPolicyInvitationsBefore=await q(`select id,status,revoked_at from da_organization_invitation
      where organization_id=$1 order by id`,[organizations[0].id])
    const listPolicyAuditBefore=await q(`select id from da_audit_event
      where organization_id=$1 order by id`,[organizations[0].id])
    const listPolicyOutboxBefore=await q(`select x.id from da_audit_outbox x
      join da_audit_event e on e.id=x.source_audit_event_id
      where e.organization_id=$1 order by x.id`,[organizations[0].id])
    const previousListPolicy=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    await q("update da_organization_membership set role='admin',protected_owner=false,updated_at=clock_timestamp() where id=$1",[alphaMember.id])
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase,products.edit,invitation.manage,membership.manage"
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
      const protectedList=await browser.eval(`(async()=>{
        const response=await fetch('/organization/memberships?organization='+${JSON.stringify(organizations[0].id)})
        const body=await response.json()
        return {status:response.status,privateRows:Object.hasOwn(body,'memberships')}
      })()`)
      assert.deepEqual(protectedList,{status:200,privateRows:true},
        "Protected Owner membership list is fixed despite the legacy setting")
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      const adminReads=await reviewer.eval(`(async()=>{
        const org=${JSON.stringify(organizations[0].id)}
        const session=await(await fetch('/personal/session')).json()
        const post=async(path,payload)=>{
          const r=await fetch(path,{method:'POST',
            headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
            body:JSON.stringify(payload)})
          return r.status
        }
        const memberships=await fetch('/organization/memberships?organization='+org)
        const invitations=await fetch('/organization/invitations?organization='+org)
        return {
          memberships:memberships.status,
          memberRows:Object.hasOwn(await memberships.json(),'memberships'),
          invitations:invitations.status,
          invitationRows:Object.hasOwn(await invitations.json(),'invitations'),
          roleChange:await post('/organization/memberships',{
            action:'role',organization_id:org,membership_id:${JSON.stringify(alphaMember.id)},role:'member'}),
          inviteCreate:await post('/organization/invitations',{
            action:'create',organization_id:org,email:'admin-role-only@example.invalid',role:'member'})
        }
      })()`)
      assert.deepEqual(adminReads,{
        memberships:403,memberRows:false,invitations:403,invitationRows:false,
        roleChange:403,inviteCreate:403,
      },"Role-only Admin must not read private records or change members/invitations")
    }finally{
      if(previousListPolicy===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=previousListPolicy
      await q("update da_organization_membership set role='member',protected_owner=false,updated_at=clock_timestamp() where id=$1",[alphaMember.id])
      await browser.send("Page.bringToFront")
      await browser.wait("document.visibilityState==='visible'")
    }
    process.stdout.write("PASS B22 explicit permission: protected Owner reads 200; role-only Admin private reads, role edit and invitation create 403; no PG16 writes\n")

    const listPolicyRestored=await browser.eval(`(async()=>{
      return (await fetch('/organization/memberships?organization='+${JSON.stringify(organizations[0].id)})).status
    })()`)
    assert.equal(listPolicyRestored,200,"Owner membership.list returns after role policy restoration")
    assert.deepEqual(await q(`select id,status,revoked_at from da_organization_invitation
      where organization_id=$1 order by id`,[organizations[0].id]),
      listPolicyInvitationsBefore,"Admin denial cannot create or revoke invitations")
    assert.deepEqual(await q(`select id,role,status,protected_owner,revoked_at
      from da_organization_membership where organization_id=$1 order by id`,
      [organizations[0].id]),listPolicyMembershipBefore,
      "Denied membership read cannot change membership state")
    assert.deepEqual(await q(`select id from da_audit_event
      where organization_id=$1 order by id`,[organizations[0].id]),
      listPolicyAuditBefore,"Denied read cannot append audit")
    assert.deepEqual(await q(`select x.id from da_audit_outbox x
      join da_audit_event e on e.id=x.source_audit_event_id
      where e.organization_id=$1 order by x.id`,[organizations[0].id]),
      listPolicyOutboxBefore,"Denied read cannot append outbox")
    process.stdout.write("PASS B22 Owner role policy: fixed membership.list keeps Owner HTTPS GET200; Admin403; PG16 data unchanged\n")

    // B is now a genuinely protected Gamma Owner for appeal notifications.
    // Use the already-existing independent large Member Organization, where
    // B has no membership, for the unchanged foreign read-denial condition.
    await verifyNativeOrganizationReadPolicy({
      container,ownerActor:A.actor,memberActor:B.actor,memberPersonId:B.person,
      alphaOrg:organizations[0].id,betaOrg:organizations[1].id,
      foreignOrg:largeMemberOrg.id,browser,q,
    })
    await verifyOwnerAuditTimelinePolicy({
      organizationId:organizations[0].id,adminMembershipId:alphaMember.id,
      browser,reviewer,q,
    })
    await verifyOwnerMembershipManagePolicy({
      organizationId:organizations[0].id,targetMembershipId:alphaMember.id,
      ownerPersonId:A.person,ownerActorId:A.actor,browser,foundation,q,
    })
    // Protected Owner writes a draft for their approved Store without grant.
    const ownerDraftAccess=await get('/organization/product-drafts?organization_id='+organizations[0].id)
    assert.equal(ownerDraftAccess.status,200)
    assert.ok(ownerDraftAccess.body.stores.some((row:any)=>row.id===ownerStoreId))
    assert.equal((await q("select count(*)::int n from da_store_product_permission where person_id=$1 and organization_id=$2 and seller_id=$3",[A.person,organizations[0].id,ownerStoreId]))[0].n,0)
    const priorProductOwnerActions=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase"
      const deniedRead=await get('/organization/product-drafts?organization_id='+organizations[0].id)
      assert.equal(deniedRead.status,200)
      assert.ok(deniedRead.body.stores.some((row:any)=>row.id===ownerStoreId),
        "Immutable protected Owner products.edit keeps its approved Store visible")
    }finally{
      if(priorProductOwnerActions===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=priorProductOwnerActions
    }
    const restoredOwnerDraft=await get('/organization/product-drafts?organization_id='+organizations[0].id)
    assert.equal(restoredOwnerDraft.status,200)
    assert.ok(restoredOwnerDraft.body.stores.some((row:any)=>row.id===ownerStoreId))
    process.stdout.write("PASS B22 Owner role policy: fixed products.edit keeps approved Store visible via HTTP with legacy setting; no product intent write\n")
    // The role-policy change is server-side. Reopen the current real personal
    // document so its authorized Organization/Store read refreshes the hidden
    // draft panel; a server GET alone cannot update the already rendered DOM.
    await browser.send("Page.reload",{ignoreCache:true})
    await browser.wait("!document.getElementById('product-draft-panel').hidden")
    const draftTitle="B22 browser product draft "+rand
    await browser.input("#product-draft-form input[name=title]",draftTitle)
    await browser.eval(`document.querySelector('#product-draft-form select[name=seller_id]').value=${JSON.stringify(ownerStoreId)}`)
    await browser.click("#product-draft-form button[type=submit]")
    await until(async()=>{
      const result=await q("select id,status from product where title=$1",[draftTitle])
      return result.length===1&&result[0].status==="draft"
    },19000,"B22 actual personal draft native PG16 persistence")
    await browser.wait("document.getElementById('product-draft-status').textContent.includes('Ürün taslağı kaydedildi')")
    const [written]=await q("select id,status,metadata from product where title=$1",[draftTitle])
    assert.match(written.id,/^prod_[A-Za-z0-9_-]+$/)
    assert.equal(written.status,"draft")
    const requestId=written.metadata?.dogruadres_draft_request_id
    assert.match(requestId,/^dapd_[0-9a-f]{32}$/)
    assert.deepEqual((await q("select seller_id from product_seller where product_id=$1",[written.id]))
      .map((row:any)=>row.seller_id),[ownerStoreId])
    const [intent]=await q(`select status,person_id,organization_id,seller_id,product_id,
      completion_audit_event_id from da_product_draft_request where id=$1`,[requestId])
    assert.equal(intent.status,"created")
    assert.equal(intent.person_id,A.person)
    assert.equal(intent.organization_id,organizations[0].id)
    assert.equal(intent.seller_id,ownerStoreId)
    assert.equal(intent.product_id,written.id)
    const audit=await q(`select e.id from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.id=$1 and e.action='organization.product_draft_created'
        and e.actor_person_id=$2 and e.organization_id=$3 and e.target_id=$4
        and e.new_values->>'request_id'=$5 and e.new_values->>'product_id'=$6`,
      [intent.completion_audit_event_id,A.person,organizations[0].id,ownerStoreId,requestId,written.id])
    assert.equal(audit.length,1,"Real product draft and canonical outbox must correspond")
    const productRequest={request_id:requestId,organization_id:organizations[0].id,
      seller_id:ownerStoreId,title:draftTitle}
    const draftPost=async(payload:Record<string,string>)=>browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json();
      const response=await fetch('/organization/product-drafts',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify(payload)})
      });return {status:response.status,body:await response.json()}
    })()`)
    const replayProduct=await draftPost(productRequest)
    assert.equal(replayProduct.status,200)
    assert.equal(replayProduct.body.product_id,written.id)
    const receiptProduct=await get('/organization/product-drafts?organization_id='+
      encodeURIComponent(organizations[0].id)+'&seller_id='+
      encodeURIComponent(ownerStoreId)+'&request_id='+encodeURIComponent(requestId))
    assert.equal(receiptProduct.status,200)
    assert.equal(receiptProduct.body.status,"created")
    assert.equal(receiptProduct.body.product_id,written.id)
    // Real CI PG16 "native committed, Foundation outcome lost" fixture:
    // reserve once, run the *actual Mercur* workflow with deterministic ID,
    // intentionally omit the Foundation completion, then recover through
    // the authenticated browser without a second native create.
    const recoveryKey="dapd_"+randomBytes(16).toString("hex")
    const recoveryId="prod_"+recoveryKey.slice(5)
    const recoveryTitle="B22 interrupted native draft "+rand
    const fingerprint=createHash("sha256").update(JSON.stringify([
      organizations[0].id,ownerStoreId,recoveryTitle
    ])).digest("hex")
    await q(`insert into da_product_draft_request
      (id,person_id,organization_id,seller_id,request_fingerprint)
      values ($1,$2,$3,$4,$5)`,[recoveryKey,A.person,organizations[0].id,ownerStoreId,fingerprint])
    const {result:recoveredNative}=await createProductsWorkflow(container).run({
      input:{products:[{
        id:recoveryId,title:recoveryTitle,status:"draft",seller_ids:[ownerStoreId],
        metadata:{dogruadres_draft_request_id:recoveryKey}
      }],created_by:ownerStoreId}
    })
    assert.equal(recoveredNative.length,1)
    assert.equal(recoveredNative[0].id,recoveryId,"Installed Mercur must preserve caller ID")
    const recoveryBefore=await get('/organization/product-drafts?organization_id='+
      encodeURIComponent(organizations[0].id)+'&seller_id='+
      encodeURIComponent(ownerStoreId)+'&request_id='+encodeURIComponent(recoveryKey))
    assert.equal(recoveryBefore.status,200)
    assert.equal(recoveryBefore.body.status,"review_required",
      "Native draft alone must not fabricate Foundation completion")
    const reconcile=async(payload:Record<string,string>)=>browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const r=await fetch('/organization/product-drafts',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify(payload)})
      });return {status:r.status,body:await r.json()}
    })()`)
    const reconcilePayload={...productRequest,request_id:recoveryKey,
      title:recoveryTitle,action:"reconcile"}
    const recoveredOnce=await reconcile(reconcilePayload)
    assert.equal(recoveredOnce.status,200)
    assert.deepEqual(recoveredOnce.body,{status:"created",product_id:recoveryId})
    const recoveredAgain=await reconcile(reconcilePayload)
    assert.equal(recoveredAgain.status,200)
    assert.deepEqual(recoveredAgain.body,{status:"created",product_id:recoveryId})
    const [recoveredLedger]=await q(`select status,product_id,completion_audit_event_id
      from da_product_draft_request where id=$1`,[recoveryKey])
    assert.equal(recoveredLedger.status,"created")
    assert.equal(recoveredLedger.product_id,recoveryId)
    const nativeCount=await q(`select count(*)::int n from product
      where id=$1 and title=$2 and metadata->>'dogruadres_draft_request_id'=$3`,
      [recoveryId,recoveryTitle,recoveryKey])
    assert.equal(nativeCount[0].n,1,"Reconcile must not create another product")
    assert.deepEqual((await q("select seller_id from product_seller where product_id=$1",[recoveryId]))
      .map((x:any)=>x.seller_id),[ownerStoreId])
    const proofCount=await q(`select count(*)::int n from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.id=$1 and e.action='organization.product_draft_created'
        and e.new_values->>'request_id'=$2 and e.new_values->>'product_id'=$3`,
      [recoveredLedger.completion_audit_event_id,recoveryKey,recoveryId])
    assert.equal(proofCount[0].n,1,"Reconciled outcome needs canonical audit/outbox")
    // A reserved request with no native product must NOT be turned into a
    // false success or trigger a product create on a reconcile-only request.
    const absentKey="dapd_"+randomBytes(16).toString("hex")
    await q(`insert into da_product_draft_request
      (id,person_id,organization_id,seller_id,request_fingerprint)
      values($1,$2,$3,$4,$5)`,[absentKey,A.person,organizations[0].id,ownerStoreId,
      createHash("sha256").update(JSON.stringify([organizations[0].id,ownerStoreId,recoveryTitle])).digest("hex")])
    const absent=await reconcile({...reconcilePayload,request_id:absentKey})
    assert.equal(absent.status,200)
    assert.equal(absent.body.status,"review_required")
    assert.equal((await q("select status from da_product_draft_request where id=$1",[absentKey]))[0].status,"reserved")
    assert.equal((await q("select count(*)::int n from product where id=$1",
      ["prod_"+absentKey.slice(5)]))[0].n,0)
    process.stdout.write("PASS B22 native reconciliation confirmed: real Mercur draft already committed, Foundation reserved, authenticated Chrome repair with canonical audit/outbox and zero duplicate products; absent native record stays reserved\n")
    assert.equal((await draftPost({...productRequest,title:draftTitle+" changed"})).status,403)
    assert.equal((await draftPost({...productRequest,organization_id:organizations[1].id})).status,403)
    assert.equal((await q("select count(*)::int n from product where title=$1",[draftTitle]))[0].n,1)
    assert.equal((await q("select count(*)::int n from da_product_draft_request where id=$1",[requestId]))[0].n,1)
    // A different Alpha Member, even a Beta Owner/platform reviewer, cannot
    // use A's intent or product without the independent products.edit grant.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    const memberCannotWrite=await reviewer.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json();
      const response=await fetch('/organization/product-drafts',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({...productRequest,request_id:"dapd_"+randomBytes(16).toString("hex")})})
      });return response.status
    })()`)
    assert.equal(memberCannotWrite,403)
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    assert.equal((await q("select count(*)::int n from da_store_product_permission where person_id=$1 and organization_id=$2 and seller_id=$3 and revoked_at is null",[A.person,organizations[0].id,ownerStoreId]))[0].n,0)
    assert.equal((await draftPost(productRequest)).status,200,
      "Protected Owner's completed draft remains available without an explicit grant")
    assert.equal((await get('/organization/product-drafts?organization_id='+
      encodeURIComponent(organizations[0].id)+'&seller_id='+
      encodeURIComponent(ownerStoreId)+'&request_id='+encodeURIComponent(requestId))).status,200)
    assert.equal((await q("select count(*)::int n from product where title=$1",[draftTitle]))[0].n,1)
    process.stdout.write("PASS B22 Chrome: protected Owner native draft without self grant, PG16 product_seller/audit/outbox, exact replay no duplicate, conflicting key/foreign Member denied\n")

}
