/**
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

    // P2 regression: 101 real synthetic active Members in one disposable
    // Organization. Owner must page every Member without leaking other
    // Organizations, granting Seller rights or bypassing live authorization.
    const [largeMemberOrg]=await foundation.createOrganizations([{
      name:"B22 Member pages "+rand,status:"active"
    }])
    const syntheticPeople=await foundation.createPeople(
      Array.from({length:101},(_,index)=>({
        display_name:index===0?null:
          "B22 Sentetik Çalışan "+String(index+1).padStart(3,"0")
      })))
    assert.equal(syntheticPeople.length,101)
    const largeMemberships=await foundation.createMemberships([
      {organization_id:largeMemberOrg.id,person_id:A.person,role:"owner",
       status:"active",protected_owner:true},
      ...syntheticPeople.map((person:{id:string})=>({
        organization_id:largeMemberOrg.id,person_id:person.id,
        role:"member",status:"active",protected_owner:false
      }))
    ])
    assert.equal(largeMemberships.length,102)
    const orderedMembers=await q(`select id,person_id
      from da_organization_membership where organization_id=$1
        and role='member' and status='active' order by id`,[largeMemberOrg.id])
    assert.equal(orderedMembers.length,101)
    const lastMember=orderedMembers[100]
    // Modern registration has a phone. These synthetic membership fixtures
    // deliberately bypassed that route, so equip eligible employees with
    // distinct recorded phones while retaining three legacy no-contact cases.
    const legacyNoContact=orderedMembers[2]
    for(let i=0;i<orderedMembers.length;i++){
      if([0,2,90].includes(i))continue
      await q("update da_person set mobile_phone=$1,mobile_version=1 where id=$2",
        ["+905551"+String(i+1).padStart(6,"0"),orderedMembers[i].person_id])
    }
    // P2: two active Members on DIFFERENT 30-row pages have identical
    // names and no accepted invitation email. Neither may be grantable.
    const nameTwins=[orderedMembers[0],orderedMembers[90]]
    await q("update da_person set display_name=$1 where id=any($2::text[])",
      ["B22 Aynı İsimli Çalışan",nameTwins.map(m=>m.person_id)])
    // A matching name in an unrelated Organization MUST NOT affect this
    // company's unambiguous last Member; synthetic data only.
    const [unrelatedOrg]=await foundation.createOrganizations([{
      name:"B22 Unrelated Member names "+rand,status:"active"
    }])
    const [unrelatedPerson]=await foundation.createPeople([{
      display_name:"B22 Son Sayfa Çalışanı"
    }])
    await foundation.createMemberships([{
      organization_id:unrelatedOrg.id,person_id:unrelatedPerson.id,
      role:"member",status:"active",protected_owner:false
    }])
    // Keep a checkable display label on the exact last Member even when
    // generated membership IDs sort in a different order from creation.
    await q("update da_person set display_name=$1 where id=$2",
      ["B22 Son Sayfa Çalışanı",lastMember.person_id])
    await browser.send("Page.bringToFront")
    await browser.send("Page.reload",{ignoreCache:true})
    await browser.wait("Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent==="+
      JSON.stringify(largeMemberOrg.name+" — owner")+")")
    await browser.select(largeMemberOrg.name,"owner")
    const pages=await browser.callFunction(
      "async function(org){let after='',out=[];for(let i=0;i<5;i++){"+
      "const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org)+(after?'&after='+encodeURIComponent(after):''));"+
      "const d=await r.json();out.push({status:r.status,count:d.members?.length,"+
      "grantCount:d.grants?.length,more:d.has_more,cursor:!!d.next_cursor,"+
      "ambiguous:d.members?.filter(m=>!m.label_unique_in_organization).length,"+
      "lastUnique:d.members?.find(m=>m.member_name==='B22 Son Sayfa Çalışanı')?.label_unique_in_organization??null});"+
      "if(!d.has_more)break;after=d.next_cursor;}return out}",largeMemberOrg.id)
    assert.deepEqual(pages,[
      {status:200,count:30,grantCount:0,more:true,cursor:true,ambiguous:1,lastUnique:null},
      {status:200,count:30,grantCount:0,more:true,cursor:true,ambiguous:0,lastUnique:null},
      {status:200,count:30,grantCount:0,more:true,cursor:true,ambiguous:0,lastUnique:null},
      {status:200,count:11,grantCount:0,more:false,cursor:false,ambiguous:1,lastUnique:true}
    ],"101 Members: cross-page name twins ambiguous, foreign Company ignored, last unique")
    // Unique name is NOT sufficient for a new grant when this older
    // Member has neither phone nor accepted company invitation email.
    const emptyLegacySelection=await browser.callFunction(
      "async function(org,id){const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org));const d=await r.json();"+
      "const member=d.members.find(m=>m.membership_id===id);"+
      "return {status:r.status,phone:member?.mobile_phone,email:member?.invitation_email,"+
      "name:member?.member_name,unique:member?.label_unique_in_organization}}",
      largeMemberOrg.id,legacyNoContact.id)
    assert.equal(emptyLegacySelection.status,200)
    assert.equal(emptyLegacySelection.phone,null)
    assert.equal(emptyLegacySelection.email,null)
    assert.equal(emptyLegacySelection.unique,true,
      "Unique name alone is not adequate proof of intended grant target")
    const missingContactPost=await browser.callFunction(
      "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-draft-permissions',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});return r.status}",
      largeMemberOrg.id,legacyNoContact.id)
    assert.equal(missingContactPost,403,
      "Forged direct Owner POST must deny otherwise unique name with no contact")
    // A real invitation is created with a valid address, then ONLY this
    // isolated PostgreSQL fixture corrupts that historical value to "invalid@".
    // No real user, external SMTP or production record is involved.
    const legacyBadInvite=await foundation.createOrganizationInvitation({
      organization_id:largeMemberOrg.id,
      actor_person_id:A.person,actor_type:"user",actor_id:A.actor,
      email:"b22-legacy-"+rand+"@example.invalid",role:"member"
    })
    await q(`update da_organization_invitation
      set status='accepted',accepted_by_person_id=$1,
          accepted_at=clock_timestamp(),recipient_email='invalid@'
      where id=$2 and organization_id=$3`,
      [legacyNoContact.person_id,legacyBadInvite.id,largeMemberOrg.id])
    const invalidAddressList=await browser.callFunction(
      "async function(org,id){const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org));const d=await r.json();"+
      "const member=d.members.find(m=>m.membership_id===id);"+
      "return {status:r.status,phone:member?.mobile_phone,email:member?.invitation_email}}",
      largeMemberOrg.id,legacyNoContact.id)
    assert.deepEqual(invalidAddressList,{status:200,phone:null,email:null},
      "Malformed accepted invitation email must not be exposed as usable contact")
    const badEmailDirectPost=await browser.callFunction(
      "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-draft-permissions',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({action:'grant',organization_id:org,"+
      "membership_id:id})});return r.status}",
      largeMemberOrg.id,legacyNoContact.id)
    assert.equal(badEmailDirectPost,403,
      "Owner direct grant cannot treat invalid@ as a contact")
    assert.equal((await q(`select count(*)::int n
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2`,
      [largeMemberOrg.id,legacyNoContact.person_id]))[0].n,0)
    assert.equal((await q(`select count(*)::int n from da_audit_event
      where organization_id=$1 and target_id=$2
        and resource='store-draft-permission'`,
      [largeMemberOrg.id,legacyNoContact.person_id]))[0].n,0,
      "Denied invalid invitation must not produce grant or audit")
    // Also reject a forged grant with a *valid-looking* but identical mobile
    // for two same-name Members. This proves the server's collision check is
    // independent of the missing-contact check and of the disabled UI.
    await q("update da_person set mobile_phone=$1 where id=any($2::text[])",
      ["+905550001777",nameTwins.map(m=>m.person_id)])
    // A truncated address and a numeric-TLD address rejected by the UI
    // must not become two distinct SQL identities (previous P2 regression).
    // Two different corrupt invited addresses are *not* two visible labels.
    // Cross-page checks and POST must normalize both to the same absent email,
    // even though raw database strings differ. Only disposable test data.
    for(let i=0;i<nameTwins.length;i++){
      const invite=await foundation.createOrganizationInvitation({
        organization_id:largeMemberOrg.id,
        actor_person_id:A.person,actor_type:"user",actor_id:A.actor,
        email:"b22-corrupt-label-"+rand+"-"+i+"@example.invalid",role:"member"
      })
      await q(`update da_organization_invitation
        set status='accepted',accepted_by_person_id=$1,accepted_at=clock_timestamp(),
            recipient_email=$2
        where id=$3 and organization_id=$4`,
        [nameTwins[i].person_id,i===0?"invalid@":"broken@host.123",invite.id,largeMemberOrg.id])
    }
    const corruptLabels=await browser.callFunction(
      "async function(org,jsonIds){const ids=JSON.parse(jsonIds);"+
      "let after='',found=[];for(let i=0;i<5;i++){"+
      "const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org)+(after?'&after='+encodeURIComponent(after):''));"+
      "const data=await r.json();if(r.status!==200)throw Error('permissions GET denied');"+
      "for(const m of data.members){if(ids.includes(m.membership_id))"+
      "found.push({id:m.membership_id,email:m.invitation_email,"+
      "phone:m.mobile_phone,unique:m.label_unique_in_organization});"+
      "}if(!data.has_more)break;after=data.next_cursor;}return found}",
      largeMemberOrg.id,JSON.stringify(nameTwins.map(m=>m.id)))
    assert.equal(corruptLabels.length,2)
    assert.ok(corruptLabels.every((m:any)=>m.email===null&&
      m.phone==="+905550001777"&&m.unique===false),
      "Two malformed invites must be indistinguishable in both Owner GET and server label checks")
    const ambiguousContactPost=await browser.callFunction(
      "async function(org,id){const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-draft-permissions',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});return r.status}",
      largeMemberOrg.id,nameTwins[0].id)
    assert.equal(ambiguousContactPost,403,
      "Owner direct grant must reject two visible identical name+mobile recipients")
    await q("update da_person set mobile_phone=null where id=any($1::text[])",
      [nameTwins.map(m=>m.person_id)])
    assert.equal((await q(`select count(*)::int n from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2`,
      [largeMemberOrg.id,legacyNoContact.person_id]))[0].n,0)
    assert.equal((await q(`select count(*)::int n from da_audit_event
      where organization_id=$1 and target_id=$2 and resource='store-draft-permission'`,
      [largeMemberOrg.id,legacyNoContact.person_id]))[0].n,0,
      "Denied unknown contact must leave no audit record")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden")
    const noContactOption=await browser.eval(
      "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options,"+
      "o=>({value:o.value,disabled:o.disabled}))")
    assert.equal(noContactOption.find((o:any)=>o.value===legacyNoContact.id)?.disabled,true,
      "Owner UI must also disable granting to a unique-name no-contact legacy employee")
    assert.equal(await reviewer.callFunction(
      "async function(org){return (await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org))).status}",largeMemberOrg.id),403,
      "A different Person without this Organization may not list its Members")
    assert.equal(await browser.callFunction(
      "async function(org){return (await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org)+'&after=../foreign')).status}",largeMemberOrg.id),400,
      "Forged pagination cursor must be rejected before a database read")
    const pageSizes=[30,30,30,11]
    for(let index=0;index<pageSizes.length;index++){
      await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
        "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length==="+pageSizes[index])
      const nav=await browser.eval(
        "({next:!document.getElementById('store-draft-grants-older').hidden,"+
        "prev:!document.getElementById('store-draft-grants-newer').hidden})")
      const visibleMembershipLabels=await browser.eval(
        "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options,"+
        "o=>({value:o.value,text:o.textContent,disabled:o.disabled}))")
      assert.ok(visibleMembershipLabels.every((o:any)=>
        !o.text.includes("daprs_")&&!o.text.includes("daomem_")),
        "Owner must not see internal Person/Membership IDs as staff names")
      if(index===0||index===3){
        const twin=index===0?nameTwins[0]:nameTwins[1]
        const option=visibleMembershipLabels.find((o:any)=>o.value===twin.id)
        assert.equal(option?.disabled,true,
          "Cross-page identical Member name with no invitation must be disabled")
        const postBefore=browser.http.filter((h:any)=>
          h.path==="/organization/store-draft-permissions"&&h.method==="POST").length
        await browser.eval("document.querySelector('#store-draft-grants-form select[name=membership_id]').value="+
          JSON.stringify(twin.id))
        await browser.click("#store-draft-grants-form button[value=grant]")
        assert.equal(browser.http.filter((h:any)=>
          h.path==="/organization/store-draft-permissions"&&h.method==="POST").length,
          postBefore,"Disabled name twin must not send any grant POST")
        assert.equal((await q(`select count(*)::int n
          from da_organization_store_draft_permission
          where organization_id=$1 and person_id=$2`,
          [largeMemberOrg.id,twin.person_id]))[0].n,0,
          "Cross-page ambiguous identity cannot gain a Store draft grant")
        assert.equal((await q(`select count(*)::int n from da_audit_event e
          join da_audit_outbox x on x.source_audit_event_id=e.id
          where e.organization_id=$1 and e.target_id=$2
            and e.resource='store-draft-permission'`,
          [largeMemberOrg.id,twin.person_id]))[0].n,0,
          "No audit/outbox must be created for an ambiguous grant")
        // The defensive submit handler may disable both form actions.
        // Recover by re-reading permissions through the real Owner UI,
        // never by overriding the disabled state in the DOM.
        await browser.click("#store-draft-grants-refresh")
        await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
          "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length==="+pageSizes[index]+
          " && !document.querySelector('#store-draft-grants-form button[value=grant]').disabled")
      }
      assert.deepEqual(nav,{next:index<3,prev:index>0},
        "Visible Owner pagination controls must reflect each real page")
      if(index<3)await browser.click("#store-draft-grants-older")
    }
    const memberOnFinalPage=await browser.eval(
      "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options)"+
      ".some(o=>o.value==="+JSON.stringify(lastMember.id)+")")
    assert.equal(memberOnFinalPage,true,"101st Member must be selectable in Owner UI")
    await browser.eval(
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').value="+
      JSON.stringify(lastMember.id))
    assert.ok(String(await browser.eval(
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').selectedOptions[0].textContent"))
      .includes("B22 Son Sayfa Çalışanı"),
      "Owner selects a named Member rather than an opaque internal code")
    // The Owner has already selected the exact Member in this Organization.
    // Their own mobile edit must NOT force reselecting or deny the grant.
    // The subsequent real POST (with a deliberately truncated browser-only
    // response) proves the grant persists for this Member, not a namesake.
    const shownPhone=(await q("select mobile_phone from da_person where id=$1",
      [lastMember.person_id]))[0].mobile_phone
    assert.equal(await browser.eval(
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').selectedOptions[0].textContent.includes("+
      JSON.stringify(shownPhone)+")"),true)
    await q("update da_person set mobile_phone=$1,mobile_version=mobile_version+1 where id=$2",
      ["+905551777777",lastMember.person_id])
    assert.equal(await browser.eval(
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').value"),
      lastMember.id,"Phone update must never change the selected Membership target")
    assert.equal((await q(`select count(*)::int n from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2 and revoked_at is null`,
      [largeMemberOrg.id,lastMember.person_id]))[0].n,0,
      "Phone edit alone never creates a grant")
    // The authorized POST commits, but only this browser's response body
    // is synthetically broken. The UI must say UNCERTAIN rather than DENIED.
    await browser.eval("(()=>{const original=window.fetch.bind(window);"+
      "window.__b22GrantOriginalFetch=window.fetch;"+
      "window.fetch=(resource,options)=>{const path=typeof resource==='string'?resource:resource?.url;"+
      "if(path==='/organization/store-draft-permissions'&&options?.method==='POST')"+
      "return original(resource,options).then(r=>r.status===200?"+
      "new Response('{\\\"status\\\":',{status:200,headers:{'content-type':'application/json'}}):r);"+
      "return original(resource,options)};return true})()")
    await browser.click("#store-draft-grants-form button[value=grant]")
    await until(async()=>(await q(`select count(*)::int n
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2 and membership_id=$3
        and revoked_at is null`,
      [largeMemberOrg.id,lastMember.person_id,lastMember.id]))[0].n===1,
      19000,"101st Member grant persists despite a mobile update after Owner selection")
    await browser.wait("document.getElementById('store-draft-grants-status').textContent.includes('sonucu belirsiz')")
    assert.equal(await browser.eval(
      "document.querySelector('#store-draft-grants-form button[value=grant]').disabled && "+
      "document.querySelector('#store-draft-grants-form button[value=revoke]').disabled"),true,
      "Truncated successful POST must leave duplicate grants/revokes disabled")
    await browser.eval("(()=>{window.fetch=window.__b22GrantOriginalFetch;delete window.__b22GrantOriginalFetch})()")
    await browser.click("#store-draft-grants-refresh")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
      "document.getElementById('store-draft-grants-list').textContent.includes('B22 Son Sayfa Çalışanı') && "+
      "document.getElementById('store-draft-grants-list').textContent.includes('taslak: Yetkili')")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
      "document.querySelector('#store-draft-grants-form button[value=revoke]').disabled===false")
    assert.equal(await browser.eval(
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').value"),
      lastMember.id,"Refresh must preserve the selected Member on page four")
    await browser.click("#store-draft-grants-form button[value=revoke]")
    await until(async()=>(await q(`select count(*)::int n
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2 and membership_id=$3
        and revoked_at is not null`,
      [largeMemberOrg.id,lastMember.person_id,lastMember.id]))[0].n===1,
      19000,"101st Member's revocation persisted")
    const largeAudits=await q(`select e.action,x.id as outbox_id
      from da_audit_event e join da_audit_outbox x
        on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.target_id=$2
        and e.action in ('organization.store_draft_permission_granted',
                         'organization.store_draft_permission_revoked')
      order by e.action`,[largeMemberOrg.id,lastMember.person_id])
    assert.deepEqual(largeAudits.map(e=>e.action),[
      "organization.store_draft_permission_granted",
      "organization.store_draft_permission_revoked"
    ],"Owner grant and revoke from page four must each have canonical outbox")
    assert.equal((await q(`select count(*)::int n
      from da_store_application where organization_id=$1`,
      [largeMemberOrg.id]))[0].n,0,
      "Employee-list pagination must never create a native Seller")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
      "!document.getElementById('store-draft-grants-newer').hidden")
    await browser.click("#store-draft-grants-newer")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length===30")

    // P2: two different Members across page 1/page 4 each get a valid grant
    // while distinguishable, then acquire the same visible name. Neither
    // individual revoke may be offered or accepted. No silent all-revoke.
    const twoGrantedNamesakes=[orderedMembers[1],orderedMembers[91]]
    assert.equal(twoGrantedNamesakes.length,2)
    const grantBoth=await browser.callFunction(
      "async function(org,jsonIds){const ids=JSON.parse(jsonIds);"+
      "const session=await(await fetch('/personal/session')).json();"+
      "const statuses=[];for(const id of ids){const r=await fetch('/organization/store-draft-permissions',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});"+
      "statuses.push(r.status)}return statuses}",largeMemberOrg.id,
      JSON.stringify(twoGrantedNamesakes.map(m=>m.id)))
    assert.deepEqual(grantBoth,[200,200],
      "Both distinct Members originally receive individually authorized grants")
    // After granting, emulate a legacy data regression where both contacts
    // become absent. Together with the same name they are truly ambiguous.
    await q("update da_person set mobile_phone=null where id=any($1::text[])",
      [twoGrantedNamesakes.map(m=>m.person_id)])
    await q("update da_person set display_name=$1 where id=any($2::text[])",
      ["B22 İki Önceden Yetkili Adaş",twoGrantedNamesakes.map(m=>m.person_id)])
    const collisionPages=await browser.callFunction(
      "async function(org,jsonIds){const ids=JSON.parse(jsonIds);"+
      "let after='',found=[],pages=[];for(let i=0;i<5;i++){"+
      "const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org)+(after?'&after='+encodeURIComponent(after):''));"+
      "const data=await r.json();pages.push(r.status);"+
      "for(const m of data.members){if(ids.includes(m.membership_id))"+
      "found.push({id:m.membership_id,flag:m.other_active_grant_same_label,"+
      "unique:m.label_unique_in_organization,granted:data.grants.some(g=>g.membership_id===m.membership_id)});"+
      "}if(!data.has_more)break;after=data.next_cursor;}return {found,pages}}",
      largeMemberOrg.id,JSON.stringify(twoGrantedNamesakes.map(m=>m.id)))
    assert.deepEqual(collisionPages.pages,[200,200,200,200],
      "Owner protected GET must read all four pages after label collision")
    assert.deepEqual(collisionPages.found.map((m:any)=>[m.flag,m.unique,m.granted]),
      [[true,false,true],[true,false,true]],
      "Two active same-label grants must be marked ambiguous across all pages")
    // Navigate page 3 -> 2 -> 1, test the first Member; page 1 -> 4
    // for the other. Do not alter DOM option disabled status in tests.
    for(let i=0;i<2;i++){
      await browser.click("#store-draft-grants-newer")
      await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
        "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length===30")
    }
    for(let index=0;index<4;index++){
      if(index===3){
        await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
          "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length===11")
      }
      if(index===0||index===3){
        await browser.click("#store-draft-grants-refresh")
        await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
          "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length==="+
          (index===3?11:30))
        const selected=index===0?twoGrantedNamesakes[0]:twoGrantedNamesakes[1]
        const decision=await browser.eval(
          "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options,"+
          "o=>({value:o.value,disabled:o.disabled,text:o.textContent}))")
        const option=decision.find((o:any)=>o.value===selected.id)
        assert.equal(option?.disabled,true,
          "Wrong-person individual revoke must be disabled on every page")
        assert.ok(option.text.includes("birden fazla etkin izin"),
          "Owner must see why conflicting grants are not individually revocable")
        const before=browser.http.filter((h:any)=>
          h.path==="/organization/store-draft-permissions"&&h.method==="POST").length
        await browser.eval("(()=>{const select=document.querySelector("+
          "'#store-draft-grants-form select[name=membership_id]');"+
          "select.value="+JSON.stringify(selected.id)+";"+
          "select.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
        assert.equal(await browser.eval(
          "document.querySelector('#store-draft-grants-form button[value=revoke]').disabled"),
          true,"User cannot submit ambiguous individual revoke")
        await browser.click("#store-draft-grants-form button[value=revoke]")
        assert.equal(browser.http.filter((h:any)=>
          h.path==="/organization/store-draft-permissions"&&h.method==="POST").length,before,
          "Disabled ambiguous revoke must send zero POST requests")
      }
      if(index<3){
        await browser.click("#store-draft-grants-older")
        await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
          "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length==="+
          (index===2?11:30))
      }
    }
    const deniedAmbiguous=await browser.callFunction(
      "async function(org,jsonIds){const ids=JSON.parse(jsonIds);"+
      "const session=await(await fetch('/personal/session')).json();"+
      "const result=[];for(const id of ids){const r=await fetch('/organization/store-draft-permissions',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'revoke',organization_id:org,membership_id:id})});"+
      "result.push(r.status)}return result}",largeMemberOrg.id,
      JSON.stringify(twoGrantedNamesakes.map(m=>m.id)))
    assert.deepEqual(deniedAmbiguous,[403,403],
      "Even a direct Owner POST may not silently revoke the wrong namesake")
    const surviving=await q(`select person_id,count(*)::int n
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=any($2::text[])
        and revoked_at is null group by person_id order by person_id`,
      [largeMemberOrg.id,twoGrantedNamesakes.map(m=>m.person_id)])
    assert.equal(surviving.length,2)
    assert.ok(surviving.every((m:any)=>m.n===1),
      "Rejected ambiguous revocations must leave both original grants intact")
    const onlyGrantAudits=await q(`select e.action,count(*)::int n
      from da_audit_event e join da_audit_outbox x
        on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.target_id=any($2::text[])
        and e.resource='store-draft-permission'
      group by e.action order by e.action`,
      [largeMemberOrg.id,twoGrantedNamesakes.map(m=>m.person_id)])
    assert.deepEqual(onlyGrantAudits,[{
      action:"organization.store_draft_permission_granted",n:2
    }],"Two original grants but zero erroneous revoke audit/outbox")
    assert.equal((await q(`select count(*)::int n
      from da_store_application where organization_id=$1`,
      [largeMemberOrg.id]))[0].n,0,
      "Ambiguous permission handling must never create a Seller")

    // Real registration requires a mobile phone and invitation requires email.
    // Earlier fixtures deliberately lacked BOTH contacts; prove that an
    // existing distinct Person mobile restores a single Member's revoke,
    // without adding another table, granting anyone access, or mass-revoking.
    const employeeMobiles=["+905550010001","+905550010002"]
    for(let i=0;i<2;i++)await q(
      "update da_person set mobile_phone=$1,mobile_version=1 where id=$2",
      [employeeMobiles[i],twoGrantedNamesakes[i].person_id])
    const restoredContacts=await browser.callFunction(
      "async function(org,jsonIds){const ids=JSON.parse(jsonIds);"+
      "let after='',found=[],pages=[];for(let i=0;i<5;i++){"+
      "const r=await fetch('/organization/store-draft-permissions?organization_id='+"+
      "encodeURIComponent(org)+(after?'&after='+encodeURIComponent(after):''));"+
      "const data=await r.json();pages.push(r.status);"+
      "for(const m of data.members){if(ids.includes(m.membership_id))"+
      "found.push({id:m.membership_id,phone:m.mobile_phone,"+
      "flag:m.other_active_grant_same_label,unique:m.label_unique_in_organization,"+
      "granted:data.grants.some(g=>g.membership_id===m.membership_id)});"+
      "}if(!data.has_more)break;after=data.next_cursor;}return {found,pages}}",
      largeMemberOrg.id,JSON.stringify(twoGrantedNamesakes.map(m=>m.id)))
    assert.deepEqual(restoredContacts.pages,[200,200,200,200])
    assert.deepEqual(restoredContacts.found.map((m:any)=>
      [m.phone,m.flag,m.unique,m.granted]),[
      [employeeMobiles[0],false,true,true],
      [employeeMobiles[1],false,true,true]
    ],"Two same-name Members with distinct recorded mobile numbers are individually selectable")

    // On page four the Owner intentionally selects only the second Member.
    await browser.click("#store-draft-grants-refresh")
    await browser.wait("!document.getElementById('store-draft-grants-panel').hidden && "+
      "document.querySelector('#store-draft-grants-form select[name=membership_id]').options.length===11")
    const targetEmployee=twoGrantedNamesakes[1]
    const candidates=await browser.eval(
      "Array.from(document.querySelector('#store-draft-grants-form select[name=membership_id]').options,"+
      "o=>({value:o.value,text:o.textContent,disabled:o.disabled}))")
    const candidate=candidates.find((c:any)=>c.value===targetEmployee.id)
    assert.equal(candidate?.disabled,false,
      "The intended same-name Member is individually selectable with a different mobile")
    assert.ok(candidate?.text.includes(employeeMobiles[1]),
      "The Owner sees the intended Member's phone before the single-person revoke")
    await browser.eval("(()=>{const select=document.querySelector("+
      "'#store-draft-grants-form select[name=membership_id]');"+
      "select.value="+JSON.stringify(targetEmployee.id)+";"+
      "select.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
    await browser.wait("!document.querySelector('#store-draft-grants-form button[value=revoke]').disabled")
    await browser.click("#store-draft-grants-form button[value=revoke]")
    await until(async()=>(await q(`select count(*)::int n
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2 and revoked_at is not null`,
      [largeMemberOrg.id,targetEmployee.person_id]))[0].n===1,
      19000,"Only the selected same-name Member's grant is revoked")
    const finalGrants=await q(`select person_id,
      count(*) filter(where revoked_at is null)::int active,
      count(*) filter(where revoked_at is not null)::int revoked
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=any($2::text[])
      group by person_id`,
      [largeMemberOrg.id,twoGrantedNamesakes.map(m=>m.person_id)])
    assert.deepEqual(
      finalGrants.map((g:any)=>[g.person_id,g.active,g.revoked]).sort((a:any,b:any)=>a[0].localeCompare(b[0])),
      [[twoGrantedNamesakes[0].person_id,1,0],[twoGrantedNamesakes[1].person_id,0,1]]
        .sort((a:any,b:any)=>a[0].localeCompare(b[0])),
      "The other same-name Member must retain the original active grant")
    const revokeAudits=await q(`select e.target_id
      from da_audit_event e join da_audit_outbox x
        on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.action='organization.store_draft_permission_revoked'
        and e.target_id=any($2::text[])`,
      [largeMemberOrg.id,twoGrantedNamesakes.map(m=>m.person_id)])
    assert.deepEqual(revokeAudits,[{target_id:targetEmployee.person_id}],
      "Only the intended Person has a canonical revoke audit/outbox")
    assert.equal((await q("select count(*)::int n from da_store_application where organization_id=$1",
      [largeMemberOrg.id]))[0].n,0,"A contact-based revoke never starts native Seller submission")
    process.stdout.write(
      "PASS B22 Chrome: same-name active Members with distinct canonical mobiles on pages 1 and 4: Owner revokes only selected page-4 member, other grant remains; exactly one revoke audit/outbox, zero Seller\n")

    await browser.select(organizations[0].name,"owner")
    process.stdout.write("PASS B22 Chrome: two existing active grants with identical later name across page 1 and 4: no ambiguous individual revoke UI/HTTP/audit, both grants intact, zero Seller\n")
    process.stdout.write("PASS B22 Chrome: 101 active Members; cross-page identical no-invite names disabled, zero unauthorized grants/audit/outbox, unrelated Organization ignored; last identifiable Member grant/revoke and uncertain POST recovery, audit/outbox, foreign Person 403, invalid cursor 400, zero Seller\n")

    // B was originally an isolated no-phone fixture. Restore a standard
    // current contact for the distinct existing Member rejoin test.
    await q("update da_person set mobile_phone=$1,mobile_version=1 where id=$2",
      ["+905551888888",B.person])
    // Distinct disposable Organization: a grant from an ended membership
    // cannot revive when the same Person rejoins; the Owner must explicitly
    // authorize the NEW membership. Preserve both source audits and history.
    const [rejoinOrg]=await foundation.createOrganizations([{
      name:"B22 Rejoin "+rand,status:"active"
    }])
    const [rejoinOwner,rejoinOld]=await foundation.createMemberships([
      {organization_id:rejoinOrg.id,person_id:A.person,role:"owner",
       status:"active",protected_owner:true},
      {organization_id:rejoinOrg.id,person_id:B.person,role:"member",
       status:"active",protected_owner:false}
    ])
    assert.ok(rejoinOwner.id&&rejoinOld.id)
    await browser.send("Page.bringToFront")
    await browser.send("Page.reload",{ignoreCache:true})
    await browser.wait("Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent==="+
      JSON.stringify(rejoinOrg.name+" — owner")+")")
    await browser.select(rejoinOrg.name,"owner")
    const grantRejoin=async(membershipId:string)=>browser.callFunction(
      "async function(org,id){const session=await(await fetch('/personal/session')).json();"+
      "const response=await fetch('/organization/store-draft-permissions',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'grant',organization_id:org,membership_id:id})});"+
      "return {status:response.status,body:await response.json()}}",
      rejoinOrg.id,membershipId)
    const firstRejoinGrant=await grantRejoin(rejoinOld.id)
    assert.equal(firstRejoinGrant.status,200)
    assert.equal(firstRejoinGrant.body.status,"active")
    const ended=await browser.callFunction(
      "async function(org,id){const session=await(await fetch('/personal/session')).json();"+
      "const response=await fetch('/organization/memberships',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({organization_id:org,membership_id:id})});"+
      "return {status:response.status,body:await response.json()}}",
      rejoinOrg.id,rejoinOld.id)
    assert.equal(ended.status,200,"Real Owner revokes the Member using existing membership API")
    const endedRows=await q(`select status,revoked_at from da_organization_membership
      where id=$1`,[rejoinOld.id])
    assert.equal(endedRows.length,1)
    assert.equal(endedRows[0].status,"revoked")
    assert.ok(endedRows[0].revoked_at)
    // An ended membership must still receive its own private revocation
    // receipt. It must NOT regain company access or expose its former name.
    const exitNoticeRecords=await q(`select n.id from da_notification_receipt n
      join da_audit_event a on a.id=n.audit_event_id
      where n.person_id=$1 and a.organization_id=$2
        and a.action='organization.store_draft_permission_revoked'
        and a.new_values->>'source'='membership_exit'`,[B.person,rejoinOrg.id])
    assert.equal(exitNoticeRecords.length,1,
      "Membership exit must persist one personal revocation receipt")
    const exitNoticeId=exitNoticeRecords[0].id
    await reviewer.send("Page.bringToFront")
    reviewer.phase="member-exit-personal-notice"
    const personalSessionAfterExit=await reviewer.callFunction(
      "async function(){return (await fetch('/personal/session')).status}")
    // KM-15 (#780, scoped): entering revoked bumps the Person security
    // epoch ONLY when no active membership remains anywhere. This
    // reviewer still owns other active Organizations, so the personal
    // session legitimately survives (multi-org model, #217) while the
    // revoked scope fails closed; the receipt stays readable. The
    // last-membership epoch termination is proven by the KM-22 harness.
    assert.equal(personalSessionAfterExit,200,
      "Scoped KM-15: revocation with remaining active memberships keeps the personal session")
    // Reload the real former Member on a stale Organization-specific URL.
    // Company authorization must still fail, but the personal bell must
    // return as an unscoped Person resource, not require the old membership.
    await reviewer.send("Page.bringToFront")
    await reviewer.wait("document.visibilityState==='visible'")
    await reviewer.send("Page.navigate",{url:reviewer.origin+"/personal?organization="+encodeURIComponent(rejoinOrg.id)})
    try{
      await reviewer.wait("location.pathname==='/personal' && location.search==='' && !document.getElementById('notification-bell').hidden")
    }catch{
      // Diagnostic is intentionally bounded to booleans and HTTP status codes:
      // no Person, Organization identifiers, page text, tokens or credentials.
      const safeState=await reviewer.eval("({queryPresent:!!location.search,documentHidden:document.hidden,loginHidden:document.getElementById('login').hidden,workspaceHidden:document.getElementById('workspace').hidden,bellHidden:document.getElementById('notification-bell').hidden})")
      const safeHttp=reviewer.http.filter((h:any)=>
        ['/personal','/personal/session','/personal/organizations',
         '/organization/notifications','/personal/links'].includes(h.path))
        .slice(-12).map((h:any)=>({path:h.path,status:h.status}))
      throw Error("B22 member exit personal inbox UI not ready: "+
        JSON.stringify({safeState,safeHttp}))
    }
    await reviewer.click("#notification-bell")
    await reviewer.wait("document.getElementById('notification-list').textContent.includes('Mağaza taslağı hazırlama izni kaldırıldı')")
    const exitedInboxText=String(await reviewer.eval("document.getElementById('notification-list').textContent"))
    assert.equal(exitedInboxText.includes(rejoinOrg.name),false,
      "Former Member's private bell must not reveal exited Organization name")
    const exitFeed=await reviewer.callFunction(
      "async function(){const r=await fetch('/organization/notifications');return {status:r.status,body:await r.json()}}")
    assert.equal(exitFeed.status,200)
    const exitNotice=exitFeed.body.notifications.find((n:any)=>n.id===exitNoticeId)
    assert.ok(exitNotice,"Former Member must see personal exit notification")
    assert.equal(exitNotice.title,"Mağaza taslağı hazırlama izni kaldırıldı")
    assert.equal(exitNotice.context,null,
      "Former Organization identity must not cross exited membership boundary")
    assert.equal(await reviewer.callFunction(
      "async function(org){return (await fetch('/organization/notifications?organization='+encodeURIComponent(org))).status}",
      rejoinOrg.id),403,
      "Former Member must not recover scoped Organization notifications")
    await browser.send("Page.bringToFront")
    assert.equal(await browser.callFunction(
      "async function(id){const s=await(await fetch('/personal/session')).json();const r=await fetch('/organization/notifications',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({id})});return r.status}",exitNoticeId),403,
      "Even a protected Owner must not read another Person's private receipt")
    await reviewer.send("Page.bringToFront")
    const exitRead=await reviewer.callFunction(
      "async function(id){const s=await(await fetch('/personal/session')).json();const r=await fetch('/organization/notifications',"+
      "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
      "body:JSON.stringify({id})});return r.status}",exitNoticeId)
    assert.equal(exitRead,200,"Recipient can mark ended-membership notice as read")
    const [exitReadRow]=await q(`select read_at from da_notification_receipt where id=$1`,[exitNoticeId])
    assert.ok(exitReadRow.read_at,"Private notification read must persist")
    await browser.send("Page.bringToFront")
    // Synthetic isolated reactivation mirrors the existing unique
    // Person/Organization membership identity. The re-acceptance workflow
    // itself is outside this focused authorization regression.
    const restored=await q(`update da_organization_membership
      set status='active',revoked_at=null,updated_at=clock_timestamp()
      where id=$1 and status='revoked' and protected_owner=false
      returning id`,[rejoinOld.id])
    assert.equal(restored.length,1)
    assert.equal((await q(`select count(*)::int n from da_organization_store_draft_permission
      where membership_id=$1 and revoked_at is null`,[rejoinOld.id]))[0].n,0,
      "An invitation restoring the same membership ID cannot revive stale draft authority")
    const secondRejoinGrant=await grantRejoin(rejoinOld.id)
    assert.equal(secondRejoinGrant.status,200,
      "Owner must explicitly grant a reactivated membership new Store draft permission")
    assert.equal(secondRejoinGrant.body.status,"active")
    assert.notEqual(secondRejoinGrant.body.grant_id,firstRejoinGrant.body.grant_id)
    const rejoinRows=await q(`select id,membership_id,revoked_at
      from da_organization_store_draft_permission
      where organization_id=$1 and person_id=$2 order by created_at,id`,
      [rejoinOrg.id,B.person])
    assert.equal(rejoinRows.length,2)
    assert.equal(rejoinRows.filter((row:any)=>row.revoked_at===null).length,1)
    assert.equal(rejoinRows.find((row:any)=>row.id===firstRejoinGrant.body.grant_id)?.revoked_at!==null,true)
    assert.equal(rejoinRows.find((row:any)=>row.id===secondRejoinGrant.body.grant_id)?.revoked_at,null)
    assert.ok(rejoinRows.every((row:any)=>row.membership_id===rejoinOld.id),
      "The canonical Organization membership ID is reused; the authority grant ID is not")
    const rejoinAudits=await q(`select e.action from da_audit_event e
      join da_audit_outbox x on x.source_audit_event_id=e.id
      where e.organization_id=$1 and e.target_id=$2
      and e.resource='store-draft-permission'
      order by e.occurred_at,e.id`,[rejoinOrg.id,B.person])
    assert.deepEqual(rejoinAudits.map((row:any)=>row.action).sort(),[
      "organization.store_draft_permission_granted",
      "organization.store_draft_permission_granted",
      "organization.store_draft_permission_revoked"
    ])
    await browser.select(organizations[0].name,"owner")
    process.stdout.write("PASS B22 Chrome/PG16: revoked Member loses draft grant atomically; synthetic same-membership reactivation grants no automatic right; fresh Owner grant and canonical audit/outbox verified\n")

    // This is the very same task-created membership whose Owner authority
    // was removed above; do not create a duplicate Person/Organization row.
    const alphaMember=temporaryNotificationCoOwner
    await verifyMembershipNonDisclosure({organizationId:organizations[0].id,
      activeId:alphaMember.id,foreignId:betaAdminMembership.id,personId:B.person,
      browser:reviewer,foundation,q})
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
    if(chromeCoreShard==="q1-q2"){
      process.stdout.write("\nPASS Chrome Core shard q1-q2 complete at measured 50% boundary\n")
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
