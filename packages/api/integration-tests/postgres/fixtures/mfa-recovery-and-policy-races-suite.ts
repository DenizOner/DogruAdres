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

export async function runMfaRecoveryAndPolicyRacesSuite(input: Record<string, any>): Promise<any> {
  const {
    browser, q, until, foundation, organizations, alphaMember, ownerStoreId, A, B,
    rand, native, primary, memberships, stores, products, crt, host, binding, cookie,
    betaAdminMembership, bMemberEmail, bMemberPassword, bMemberMfa, bMemberEnrollCounter,
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
    secondGammaOwnerId, sales, region, certificate, applicationName, applicationId,
    sameRequest, groupInput, groupChange, companyRight, choice, candidate, reviewer,
      assertWcag22AxeInChrome, auth, browsers, completePendingB22CustomerSignupFixture, container, nativeCustomer, otp, priceGroup, runForeignHistoricalOrderCheck,
  } = input
    // B-01: real native MFA recovery versus a failed Foundation outbox.
    // Only isolated random disposable B22 CI PG16; no real user or prod path.
    const recoveryIdentity=await q(
      "select auth_identity_id from da_login_binding where person_id=$1 and actor_type='user' and revoked_at is null",
      [B.person])
    assert.equal(recoveryIdentity.length,1)
    const enabledFactors=await auth.listAuthMfa(
      {auth_identity_id:recoveryIdentity[0].auth_identity_id,status:"enabled"},{take:2})
    assert.equal(enabledFactors.length,1,"B22 Person B must have one live TOTP factor")
    const nativeRecoveryPost=async()=>reviewer.eval(
      "(async()=>{const sr=await fetch('/personal/session');"+
      "if(sr.status!==200)return {status:sr.status,body:{}};"+
      "const session=await sr.json();"+
      "const response=await fetch('/personal/mfa/manage',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'recovery_codes'})});"+
      "return {status:response.status,body:await response.json()}})()")
    const recoveryAuditCount=async()=>Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='mfa.recovery_codes_generated'",
      [B.person]))[0].n)
    const recoveryOutboxCount=async()=>Number((await q(
      "select count(*)::int n from da_security_outbox x join da_audit_event e on e.id=x.audit_event_id where e.actor_person_id=$1 and e.action='mfa.recovery_codes_generated'",
      [B.person]))[0].n)
    const beforeRecovery=await recoveryAuditCount()
    assert.equal(await recoveryOutboxCount(),beforeRecovery)
    const positiveRecovery=await nativeRecoveryPost()
    assert.equal(positiveRecovery.status,200,"Actual Medusa recovery generation must succeed")
    assert.equal(positiveRecovery.body.sessions_revoked,false)
    assert.equal(positiveRecovery.body.recovery_codes?.length,10)
    assert.equal(new Set(positiveRecovery.body.recovery_codes).size,10)
    assert.equal(await recoveryAuditCount(),beforeRecovery+1)
    assert.equal(await recoveryOutboxCount(),beforeRecovery+1)
    // Test-only PG DDL forces only the MFA recovery audit outbox insert to fail.
    // Real native Auth operation runs first in its own module transaction.
    await q("create function b22_mfa_outbox_fault_v1() returns trigger language plpgsql as $b22$ begin if exists(select 1 from da_audit_event e where e.id=NEW.audit_event_id and e.action='mfa.recovery_codes_generated') then raise exception 'B22 forced recovery outbox failure'; end if; return NEW; end $b22$")
    let installedRecoveryFault=false
    try{
      await q("create trigger b22_mfa_outbox_fault_v1 before insert on da_security_outbox for each row execute function b22_mfa_outbox_fault_v1()")
      installedRecoveryFault=true
      const uncertainRecovery=await nativeRecoveryPost()
      assert.equal(uncertainRecovery.status,503,
        "No HTTP success when the native operation precedes a failed Foundation audit")
      assert.match(uncertainRecovery.body?.message??"",/INDETERMINATE/)
      assert.equal(Object.prototype.hasOwnProperty.call(uncertainRecovery.body,"recovery_codes"),false)
      assert.equal(await recoveryAuditCount(),beforeRecovery+1,
        "Audit write must roll back when its security outbox insert fails")
      assert.equal(await recoveryOutboxCount(),beforeRecovery+1)
      assert.equal(await reviewer.eval(
        "(async()=> (await fetch('/personal/session')).status)()"),200,
        "Recovery generation is not factor disable; full session remains valid")
      process.stdout.write("PASS B-01 native MFA recovery: real Medusa success writes Foundation audit/outbox; forced post-native outbox failure returns INDETERMINATE 503, no code disclosure or false audit\n")
    }finally{
      if(installedRecoveryFault)
        await q("drop trigger b22_mfa_outbox_fault_v1 on da_security_outbox")
      await q("drop function b22_mfa_outbox_fault_v1()")
    }

    // B-01 MFA disable: use only an existing B22 CI synthetic browser and PG16.
    // Supported platform policy and recovery-code HTTP flows create a real
    // current full session; no direct synthetic epoch/version manipulation.
    const freshDisableCodes=await nativeRecoveryPost()
    assert.equal(freshDisableCodes.status,200,
      "Real recovery API must refresh B's codes after the earlier fault")
    assert.equal(freshDisableCodes.body.recovery_codes?.length,10)
    const disableCodes=freshDisableCodes.body.recovery_codes as string[]
    const reloginWithRecovery=async(code:string)=>{
      // End the still-active old browser session via the real CSRF logout
      // route, if any (a lock would keep it unlockable, not end it).
      const lock=await reviewer.eval("(async()=>{"+
        "const session=await fetch('/personal/session');"+
        "if(session.status!==200)return session.status;"+
        "const value=await session.json();"+
        "const response=await fetch('/personal/session',{method:'DELETE',"+
        "headers:{'x-csrf-token':value.csrf_token}});return response.status})()")
      assert.ok([200,401,403].includes(lock),"Only actual expired or explicitly closed prior session")
      await reviewer.send("Page.bringToFront")
      await reviewer.wait("document.visibilityState==='visible'")
      await reviewer.eval("window.__b22ReloadMarker=true")
      await reviewer.send("Page.reload",{ignoreCache:true})
      await reviewer.wait("window.__b22ReloadMarker!==true && document.readyState==='complete' && document.getElementById('login').hidden===false && typeof document.getElementById('login').onsubmit==='function'")
      await reviewer.input("#login input[name=email]",B.email)
      await reviewer.input("#login input[name=password]",B.password)
      await reviewer.click("#login button")
      await reviewer.wait("document.getElementById('challenge').hidden===false")
      assert.equal(await reviewer.eval("(()=>{const select=document.querySelector('#challenge select[name=method]');select.value='recovery_code';select.dispatchEvent(new Event('change',{bubbles:true}));return select.value})()"),"recovery_code")
      await reviewer.input("#challenge input[name=code]",code)
      await reviewer.click("#challenge button")
      await reviewer.wait("document.getElementById('workspace').hidden===false")
      assert.equal(await reviewer.eval("(async()=> (await fetch('/personal/session')).status)()"),200)
    }
    // Reauthenticate just before the true platform-mode transition to
    // avoid claiming an old stale strong-proof as current authority.
    await reloginWithRecovery(disableCodes[0])
    const [existingMfaPolicy]=await q(
      "select version,platform_mode from da_mfa_policy where id='current'")
    assert.ok(!existingMfaPolicy||existingMfaPolicy.platform_mode==="required",
      "B22 default policy must not silently change before this probe")
    const staffMfaId="da_staff_mfa_"+rand
    await q("insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values($1,$2,'security.mfa.manage','platform',$2,'B22 disposable native MFA policy fixture')",[staffMfaId,B.person])
    const policyVersion=Number(existingMfaPolicy?.version??0)
    const policyResponse=await reviewer.eval(
      "(async()=>{const sr=await fetch('/personal/session');"+
      "if(sr.status!==200)return {status:sr.status};"+
      "const session=await sr.json();"+
      "const response=await fetch('/personal/mfa',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'platform',platform_mode:'optional',expected_version:"+policyVersion+"})});"+
      "return {status:response.status}})()")
    assert.equal(policyResponse.status,200,
      "Real task-only staff grant + authenticated MFA mode transition required")
    const [optionalPolicy]=await q(
      "select version,platform_mode from da_mfa_policy where id='current'")
    assert.equal(optionalPolicy.platform_mode,"optional")
    assert.equal(Number(optionalPolicy.version),policyVersion+1)
    // A changed platform MFA revision must invalidate the previous session.
    assert.equal(await reviewer.eval(
      "(async()=> (await fetch('/personal/session')).status)()"),401)
    await reloginWithRecovery(disableCodes[1])
    let preDisableCookie=await reviewer.token()
    assert.match(preDisableCookie??"",/^[A-Za-z0-9_-]{43}$/)
    const disableBeforeAudit=Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='mfa.native_factor_disabled'",
      [B.person]))[0].n)
    // B-01 double fault: BOTH the native-disable and all-session-revocation
    // outbox writes are rejected by a test-only PG16 trigger. A secure flow
    // must abort BEFORE mutating the actual native MFA factor.
    let epochBeforeDisable=Number((await q(
      "select epoch from da_person_security where person_id=$1",[B.person]))[0].epoch)
    const countLogoutAudit=async()=>Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='session.all_revoked'",[B.person]))[0].n)
    const countLogoutOutbox=async()=>Number((await q(
      "select count(*)::int n from da_security_outbox x join da_audit_event e on e.id=x.audit_event_id where e.actor_person_id=$1 and e.action='session.all_revoked'",[B.person]))[0].n)
    let logoutAuditBefore=await countLogoutAudit()
    let logoutOutboxBefore=await countLogoutOutbox()
    assert.equal(logoutAuditBefore,logoutOutboxBefore)
    const oldCookieStatus=async()=>new Promise<number>((resolve,reject)=>{
      const request=tlsRequest(host+"/personal/session",{
        method:"GET",ca:readFileSync(crt),
        headers:{cookie:"da_session="+preDisableCookie}
      },response=>{response.resume();response.on("end",()=>resolve(response.statusCode??0))})
      request.on("error",reject)
      request.setTimeout(10000,()=>request.destroy(Error("MFA disable old cookie timed out")))
      request.end()
    })
    assert.equal(await oldCookieStatus(),200)
    const enabledFactorList=async()=>auth.listAuthMfa(
      {auth_identity_id:recoveryIdentity[0].auth_identity_id,status:"enabled"},{take:2})
    const nativeDisablePost=async()=>reviewer.eval(
      "(async()=>{const sr=await fetch('/personal/session');"+
      "if(sr.status!==200)return {status:sr.status,body:{}};"+
      "const session=await sr.json();"+
      "const response=await fetch('/personal/mfa/manage',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
      "body:JSON.stringify({action:'disable',method:'recovery_code',code:"+JSON.stringify(disableCodes[2])+"})});"+
      "return {status:response.status,body:await response.json()}})()")
    let disableFunctionInstalled=false,disableTriggerInstalled=false
    try{
      await q("create function b22_mfa_disable_outbox_fault_v1() returns trigger language plpgsql as $b22$ begin if exists(select 1 from da_audit_event e where e.id=NEW.audit_event_id and e.action in ('mfa.native_factor_disabled','session.all_revoked')) then raise exception 'B22 forced MFA disable and revocation outbox failures'; end if; return NEW; end $b22$")
      disableFunctionInstalled=true
      await q("create trigger b22_mfa_disable_outbox_fault_v1 before insert on da_security_outbox for each row execute function b22_mfa_disable_outbox_fault_v1()")
      disableTriggerInstalled=true
      const denied=await nativeDisablePost()
      assert.equal(denied.status,503,
        "Broken Foundation precommit must not allow the native factor operation")
      assert.equal(denied.body?.message,"Service unavailable",
        "Native MFA was never attempted, so this is not a native INDETERMINATE outcome")
      assert.equal((await enabledFactorList()).length,1,
        "The original native factor MUST remain enabled after both outbox failures")
      assert.equal(await oldCookieStatus(),200,
        "Precommit failure preserves only the original MFA-protected session")
      assert.equal(await reviewer.eval(
        "(async()=> (await fetch('/personal/session')).status)()"),200)
      assert.equal(Number((await q(
        "select epoch from da_person_security where person_id=$1",[B.person]))[0].epoch),epochBeforeDisable)
      assert.equal(await countLogoutAudit(),logoutAuditBefore)
      assert.equal(await countLogoutOutbox(),logoutOutboxBefore)
      assert.equal(Number((await q(
        "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='mfa.native_factor_disabled'",
        [B.person]))[0].n),disableBeforeAudit)
      process.stdout.write("PASS B-01 MFA double-outbox failure: no native disable, original TOTP/session intact, no partial Foundation audit or epoch change\n")
      // Second boundary: a successful precommit, true Medusa native disable,
      // then a failing COMPLETION audit. Revocation must remain committed.
      await q("drop trigger b22_mfa_disable_outbox_fault_v1 on da_security_outbox")
      disableTriggerInstalled=false
      await q("drop function b22_mfa_disable_outbox_fault_v1()")
      disableFunctionInstalled=false
      // B-01 real policy race: an authorized independent A staff login sets
      // platform MFA to REQUIRED only AFTER B's audited revoke precommit,
      // while B's original HTTPS disable request is still in flight.
      // No direct database policy update or mocked native MFA response.
      const [staffAIdentity]=await q(
        "select auth_identity_id from da_login_binding where person_id=$1 and actor_type='user' and revoked_at is null",
        [A.person])
      assert.ok(staffAIdentity?.auth_identity_id)
      const {codes:staffCodes}=await auth.generateAuthMfaRecoveryCodes({
        auth_identity_id:staffAIdentity.auth_identity_id,count:10})
      assert.equal(staffCodes?.length,10)
      const staffGrantId="da_staff_mfa_race_"+rand
      await q("insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason) values($1,$2,'security.mfa.manage','platform',$2,'B22 disposable independent MFA policy race actor')",
        [staffGrantId,A.person])
      // Only classify observed Chrome requests in this disposable A recovery
      // path. The Browser never writes Cookie, token or digest into the log.
      browser.captureSessionProof=true
      const loginStaffA=async(recoveryCode:string)=>{
        // These are repeated independent strong logins in a single real CI
        // suite. Respect the SERVER's existing per-minute 10/60 abuse caps:
        // never bypass, reset or directly write their persisted counters.
        const subject="subject:"+createHash("sha256").update(A.email.toLowerCase()).digest("hex")
        await until(async()=>{
          const [budget]=await q(
            "select coalesce((select attempts from da_login_attempt where bucket=$1 and minute=floor(extract(epoch from clock_timestamp())/60)),0)::int subject_attempts, coalesce((select max(attempts) from da_login_attempt where bucket like 'address:%' and minute=floor(extract(epoch from clock_timestamp())/60)),0)::int address_attempts",
            [subject])
          if(Number(budget.subject_attempts)>=9||Number(budget.address_attempts)>=58){
            await new Promise<void>(resolve=>setTimeout(resolve,900))
            return false
          }
          return true
        },70000,"B22 task-only Staff A genuine login rate window")
        // load() intentionally conceals personal data in a hidden tab.
        // Native Staff recovery login is a *visible* Chrome user journey,
        // independent of the earlier Gamma Owner revocation browser focus.
        await browser.send("Page.bringToFront")
        await browser.wait("document.visibilityState==='visible'")
        // Manual lock keeps the session unlockable on the canonical lock
        // screen; this scenario requires a FRESH strong login, so close
        // any locked session via the real lock-route DELETE (logout
        // semantics) and return to the anonymous /personal login form.
        await browser.eval("(async()=>{await fetch('/personal/lock',{method:'DELETE',credentials:'same-origin'})})()")
        await browser.send("Page.navigate",{url:browser.origin+"/personal"})
        // Page.reload may return before the inline submit handler is installed.
        // A native HTML submit could otherwise bypass the intended POST/CDP
        // observation (and disclose credentials in URL query parameters).
        await browser.wait(`document.readyState==='complete' &&
          document.getElementById('login').hidden===false &&
          typeof document.getElementById('login').onsubmit==='function' &&
          document.querySelector('#login button').disabled===false`)
        // Repeated same-profile logins must not append to browser-restored
        // form values. This is the browser's ordinary "clear form" action.
        await browser.eval("document.getElementById('login').reset()")
        await browser.input("#login input[name=email]",A.email)
        await browser.input("#login input[name=password]",A.password)
        const beforeLogin=browser.http.filter((row:any)=>
          row.method==="POST"&&row.path==="/personal/session").length
        await browser.click("#login button")
        try{
          await until(async()=>browser.http.filter((row:any)=>
            row.method==="POST"&&row.path==="/personal/session").length>beforeLogin,
            10000,"Real Staff A /personal/session HTTP result")
        }catch{
          // Status-only investigation: never publish input values, tokens,
          // cookies, recovery codes, bodies, origins or full request URLs.
          const dom=await browser.eval(`(()=>{
            const form=document.getElementById('login')
            return {ready:document.readyState,visible:!form.hidden,
              bound:typeof form.onsubmit==='function',
              valid:form.checkValidity(),
              disabled:form.querySelector('button').disabled,
              pageVisible:document.visibilityState==='visible'}
          })()`)
          const recent=browser.http.filter((row:any)=>
            ["/personal/session","/personal/challenge"].includes(row.path))
            .slice(-5).map((row:any)=>({method:row.method,path:row.path,status:row.status}))
          throw Error("B22 Staff A login response not observed: "+JSON.stringify({dom,recent}))
        }
        const loginResponse=browser.http.filter((row:any)=>
          row.method==="POST"&&row.path==="/personal/session").at(-1)
        assert.equal(loginResponse?.status,202,
          "Real strong-MFA challenge must begin with HTTP 202, not throttled or bypassed")
        await browser.wait("document.getElementById('challenge').hidden===false")
        await assertWcag22AxeInChrome(browser,"#challenge","mfa-challenge-visible")
        assert.equal(await browser.eval("(()=>{const s=document.querySelector('#challenge select[name=method]');s.value='recovery_code';s.dispatchEvent(new Event('change',{bubbles:true}));return s.value})()"),"recovery_code")
        await browser.input("#challenge input[name=code]",recoveryCode)
        const recoveryHttpBefore=browser.http.filter((row:any)=>
          row.method==="POST"&&row.path==="/personal/challenge").length
        await browser.click("#challenge button")
        // An unrelated test Chrome tab can gain foreground during MFA
        // recovery. Re-focus the real signed-in tab and let the shipped
        // visibilitychange handler reload its private scope; never set
        // document.hidden or workspace.hidden directly.
        await browser.send("Page.bringToFront")
        await browser.wait("document.visibilityState==='visible'")
        // Distinguish actual native recovery rejection from subsequent UI
        // rendering/session failures. Never log or return a recovery code.
        await until(async()=>browser.http.filter((row:any)=>
          row.method==="POST"&&row.path==="/personal/challenge").length>recoveryHttpBefore,
          10000,"B22 Staff A native recovery POST settled")
        const recoveryHttp=browser.http.filter((row:any)=>
          row.method==="POST"&&row.path==="/personal/challenge").at(-1)
        assert.equal(recoveryHttp?.status,200,
          "B22 Staff A native MFA recovery HTTP must succeed before showing workspace")
        try{
          await browser.wait("document.getElementById('workspace').hidden===false")
        }catch{
          // Safe diagnosis: HTTP statuses and visibility ONLY. No Person
          // identifier, cookie, password, recovery code, or response body.
          const safe=browser.http.filter((row:any)=>
            ["/personal/challenge","/personal/session","/personal/organizations"]
              .includes(row.path)).slice(-8).map((row:any)=>
                ({method:row.method,path:row.path,status:row.status}))
          const visibility=await browser.eval("document.visibilityState")
          // Only fixed boolean/status categories; never output private Person,
          // Organization, cookies, MFA material or response bodies.
          const ui=await browser.eval(`({
            loginVisible:!document.getElementById('login').hidden,
            workspaceVisible:!document.getElementById('workspace').hidden,
            scopeLoaded:loadedScope!=='',
            observing:observing,
            selectedOrganization:location.pathname.startsWith('/organization/')||!!new URLSearchParams(location.search).get('organization'),
            statusKind:document.getElementById('status').textContent.includes('Erişim yeniden doğrulanmalı')
              ?'observer-denied':document.getElementById('status').textContent.includes('Giriş gerekli')
              ?'load-failed':document.getElementById('status').textContent.includes('Erişim değişti')
              ?'scope-changed':'other'
          })`)
          const sessionState=await q(`select s.status,
              (s.epoch=e.epoch) as current_epoch,
              (s.mfa_platform_version=(select version from da_mfa_policy where id='current')) as platform_revision,
              (s.mfa_person_version=coalesce((select version from da_person_mfa_preference where person_id=s.person_id),0)) as person_revision
            from da_browser_session s join da_person_security e on e.person_id=s.person_id
            where s.person_id=$1 order by s.created_at desc limit 2`,[A.person])
          // A 403 for a revoked prior cookie is correct; a 403 for the
          // post-recovery active current session would be a real auth defect.
          // Chrome CDP request IDs are joined to transient hashes in memory.
          // Do not print request IDs, hashes, cookies, tokens or Person IDs.
          // Failure-only, disposable-DB diagnostic. Never emit session
          // cookies, digests, identity values, request headers or document data.
          const currentCookie=await browser.token()
          const currentDigest=typeof currentCookie==="string" &&
            /^[A-Za-z0-9_-]{43}$/.test(currentCookie)
            ? createHash("sha256").update(currentCookie).digest("hex") : null
          const sessionEligibility=currentDigest?await q(`select
              s.mfa_purpose='full' as full_scope,
              p.disabled_at is null and p.deleted_at is null as person_enabled,
              statement_timestamp()<s.created_at+q.absolute_lifetime_seconds*interval '1 second' as absolute_valid,
              statement_timestamp()<s.last_activity_at+q.idle_timeout_seconds*interval '1 second' as idle_valid,
              (select count(*)::int from da_login_binding b
                where b.auth_identity_id=s.auth_identity_id and b.person_id=s.person_id
                and b.actor_type=s.actor_type and b.actor_id=s.actor_id
                and b.verified_at is not null and b.revoked_at is null) as active_login_bindings,
              (select count(*)::int from da_actor_mapping m
                where m.person_id=s.person_id and m.actor_type=s.actor_type
                and m.actor_id=s.actor_id and m.deleted_at is null) as active_actor_mappings,
              (select count(*)::int from da_organization_membership m
                where m.person_id=s.person_id and m.status='active'
                and m.deleted_at is null) as active_memberships
            from da_browser_session s join da_person p on p.id=s.person_id
            join da_session_policy q on q.id='current' where s.id=$1`,
            [currentDigest]):[]
          const browserProbe=await browser.eval(`(async()=>{
            const session=await fetch('/personal/session');
            const organizations=await fetch('/personal/organizations');
            return {session:session.status,organizations:organizations.status};
          })()`)
          const scoped=browser.http.filter((row:any)=>
            row.method==="GET"&&row.path==="/personal/organizations").slice(-8)
          const organizationRequests=await Promise.all(scoped.map(async(row:any)=>{
            const proof=browser.requestSessionProof(row.requestId)
            const [state]=proof.digest?await q(`select s.status,
                (s.epoch=e.epoch) as epoch_matches,
                (s.mfa_platform_version=(select version from da_mfa_policy where id='current')) as platform_matches,
                (s.mfa_person_version=coalesce((select version from da_person_mfa_preference where person_id=s.person_id),0)) as person_matches
              from da_browser_session s join da_person_security e on e.person_id=s.person_id
              where s.id=$1`,[proof.digest]):[]
            const sessionClass=!state?"unclassified":
              state.status==="revoked"?"revoked":
              state.status==="active"&&state.epoch_matches&&
                state.platform_matches&&state.person_matches?"active-current":
              "other"
            return {status:row.status,observer:proof.observer,
              sessionClass}
          }))
          throw new Error("B22 Staff A post-recovery UI did not open: "+
            JSON.stringify({visibility,http:safe,ui,sessionState,sessionEligibility,browserProbe,organizationRequests}))
        }
        assert.equal(await browser.eval("(async()=> (await fetch('/personal/session')).status)()"),200)
      }
      const staffSetPlatform=async(mode:"required"|"optional",version:number)=>browser.eval(
        "(async()=>{const sr=await fetch('/personal/session');"+
        "if(sr.status!==200)return {status:sr.status};"+
        "const session=await sr.json();"+
        "const r=await fetch('/personal/mfa',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
        "body:JSON.stringify({action:'platform',platform_mode:"+JSON.stringify(mode)+
        ",expected_version:"+version+"})});return {status:r.status}})()")
      await loginStaffA(staffCodes[0])
      const foundationPrototype=Object.getPrototypeOf(foundation)
      const originalPrepare=foundationPrototype.personalPrepareNativeMfaDisable
      let reachedPrecommit=false,gateReleased=false
      let releasePrecommit!:()=>void
      const precommitGate=new Promise<void>(resolve=>{releasePrecommit=()=>{gateReleased=true;resolve()}})
      foundationPrototype.personalPrepareNativeMfaDisable=async function(this:any,...args:any[]){
        const prepared=await originalPrepare.apply(this,args)
        if(prepared?.person_id===B.person){
          reachedPrecommit=true
          await precommitGate
        }
        return prepared
      }
      let inFlightPolicyRace:Promise<any>|undefined
      try{
        inFlightPolicyRace=nativeDisablePost()
        await until(async()=>reachedPrecommit,10000,
          "MFA platform policy switch after B's committed session revoke")
        assert.equal(await oldCookieStatus(),401,
          "B session revocation must commit before policy writer changes required mode")
        const [beforeRequired]=await q("select version,platform_mode from da_mfa_policy where id='current'")
        assert.equal(beforeRequired.platform_mode,"optional")
        const toRequired=await staffSetPlatform("required",Number(beforeRequired.version))
        assert.equal(toRequired.status,200,
          "Real independently authenticated Staff A must commit required policy via HTTP")
        const [requiredPolicy]=await q("select version,platform_mode from da_mfa_policy where id='current'")
        assert.equal(requiredPolicy.platform_mode,"required")
        releasePrecommit()
        const raced=await inFlightPolicyRace
        assert.equal(raced.status,409,
          "Required policy committed before native completion must block factor disable")
        assert.equal((await enabledFactorList()).length,1,
          "Verified native Medusa TOTP must remain enabled under newly required MFA")
        assert.equal(await oldCookieStatus(),401)
        process.stdout.write("PASS B-01 MFA policy race: separate Staff A HTTP required transition committed between B precommit and native operation; native factor remained enabled, old B session denied\n")
      }finally{
        if(!gateReleased)releasePrecommit()
        foundationPrototype.personalPrepareNativeMfaDisable=originalPrepare
        if(inFlightPolicyRace)await inFlightPolicyRace.catch(()=>{})
      }
      // Restore optional only through the same real MFA challenge + authorized
      // platform staff API. This permits the pre-existing post-native fault
      // regression to run with a fresh B session and its original invariants.
      await loginStaffA(staffCodes[1])
      // The historical 403 had two possible sessions but no request-to-cookie
      // binding. Control both sides using ONLY native, genuinely issued Staff A
      // recovery sessions in the existing disposable HTTPS/PG16 fixture.
      const revokedStaffCookie=await browser.token()
      assert.ok(typeof revokedStaffCookie==="string"&&
        /^[A-Za-z0-9_-]{43}$/.test(revokedStaffCookie),
        "Staff A must have a genuine full MFA session before revocation")
      const revokedStaffId=createHash("sha256").update(revokedStaffCookie).digest("hex")
      const lockStaff=await browser.eval(`(async()=>{
        const response=await fetch('/personal/session')
        if(response.status!==200)return response.status
        const session=await response.json()
        const locked=await fetch('/personal/session',{
          method:'DELETE',headers:{'x-csrf-token':session.csrf_token}
        })
        return locked.status
      })()`)
      assert.equal(lockStaff,200,"Real CSRF-protected Staff A session close (revoke) must succeed")
      const revokedStaff=await q(
        "select status from da_browser_session where id=$1 and person_id=$2",
        [revokedStaffId,A.person])
      assert.equal(revokedStaff.length,1)
      assert.equal(revokedStaff[0].status,"revoked")
      const oldOrganizationStatus=async(observe:boolean)=>new Promise<number>((resolve,reject)=>{
        const req=tlsRequest(host+"/personal/organizations",{
          method:"GET",ca:readFileSync(crt),headers:{
            cookie:"da_session="+revokedStaffCookie,
            ...(observe?{"x-da-observe":"1"}:{})
          }
        },res=>{res.resume();res.on("end",()=>resolve(res.statusCode??0))})
        req.on("error",reject)
        req.setTimeout(10000,()=>req.destroy(Error("B22 revoked Staff A probe timed out")))
        req.end()
      })
      assert.equal(await oldOrganizationStatus(false),403,
        "Real revoked Staff A cookie must be denied on ordinary Organization GET")
      assert.equal(await oldOrganizationStatus(true),403,
        "Real revoked Staff A cookie must be denied on observer Organization GET")
      // Unused recovery code, same real Chrome profile, no fake auth/session
      // writes, no rate-limit bypass. loginStaffA retains the normal caps.
      await loginStaffA(staffCodes[6])
      const currentStaffCookie=await browser.token()
      assert.ok(typeof currentStaffCookie==="string"&&
        /^[A-Za-z0-9_-]{43}$/.test(currentStaffCookie)&&
        currentStaffCookie!==revokedStaffCookie,
        "Post-recovery cookie must be a distinct real native MFA session")
      const currentStaffId=createHash("sha256").update(currentStaffCookie).digest("hex")
      const [currentStaff]=await q(`select s.status,
          s.person_id=$2 as same_person,
          s.epoch=e.epoch as current_epoch,
          s.mfa_platform_version=(select version from da_mfa_policy where id='current') as current_platform,
          s.mfa_person_version=coalesce((select version from da_person_mfa_preference where person_id=s.person_id),0) as current_person
        from da_browser_session s join da_person_security e on e.person_id=s.person_id
        where s.id=$1`,[currentStaffId,A.person])
      assert.ok(currentStaff?.status==="active"&&currentStaff.same_person&&
        currentStaff.current_epoch&&currentStaff.current_platform&&currentStaff.current_person,
        "Post-recovery Staff A cookie must be active and current in actual PG16")
      const organizationProbeStart=browser.http.length
      const currentNormal=await browser.eval(
        "(async()=> (await fetch('/personal/organizations',{cache:'no-store'})).status)()")
      const currentObserver=await browser.eval(
        "(async()=> (await fetch('/personal/organizations',{cache:'no-store',headers:{'x-da-observe':'1'}})).status)()")
      assert.equal(currentNormal,200,"Current Staff A ordinary Organization GET must succeed")
      assert.equal(currentObserver,200,"Current Staff A observer Organization GET must succeed")
      await until(async()=>{
        const observed=browser.http.slice(organizationProbeStart).filter((row:any)=>
          row.method==="GET"&&row.path==="/personal/organizations"&&row.status===200)
        return [false,true].every(observer=>observed.some((row:any)=>{
          const proof=browser.requestSessionProof(row.requestId)
          return proof.digest===currentStaffId&&proof.observer===observer
        }))
      },10000,"B22 real CDP exact-request fresh Staff A cookie/observer correlation")
      assert.equal((await q("select status from da_browser_session where id=$1",
        [revokedStaffId]))[0]?.status,"revoked",
        "Old Staff A session must remain revoked after genuine new recovery")
      process.stdout.write("PASS B22 Chrome: MFA session differential, real revoked Staff A cookie ordinary/observer Organization GET403; distinct active-current post-recovery Chrome cookie ordinary/observer GET200, CDP requestId correlated and PG16 verified; no secrets logged\n")
      const [requiredPolicy]=await q("select version,platform_mode from da_mfa_policy where id='current'")
      assert.equal(requiredPolicy.platform_mode,"required")
      assert.equal((await staffSetPlatform("optional",Number(requiredPolicy.version))).status,200)
      await reloginWithRecovery(disableCodes[3])
      // B-01: a second genuinely independent Chrome profile completes a NEW
      // native MFA login after the first Person-wide revocation commits, but
      // before native factor disable begins. A secure implementation refuses
      // the disable (409) rather than leaving that session trusted after the
      // native factor disappears. Existing audit/epoch and native factor stay.
      const newSessionBrowser=new B06Chrome(host,"B")
      browsers.push(newSessionBrowser)
      await newSessionBrowser.start(crt)
      newSessionBrowser.phase="mfa-new-session-login"
      preDisableCookie=await reviewer.token()
      assert.match(preDisableCookie??"",/^[A-Za-z0-9_-]{43}$/)
      assert.equal(await oldCookieStatus(),200)
      const raceAuditBefore=await countLogoutAudit()
      const raceNativeBefore=await enabledFactorList()
      assert.equal(raceNativeBefore.length,1)
      let newSessionGateReached=false,newSessionGateReleased=false
      let releaseNewSessionGate!:()=>void
      const newSessionGate=new Promise<void>(resolve=>{
        releaseNewSessionGate=()=>{newSessionGateReleased=true;resolve()}
      })
      const originalPrepareNewSession=foundationPrototype.personalPrepareNativeMfaDisable
      foundationPrototype.personalPrepareNativeMfaDisable=async function(this:any,...args:any[]){
        const prepared=await originalPrepareNewSession.apply(this,args)
        if(prepared?.person_id===B.person){
          newSessionGateReached=true
          await newSessionGate
        }
        return prepared
      }
      let newSessionRace:Promise<any>|undefined
      try{
        newSessionRace=nativeDisablePost()
        await until(async()=>newSessionGateReached,10000,
          "MFA disable precommit before another Person B full login")
        assert.equal(await oldCookieStatus(),401)
        // Real second profile, password and a previously unused native recovery
        // code; neither native Auth nor the HTTP session endpoint is mocked.
        await newSessionBrowser.input("#login input[name=email]",B.email)
        await newSessionBrowser.input("#login input[name=password]",B.password)
        await newSessionBrowser.click("#login button")
        await newSessionBrowser.wait("document.getElementById('challenge').hidden===false")
        assert.equal(await newSessionBrowser.eval(
          "(()=>{const s=document.querySelector('#challenge select[name=method]');s.value='recovery_code';s.dispatchEvent(new Event('change',{bubbles:true}));return s.value})()"),
          "recovery_code")
        await newSessionBrowser.input("#challenge input[name=code]",disableCodes[4])
        await newSessionBrowser.click("#challenge button")
        await newSessionBrowser.wait("document.getElementById('workspace').hidden===false")
        const freshCookie=await newSessionBrowser.token()
        assert.match(freshCookie??"",/^[A-Za-z0-9_-]{43}$/)
        const newRows=await q(
          "select s.status,s.epoch,e.epoch current_epoch from da_browser_session s join da_person_security e on e.person_id=s.person_id where s.id=$1 and s.person_id=$2",
          [createHash("sha256").update(freshCookie!).digest("hex"),B.person])
        assert.equal(newRows.length,1)
        assert.equal(newRows[0].status,"active")
        assert.equal(String(newRows[0].epoch),String(newRows[0].current_epoch))
        assert.equal(await newSessionBrowser.eval(
          "(async()=> (await fetch('/personal/session')).status)()"),200)
        releaseNewSessionGate()
        const result=await newSessionRace
        assert.equal(result.status,409,
          "A newly authenticated full Person session must prevent native factor disable")
        assert.equal((await enabledFactorList()).length,1,
          "A refused disable must preserve the native factor for the new session")
        assert.equal(await oldCookieStatus(),401)
        assert.equal(await newSessionBrowser.eval(
          "(async()=> (await fetch('/personal/session')).status)()"),200)
        assert.equal(await countLogoutAudit(),raceAuditBefore+1,
          "Successful first revocation must keep its canonical audit/outbox")
        assert.equal(await countLogoutOutbox(),await countLogoutAudit())
        process.stdout.write("PASS B-01 MFA new-login race: independent Chrome B login committed between pre-native revocation and completion; native disable denied 409, factor and new session preserved, old cookie 401\n")
      }finally{
        if(!newSessionGateReleased)releaseNewSessionGate()
        foundationPrototype.personalPrepareNativeMfaDisable=originalPrepareNewSession
        if(newSessionRace)await newSessionRace.catch(()=>{})
      }
      // The original browser was correctly revoked in the aborted attempt.
      // Regain fresh MFA proof for the existing post-native fault regression.
      await reloginWithRecovery(disableCodes[5])
      // B-01 native-lock-first case: after the native callback is reached,
      // the Foundation advisory lock must hold an independent Staff A policy
      // writer until the callback finishes. The native Medusa operation is
      // genuinely called with an invalid proof after the controlled pause,
      // preserving the factor for the pre-existing post-native fault test.
      const concurrencyBLock=await newSessionBrowser.eval(
        "(async()=>{const sr=await fetch('/personal/session');"+
        "if(sr.status!==200)return sr.status;"+
        "const s=await sr.json();"+
        "const r=await fetch('/personal/session',{method:'DELETE',"+
        "headers:{'x-csrf-token':s.csrf_token}});return r.status})()")
      assert.equal(concurrencyBLock,200,
        "Close (logout, not lock) the concurrent B session before the native-first control")
      await newSessionBrowser.close()
      await loginStaffA(staffCodes[4])
      const nativeFirstPolicy=(await q(
        "select version,platform_mode from da_mfa_policy where id='current'"))[0]
      assert.equal(nativeFirstPolicy.platform_mode,"optional")
      preDisableCookie=await reviewer.token()
      assert.equal(await oldCookieStatus(),200)
      const originalNativeFirst=foundationPrototype.personalCompletePreparedNativeMfaDisable
      let nativeCallbackEntered=false,nativeFirstGateReleased=false
      let releaseNativeFirst!:()=>void
      const nativeFirstGate=new Promise<void>(resolve=>{
        releaseNativeFirst=()=>{nativeFirstGateReleased=true;resolve()}
      })
      foundationPrototype.personalCompletePreparedNativeMfaDisable=
        async function(this:any,prepared:any,operation:(identityId:string)=>Promise<unknown>,...rest:any[]){
          return originalNativeFirst.apply(this,[prepared,async(identityId:string)=>{
            if(prepared?.person_id===B.person){
              nativeCallbackEntered=true
              await nativeFirstGate
            }
            return operation(identityId)
          },...rest])
        }
      const invalidNativeDisablePost=async()=>reviewer.eval(
        "(async()=>{const sr=await fetch('/personal/session');"+
        "if(sr.status!==200)return {status:sr.status,body:{}};"+
        "const session=await sr.json();"+
        "const r=await fetch('/personal/mfa/manage',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
        "body:JSON.stringify({action:'disable',method:'recovery_code',code:'invalid-native-proof'})});"+
        "return {status:r.status,body:await r.json()}})()")
      let nativeFirstPending:Promise<any>|undefined
      let staffPolicyPending:Promise<any>|undefined
      let staffPolicySettled=false
      try{
        nativeFirstPending=invalidNativeDisablePost()
        await until(async()=>nativeCallbackEntered,10000,
          "Native MFA callback entered under real Foundation transaction lock")
        // Do not call /personal/session here: its Person row read correctly
        // waits for this native completion transaction's security row lock.
        staffPolicyPending=staffSetPlatform("required",Number(nativeFirstPolicy.version))
          .then(v=>{staffPolicySettled=true;return v},e=>{
            staffPolicySettled=true;return {status:-1,error:String(e)}
          })
        await until(async()=>{
          const [waiters]=await q(
            "select count(*)::int n from pg_locks l join pg_stat_activity a on a.pid=l.pid where l.locktype='advisory' and l.granted=false and a.datname=current_database()")
          return Number(waiters.n)>0
        },10000,"Independent Staff A policy writer waits on native MFA lock")
        assert.equal(staffPolicySettled,false,
          "Staff policy HTTP must NOT return while native callback holds the lock")
        const [stillOptional]=await q(
          "select platform_mode from da_mfa_policy where id='current'")
        assert.equal(stillOptional.platform_mode,"optional")
        releaseNativeFirst()
        const failedNative=await nativeFirstPending
        assert.equal(failedNative.status,503,
          "Actual native invalid proof must not successfully disable MFA")
        assert.match(failedNative.body?.message??"",/INDETERMINATE/)
        const wroteRequired=await staffPolicyPending
        assert.equal(wroteRequired.status,200,
          "Real Staff A policy writer must complete after native lock releases")
        const [requiredAfterLock]=await q(
          "select version,platform_mode from da_mfa_policy where id='current'")
        assert.equal(requiredAfterLock.platform_mode,"required")
        assert.ok(Number(requiredAfterLock.version)>Number(nativeFirstPolicy.version))
        assert.equal((await enabledFactorList()).length,1)
        assert.equal(await oldCookieStatus(),401)
        process.stdout.write("PASS B-01 MFA native-first policy race: real Staff A HTTP policy writer waited on PostgreSQL advisory lock through actual native Auth failed proof; required committed after release, native factor intact, old cookie 401\n")
      }finally{
        if(!nativeFirstGateReleased)releaseNativeFirst()
        foundationPrototype.personalCompletePreparedNativeMfaDisable=originalNativeFirst
        if(nativeFirstPending)await nativeFirstPending.catch(()=>{})
        if(staffPolicyPending)await staffPolicyPending.catch(()=>{})
      }
      await loginStaffA(staffCodes[5])
      const [policyAfterNativeFirst]=await q(
        "select version,platform_mode from da_mfa_policy where id='current'")
      assert.equal(policyAfterNativeFirst.platform_mode,"required")
      assert.equal((await staffSetPlatform("optional",Number(policyAfterNativeFirst.version))).status,200)
      await reloginWithRecovery(disableCodes[6])
      preDisableCookie=await reviewer.token()
      assert.match(preDisableCookie??"",/^[A-Za-z0-9_-]{43}$/)
      assert.equal(await oldCookieStatus(),200)
      epochBeforeDisable=Number((await q(
        "select epoch from da_person_security where person_id=$1",[B.person]))[0].epoch)
      logoutAuditBefore=await countLogoutAudit()
      logoutOutboxBefore=await countLogoutOutbox()
      assert.equal(logoutAuditBefore,logoutOutboxBefore)
      await q("create function b22_mfa_disable_outbox_fault_v1() returns trigger language plpgsql as $b22$ begin if exists(select 1 from da_audit_event e where e.id=NEW.audit_event_id and e.action='mfa.native_factor_disabled') then raise exception 'B22 forced post-native MFA completion audit failure'; end if; return NEW; end $b22$")
      disableFunctionInstalled=true
      await q("create trigger b22_mfa_disable_outbox_fault_v1 before insert on da_security_outbox for each row execute function b22_mfa_disable_outbox_fault_v1()")
      disableTriggerInstalled=true
      const uncertain=await nativeDisablePost()
      assert.equal(uncertain.status,503)
      assert.match(uncertain.body?.message??"",/INDETERMINATE/)
      assert.equal(await reviewer.eval(
        "(async()=> (await fetch('/personal/session')).status)()"),401,
        "Committed pre-native revocation denies the old browser")
      assert.equal(await oldCookieStatus(),401,
        "The exact old HTTPS cookie must fail even though post-native audit rolled back")
      assert.equal((await enabledFactorList()).length,0)
      const [nativeDisabled]=await auth.listAuthMfa(
        {auth_identity_id:recoveryIdentity[0].auth_identity_id,status:"disabled"},{take:2})
      assert.equal(nativeDisabled?.id,enabledFactors[0].id)
      assert.ok(Number((await q(
        "select epoch from da_person_security where person_id=$1",[B.person]))[0].epoch)>epochBeforeDisable)
      const allSessions=await q("select status from da_browser_session where person_id=$1",[B.person])
      assert.ok(allSessions.length>=2)
      assert.ok(allSessions.every((row:any)=>row.status!=="active"))
      assert.equal(await countLogoutAudit(),logoutAuditBefore+1)
      assert.equal(await countLogoutOutbox(),logoutOutboxBefore+1)
      assert.equal(Number((await q(
        "select count(*)::int n from da_audit_event where actor_person_id=$1 and action='mfa.native_factor_disabled'",
        [B.person]))[0].n),disableBeforeAudit,
        "Failed post-native audit cannot be reported as committed")
      process.stdout.write("PASS B-01 MFA completion audit failure: native factor disabled, independent precommitted session revocation/audit survives, old HTTPS cookie denied\n")
      // Positive control for the NEW precommitted workflow: the other
      // already-enrolled synthetic Person A disables through the real
      // same-origin MFA route with a fresh native recovery proof. No
      // PostgreSQL trigger remains during this normal success path.
      await q("drop trigger b22_mfa_disable_outbox_fault_v1 on da_security_outbox")
      disableTriggerInstalled=false
      await q("drop function b22_mfa_disable_outbox_fault_v1()")
      disableFunctionInstalled=false
      await loginStaffA(staffCodes[2])
      // A prior native suspension test intentionally left THIS Seller
      // suspended. Reactivate it only in the disposable PG16 fixture;
      // otherwise the request correctly stops before the unlink race seam.
      const priceRaceStore=(await native.listSellers({id:ownerStoreId}))[0]
      assert.equal(priceRaceStore?.status,"suspended")
      await unsuspendSellerWorkflow(container).run({input:{seller_id:ownerStoreId}})
      try{
        assert.equal((await native.listSellers({id:ownerStoreId}))[0]?.status,"open")
        const priceRacePrecheck=await groupChange("read")
        assert.equal(priceRacePrecheck.status,200,
          "A genuinely authorized active Seller/Member is needed before the unlink race")
        assert.equal(priceRacePrecheck.body.status,"revoked")
      // F-02: first-party HTTP has already checked the real native Seller,
      // but the Foundation method is paused BEFORE acquiring its actor lock.
      // Complete the supported Person->Member unlink while it is paused.
      // The resumed real HTTP call must commit NO group grant/audit/outbox.
      const priceGroupBefore=(await q(
        "select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is null",
        [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n
      assert.equal(priceGroupBefore,0,"Earlier Owner revoke must stay persisted")
      const groupActionCount=async()=>Number((await q(
        "select count(*)::int n from da_audit_event where module='dogruadres-access' and action in ('organization.store_price_group_granted','organization.store_price_group_revoked')"
      ))[0].n)
      const groupActionBefore=await groupActionCount()
      const memberBindings=await q(
        "select id,actor_id from da_verified_actor_binding where person_id=$1 and actor_type='member' and revoked_at is null",
        [A.person])
      assert.equal(memberBindings.length,1)
      const initialGroupCookie=await browser.token()
      const initialGroupCsrf=await browser.eval(
        "(async()=>{const r=await fetch('/personal/session');return r.status===200?(await r.json()).csrf_token:null})()")
      assert.match(initialGroupCookie??"",/^[A-Za-z0-9_-]{43}$/)
      assert.equal(typeof initialGroupCsrf,"string")
      const originalGroupMethod=foundationPrototype.personalStorePriceGroupAccess
      let groupEntered=false,groupGateReleased=false
      let releaseGroupGate!:()=>void
      const groupGate=new Promise<void>(resolve=>{
        releaseGroupGate=()=>{groupGateReleased=true;resolve()}
      })
      foundationPrototype.personalStorePriceGroupAccess=async function(this:any,...args:any[]){
        if(args[1]?.action==="grant"&&args[1]?.customer_group_id===priceGroup.id){
          groupEntered=true
          await groupGate
        }
        return originalGroupMethod.apply(this,args)
      }
      let pendingGroupPost:Promise<{status:number;body:any}>|undefined
      try{
        pendingGroupPost=new Promise((resolve,reject)=>{
          const request=tlsRequest(host+"/organization/store-price-groups",{
            method:"POST",ca:readFileSync(crt),headers:{
              Cookie:"da_session="+initialGroupCookie,
              Origin:host,"Content-Type":"application/json",
              "x-csrf-token":initialGroupCsrf
            }
          },response=>{
            let body=""
            response.setEncoding("utf8")
            response.on("data",chunk=>{body+=chunk})
            response.on("end",()=>{
              try{resolve({status:response.statusCode??0,body:JSON.parse(body)})}
              catch(error){reject(error)}
            })
          })
          request.on("error",reject)
          request.setTimeout(16000,()=>request.destroy(Error("F-02 price group POST timeout")))
          request.end(JSON.stringify({...groupInput,action:"grant"}))
        })
        await until(async()=>groupEntered,10000,
          "F-02 exact real Store grant HTTP passed native authority before Foundation write")
        const unlinked=await browser.eval("(async()=>{"+
          "const sr=await fetch('/personal/session');"+
          "if(sr.status!==200)return {status:sr.status};"+
          "const session=await sr.json();"+
          "const res=await fetch('/personal/links',{method:'POST',"+
          "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
          "body:JSON.stringify({action:'unlink',binding_id:"+
          JSON.stringify(memberBindings[0].id)+"})});return {status:res.status}})()")
        assert.equal(unlinked.status,200,
          "Supported Member unlink must commit after initial Store HTTP check")
        const revoked=await q(
          "select revoked_at from da_verified_actor_binding where id=$1",
          [memberBindings[0].id])
        assert.equal(revoked.length,1)
        assert.ok(revoked[0].revoked_at,"Member unlink committed to real PG16")
        releaseGroupGate()
        const result=await pendingGroupPost
        assert.equal(result.status,403,
          "In-flight grant resumed after committed Member unlink must be denied")
        assert.deepEqual(result.body,{message:"Access denied"})
        assert.equal((await q(
          "select count(*)::int n from da_store_buyer_price_group where seller_id=$1 and buyer_organization_id=$2 and customer_group_id=$3 and revoked_at is null",
          [ownerStoreId,organizations[1].id,priceGroup.id]))[0].n,0)
        assert.equal(await groupActionCount(),groupActionBefore,
          "Revoked Member must produce zero price-group audit/outbox writes")
        assert.equal((await groupChange("read")).status,403,
          "Subsequent Member group read cannot regain access after unlink")
        process.stdout.write("PASS B22 Store price group F-01/F-02: suspended/de-approved Seller and suspended Buyer GET403; real first-party Member unlink between native HTTP scope and Foundation write denies grant403, zero group/audit mutation\n")
      }finally{
        if(!groupGateReleased)releaseGroupGate()
        foundationPrototype.personalStorePriceGroupAccess=originalGroupMethod
        if(pendingGroupPost)await pendingGroupPost.catch(()=>{})
      }
      }finally{
        await suspendSellerWorkflow(container).run({input:{
          seller_id:ownerStoreId,reason:"B22 restore earlier native Seller suspension"
        }})
      }
      const positiveNativeBefore=await auth.listAuthMfa(
        {auth_identity_id:staffAIdentity.auth_identity_id,status:"enabled"},{take:2})
      assert.equal(positiveNativeBefore.length,1)
      const aCookieBeforeDisable=await browser.token()
      assert.match(aCookieBeforeDisable??"",/^[A-Za-z0-9_-]{43}$/)
      const [aEpochBefore]=await q("select epoch from da_person_security where person_id=$1",[A.person])
      const aAuditCount=async(action:string)=>Number((await q(
        "select count(*)::int n from da_audit_event where actor_person_id=$1 and action=$2",
        [A.person,action]))[0].n)
      const beforeAllRevoked=await aAuditCount("session.all_revoked")
      const beforeFactorDisabled=await aAuditCount("mfa.native_factor_disabled")
      const positiveDisable=await browser.eval(
        "(async()=>{const sr=await fetch('/personal/session');"+
        "if(sr.status!==200)return {status:sr.status,body:{}};"+
        "const session=await sr.json();"+
        "const r=await fetch('/personal/mfa/manage',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},"+
        "body:JSON.stringify({action:'disable',method:'recovery_code',code:"+JSON.stringify(staffCodes[3])+"})});"+
        "return {status:r.status,body:await r.json()}})()")
      assert.equal(positiveDisable.status,200,
        "Native MFA factor disable must succeed under the optional platform mode")
      assert.deepEqual(positiveDisable.body,{disabled:true,sessions_revoked:true})
      assert.equal((await auth.listAuthMfa(
        {auth_identity_id:staffAIdentity.auth_identity_id,status:"enabled"},{take:2})).length,0)
      const [aDisabledFactor]=await auth.listAuthMfa(
        {auth_identity_id:staffAIdentity.auth_identity_id,status:"disabled"},{take:2})
      assert.equal(aDisabledFactor?.id,positiveNativeBefore[0].id)
      assert.ok(Number((await q(
        "select epoch from da_person_security where person_id=$1",[A.person]))[0].epoch)>Number(aEpochBefore.epoch))
      assert.ok((await q(
        "select status from da_browser_session where person_id=$1",[A.person])).every((row:any)=>row.status!=="active"))
      assert.equal(await aAuditCount("session.all_revoked"),beforeAllRevoked+1)
      assert.equal(await aAuditCount("mfa.native_factor_disabled"),beforeFactorDisabled+1)
      const aCompletionOutbox=await q(
        "select e.action from da_audit_event e join da_security_outbox x on x.audit_event_id=e.id where e.actor_person_id=$1 and e.action in ('session.all_revoked','mfa.native_factor_disabled')",
        [A.person])
      assert.ok(aCompletionOutbox.some((row:any)=>row.action==="session.all_revoked"))
      assert.ok(aCompletionOutbox.some((row:any)=>row.action==="mfa.native_factor_disabled"))
      const replayA=await new Promise<number>((resolve,reject)=>{
        const req=tlsRequest(host+"/personal/session",{method:"GET",ca:readFileSync(crt),
          headers:{cookie:"da_session="+aCookieBeforeDisable}},res=>{
            res.resume();res.on("end",()=>resolve(res.statusCode??0))})
        req.on("error",reject)
        req.setTimeout(10000,()=>req.destroy(Error("Positive MFA old-cookie replay timeout")))
        req.end()
      })
      assert.equal(replayA,401,
        "Previously issued full browser cookie must be denied after normal native MFA disable")
      process.stdout.write("PASS B-01 MFA positive disable: real native factor disabled via HTTP; Foundation precommit epoch/session audit and completion audit/outbox persisted; original opaque cookie 401\n")
    }finally{
      if(disableTriggerInstalled)
        await q("drop trigger b22_mfa_disable_outbox_fault_v1 on da_security_outbox")
      if(disableFunctionInstalled)
        await q("drop function b22_mfa_disable_outbox_fault_v1()")
    }

    // First Person self-registration on the same real Chrome HTTPS and
    // isolated PG16 boundary. Native Customer is only an Auth adapter,
    // not an Organization, Buyer entitlement, Staff or Store owner.
    const signupChrome=new B06Chrome(host,"B");browsers.push(signupChrome)
    await signupChrome.start(crt)
    const signupEmail="b22-signup-"+randomBytes(10).toString("hex")+"@example.invalid"
    const signupPassword="Task-Strong-"+randomBytes(18).toString("hex")
    const signupPhone="+905551234569"
    const beforePeople=Number((await q("select count(*)::int n from da_person"))[0].n)
    const badSignup=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/register',{method:'POST',credentials:'omit',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({first_name:'Synthetic',last_name:'Person',
          email:'no-person@example.invalid',password:'Strong-test-password-123'})});
      return {status:r.status};
    })()`)
    assert.equal(badSignup.status,400,"Missing mobile must not create an account")
    assert.equal(Number((await q("select count(*)::int n from da_person"))[0].n),beforePeople)
    // P2: +12345 has six characters but only five digits. It must be
    // rejected before native AuthIdentity/Customer or Person writes.
    const shortPhoneEmail="b22-short-mobile-"+randomBytes(10).toString("hex")+"@example.invalid"
    const shortPhone=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/register',{method:'POST',credentials:'omit',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({first_name:'Synthetic',last_name:'Rejected',
          email:${JSON.stringify(shortPhoneEmail)},password:'Strong-test-password-123',
          mobile_phone:'+12345'})});
      return {status:r.status};
    })()`)
    assert.equal(shortPhone.status,400,"Five-digit mobile must fail before native registration")
    assert.equal(Number((await q("select count(*)::int n from da_person"))[0].n),beforePeople)
    assert.equal(Number((await q(
      "select count(*)::int n from public.customer where email=$1",
      [shortPhoneEmail]))[0].n),0,"Invalid mobile must leave no native Customer")
    await signupChrome.click("#register-details summary")
    await signupChrome.input("#register input[name=first_name]","Synthetic")
    await signupChrome.input("#register input[name=last_name]","Registrant")
    await signupChrome.input("#register input[name=email]",signupEmail)
    await signupChrome.input("#register input[name=mobile_phone]",signupPhone)
    await signupChrome.input("#register input[name=password]",signupPassword)
    await signupChrome.click("#register button")
    try {
      await signupChrome.wait("document.getElementById('status').textContent.includes('Kişi hesabı kaydedildi')")
    } catch {
      const ui=await signupChrome.eval(`(()=>{
        const form=document.getElementById('register');
        const t=document.getElementById('register-status').textContent;
        return {visible:!form.hidden,
          fieldsInvalid:Array.from(form.elements).filter(e=>e.name && !e.checkValidity()).map(e=>e.name),
          submitDisabled:form.querySelector('button').disabled,
          statusKind:t.includes('Kayıt bilgileri geçersiz')?'input-rejected':
            t.includes('bu hesapla tamamlanamadı')?'identity-rejected':
            t.includes('Çok fazla')?'rate-limited':
            t.includes('Kayıt sonucu doğrulanamadı')?'server-uncertain':
            t.includes('Bağlantı koptu')?'network-uncertain':'other',
          successNotice:document.getElementById('status').textContent.includes('Kişi hesabı kaydedildi')};
      })()`)
      const requests=signupChrome.http.filter(r=>r.path==="/personal/register")
        .map(({method,path,status})=>({method,path,status}))
      const postPeople=Number((await q("select count(*)::int n from da_person"))[0].n)
      let nativeCustomerCreated:boolean|null=null
      try{
        const customerRows=await q("select count(*)::int n from public.customer where email=$1",[signupEmail])
        nativeCustomerCreated=Number(customerRows[0].n)>0
      }catch{}
      // Read only a fixed, whitelisted server stage from the completed
      // HTTPS response. Never put raw request/response bodies or PII in CI logs.
      let serverStage="response-unavailable"
      try{
        const last=signupChrome.http.filter(r=>r.path==="/personal/register").slice(-1)[0]
        if(last?.requestId){
          const raw=await signupChrome.send("Network.getResponseBody",{requestId:last.requestId})
          const parsed=JSON.parse(raw.body)
          const stageCodes:Record<string,string>={
            "Registration is not yet complete; sign in to resume":"native-workflow",
            "Native account binding unavailable":"native-actor-binding",
            "Registration result could not be confirmed; sign in to check":"foundation-commit-or-customer-read",
            "Registration verification unavailable":"native-verification",
            "Registration could not be confirmed":"native-authentication",
            "Access denied":"identity-ownership",
          }
          serverStage=stageCodes[parsed.message]??"unclassified-denial"
        }
      }catch{}
      throw Error("B22 first Person signup failed: "+JSON.stringify({
        ui,requests,serverStage,personCountChange:postPeople-beforePeople,
        nativeCustomerCreated,registrationRequestCount:requests.length
      }))
    }

    await completePendingB22CustomerSignupFixture(q, signupChrome, {
      email: signupEmail,
      first_name: "Synthetic",
      last_name: "Registrant",
      mobile_phone: signupPhone,
      password: signupPassword,
      beforePeople,
    })

    const registered=await q(`select b.person_id,p.mobile_phone,p.mobile_version,
        b.actor_type,b.actor_id,b.auth_identity_id
      from da_login_binding b join da_person p on p.id=b.person_id
      join public.customer c on c.id=b.actor_id
      where b.actor_type='customer' and c.email=$1 and
        b.revoked_at is null and b.verified_at is not null`,[signupEmail])
    assert.equal(registered.length,1)
    assert.equal(registered[0].mobile_phone,signupPhone)
    assert.equal(registered[0].mobile_version,1)
    const signupPerson=registered[0].person_id
    assert.equal((await q("select count(*)::int n from da_organization_membership where person_id=$1",[signupPerson]))[0].n,0)
    assert.equal((await q("select count(*)::int n from da_platform_staff_grant where person_id=$1",[signupPerson]))[0].n,0)
    const primaryCustomerProof=await q(`select id,auth_identity_id,actor_id,revoked_at,proof_reference
      from da_verified_actor_binding where person_id=$1 and actor_type='customer'`,[signupPerson])
    assert.equal(primaryCustomerProof.length,1)
    assert.equal(primaryCustomerProof[0].auth_identity_id,registered[0].auth_identity_id)
    assert.equal(primaryCustomerProof[0].actor_id,registered[0].actor_id)
    assert.equal(primaryCustomerProof[0].revoked_at,null)
    assert.equal(primaryCustomerProof[0].proof_reference,"native-email-verification")
    assert.equal(Number((await q("select count(*)::int n from da_person"))[0].n),beforePeople+1)
    const signupAudits=await q(`select new_values::text as value from da_audit_event
      where actor_person_id=$1 and action='person.registered'`,[signupPerson])
    assert.equal(signupAudits.length,1)
    assert.ok(!JSON.stringify(signupAudits).includes(signupPhone))
    const countBeforeRetry=Number((await q("select count(*)::int n from da_person"))[0].n)
    const repeated=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/register',{method:'POST',credentials:'omit',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({
          first_name:'Synthetic',last_name:'Registrant',
          email:${JSON.stringify(signupEmail)},
          password:${JSON.stringify(signupPassword)},
          mobile_phone:'+905551234568'
        })});
      return {status:r.status,registered:(await r.json()).registered};
    })()`)
    assert.equal(repeated.status,200,"Verified same-identity retry must not create Person")
    assert.equal(repeated.registered,true)
    assert.equal(Number((await q("select count(*)::int n from da_person"))[0].n),countBeforeRetry)
    assert.equal((await q("select mobile_phone from da_person where id=$1",[signupPerson]))[0].mobile_phone,signupPhone,
      "Retry must not silently overwrite canonical Person contact")
    await signupChrome.input("#login input[name=email]",signupEmail)
    await signupChrome.input("#login input[name=password]",signupPassword)
    await signupChrome.click("#login button")
    await signupChrome.wait("!document.getElementById('workspace').hidden || !document.getElementById('mfa-enrollment').hidden")
    const needMfa=await signupChrome.eval("!document.getElementById('mfa-enrollment').hidden")
    let signupSeed:string|null=null
    let signupEnrollmentCounter:number|null=null
    if(needMfa){
      await signupChrome.input("#mfa-enroll-start input[name=email]",signupEmail)
      await signupChrome.input("#mfa-enroll-start input[name=password]",signupPassword)
      await signupChrome.click("#mfa-enroll-start button")
      await signupChrome.wait("!document.getElementById('mfa-enroll-verify').hidden&&document.getElementById('mfa-seed').value.length>0")
      const seedUrl=await signupChrome.eval("document.getElementById('mfa-seed').value")
      const seed=seedUrl.startsWith("otpauth:")?new URL(seedUrl).searchParams.get("secret"):seedUrl
      assert.ok(seed)
      signupSeed=seed
      signupEnrollmentCounter=Math.floor(Date.now()/30000)
      await signupChrome.input("#mfa-enroll-verify input[name=code]",otp(seed!))
      await signupChrome.click("#mfa-enroll-verify button")
    }else{
      // Optional platform MFA does not force the enrollment UI. This task
      // creates a genuine native Medusa TOTP factor on its already verified,
      // disposable PRIMARY Customer identity; it does not forge Person login,
      // Staff authority or strong session. Actual Chrome password/TOTP follows.
      const enrolled=await auth.listAuthMfa(
        {auth_identity_id:registered[0].auth_identity_id,status:"enabled"},{take:2})
      assert.equal(enrolled.length,0,"Optional Customer should not have a factor")
      const native=await auth.startAuthMfa({
        auth_identity_id:registered[0].auth_identity_id,
        provider:"totp",issuer:"B22 registered primary Customer"})
      assert.ok(native?.mfa?.id&&native.secret)
      signupSeed=native.secret
      signupEnrollmentCounter=Math.floor(Date.now()/30000)
      await auth.verifyAuthMfa({
        id:native.mfa.id,auth_identity_id:registered[0].auth_identity_id,
        code:otp(native.secret)})
      assert.equal((await auth.listAuthMfa(
        {auth_identity_id:registered[0].auth_identity_id,status:"enabled"},{take:2})).length,1)
    }
    await signupChrome.wait(`!document.getElementById('workspace').hidden&&
      document.getElementById('person').textContent===${JSON.stringify('Person: '+signupPerson)}`)
    // Enrollment-only scope cannot exercise a sensitive Staff mutation.
    // Complete the real Medusa password+TOTP challenge on this exact native
    // primary Customer before claiming a strong browser session.
    assert.ok(signupSeed&&signupEnrollmentCounter!==null,
      "Real native MFA factor must exist before Customer Staff login")
    await until(async()=>Math.floor(Date.now()/30000)>signupEnrollmentCounter!,
      45000,"First Customer full login must use a fresh native TOTP counter")
    await signupChrome.send("Page.bringToFront")
    await signupChrome.wait("document.visibilityState==='visible'")
    // A real visitor logs out before logging back in for strong native MFA.
    // Do not fake the UI state by toggling DOM.hidden from the test.
    const preLogoutCookie=await signupChrome.token()
    assert.match(preLogoutCookie??"",/^[A-Za-z0-9_-]{43}$/)
    await signupChrome.click("#logout")
    await signupChrome.wait("!document.getElementById('login').hidden&&"+
      "document.getElementById('workspace').hidden")
    const [revokedFirstCustomerSession]=await q(
      "select status from da_browser_session where id=$1",
      [createHash("sha256").update(preLogoutCookie!).digest("hex")])
    assert.equal(revokedFirstCustomerSession?.status,"revoked",
      "Real browser logout must revoke first Customer session before re-login")
    await signupChrome.input("#login input[name=email]",signupEmail)
    await signupChrome.input("#login input[name=password]",signupPassword)
    await signupChrome.click("#login button")
    await signupChrome.wait("!document.getElementById('challenge').hidden")
    await signupChrome.input("#challenge input[name=code]",otp(signupSeed!))
    signupSeed=null
    await signupChrome.click("#challenge button")
    await signupChrome.wait(`!document.getElementById('workspace').hidden&&
      document.getElementById('person').textContent===${JSON.stringify('Person: '+signupPerson)}`)
    const ownPhone=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/profile');
      const data=await r.json();
      return {status:r.status,mobile:data.mobile_phone,
        version:data.version,verified:data.phone_verified};
    })()`)
    assert.deepEqual(ownPhone,{status:200,mobile:signupPhone,version:1,verified:false})

    // This registered Person's PRIMARY native Customer is the authorized
    // first-party sign-in identity. Merely linked secondary Customers must NOT
    // gain a second login binding or a separate buyer/Staff account.
    const primaryCustomerToken=await signupChrome.token()
    assert.match(primaryCustomerToken??"",/^[A-Za-z0-9_-]{43}$/)
    const primaryCustomerSessions=await q(
      "select person_id,actor_type,actor_id,mfa_purpose,last_strong_auth_at"+
      " from da_browser_session where id=$1 and status='active'",
      [createHash("sha256").update(primaryCustomerToken!).digest("hex")])
    assert.equal(primaryCustomerSessions.length,1)
    assert.equal(primaryCustomerSessions[0].person_id,signupPerson)
    assert.equal(primaryCustomerSessions[0].actor_type,"customer")
    assert.equal(primaryCustomerSessions[0].actor_id,registered[0].actor_id)
    assert.equal(primaryCustomerSessions[0].mfa_purpose,"full")
    assert.ok(primaryCustomerSessions[0].last_strong_auth_at)
    // This second Person has a separate, real PRIMARY Medusa Customer,
    // native password + TOTP session, and NO Buyer Beta membership.
    // It must not read the earlier completed Beta history by guessing its ID.
    await runForeignHistoricalOrderCheck({
      other: signupChrome,
      buyerOrgId: organizations[1].id,
      orderGroupId: zeroOrderGroupId as string,
      otherCustomerId: registered[0].actor_id,
      ownerCustomerId: nativeCustomer.id,
      q,
    })
    const primaryPolicyUrl="/platform/store-application-policy?organization_id="+
      encodeURIComponent(organizations[0].id)
    const customerReadPolicy=()=>signupChrome.callFunction(
      "async function(url){return (await fetch(url)).status}",primaryPolicyUrl)
    const customerPauseReason="B22 primary Customer Staff policy pause"
    const customerReopenReason="B22 primary Customer Staff policy reopen"
    assert.equal(await customerReadPolicy(),403,
      "A newly registered Customer must not inherit platform task authority")
    assert.equal((await companyRight(false,true,customerPauseReason,true,
      organizations[0].id,signupChrome)).status,403)
    const primaryPolicyGrantId="da_staff_customer_policy_"+rand
    // The fixture explicitly grants this ONE platform task to the canonical
    // Person in the disposable CI DB; native Customer does not confer it.
    await q(`insert into da_platform_staff_grant
      (id,person_id,task,resource,granted_by_person_id,reason)
      values($1,$2,'store.application.policy.manage','platform',$2,
      'B22 isolated registered Customer policy actor')`,
      [primaryPolicyGrantId,signupPerson])
    try{
      assert.equal(await customerReadPolicy(),200,
        "Explicit task plus real strong Customer session may read platform policy")
      assert.equal(await signupChrome.callFunction(
        "async function(org){return (await fetch('/organization/audit-timeline?organization='+encodeURIComponent(org))).status}",
        organizations[0].id),403,
        "Unrelated Person cannot read company audit despite a platform Staff task")
      assert.deepEqual(await q(
        "select store_application_enabled from da_organization where id=$1",
        [organizations[0].id]),[{store_application_enabled:true}])
      assert.equal((await companyRight(false,true,customerPauseReason,false,
        organizations[0].id,signupChrome)).status,403,
        "A valid Staff Customer session cannot bypass same-origin CSRF")
      assert.equal((await companyRight(false,true,customerPauseReason,true,
        organizations[0].id,signupChrome)).status,200)
      assert.equal((await companyRight(true,false,customerReopenReason,true,
        organizations[0].id,signupChrome)).status,200)
      assert.deepEqual(await q(
        "select store_application_enabled from da_organization where id=$1",
        [organizations[0].id]),[{store_application_enabled:true}],
        "Customer Staff policy pair must restore Company state")
      const customerPolicyEvents=await q(
        "select e.id,e.action,e.actor_type,e.actor_id,e.actor_person_id,e.role_context,"+
        " x.id as outbox_id from da_audit_event e"+
        " join da_audit_outbox x on x.source_audit_event_id=e.id"+
        " where e.organization_id=$1 and e.new_values->>'reason'=any($2::text[])"+
        " and e.action in ('organization.store_application_right_disabled',"+
        " 'organization.store_application_right_enabled') order by e.action",
        [organizations[0].id,[customerPauseReason,customerReopenReason]])
      assert.deepEqual(customerPolicyEvents.map(e=>e.action),[
        "organization.store_application_right_disabled",
        "organization.store_application_right_enabled",
      ],"Both live primary Customer Staff HTTP changes need canonical audit/outbox")
      for(const event of customerPolicyEvents){
        assert.equal(event.actor_type,"customer")
        assert.equal(event.actor_id,registered[0].actor_id)
        assert.equal(event.actor_person_id,signupPerson)
        assert.equal(event.role_context,"platform_staff")
        assert.deepEqual(await q(
          "select person_id from da_notification_receipt where audit_event_id=$1",
          [event.id]),[{person_id:A.person}],
          "Only current Company protected Owner receives a policy receipt")
      }
    }finally{
      await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",
        [primaryPolicyGrantId])
    }
    assert.equal(await customerReadPolicy(),403,
      "Customer's platform task revoke must deny future reads immediately")
    assert.equal((await companyRight(false,true,"B22 Customer grant revoked",
      true,organizations[0].id,signupChrome)).status,403)
    assert.deepEqual(await q(
      "select store_application_enabled from da_organization where id=$1",
      [organizations[0].id]),[{store_application_enabled:true}])
    process.stdout.write("PASS B22 Chrome: primary Customer native MFA Person session and explicit Staff grant changed company policy through HTTPS, CSRF denied, two canonical Customer audit/outboxes and Owner-only notices; foreign audit denied, revoked task 403\n")
  return { signupChrome, signupEmail, signupPhone, registered, signupPerson, primaryCustomerProof, primaryCustomerToken }
}
