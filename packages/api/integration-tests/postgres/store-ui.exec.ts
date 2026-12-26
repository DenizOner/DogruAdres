/**
 * ARCHITECTURE POLICY (IMMUTABLE CONVENTIONS FOR store-ui.exec.ts):
 *
 * 1. Orchestration only: this file sets up the isolated PG16 + Chrome + TLS
 *    runtime and invokes cohesive suite modules. Do NOT add new inline test
 *    journeys directly inside store-ui.exec.ts.
 * 2. Modular fixtures: every new test journey or regression check MUST live in
 *    its own file under ./fixtures/<domain>-suite.ts exporting an async
 *    run<Name>Suite(input) function.
 * 3. Explicit state boundaries: pass required fixtures in via input and return
 *    only state genuinely consumed by downstream suites. Avoid implicit closure
 *    coupling across q1, q2, q3, and q4 shards.
 * 4. Shard awareness: keep suites compatible with CHROME_CORE_SHARD (all | q1 | q2 | q3 | q4).
 * 5. Size guard: keep individual fixture suites focused and readable (~200-1000 lines).
 */
﻿/**
 * M0 B22 — Real Chrome + native Medusa Auth MFA + real secondary Member
 * dual proof through /personal/links + same-origin Organization Store GET.
 * The Organization/Store approval rows are SYNTHETIC FIXTURES in a single
 * random task-only CI database; they are NOT a real platform approval service.
 * No protected writes, credentials or real documents are stored in evidence.
 */
import assert from "node:assert/strict"
import {randomBytes,createHash,randomInt,randomUUID} from "node:crypto"
import {createServer as tlsServer,request as tlsRequest} from "node:https"
import {createServer as plainServer} from "node:http"
import {dirname} from "node:path"
import {createRequire} from "node:module"
import {ApiLoader,expressLoader} from "@medusajs/framework/http"
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync,cpSync,copyFileSync,symlinkSync,existsSync,openSync,closeSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {spawn,spawnSync} from "node:child_process"
import {Client} from "@medusajs/framework/pg"
import {createPersonalHttpApp} from "../../src/scripts/personal-http-runtime"
import {ingressConfig} from "../../src/infrastructure/config/ingress-config"
import {requireOrganizationAccess} from "../../src/infrastructure/http/authorization"
import {completeCartWithSplitOrdersWorkflow,approveSellerWorkflow,suspendSellerWorkflow,unsuspendSellerWorkflow,createProductsWorkflow,createOffersWorkflow,createSellerCustomerGroupsWorkflow,createSellerPriceListsWorkflow,linkSellerRegionsWorkflow} from "@mercurjs/core/workflows"
import {createShippingProfilesWorkflow,addToCartWorkflow,createApiKeysWorkflow,linkSalesChannelsToApiKeyWorkflow,createRegionsWorkflow,updateRegionsWorkflow,createPaymentCollectionForCartWorkflow,createPaymentSessionsWorkflow,capturePaymentWorkflow} from "@medusajs/medusa/core-flows"
import {B06Chrome} from "./mfa-enrollment-ui-browser"
import {notificationSettingsJourney,verifyCustomerUnlinkRace} from "./personal-journeys.accept"
import {verifyVehicleAndQuoteE2E} from "./vehicle-quote-e2e.accept"
import {verifyB22MultiOrgStaleStoreResponse} from "./multiorg-stale-store-response.accept"
import { resolveChromeCoreShard } from "./fixtures/chrome-core-shard"
import { runCartConcurrencySuite } from "./fixtures/cart-concurrency-suite"
import { runBuyerRevokeRaceSuite } from "./fixtures/buyer-revoke-race-suite"
import { runAlphaBuyerRevokeSuite } from "./fixtures/alpha-buyer-revoke-suite"
import { runAdminRoleGuardSuite } from "./fixtures/admin-role-guard-suite"
import { runProductGrantSuite } from "./fixtures/product-grant-suite"
import { runLegacyAdminGrantSuite } from "./fixtures/legacy-admin-grant-suite"
import { runOwnerPermissionPolicySuite } from "./fixtures/owner-permission-policy-suite"
import { runQ1PersonMobileAndStoreDraftSuite } from "./fixtures/q1-person-mobile-and-store-draft-suite"
import { runQ1StaffProvisionAndPausedStoreSuite } from "./fixtures/q1-staff-provision-and-paused-store-suite"
import { runQ1MemberDraftAccessAndPaginationSuite } from "./fixtures/q1-member-draft-access-and-pagination-suite"
import { runQ2BuyerPurchaseRegionsAndPricelistSuite } from "./fixtures/q2-buyer-purchase-regions-and-pricelist-suite"
import { runQ2CrossOrgCommercialAndRecoverySuite } from "./fixtures/q2-cross-org-commercial-and-recovery-suite"
import { runCr03RoleOnlyOwnerSuite } from "./fixtures/cr03-role-only-owner-suite"
import { runStoreMemberConnectionAndOwnerRemovalSuite } from "./fixtures/store-member-connection-and-owner-removal-suite"
import { runMfaRecoveryAndPolicyRacesSuite } from "./fixtures/mfa-recovery-and-policy-races-suite"
import { runApplicantDraftAndTaxCertificateSuite } from "./fixtures/applicant-draft-and-tax-certificate-suite"
import { runStoreNameTransferSuite } from "./fixtures/store-name-transfer-suite"
import { runStoreNameRaceSuite } from "./fixtures/store-name-race-suite"
import {createB22CompletedSourceOrderFixture} from "./store-name-transfer.accept"
import { runScheduledSellerWindowSuite } from "./fixtures/scheduled-seller-window-suite"
import {verifyRepeatedApprovedStoreRenameHistory} from "./repeated-rename-history.accept"
import {prepareRenameBeforeStoreReactivation,verifyReactivationClaimFreezesRenames} from "./reactivation-rename-claim.accept"
import { runPlatformClosingAppealSuite } from "./fixtures/platform-closing-appeal-suite"
import { runSellerDay31ApprovalSuite } from "./fixtures/seller-day31-approval-suite"
import { runBuyerOrderHistorySuite } from "./fixtures/buyer-order-history-suite"
import {
  runAuthorizedForeignHistoricalOrderCheck,
  runForeignHistoricalOrderCheck,
} from "./fixtures/foreign-order-history-suite"
import {verifyB22NativeOwnerMailRetry} from "./native-owner-mail-retry.accept"
import { runCoownerClosingNoticeSuite } from "./fixtures/coowner-closing-notice-suite"
import type {SmtpResponsePrivacyGuard} from "./smtp-response-privacy-guard.mjs" with { "resolution-mode": "import" }
import {assertWcag22AxeInChrome} from "./wcag22-axe-chrome"
import {getFreePort,until as waitForLoopback,killProcess} from "./native-verification-browser"
import {otp,until} from "./managed-chrome-browser"
import {projectFoundationAuditEvent} from "../../src/modules/dogruadres-audit-index/envelope"
import {platformApprovedSellerIds} from "../../src/modules/dogruadres-access/commerce/stores/ownership/legal-store-ownership"
import {IdentityAccessDenied} from "../../src/modules/dogruadres-access/sessions/identity-session"
import taxCertificateInventory, {inspectTaxCertificateSnapshot} from "../../src/scripts/tax-certificate-inventory"





/** Run the existing native Chrome/HTTPS/PG16 closing journey with a legacy
 * audited Store Origin, then restore the isolated test-only original source.
 * Keep fixture setup outside the intentionally huge B22 acceptance function
 * so the full API TypeScript control-flow check remains enforceable.
 */

import {
  withLegacyPlatformClosingOrigin,
  currentOwnerCookieForLock,
  verifyStoreApplicationInitialReadRetry,
  verifyStoreDraftPhonePersonLockRace,
  verifyStoreDraftClosingPersonLockRace,
  verifyOwnerSubmittedMemberDraft,
  verifyTwoOwnersStoreDraftApplicationLockOrder,
  verifyStoreDraftSubmissionNegativePaths,
  verifyReasonedStoreRejectionDuringPause,
  verifyConcurrentCrossOrganizationStoreNames,
  verifyInvisibleStoreNameRejection
} from "./store-draft-lifecycle.accept"

import {
  verifyOwnerClosingBrowser,
  verifyOwnerTemporaryPauseBrowser
} from "./store-closing-lifecycle.accept"

import {
  verifyPanelCspModes,
  verifyAdminSmtp,
  verifyMembershipNonDisclosure,
  verifyOwnerMembershipManagePolicy,
  verifyOwnerAuditTimelinePolicy,
  verifyNativeOrganizationReadPolicy
} from "./store-security-policies.accept"

import {
  verifyOwnerRenameTargetRefresh,
  verifyOwnerStoreRenameRequest,
  verifyConcurrentOwnerStoreRenameRequests,
  verifyPlatformStoreRenameApproval,
  preparePreviouslyRenamedStoreForTransfer,
  verifySuspendedStoreRenameBeforeReopen,
  verifyStaffReopensSuspendedStore,
  verifyOwnerWithdrawPendingStoreRename,
  verifyRealNextStorefrontRenameUrls
} from "./store-rename-lifecycle.accept"

import {
  verifyB22ConcurrentOwnerOrganizationStores,
  runB22NativeRedisCartCrashRecovery,
  restoreStorePriceGroupOwnerBrowser
} from "./store-commerce-multiorg.accept"

import { runB22ProbeSections } from "./store-ui-exec-probe"


async function finalizeVerifiedRegistrationFixture(
  q: (sql: string, params?: unknown[]) => Promise<any[]>,
  browser: B06Chrome,
  input: { first_name: string; last_name: string; email: string; mobile_phone: string; password: string; idPrefix: string },
) {
  // This fixture helper is used only after the public registration route has
  // created a task-owned pending AuthIdentity/Customer. Keep the synthetic
  // proof scoped to that exact emailpass identity; never mark another
  // identity's email-verification row as confirmed.
  const authRows = await q(
    "select auth_identity_id from provider_identity where entity_id=$1 and provider='emailpass' and deleted_at is null",
    [input.email],
  )
  assert.equal(authRows.length, 1, "Synthetic verification fixture requires one exact native emailpass identity")
  const identityId = authRows[0].auth_identity_id
  const updated = await q(
    "update auth_verification set verified_at=coalesce(verified_at,now()) "+
    "where auth_identity_id=$1 and entity_id=$2 and entity_type='email' and deleted_at is null returning id",
    [identityId, input.email],
  )
  if (updated.length === 0) {
    await q(
      "insert into auth_verification (id, auth_identity_id, entity_id, entity_type, code_provider, verified_at, requested_at, created_at, updated_at) "+
      "values ($1, $2, $3, 'email', 'token', now(), now(), now(), now())",
      [input.idPrefix + randomBytes(8).toString("hex"), identityId, input.email],
    )
  }
  const confirmedProofs = await q(
    "select id,verified_at from auth_verification "+
    "where auth_identity_id=$1 and entity_id=$2 and entity_type='email' and deleted_at is null",
    [identityId, input.email],
  )
  assert.equal(confirmedProofs.length, 1, "Fixture must leave exactly one active native email proof")
  assert.ok(confirmedProofs[0].verified_at, "Fixture must confirm only the task-owned native email proof")

  // The B22 Core Chrome job deliberately has no SMTP transport. The separate
  // KM-09 registration job covers real TLS SMTP delivery and native HTTP
  // token confirmation. Here we resume the same public route only after
  // establishing this narrowly scoped disposable-database proof fixture.
  const status = await browser.callFunction(
    "async function(payload){const value=JSON.parse(payload);const r=await fetch('/personal/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});return r.status}",
    JSON.stringify({
      first_name: input.first_name,
      last_name: input.last_name,
      email: input.email,
      mobile_phone: input.mobile_phone,
      password: input.password,
    }),
  )
  assert.equal(status, 201, "Confirmed task-owned email proof must resume and create exactly one canonical Person")
  return status
}


async function completePendingB22CustomerSignupFixture(
  q: (sql: string, params?: unknown[]) => Promise<any[]>,
  browser: B06Chrome,
  input: {
    email: string;
    first_name: string;
    last_name: string;
    mobile_phone: string;
    password: string;
    beforePeople: number;
  },
) {
  // The first public registration request must leave a native Customer
  // pending mailbox verification and must not create canonical Person access.
  const signupRequest = browser.http.filter(r => r.path === "/personal/register").slice(-1)[0]
  assert.ok(signupRequest?.requestId, "Chrome must record the first native registration response")
  assert.equal(signupRequest.status, 201, "First registration must create only a pending native Customer")
  const signupResponseRaw = await browser.send("Network.getResponseBody", { requestId: signupRequest.requestId })
  assert.deepEqual(JSON.parse(signupResponseRaw.body), {
    registered: true, next_step: "email_verification",
  }, "Unverified registration must explicitly request native email confirmation")

  const identityRows = await q(
    "select auth_identity_id from provider_identity where entity_id=$1 and provider='emailpass' and deleted_at is null",
    [input.email],
  )
  assert.equal(identityRows.length, 1, "Pending signup must own exactly one native emailpass identity")
  const identityId = identityRows[0].auth_identity_id
  const pendingProofs = await q(
    "select id,verified_at from auth_verification " +
    "where auth_identity_id=$1 and entity_id=$2 and entity_type='email' and deleted_at is null",
    [identityId, input.email],
  )
  assert.equal(pendingProofs.length, 1, "Native pending signup must persist exactly one email proof")
  assert.equal(pendingProofs[0].verified_at, null, "The first registration must remain unverified")
  assert.equal(Number((await q(
    "select count(*)::int n from public.customer where email=$1", [input.email],
  ))[0].n), 1, "Only the native authentication Customer may exist before mailbox verification")
  assert.equal(Number((await q("select count(*)::int n from da_person"))[0].n), input.beforePeople,
    "Unverified native registration must not create a canonical Person")
  assert.equal(Number((await q(
    "select count(*)::int n from da_login_binding where auth_identity_id=$1", [identityId],
  ))[0].n), 0, "Unverified native registration must not create a Person login binding")
  assert.equal(Number((await q(
    "select count(*)::int n from da_verified_actor_binding where auth_identity_id=$1", [identityId],
  ))[0].n), 0, "Unverified native registration must not create a verified actor binding")

  // The B22 Core Chrome job deliberately has no SMTP transport. The separate
  // KM-09 registration job covers real TLS SMTP delivery and native HTTP token
  // confirmation. This fixture resumes the same endpoint only after creating
  // a proof row scoped to the exact disposable emailpass identity.
  await finalizeVerifiedRegistrationFixture(q, browser, {
    first_name: input.first_name,
    last_name: input.last_name,
    email: input.email,
    mobile_phone: input.mobile_phone,
    password: input.password,
    idPrefix: "authver_b22signup_",
  })
}

export default async function({container}:any){
  const u=new URL(process.env.DATABASE_URL??"postgres://invalid/invalid")
  const preparing=process.env.B22_UI_PREPARE==="true"
  const isB22Auto=process.env.GITHUB_EVENT_NAME==="pull_request"&&process.env.B22_UI_AUTO_SCOPE==="b22-ui"
  const isB22Dispatch=process.env.GITHUB_EVENT_NAME==="workflow_dispatch"&&process.env.B22_UI_DISPATCH_SCOPE==="b22-ui"
  assert.ok(process.env.GITHUB_ACTIONS==="true"&&process.env.CI==="true"&&
    (isB22Auto||isB22Dispatch)&&
    process.env.PG_MFA_TEST_SCOPE==="b22-ui"&&
    process.env.PG_MFA_TEST_SENTINEL==="mfa-pg16-disposable-ci-v1"&&
    process.env.PG_MFA_NATIVE_TEST_DATABASE===u.pathname.slice(1)&&
    u.protocol==="postgres:"&&u.hostname==="127.0.0.1"&&u.port==="5432"&&
    u.username==="mfa_test"&&u.password==="ci-disposable-only-not-a-real-secret"&&
    /^\/mfa_cli_ci_[0-9a-f]{16}$/.test(u.pathname)&&
    (preparing?process.env.DOGRUADRES_MFA_RUNTIME_ENABLED==="false":
      ["DOGRUADRES_IDENTITY_ENABLED","DOGRUADRES_MFA_RUNTIME_ENABLED",
       "DOGRUADRES_MFA_SETTINGS_ENABLED","DOGRUADRES_MFA_ENROLLMENT_ENABLED"]
      .every(k=>process.env[k]==="true")),"REFUSED: B22 browser scope only disposable native CI")

  const probeResult=await runB22ProbeSections(container,u,preparing)
  if(probeResult.action==="exit")process.exit(probeResult.code)
  if(probeResult.action==="return")return

  const pg=new Client({connectionString:u.toString()});await pg.connect()
  const q=async(sql:string,args:unknown[]=[]) => (await pg.query(sql,args)).rows
  let smtpGuard:SmtpResponsePrivacyGuard|undefined
  let app:Awaited<ReturnType<typeof createPersonalHttpApp>>|undefined
  let server:ReturnType<typeof tlsServer>|undefined
  let privateServer:ReturnType<typeof plainServer>|undefined
  const previousPrivateOrigin=process.env.DOGRUADRES_PRIVATE_API
  const previousTlsCert=process.env.DOGRUADRES_TLS_CERT
  const previousTlsKey=process.env.DOGRUADRES_TLS_KEY
  const previousListenerPort=process.env.DOGRUADRES_FRONTDOOR_PORT
  const browsers:B06Chrome[]=[]
  const temp=mkdtempSync(join(tmpdir(),"b22-task-ca-"))
  const taxDir=join(temp,"private-tax-certificates")
  mkdirSync(taxDir,{recursive:true,mode:0o700})
  const previousTaxDir=process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
  process.env.DOGRUADRES_TAX_CERTIFICATE_DIR=taxDir
  let originalB22Error:unknown
  try{
    assert.equal((await q("select current_database() db"))[0].db,u.pathname.slice(1))
    assert.equal((await q("select mfa_activated from da_session_policy where id='current'"))[0].mfa_activated,!preparing)
    const chromeCoreShard=resolveChromeCoreShard(process.env.CHROME_CORE_SHARD)
    const rand=randomBytes(8).toString("hex"),auth=container.resolve("auth")
    const users=container.resolve("user"),foundation=container.resolve("dogruadresAccess")
    const native=container.resolve("seller")
    const primary=async(label:"A"|"B")=>{
      const email=process.env["B22_UI_EMAIL_"+label]!,password=process.env["B22_UI_PASSWORD_"+label]!
      assert.match(email,/^b22-[ab]-[0-9a-f]{16}@example.invalid$/)
      assert.ok(password.length>=40)
      const user=await users.createUsers({email})
      const reg=await auth.register("emailpass",{body:{email,password}})
      assert.ok(reg.success&&reg.authIdentity?.id)
      await auth.updateAuthIdentities({id:reg.authIdentity.id,app_metadata:{user_id:user.id}})
      await q(
        "insert into auth_verification (id, auth_identity_id, entity_id, entity_type, code_provider, verified_at, requested_at, created_at, updated_at) "+
        "values ($1, $2, $3, 'email', 'token', now(), now(), now(), now())",
        ["authver_"+randomUUID(),reg.authIdentity.id,email])
      const [person]=await foundation.createPeople([{}])
      await foundation.createActorMappings([{actor_type:"user",actor_id:user.id,
        person_id:person.id,created_by_actor_type:"user",created_by_actor_id:user.id}])
      // Primary synthetic enrollment fixture from existing Foundation B06;
      // NOT a shortcut for the secondary Member ownership proof.
      await q("insert into da_login_binding(auth_identity_id,person_id,actor_type,actor_id,verified_at) values($1,$2,'user',$3,now())",
        [reg.authIdentity.id,person.id,user.id])
      return {email,password,person:person.id,actor:user.id}
    }
    if(preparing){
      for(const table of ["public.user","auth_identity","da_person","da_actor_mapping","da_login_binding","auth_mfa_factor"])
        assert.equal((await q("select count(*)::int n from "+table))[0].n,0,"R1 clean fixture "+table)
      await primary("A");await primary("B")
      for(const table of ["public.user","auth_identity","da_person","da_actor_mapping","da_login_binding"])
        assert.equal((await q("select count(*)::int n from "+table))[0].n,2,"R1 prepared "+table)
      assert.equal((await q("select count(*)::int n from auth_mfa_factor"))[0].n,0)
      process.stdout.write("PASS B22 test fixture: two native primary identities prepared for existing signed R1 preflight\n")
      return
    }
    const readActor=async(label:"A"|"B")=>{
      const email=process.env["B22_UI_EMAIL_"+label]!,password=process.env["B22_UI_PASSWORD_"+label]!
      const result=await q(`select u.id actor,b.person_id person from public.user u
        join da_login_binding b on b.actor_id=u.id and b.actor_type='user'
        where u.email=$1 and b.verified_at is not null and b.revoked_at is null`,[email])
      assert.equal(result.length,1)
      return {email,password,person:result[0].person as string,actor:result[0].actor as string}
    }
    const A=await readActor("A"),B=await readActor("B")
    const organizations=await foundation.createOrganizations([
      {name:"B22 Alpha "+rand,status:"active"},{name:"B22 Beta "+rand,status:"active"},
      {name:"B22 Foreign "+rand,status:"active"},
    ])
    const memberships=await foundation.createMemberships([
      {organization_id:organizations[0].id,person_id:A.person,role:"owner",status:"active",protected_owner:true},
      {organization_id:organizations[1].id,person_id:B.person,role:"owner",status:"active",protected_owner:true},
      {organization_id:organizations[1].id,person_id:A.person,role:"admin",status:"active",protected_owner:false},
      {organization_id:organizations[2].id,person_id:B.person,role:"owner",status:"active",protected_owner:true},
    ])
    // A single canonical Person may independently own two seller legal
    // Organizations. Gamma is a separate seller Organization, not a new
    // Person, a second login or a fabricated Seller ownership association.
    const [sellerGamma]=await foundation.createOrganizations([{
      name:"B22 Gamma Seller "+rand,status:"active"
    }])
    const [gammaOwnerMembership]=await foundation.createMemberships([{
      organization_id:sellerGamma.id,person_id:A.person,role:"owner",
      status:"active",protected_owner:true
    }])
    assert.match(gammaOwnerMembership.id,/^[A-Za-z0-9_-]+$/)
    const betaAdminMembership=memberships[2]
    const memberEmail="b22-secondary-"+rand+"@example.invalid"
    const [member]=await native.createMembers([{email:memberEmail,is_active:true}])
    const memberPassword=randomBytes(32).toString("base64url")
    const reg=await auth.register("emailpass",{body:{email:memberEmail,password:memberPassword}})
    assert.ok(reg.success&&reg.authIdentity?.id)
    await auth.updateAuthIdentities({id:reg.authIdentity.id,app_metadata:{member_id:member.id}})
    const secondaryMfa=await auth.startAuthMfa({auth_identity_id:reg.authIdentity.id,
      provider:"totp",issuer:"B22 isolated verified Member"})
    const secondaryEnrolledCounter=Math.floor(Date.now()/30000)
    await auth.verifyAuthMfa({id:secondaryMfa.mfa.id,auth_identity_id:reg.authIdentity.id,
      code:otp(secondaryMfa.secret)})
    // A second native Member is an isolated B22 fixture. It conveys no
    // DoğruAdres Person or Seller authority until B proves the secondary
    // identity with the existing personal dual-MFA account-linking UI.
    const bMemberEmail="b22-member-b-"+rand+"@example.invalid"
    const [bNativeMember]=await native.createMembers([{email:bMemberEmail,is_active:true}])
    const bMemberPassword=randomBytes(32).toString("base64url")
    const bRegistration=await auth.register("emailpass",{
      body:{email:bMemberEmail,password:bMemberPassword}
    })
    assert.ok(bRegistration.success&&bRegistration.authIdentity?.id)
    await auth.updateAuthIdentities({id:bRegistration.authIdentity.id,
      app_metadata:{member_id:bNativeMember.id}})
    const bMemberMfa=await auth.startAuthMfa({
      auth_identity_id:bRegistration.authIdentity.id,
      provider:"totp",issuer:"B22 isolated verified Member B"
    })
    const bMemberEnrollCounter=Math.floor(Date.now()/30000)
    await auth.verifyAuthMfa({id:bMemberMfa.mfa.id,
      auth_identity_id:bRegistration.authIdentity.id,code:otp(bMemberMfa.secret)})
    // Medusa's installed Customer Module creates this task-only native actor.
    // This Customer is NOT itself a legal Organization or purchase grant.
    const customerEmail="b22-customer-"+rand+"@example.invalid"
    const customerService=container.resolve("customer")
    const [nativeCustomer]=await customerService.createCustomers([{
      email:customerEmail
    }])
    assert.match(nativeCustomer.id,/^cus_[A-Za-z0-9_-]+$/)
    // Task-only native Medusa Cart fixtures. No line item, payment or order.
    const cartService=container.resolve("cart")
    const customerCart=await cartService.createCarts({
      currency_code:"eur",customer_id:nativeCustomer.id
    })
    assert.match(customerCart.id,/^cart_[A-Za-z0-9_-]+$/)
    const [foreignNativeCustomer]=await customerService.createCustomers([{
      email:"b22-foreign-cart-"+rand+"@example.invalid"
    }])
    const foreignCart=await cartService.createCarts({
      currency_code:"eur",customer_id:foreignNativeCustomer.id
    })
    assert.match(foreignCart.id,/^cart_[A-Za-z0-9_-]+$/)

    const customerPassword=randomBytes(32).toString("base64url")
    const customerReg=await auth.register("emailpass",{
      body:{email:customerEmail,password:customerPassword}
    })
    assert.ok(customerReg.success&&customerReg.authIdentity?.id)
    await auth.updateAuthIdentities({
      id:customerReg.authIdentity.id,
      app_metadata:{customer_id:nativeCustomer.id}
    })
    const customerMfa=await auth.startAuthMfa({
      auth_identity_id:customerReg.authIdentity.id,
      provider:"totp",issuer:"B22 isolated verified Customer"
    })
    const customerEnrollCounter=Math.floor(Date.now()/30000)
    await auth.verifyAuthMfa({
      id:customerMfa.mfa.id,
      auth_identity_id:customerReg.authIdentity.id,
      code:otp(customerMfa.secret)
    })
    const stores: Array<{id:string;name:string}>=[]
    for(let n=0;n<3;n++){
      // Mercur's own Store workflow is authoritative for its native approval.
      // Never forge status=open or approved_at with a direct service write.
      const [store]=await native.createSellers([{name:"B22 Store "+(n+1)+" "+rand,
        email:"b22-store-"+n+"-"+rand+"@example.invalid",currency_code:"eur"}])
      const before=await native.listSellers({id:store.id})
      assert.equal(before.length,1);assert.equal(before[0].status,"pending_approval")
      assert.equal(before[0].approved_at,null)
      await approveSellerWorkflow(container).run({input:{seller_id:store.id}})
      const after=await native.listSellers({id:store.id})
      assert.equal(after.length,1);assert.equal(after[0].status,"open")
      assert.ok(after[0].approved_at,"Mercur native approval timestamp required")
      await native.createSellerMembers([{seller_id:store.id,member_id:member.id,is_owner:true}])
      stores.push(store)
    }
    // Deliberately inconsistent TEST-ONLY Seller: status OPEN was written
    // without Mercur approveSellerWorkflow, so approved_at remains absent.
    // Even a platform association + verified Member must never expose it.
    const [unapprovedStore]=await native.createSellers([{name:"B22 approval-negative "+rand,
      email:"b22-unapproved-"+rand+"@example.invalid",currency_code:"eur",status:"open"}])
    const unapprovedNative=await native.listSellers({id:unapprovedStore.id})
    assert.equal(unapprovedNative.length,1)
    assert.equal(unapprovedNative[0].status,"open")
    assert.equal(unapprovedNative[0].approved_at,null)
    await native.createSellerMembers([{seller_id:unapprovedStore.id,member_id:member.id,is_owner:true}])

    const crt=join(temp,"ca.pem"),key=join(temp,"key.pem")
    const certificate=spawnSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes",
      "-keyout",key,"-out",crt,"-days","1","-subj","/CN=B22 task CA",
      "-addext","subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-addext","basicConstraints=critical,CA:TRUE"],{stdio:"ignore",timeout:20000})
    assert.equal(certificate.status,0,"Task-only CA generation")
    // B22 now also validates the server-only native Member context. Use
    // the already-supported real Mercur loader from B20's runtime, and an
    // ephemeral HTTP listener bound strictly to loopback. No external API,
    // no mock route or browser-visible native credential is introduced.
    const mercurApi=join(dirname(require.resolve("@mercurjs/core")),"api")
    app=await createPersonalHttpApp(container,[mercurApi])
    privateServer=plainServer(app.app)
    await new Promise<void>((resolve,reject)=>{
      privateServer!.once("error",reject)
      privateServer!.listen(0,"127.0.0.1",resolve)
    })
    const nativePort=(privateServer.address() as {port:number}).port
    process.env.DOGRUADRES_PRIVATE_API="http://127.0.0.1:"+nativePort
    if(process.env.B22_ADMIN_SMTP==="true"){
      const guardModule="./smtp-response-privacy-guard.mts"
      const {SmtpResponsePrivacyGuard}=await import("./smtp-response-privacy-guard.mjs").catch(()=>import(guardModule))
      smtpGuard=new SmtpResponsePrivacyGuard(process.env.B22_SMTP_CANARY??"")
    }
    server=tlsServer({cert:readFileSync(crt),key:readFileSync(key),minVersion:"TLSv1.2"},
      (req,res)=>{smtpGuard?.observe(req,res);app!.app(req,res)})
    await new Promise<void>((resolve,reject)=>{server!.once("error",reject);server!.listen(0,"127.0.0.1",resolve)})
    const host="https://127.0.0.1:"+(server.address() as any).port
    process.env.DOGRUADRES_PUBLIC_ORIGIN=host
    process.env.DOGRUADRES_TLS_CERT=crt
    process.env.DOGRUADRES_TLS_KEY=key
    process.env.DOGRUADRES_FRONTDOOR_PORT=(server.address() as {port:number}).port.toString()
    const topology=ingressConfig(process.env)
    assert.equal(topology.privateOrigin,process.env.DOGRUADRES_PRIVATE_API)
    assert.equal(topology.publicOrigin,host)
    const browser=new B06Chrome(host,"A");browsers.push(browser)
    // Real GitHub runner at 30s: Chrome process alive but CDP still unavailable.
    // Allow one bounded 45s startup for this disposable first browser only.
    // Do not retry/disable TLS, MFA, authorization or browser proof on failure.
    await browser.start(crt,45000)
    // Reuse the existing trusted HTTPS/real Chrome login, no separate scan job.
    await assertWcag22AxeInChrome(browser,"#login","anonymous-login")
    await browser.login(A.email,A.password,A.person)
    if(process.env.B22_ADMIN_SMTP==="true"){
      const other=new B06Chrome(host,"B");browsers.push(other)
      await other.start(crt);await other.login(B.email,B.password,B.person)
      await verifyAdminSmtp(browser,other,container,A.person,B.person,q,smtpGuard!)
      return
    }
    const q1q2Ctx: Record<string, any> = {
      browser, q, until, foundation, container, organizations, A, B, rand, native, primary,
      crt, host, browsers, assertWcag22AxeInChrome, otp, reg, member, u,
      memberEmail, memberPassword, secondaryMfa, secondaryEnrolledCounter,
      betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
      certificate,
    }
    Object.assign(q1q2Ctx, await runQ1PersonMobileAndStoreDraftSuite(q1q2Ctx))
    Object.assign(q1q2Ctx, await runQ1StaffProvisionAndPausedStoreSuite(q1q2Ctx))
    Object.assign(q1q2Ctx, await runQ1MemberDraftAccessAndPaginationSuite(q1q2Ctx))
    Object.assign(q1q2Ctx, await runQ2BuyerPurchaseRegionsAndPricelistSuite(q1q2Ctx))
    const {
      ownerStoreId, scopedCatalog, reviewer, alphaMember, products, binding, cookie,
      gammaSellerId, zeroOrderGroupId, region,
      catalogUrl, cartStoreIds, offerRows, readNativeCart, buyerCart, get,
      secondOwnerStoreId, attributed, b22Profile, b22PublishableKey, betaScopeUrl,
      claimCart, cmd, customerContext, hookProbeCart, hookProbeOffer, redisEnv,
      redisKey, variant,
      concurrentCart, betaSellerBlock, buyerGrant, applicationName, applicationId,
      groupInput, groupChange, companyRight, choice, candidate,
    } = q1q2Ctx

    // B22 follow is a Buyer Organization-owned relationship (not a Person
    // wishlist, native Customer permission, group price or checkout grant).
    const followSeller=ownerStoreId,followBuyer=organizations[0].id
    assert.ok(scopedCatalog.body.stores.some((s:any)=>s.id===followSeller),
      "The followed native Store must be visible in the authorized catalogue")
    const followRowsBefore=await q(
      "select version from da_buyer_store_follow where buyer_organization_id=$1 and seller_id=$2",
      [followBuyer,followSeller])
    assert.deepEqual(followRowsBefore,[],"Fixture starts without an automatic follow")
    const followSelector="#buyer-catalog-items button[data-follow-seller-id='"+followSeller+"']"
    await browser.wait("Array.from(document.querySelectorAll('#buyer-catalog-items button'))"+
      ".some(b=>b.dataset.followSellerId==="+JSON.stringify(followSeller)+
      " && !b.disabled && b.textContent.includes('takip et'))")
    const foreignFollowGet=await reviewer.eval("(async()=>{"+
      "const r=await fetch('/organization/store-follows?organization_id="+
      encodeURIComponent(followBuyer)+"&seller_id="+encodeURIComponent(followSeller)+"');"+
      "return {status:r.status,body:await r.json()};})()")
    assert.equal(foreignFollowGet.status,403,"Another Person cannot inspect a foreign Buyer follow")
    const wrongCsrfFollow=await browser.eval("(async()=>{"+
      "const r=await fetch('/organization/store-follows',{method:'POST',"+
      "headers:{'content-type':'application/json'},"+
      "body:JSON.stringify({action:'follow',organization_id:"+JSON.stringify(followBuyer)+
      ",seller_id:"+JSON.stringify(followSeller)+",expected_version:0})});return r.status;})()")
    assert.equal(wrongCsrfFollow,403)
    await browser.click(followSelector)
    await browser.wait("Array.from(document.querySelectorAll('#buyer-catalog-items button'))"+
      ".some(b=>b.dataset.followSellerId==="+JSON.stringify(followSeller)+
      " && !b.disabled && b.textContent.includes('takipten çık'))")
    const followedRows=await q("select version,revoked_at,source_audit_event_id "+
      "from da_buyer_store_follow where buyer_organization_id=$1 and seller_id=$2",
      [followBuyer,followSeller])
    assert.equal(followedRows.length,1)
    assert.equal(followedRows[0].version,1)
    assert.equal(followedRows[0].revoked_at,null)
    const replayFollow=await browser.eval("(async()=>{"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-follows',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({action:'follow',organization_id:"+JSON.stringify(followBuyer)+
      ",seller_id:"+JSON.stringify(followSeller)+",expected_version:0})});return r.status;})()")
    assert.equal(replayFollow,409,"A stale follow cannot create a second audit or record")
    const foreignMutation=await reviewer.eval("(async()=>{"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-follows',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({action:'unfollow',organization_id:"+JSON.stringify(followBuyer)+
      ",seller_id:"+JSON.stringify(followSeller)+",expected_version:1})});return r.status;})()")
    assert.equal(foreignMutation,403)
    await browser.click(followSelector)
    await browser.wait("Array.from(document.querySelectorAll('#buyer-catalog-items button'))"+
      ".some(b=>b.dataset.followSellerId==="+JSON.stringify(followSeller)+
      " && !b.disabled && b.textContent.includes('takip et'))")
    const unfollowedRows=await q("select version,revoked_at from da_buyer_store_follow "+
      "where buyer_organization_id=$1 and seller_id=$2",[followBuyer,followSeller])
    assert.equal(unfollowedRows.length,1)
    assert.equal(unfollowedRows[0].version,2)
    assert.ok(unfollowedRows[0].revoked_at,"Unfollow retains the private history row")
    const followAudit=await q("select e.action from da_audit_event e "+
      "join da_audit_outbox o on o.source_audit_event_id=e.id "+
      "where e.organization_id=$1 and e.target_id=$2 and e.resource='buyer-store-follow' "+
      "order by e.occurred_at,e.id",[followBuyer,followSeller])
    assert.deepEqual(new Set(followAudit.map((x:any)=>x.action)),
      new Set(["organization.store_followed","organization.store_unfollowed"]))
    assert.equal(followAudit.length,2,"Follow and unfollow each require one canonical audit")
    assert.deepEqual(await q("select version from da_buyer_store_follow "+
      "where buyer_organization_id=$1 and seller_id=$2",[followBuyer,followSeller]),
      [{version:2}])
    process.stdout.write("PASS B22 Chrome: Buyer Organization Owner follows and unfollows approved Store; foreign/CSRF/replay denied, PG16 v1-v2 and two outboxed audits, no checkout\n")

    // Separate legal Seller Organization is part of the current entitlement,
    // not just the native Seller's open flag. Beta remains an active Buyer.
    // Test-only PG16 suspension/restoration never touches production.
    const betaPrivateCatalog=()=>reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(catalogUrl(organizations[1].id))})
      return {status:r.status,body:await r.json()}
    })()`)
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    const betaCatalogBefore=await betaPrivateCatalog()
    assert.equal(betaCatalogBefore.status,200)
    assert.deepEqual(new Set(betaCatalogBefore.body.stores.map((s:any)=>s.id)),
      new Set(cartStoreIds),"Independent Buyer Beta can see two active legal Store offers")
    // An approved Store may disappear from the Buyer's catalogue while
    // its Buyer Organization follow remains. Use the real protected Beta
    // Owner UI to unfollow without a product or Seller catalog row.
    const betaFollowBuyer=organizations[1].id
    const betaFollowBefore=await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/store-follows?organization_id='+
        ${JSON.stringify(organizations[1].id)}+'&seller_id='+
        ${JSON.stringify(ownerStoreId)})
      return {status:r.status,body:await r.json()}
    })()`)
    assert.equal(betaFollowBefore.status,200)
    assert.deepEqual(betaFollowBefore.body,{
      organization_id:betaFollowBuyer,seller_id:ownerStoreId,following:false,version:0
    })
    const betaFollow=await reviewer.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const r=await fetch('/organization/store-follows',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify({action:'follow',
          organization_id:${JSON.stringify(organizations[1].id)},
          seller_id:${JSON.stringify(ownerStoreId)},expected_version:0})})
      return {status:r.status,body:await r.json()}
    })()`)
    assert.equal(betaFollow.status,200)
    assert.equal(betaFollow.body.following,true)
    assert.equal(betaFollow.body.version,1)
    await q("update da_organization set status='suspended' where id=$1",
      [organizations[0].id])
    try{
      const deniedSuspendedSeller=await betaPrivateCatalog()
      assert.equal(deniedSuspendedSeller.status,200,
        "Suspended Seller must not close another active Buyer's own context")
      assert.equal(deniedSuspendedSeller.body.organization_id,organizations[1].id)
      assert.deepEqual(deniedSuspendedSeller.body.stores,[],
        "Every Store of a suspended seller legal Organization must disappear")
      await reviewer.send("Page.bringToFront")
      await reviewer.eval("window.__b22ReloadMarker=true")
      await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.wait("window.__b22ReloadMarker!==true && document.readyState==='complete' && document.visibilityState==='visible' && !document.getElementById('workspace').hidden")
      await reviewer.click("#buyer-catalog-refresh")
      await reviewer.wait("!document.getElementById('buyer-catalog-panel').hidden&&"+
        "document.getElementById('buyer-catalog-items').children.length===0")
      await reviewer.click("#buyer-follow-refresh")
      await reviewer.wait("!document.getElementById('buyer-follow-panel').hidden&&"+
        "Array.from(document.querySelectorAll('#buyer-follow-items button'))"+
        ".some(b=>b.dataset.unfollowSellerId==="+JSON.stringify(ownerStoreId)+
        "&&!b.disabled)")
      const betaFollowList=await reviewer.eval(`(async()=>{
        const r=await fetch('/organization/store-follows?organization_id='+
          ${JSON.stringify(organizations[1].id)})
        return {status:r.status,body:await r.json()}
      })()`)
      assert.equal(betaFollowList.status,200)
      const nativeFollowSeller=(await native.listSellers({id:ownerStoreId}))[0]
      assert.ok(nativeFollowSeller?.name)
      assert.deepEqual(betaFollowList.body,{
        organization_id:betaFollowBuyer,
        stores:[{seller_id:ownerStoreId,version:1,
          name:nativeFollowSeller.name,handle:nativeFollowSeller.handle}],next_cursor:null
      })
      const followLabel=await reviewer.eval(
        "document.querySelector('#buyer-follow-items button').textContent")
      assert.ok(followLabel.includes(nativeFollowSeller.name),
        "Suspended native Seller name must remain recognizable in authorized Buyer follow list")
      assert.ok(!followLabel.includes(ownerStoreId),
        "Visible unfollow button must not show raw native Seller ID")
      await reviewer.click("#buyer-follow-items button[data-unfollow-seller-id='"+
        ownerStoreId+"']")
      await reviewer.wait("!document.getElementById('buyer-follow-panel').hidden&&"+
        "document.getElementById('buyer-follow-status').textContent.includes('bulunmuyor')")
      assert.deepEqual(await q("select version,revoked_at is not null as revoked "+
        "from da_buyer_store_follow where buyer_organization_id=$1 and seller_id=$2",
        [betaFollowBuyer,ownerStoreId]),[{version:2,revoked:true}],
        "Suspended Seller unfollow retains correct Buyer Organization history")
      const betaFollowAudit=await q(
        "select e.action from da_audit_event e "+
        "join da_audit_outbox o on o.source_audit_event_id=e.id "+
        "where e.organization_id=$1 and e.target_id=$2 and e.resource='buyer-store-follow' "+
        "order by e.occurred_at,e.id",[betaFollowBuyer,ownerStoreId])
      assert.deepEqual(new Set(betaFollowAudit.map((x:any)=>x.action)),
        new Set(["organization.store_followed","organization.store_unfollowed"]))
      assert.equal(betaFollowAudit.length,2)
      process.stdout.write("PASS B22 Chrome: active Beta Owner follows Store then unfollows after Seller Organization suspension removes all catalogue rows; selected Buyer-only list, PG16 v2 and two audits/outboxes, no checkout\n")
    }finally{
      await q("update da_organization set status='active' where id=$1",
        [organizations[0].id])
    }
    const betaRestored=await betaPrivateCatalog()
    assert.equal(betaRestored.status,200)
    assert.deepEqual(new Set(betaRestored.body.stores.map((s:any)=>s.id)),
      new Set(cartStoreIds),"Active legal Seller origin can restore only approved Stores")
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    process.stdout.write("PASS B22 suspended Seller Organization: real PG16 legal Owner status hides both approved Offers from active Buyer Beta; reactivation restores, no buyer bypass\n")
    // Use a task-only sales channel and region for native cart pricing.
    const sales=container.resolve("sales_channel")
    const market=await sales.createSalesChannels({name:"B22 two-Store channel "+rand})
    await cartService.updateCarts(customerCart.id,{
      region_id:region.id,sales_channel_id:market.id
    })
    for(const offer of offerRows){
      await addToCartWorkflow(container).run({input:{
        cart_id:customerCart.id,items:[{
          variant_id:offer.variant_id,offer_id:offer.id,
          quantity:1,requires_shipping:true,metadata:{offer_id:offer.id}
        } as any] // Mercur's installed Offer augmentation is runtime-registered.
        // The downstream Medusa DTO alone lacks this Mercur-specific field.
      }})
    }
    const nativeTwoStore=await cartService.retrieveCart(customerCart.id,{
      relations:["items"]
    })
    assert.equal(nativeTwoStore.items?.length,2)
    assert.equal(nativeTwoStore.customer_id,nativeCustomer.id)
    assert.equal(nativeTwoStore.completed_at,null)
    const query=container.resolve("query")
    const {data:graphTwoStore}=await query.graph({entity:"cart",fields:[
      "id","items.id","items.offer.id","items.offer.seller_id"
    ],filters:{id:customerCart.id}})
    assert.equal(graphTwoStore.length,1)
    assert.equal(graphTwoStore[0].items.length,2)
    assert.deepEqual(
      new Set(graphTwoStore[0].items.map((line:any)=>line.offer?.seller_id)),
      new Set(cartStoreIds)
    )
    assert.deepEqual(
      new Set(graphTwoStore[0].items.map((line:any)=>line.offer?.id)),
      new Set(offerRows.map(o=>o.id))
    )
    const twoStoreScope=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(twoStoreScope.status,200)
    assert.deepEqual(twoStoreScope.body,{
      organization_id:organizations[0].id,status:"seller_scope_mapped",
      seller_count:2,seller_block_verified:true,checkout_ready:false
    })
    assert.equal((await readNativeCart(buyerCart(organizations[1].id,
      customerCart.id)+"&seller_scope=inspect")).status,403)
    // B22 #76: strong Foundation Owner A has the actual platform-approved
    // Store association. B is only Alpha buyer/member and cannot issue Store
    // policy. Native Member/SellerMember alone is not the issuer grant.
    const changeStoreBlock=async(action:"block"|"unblock")=>browser.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json()
      const r=await fetch('/organization/store-buyer-blocks',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify({action,organization_id:organizations[0].id,
          seller_id:ownerStoreId,buyer_organization_id:organizations[0].id})})
      })
      return {status:r.status,body:await r.json()}
    })()`)
    // Native Chrome Owner control, not merely an HTTP request through CDP.
    await browser.send("Page.bringToFront")
    await browser.wait("document.visibilityState==='visible'")
    await browser.send("Page.reload",{ignoreCache:true})
    await browser.wait("!document.getElementById('workspace').hidden")
    await browser.select(organizations[0].name,"owner")
    await browser.wait("!document.getElementById('store-block-panel').hidden")
    await browser.eval(`document.querySelector('#store-block-form select[name=seller_id]').value=${JSON.stringify(ownerStoreId)}`)
    await browser.input('#store-block-form input[name=buyer_organization_id]',
      organizations[0].id)
    await browser.click('#store-block-form button[value="block"]')
    await browser.wait("document.getElementById('store-block-status').textContent.includes('engellendi')")
    assert.ok(browser.http.some((x:any)=>x.path==="/organization/store-buyer-blocks"&&
      x.method==="POST"&&x.status===200),"Owner's visible policy form must POST 200")
    assert.equal((await changeStoreBlock("block")).status,200,
      "Replay must not write another active block")
    const blockedCatalog=await get(catalogUrl(organizations[0].id))
    assert.equal(blockedCatalog.status,200)
    assert.equal(blockedCatalog.body.stores.some((x:any)=>x.id===ownerStoreId),false,
      "Store block must hide its offers from exactly this Buyer Organization")
    assert.equal(blockedCatalog.body.stores.some((x:any)=>x.id===secondOwnerStoreId),true,
      "Another Store must retain its independent Buyer visibility")
    // Admin of the other Organization cannot use the same native member
    // association to manage Alpha's Store, nor can SellerMember alone.
    const wrongOwner=await browser.eval(`(async()=>{
      const token=(await(await fetch('/personal/session')).json()).csrf_token
      const r=await fetch('/organization/store-buyer-blocks',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':token},
        body:JSON.stringify(${JSON.stringify({action:"block",
          organization_id:organizations[1].id,seller_id:ownerStoreId,
          buyer_organization_id:organizations[0].id})})
      });return r.status
    })()`)
    assert.equal(wrongOwner,403)
    const noBlockCsrf=await browser.eval(`(async()=>{
      const r=await fetch('/organization/store-buyer-blocks',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(${JSON.stringify({action:"unblock",
          organization_id:organizations[0].id,seller_id:ownerStoreId,
          buyer_organization_id:organizations[0].id})})
      });return r.status
    })()`)
    assert.equal(noBlockCsrf,403)
    assert.equal((await q(`select count(*)::int n from da_store_buyer_organization_block
      where seller_id=$1 and buyer_organization_id=$2 and revoked_at is null`,
      [ownerStoreId,organizations[0].id]))[0].n,1)
    const blockedScope=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(blockedScope.status,403)
    assert.deepEqual(blockedScope.body,{message:"Access denied"})
    assert.equal(await foundation.authorizeBuyerCheckout(
      customerCart.id,nativeCustomer.id,cartStoreIds
    ),false,"A Store Buyer Organization block committed before L must deny checkout")
    assert.equal((await cartService.retrieveCart(customerCart.id,{
      relations:["items"]
    })).items?.length,2)
    await browser.click('#store-block-form button[value="unblock"]')
    await browser.wait("document.getElementById('store-block-status').textContent.includes('kaldırıldı')")
    assert.equal((await changeStoreBlock("unblock")).status,200,
      "Replay must not erase revocation history")
    assert.equal((await q(`select count(*)::int n from da_store_buyer_organization_block
      where seller_id=$1 and buyer_organization_id=$2 and revoked_at is null`,
      [ownerStoreId,organizations[0].id]))[0].n,0)
    assert.deepEqual((await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")).body,
      twoStoreScope.body)
    const restoredCatalog=await get(catalogUrl(organizations[0].id))
    assert.equal(restoredCatalog.status,200)
    assert.equal(restoredCatalog.body.stores.some((x:any)=>x.id===ownerStoreId),true,
      "Unblock restores only this Store's read access; no checkout activation")
    // Each Store has an independent Buyer Organization policy. B-only block
    // must never be read as an Alpha global organization suspension.
    const changeSecondBlock=async(action:"block"|"unblock")=>browser.eval(`(async()=>{
      const session=await(await fetch('/personal/session')).json()
      const response=await fetch('/organization/store-buyer-blocks',{
        method:'POST',headers:{'content-type':'application/json',
          'x-csrf-token':session.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          action,organization_id:organizations[0].id,
          seller_id:secondOwnerStoreId,
          buyer_organization_id:organizations[0].id
        })})
      })
      return {status:response.status,body:await response.json()}
    })()`)
    assert.equal((await changeSecondBlock("block")).status,200)
    assert.equal((await q(`select count(*)::int n
      from da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is null`,
      [organizations[0].id]))[0].n,1)
    const onlySecondBlocked=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(onlySecondBlocked.status,403)
    assert.deepEqual(onlySecondBlocked.body,{message:"Access denied"})
    // Unblocking A must not undo B's block. Re-block A, then unblock it
    // independently while B stays active: full scope remains denied.
    assert.equal((await changeStoreBlock("block")).status,200)
    assert.equal((await q(`select count(*)::int n
      from da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is null`,
      [organizations[0].id]))[0].n,2)
    assert.equal((await changeStoreBlock("unblock")).status,200)
    assert.equal((await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")).status,403)
    assert.equal((await q(`select count(*)::int n
      from da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is null`,
      [organizations[0].id]))[0].n,1)
    assert.equal((await changeSecondBlock("unblock")).status,200)
    const allUnblocked=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(allUnblocked.status,200)
    assert.deepEqual(allUnblocked.body,twoStoreScope.body)
    assert.equal(allUnblocked.body.seller_block_verified,true)
    // The single Foundation decision is positive only for the exact immutable
    // Alpha attribution, verified Customer and both currently unblocked Stores.
    assert.equal(await foundation.authorizeBuyerCheckout(
      customerCart.id,nativeCustomer.id,cartStoreIds
    ),true,"B22 final checkout snapshot must allow the exact current legal Buyer scope")

    // A current grant and active membership do not revive a disabled or
    // soft-deleted canonical Person. Exercise both guards against real PG16
    // using an isolated disposable Person with zero active browser sessions so
    // background session polling (B06 observeAccess) for B.person never races.
    const [disposableCustomer]=await customerService.createCustomers([{
      email:"b22-disabled-check-"+rand+"@example.invalid"
    }])
    const disposableCart=await cartService.createCarts({
      currency_code:"eur",customer_id:disposableCustomer.id
    })
    const disposablePerson="daprs_b22_dc_"+rand
    const disposableMemb="daom_b22_dc_"+rand
    const disposableGrantAudit="daaud_b22_dcg_"+rand
    const disposableGrantOutbox="daaob_b22_dcg_"+rand
    const disposableGrant="dabpg_b22_dc_"+rand
    const disposableMap="daam_b22_dc_"+rand
    const disposableBind="dabind_b22_dc_"+rand
    const disposableAttrAudit="daaud_b22_dca_"+rand
    const disposableAttrOutbox="daaob_b22_dca_"+rand
    await q("insert into da_person(id) values ($1)",[disposablePerson])
    await q("insert into da_person_security(person_id,epoch) values ($1,0) on conflict do nothing",[disposablePerson])
    await q(
      `insert into da_organization_membership(id,organization_id,person_id,role,status,protected_owner)
       values ($1,$2,$3,'member','active',false)`,
      [disposableMemb,organizations[0].id,disposablePerson]
    )
    await q(
      `insert into da_audit_event(id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,organization_id,new_values,occurred_at)
       values ($1,$2,'user','usr_b22_dc','organization.buyer_permission_granted','dogruadres-access','buyer-permission',$3,$4,jsonb_build_object('grant_id',$5::text,'person_id',$6::text,'permission','buyer.purchase'),now())`,
      [disposableGrantAudit,A.person,disposablePerson,organizations[0].id,disposableGrant,disposablePerson]
    )
    await q(
      `insert into da_audit_outbox(id,source_audit_event_id,source_module,envelope_version,envelope,status,attempt_count,delivered_at)
       values ($1,$2,'dogruadres-access',1,'{}'::jsonb,'delivered',1,now())`,
      [disposableGrantOutbox,disposableGrantAudit]
    )
    await q(
      `insert into da_organization_buyer_permission(id,organization_id,person_id,permission,issued_by_person_id,source_audit_event_id)
       values ($1,$2,$3,'buyer.purchase',$4,$5)`,
      [disposableGrant,organizations[0].id,disposablePerson,A.person,disposableGrantAudit]
    )
    await q(
      `insert into da_actor_mapping(id,person_id,actor_type,actor_id,created_by_actor_type,created_by_actor_id)
       values ($1,$2,'customer',$3,'system','b22_disabled_check')`,
      [disposableMap,disposablePerson,disposableCustomer.id]
    )
    await q(
      `insert into da_verified_actor_binding(id,person_id,auth_identity_id,actor_type,actor_id,verified_at,proof_reference,revoked_at)
       values ($1,$2,$3,'customer',$4,now(),'b22-disabled-check',null)`,
      [disposableBind,disposablePerson,"auth_b22_dc_"+rand,disposableCustomer.id]
    )
    await q(
      `insert into da_audit_event(id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,organization_id,new_values,occurred_at)
       values ($1,$2,'customer',$3,'organization.buyer_cart_attributed','dogruadres-access','buyer-cart-attribution',$4,$5,jsonb_build_object('cart_id',$6::text,'customer_id',$7::text),now())`,
      [disposableAttrAudit,disposablePerson,disposableCustomer.id,disposableCart.id,organizations[0].id,disposableCart.id,disposableCustomer.id]
    )
    await q(
      `insert into da_audit_outbox(id,source_audit_event_id,source_module,envelope_version,envelope,status,attempt_count,delivered_at)
       values ($1,$2,'dogruadres-access',1,'{}'::jsonb,'delivered',1,now())`,
      [disposableAttrOutbox,disposableAttrAudit]
    )
    await q(
      `insert into da_buyer_cart_attribution(cart_id,organization_id,person_id,customer_id,source_audit_event_id)
       values ($1,$2,$3,$4,$5)`,
      [disposableCart.id,organizations[0].id,disposablePerson,disposableCustomer.id,disposableAttrAudit]
    )
    assert.equal(await foundation.authorizeBuyerCheckout(
      disposableCart.id,disposableCustomer.id,cartStoreIds
    ),true,"Isolated disposable Person baseline must authorize checkout before disable/delete checks")

    await q("update da_person set disabled_at=clock_timestamp() where id=$1",[disposablePerson])
    assert.equal(await foundation.authorizeBuyerCheckout(
      disposableCart.id,disposableCustomer.id,cartStoreIds
    ),false,"A disabled canonical Person must be denied at checkout L")
    await q("update da_person set disabled_at=null where id=$1",[disposablePerson])
    assert.equal(await foundation.authorizeBuyerCheckout(
      disposableCart.id,disposableCustomer.id,cartStoreIds
    ),true,"Re-enabled synthetic Person restores only its otherwise-current valid scope")

    await q("update da_person set deleted_at=clock_timestamp() where id=$1",[disposablePerson])
    assert.equal(await foundation.authorizeBuyerCheckout(
      disposableCart.id,disposableCustomer.id,cartStoreIds
    ),false,"A soft-deleted canonical Person must be denied at checkout L")
    await q("update da_person set deleted_at=null where id=$1",[disposablePerson])
    assert.equal(await foundation.authorizeBuyerCheckout(
      disposableCart.id,disposableCustomer.id,cartStoreIds
    ),true,"Restored synthetic Person still requires the same live grant and Store scope")
    await q("update da_organization_buyer_permission set revoked_at=clock_timestamp() where id=$1",[disposableGrant])
    await q("update da_organization_membership set status='revoked',revoked_at=clock_timestamp(),deleted_at=clock_timestamp() where id=$1",[disposableMemb])
    await q("update da_person set deleted_at=clock_timestamp() where id=$1",[disposablePerson])

    assert.equal(await foundation.authorizeBuyerCheckout(
      foreignCart.id,nativeCustomer.id,cartStoreIds
    ),false,"A foreign native Cart has no Alpha legal attribution")
    assert.equal(await foundation.authorizeBuyerCheckout(
      customerCart.id,foreignNativeCustomer.id,cartStoreIds
    ),false,"A different native Customer cannot borrow the immutable attribution")
    assert.equal(await foundation.authorizeBuyerCheckout(
      customerCart.id,nativeCustomer.id,[...cartStoreIds,"sel_missing_checkout"]
    ),false,"Every native Offer Seller must have a matching approved Organization origin")
    assert.equal((await cartService.retrieveCart(customerCart.id,{
      relations:["items"]
    })).items?.length,2)
    assert.equal((await q(`select count(*)::int n
      from da_store_buyer_organization_block
      where buyer_organization_id=$1 and revoked_at is not null`,
      [organizations[0].id]))[0].n,3,
      "Both independent Store block revocation histories must persist")
    process.stdout.write("PASS B22 two platform-approved Stores: each Store's buyer block separately denies whole multi-Store scope; unblock A cannot lift B; both unblocked restores 200, no cart writes\n")
    process.stdout.write("PASS B22 audited Owner Store Buyer Organization block: two-Store scope 403 if one blocked, idempotent unblock restores 200; no checkout\n")

    const completedOrder=await createB22CompletedSourceOrderFixture({
      container,rand,sourceSellerId:secondOwnerStoreId,
      productCreatorSellerId:stores[0].id,memberId:member.id,
      shippingProfileId:b22Profile.id,customerId:nativeCustomer.id,
      regionId:region.id,salesChannelId:market.id,buyerOrgId:organizations[0].id,
      q,query,claim:cartId=>claimCart(organizations[0].id,cartId),
      authorize:cartId=>foundation.authorizeBuyerCheckout(
        cartId,nativeCustomer.id,[secondOwnerStoreId])
    })

    // Sensitive pause/closing reads require recent strong auth
    // (session-policy recent_auth_seconds=300). The long preceding stages
    // can exhaust the browser-login window mid-stage (GET 403 while
    // non-sensitive org reads stay 200), so align fixture timestamps
    // before entry exactly like the stage-boundary refreshes below.
    await q("update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'")
    await verifyOwnerTemporaryPauseBrowser({browser,organizations,ownerStoreId,
      secondOwnerStoreId,nativeCustomer,customerCart,cartStoreIds,container,
      foundation,cartService,q,get,catalogUrl})
    await q("update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'")
    await verifyOwnerClosingBrowser({browser,reviewer,coOwnerPersonId:B.person,
      ownerPersonId:A.person,connectionString:u.toString(),
      organizations,ownerStoreId,secondOwnerStoreId,nativeCustomer,
      customerCart,cartStoreIds,foundation,cartService,q,get,catalogUrl,
      container,firstEmail:A.email,secondEmail:B.email})
    // One native Seller suspended means NO partially authorized two-Store
    // scope. The native workflow restores the task's prior approved state.
    await suspendSellerWorkflow(container).run({input:{
      seller_id:secondOwnerStoreId,reason:"B22 task-only cart Seller suspension negative"
    }})
    assert.equal((await native.listSellers({id:secondOwnerStoreId}))[0].status,"suspended")
    const suspendedScope=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(suspendedScope.status,403)
    assert.deepEqual(suspendedScope.body,{message:"Access denied"})
    assert.equal((await cartService.retrieveCart(customerCart.id,{
      relations:["items"]
    })).items?.length,2,"Suspension must not silently mutate cart")
    await unsuspendSellerWorkflow(container).run({input:{seller_id:secondOwnerStoreId}})
    const restoredScope=await readNativeCart(
      buyerCart(organizations[0].id,customerCart.id)+"&seller_scope=inspect")
    assert.equal(restoredScope.status,200)
    assert.deepEqual(restoredScope.body,twoStoreScope.body)
    // Later historical fixtures expect only the original Owner Store
    // enabled. Retain the second Store's audited link and history, but
    // suspend only this disposable native Store before old list assertions.
    await suspendSellerWorkflow(container).run({input:{
      seller_id:secondOwnerStoreId,
      reason:"B22 task-only second Store isolated from later fixture"
    }})
    process.stdout.write("PASS B22 native Seller suspension: one Store suspends -> entire two-Store scope 403, native reopen -> 200; no checkout\n")
    process.stdout.write("PASS B22 real two-Store Offer Cart: native Mercur Offers and Medusa addToCartWorkflow persist 2 separate Seller links; Chrome read-only scope counts 2 with both Store origin links verified and checkout closed\n")


    process.stdout.write("PASS B22 audited Buyer Organization Cart attribution: real Chrome POST + Foundation PG16 audit/outbox, exact replay, foreign Customer/Organization denied, no Medusa cart mutation or checkout\n")

    const wrongCustomerOrg=await reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(customerContext(sellerGamma.id))})
      return r.status
    })()`)
    assert.equal(wrongCustomerOrg,403)
    const forgedCustomer=await reviewer.eval(`(async()=>{
      const r=await fetch(${JSON.stringify(customerContext(organizations[0].id)+"&customer_id=cus_foreign")})
      return r.status
    })()`)
    assert.equal(forgedCustomer,400)
    // Dual-proof linking updates the active privacy epoch. If the Organization
    // workspace was concealed, restore it via a real Chrome navigation and
    // server-validated Organization selection. Never fake document.hidden.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    if(!await reviewer.eval("!document.getElementById('workspace').hidden && !document.getElementById('buyer-context-panel').hidden")){
      await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.wait("document.getElementById('workspace').hidden===false")
      await reviewer.select(organizations[0].name,"member")
      await reviewer.wait("!document.getElementById('buyer-context-panel').hidden")
    }
    await reviewer.click('#buyer-customer-check')
    await reviewer.wait("document.getElementById('buyer-customer-status').textContent.includes('Kuruluş izni ve mevcut müşteri bağınız doğrulandı')")
    process.stdout.write("PASS B22 linked Customer profile reload and buyer Organization privacy-safe UI check\n")
    assert.equal((await q(`select count(*)::int n from da_verified_actor_binding
      where person_id=$1 and actor_type='customer' and revoked_at is null`,
      [B.person]))[0].n,1)
    process.stdout.write("PASS B22 Chrome: native Customer dual-proof, Alpha Member grant and independent Beta Owner eligibility; forged Customer 400, immutable Buyer attribution\n")
    // B is Alpha Member with a scoped explicit grant and independently Beta
    // protected Owner. Both may be eligible; an attributed Cart cannot switch.
    const verifiedBuyer=await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/buyer-context?organization_id=${encodeURIComponent(organizations[0].id)}')
      return {status:r.status,body:await r.json()}
    })()`)
    assert.equal(verifiedBuyer.status,200)
    assert.deepEqual(verifiedBuyer.body,{
      organization_id:organizations[0].id,
      status:"buyer_permission_verified",checkout_ready:false
    })
    const wrongBuyer=await reviewer.eval(`(async()=>{
      const r=await fetch('/organization/buyer-context?organization_id=${encodeURIComponent(organizations[1].id)}')
      return r.status
    })()`)
    assert.equal(wrongBuyer,200,
      "Protected Beta Owner has inherent buyer eligibility without any explicit grant")

    // Even when B explicitly gains buyer.purchase in TWO Organizations, the
    // same native Cart cannot be silently reassigned from Alpha to Beta.
    // This tests the unique immutable attribution, not only missing permission.
    const ownBetaMembership=memberships[1]
    const betaPermission=async(action:"grant"|"revoke")=>reviewer.eval(`(async()=>{
      const s=await(await fetch('/personal/session')).json()
      const r=await fetch('/organization/buyer-permissions',{
        method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(${JSON.stringify({
          action,organization_id:organizations[1].id,
          membership_id:ownBetaMembership.id
        })})
      });return {status:r.status,body:await r.json()}
    })()`)
    assert.equal((await betaPermission("grant")).status,200)
    const betaCartEligible=await readNativeCart(buyerCart(organizations[1].id,customerCart.id))
    assert.equal(betaCartEligible.status,200)
    assert.equal(betaCartEligible.body.organization_attributed,false,
      "Native Customer is valid for Beta, but Alpha's attribution must remain exclusive")
    assert.equal((await claimCart(organizations[1].id,customerCart.id)).status,403,
      "Authorized Beta buyer cannot steal Cart already attributed to Alpha")
    const unchangedCart=await q(`select organization_id,source_audit_event_id
      from da_buyer_cart_attribution where cart_id=$1`,[customerCart.id])
    assert.equal(unchangedCart.length,1)
    assert.equal(unchangedCart[0].organization_id,organizations[0].id)
    assert.equal(unchangedCart[0].source_audit_event_id,attributed.source_audit_event_id)

    await runQ2CrossOrgCommercialAndRecoverySuite(q1q2Ctx)
    if(chromeCoreShard==="q1"){
      process.stdout.write("\nPASS Chrome Core shard q1 complete\n")
      return
    }
    if(chromeCoreShard==="q2"){
      process.stdout.write("\nPASS Chrome Core shard q2 complete\n")
      return
    }


    // Redis Cart crash recovery extracted into helper to fix TS2563
    await q("update da_browser_session set last_strong_auth_at=clock_timestamp(), last_activity_at=clock_timestamp() where status='active'")
    await runB22NativeRedisCartCrashRecovery(
      container,u,
      cartService,nativeCustomer,organizations,
      foundation,
      q,query,region,market,variant,hookProbeOffer,
      gammaSellerId,claimCart,
      redisKey,redisEnv,cmd
    )

    await runCartConcurrencySuite({
      container,
      u,
      cartService,
      query,
      q,
      until,
      completeCartWithSplitOrdersWorkflow,
      concurrentCart,
      organizations,
      nativeCustomer,
    })
    process.stdout.write("\nPASS B22 native Cart TTL units: actual PostgreSQL Cart lease bounded by 120 seconds on Mercur 2.4; checkout/payment still disabled\n")
    process.stdout.write("\nPASS B22 concurrent native Cart checkout: two separate Medusa processes observed shared PostgreSQL Cart lock after L at PG16 OrderGroup INSERT barrier; one completed Cart, one OrderGroup/Order, zero payment, unchanged Buyer attribution\n")

    await runBuyerRevokeRaceSuite({
      u,
      reviewer,
      browser,
      q,
      until,
      organizations,
      B,
      betaPermission,
      foundation,
      hookProbeCart,
      hookProbeOffer,
      nativeCustomer,
      gammaSellerId,
      sellerGamma,
      readNativeCart,
      betaScopeUrl,
      claimCart,
      customerCart,
      betaSellerBlock,
      completeCartWithSplitOrdersWorkflow,
      container,
      query,
    })
    process.stdout.write("PASS B22 Owner authority: advisory barrier proved a real grant revocation commit; native Buyer scope remains authorized by protected Owner, not an obsolete self-grant\n")
    process.stdout.write("PASS B22 real Mercur validate: protected Owner still authorized after self-grant revoke, but Store Buyer Organization block denies native checkout with zero OrderGroup/Order/payment; unblock restores L\n")
    process.stdout.write("NOT TESTED B22: successful order placement, authorization/capture with a real payment provider, post-L overlap orchestration, independent exact-PR acceptance\n")

    // Exercise the genuine Beta Customer before the later F-02 security test
    // intentionally revokes that Customer binding. All initial foreign Staff
    // checks run before the helper adds B as the second protected Gamma Owner.
    // Reuse that same Owner membership in the later native Owner race.
    const { secondGammaOwnerId } = await runPlatformClosingAppealSuite({
      host,
      crt,
      browsers,
      ownerBrowser: browser,
      staffBrowser: reviewer,
      q,
      foundation,
      ownerPersonId: A.person,
      staffPersonId: B.person,
      staffActorId: B.actor,
      ownerEmail: A.email,
      ownerPassword: A.password,
      foreignEmail: B.email,
      foreignPassword: B.password,
      foreignPersonId: B.person,
      ownerOrgId: sellerGamma.id,
      ownerOrgName: sellerGamma.name,
      alphaOrganizationId: organizations[0].id,
      alphaOrganizationName: organizations[0].name,
      foreignOrgId: organizations[1].id,
      foreignOrgName: organizations[1].name,
      sellerId: gammaSellerId,
      secondOwnerStoreId,
      buyerScopePath: betaScopeUrl,
      checkoutCartId: hookProbeCart.id,
      customerId: nativeCustomer.id,
      query,
      auth,
      pgUrl: u.toString(),
      container,
    })
    await runAlphaBuyerRevokeSuite({
      browser,
      reviewer,
      q,
      until,
      organizations,
      A,
      B,
      alphaMember,
      buyerGrant,
      foundation,
      customerCart,
      nativeCustomer,
      cartStoreIds,
      readNativeCart,
      buyerCart,
      claimCart,
      customerContext,
    })
    process.stdout.write("PASS B22 Chrome: explicit buyer.purchase remains mandatory for Alpha Member; cross-Organization, forged actor and revoked Member denied; protected Owner independent\n")
    process.stdout.write("PASS B22 Chrome: Owner grants and revokes Alpha Member buyer.purchase with real audit/outbox, idempotent replay; independent protected Owner authority creates no self-grant\n")
    await verifyCustomerUnlinkRace({reviewer,q,person:B.person,host,crt,
      privateOrigin:topology.privateOrigin,publishableToken:b22PublishableKey.token})

    await runAdminRoleGuardSuite({
      browser,
      q,
      organizations,
      alphaMember,
    })
    process.stdout.write("\nPASS B22 Chrome: no new Organization Admin assignment; Owner HTTP400, membership/audit unchanged\n")
    process.stdout.write("\nPASS B22 Chrome: retired company Admin invitation Owner HTTP400; no invitation or audit write\n")
    const { sameRequest } = await runProductGrantSuite({
      browser,
      reviewer,
      q,
      until,
      organizations,
      memberships,
      A,
      B,
      alphaMember,
      ownerStoreId,
    })
    process.stdout.write("\nPASS B22 Chrome: protected Owner excluded from individual products.edit; forged grant/revoke HTTP403, PG16 grant/audit unchanged\n")
    process.stdout.write("PASS B22 Chrome: Owner grants active Member scoped products.edit, retry idempotent, foreign Member/staff 403, Owner revokes with PG16 audit/outbox\n")

    await runLegacyAdminGrantSuite({
      browser,
      q,
      until,
      alphaMember,
      sameRequest,
    })
    process.stdout.write("PASS B22 Chrome/HTTP/PG16: Owner revokes legacy Admin products.edit through existing API without restoring Admin grants\n")

    await runOwnerPermissionPolicySuite({ browser, q, organizations, alphaMember, ownerStoreId, A, B })
    const batchSuiteCtx = {
      browser, q, until, foundation, organizations, alphaMember, ownerStoreId, A, B,
      rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
      betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
      memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
      secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
      sameRequest, groupInput, groupChange, companyRight, choice, candidate, reviewer,
    }
    await runCr03RoleOnlyOwnerSuite(batchSuiteCtx)
    await runStoreMemberConnectionAndOwnerRemovalSuite(batchSuiteCtx)
    const mfaSuiteOut = await runMfaRecoveryAndPolicyRacesSuite(batchSuiteCtx)
    await runApplicantDraftAndTaxCertificateSuite({ ...batchSuiteCtx, ...mfaSuiteOut })

    process.stdout.write("NOT TESTED B22 Chrome: buyer checkout, independent acceptance and atomic cross-module revocation\n")

  }catch(error){
    // Preserve the first failed browser/HTTP assertion, rather than replacing
    // it with a secondary privacy failure observed during Chrome cleanup.
    originalB22Error=error
    throw error
  }finally{
    for(const b of browsers)await b.close()
    if(server)await new Promise<void>(r=>server!.close(()=>r()))
    if(privateServer)await new Promise<void>(r=>privateServer!.close(()=>r()))
    if(previousPrivateOrigin===undefined)delete process.env.DOGRUADRES_PRIVATE_API
    else process.env.DOGRUADRES_PRIVATE_API=previousPrivateOrigin
    if(previousTlsCert===undefined)delete process.env.DOGRUADRES_TLS_CERT
    else process.env.DOGRUADRES_TLS_CERT=previousTlsCert
    if(previousTlsKey===undefined)delete process.env.DOGRUADRES_TLS_KEY
    else process.env.DOGRUADRES_TLS_KEY=previousTlsKey
    if(previousListenerPort===undefined)delete process.env.DOGRUADRES_FRONTDOOR_PORT
    else process.env.DOGRUADRES_FRONTDOOR_PORT=previousListenerPort
    if(previousTaxDir===undefined)delete process.env.DOGRUADRES_TAX_CERTIFICATE_DIR
    else process.env.DOGRUADRES_TAX_CERTIFICATE_DIR=previousTaxDir
    if(app)await app.close()
    await pg.end()
    rmSync(temp,{recursive:true,force:true})
    // Verify responses that closed during Chrome/server cleanup as well.
    // If another test already failed, preserve that primary diagnostic; the
    // entire job remains FAIL and this secondary error is still reported.
    if(originalB22Error===undefined)smtpGuard?.assertNoLeaks()
    else try {smtpGuard?.assertNoLeaks()}
      catch {process.stderr.write("SECONDARY SMTP privacy failure during cleanup; primary error preserved\n")}
  }
}

/**
 * Re-enter the first-party Owner UI after visiting the separate Buyer Chrome.
 * A hidden tab may conceal all private controls; refresh by actual user
 * selection, not by editing DOM.hidden or disabling authorization.
 */
