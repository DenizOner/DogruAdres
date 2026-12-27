/* eslint-disable @typescript-eslint/no-explicit-any */
import taxCertificateInventory, { inspectTaxCertificateSnapshot } from "../../../src/scripts/tax-certificate-inventory"
import { runAuthorizedForeignHistoricalOrderCheck } from "./foreign-order-history-suite"
import { spawn } from "node:child_process"
import { createServer as plainServer } from "node:http"
import assert from "node:assert/strict"
import { randomBytes, createHash, randomInt } from "node:crypto"
import { request as tlsRequest } from "node:https"
import { join } from "node:path"
import { readFileSync, writeFileSync } from "node:fs"




import { B06Chrome } from "../mfa-enrollment-ui-browser"


import { runSellerDay31ApprovalSuite } from "./seller-day31-approval-suite"

export async function runApplicantDraftAndTaxCertificateSuite(input: Record<string, any>): Promise<any> {
  const {
     q, until, foundation, organizations,  ownerStoreId, A, B,
    rand, native,     crt, host,  
        
    memberEmail, memberPassword, secondaryMfa, gammaSellerId, zeroOrderGroupId,
         
          
      b22PublishableKey, browsers, finalizeVerifiedRegistrationFixture,  member, nativeCustomer, otp, pg,   taxDir,
      container, selected,
  } = input
  const { signupChrome, signupEmail, signupPhone, registered, signupPerson, primaryCustomerProof, primaryCustomerToken } = input

    // One Person starts and reopens an Organization application DRAFT only.
    // No tax document, legal approval, protected Owner or commerce right yet.
    const draftOrganizationsBefore=Number((await q(
      "select count(*)::int n from da_organization"))[0].n)
    const draftMembershipsBefore=Number((await q(
      "select count(*)::int n from da_organization_membership"))[0].n)
    const draftLegalName="B22 Sentetik İşletme Taslağı"
    const draftLandline="+90 212 555 00 00"
    await signupChrome.click('#organization-draft-form input[value=service_repair]')
    await signupChrome.click('#organization-draft-form input[value=insurance_claims]')
    await signupChrome.click('#organization-draft-form select[name=primary_activity]')
    for(const key of ["End","Enter"]){
      for(const type of ["keyDown","keyUp"])
        await signupChrome.send("Input.dispatchKeyEvent",{type,key,code:key})
    }
    assert.equal(await signupChrome.eval(
      "document.querySelector('#organization-draft-form select[name=primary_activity]').value"),
      "insurance_claims","Chrome must choose a non-default primary activity")
    await signupChrome.input("#organization-draft-form input[name=legal_name]",draftLegalName)
    await signupChrome.input("#organization-draft-form input[name=landline_phone]",draftLandline)
    await signupChrome.click("#organization-draft-form button[type=submit]")
    await signupChrome.wait("document.querySelector('#organization-draft-status').textContent.includes('Taslak kaydedildi')")
    const firstDraft=await q(`select id,applicant_person_id,business_kind,legal_name,landline_phone,
       declared_activities,primary_activity,status,version
      from da_organization_application where applicant_person_id=$1`,[signupPerson])
    assert.equal(firstDraft.length,1)
    assert.equal(firstDraft[0].applicant_person_id,signupPerson)
    assert.equal(firstDraft[0].business_kind,"individual_business")
    assert.deepEqual(firstDraft[0].declared_activities,
      ["service_repair","insurance_claims"])
    assert.equal(firstDraft[0].primary_activity,"insurance_claims")
    assert.equal(firstDraft[0].legal_name,draftLegalName)
    assert.equal(firstDraft[0].landline_phone,draftLandline)
    assert.equal(firstDraft[0].status,"draft")
    assert.equal(firstDraft[0].version,1)
    const draftId=firstDraft[0].id
    // This must be rejected by the PG16 CHECK itself, not just by HTTP/Zod.
    // A failed statement uses the existing disposable CI database only.
    await assert.rejects(
      q(`update da_organization_application
        set declared_activities=$2::jsonb,primary_activity='service_repair'
        where id=$1`,[draftId,JSON.stringify(["service_repair","service_repair"])]),
      (error:any)=>error?.code==="23514" &&
        error?.constraint==="da_org_application_activities_check",
      "PG16 must reject duplicate approved activity codes directly"
    )
    const afterDuplicate=await q(`select declared_activities,primary_activity,version
      from da_organization_application where id=$1`,[draftId])
    assert.equal(afterDuplicate.length,1)
    assert.deepEqual(afterDuplicate[0].declared_activities,
      ["service_repair","insurance_claims"])
    assert.equal(afterDuplicate[0].primary_activity,"insurance_claims")
    assert.equal(afterDuplicate[0].version,1)
    process.stdout.write("PASS B22 PG16: duplicate activity direct SQL 23514; original private draft unchanged\n")
    await signupChrome.wait("document.querySelector('#organization-draft-list button')?.textContent.includes('Taslağı düzenle')")
    await signupChrome.click("#organization-draft-list button")
    // B06Chrome.input appends text; select the existing form value first,
    // then send actual Chromium input (not a synthetic DOM/server mutation).
    await signupChrome.click("#organization-draft-form input[name=legal_name]")
    await signupChrome.eval("document.querySelector('#organization-draft-form input[name=legal_name]').select()")
    await signupChrome.send("Input.insertText",{text:"B22 Düzenlenmiş Sentetik İşletme"})
    // Choose the NON-default business kind with native Chromium keyboard input.
    // Reuse the proven B06Chrome.role() select interaction, not a DOM mutation.
    await signupChrome.click("#organization-draft-form select[name=business_kind]")
    for(const key of ["End","Enter"]){
      for(const type of ["keyDown","keyUp"])
        await signupChrome.send("Input.dispatchKeyEvent",{type,key,code:key})
    }
    assert.equal(await signupChrome.eval(
      "document.querySelector('#organization-draft-form select[name=business_kind]').value"),
      "legal_company","The real Chrome edit must choose the non-default legal-company kind")
    await signupChrome.click("#organization-draft-form button[type=submit]")
    await signupChrome.wait("document.querySelector('#organization-draft-status').textContent.includes('Taslak kaydedildi')")
    const revisedDraft=await q(`select version,legal_name,business_kind,declared_activities,primary_activity from da_organization_application
      where id=$1 and applicant_person_id=$2`,[draftId,signupPerson])
    assert.equal(revisedDraft.length,1)
    assert.equal(revisedDraft[0].version,2)
    assert.equal(revisedDraft[0].legal_name,"B22 Düzenlenmiş Sentetik İşletme")
    assert.deepEqual(revisedDraft[0].declared_activities,
      ["service_repair","insurance_claims"])
    assert.equal(revisedDraft[0].primary_activity,"insurance_claims")
    assert.equal(revisedDraft[0].business_kind,"legal_company",
      "PG16 must persist the non-default legal-company kind at version 2")
    const draftReplay=await signupChrome.eval(`(async()=>{
      const s=await (await fetch('/personal/session')).json();
      const body={application_id:${JSON.stringify(draftId)},expected_version:1,
        business_kind:'legal_company',
        declared_activities:['service_repair','insurance_claims'],
        primary_activity:'insurance_claims',legal_name:'Should not overwrite',
        landline_phone:'+90 212 555 00 00'};
      const stale=await fetch('/personal/organization-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify(body)});
      const badCsrf=await fetch('/personal/organization-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':'forged'},
        body:JSON.stringify({...body,expected_version:2})});
      const badPhone=await fetch('/personal/organization-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify({...body,landline_phone:'12',expected_version:2})});
      const badActivity=await fetch('/personal/organization-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify({...body,expected_version:2,
          primary_activity:'manufacturing'})});
      const noCookie=await fetch('/personal/organization-applications',{credentials:'omit'});
      return {stale:stale.status,badCsrf:badCsrf.status,
        badPhone:badPhone.status,badActivity:badActivity.status,noCookie:noCookie.status};
    })()`)
    assert.deepEqual(draftReplay,{stale:409,badCsrf:403,badPhone:400,badActivity:400,noCookie:403})
    // Earlier B22 MFA-disabling tests deliberately REVOKED both A and B.
    // A revoked browser must not be used as proof of cross-Person isolation.
    // Register a genuinely distinct second Person over the same real HTTPS
    // route and native MFA flow, not a fabricated browser cookie or actor.
    const foreignDraftChrome=new B06Chrome(host,"B");browsers.push(foreignDraftChrome)
    await foreignDraftChrome.start(crt)
    const foreignEmail="b22-foreign-draft-"+randomBytes(10).toString("hex")+"@example.invalid"
    const foreignPassword="Task-Strong-"+randomBytes(18).toString("hex")
    await foreignDraftChrome.click("#register-details summary")
    await foreignDraftChrome.input("#register input[name=first_name]","Synthetic")
    await foreignDraftChrome.input("#register input[name=last_name]","Other")
    await foreignDraftChrome.input("#register input[name=email]",foreignEmail)
    await foreignDraftChrome.input("#register input[name=mobile_phone]","+905551234578")
    await foreignDraftChrome.input("#register input[name=password]",foreignPassword)
    await foreignDraftChrome.click("#register button")
    await foreignDraftChrome.wait("document.getElementById('status').textContent.includes('Kişi hesabı kaydedildi')")
    await finalizeVerifiedRegistrationFixture(q,foreignDraftChrome,{first_name:"Synthetic",last_name:"Other",email:foreignEmail,mobile_phone:"+905551234578",password:foreignPassword,idPrefix:"authver_fd_"})
    await foreignDraftChrome.input("#login input[name=email]",foreignEmail)
    await foreignDraftChrome.input("#login input[name=password]",foreignPassword)
    await foreignDraftChrome.click("#login button")
    await foreignDraftChrome.wait("!document.getElementById('workspace').hidden || !document.getElementById('mfa-enrollment').hidden")
    if(await foreignDraftChrome.eval("!document.getElementById('mfa-enrollment').hidden")){
      await foreignDraftChrome.input("#mfa-enroll-start input[name=email]",foreignEmail)
      await foreignDraftChrome.input("#mfa-enroll-start input[name=password]",foreignPassword)
      await foreignDraftChrome.click("#mfa-enroll-start button")
      await foreignDraftChrome.wait("!document.getElementById('mfa-enroll-verify').hidden&&document.getElementById('mfa-seed').value.length>0")
      const seedUrl=await foreignDraftChrome.eval("document.getElementById('mfa-seed').value")
      const seed=seedUrl.startsWith("otpauth:")?new URL(seedUrl).searchParams.get("secret"):seedUrl
      assert.ok(seed)
      await foreignDraftChrome.input("#mfa-enroll-verify input[name=code]",otp(seed!))
      await foreignDraftChrome.click("#mfa-enroll-verify button")
    }
    await foreignDraftChrome.wait("!document.getElementById('workspace').hidden")
    assert.equal(await foreignDraftChrome.eval(
      "(async()=> (await fetch('/personal/session')).status)()"),200,
      "Cross-Person denial must be tested from a real active second session")
    const otherDrafts=await foreignDraftChrome.eval(`(async()=>{
      const r=await fetch('/personal/organization-applications');
      const s=await (await fetch('/personal/session')).json();
      const edit=await fetch('/personal/organization-applications',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
        body:JSON.stringify({application_id:${JSON.stringify(draftId)},
          expected_version:2,business_kind:'legal_company',
           declared_activities:['service_repair','insurance_claims'],
           primary_activity:'insurance_claims',
          legal_name:'Foreign rewrite forbidden',landline_phone:'+90 212 555 00 00'})});
      const data=await r.json();
      return {status:r.status,items:data.drafts,foreignEdit:edit.status};
    })()`)
    assert.equal(otherDrafts.status,200)
    assert.ok(Array.isArray(otherDrafts.items))
    assert.ok(!otherDrafts.items.some((x:any)=>x.id===draftId))
    assert.equal(otherDrafts.foreignEdit,403)
    const draftAudits=await q(`select e.new_values::text as details
      from da_audit_event e join da_security_outbox o on o.audit_event_id=e.id
      where e.target_id=$1 and e.action='organization.application_draft_saved'`,[draftId])
    assert.equal(draftAudits.length,2)
    assert.ok(!JSON.stringify(draftAudits).includes(draftLandline))
    assert.ok(!JSON.stringify(draftAudits).includes(draftLegalName))
    assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
      draftOrganizationsBefore,"Draft cannot create legal Organization")
    assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n),
      draftMembershipsBefore,"Draft cannot assign first Owner")
    assert.equal((await q("select version from da_organization_application where id=$1",[draftId]))[0].version,2)

    // --- B22 RELOAD PROOF ---
    // The same authenticated Person reloads the page with cache bypass.
    // The previously saved draft (version 2) must reappear in the draft list
    // exactly as persisted -- no new draft, Organization, Owner or audit write.
    const reloadDraftCountBefore=Number((await q(
      "select count(*)::int n from da_organization_application where applicant_person_id=$1",[signupPerson]))[0].n)
    const reloadOrgsBefore=Number((await q("select count(*)::int n from da_organization"))[0].n)
    const reloadMembsBefore=Number((await q("select count(*)::int n from da_organization_membership"))[0].n)
    const reloadAuditsBefore=Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1",[signupPerson]))[0].n)
    const reloadHttpStart=signupChrome.http.length
    await signupChrome.send("Page.reload",{ignoreCache:true})
    // Wait for the fresh authenticated workspace (not the login screen).
    await signupChrome.wait(`!document.getElementById('workspace').hidden&&document.getElementById('person').textContent==='Person: '+${JSON.stringify(signupPerson)}`)
    // Wait for the private draft list to render the persisted draft entry.
    await signupChrome.wait("document.querySelector('#organization-draft-list button')?.textContent.includes('Taslağı düzenle')")
    // Verify: same draft appears (version 2) in the UI list via the GET endpoint.
    const reloadListResponse=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/organization-applications');
      const data=await r.json();
      return {status:r.status,drafts:data.drafts};
    })()`)
    assert.equal(reloadListResponse.status,200,"Fresh reload must return 200 for draft list")
    assert.ok(Array.isArray(reloadListResponse.drafts),"Draft list must be an array after reload")
    const reloadedDraft=reloadListResponse.drafts.find((x:any)=>x.id===draftId)
    assert.ok(reloadedDraft,"Same draft id must survive a full page reload")
    assert.equal(reloadedDraft.version,2,"Draft version must remain 2 after reload (no new write)")
    assert.deepEqual(reloadedDraft.declared_activities,
      ["service_repair","insurance_claims"])
    assert.equal(reloadedDraft.primary_activity,"insurance_claims")
    // After a full reload the untouched form starts at its original default.
    // Removing the UI's item.business_kind restoration must now FAIL this test.
    assert.equal(await signupChrome.eval(
      "document.querySelector('#organization-draft-form select[name=business_kind]').value"),
      "individual_business","Fresh form must begin on its default kind before edit")
    // Click the visible "Taslağı düzenle" control -- a real Chromium user action.
    await signupChrome.click("#organization-draft-list button")
    // After clicking, the form must populate with the persisted values.
    await signupChrome.wait("document.querySelector('#organization-draft-form input[name=legal_name]')?.value.length>0")
    const reloadFormValues=await signupChrome.eval(`(()=>{
      const form=document.getElementById('organization-draft-form');
      return {
        declared_activities:Array.from(form.querySelectorAll(
          'input[name=declared_activities]:checked'),x=>x.value),
        primary_activity:form.elements.primary_activity.value,
        business_kind:form?.querySelector('select[name=business_kind]')?.value??
                      form?.querySelector('input[name=business_kind]')?.value??null,
        legal_name:form?.querySelector('input[name=legal_name]')?.value??null,
        landline_phone:form?.querySelector('input[name=landline_phone]')?.value??null,
      };
    })()`)
    // The form must reflect the version-2 legal_name (edited value), not the original draft.
    assert.equal(reloadFormValues.legal_name,"B22 Düzenlenmiş Sentetik İşletme",
      "Reload must populate form with persisted version-2 legal name")
    assert.equal(reloadFormValues.landline_phone,draftLandline,
      "Reload must populate form with persisted landline")
    assert.equal(reloadedDraft.business_kind,"legal_company",
      "Reload GET must preserve the persisted NON-default legal-company kind")
    assert.deepEqual(reloadFormValues.declared_activities,
      reloadedDraft.declared_activities,
      "Reloaded edit form must restore declared activity selections")
    assert.equal(reloadFormValues.primary_activity,reloadedDraft.primary_activity,
      "Reloaded edit form must restore the primary activity")
    assert.equal(reloadFormValues.business_kind,reloadedDraft.business_kind,
      "Reloaded edit form must restore the exact persisted business kind")
    process.stdout.write("PASS B22 Chrome: declared activities and primary activity saved in PG16; foreign and invalid primary denied; reload restores selection\n")
    // PG16 invariants: reload must not create any new rows.
    assert.equal(Number((await q(
      "select count(*)::int n from da_organization_application where applicant_person_id=$1",[signupPerson]))[0].n),
      reloadDraftCountBefore,"Reload must not create a second draft row")
    assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
      reloadOrgsBefore,"Reload must not create a legal Organization")
    assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n),
      reloadMembsBefore,"Reload must not assign an Owner membership")
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1",[signupPerson]))[0].n),
      reloadAuditsBefore,"Reload must not emit a new audit write")
    // Confirm: no POST to organization-applications was issued during reload.
    const reloadPosts=signupChrome.http.slice(reloadHttpStart).filter(
      (r:any)=>r.method==="POST"&&r.path==="/personal/organization-applications")
    assert.equal(reloadPosts.length,0,"Page reload must issue zero POSTs to organization-applications")
    process.stdout.write("PASS B22 Chrome: Person private Organization draft reload; version-2 reappears in list; Taslağı düzenle opens populated form; zero new draft/Organization/Owner/audit write\n")
    // --- END B22 RELOAD PROOF ---
    process.stdout.write("PASS B22 Chrome: Person private Organization draft save/edit, foreign/unauthenticated/CSRF/replay denies, PG16 audit without Organization or Owner\n")

    // Legacy-shaped draft: omit BOTH columns added by the activity migration.
    // PG16 must supply []/NULL, preserve the original Person, ID and version,
    // allow a private read, and let Chrome upgrade the same row via normal POST.
    // This is a post-migration compatibility fixture, not an asserted
    // pre-migration database upgrade simulation.
    const legacyDraftId="daorgapp_"+randomBytes(16).toString("hex")
    await q(`insert into da_organization_application
      (id,applicant_person_id,business_kind,legal_name,landline_phone,status,version)
      values($1,$2,'individual_business','B22 Önceki Taslak',$3,'draft',1)`,
      [legacyDraftId,signupPerson,draftLandline])
    const legacyBefore=await q(`select id,applicant_person_id,
      declared_activities,primary_activity,status,version
      from da_organization_application where id=$1`,[legacyDraftId])
    assert.equal(legacyBefore.length,1)
    assert.equal(legacyBefore[0].id,legacyDraftId)
    assert.equal(legacyBefore[0].applicant_person_id,signupPerson)
    assert.deepEqual(legacyBefore[0].declared_activities,[])
    assert.equal(legacyBefore[0].primary_activity,null)
    assert.equal(legacyBefore[0].status,"draft")
    assert.equal(legacyBefore[0].version,1)
    const legacyVisible=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/organization-applications');
      const data=await r.json();
      return {status:r.status,draft:data.drafts?.find(
        x=>x.id===${JSON.stringify(legacyDraftId)})};
    })()`)
    assert.equal(legacyVisible.status,200)
    assert.deepEqual(legacyVisible.draft.declared_activities,[])
    assert.equal(legacyVisible.draft.primary_activity,null)
    assert.equal(legacyVisible.draft.version,1)
    await signupChrome.click("#organization-draft-refresh")
    await signupChrome.wait("document.querySelector('#organization-draft-list p:first-child')?.textContent.includes('B22 Önceki Taslak')")
    await signupChrome.click("#organization-draft-list p:first-child button")
    const legacyFormBefore=await signupChrome.eval(`(()=>{
      const form=document.getElementById('organization-draft-form');
      return {name:form.elements.legal_name.value,
        selected:form.querySelectorAll('input[name=declared_activities]:checked').length,
        primary:form.elements.primary_activity.value};
    })()`)
    assert.deepEqual(legacyFormBefore,{name:"B22 Önceki Taslak",selected:0,primary:""})
    await signupChrome.click('#organization-draft-form input[value=insurance_claims]')
    await signupChrome.click('#organization-draft-form select[name=primary_activity]')
    for(const key of ["End","Enter"]){
      for(const type of ["keyDown","keyUp"])
        await signupChrome.send("Input.dispatchKeyEvent",{type,key,code:key})
    }
    await signupChrome.click("#organization-draft-form button[type=submit]")
    await signupChrome.wait("document.querySelector('#organization-draft-status').textContent.includes('Taslak kaydedildi')")
    const legacyAfter=await q(`select id,applicant_person_id,declared_activities,
      primary_activity,status,version from da_organization_application
      where id=$1`,[legacyDraftId])
    assert.equal(legacyAfter.length,1)
    assert.equal(legacyAfter[0].id,legacyDraftId)
    assert.equal(legacyAfter[0].applicant_person_id,signupPerson)
    assert.deepEqual(legacyAfter[0].declared_activities,["insurance_claims"])
    assert.equal(legacyAfter[0].primary_activity,"insurance_claims")
    assert.equal(legacyAfter[0].status,"draft")
    assert.equal(legacyAfter[0].version,2)
    assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
      draftOrganizationsBefore,"Legacy draft edit cannot create Organization")
    assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n),
      draftMembershipsBefore,"Legacy draft edit cannot create Owner")
    process.stdout.write("PASS B22 PG16/Chrome: legacy-shaped empty activity draft []/NULL, private GET and visible edit persist same id/person to v2; no Organization/Owner\n")

    // Codex #269 P2: hold a REAL committed POST response while the browser
    // remains in saving state. A second draft selection/new action must not
    // consume the old form with the newer server version.
    // The save above lands on the wizard document step (no document yet);
    // navigate back to the fields step before editing again.
    await signupChrome.click('#organization-step-back-info')
    await signupChrome.click("#organization-draft-form input[name=legal_name]")
    await signupChrome.eval("document.querySelector('#organization-draft-form input[name=legal_name]').select()")
    await signupChrome.send("Input.insertText",{text:"B22 Gecikmeli Kaydedilen Taslak"})
    await signupChrome.eval(`(()=>{
      const original=window.fetch.bind(window);
      const hold={original,used:false,release:null};
      window.__daDraftHold=hold;
      window.fetch=(...args)=>{
        const path=String(args[0]);
        if(!hold.used && path.includes('/personal/organization-applications') &&
          args[1]?.method==='POST'){
          hold.used=true;
          return original(...args).then(response=>new Promise(resolve=>{
            hold.release=()=>resolve(response);
          }));
        }
        return original(...args);
      };
    })()`)
    try{
      await signupChrome.click("#organization-draft-form button[type=submit]")
      await signupChrome.wait("!!window.__daDraftHold?.release")
      const committed=await q("select version,legal_name from da_organization_application where id=$1",[legacyDraftId])
      assert.deepEqual(committed,[{version:3,legal_name:"B22 Gecikmeli Kaydedilen Taslak"}])
      const protectedForm=await signupChrome.eval(`(()=>{
        const f=document.getElementById('organization-draft-form');
        const current={id:f.elements.legal_name.value,
          newDisabled:document.getElementById('organization-draft-new').disabled,
          refreshDisabled:document.getElementById('organization-draft-refresh').disabled,
          editDisabled:Array.from(document.querySelectorAll('#organization-draft-list button'))
            .every(x=>x.disabled),
          inputsDisabled:Array.from(f.querySelectorAll('input,select,button'))
            .every(x=>x.disabled)};
        document.getElementById('organization-draft-new').click();
        document.querySelector('#organization-draft-list button')?.click();
        return {...current,after:f.elements.legal_name.value};
      })()`)
      assert.equal(protectedForm.id,"B22 Gecikmeli Kaydedilen Taslak")
      assert.equal(protectedForm.after,protectedForm.id,"Blocked selection may not restore stale form")
      for(const key of ["newDisabled","refreshDisabled","editDisabled","inputsDisabled"])
        assert.equal(protectedForm[key],true,"Pending draft save must lock "+key)
      await signupChrome.eval("window.__daDraftHold.release()")
      await signupChrome.wait("document.querySelector('#organization-draft-status').textContent.includes('Taslak kaydedildi')")
      assert.deepEqual(await q("select version,legal_name from da_organization_application where id=$1",[legacyDraftId]),
        committed,"Delayed HTTP response cannot undo a committed draft")
      assert.equal(await signupChrome.eval("document.querySelector('#organization-draft-form input[name=legal_name]').value"),
        committed[0].legal_name)
      process.stdout.write("PASS B22 Chrome: delayed real draft POST locks selection/form; no stale-value rewrite or silent version overwrite\n")
    }finally{
      await signupChrome.eval(`(()=>{
        const hold=window.__daDraftHold;
        if(hold?.release)hold.release();
        if(hold?.original)window.fetch=hold.original;
        delete window.__daDraftHold;
      })()`)
    }

    // Codex #269 P2: 101 older task-owned drafts must remain reachable in
    // actual Chrome. Seed private disposable PG16 rows only; no production
    // data, migration or real user records. Delete exactly these fixture IDs.
    const overflowIds=Array.from({length:101},()=> "daorgapp_"+randomBytes(16).toString("hex"))
    try{
      await q(`insert into da_organization_application
        (id,applicant_person_id,business_kind,legal_name,landline_phone,status,version,updated_at)
        select x.id,$2,'individual_business','B22 Eski Sentetik Taslak',$3,'draft',1,
          clock_timestamp()-interval '30 days'-(x.ordinality*interval '1 second')
        from unnest($1::text[]) with ordinality as x(id,ordinality)`,
        [overflowIds,signupPerson,draftLandline])
      const pages=await signupChrome.eval(`(async()=>{
        const first=await (await fetch('/personal/organization-applications')).json();
        const second=await (await fetch('/personal/organization-applications?cursor='+
          encodeURIComponent(first.next_cursor))).json();
        return {firstCount:first.drafts.length,secondCount:second.drafts.length,
          unique:new Set([...first.drafts,...second.drafts].map(x=>x.id)).size,
          firstCursor:!!first.next_cursor,lastCursor:second.next_cursor,
          secondIds:second.drafts.map(x=>x.id)};
      })()`)
      assert.deepEqual({firstCount:pages.firstCount,secondCount:pages.secondCount,
        unique:pages.unique,firstCursor:pages.firstCursor,lastCursor:pages.lastCursor},
        {firstCount:100,secondCount:3,unique:103,firstCursor:true,lastCursor:null})
      assert.ok(pages.secondIds.some((id:string)=>overflowIds.includes(id)))
      const foreignPage=await foreignDraftChrome.eval(`(async()=>{
        const first=await (await fetch('/personal/organization-applications')).json();
        return {count:first.drafts.length,more:first.next_cursor};
      })()`)
      assert.deepEqual(foreignPage,{count:0,more:null},
        "Another genuine Person may not read the original Person's pagination")
      await signupChrome.click("#organization-draft-refresh")
      await signupChrome.wait("document.querySelectorAll('#organization-draft-list button').length===100 && !document.querySelector('#organization-draft-more').hidden")
      await signupChrome.click("#organization-draft-more")
      await signupChrome.wait("document.querySelectorAll('#organization-draft-list button').length===103 && document.querySelector('#organization-draft-more').hidden")
      await signupChrome.click("#organization-draft-list p:last-child button")
      assert.equal(await signupChrome.eval("document.querySelector('#organization-draft-form input[name=legal_name]').value"),
        "B22 Eski Sentetik Taslak")
      assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
        draftOrganizationsBefore)
      assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n),
        draftMembershipsBefore)
      process.stdout.write("PASS B22 Chrome: 103 private drafts across keyset pages; oldest opened via visible button; foreign Person empty; no Organization/Owner\n")
    }finally{
      await q("delete from da_organization_application where applicant_person_id=$1 and id=any($2::text[])",
        [signupPerson,overflowIds])
      await signupChrome.click("#organization-draft-new")
      await signupChrome.click("#organization-draft-refresh")
    }



    // B22 approved, non-deleting applicant draft withdrawal; no documents or privileges.
    await signupChrome.click("#organization-draft-refresh")
    await signupChrome.wait("document.querySelector('#organization-draft-list p:first-child')?.textContent.includes('B22 Gecikmeli Kaydedilen Taslak')")
    const withdrawBefore=await q("select status,version from da_organization_application where id=$1",[legacyDraftId])
    assert.deepEqual(withdrawBefore,[{status:"draft",version:3}])
    const withdrawal={action:"withdraw",application_id:legacyDraftId,expected_version:3}
    const payloadLiteral=JSON.stringify(withdrawal)
    const foreignWithdrawal=await foreignDraftChrome.eval("(async()=>{"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const r=await fetch('/personal/organization-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+payloadLiteral+")});"+
      "return {status:r.status,body:await r.json()};})()")
    assert.equal(foreignWithdrawal.status,403)
    assert.equal(JSON.stringify(foreignWithdrawal.body).includes("B22 Gecikmeli"),false)
    const rejectedWithdrawal=await signupChrome.eval("(async()=>{"+
      "const payload="+payloadLiteral+";"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const missing=await fetch('/personal/organization-applications',{method:'POST',"+
        "headers:{'content-type':'application/json'},body:JSON.stringify(payload)});"+
      "const stale=await fetch('/personal/organization-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify({...payload,expected_version:2})});"+
      "return {csrf:missing.status,stale:stale.status};})()")
    assert.deepEqual(rejectedWithdrawal,{csrf:403,stale:409})
    assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[legacyDraftId]),
      withdrawBefore,"Denials may not mutate the private application")
    await signupChrome.click("#organization-draft-list p:first-child button")
    await signupChrome.wait("!document.querySelector('#organization-draft-withdraw').hidden")
    await signupChrome.click("#organization-draft-withdraw")
    await signupChrome.wait("document.querySelector('#organization-draft-status').textContent.includes('Başvuru/taslak geri çekildi')")
    assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[legacyDraftId]),
      [{status:"withdrawn",version:4}])
    const afterWithdrawal=await signupChrome.eval("(async()=>{"+
      "const r=await fetch('/personal/organization-applications');"+
      "const d=await r.json();"+
      "const row=Array.from(document.querySelectorAll('#organization-draft-list p'))"+
        ".find(x=>x.textContent.includes('B22 Gecikmeli Kaydedilen Taslak'));"+
      "return {status:r.status,saved:d.drafts?.find(x=>x.id==="+JSON.stringify(legacyDraftId)+")?.status,"+
        "visible:row?.textContent.includes('Geri çekildi'),"+
        "editButtons:row?.querySelectorAll('button').length};})()")
    assert.deepEqual(afterWithdrawal,{status:200,saved:"withdrawn",visible:true,editButtons:0})
    const replayWithdrawal=await signupChrome.eval("(async()=>{"+
      "const s=await (await fetch('/personal/session')).json();"+
      "const r=await fetch('/personal/organization-applications',{method:'POST',"+
        "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
        "body:JSON.stringify("+payloadLiteral+")});return r.status;})()")
    assert.equal(replayWithdrawal,409)
    const withdrawalAudit=await q("select action,target_id from da_audit_event "+
      "where target_id=$1 and action='organization.application_draft_withdrawn'",[legacyDraftId])
    assert.deepEqual(withdrawalAudit,[{action:"organization.application_draft_withdrawn",target_id:legacyDraftId}])
    assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),draftOrganizationsBefore)
    assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n),draftMembershipsBefore)
    process.stdout.write("PASS B22 Chrome: private applicant withdraws draft; foreign/CSRF/stale/replay denied; persisted audit, no Organization/Owner\n")

    // =========================================================================
    // B22 REAL HTTP / CHROME / PG16 TAX CERTIFICATE & SUBMISSION ACCEPTANCE JOURNEY
    // =========================================================================
    const b22TaxAppId="daorgapp_"+randomBytes(16).toString("hex")
    const b22TaxId="1234567890"

    // 1. Create fresh draft for tax certificate upload journey
    const draftCreateRes=await signupChrome.eval(`(async()=>{`+
      `const s=await (await fetch('/personal/session')).json();`+
      `const r=await fetch('/personal/organization-applications',{`+
        `method:'POST',`+
        `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
        `body:JSON.stringify({`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:0,`+
          `business_kind:'legal_company',`+
          `legal_name:'B22 Vergi Levhası Test Şirketi',`+
          `landline_phone:'+90 212 555 12 34',`+
          `tax_identifier:${JSON.stringify(b22TaxId)},`+
          `declared_activities:['service_repair'],`+
          `primary_activity:'service_repair'`+
        `})`+
      `});`+
      `return {status:r.status,body:await r.json()};`+
    `})()`)
    assert.equal(draftCreateRes.status,201)
    assert.equal(draftCreateRes.body.version,1)

    // 2. Reject 10 MiB + 1 byte upload (10485761 bytes)
    const oversizeBase64 = Buffer.alloc(10485761, 65).toString("base64")
    const oversizeUploadRes = await signupChrome.eval(`(async()=>{`+
      `const s=await (await fetch('/personal/session')).json();`+
      `const r=await fetch('/personal/organization-applications',{`+
        `method:'POST',`+
        `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
        `body:JSON.stringify({`+
          `action:'upload_document',`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:1,`+
          `filename:'tax-certificate.pdf',`+
          `file_base64:${JSON.stringify(oversizeBase64)}`+
        `})`+
      `});`+
      `return r.status;`+
    `})()`)
    assert.equal(oversizeUploadRes, 400, "10 MiB + 1 byte document must be rejected with 400")

    // 3. Foreign Person cannot upload to another Person's draft
    const foreignUploadRes = await foreignDraftChrome.eval(`(async()=>{`+
      `const s=await (await fetch('/personal/session')).json();`+
      `const r=await fetch('/personal/organization-applications',{`+
        `method:'POST',`+
        `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
        `body:JSON.stringify({`+
          `action:'upload_document',`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:1,`+
          `filename:'tax-certificate.pdf',`+
          `file_base64:'JVBERi0xLjQKJcTl8uXrCgoxIDAgb2JqCjw8L1R5cGUvQ2F0YWxvZwovUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzCi9LaWRzWzMgMCBSXQovQ291bnQgMQo+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UKL1BhcmVudCAyIDAgUgovTWVkaWFCb3hbMCAwIDYxMiA3OTJdCi9SZXNvdXJjZXM8PD4+Cj4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2OCAwMDAwMCBuIAowMDAwMDAwMTI1IDAwMDAwIG4gCnRyYWlsZXIKPDwvU2l6ZSA0Ci9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjIxMwprfUVPZgo='`+
        `})`+
      `});`+
      `return r.status;`+
    `})()`)
    assert.equal(foreignUploadRes, 403, "Foreign Person must be denied document upload")

    // 4. Upload an actual structurally readable PDF at exactly 10 MiB.
    // The earlier header + spaces + %%EOF fixture was not a parseable PDF.
    // Generate one-page PDF objects/xref with a harmless padded content
    // stream; this remains an entirely synthetic, private CI-only document.
    const exact10MibPdf=(()=>{
      const target=10485760
      const build=(streamLength:number)=>{
        const parts:Buffer[]=[]
        const offsets:number[]=[0]
        let length=0
        const add=(value:Buffer|string)=>{
          const bytes=typeof value==="string"?Buffer.from(value,"ascii"):value
          parts.push(bytes);length+=bytes.length
        }
        const obj=(n:number,body:string)=>{
          offsets.push(length)
          add(n+" 0 obj\n"+body+"\nendobj\n")
        }
        add("%PDF-1.4\n%Synthetic certificate for isolated B22 tests\n")
        obj(1,"<< /Type /Catalog /Pages 2 0 R >>")
        obj(2,"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
        obj(3,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>")
        obj(4,"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
        const content=Buffer.from("BT /F1 12 Tf 36 700 Td (Synthetic certificate) Tj ET\n","ascii")
        assert.ok(streamLength>=content.length)
        offsets.push(length)
        add("5 0 obj\n<< /Length "+streamLength+" >>\nstream\n")
        add(content)
        add(Buffer.alloc(streamLength-content.length,0x20))
        add("\nendstream\nendobj\n")
        const xref=length
        add("xref\n0 6\n0000000000 65535 f \n")
        for(const off of offsets.slice(1))
          add(String(off).padStart(10,"0")+" 00000 n \n")
        add("trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n"+xref+"\n%%EOF\n")
        return Buffer.concat(parts)
      }
      let streamLength=target-600
      for(let attempt=0;attempt<8;attempt++){
        const bytes=build(streamLength)
        if(bytes.length===target)return bytes
        streamLength+=target-bytes.length
      }
      throw Error("Unable to construct exact-size valid synthetic PDF")
    })()
    assert.equal(exact10MibPdf.length,10485760,"Exact 10 MiB real-structure PDF test asset")
    const exact10MibBase64 = exact10MibPdf.toString("base64")
    // A separate two-page synthetic document tests full-page staff review.
    const twoPagePdfBase64="JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0YxIDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5nIC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDggMCBSIC9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0gL1BhcmVudCA3IDAgUiAvUmVzb3VyY2VzIDw8Ci9Gb250IDEgMCBSIC9Qcm9jU2V0IFsgL1BERiAvVGV4dCAvSW1hZ2VCIC9JbWFnZUMgL0ltYWdlSSBdCj4+IC9Sb3RhdGUgMCAvVHJhbnMgPDwKCj4+IAogIC9UeXBlIC9QYWdlCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9Db250ZW50cyA5IDAgUiAvTWVkaWFCb3ggWyAwIDAgNjEyIDc5MiBdIC9QYXJlbnQgNyAwIFIgL1Jlc291cmNlcyA8PAovRm9udCAxIDAgUiAvUHJvY1NldCBbIC9QREYgL1RleHQgL0ltYWdlQiAvSW1hZ2VDIC9JbWFnZUkgXQo+PiAvUm90YXRlIDAgL1RyYW5zIDw8Cgo+PiAKICAvVHlwZSAvUGFnZQo+PgplbmRvYmoKNSAwIG9iago8PAovUGFnZU1vZGUgL1VzZU5vbmUgL1BhZ2VzIDcgMCBSIC9UeXBlIC9DYXRhbG9nCj4+CmVuZG9iago2IDAgb2JqCjw8Ci9BdXRob3IgKGFub255bW91cykgL0NyZWF0aW9uRGF0ZSAoRDoyMDI2MTEwNzA5NDM1MSswMCcwMCcpIC9DcmVhdG9yIChhbm9ueW1vdXMpIC9LZXl3b3JkcyAoKSAvTW9kRGF0ZSAoRDoyMDI2MTEwNzA5NDM1MSswMCcwMCcpIC9Qcm9kdWNlciAoUmVwb3J0TGFiIFBERiBMaWJyYXJ5IC0gXChvcGVuc291cmNlXCkpIAogIC9TdWJqZWN0ICh1bnNwZWNpZmllZCkgL1RpdGxlICh1bnRpdGxlZCkgL1RyYXBwZWQgL0ZhbHNlCj4+CmVuZG9iago3IDAgb2JqCjw8Ci9Db3VudCAyIC9LaWRzIFsgMyAwIFIgNCAwIFIgXSAvVHlwZSAvUGFnZXMKPj4KZW5kb2JqCjggMCBvYmoKPDwKL0ZpbHRlciBbIC9BU0NJSTg1RGVjb2RlIC9GbGF0ZURlY29kZSBdIC9MZW5ndGggMTA5Cj4+CnN0cmVhbQpHYXBRaDBFPUYsMFVcSDNUXHBOWVReUUtrP3RjPklQLDtXI1UxXjIzaWhQRU1fP0NXNEtJU2k8OmJYYWE6XkcwQ2N1QVJiJDRdbz1FLS07KG5GdU8yZTVRXnE7QChZT1dFOCFaIShGNC0mSH4+ZW5kc3RyZWFtCmVuZG9iago5IDAgb2JqCjw8Ci9GaWx0ZXIgWyAvQVNDSUk4NURlY29kZSAvRmxhdGVEZWNvZGUgXSAvTGVuZ3RoIDExMgo+PgpzdHJlYW0KR2FwUWgwRT1GLDBVXEgzVFxwTllUXlFLaz90Yz5JUCw7VyNVMV4yM2loUEVNXz9DVzRLSVNpPDpiWGFhOl5HMENjajRmO3BAaVcqI11PbTA8PSY5aCRrLjovPCFeVEQjZ2ldZjs7X0tVSmttJzZ+PmVuZHN0cmVhbQplbmRvYmoKeHJlZgowIDEwCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDA2MSAwMDAwMCBuIAowMDAwMDAwMDkyIDAwMDAwIG4gCjAwMDAwMDAxOTkgMDAwMDAgbiAKMDAwMDAwMDM5MiAwMDAwMCBuIAowMDAwMDAwNTg1IDAwMDAwIG4gCjAwMDAwMDA2NTMgMDAwMDAgbiAKMDAwMDAwMDkxNCAwMDAwMCBuIAowMDAwMDAwOTc5IDAwMDAwIG4gCjAwMDAwMDExNzggMDAwMDAgbiAKMDAwMDAwMDk3OSAwMDAwMCBuIAowMDAwMDAxMTc4IDAwMDAwIG4gCnRyYWlsZXIKPDwKL0lEIFs8NzZjYzE0NWFkY2E1NTJhOWM5MzRmMzllNDFiMTJlZDQ+PDc2Y2MxNDVhZGNhNTUyYTljOTM0ZjM5ZTQxYjEyZWQ0Pl0KJSBSZXBvcnRMYWIgZ2VuZXJhdGVkIFBERiBkb2N1bWVudCAtLSBkaWdlc3QgKG9wZW5zb3VyY2UpCgovSW5mbyA2IDAgUgovUm9vdCA1IDAgUgovU2l6ZSAxMAo+PgpzdGFydHhyZWYKMTM4MAolJUVPRgo="

    const uploadRes = await signupChrome.eval(`(async()=>{`+
      `const s=await (await fetch('/personal/session')).json();`+
      `const r=await fetch('/personal/organization-applications',{`+
        `method:'POST',`+
        `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
        `body:JSON.stringify({`+
          `action:'upload_document',`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:1,`+
          `filename:'tax-certificate.pdf',`+
          `file_base64:${JSON.stringify(exact10MibBase64)}`+
        `})`+
      `});`+
      `return {status:r.status,body:await r.json()};`+
    `})()`)
    assert.equal(uploadRes.status, 200, "10 MiB upload must succeed via real HTTP")
    assert.equal(uploadRes.body.version, 2)
    assert.equal(uploadRes.body.document.original_byte_length, 10485760)
    // A successful HTTP upload must persist real ClamAV + protected PNG
    // evidence. This is NOT a time-based or browser supplied clean flag.
    const initialScanEvidence = await q(
      "select scanned_clamav_identity,preview_renderer_revision,safe_preview_sha256,octet_length(safe_preview_png)::int as png_bytes,scanned_at::text as scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
      [b22TaxAppId])
    assert.equal(initialScanEvidence.length,1)
    assert.match(initialScanEvidence[0].scanned_clamav_identity,
      /^[A-Za-z0-9_.+-]+\/[0-9]+\/[0-9]{13}$/)
    assert.equal(initialScanEvidence[0].preview_renderer_revision,"all-pages-png-20261107-v1")
    assert.match(initialScanEvidence[0].safe_preview_sha256,/^[0-9a-f]{64}$/)
    assert.ok(initialScanEvidence[0].png_bytes>64&&initialScanEvidence[0].png_bytes<=4*1024*1024)
    assert.ok(initialScanEvidence[0].scanned_at)

    // 5. Authorized download by applicant
    const downloadRes = await signupChrome.eval(`(async()=>{`+
      `const r=await fetch('/personal/organization-applications?action=document&application_id='+encodeURIComponent(${JSON.stringify(b22TaxAppId)}));`+
      `const blob=await r.blob();`+
      `return {status:r.status,type:r.headers.get('content-type'),size:blob.size};`+
    `})()`)
    assert.equal(downloadRes.status, 200)
    assert.equal(downloadRes.type, "application/pdf")
    assert.equal(downloadRes.size, 10485760)

    // 6. Foreign download denied
    const foreignDownloadRes = await foreignDraftChrome.eval(`(async()=>{`+
      `const r=await fetch('/personal/organization-applications?action=document&application_id='+encodeURIComponent(${JSON.stringify(b22TaxAppId)}));`+
      `return r.status;`+
    `})()`)
    assert.equal(foreignDownloadRes, 403, "Foreign Person must not download applicant document")

    // 7. Submit verification fail-closed: corrupt stored file on disk
    const storedDoc = (await q("select storage_key,internal_name from da_organization_application_document where application_id=$1 and is_current=true",[b22TaxAppId]))[0]
    const storedPath = join(taxDir, storedDoc.storage_key)
    const backupBytes = readFileSync(storedPath)
    try {
      writeFileSync(storedPath, Buffer.from("corrupted file bytes"))
      const failClosedSubmit = await signupChrome.eval(`(async()=>{`+
        `const s=await (await fetch('/personal/session')).json();`+
        `const r=await fetch('/personal/organization-applications',{`+
          `method:'POST',`+
          `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
          `body:JSON.stringify({`+
            `action:'submit',`+
            `application_id:${JSON.stringify(b22TaxAppId)},`+
            `expected_version:2`+
          `})`+
        `});`+
        `return r.status;`+
      `})()`)
      assert.equal(failClosedSubmit, 400, "Submission with corrupted private file must fail closed (400)")
      assert.equal((await q("select status from da_organization_application where id=$1",[b22TaxAppId]))[0].status, "draft")
    } finally {
      writeFileSync(storedPath, backupBytes)
    }

    // 8. Submit successfully with intact file
    const validSubmitRes = await signupChrome.eval(`(async()=>{`+
      `const s=await (await fetch('/personal/session')).json();`+
      `const r=await fetch('/personal/organization-applications',{`+
        `method:'POST',`+
        `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
        `body:JSON.stringify({`+
          `action:'submit',`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:2`+
        `})`+
      `});`+
      `return {status:r.status,body:await r.json()};`+
    `})()`)
    assert.equal(validSubmitRes.status, 200)
    assert.equal(validSubmitRes.body.status, "submitted")
    assert.equal(validSubmitRes.body.version, 3)

    // 9. Confidential duplicate tax-identifier check:
    const foreignAppId="daorgapp_"+randomBytes(16).toString("hex")
    // Inject fixture data as CDP values, not executable source. Keep every
    // request inside the foreign applicant's real Chrome/HTTPS/CSRF session.
    const foreignSetup=await foreignDraftChrome.callFunction(
      `async function(applicationId,taxIdentifier,pdfBase64){
        const s=await (await fetch('/personal/session')).json();
        const headers={'content-type':'application/json','x-csrf-token':s.csrf_token};
        const create=await fetch('/personal/organization-applications',{
          method:'POST',headers,
          body:JSON.stringify({
            application_id:applicationId,
            expected_version:0,
            business_kind:'legal_company',
            legal_name:'Foreign Duplicate Company',
            landline_phone:'+90 212 555 99 99',
            tax_identifier:taxIdentifier,
            declared_activities:['service_repair','insurance_claims'],
            primary_activity:'service_repair'
          })
        });
        const upload=await fetch('/personal/organization-applications',{
          method:'POST',headers,
          body:JSON.stringify({
            action:'upload_document',
            application_id:applicationId,
            expected_version:1,
            filename:'tax-certificate.pdf',
            file_base64:pdfBase64
          })
        });
        return {createStatus:create.status,uploadStatus:upload.status};
      }`,
      foreignAppId,b22TaxId,twoPagePdfBase64)
    assert.deepEqual(foreignSetup,{createStatus:201,uploadStatus:200},
      "Foreign applicant must save draft and upload through real HTTPS")
    const duplicateSubmitRes=await foreignDraftChrome.callFunction(
      `async function(applicationId){
        const s=await (await fetch('/personal/session')).json();
        const r=await fetch('/personal/organization-applications',{
          method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
          body:JSON.stringify({
            action:'submit',application_id:applicationId,expected_version:2
          })
        });
        return {status:r.status,body:await r.json()};
      }`,
      foreignAppId)
    assert.equal(duplicateSubmitRes.status, 200)
    assert.equal(duplicateSubmitRes.body.status, "submitted")
    const app1Row=(await q("select duplicate_review_required from da_organization_application where id=$1",[b22TaxAppId]))[0]
    const app2Row=(await q("select duplicate_review_required from da_organization_application where id=$1",[foreignAppId]))[0]
    assert.equal(app1Row.duplicate_review_required, false)
    assert.equal(app2Row.duplicate_review_required, true, "Duplicate VKN must set confidential review flag in PG16")
    await foreignDraftChrome.click("#organization-draft-refresh")
    await foreignDraftChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&p.textContent.includes('Başvuru gönderildi'))")
    const submittedCanWithdraw=await foreignDraftChrome.eval("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&Array.from(p.querySelectorAll('button')).some(b=>b.textContent==='Başvuruyu geri çek'))")
    assert.equal(submittedCanWithdraw,true,"A submitted application must offer applicant cancellation before staff approval")

    // 10. Platform Staff Review Journey:
    // The two applicants cannot review their own applications. Register a
    // genuinely independent THIRD Person via real HTTPS, native Customer
    // registration and strong MFA. A grant alone never creates a valid session.
    const reviewChrome=new B06Chrome(host,"B");browsers.push(reviewChrome)
    await reviewChrome.start(crt)
    const reviewEmail="b22-review-"+randomBytes(10).toString("hex")+"@example.invalid"
    const reviewPassword="Task-Strong-"+randomBytes(18).toString("hex")
    await reviewChrome.click("#register-details summary")
    await reviewChrome.input("#register input[name=first_name]","Synthetic")
    await reviewChrome.input("#register input[name=last_name]","Reviewer")
    await reviewChrome.input("#register input[name=email]",reviewEmail)
    await reviewChrome.input("#register input[name=mobile_phone]","+905551234579")
    await reviewChrome.input("#register input[name=password]",reviewPassword)
    await reviewChrome.click("#register button")
    await reviewChrome.wait("document.getElementById('status').textContent.includes('Kişi hesabı kaydedildi')")
    await finalizeVerifiedRegistrationFixture(q,reviewChrome,{first_name:"Synthetic",last_name:"Reviewer",email:reviewEmail,mobile_phone:"+905551234579",password:reviewPassword,idPrefix:"authver_rv_"})
    await reviewChrome.input("#login input[name=email]",reviewEmail)
    await reviewChrome.input("#login input[name=password]",reviewPassword)
    await reviewChrome.click("#login button")
    await reviewChrome.wait("!document.getElementById('workspace').hidden || !document.getElementById('mfa-enrollment').hidden")
    if(await reviewChrome.eval("!document.getElementById('mfa-enrollment').hidden")){
      await reviewChrome.input("#mfa-enroll-start input[name=email]",reviewEmail)
      await reviewChrome.input("#mfa-enroll-start input[name=password]",reviewPassword)
      await reviewChrome.click("#mfa-enroll-start button")
      await reviewChrome.wait("!document.getElementById('mfa-enroll-verify').hidden&&document.getElementById('mfa-seed').value.length>0")
      const url=await reviewChrome.eval("document.getElementById('mfa-seed').value")
      const secret=url.startsWith("otpauth:")?new URL(url).searchParams.get("secret"):url
      assert.ok(secret)
      await reviewChrome.input("#mfa-enroll-verify input[name=code]",otp(secret!))
      await reviewChrome.click("#mfa-enroll-verify button")
    }
    await reviewChrome.wait("!document.getElementById('workspace').hidden")
    // Optional platform MFA can open a normal, non-strong Person session.
    // A reviewer must voluntarily complete real native TOTP enrollment before
    // the platform staff grant can authorize sensitive review work. Never
    // insert last_strong_auth_at directly or relax IdentitySessions.staff().
    const beforeStrong=await reviewChrome.token()
    assert.match(beforeStrong??"",/^[A-Za-z0-9_-]{43}$/)
    const [strongProof]=await q(`select last_strong_auth_at from da_browser_session
      where id=$1`,[createHash("sha256").update(beforeStrong!).digest("hex")])
    if(!strongProof?.last_strong_auth_at){
      // The workspace becomes visible BEFORE load() awaits refreshMfa().
      // Wait for the real authenticated MFA policy response; never make an
      // enrolment button visible when policy genuinely forbids it.
      const mfaPolicy=await reviewChrome.eval(`(async()=>{
        const r=await fetch('/personal/mfa');
        const body=r.status===200?await r.json():{};
        return {status:r.status,mode:body.platform?.platform_mode};
      })()`)
      assert.equal(mfaPolicy.status,200,"Native MFA policy must remain readable")
      assert.ok(["required","optional"].includes(mfaPolicy.mode),
        "Independent reviewer must not bypass a disabled platform MFA policy")
      await reviewChrome.wait(
        "!document.getElementById('workspace').hidden && !document.getElementById('mfa-person').hidden")
      assert.equal(await reviewChrome.eval(
        "!document.getElementById('mfa-enroll-launch').hidden"),true,
        "Reviewer requires an enabled, user-visible native MFA enrollment path")
      await reviewChrome.click("#mfa-enroll-launch")
      await reviewChrome.input("#mfa-enroll-start input[name=email]",reviewEmail)
      await reviewChrome.input("#mfa-enroll-start input[name=password]",reviewPassword)
      await reviewChrome.click("#mfa-enroll-start button")
      await reviewChrome.wait("!document.getElementById('mfa-enroll-verify').hidden&&document.getElementById('mfa-seed').value.length>0")
      const enrolled=await reviewChrome.eval("document.getElementById('mfa-seed').value")
      const enrolledSecret=enrolled.startsWith("otpauth:")
        ?new URL(enrolled).searchParams.get("secret"):enrolled
      assert.ok(enrolledSecret)
      await reviewChrome.input("#mfa-enroll-verify input[name=code]",otp(enrolledSecret!))
      await reviewChrome.click("#mfa-enroll-verify button")
      await reviewChrome.wait("!document.getElementById('workspace').hidden")
    }
    const reviewerRows=await q(`select b.person_id from da_login_binding b
      join public.customer c on c.id=b.actor_id
      where b.actor_type='customer' and c.email=$1
        and b.revoked_at is null and b.verified_at is not null`,[reviewEmail])
    assert.equal(reviewerRows.length,1)
    const reviewerPersonId=reviewerRows[0].person_id
    const foreignPersonId=(await q("select applicant_person_id from da_organization_application where id=$1",[foreignAppId]))[0].applicant_person_id
    assert.notEqual(reviewerPersonId,signupPerson,"Review staff cannot be the first applicant")
    assert.notEqual(reviewerPersonId,foreignPersonId,"Review staff cannot be the second applicant")
    const reviewerToken=await reviewChrome.token()
    assert.match(reviewerToken??"",/^[A-Za-z0-9_-]{43}$/)
    const reviewerProof=await q(`select s.status,s.last_strong_auth_at,s.mfa_purpose,
       statement_timestamp()<s.last_strong_auth_at+p.recent_auth_seconds*interval '1 second' as recent
       from da_browser_session s cross join da_session_policy p
       where s.id=$1 and p.id='current'`,
       [createHash("sha256").update(reviewerToken!).digest("hex")])
    assert.equal(reviewerProof.length,1)
    assert.equal(reviewerProof[0].status,"active")
    assert.ok(reviewerProof[0].last_strong_auth_at,"Real reviewer strong login required")
    assert.equal(reviewerProof[0].recent,true,"Reviewer must have fresh MFA")
    const reviewGrantId="da_staff_review_"+randomBytes(8).toString("hex")
    await q(`insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason)
      values($1,$2,'organization.review','platform',$2,'B22 independent real reviewer acceptance fixture')`,
      [reviewGrantId,reviewerPersonId])

    try {
      await reviewChrome.openWorkspace("/platform")
      const reviewQueue = await reviewChrome.eval(`(async()=>{`+
        `const r=await fetch('/platform/organization-applications?action=review_queue');`+
        `return {status:r.status,body:await r.json()};`+
      `})()`)
      assert.equal(reviewQueue.status, 200)
      assert.ok(Array.isArray(reviewQueue.body.applications))
      const qApp1 = reviewQueue.body.applications.find((a:any)=>a.id===b22TaxAppId)
      const qApp2 = reviewQueue.body.applications.find((a:any)=>a.id===foreignAppId)
      assert.ok(qApp1, "Queue must contain submitted app 1")
      assert.ok(qApp2, "Queue must contain submitted app 2")
      assert.equal(qApp1.duplicate_review_required, false)
      assert.equal(qApp2.duplicate_review_required, true)

      // A real privileged queue response arrives after privacy concealment.
      // The refresh button starts hidden until the new staff grant is observed.
      // Trigger its actual handler once; subsequent clicks use the visible UI.
      await reviewChrome.eval("if(location.pathname!=='/platform')location.assign('/platform')")
      await reviewChrome.wait("location.pathname==='/platform' && !document.getElementById('workspace').hidden && !!document.getElementById('organization-review-refresh')")
      await reviewChrome.eval("document.getElementById('organization-review-refresh').onclick()")
      await reviewChrome.wait("document.getElementById('organization-review-list').textContent.includes('B22 Vergi Levhası Test Şirketi')")
      const delayedReviewReady=await reviewChrome.eval(`(()=>{
        const original=window.fetch;
        window.__b22ReviewLag={waiting:false,release:null,original};
        window.fetch=(...args)=>{
          const gate=window.__b22ReviewLag;
          if(gate && !gate.waiting && String(args[0]).includes('organization-applications?action=review_queue')){
            gate.waiting=true;
            return original(...args).then(response=>new Promise(resolve=>{gate.release=()=>resolve(response)}));
          }
          return original(...args);
        };
        return true;
      })()`)
      assert.equal(delayedReviewReady,true)
      try{
        await reviewChrome.click("#organization-review-refresh")
        await reviewChrome.wait("!!window.__b22ReviewLag?.release")
        await reviewChrome.eval("window.dispatchEvent(new Event('pagehide'))")
        assert.equal(await reviewChrome.eval("document.getElementById('organization-review-list').textContent"),"")
        assert.equal(await reviewChrome.eval("document.getElementById('organization-review-panel').hidden"),true)
        await reviewChrome.eval("window.__b22ReviewLag.release()")
        await reviewChrome.eval("(async()=>{await new Promise(r=>setTimeout(r,250));return true})()")
        assert.equal(await reviewChrome.eval("document.getElementById('organization-review-list').textContent"),"",
          "Delayed former privileged review response must not restore private tax identifiers")
        assert.equal(await reviewChrome.eval("document.getElementById('organization-review-panel').hidden"),true)
      }finally{
        await reviewChrome.eval("(()=>{if(window.__b22ReviewLag){window.fetch=window.__b22ReviewLag.original;delete window.__b22ReviewLag}return true})()")
      }
      await reviewChrome.send("Page.reload",{ignoreCache:true})
      await reviewChrome.wait("!document.getElementById('workspace').hidden")
      process.stdout.write("PASS B22 Chrome: delayed reviewer response after pagehide cannot repopulate private application DOM\n")

      // The submitted PDF is private but has no genuine server-side malware
      // verdict or proven safe staff viewer. The staff route must fail closed.
      const staffDocDownload = await reviewChrome.eval(`(async()=>{`+
        `const r=await fetch('/personal/organization-applications?action=document&application_id='+encodeURIComponent(${JSON.stringify(b22TaxAppId)}));`+
        `return {status:r.status,contentType:r.headers.get('content-type'),cache:r.headers.get('cache-control')};`+
      `})()`)
      assert.equal(staffDocDownload.status,503,"Reviewer must not download unscanned original document")
      assert.equal(staffDocDownload.cache,"no-store")
      assert.ok(!['application/pdf','image/png','image/jpeg'].includes(staffDocDownload.contentType),
        "Unscanned original media must not reach staff HTTP response")

      // Preview must be the server-generated PNG. Positive CI mode uses an
      // official free ClamAV database and real OS namespace isolation;
      // without either, the same real HTTP request MUST fail closed.
      const scanEnabled=process.env.DOGRUADRES_B22_SAFE_REVIEW_TEST==="true"
      const reviewPreview = await reviewChrome.eval(`(async()=>{
        const r=await fetch('/platform/organization-applications?action=review_preview&application_id='+
          encodeURIComponent(${JSON.stringify(b22TaxAppId)}));
        const raw=new Uint8Array(await r.arrayBuffer());
        return {status:r.status,type:r.headers.get('content-type'),
          cache:r.headers.get('cache-control'),length:raw.length,
          header:Array.from(raw.slice(0,8))};
      })()`)
      assert.equal(reviewPreview.cache,"no-store")
      if(scanEnabled){
        assert.equal(reviewPreview.status,200,"Signed local ClamAV and sandbox must provide safe PNG")
        assert.equal(reviewPreview.type,"image/png")
        assert.ok(reviewPreview.length>64&&reviewPreview.length<=4*1024*1024)
        assert.deepEqual(reviewPreview.header,[137,80,78,71,13,10,26,10])
      const evidenceAfterReview=await q(
        "select scanned_clamav_identity,preview_renderer_revision,safe_preview_sha256,octet_length(safe_preview_png)::int as png_bytes,scanned_at::text as scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
        [b22TaxAppId])
      assert.deepEqual(evidenceAfterReview,initialScanEvidence,
        "Matching ClamAV identity and exact immutable file must reuse the first scan/PNG without a cache rewrite")
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: upload scans once and same-signature private preview remains unchanged\n")
      }else{
        assert.equal(reviewPreview.status,503)
        assert.ok(!reviewPreview.type?.startsWith("image/"),
          "Staff must never receive a fake or raw preview on unavailable scan")
      }
      await reviewChrome.eval("document.getElementById('organization-review-refresh').onclick()")
      await reviewChrome.wait("document.getElementById('organization-review-list').textContent.includes('B22 Vergi Levhası Test Şirketi')")
      const openUnsafePreview = await reviewChrome.eval(`(()=>{
        const row=Array.from(document.querySelectorAll('#organization-review-list p'))
          .find(p=>p.textContent.includes('B22 Vergi Levhası Test Şirketi'));
        const button=Array.from(row?.querySelectorAll('button')||[])
          .find(b=>b.textContent==='Belgeyi Güvenli Önizle');
        if(!button)throw Error('Missing reviewed document preview action');
        button.click();return row.textContent.includes('ClamAV güncelliği kontrol ediliyor');
      })()`)
      assert.equal(openUnsafePreview,true)
      // Distinguish a real fail-closed image error from an HTTP/DOM stall.
      // A failed image must not masquerade as a generic 20-second timeout.
      const previewStatusExpr=scanEnabled?
        "document.getElementById('organization-review-list').textContent.includes('Güvenli görselin tamamı gösterildi') || document.getElementById('organization-review-list').textContent.includes('Tarama veya güvenli önizleme kullanılamıyor')":
        "document.getElementById('organization-review-list').textContent.includes('Tarama veya güvenli önizleme kullanılamıyor')"
      try{
        await reviewChrome.wait(previewStatusExpr)
      }catch(error){
        const snapshot=await reviewChrome.eval(`(()=>{
          const row=Array.from(document.querySelectorAll('#organization-review-list p'))
            .find(p=>p.textContent.includes('B22 Vergi Levhası Test Şirketi'));
          const preview=Array.from(row?.querySelectorAll('button')||[])
            .find(b=>b.textContent==='Belgeyi Güvenli Önizle');
          const approval=Array.from(row?.querySelectorAll('button')||[])
            .find(b=>b.textContent==='İşletmeyi Onayla');
          const image=row?.querySelector('img');
          return {rowPresent:!!row,previewDisabled:!!preview?.disabled,
            approvalReady:!!approval&&!approval.hidden&&!approval.disabled,
            imageComplete:!!image?.complete,imageWidth:image?.naturalWidth||0,
            note:row?.textContent?.includes('hazırlanıyor')?'loading':
              row?.textContent?.includes('kullanılamıyor')?'unavailable':
              row?.textContent?.includes('tamamı gösterildi')?'ready':'other'};
        })()`)
        throw Error("B22 preview browser state not settled: "+JSON.stringify(snapshot)+"; "+String(error))
      }
      const approvalState=await reviewChrome.eval(`(()=>{
        const row=Array.from(document.querySelectorAll('#organization-review-list p'))
          .find(p=>p.textContent.includes('B22 Vergi Levhası Test Şirketi'));
        const button=Array.from(row?.querySelectorAll('button')||[])
          .find(b=>b.textContent==='İşletmeyi Onayla');
        const image=row?.querySelector('img');
        const label=row?.textContent||'';
        return {ready:!!button&&!button.hidden&&!button.disabled,
          rasterVisible:!!image&&!image.hidden&&image.naturalWidth>0,
          scanComplete:label.includes('Virüs taramasından geçirilmiştir'),
          scanUnverified:label.includes('Virüs taraması doğrulanamadı')};
      })()`)
      assert.equal(approvalState.ready,scanEnabled,
        "Only a genuinely scanned and rendered preview may unlock review UI; preview must fail closed when scan or browser decode fails")
      assert.equal(approvalState.rasterVisible,scanEnabled)
      assert.equal(approvalState.scanComplete,scanEnabled,
        "Only a real successful safe preview may display completed antivirus scan")
      assert.equal(approvalState.scanUnverified,!scanEnabled,
        "Unavailable scanner or preview must display unsuccessful verification")
      if(scanEnabled)process.stdout.write("PASS B22 Chrome/HTTP/PG16: scanned PNG preview loaded and reviewer approval UI gated\n")
      if(scanEnabled){
        // Both pages must reach the actual browser from the protected, scanned
        // HTTP endpoint. Approval UI stays disabled until the reviewer can
        // scroll through the complete tall PNG, not just its first page.
        await reviewChrome.eval("document.getElementById('organization-review-refresh').onclick()");
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company'))");
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('Foreign Duplicate Company'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Belgeyi Güvenli Önizle');if(!button)throw Error('Missing private review button');button.click();return true})()");
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&p.querySelector('img')?.naturalHeight>=1700)");
        const multiPageBefore=await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('Foreign Duplicate Company'));const image=row?.querySelector('img');const box=row?.querySelector('[role=region]');const approval=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='İşletmeyi Onayla');return {height:image?.naturalHeight||0,scrollable:!!box&&box.scrollHeight>box.clientHeight+16,ready:!!approval&&!approval.hidden&&!approval.disabled};})()");
        assert.ok(multiPageBefore.height>=1700,"The browser must receive every PDF page");
        assert.equal(multiPageBefore.scrollable,true,"Multi-page preview must remain legible and scrollable");
        assert.equal(multiPageBefore.ready,false,"Approval must stay disabled before reaching the second page");
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('Foreign Duplicate Company'));const box=row?.querySelector('[role=region]');if(!box)throw Error('Missing accessible page scroll');box.scrollTop=box.scrollHeight;return true})()");
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&Array.from(p.querySelectorAll('button')).some(b=>b.textContent==='İşletmeyi Onayla'&&!b.hidden&&!b.disabled))");
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: full two-page PDF preview, approval disabled until final page scrolled\n");

        // The daemon stays genuine. Only this disposable task-only PostgreSQL
        // row simulates evidence previously recorded under an old signature.
        const signedPreviewUrl='/platform/organization-applications?action=review_preview&application_id='+encodeURIComponent(foreignAppId);
        const fetchSignedPreview=()=>reviewChrome.eval(
          "(async()=>{const r=await fetch("+JSON.stringify(signedPreviewUrl)+");return {status:r.status,type:r.headers.get('content-type')}})()");
        const beforeRenewal=(await q(
          "select scanned_clamav_identity,safe_preview_sha256,scanned_at::text scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
          [foreignAppId]))[0];
        assert.ok(beforeRenewal?.scanned_clamav_identity);
        const identityParts=beforeRenewal.scanned_clamav_identity.split("/");
        assert.equal(identityParts.length,3);
        assert.ok(Number(identityParts[1])>1);
        const staleIdentity=identityParts[0]+"/"+(Number(identityParts[1])-1)+"/"+identityParts[2];
        await q("update da_organization_application_document set scanned_clamav_identity=$1 where application_id=$2 and is_current=true",
          [staleIdentity,foreignAppId]);
        const freshPreview=await fetchSignedPreview();
        assert.equal(freshPreview.status,200,"Signature change requires successful real ClamAV renewal");
        assert.equal(freshPreview.type,"image/png");
        const afterRenewal=(await q(
          "select scanned_clamav_identity,safe_preview_sha256,scanned_at::text scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
          [foreignAppId]))[0];
        assert.equal(afterRenewal.scanned_clamav_identity,beforeRenewal.scanned_clamav_identity);
        assert.equal(afterRenewal.safe_preview_sha256,beforeRenewal.safe_preview_sha256,
          "Signature-only renewal must preserve identical PNG rather than re-rendering");
        assert.notEqual(afterRenewal.scanned_at,beforeRenewal.scanned_at);
        assert.equal((await fetchSignedPreview()).status,200);
        const afterSecond=(await q(
          "select scanned_clamav_identity,safe_preview_sha256,scanned_at::text scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
          [foreignAppId]))[0];
        assert.deepEqual(afterSecond,afterRenewal,
          "Repeated same-signature review must not rewrite scan evidence");

        // A damaged PNG hash cannot authorize a cached image; regenerate
        // under the real sandbox and scanner (no disabled safety checks).
        await q("update da_organization_application_document set safe_preview_sha256=$1 where application_id=$2 and is_current=true",
          ["0".repeat(64),foreignAppId]);
        const repairedPreview=await fetchSignedPreview();
        assert.equal(repairedPreview.status,200,"Damaged cached PNG must be regenerated safely");
        assert.equal(repairedPreview.type,"image/png");
        const afterRepair=(await q(
          "select scanned_clamav_identity,safe_preview_sha256,scanned_at::text scanned_at from da_organization_application_document where application_id=$1 and is_current=true",
          [foreignAppId]))[0];
        assert.equal(afterRepair.scanned_clamav_identity,beforeRenewal.scanned_clamav_identity);
        assert.match(afterRepair.safe_preview_sha256,/^[0-9a-f]{64}$/);
        assert.notEqual(afterRepair.safe_preview_sha256,"0".repeat(64));
        assert.notEqual(afterRepair.scanned_at,afterSecond.scanned_at);
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: changed signature triggers genuine re-scan; unchanged reuse; damaged PNG regenerated\n");

      }

      process.stdout.write("PASS B22 Chrome/HTTP/PG16: staff unscanned document denied, applicant original retained, foreign denied\n")

      const correctionRes = await reviewChrome.eval(`(async()=>{`+
        `const s=await (await fetch('/personal/session')).json();`+
        `const r=await fetch('/platform/organization-applications',{`+
          `method:'POST',`+
          `headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},`+
          `body:JSON.stringify({`+
            `action:'review_decision',`+
            `application_id:${JSON.stringify(foreignAppId)},`+
            `expected_version:3,`+
            `decision:'request_correction',`+
            `notes:'Lütfen vergi levhanızı güncel tarihli olarak tekrar yükleyiniz.'`+
          `})`+
        `});`+
        `return {status:r.status,body:await r.json()};`+
      `})()`)
      assert.equal(correctionRes.status, 200)
      assert.equal(correctionRes.body.status, "correction_requested")
      const correctionDocumentDenied=await reviewChrome.eval(`(async()=>{
        const r=await fetch('/personal/organization-applications?action=document&application_id='+encodeURIComponent(${JSON.stringify(foreignAppId)}));return r.status
      })()`)
      assert.equal(correctionDocumentDenied,403,"Review staff may not read correction-requested private documents")

      assert.equal((await q("select status,review_notes from da_organization_application where id=$1",[foreignAppId]))[0].status, "correction_requested")
      await foreignDraftChrome.click("#organization-draft-refresh")
      await foreignDraftChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&p.textContent.includes('Düzeltme istendi'))")
      await foreignDraftChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-draft-list p')).find(p=>p.textContent.includes('Foreign Duplicate Company'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Düzelt ve yeniden gönder');if(!button)throw Error('Missing correction selector');button.click();return true})()")
      await foreignDraftChrome.wait("!document.getElementById('organization-draft-withdraw').hidden")

      // Requesting correction cannot be bypassed by replaying the unchanged
      // submission. The genuine applicant must use the visible upload button.
      assert.equal(await foreignDraftChrome.eval("document.getElementById('organization-application-submit').hidden"),true)
      const unchangedSubmit=await foreignDraftChrome.eval(`(async()=>{
        const csrf=(await(await fetch('/personal/session')).json()).csrf_token;
        const r=await fetch('/personal/organization-applications',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':csrf},
          body:JSON.stringify({action:'submit',application_id:${JSON.stringify(foreignAppId)},expected_version:4})});
        return r.status;
      })()`)
      assert.equal(unchangedSubmit,409,"Correction must not permit unchanged resubmission")

      const noChangeSave=await foreignDraftChrome.eval(`(async()=>{
        const form=document.getElementById('organization-draft-form');
        const selected=Array.from(form.querySelectorAll('input[name=declared_activities]:checked'),x=>x.value);
        const body={...Object.fromEntries(new FormData(form)),
          declared_activities:selected,primary_activity:form.elements.primary_activity.value,
          application_id:${JSON.stringify(foreignAppId)},expected_version:4};
        const csrf=(await(await fetch('/personal/session')).json()).csrf_token;
        const r=await fetch('/personal/organization-applications',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify(body)});
        return r.status;
      })()`)
      assert.equal(noChangeSave,409,"Unmodified correction form must not reopen application")
      assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[foreignAppId]),
        [{status:"correction_requested",version:4}])

      const priorDraftAuditCount=Number((await q(
        "select count(*)::int n from da_audit_event where target_id=$1 and action='organization.application_draft_saved'",
        [foreignAppId]))[0].n)
      const reorderedOnlySave=await foreignDraftChrome.eval(`(async()=>{
        const form=document.getElementById('organization-draft-form');
        const selected=Array.from(form.querySelectorAll('input[name=declared_activities]:checked'),x=>x.value).reverse();
        const body={...Object.fromEntries(new FormData(form)),
          declared_activities:selected,primary_activity:form.elements.primary_activity.value,
          application_id:${JSON.stringify(foreignAppId)},expected_version:4};
        const csrf=(await(await fetch('/personal/session')).json()).csrf_token;
        const r=await fetch('/personal/organization-applications',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify(body)});
        return r.status;
      })()`)
      assert.equal(reorderedOnlySave,409,"Reordering declared activities must not count as a correction")
      assert.equal(Number((await q(
        "select count(*)::int n from da_audit_event where target_id=$1 and action='organization.application_draft_saved'",
        [foreignAppId]))[0].n),priorDraftAuditCount,"Order-only retry must not add audit")
      assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[foreignAppId]),
        [{status:"correction_requested",version:4}])
      const priorRevisions=await q(
        "select version,storage_key,original_sha256,is_current from da_organization_application_document where application_id=$1 order by version",
        [foreignAppId])
      assert.equal(priorRevisions.length,1)
      // Replace the former EOF-shaped PDF stub: upload now requires a genuine
      // ClamAV scan AND sandbox rendering before marking a correction saved.
      // Change exactly eight metadata bytes so PDF xref offsets and both pages
      // remain valid, while the immutable original SHA-256 really changes.
      const correctedPdf=Buffer.from(twoPagePdfBase64,"base64")
      const previousTitle=Buffer.from("/Title (untitled)","ascii")
      const correctedTitle=Buffer.from("/Title (changed!)","ascii")
      assert.equal(previousTitle.length,correctedTitle.length)
      const titleOffset=correctedPdf.indexOf(previousTitle)
      assert.ok(titleOffset>0,"Expected known two-page PDF metadata")
      correctedTitle.copy(correctedPdf,titleOffset)
      assert.notEqual(createHash("sha256").update(correctedPdf).digest("hex"),
        createHash("sha256").update(Buffer.from(twoPagePdfBase64,"base64")).digest("hex"))
      // Wizard: document selection is only honored on the document step.
      await foreignDraftChrome.click('#organization-step-to-document')
      const correctionSelection=await foreignDraftChrome.eval(`(()=>{
        const raw=atob(${JSON.stringify(correctedPdf.toString("base64"))});
        const file=new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],
          "duzeltilmis-vergi-levhasi.pdf",{type:"application/pdf"});
        const input=document.getElementById('organization-document-file');
        const transfer=new DataTransfer();transfer.items.add(file);
        input.files=transfer.files;
        input.dispatchEvent(new Event('change',{bubbles:true}));
        return {status:document.getElementById('organization-document-status').textContent,
          submitHidden:document.getElementById('organization-application-submit').hidden};
      })()`)
      assert.ok(correctionSelection.status.includes("Dosya seçildi:"))
      assert.ok(correctionSelection.status.includes("Henüz virüs taramasından geçirilmedi"),
        "Selecting a file must not claim successful antivirus scanning")
      assert.equal(correctionSelection.submitHidden,true)
      assert.equal(Number((await q("select count(*)::int n from da_organization_application_document where application_id=$1",[foreignAppId]))[0].n),1,
        "Selecting a file must not upload it")
      await foreignDraftChrome.click("#organization-document-upload")
      try {
        await foreignDraftChrome.wait("document.getElementById('organization-document-status').textContent.includes('başarıyla yüklendi') || document.getElementById('organization-document-status').textContent.includes('başarısız oldu')")
      }catch(error){
        const state=await foreignDraftChrome.eval("document.getElementById('organization-document-status').textContent")
        throw Error("B22 correction upload remained unresolved: "+state+"; "+String(error))
      }
      assert.equal(await foreignDraftChrome.eval("document.getElementById('organization-document-status').textContent.includes('başarıyla yüklendi')"),true,
        "Updated real PDF must pass ClamAV and isolated preview during corrected upload")
      assert.equal(await foreignDraftChrome.eval("document.getElementById('organization-document-status').textContent.includes('virüs taramasından geçirildi')"),true,
        "Only a successfully scanned and persistently stored upload may claim clean ClamAV status")
      await foreignDraftChrome.wait("!document.getElementById('organization-application-submit').hidden && !document.getElementById('organization-application-submit').disabled")
      assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[foreignAppId]),
        [{status:"draft",version:5}])
      const revised=await q(
        "select version,storage_key,original_sha256,is_current from da_organization_application_document where application_id=$1 order by version",
        [foreignAppId])
      assert.equal(revised.length,2)
      assert.equal(revised[0].storage_key,priorRevisions[0].storage_key)
      assert.equal(revised[0].original_sha256,priorRevisions[0].original_sha256)
      assert.equal(revised[0].is_current,false)
      assert.equal(revised[1].version,2)
      assert.equal(revised[1].is_current,true)
      assert.equal(revised[1].original_sha256,createHash("sha256").update(correctedPdf).digest("hex"))
      for(const doc of revised)assert.ok(readFileSync(join(taxDir,doc.storage_key)).length>8)
      // Observe only the synthetic submission's HTTP status. The existing
      // real UI button remains the actor; never replace it with a direct POST.
      await foreignDraftChrome.eval(`(()=>{
        const original=window.fetch,trace={original,seen:false,http:null};
        window.__b22SubmitTrace=trace;
        window.fetch=(...args)=>{
          const opts=args[1]||{};
          if(opts.method==='POST'&&String(opts.body||'').includes('"action":"submit"')){
            trace.seen=true;
            return original(...args).then(r=>{trace.http=r.status;return r;},
              e=>{trace.http=-1;throw e;});
          }
          return original(...args);
        };
        return true;
      })()`)
      try{
        await foreignDraftChrome.click("#organization-application-submit")
        await foreignDraftChrome.wait("document.getElementById('organization-draft-status').textContent.includes('Başvuru platform incelemesine başarıyla gönderildi')")
      }catch(error){
        const actual=await q("select status,version from da_organization_application where id=$1",[foreignAppId])
        const browser=await foreignDraftChrome.eval(`(()=>{
          const note=document.getElementById('organization-draft-status')?.textContent||'';
          const button=document.getElementById('organization-application-submit');
          return {requestSeen:!!window.__b22SubmitTrace?.seen,
            httpStatus:window.__b22SubmitTrace?.http??null,
            uiState:note.includes('Başvuru sonucu belirsiz')?'uncertain':
              note.includes('Taslak değişmiş')?'conflict':
              note.includes('Başvuru gönderilemedi')?'failed':
              note.includes('Başvuru platform incelemesine başarıyla gönderildi')?'success':'other',
            buttonDisabled:!!button?.disabled};
        })()`)
        throw Error("B22 real corrected resubmission did not confirm: "+
          JSON.stringify({applicationState:actual,browser})+"; "+String(error))
      }finally{
        await foreignDraftChrome.eval(`(()=>{
          const t=window.__b22SubmitTrace;
          if(t){window.fetch=t.original;delete window.__b22SubmitTrace;}
          return true;
        })()`)
      }
      assert.deepEqual(await q("select status,version from da_organization_application where id=$1",[foreignAppId]),
        [{status:"submitted",version:6}])
      // Withdraw the resubmitted application through its actual submitted-row
      // action; document versions must remain after the withdrawal.
      await foreignDraftChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('Foreign Duplicate Company')&&p.textContent.includes('Başvuru gönderildi'))")
      await foreignDraftChrome.eval(`(()=>{
        const row=Array.from(document.querySelectorAll('#organization-draft-list p'))
          .find(p=>p.textContent.includes('Foreign Duplicate Company')&&p.textContent.includes('Başvuru gönderildi'));
        const button=Array.from(row?.querySelectorAll('button')||[])
          .find(b=>b.textContent==='Başvuruyu geri çek');
        if(!button)throw Error('Missing submitted withdrawal action');
        button.click();return true;
      })()`)

      await foreignDraftChrome.wait("document.getElementById('organization-draft-status').textContent.includes('geri çekildi')")
      const withdrawn=await q("select status,version from da_organization_application where id=$1",[foreignAppId])
      assert.deepEqual(withdrawn,[{status:"withdrawn",version:7}])
      assert.equal(Number((await q("select count(*)::int n from da_organization_application_document where application_id=$1",[foreignAppId]))[0].n),2,"Withdraw must retain both private tax certificate revisions")
      const withdrawOutbox=await q("select x.id from da_audit_event a join da_security_outbox x on x.audit_event_id=a.id where a.target_id=$1 and a.action='organization.application_withdrawn'",[foreignAppId])
      assert.equal(withdrawOutbox.length,1,"Withdraw requires one durable outboxed audit")
      // CodeQL #25 (original line 7503): use CDP value arguments rather than
      // building executable JavaScript from the withdrawn application ID.
      const deniedAfterWithdraw=await reviewChrome.callFunction(
        `async function(applicationId){
          const s=await (await fetch('/personal/session')).json();
          const r=await fetch('/platform/organization-applications',{
            method:'POST',
            headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
            body:JSON.stringify({
              action:'review_decision',application_id:applicationId,
              expected_version:7,decision:'approve'
            })
          });
          return r.status;
        }`,
        foreignAppId)
      assert.equal(deniedAfterWithdraw,409,"Staff may not approve an applicant-withdrawn application")
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: corrected tax certificate resubmission required new upload; two versions retained; withdrawn approval denied\n")

      const orgsCountBefore = Number((await q("select count(*)::int n from da_organization"))[0].n)
      const membsCountBefore = Number((await q("select count(*)::int n from da_organization_membership"))[0].n)

      // Two concurrent, identical authorized approval requests must not create
      // two Organizations or two protected Owners. The loser gets stale-version
      // 409; no direct DB write, user impersonation or privileged shortcut.
      const approveRace = await reviewChrome.eval(`(async()=>{`+
        `const s=await (await fetch('/personal/session')).json();`+
        `const body=JSON.stringify({action:'review_decision',`+
          `application_id:${JSON.stringify(b22TaxAppId)},`+
          `expected_version:3,decision:'approve',`+
          `notes:'Vergi levhası doğrulandı, kuruluş onaylandı.'});`+
        `const responses=await Promise.all([0,1].map(()=>fetch('/platform/organization-applications',{`+
          `method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},body})));`+
        `return Promise.all(responses.map(async r=>({status:r.status,body:await r.json()})));`+
      `})()`)
      assert.deepEqual(approveRace.map((r:any)=>r.status).sort((a:number,b:number)=>a-b),[200,409],
        "Two concurrent review approvals must have exactly one winner")
      const approveRes=approveRace.find((r:any)=>r.status===200)
      assert.ok(approveRes)
      assert.equal(approveRes.status, 200)
      assert.equal(approveRes.body.status, "approved")
      const approvedOrgId = approveRes.body.organization_id
      assert.ok(approvedOrgId, "Approval must return created organization_id")

      const orgRow = (await q("select id,name,tax_identifier,status from da_organization where id=$1",[approvedOrgId]))[0]
      assert.equal(orgRow.name, "B22 Vergi Levhası Test Şirketi")
      assert.equal(orgRow.tax_identifier, b22TaxId)
      assert.equal(orgRow.status, "active")

      const membRow = (await q("select person_id,role,status,protected_owner from da_organization_membership where organization_id=$1",[approvedOrgId]))[0]
      assert.equal(membRow.person_id, signupPerson)
      assert.equal(membRow.role, "owner")
      assert.equal(membRow.protected_owner, true)

      const reviewAudits = await q("select action,target_id from da_audit_event where target_id=$1 or target_id=$2", [b22TaxAppId, approvedOrgId])
      assert.ok(reviewAudits.some((a:any)=>a.action==="organization.application_approved"))
      assert.ok(reviewAudits.some((a:any)=>a.action==="organization.provisioned"))
      assert.equal(reviewAudits.filter((a:any)=>a.action==="organization.application_approved").length,1,
        "Only the winning approval can write the application approval audit")
      assert.equal(reviewAudits.filter((a:any)=>a.action==="organization.provisioned").length,1,
        "Only one canonical Organization provisioning audit")
      const persistedApprovalOutbox=await q(
        "select count(*)::int n from da_security_outbox x join da_audit_event a on a.id=x.audit_event_id where a.target_id=$1 and a.action='organization.application_approved'",
        [b22TaxAppId])
      assert.equal(Number(persistedApprovalOutbox[0].n),1,"One durable approval outbox event")
      const applicantOrganization=await signupChrome.eval("(async()=>{const r=await fetch('/personal/organizations');return {status:r.status,body:await r.json()}})()")
      assert.equal(applicantOrganization.status,200)
      assert.ok(applicantOrganization.body.organizations.some((o:any)=>o.id===approvedOrgId&&o.role==="owner"),
        "Applicant must see their newly approved Organization as Owner in actual browser session")
      const foreignOrganization=await foreignDraftChrome.eval("(async()=>{const r=await fetch('/personal/organizations');return {status:r.status,body:await r.json()}})()")
      assert.equal(foreignOrganization.status,200)
      assert.equal(foreignOrganization.body.organizations.some((o:any)=>o.id===approvedOrgId),false,
        "A foreign Person cannot see the newly approved Organization")

      assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n), orgsCountBefore + 1)

      assert.equal(Number((await q("select count(*)::int n from da_organization_membership"))[0].n), membsCountBefore + 1)

      // One canonical Person may apply for a SECOND, individual commercial
      // business without becoming a second Person or acquiring foreign rights.
      // Exercise two private PNG versions and actual review/owner provisioning.
      const individualAppId="daorgapp_"+randomBytes(16).toString("hex")
      const individualTaxId="12345678901" // isolated synthetic 11-digit identity
      const onePixelPng="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"
      const individualFlow=await signupChrome.eval(`(async()=>{
        const csrf=(await (await fetch('/personal/session')).json()).csrf_token;
        const send=async body=>{
          const r=await fetch('/personal/organization-applications',{method:'POST',
            headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify(body)});
          return {status:r.status,body:await r.json()};
        };
        const app=${JSON.stringify(individualAppId)};
        const created=await send({application_id:app,expected_version:0,
          business_kind:'individual_business',legal_name:'B22 Sahis Isletmesi',
          tax_identifier:${JSON.stringify(individualTaxId)},
          landline_phone:'+90 212 555 13 57',
          declared_activities:['service_repair'],primary_activity:'service_repair'});
        const upload1=await send({action:'upload_document',application_id:app,
          expected_version:1,filename:'levha.png',file_base64:${JSON.stringify(onePixelPng)}});
        const upload2=await send({action:'upload_document',application_id:app,
          expected_version:2,filename:'levha.png',file_base64:${JSON.stringify(onePixelPng)}});
        const submitted=await send({action:'submit',application_id:app,expected_version:3});
        return {created,upload1,upload2,submitted};
      })()`)
      assert.deepEqual(
        [individualFlow.created.status,individualFlow.upload1.status,
         individualFlow.upload2.status,individualFlow.submitted.status],
        [201,200,200,200],
        "Individual commercial business must save, replace private document and submit"
      )
      assert.equal(individualFlow.submitted.body.status,"submitted")
      assert.equal(individualFlow.submitted.body.version,4)
      assert.equal(individualFlow.upload2.body.document.mime_type,"image/png")
      assert.equal(individualFlow.upload2.body.document.version,2)
      const documentHistory=await q(
        "select version,is_current,storage_key from da_organization_application_document where application_id=$1 order by version",
        [individualAppId])
      assert.deepEqual(documentHistory.map((d:any)=>[Number(d.version),d.is_current]),
        [[1,false],[2,true]],"Both tax certificate revisions must remain durable")
      assert.notEqual(documentHistory[0].storage_key,documentHistory[1].storage_key)
      for(const doc of documentHistory)
        assert.ok(readFileSync(join(taxDir,doc.storage_key)).length>8,
          "Each historical private document file must still exist")
      const individualBefore=Number((await q("select count(*)::int n from da_organization"))[0].n)
      const individualDecision=await reviewChrome.eval(`(async()=>{
        const csrf=(await (await fetch('/personal/session')).json()).csrf_token;
        const r=await fetch('/platform/organization-applications',{method:'POST',
          headers:{'content-type':'application/json','x-csrf-token':csrf},
          body:JSON.stringify({action:'review_decision',
            application_id:${JSON.stringify(individualAppId)},expected_version:4,decision:'approve'})});
        return {status:r.status,body:await r.json()};
      })()`)
      assert.equal(individualDecision.status,200)
      assert.equal(individualDecision.body.status,"approved")
      const individualOrg=individualDecision.body.organization_id
      assert.ok(individualOrg&&individualOrg!==approvedOrgId)
      const individualOrgRow=await q("select name,tax_identifier,status from da_organization where id=$1",[individualOrg])
      assert.deepEqual(individualOrgRow,[{name:"B22 Sahis Isletmesi",tax_identifier:individualTaxId,status:"active"}])
      const individualOwner=await q(
        "select person_id,role,status,protected_owner from da_organization_membership where organization_id=$1",
        [individualOrg])
      assert.deepEqual(individualOwner,[{
        person_id:signupPerson,role:"owner",status:"active",protected_owner:true
      }])
      assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
        individualBefore+1,"Individual business must add exactly one Organization")
      const individualApprovalAudit=await q(
        "select a.id from da_audit_event a join da_security_outbox o on o.audit_event_id=a.id where a.target_id=$1 and a.action='organization.application_approved'",
        [individualAppId])
      assert.equal(individualApprovalAudit.length,1,"Independent individual approval must persist one audit/outbox")
      const applicantTwoOrganizations=await signupChrome.eval(
        "(async()=>{const r=await fetch('/personal/organizations');return {status:r.status,body:await r.json()}})()")
      assert.equal(applicantTwoOrganizations.status,200)
      for(const id of [approvedOrgId,individualOrg])
        assert.ok(applicantTwoOrganizations.body.organizations.some((o:any)=>o.id===id&&o.role==="owner"),
          "One Person must see both independently approved businesses")
      await runAuthorizedForeignHistoricalOrderCheck({
        other: signupChrome,
        otherOrgId: approvedOrgId,
        ownerOrgId: organizations[1].id,
        orderGroupId: zeroOrderGroupId as string,
        otherCustomerId: registered[0].actor_id,
        ownerCustomerId: nativeCustomer.id,
        personId: signupPerson,
        buyerToken: primaryCustomerToken!,
        foundation,
        q,
      })
      const foreignSecondOrganization=await foreignDraftChrome.eval(
        "(async()=>{const r=await fetch('/personal/organizations');return {status:r.status,body:await r.json()}})()")
      assert.equal(foreignSecondOrganization.status,200)
      assert.equal(foreignSecondOrganization.body.organizations.some((o:any)=>o.id===individualOrg),false)
      // Adding a second approved Organization changes the canonical scope.
      // The real UI intentionally conceals stale private views on the observer
      // mismatch; the Person must reload and pass live session/authority checks
      // before the newly approved application becomes visible again.
      await signupChrome.send("Page.reload",{ignoreCache:true})
      await signupChrome.wait("!document.getElementById('workspace').hidden")
      await signupChrome.click("#organization-draft-refresh")
      await signupChrome.wait(
        "Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('B22 Sahis Isletmesi')&&p.textContent.includes('Başvuru onaylandı'))")

      // Approved drag-and-drop path: Chrome DOM drop event + actual visible
      // upload click, using the existing private HTTP/PG16 document service.
      // A drop alone must not write anything, and a withdrawn draft retains it.
      const dragApplicationId="daorgapp_"+randomBytes(16).toString("hex")
      const dragDraft=await signupChrome.eval(`(async()=>{
        const s=await (await fetch('/personal/session')).json();
        const r=await fetch('/personal/organization-applications',{
          method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
          body:JSON.stringify({
            application_id:${JSON.stringify(dragApplicationId)},expected_version:0,
            business_kind:'individual_business',legal_name:'B22 Drag Drop Fixture',
            landline_phone:'+90 212 555 23 89',
            declared_activities:['service_repair'],primary_activity:'service_repair'
          })
        });return {status:r.status,body:await r.json()};
      })()`)
      assert.equal(dragDraft.status,201)
      assert.equal(dragDraft.body.version,1)
      const dragOrgCount=Number((await q("select count(*)::int n from da_organization"))[0].n)
      await signupChrome.click("#organization-draft-refresh")
      await signupChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('B22 Drag Drop Fixture'))")
      assert.equal(await signupChrome.eval(`(()=>{
        const row=Array.from(document.querySelectorAll('#organization-draft-list p'))
          .find(p=>p.textContent.includes('B22 Drag Drop Fixture'));
        const edit=Array.from(row?.querySelectorAll('button')||[])
          .find(b=>b.textContent.includes('Taslağı düzenle'));
        if(!edit)return false;
        edit.click();return true;
      })()`),true)
      await signupChrome.click('#organization-step-to-document')
      await signupChrome.wait("!document.getElementById('organization-document-section').hidden")
      const badDrop=await signupChrome.eval(`(()=>{
        const transfer=new DataTransfer();
        for(const name of ['one.png','two.png'])
          transfer.items.add(new File([new Uint8Array([1])],name,{type:'image/png'}));
        const zone=document.getElementById('organization-document-dropzone');
        const accepted=!zone.dispatchEvent(new DragEvent('drop',
          {bubbles:true,cancelable:true,dataTransfer:transfer}));
        return {accepted,message:document.getElementById('organization-document-status').textContent};
      })()`)
      assert.deepEqual(badDrop,{
        accepted:true,message:'Lütfen aynı anda yalnız bir belge bırakın.'
      },"Multiple dropped files must not be silently accepted")
      const goodDrop=await signupChrome.eval(`(()=>{
        const bytes=Uint8Array.from(atob(${JSON.stringify(onePixelPng)}),c=>c.charCodeAt(0));
        const transfer=new DataTransfer();
        transfer.items.add(new File([bytes],'levha.png',{type:'image/png'}));
        const zone=document.getElementById('organization-document-dropzone');
        const accepted=!zone.dispatchEvent(new DragEvent('drop',
          {bubbles:true,cancelable:true,dataTransfer:transfer}));
        return {accepted,selected:document.getElementById('organization-document-status')
          .textContent.includes('Dosya seçildi: levha.png.'),
          submitHidden:document.getElementById('organization-application-submit').hidden};
      })()`)
      assert.deepEqual(goodDrop,{accepted:true,selected:true,submitHidden:true})
      assert.equal(Number((await q(
        "select count(*)::int n from da_organization_application_document where application_id=$1",
        [dragApplicationId]))[0].n),0,"A dropped file alone must not start a document write")
      await signupChrome.click("#organization-document-upload")
      await signupChrome.wait("document.getElementById('organization-document-status').textContent.includes('başarıyla yüklendi')")
      const dragDocument=await q(`select version,mime_type,original_byte_length,original_sha256
        from da_organization_application_document where application_id=$1 and is_current=true`,
        [dragApplicationId])
      assert.equal(dragDocument.length,1)
      assert.equal(Number(dragDocument[0].version),1)
      assert.equal(dragDocument[0].mime_type,'image/png')
      assert.equal(Number(dragDocument[0].original_byte_length),Buffer.from(onePixelPng,'base64').length)
      assert.equal(dragDocument[0].original_sha256,
        createHash('sha256').update(Buffer.from(onePixelPng,'base64')).digest('hex'))
      const dragWithdrawal=await signupChrome.eval(`(async()=>{
        const s=await (await fetch('/personal/session')).json();
        const r=await fetch('/personal/organization-applications',{
          method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
          body:JSON.stringify({action:'withdraw',application_id:${JSON.stringify(dragApplicationId)},
            expected_version:2})
        });return {status:r.status,body:await r.json()};
      })()`)
      assert.equal(dragWithdrawal.status,200)
      assert.equal(dragWithdrawal.body.status,'withdrawn')
      assert.equal((await q("select status from da_organization_application where id=$1",
        [dragApplicationId]))[0].status,'withdrawn')
      assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),dragOrgCount,
        "Uploading and withdrawing a private draft must not provision an Organization")
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: PNG drag drop requires visible upload, private hash persisted, multi-drop denied, withdrawn without Organization\n")

      // Read-only verification against every persisted private revision.
      // No cleanup, no paths/keys/Person data in the audit output.
      const inventory=await inspectTaxCertificateSnapshot(pg,taxDir)
      assert.ok(inventory.referenced>=4,"Both original and replaced private document revisions must exist")
      assert.deepEqual(inventory,{
        referenced:inventory.referenced,intact:inventory.referenced,
        missingOrCorrupted:0,unreferenced:0,unexpectedEntries:0
      },"Read-only PostgreSQL transaction and private disk must reconcile all revisions")
      // Run the real Medusa CLI entry function with a fresh SQL client while
      // the B22 sentinel guarantees a task-owned disposable DB and private dir.
      await taxCertificateInventory({container} as any)

      // The review API already pages by 100. Verify the actual staff UI can
      // traverse page two on disposable PostgreSQL, not just fetch page one.
      const reviewOverflowIds=Array.from({length:101},()=>
        "daorgapp_"+randomBytes(16).toString("hex"))
      // Exactly one of 101 queue rows is created, scanned and submitted through
      // a real applicant browser. The other 100 are disposable pagination rows.
      const documentedReviewId=reviewOverflowIds[1]
      const paginationOnlyIds=reviewOverflowIds.filter(id=>id!==documentedReviewId)
      try{
        await q(`insert into da_organization_application
          (id,applicant_person_id,business_kind,legal_name,landline_phone,
           tax_identifier,declared_activities,primary_activity,status,version,updated_at)
          select x.id,$2,'legal_company',
            'B22 Pagination Fixture '||x.ordinality::text,$3,
            lpad(x.ordinality::text,10,'0'),jsonb_build_array('service_repair'),
            'service_repair','submitted',1,
            clock_timestamp()-(x.ordinality*interval '1 second')
          from unnest($1::text[]) with ordinality as x(id,ordinality)`,
          [paginationOnlyIds,signupPerson,draftLandline])
        const documentedCreate=await signupChrome.callFunction(
          `async function(id){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({application_id:id,expected_version:0,
                business_kind:'legal_company',legal_name:'B22 Pagination Document Fixture',
                landline_phone:'+90 212 555 00 00',tax_identifier:'1087654321',
                declared_activities:['service_repair'],primary_activity:'service_repair'})
            });
            return {status:r.status,body:await r.json()};
          }`,documentedReviewId)
        assert.equal(documentedCreate.status,201)
        assert.equal(documentedCreate.body.version,1)
        const documentedUpload=await signupChrome.callFunction(
          `async function(id,png){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'upload_document',application_id:id,
                expected_version:1,filename:'pagination-certificate.png',file_base64:png})
            });
            return {status:r.status,body:await r.json()};
          }`,documentedReviewId,onePixelPng)
        assert.equal(documentedUpload.status,200)
        assert.equal(documentedUpload.body.version,2)
        await signupChrome.click('#organization-draft-refresh')
        await signupChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('B22 Pagination Document Fixture'))")
        await signupChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-draft-list p')).find(p=>p.textContent.includes('B22 Pagination Document Fixture'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Taslağı düzenle');if(!button)throw Error('Documented draft edit missing');button.click();return true})()")
        await signupChrome.click('#organization-draft-form input[name=legal_name]')
        await signupChrome.eval("document.querySelector('#organization-draft-form input[name=legal_name]').select()")
        await signupChrome.send('Input.insertText',{text:'B22 Pagination Edited Document'})
        await signupChrome.click('#organization-draft-form button[type=submit]')
        await signupChrome.wait("document.getElementById('organization-draft-status').textContent.includes('Yüklü vergi levhası korundu')")
        const persistedDocumentUi=await signupChrome.eval("({info:document.getElementById('organization-document-info').textContent,submitHidden:document.getElementById('organization-application-submit').hidden})")
        assert.match(persistedDocumentUi.info,/Yüklü vergi levhası: v1/)
        assert.equal(persistedDocumentUi.submitHidden,false,
          'Changing only application details must preserve submit with existing scanned document')
        assert.deepEqual(await q('select status,version from da_organization_application where id=$1',[documentedReviewId]),
          [{status:'draft',version:3}])
        assert.equal(Number((await q('select count(*)::int n from da_organization_application_document where application_id=$1',[documentedReviewId]))[0].n),1,
          'Details-only edit must not re-upload or replace the document')
        await signupChrome.click('#organization-application-submit')
        await signupChrome.wait("document.getElementById('organization-draft-status').textContent.includes('Başvuru platform incelemesine başarıyla gönderildi')")
        assert.deepEqual(await q('select status,version from da_organization_application where id=$1',[documentedReviewId]),
          [{status:'submitted',version:4}])
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: details-only edit preserves scanned document, submit UI and one private revision\n")
        const firstReviewPage=await reviewChrome.eval(`(async()=>{
          const r=await fetch('/platform/organization-applications?action=review_queue');
          const body=await r.json();
          return {status:r.status,count:body.applications?.length,more:!!body.next_cursor};
        })()`)
        assert.deepEqual(firstReviewPage,{status:200,count:100,more:true},
          "Authorized reviewer must get a real bounded first page and cursor")
        const unauthorizedReview=await signupChrome.eval(`(async()=>{
          const r=await fetch('/platform/organization-applications?action=review_queue');
          return r.status;
        })()`)
        assert.equal(unauthorizedReview,403,
          "Applicant cannot read the platform-wide submitted queue")
        await reviewChrome.send("Page.bringToFront")
        await reviewChrome.wait("document.visibilityState==='visible'")
        await reviewChrome.send("Page.reload",{ignoreCache:true})
        await reviewChrome.wait("!document.getElementById('workspace').hidden")
        await reviewChrome.eval("document.getElementById('organization-review-refresh').onclick()")
        // The panel and pagination control can appear one render tick before
        // the first HTTP page's rows are painted. Wait for the actual 100
        // authenticated results, not just the visible container.
        await reviewChrome.wait("!document.getElementById('organization-review-panel').hidden && "+
          "!document.getElementById('organization-review-more').hidden && "+
          "document.querySelectorAll('#organization-review-list p').length===100 && "+
          "(()=>{const r=document.getElementById('organization-review-more').getBoundingClientRect();"+
          "return r.width>0&&r.height>0})()")
        assert.equal(await reviewChrome.eval(
          "document.querySelectorAll('#organization-review-list p').length"),100)
        await reviewChrome.click("#organization-review-more")
        await reviewChrome.wait(
          "document.querySelectorAll('#organization-review-list p').length===101")
        const secondPageUi=await reviewChrome.eval(`(()=>({
          count:document.querySelectorAll('#organization-review-list p').length,
          moreHidden:document.getElementById('organization-review-more').hidden,
          unique:new Set(Array.from(document.querySelectorAll('#organization-review-list p')).map(
            p=>p.textContent)).size
        }))()`)
        assert.deepEqual(secondPageUi,{count:101,moreHidden:true,unique:101},
          "Real Chrome must append exactly 1 remaining distinct submitted application")
        // A document row on the first page must stay interactive after page 2
        // loads. The request sequence protects HTTP responses, not live rows.
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('B22 Pagination Edited Document'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Belgeyi Güvenli Önizle');if(!button)throw Error('Missing page-1 safe preview');button.click();return true})()")
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('B22 Pagination Edited Document')&&p.querySelector('img')?.naturalWidth>0)")
        const previewAfterMore=await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('B22 Pagination Edited Document'));const image=row?.querySelector('img');const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='İşletmeyi Onayla');return {imageVisible:!!image&&!image.hidden,approveReady:!!button&&!button.disabled&&!button.hidden};})()")
        assert.deepEqual(previewAfterMore,{imageVisible:true,approveReady:true},
          'Page-1 scanned preview and gated approval must work after appending page 2')
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: page-1 safe document preview still works after page-2 pagination\n")

        // Real authorized staff button starts review, never provisions an Org.
        // Use only an isolated task-owned application and no protected data.
        const stagedId=reviewOverflowIds[0]
        // Do not alter the first applicant's session or source-owned
        // registration proof acceptance later in this journey. Use the
        // already authenticated SECOND applicant and a disposable row.
        await q("update da_organization_application set applicant_person_id=$1 where id=$2",
          [foreignPersonId,stagedId])
        const organizationCountBeforeReview=Number((await q(
          "select count(*)::int n from da_organization"))[0].n)
        const clickReview=await reviewChrome.eval(
          "(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p'))"+
          ".find(p=>p.textContent.startsWith('B22 Pagination Fixture 1 ('));"+
          "const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='İncelemeye Al');"+
          "if(!button)throw Error('Missing staff in-review action');button.click();return true})()")
        assert.equal(clickReview,true)
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.startsWith('B22 Pagination Fixture 1 (')&&p.textContent.includes('İncelemede'))")
        assert.deepEqual(await q(
          "select status,version from da_organization_application where id=$1",[stagedId]),
          [{status:"in_review",version:2}])
        const inReviewAudit=await q(
          "select count(*)::int n from da_audit_event where action='organization.application_in_review' and target_id=$1",
          [stagedId])
        assert.equal(Number(inReviewAudit[0].n),1,"Review start must be auditable exactly once")
        assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),
          organizationCountBeforeReview,"Starting review must not create a business")

        const applicantStage=await foreignDraftChrome.eval(
          "(async()=>{const r=await fetch('/personal/organization-applications');"+
          "const body=await r.json();return {status:r.status,items:body.drafts||[]}})()")
        assert.equal(applicantStage.status,200)
        assert.ok(applicantStage.items.some((x:any)=>x.id===stagedId&&x.status==="in_review"),
          "Applicant must see only their own current in-review application")

        const replayReview=await reviewChrome.eval(
          "(async()=>{const s=await(await fetch('/personal/session')).json();"+
          "const r=await fetch('/platform/organization-applications',{method:'POST',"+
          "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
          "body:JSON.stringify({action:'review_decision',application_id:"+JSON.stringify(stagedId)+
          ",expected_version:2,decision:'start_review'})});return r.status})()")
        assert.equal(replayReview,409,"Already in review cannot be started twice")
        const foreignReview=await foreignDraftChrome.eval(
          "(async()=>{const s=await(await fetch('/personal/session')).json();"+
          "const r=await fetch('/platform/organization-applications',{method:'POST',"+
          "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
          "body:JSON.stringify({action:'review_decision',application_id:"+JSON.stringify(stagedId)+
          ",expected_version:2,decision:'reject',notes:'not authorized'})});return r.status})()")
        assert.equal(foreignReview,403,"Applicant cannot issue platform review decisions")
        const ownerWithdraw=await foreignDraftChrome.eval(
          "(async()=>{const s=await(await fetch('/personal/session')).json();"+
          "const r=await fetch('/personal/organization-applications',{method:'POST',"+
          "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
          "body:JSON.stringify({action:'withdraw',application_id:"+JSON.stringify(stagedId)+
          ",expected_version:2})});return {status:r.status,body:await r.json()}})()")
        assert.equal(ownerWithdraw.status,200,"Applicant can withdraw an undecided in-review application")
        assert.equal(ownerWithdraw.body.status,"withdrawn")
        assert.deepEqual(await q(
          "select status,version from da_organization_application where id=$1",[stagedId]),
          [{status:"withdrawn",version:3}])
        // The old staff row is still connected, but the applicant has
        // withdrawn. A real reviewer reject click must show a visible 409
        // rather than silently swallowing an unhandled rejected promise.
        const staleReviewIndex=await reviewChrome.eval(
          "Array.from(document.querySelectorAll('#organization-review-list p')).findIndex(p=>p.textContent.startsWith('B22 Pagination Fixture 1 ('))")
        assert.ok(staleReviewIndex>=0)
        await reviewChrome.input('#organization-review-list p:nth-child('+
          (staleReviewIndex+1)+') input','Synthetic stale decision note')
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.startsWith('B22 Pagination Fixture 1 ('));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Reddet');if(!button)throw Error('Missing staff reject');button.click();return true})()")
        await reviewChrome.wait("document.getElementById('organization-review-status').textContent.includes('Başvuru başka işlemle değişti')")
        assert.deepEqual(await q(
          "select status,version from da_organization_application where id=$1",[stagedId]),
          [{status:"withdrawn",version:3}])
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: stale staff reject HTTP409 shows visible conflict and never overwrites withdrawn application\n")
        const documentedWithdraw=await signupChrome.callFunction(
          `async function(id){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'withdraw',application_id:id,expected_version:4})
            });
            return {status:r.status,body:await r.json()};
          }`,documentedReviewId)
        assert.equal(documentedWithdraw.status,200)
        assert.equal(documentedWithdraw.body.status,'withdrawn')
        assert.equal(Number((await q('select count(*)::int n from da_organization_application_document where application_id=$1',[documentedReviewId]))[0].n),1)
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: staff starts in_review, applicant sees stage and withdraws; forged and replayed decisions denied, audit preserved\n")

        // GAP-01 (#761): genuine platform reviewer/writer UI journey. The
        // approve / correction / reject buttons themselves are clicked on
        // disposable applications (earlier coverage of those decisions was
        // fetch-level only), and staff-authority negatives run on the same
        // real routes. Fresh application through the real applicant flow.
        // IIFE scope below keeps the enclosing B22 function within TypeScript
        // control-flow analysis limits (TS2563); destructured deps shadow the
        // outer harness variables unchanged.
        await (async ({signupChrome,reviewChrome,q,onePixelPng,signupPerson,reviewOverflowIds,reviewGrantId,rand})=>{
        const gap01ApproveId="daorgapp_"+randomBytes(16).toString("hex")
        const gap01TaxId=String(randomInt(1000000000,1900000000))
        const gap01Create=await signupChrome.callFunction(
          `async function(id,tax){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({application_id:id,expected_version:0,
                business_kind:'legal_company',legal_name:'B22 Gap01 Reviewer Fixture',
                landline_phone:'+90 212 555 00 00',tax_identifier:tax,
                declared_activities:['service_repair'],primary_activity:'service_repair'})
            });
            return {status:r.status,body:await r.json()};
          }`,gap01ApproveId,gap01TaxId)
        assert.equal(gap01Create.status,201)
        assert.equal(gap01Create.body.version,1)
        const gap01Upload=await signupChrome.callFunction(
          `async function(id,png){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'upload_document',application_id:id,
                expected_version:1,filename:'gap01-certificate.png',file_base64:png})
            });
            return {status:r.status,body:await r.json()};
          }`,gap01ApproveId,onePixelPng)
        assert.equal(gap01Upload.status,200)
        assert.equal(gap01Upload.body.version,2)
        await signupChrome.click('#organization-draft-refresh')
        await signupChrome.wait("Array.from(document.querySelectorAll('#organization-draft-list p')).some(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'))")
        await signupChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-draft-list p')).find(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Taslağı düzenle');if(!button)throw Error('Gap01 draft edit missing');button.click();return true})()")
        await signupChrome.click('#organization-step-to-document')
        await signupChrome.click('#organization-step-to-review')
        await signupChrome.click('#organization-application-submit')
        await signupChrome.wait("document.getElementById('organization-draft-status').textContent.includes('Başvuru platform incelemesine başarıyla gönderildi')")
        assert.deepEqual(await q('select status,version from da_organization_application where id=$1',[gap01ApproveId]),
          [{status:'submitted',version:3}])
        const gap01OrgsBefore=Number((await q("select count(*)::int n from da_organization"))[0].n)
        await reviewChrome.send("Page.bringToFront")
        await reviewChrome.eval("document.getElementById('organization-review-refresh').onclick()")
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'))")
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Belgeyi Güvenli Önizle');if(!button)throw Error('Missing gap01 safe preview');button.click();return true})()")
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture')&&p.querySelector('img')?.naturalWidth>0)")
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'));const box=row?.querySelector('[role=region]');if(!box)throw Error('Missing gap01 preview scroll');box.scrollTop=box.scrollHeight;return true})()")
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture')&&Array.from(p.querySelectorAll('button')).some(b=>b.textContent==='İşletmeyi Onayla'&&!b.hidden&&!b.disabled))")
        const gap01ApproveIndex=await reviewChrome.eval(
          "Array.from(document.querySelectorAll('#organization-review-list p')).findIndex(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'))")
        assert.ok(gap01ApproveIndex>=0)
        await reviewChrome.input('#organization-review-list p:nth-child('+(gap01ApproveIndex+1)+') input','GAP01 UI approve note')
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='İşletmeyi Onayla');if(!button)throw Error('Missing gap01 approve');button.click();return true})()")
        await reviewChrome.wait("!Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.includes('B22 Gap01 Reviewer Fixture'))")
        const gap01Approved=(await q("select status,version,organization_id from da_organization_application where id=$1",[gap01ApproveId]))[0]
        assert.equal(gap01Approved.status,"approved")
        assert.ok(gap01Approved.organization_id,"UI approval must provision the organization")
        assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),gap01OrgsBefore+1,
          "UI approval creates exactly one organization")
        const gap01Memb=(await q("select person_id,role,protected_owner from da_organization_membership where organization_id=$1",[gap01Approved.organization_id]))[0]
        assert.equal(gap01Memb.person_id,signupPerson)
        assert.equal(gap01Memb.role,"owner")
        assert.equal(gap01Memb.protected_owner,true)
        assert.equal(Number((await q("select count(*)::int n from da_audit_event where action='organization.application_approved' and target_id=$1",[gap01ApproveId]))[0].n),1,
          "UI approval audit exactly once")
        assert.equal(Number((await q("select count(*)::int n from da_security_outbox x join da_audit_event a on a.id=x.audit_event_id where a.target_id=$1 and a.action='organization.application_approved'",[gap01ApproveId]))[0].n),1,
          "UI approval outbox exactly once")
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: staff UI approve button provisions organization with audit/outbox and protected Owner\n")

        // Correction via the real staff button, then successful reject via
        // the real staff button, on disposable submitted fixture rows.
        const gap01CorrectionId=reviewOverflowIds[2]
        const gap01CorrectionIndex=await reviewChrome.eval(
          "Array.from(document.querySelectorAll('#organization-review-list p')).findIndex(p=>p.textContent.startsWith('B22 Pagination Fixture 2 ('))")
        assert.ok(gap01CorrectionIndex>=0,"Fixture 2 must be in the active reviewer queue")
        await reviewChrome.input('#organization-review-list p:nth-child('+(gap01CorrectionIndex+1)+') input','GAP01 correction note')
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.startsWith('B22 Pagination Fixture 2 ('));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Düzeltme İste');if(!button)throw Error('Missing staff correction');button.click();return true})()")
        await reviewChrome.wait("!Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.startsWith('B22 Pagination Fixture 2 ('))")
        assert.equal((await q("select status from da_organization_application where id=$1",[gap01CorrectionId]))[0].status,"correction_requested")
        assert.equal(Number((await q("select count(*)::int n from da_audit_event where action='organization.application_correction_requested' and target_id=$1",[gap01CorrectionId]))[0].n),1,
          "UI correction audit exactly once")

        const gap01RejectId=reviewOverflowIds[3]
        const gap01OrgsBeforeReject=Number((await q("select count(*)::int n from da_organization"))[0].n)
        const gap01RejectIndex=await reviewChrome.eval(
          "Array.from(document.querySelectorAll('#organization-review-list p')).findIndex(p=>p.textContent.startsWith('B22 Pagination Fixture 3 ('))")
        assert.ok(gap01RejectIndex>=0,"Fixture 3 must be in the active reviewer queue")
        await reviewChrome.input('#organization-review-list p:nth-child('+(gap01RejectIndex+1)+') input','GAP01 reject note')
        await reviewChrome.eval("(()=>{const row=Array.from(document.querySelectorAll('#organization-review-list p')).find(p=>p.textContent.startsWith('B22 Pagination Fixture 3 ('));const button=Array.from(row?.querySelectorAll('button')||[]).find(b=>b.textContent==='Reddet');if(!button)throw Error('Missing staff reject');button.click();return true})()")
        await reviewChrome.wait("!Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.startsWith('B22 Pagination Fixture 3 ('))")
        assert.equal((await q("select status from da_organization_application where id=$1",[gap01RejectId]))[0].status,"rejected")
        assert.equal(Number((await q("select count(*)::int n from da_audit_event where action='organization.application_rejected' and target_id=$1",[gap01RejectId]))[0].n),1,
          "UI reject audit exactly once")
        assert.equal(Number((await q("select count(*)::int n from da_organization"))[0].n),gap01OrgsBeforeReject,
          "Rejecting an application must not create an organization")

        // #800: processed-history tab lists decided applications; the
        // applicant receives proactive decision notifications (receipts
        // written in each decision transaction) with persistent read state.
        await reviewChrome.click('#organization-review-tab-processed')
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.startsWith('B22 Pagination Fixture 3 (')&&p.textContent.includes('Reddedildi'))")
        await reviewChrome.click('#organization-review-tab-active')
        await reviewChrome.wait("Array.from(document.querySelectorAll('#organization-review-list p')).some(p=>p.textContent.startsWith('B22 Pagination Fixture 4 ('))")
        // Receipt-existence proof separated from visibility below: each
        // decision transaction must have inserted the applicant receipt.
        for(const receiptAction of ['organization.application_correction_requested','organization.application_rejected','organization.application_approved']){
          const receiptCount=Number((await q("select count(*)::int n from da_notification_receipt n join da_audit_event a on a.id=n.audit_event_id where n.person_id=$1 and a.action=$2",[signupPerson,receiptAction]))[0].n)
          assert.ok(receiptCount>=1,'At least one '+receiptAction+' receipt must exist for the applicant, got '+receiptCount)
        }
        assert.ok(Number((await q("select count(*)::int n from da_notification_receipt n join da_audit_event a on a.id=n.audit_event_id where n.person_id=$1 and a.action='organization.application_in_review'",[foreignPersonId]))[0].n)>=1,
          'At least one in_review receipt must exist for the foreign applicant')
        const gap01FetchNotifs=async()=>{
          return signupChrome.callFunction(
            `async function(){
              const items=[];let offset=0,firstStatus=0;
              for(let page=0;page<12;page++){
                const r=await fetch('/organization/notifications?offset='+offset);
                const b=await r.json();
                if(page===0)firstStatus=r.status;
                for(const n of (b.notifications||[]))items.push({id:n.id,title:n.title,read_at:n.read_at});
                if(b.next_offset==null)break;
                offset=b.next_offset;
              }
              return {status:firstStatus,items};
            }`)
        }
        let gap01Notifs=await gap01FetchNotifs()
        assert.equal(gap01Notifs.status,200)
        // The staged in_review decision's applicant is the foreign Person
        // (harness flips applicant_person_id above), so its receipt belongs
        // to that person; signupPerson receives correction/reject/approve.
        // API items expose server titles (no action field); PG asserts
        // above anchor the underlying audit actions.
        const gap01ExpectedTitles=['Başvurunuzda düzeltme istendi','Başvurunuz reddedildi','Başvurunuz onaylandı']
        if(!gap01ExpectedTitles.every(t=>gap01Notifs.items.some(n=>n.title===t))){
          // Earlier B22 sections may legitimately leave store_operations
          // platform notices off; reset preferences to defaults (all
          // platform channels on) through the real endpoint, then re-read.
          const gap01ResetStatus=await signupChrome.callFunction(
            `async function(){
              const s=await (await fetch('/personal/session')).json();
              const g=await (await fetch('/personal/notification-preferences')).json();
              const r=await fetch('/personal/notification-preferences',{method:'POST',
                headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
                body:JSON.stringify({action:'reset_defaults',expected_version:g.version??0})});
              return r.status;
            }`)
          assert.ok(gap01ResetStatus===200,"Preference reset to defaults must succeed, got "+gap01ResetStatus)
          const gap01PrefsAfter=await signupChrome.callFunction(
            `async function(){const g=await (await fetch('/personal/notification-preferences')).json();return g.preferences?.store_operations?.platform}`)
          assert.equal(gap01PrefsAfter,true,"store_operations platform preference must be enabled after reset")
          gap01Notifs=await gap01FetchNotifs()
        }
        for(const expectedTitle of gap01ExpectedTitles){
          assert.ok(gap01Notifs.items.some(n=>n.title===expectedTitle),
            'Applicant must receive proactive decision notification titled '+expectedTitle)
        }
        const gap01ForeignNotifs=await foreignDraftChrome.callFunction(
          `async function(){
            const items=[];let offset=0;
            for(let page=0;page<12;page++){
              const r=await fetch('/organization/notifications?offset='+offset);
              const b=await r.json();
              for(const n of (b.notifications||[]))items.push(n.title);
              if(b.next_offset==null)break;
              offset=b.next_offset;
            }
            return items;
          }`)
        assert.ok(gap01ForeignNotifs.includes('Başvurunuz incelemeye alındı'),
          'Foreign applicant must receive proactive in-review decision notification')
        const gap01RejectedNotice=gap01Notifs.items.find(n=>n.title==='Başvurunuz reddedildi')
        const gap01MarkRead=await signupChrome.callFunction(
          `async function(id){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/organization/notifications',{method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({id})});
            return r.status;
          }`,gap01RejectedNotice.id)
        assert.ok(gap01MarkRead===200||gap01MarkRead===204,"Marking the decision notification read must succeed, got "+gap01MarkRead)
        const gap01NotifsAfter=await signupChrome.callFunction(
          `async function(){
            const r=await fetch('/organization/notifications');
            const b=await r.json();
            return {status:r.status,items:(b.notifications||[]).map(n=>({id:n.id,title:n.title,read_at:n.read_at}))};
          }`)
        assert.ok(gap01NotifsAfter.items.find(n=>n.id===gap01RejectedNotice.id)?.read_at,
          "Decision notification read state must persist")

        // F3: a staff reviewer must never preview or decide their OWN
        // application on the real routes; the attempt changes nothing.
        const gap01SelfId="daorgapp_"+randomBytes(16).toString("hex")
        const gap01SelfTax=String(randomInt(1000000000,1900000000))
        const gap01SelfCreate=await reviewChrome.callFunction(
          `async function(id,tax){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({application_id:id,expected_version:0,
                business_kind:'legal_company',legal_name:'B22 Gap01 Self Review Fixture',
                landline_phone:'+90 212 555 00 00',tax_identifier:tax,
                declared_activities:['service_repair'],primary_activity:'service_repair'})
            });
            return {status:r.status,body:await r.json()};
          }`,gap01SelfId,gap01SelfTax)
        assert.equal(gap01SelfCreate.status,201)
        const gap01SelfUpload=await reviewChrome.callFunction(
          `async function(id,png){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'upload_document',application_id:id,
                expected_version:1,filename:'gap01-self-certificate.png',file_base64:png})
            });
            return {status:r.status,body:await r.json()};
          }`,gap01SelfId,onePixelPng)
        assert.equal(gap01SelfUpload.status,200)
        const gap01SelfSubmit=await reviewChrome.callFunction(
          `async function(id){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/personal/organization-applications',{
              method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'submit',application_id:id,expected_version:2})
            });
            return {status:r.status,body:await r.json()};
          }`,gap01SelfId)
        assert.equal(gap01SelfSubmit.status,200)
        assert.equal(gap01SelfSubmit.body.status,"submitted")
        const gap01SelfPreview=await reviewChrome.callFunction(
          `async function(id){
            const r=await fetch('/platform/organization-applications?action=review_preview&application_id='+encodeURIComponent(id));
            return r.status;
          }`,gap01SelfId)
        assert.equal(gap01SelfPreview,403,"Reviewer must never preview their own application")
        const gap01SelfDecision=await reviewChrome.callFunction(
          `async function(id){
            const s=await (await fetch('/personal/session')).json();
            const r=await fetch('/platform/organization-applications',{method:'POST',
              headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
              body:JSON.stringify({action:'review_decision',application_id:id,
                expected_version:3,decision:'start_review'})});
            return r.status;
          }`,gap01SelfId)
        assert.equal(gap01SelfDecision,403,"Reviewer must never decide their own application")
        assert.deepEqual(await q('select status,version from da_organization_application where id=$1',[gap01SelfId]),
          [{status:'submitted',version:3}])
        assert.equal(Number((await q("select count(*)::int n from da_audit_event where action='organization.application_in_review' and target_id=$1",[gap01SelfId]))[0].n),0,
          "Self-review attempt must not write a decision audit")
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: staff self-review denied on real routes (preview and decision), applicant decision notifications visible with read persistence, processed tab lists decided applications\n")

        // Authority negatives on the same real platform routes: anonymous,
        // CSRF-less decision, wrong-task grant, then revoked review grant.
        const gap01AnonQueue=await reviewChrome.eval(
          "(async()=>{const r=await fetch('/platform/organization-applications?action=review_queue',{credentials:'omit'});return r.status})()")
        assert.equal(gap01AnonQueue,403,"Anonymous reviewer queue access must be denied")
        const gap01CsrfLess=await reviewChrome.eval(
          "(async()=>{const r=await fetch('/platform/organization-applications',{method:'POST',"+
          "headers:{'content-type':'application/json'},"+
          "body:JSON.stringify({action:'review_decision',application_id:"+JSON.stringify(gap01CorrectionId)+
          ",expected_version:2,decision:'reject',notes:'csrf yok'})});return r.status})()")
        assert.equal(gap01CsrfLess,403,"CSRF-less review decision must be denied")
        const gap01WrongTaskGrantId="da_staff_gap01wrong_"+rand
        await q(`insert into da_platform_staff_grant(id,person_id,task,resource,granted_by_person_id,reason)
          values($1,$2,'store.approve','platform',$2,'B22 GAP01 wrong-task negative fixture')`,
          [gap01WrongTaskGrantId,signupPerson])
        const gap01WrongTask=await signupChrome.eval(
          "(async()=>{const r=await fetch('/platform/organization-applications?action=review_queue');return r.status})()")
        assert.equal(gap01WrongTask,403,"Wrong-task grant must not confer organization.review authority")
        await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",[gap01WrongTaskGrantId])
        await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",[reviewGrantId])
        const gap01Revoked=await reviewChrome.eval(
          "(async()=>{const r=await fetch('/platform/organization-applications?action=review_queue');return r.status})()")
        assert.equal(gap01Revoked,403,"Revoked review grant must deny the reviewer queue")
        // Restore the shared applicant browser to the workspace state the
        // downstream primary-binding assertions assume (real reload +
        // server-owned session/links rendering; never DOM shortcuts). This
        // block drove the drafts editor/submit UI on signupChrome, so the
        // initial-load bindings render can no longer be assumed.
        await signupChrome.send("Page.reload",{ignoreCache:true})
        await signupChrome.wait("document.readyState==='complete' && document.querySelector('#bindings p')?.textContent.includes('Giriş hesabına bağlı müşteri kaydı')")
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: staff UI correction and reject buttons persist audited decisions; anonymous, wrong-task, CSRF-less and revoked-grant attempts denied\n")
        })({signupChrome,reviewChrome,q,onePixelPng,signupPerson,reviewOverflowIds,reviewGrantId,rand})

        await reviewChrome.eval("window.dispatchEvent(new Event('pagehide'))")
        assert.equal(await reviewChrome.eval(
          "document.getElementById('organization-review-list').textContent"),"",
          "Private queue must clear on pagehide after second page")
        assert.equal(await reviewChrome.eval(
          "document.getElementById('organization-review-more').hidden"),true)
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: reviewer 101 submitted queue pages, unauthorized denied, stale view cleared\n")
      }finally{
        await q("delete from da_organization_application where id=any($1::text[])",
          [paginationOnlyIds])
      }
      process.stdout.write("PASS B22 Chrome/HTTP/PG16: individual business PNG two retained versions, independent staff approval, one Person two protected Owner Organizations, foreign denied\n")
    } finally {
      await q("update da_platform_staff_grant set revoked_at=clock_timestamp() where id=$1",[reviewGrantId])
    }

    // B's strong session is revoked by the native MFA acceptance above.
    // The independent reviewer has a fresh strong session; its disposable
    // Store-closing grant is scoped and revoked in this existing helper.
    await runSellerDay31ApprovalSuite({
      q,
      reviewChrome,
      signupChrome,
      foundation,
      ownerStoreId,
      organizations,
      gammaSellerId,
      ownerPersonId: A.person,
      staffPersonId: B.person,
      reviewerPersonId,
      host,
      crt,
      A,
      memberEmail,
      memberPassword,
      memberMfaSecret: secondaryMfa.secret,
      memberId: member.id,
      browsers,
      rand,
      native,
      selected,
      onDay31Verified: () => {
        process.stdout.write("PASS B22 Chrome/HTTP/PG16: 10 MiB tax cert upload, 10 MiB+1 rejection, private download, corrupt-file submit denial, duplicate-tax confidential flag, staff correction, applicant withdrawal, staff approval/protected Owner\n")
      },
    })

    // The earlier primary Customer browser is deliberately untouched by the
    // independent review-status acceptance above.
    await signupChrome.wait("document.querySelector('#bindings p')?.textContent.includes('Giriş hesabına bağlı müşteri kaydı')")
    assert.equal(await signupChrome.eval("document.querySelectorAll('#bindings button').length"),0,
      "Primary Customer cannot offer an unlink button")
    const signupLinks=await signupChrome.eval(`(async()=>{
      const r=await fetch('/personal/links');
      const body=await r.json();
      return {status:r.status,bindings:body.bindings};
    })()`)
    assert.equal(signupLinks.status,200)
    assert.equal(signupLinks.bindings.length,1)
    assert.equal(signupLinks.bindings[0].id,primaryCustomerProof[0].id)
    assert.equal(signupLinks.bindings[0].actor_id,registered[0].actor_id)
    assert.equal(signupLinks.bindings[0].is_primary,true)
    const primaryAuditBefore=Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1",[signupPerson]))[0].n)
    const primaryProofBefore=await q(
      "select id,revoked_at from da_verified_actor_binding where person_id=$1",[signupPerson])
    const deniedPrimaryUnlink=await signupChrome.eval(`(async()=>{
      const response=await fetch('/personal/session');
      const session=await response.json();
      const r=await fetch('/personal/links',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':session.csrf_token},
        body:JSON.stringify({action:'unlink',binding_id:${JSON.stringify(primaryCustomerProof[0].id)}})});
      return r.status;
    })()`)
    assert.equal(deniedPrimaryUnlink,403,"Primary unlink must fail server-side")
    assert.deepEqual(await q(
      "select id,revoked_at from da_verified_actor_binding where person_id=$1",[signupPerson]),
      primaryProofBefore)
    assert.equal(Number((await q(
      "select count(*)::int n from da_audit_event where actor_person_id=$1",[signupPerson]))[0].n),
      primaryAuditBefore,"Primary unlink cannot emit audit or mutate identity")
    assert.equal((await q(
      "select count(*)::int n from da_login_binding where person_id=$1 and revoked_at is null",
      [signupPerson]))[0].n,1)
    process.stdout.write("PASS B22 Chrome: primary Customer protected in UI, no unlink control, forged unlink403 and unchanged PG16 login/proof/audit\n")
    // Reuse the same task-only native Medusa Store publishable token used
    // by earlier B22 customer-context tests. It was restored after F-02.
    const priorSignupPublishable=process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY
    process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY=b22PublishableKey.token
    let nativeCustomerContext
    try{
      nativeCustomerContext=await signupChrome.eval(`(async()=>{
        const r=await fetch('/personal/contexts?type=customer');
        const body=await r.json();
        return {status:r.status,person_id:body.person_id,
          actor_id:body.actor_id,context:body.context};
      })()`)
    }finally{
      if(priorSignupPublishable===undefined)
        delete process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY
      else process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY=priorSignupPublishable
    }
    assert.deepEqual(nativeCustomerContext,{status:200,person_id:signupPerson,
      actor_id:registered[0].actor_id,context:"customer"},
      "First-party primary Customer proof must authorize native self-context without second login")
    process.stdout.write("PASS B22 Chrome: first Person signup HTTPS/PG16, mandatory mobile400, native Customer to one Person, persistent private self-read, no Organization/Staff grant, safe retry and audit privacy\n")

    // Isolated fault AFTER inserting the primary verified proof: fail the
    // canonical audit insert and independently observe complete PG16 rollback.
    // Native Medusa AuthIdentity/Customer creation is not in this transaction.
    const faultIdentity="authid_b22rollback_"+rand
    const faultCustomer="cus_b22rollback_"+rand
    const countRegistrationRows=async()=> (await q(`select
      (select count(*)::int from da_person) as persons,
      (select count(*)::int from da_actor_mapping) as mappings,
      (select count(*)::int from da_login_binding) as logins,
      (select count(*)::int from da_verified_actor_binding) as proofs,
      (select count(*)::int from da_audit_event) as audits,
      (select count(*)::int from da_audit_outbox) as outboxes`))[0]
    const beforeFaultCounts=await countRegistrationRows()
    let faultFnInstalled=false,faultTriggerInstalled=false
    try{
      await q(`create function b22_signup_post_proof_fault_v1() returns trigger
        language plpgsql as $b22$
        begin
          if NEW.action='person.registered' and NEW.actor_type='customer'
            and NEW.actor_id='${faultCustomer}' then
            if not exists(select 1 from da_verified_actor_binding
              where auth_identity_id='${faultIdentity}' and actor_id='${faultCustomer}'
                and revoked_at is null) then
              raise exception 'B22_SIGNUP_PRIMARY_PROOF_NOT_INSERTED';
            end if;
            raise exception 'B22_SIGNUP_POST_PROOF_FORCED_ROLLBACK';
          end if;
          return NEW;
        end $b22$`)
      faultFnInstalled=true
      await q("create trigger b22_signup_post_proof_fault_v1 before insert on da_audit_event for each row execute function b22_signup_post_proof_fault_v1()")
      faultTriggerInstalled=true
      await assert.rejects(
        ()=>foundation.personalRegisterCustomer(
          faultIdentity,faultCustomer,"+905551234570","Synthetic rollback"),
        /B22_SIGNUP_POST_PROOF_FORCED_ROLLBACK/,
        "Post-primary-proof failure must abort the Foundation transaction")
    }finally{
      if(faultTriggerInstalled)
        await q("drop trigger b22_signup_post_proof_fault_v1 on da_audit_event")
      if(faultFnInstalled)
        await q("drop function b22_signup_post_proof_fault_v1()")
    }
    assert.deepEqual(await countRegistrationRows(),beforeFaultCounts,
      "Forced post-proof failure must roll back Person/mapping/login/proof/audit/outbox")
    assert.equal((await q(
      "select count(*)::int n from da_login_binding where auth_identity_id=$1",
      [faultIdentity]))[0].n,0)
    assert.equal((await q(
      "select count(*)::int n from da_verified_actor_binding where auth_identity_id=$1",
      [faultIdentity]))[0].n,0)
    process.stdout.write("PASS B22 real PG16: post-primary-proof forced audit failure rolls back six Foundation tables\n")

    // P2 regression: TWO real HTTPS socket origins reach the actual
    // first-party front door (not a mocked X-Forwarded-For header).
    // Each password attempt uses a distinct nonexistent identity, so the
    // subject 10/minute budget cannot obscure the source 60/minute budget.
    // This runs only against the disposable task-owned PG16 database.
    const availablePort=plainServer()
    await new Promise<void>((resolve,reject)=>{
      availablePort.once("error",reject)
      availablePort.listen(0,"127.0.0.1",resolve)
    })
    const visitorPort=(availablePort.address() as {port:number}).port
    await new Promise<void>(resolve=>availablePort.close(()=>resolve()))
    const visitorOrigin="https://127.0.0.1:"+visitorPort
    const originalPublicOrigin=process.env.DOGRUADRES_PUBLIC_ORIGIN
    process.env.DOGRUADRES_PUBLIC_ORIGIN=visitorOrigin
    const visitorFrontdoor=spawn("node",["scripts/personal-frontdoor.mjs"],{
      cwd:process.cwd(),env:{...process.env,
        DOGRUADRES_PUBLIC_ORIGIN:visitorOrigin,
        DOGRUADRES_FRONTDOOR_HOST:"127.0.0.1",
        DOGRUADRES_FRONTDOOR_PORT:String(visitorPort)},
      stdio:["ignore","ignore","pipe"],
    })
    // Never log raw child stderr: it can contain local paths or secrets.
    let startupClass="none",probeStatus=0,probeErrorClass="none"
    visitorFrontdoor.stderr?.on("data",(buf:Buffer)=>{
      const message=String(buf)
      if(message.includes("ERR_UNKNOWN_FILE_EXTENSION"))startupClass="typescript-loader"
      else if(message.includes("ERR_MODULE_NOT_FOUND"))startupClass="module-resolution"
      else if(message.includes("EADDRINUSE"))startupClass="port-collision"
      else if(message.includes("ENOENT"))startupClass="missing-resource"
      else if(message.includes("Invalid ingress")||message.includes("Missing ingress"))startupClass="ingress-config"
    })
    visitorFrontdoor.on("error",()=>{startupClass="spawn-error"})
    try{
      const visitorHttp=(source:string,path:string,body:unknown,spoof=false):Promise<number>=>
        new Promise((resolve,reject)=>{
          const request=tlsRequest(visitorOrigin+path,{
            method:"POST",ca:readFileSync(crt),localAddress:source,agent:false,
            headers:{"origin":visitorOrigin,"content-type":"application/json",
              ...(spoof?{"x-forwarded-for":"127.0.0.3","x-da-visitor-rate-v1":"forged"}:{})},
          },response=>{
            response.resume()
            response.on("end",()=>resolve(response.statusCode??0))
          })
          request.on("error",reject)
          request.setTimeout(12000,()=>request.destroy(Error("Visitor quota HTTPS timeout")))
          request.end(JSON.stringify(body))
        })
      try{
        await until(async()=>{
          if(visitorFrontdoor.exitCode!==null)return false
          try{
            const response=await new Promise<number>((resolve,reject)=>{
              const request=tlsRequest(visitorOrigin+"/personal",{
                method:"GET",ca:readFileSync(crt),agent:false,
              },res=>{res.resume();res.on("end",()=>resolve(res.statusCode??0))})
              request.on("error",reject);request.end()
            })
            probeStatus=response
            return response===200
          }catch(error){
            const c=(error as {code?:unknown})?.code
            probeErrorClass=typeof c==="string"&&["ECONNREFUSED","ECONNRESET","EPROTO","ETIMEDOUT"].includes(c)?c:"transport-error"
            return false
          }
        },16000,"first-party signed rate-source HTTPS frontdoor")
      }catch{
        throw Error("Visitor rate HTTPS frontdoor unavailable: "+JSON.stringify({
          childExited:visitorFrontdoor.exitCode!==null,exitCode:visitorFrontdoor.exitCode,
          startupClass,probeStatus,probeErrorClass
        }))
      }
      const countBefore=Number((await q(
        "select count(*)::int n from da_person"))[0].n)
      // Rate quotas use PostgreSQL clock minutes, not elapsed 60-second TTL.
      // A rollover among 60 HTTPS probes can legitimately return 401 again.
      // Retry at most once with a FRESH real loopback source, so partial
      // requests from the crossed minute cannot contaminate the new pass.
      const quotaMinute=async()=>Number((await q(
        "select floor(extract(epoch from clock_timestamp())/60)::bigint as bucket"
      ))[0].bucket)
      const fakeRegistration=(source:string,spoof=false)=>visitorHttp(source,
        "/personal/register",{first_name:"Synthetic",last_name:"Rejected",
          email:signupEmail,password:"Intentionally-wrong-9!Test",
          mobile_phone:signupPhone},spoof)
      let quotaVerified=false
      for(let pass=0;pass<2&&!quotaVerified;pass++){
        const sourceA=pass===0?"127.0.0.2":"127.0.0.4"
        const startMinute=await quotaMinute()
        const failedLogins:number[]=[]
        for(let i=0;i<60;i++){
          failedLogins.push(await visitorHttp(sourceA,"/personal/session",{
            email:"visitor-throttle-"+randomBytes(8).toString("hex")+"@example.invalid",
            password:"deliberately-not-a-real-password",
          }))
        }
        const deniedLogin=await visitorHttp(sourceA,"/personal/session",{
          email:"visitor-throttle-"+randomBytes(8).toString("hex")+"@example.invalid",
          password:"deliberately-not-a-real-password",
        })
        const deniedSignup=await fakeRegistration(sourceA)
        const deniedSpoof=await fakeRegistration(sourceA,true)
        const sourceBLogin=await visitorHttp("127.0.0.3","/personal/session",{
          email:"visitor-independent-"+randomBytes(8).toString("hex")+"@example.invalid",
          password:"deliberately-not-a-real-password",
        })
        const sourceBSignup=await fakeRegistration("127.0.0.3")
        if(await quotaMinute()!==startMinute){
          if(pass===1)throw Error(
            "B22 HTTPS quota check crossed two database-minute windows; inconclusive")
          // Not a rate-limit failure: a new clock minute resets the quota.
          // Source 127.0.0.4 has no prior counter in the replacement window.
          continue
        }
        assert.ok(failedLogins.every(code=>code===401),
          "Source A must have 60 independent failed logins in one PG minute")
        assert.equal(deniedLogin,429,"Source A's 61st login must be throttled")
        assert.equal(deniedSignup,429,
          "Source A must not bypass the shared login/register source quota")
        assert.equal(deniedSpoof,429,
          "Public spoofed forwarding and rate-source headers must be ignored")
        assert.equal(sourceBLogin,401,"Source B login must not inherit A's 429")
        assert.equal(sourceBSignup,409,
          "Source B signup reaches native credential check, not A's 429")
        quotaVerified=true
      }
      assert.ok(quotaVerified,"No complete PostgreSQL-minute quota evidence")
      assert.equal(Number((await q(
        "select count(*)::int n from da_person"))[0].n),countBefore,
        "Failed quota probes must not register a Person")
      process.stdout.write("PASS B22 Chrome: distinct real TLS client IPs share login/signup budget per source only; 61st login 429, forged headers ignored, independent source 401/409, no Person mutation\n")
    }finally{
      visitorFrontdoor.kill("SIGTERM")
      if(visitorFrontdoor.exitCode===null)
        await new Promise<void>(resolve=>visitorFrontdoor.once("exit",()=>resolve()))
      if(originalPublicOrigin===undefined)delete process.env.DOGRUADRES_PUBLIC_ORIGIN
      else process.env.DOGRUADRES_PUBLIC_ORIGIN=originalPublicOrigin
    }}
