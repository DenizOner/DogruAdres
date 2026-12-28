import assert from "node:assert/strict"
import {request} from "node:https"
import {readFileSync} from "node:fs"
import type { B06Chrome } from "./mfa-enrollment-ui-browser"
import { until } from "./managed-chrome-browser"

type Db=(sql:string,params?:unknown[])=>Promise<any[]>
type Reply={status:number;body:any}
const get=async(browser:B06Chrome,org:string):Promise<Reply>=>
  browser.callFunction(
    "async function(org){const r=await fetch('/organization/launcher?organization='+"+
    "encodeURIComponent(org),{cache:'no-store'});return {status:r.status,body:await r.json()}}",org)
const post=async(browser:B06Chrome,data:unknown,badCsrf=false):Promise<Reply>=>
  browser.callFunction(
    "async function(payload){const arg=JSON.parse(payload);"+
    "const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/organization/launcher',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':arg.bad?'not-csrf':s.csrf_token},"+
    "body:JSON.stringify(arg.data)});return {status:r.status,body:await r.json()}}",
    JSON.stringify({data,bad:badCsrf}))

/**
 * #203 real B20 acceptance, existing disposable B22 PG16+HTTPS+Chrome only.
 * This is run after the B22 fixture creates the second protected Gamma Owner:
 * Person X owns Gamma and another Organization; Person Y separately owns Gamma.
 * No fake HTTP result/Organization permission or native Seller grant is used.
 * Only this test's new Person x Org preference rows are deleted on exit.
 */
export async function verifyB20CompanyLauncher(input:{
  owner:B06Chrome;other:B06Chrome;q:Db;
  ownerPersonId:string;otherPersonId:string;
  organizationId:string;organizationName:string;
  ownerEmail:string;ownerPassword:string
}):Promise<void>{
  assert.equal(process.env.CI,"true","B20 requires existing task-owned CI runner")
  assert.equal(process.env.NODE_ENV,"test","B20 must never use production")
  assert.ok(process.env.B22_UI_AUTO_SCOPE==="b22-ui"||process.env.B22_UI_DISPATCH_SCOPE==="b22-ui","B20 requires isolated B22 browser scope")
  const {owner,other,q,ownerPersonId,otherPersonId,
    organizationId,organizationName,ownerEmail,ownerPassword}=input
  assert.notEqual(ownerPersonId,otherPersonId)
  const otherOrganizations=await q(
    "select o.id,o.name from da_organization o join da_organization_membership m "+
    "on m.organization_id=o.id where m.person_id=$1 and m.role='owner' "+
    "and m.protected_owner=true and m.status='active' and m.revoked_at is null "+
    "and o.status='active' and o.id<>$2 order by o.id limit 1",
    [ownerPersonId,organizationId])
  assert.equal(otherOrganizations.length,1,
    "Real Person X needs a second independently active Owner Organization")
  const secondOrg=otherOrganizations[0]
  // Reuse a real active non-Owner membership from the existing B22 fixture.
  // No role demotion, synthetic grant, or fabricated API response.
  const ordinary=await q(
    "select o.id,o.name,m.role from da_organization o join da_organization_membership m on m.organization_id=o.id "+
    "where m.person_id=$1 and m.role in ('member','admin') and m.status='active' and m.revoked_at is null "+
    "and m.deleted_at is null and o.status='active' and o.deleted_at is null and o.id not in ($2,$3) "+
    "order by o.id limit 1",[ownerPersonId,organizationId,secondOrg.id])
  assert.equal(ordinary.length,1,"Real non-Owner fixture required for six-function acceptance")
  const ordinaryOrg=ordinary[0]
  assert.equal((await q("select count(*)::int n from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,ordinaryOrg.id]))[0].n,0,
    "Never overwrite a prior non-Owner preference")
  const legacyBefore=await q(
    "select person_id,app_ids,collapsed_ids,version from da_launcher_preference "+
    "where person_id in ($1,$2) order by person_id",[ownerPersonId,otherPersonId])
  const before=await q(
    "select person_id,organization_id from da_company_launcher_preference "+
    "where (person_id=$1 and organization_id in ($3,$4)) "+
    "or (person_id=$2 and organization_id=$3)",
    [ownerPersonId,otherPersonId,organizationId,secondOrg.id])
  assert.equal(before.length,0,
    "Task acceptance must never overwrite an existing company preference")
  // Preferences must not write membership, native actor binding or platform
  // grants. Capture only security-relevant columns, never credential bytes.
  const permissionSnapshot=async()=>({
    memberships:await q("select id,person_id,organization_id,role,status,protected_owner,revoked_at from da_organization_membership where person_id in ($1,$2) order by id",[ownerPersonId,otherPersonId]),
    bindings:await q("select id,person_id,actor_type,actor_id,revoked_at from da_verified_actor_binding where person_id in ($1,$2) order by id",[ownerPersonId,otherPersonId]),
    grants:await q("select id,person_id,task,resource,revoked_at from da_platform_staff_grant where person_id in ($1,$2) order by id",[ownerPersonId,otherPersonId]),
  })
  const permissionsBefore=await permissionSnapshot()
  // This exact test-owned loopback HTTPS server is already trusted by Chrome.
  // Exercise real Origin and revoked-cookie negatives without weakening TLS
  // or logging Cookie/CSRF values. Node is required to set a foreign Origin.
  const caPath=process.env.DOGRUADRES_TLS_CERT
  assert.ok(caPath,"B22 task-owned TLS certificate required")
  const ca=readFileSync(caPath)
  assert.match(owner.origin,/^https:\/\/127\.0\.0\.1:[0-9]+$/)
  const session=async()=>{
    const token=await owner.token()
    const csrf=await owner.eval("(async()=>{const r=await fetch('/personal/session');if(!r.ok)return null;return (await r.json()).csrf_token})()")
    assert.ok(typeof token==="string"&&/^[A-Za-z0-9_-]{43}$/.test(token),"Active fixture cookie required")
    assert.ok(typeof csrf==="string"&&csrf.length>0,"Active fixture CSRF required")
    return {token,csrf}
  }
  const raw=async(method:"GET"|"POST",auth:{token:string;csrf:string},origin:string,data?:unknown)=>
    new Promise<{status:number;cache:string}>( (resolve,reject)=>{
      const url=new URL("/organization/launcher",owner.origin)
      if(method==="GET")url.searchParams.set("organization",organizationId)
      const body=method==="POST"?JSON.stringify(data):""
      const req=request(url,{ca,method,headers:{origin,cookie:"da_session="+auth.token,
        "x-csrf-token":auth.csrf,...(method==="POST"?{"content-type":"application/json","content-length":Buffer.byteLength(body)}:{})}},
        res=>{res.resume();res.on("end",()=>resolve({status:res.statusCode??0,cache:String(res.headers["cache-control"]??"")}));res.on("error",()=>reject(Error("B20 HTTPS response failed")))})
      req.setTimeout(15000,()=>req.destroy(Error("B20 HTTPS timeout")))
      req.on("error",()=>reject(Error("B20 trusted HTTPS request failed")))
      if(body)req.write(body)
      req.end()
    })
  // This legacy B22 Gamma fixture has no canonical platform-provisioning proof.
  // Protected Owner alone must not expose the Job Board launcher.
  const defaults=["organization","vehicles","memberships","store-applications","org-stores","product-drafts","buyer","audit-timeline"]
  const reordered=["organization","memberships","vehicles","store-applications","org-stores","product-drafts","buyer","audit-timeline"]
  const otherOrder=["memberships","organization","vehicles","store-applications","org-stores","product-drafts","buyer","audit-timeline"]
  try{
    const xGamma=await get(owner,organizationId)
    const xSecond=await get(owner,secondOrg.id)
    const yGamma=await get(other,organizationId)
    const ordinaryDefaults=defaults.filter(id=>id!=="memberships"&&id!=="audit-timeline")
    assert.equal(ordinaryDefaults.length,6)
    const nonOwner=await get(owner,ordinaryOrg.id)
    assert.equal(nonOwner.status,200)
    assert.deepEqual(nonOwner.body.app_ids,ordinaryDefaults)
    assert.deepEqual(nonOwner.body.available_ids,ordinaryDefaults)
    assert.equal(nonOwner.body.version,0)
    assert.equal((await post(owner,{organization:ordinaryOrg.id,app_ids:defaults,collapsed_ids:[],expected_version:0})).status,400,
      "Active non-Owner cannot persist Owner-only IDs")
    assert.equal((await post(owner,{organization:ordinaryOrg.id,app_ids:ordinaryDefaults,collapsed_ids:["memberships"],expected_version:0})).status,400)
    assert.equal((await get(owner,ordinaryOrg.id)).body.version,0)
    assert.equal((await q("select count(*)::int n from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,ordinaryOrg.id]))[0].n,0)
    for(const value of [xGamma,xSecond,yGamma]){
      assert.equal(value.status,200,"Only active protected Owner sees existing functions")
      assert.deepEqual(value.body.app_ids,defaults)
      assert.deepEqual(value.body.available_ids,defaults)
      assert.deepEqual(value.body.collapsed_ids,[])
      assert.equal(value.body.version,0,"Fresh Person+Org pair gets standard layout")
    }
    assert.equal(xGamma.body.organization_id,organizationId)
    assert.equal(xSecond.body.organization_id,secondOrg.id)
    assert.equal(yGamma.body.organization_id,organizationId)
    assert.equal((await get(owner,"daorg_UNAUTHORIZED_NOT_REAL")).status,403,
      "A fabricated or foreign Organization cannot expose a company launcher")
    assert.equal((await post(owner,{
      organization:organizationId,app_ids:defaults,
      collapsed_ids:[],expected_version:0,person_id:otherPersonId
    })).status,400,"Never accept a forged Person selector")
    assert.equal((await post(owner,{
      organization:organizationId,app_ids:defaults,collapsed_ids:[],expected_version:0
    },true)).status,403,"CSRF denied before a preference write")
    const ownAuth=await session()
    const badOrigin=await raw("POST",ownAuth,"https://foreign.invalid",{
      organization:organizationId,app_ids:defaults,collapsed_ids:[],expected_version:0
    })
    assert.deepEqual(badOrigin,{status:403,cache:"no-store"},"Genuine session and CSRF cannot bypass Origin")
    assert.equal((await get(owner,organizationId)).body.version,0)
    assert.equal((await post(owner,{
      organization:organizationId,app_ids:["vendor","organization","memberships"],
      collapsed_ids:[],expected_version:0
    })).status,400,"Legacy Vendor navigation cannot become a company app")
    const anonymous=await owner.callFunction(
      "async function(org){const r=await fetch('/organization/launcher?organization='+"+
      "encodeURIComponent(org),{credentials:'omit',cache:'no-store'});return r.status}",
      organizationId)
    assert.equal(anonymous,403,"No-cookie reader denied")
    // The retired Person-only preference endpoint must never expose or mutate
    // historical data, even with a genuine session and valid CSRF.
    const legacy=await owner.callFunction(
      "async function(){const s=await(await fetch('/personal/session')).json();"+
      "const get=await fetch('/personal/launcher',{cache:'no-store'});"+
      "const post=await fetch('/personal/launcher',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},body:JSON.stringify({app_ids:['storefront'],collapsed_ids:[],version:0})});"+
      "return {get:get.status,post:post.status,getNoStore:get.headers.get('cache-control')==='no-store',postNoStore:post.headers.get('cache-control')==='no-store'}}")
    assert.deepEqual(legacy,{get:403,post:403,getNoStore:true,postNoStore:true})
    const badWrite=await post(owner,{organization:organizationId,app_ids:[...defaults.slice(0,-1),"../etc"],collapsed_ids:[],expected_version:0})
    assert.equal(badWrite.status,400,"Unknown legacy/path-like app cannot be saved")
    // The other Person can also hold a Member role in the second Org.
    // Use an actual active Organization proven foreign by live membership,
    // rather than mistaking a valid Member's role-specific 400 for denial.
    const [foreignOrg]=await q(
      "select o.id from da_organization o where o.status='active' and o.deleted_at is null "+
      "and not exists (select 1 from da_organization_membership m where m.organization_id=o.id "+
      "and m.person_id=$1 and m.status='active' and m.revoked_at is null and m.deleted_at is null) "+
      "order by o.id limit 1",[otherPersonId])
    assert.ok(foreignOrg,"Real fixture must provide an inaccessible Organization")
    assert.equal((await get(other,foreignOrg.id)).status,403)
    const foreignBefore=await q("select * from da_company_launcher_preference where person_id=$1 and organization_id=$2",[otherPersonId,foreignOrg.id])
    assert.equal((await post(other,{organization:foreignOrg.id,app_ids:defaults,collapsed_ids:[],expected_version:0})).status,403,
      "Another Person cannot write a foreign company preference")
    assert.deepEqual(await q("select * from da_company_launcher_preference where person_id=$1 and organization_id=$2",[otherPersonId,foreignOrg.id]),foreignBefore)
    assert.equal((await get(owner,organizationId)).body.version,0,"Denied writes must not create a preference")

    // A real Owner selects its Organization in the genuine Chrome UI. The
    // Staff tab can otherwise keep this Chrome document.visibilityState hidden,
    // which intentionally suppresses asynchronous private launcher rendering.
    await owner.send("Page.bringToFront")
    await owner.wait("document.visibilityState==='visible'")
    // #482/#675 separate documents: start private fragment journey on /personal.
    await owner.send("Page.navigate",{url:owner.origin+"/personal"})
    await owner.wait("location.pathname==='/personal' && !!document.querySelector('#workspace:not([hidden])') && !!document.getElementById('personal-entry')")
    // Real CDP keyboard activation rather than a mouse click: traverse the
    // actual tab order, activate the app control, and retain usable focus.
    // This guards WCAG 2.2 focus after re-rendering the saved arrangement.
    const key=async(keyName:string,code:string,virtualKey:number)=>{
      for(const type of ["keyDown","keyUp"] as const)
        await owner.send("Input.dispatchKeyEvent",{
          type,key:keyName,code,windowsVirtualKeyCode:virtualKey,
          nativeVirtualKeyCode:virtualKey,
          // CDP requires the Enter character with keyDown to activate a native button.
          // Without it keyDown/keyUp only updates keyboard state, not onclick.
          ...(type==="keyDown"&&keyName==="Enter"?{text:"\r"}:{}),
        })
    }
    const tabTo=async(selector:string)=>{
      await owner.eval("document.querySelector('#select-org button').focus()")
      // Eight currently authorized Owner cards each have four collapsed-state tab stops, including the position picker.
      for(let n=0;n<8*4+3;n++){
        await key("Tab","Tab",9)
        if(await owner.eval("document.activeElement?.matches("+
          JSON.stringify(selector)+")===true"))return
      }
      assert.fail("Real keyboard Tab did not reach the scoped company control")
    }
    const targetIds:Record<string,string>={
      organization:"detail",vehicles:"company-vehicles-panel",memberships:"memberships",
      "store-applications":"store-application-panel","org-stores":"org-stores-panel",
      "product-drafts":"product-draft-panel",buyer:"buyer-context-panel","audit-timeline":"audit-timeline-section",
      "job-board":"company-job-board-panel"
    }
    // Independent expected targets; never read the mapping under test.
    const verifyOpenTargets=async(org:string,ids:string[],role:string)=>{
      const before=owner.companyLauncherPosts
      const buyerStatus=await owner.callFunction(
        "async function(org){const r=await fetch('/organization/buyer-context?organization_id='+encodeURIComponent(org));return r.status}",org)
      const jobStatus=await owner.callFunction(
        "async function(org){const r=await fetch('/organization/jobs?organization_id='+encodeURIComponent(org));return r.status}",org)
      assert.ok([200,403].includes(buyerStatus),"Real Buyer permission must be a definite allow/deny")
      assert.ok([200,403].includes(jobStatus),"Real Job Board permission must be a definite allow/deny")
      if(role==="owner")assert.equal(buyerStatus,200,"Protected Owner has the approved Buyer action")
      if(role==="owner")assert.equal(jobStatus,403,"Protected Owner without canonical provisioning must not gain Job Board access")
      if(jobStatus===403){
        const launcher=await get(owner,org)
        assert.equal(launcher.status,200)
        assert.equal(launcher.body.available_ids.includes("job-board"),false,"Unprovisioned Organization must not expose Job Board launcher")
      }
      for(const id of ids){
        const target=targetIds[id]
        assert.ok(target,"Approved launcher ID needs a concrete target")
        const selector="#company-launcher-list > li[data-company-app="+id+"] button[data-company-action=open]"
        const allowed=!(id==="buyer"&&buyerStatus===403)&&!(id==="store-applications"&&role==="admin")&&!(id==="job-board"&&jobStatus===403)
        const state=await owner.callFunction(
          "function(id){const t=document.getElementById(id);return {exists:!!t,hidden:t?.hidden===true}}",target)
        assert.equal(state.exists,true,"Target must be in the actual Organization document")
        if(allowed){
          await until(async()=>await owner.callFunction(
            "function(id){const t=document.getElementById(id);return !!t&&!t.closest('[hidden]')&&t.getClientRects().length>0&&getComputedStyle(t).visibility!=='hidden'}",target)===true,15000,"Expected authorized launcher target visible")
        }else assert.equal(state.hidden,true,"Denied functional target must remain hidden")
        await tabTo(selector)
        await key("Enter","Enter",13)
        if(allowed){
          await until(async()=>await owner.callFunction(
            "function(target,org){const t=document.getElementById(target);let seg=org;try{seg=JSON.parse(document.getElementById('detail')?.textContent||'{}').slug||org}catch{}return location.pathname==='/organization/'+seg&&document.activeElement===t&&t.tabIndex===-1&&!t.closest('[hidden]')&&t.getClientRects().length>0&&getComputedStyle(t).visibility!=='hidden'}",target,org)===true,15000,"Real launcher keyboard focus and visible same-Organization destination")
        }else{
          await owner.wait("document.getElementById('company-launcher-status').textContent.includes('Bu işlem şu anda kullanılamıyor')")
          assert.equal(await owner.callFunction(
            "function(id,selector){const t=document.getElementById(id);return t.hidden&&document.activeElement===document.querySelector(selector)&&!t.contains(document.activeElement)}",target,selector),true,
            "Denied target never becomes visible or takes focus")
        }
      }
      assert.equal(owner.companyLauncherPosts,before,"Opening real targets must not modify preferences")
    }
    // #203 personal landing is authenticated, but never requires an Org selector.
    // Reuse the real Owner Chrome session; verify native fragment links through
    // actual CDP keyboard input. Zero-Org browser acceptance remains separately OPEN.
    const entry=await owner.eval("(()=>{const root=document.getElementById('workspace');"+
      "const nav=document.getElementById('personal-entry');"+
      "return {authenticated:!root.hidden,inside:root.contains(nav),"+
      "links:Array.from(nav.querySelectorAll('a')).map(a=>a.getAttribute('href')),"+
      "jobUnavailable:nav.textContent.includes('İş İlanları Panosu — henüz kullanıma açık değil.'),"+
      "targetOrg:!!document.getElementById('organizations-title'),"+
      "targetDraft:!!document.getElementById('organization-draft-title'),"+
      "targetJobBoard:!!document.getElementById('personal-job-board-panel')}})()")
    assert.equal(await owner.eval("!!document.getElementById('company-launcher-panel')"),false)
    assert.equal(await owner.eval("!!document.getElementById('smtp-platform')"),false)
    assert.deepEqual(entry,{
      authenticated:true,inside:true,
      links:['#organizations-title','#organization-draft-title','#bindings','#personal-appearance-panel','#personal-job-board-panel'],
      jobUnavailable:false,targetOrg:true,targetDraft:true,targetJobBoard:true,
    })
    // Protect unsaved private Organization DRAFT inputs through both real
    // keyboard navigations. Snapshot/restore only DOM state in the disposable
    // Chrome fixture; never submit, create an Org, or alter protected data.
    const draftSelectors=[
      '#organization-draft-form input[name=legal_name]',
      '#organization-draft-form input[name=landline_phone]',
    ]
    const draftBefore=await owner.eval("(()=>{const fields=["+
      "'#organization-draft-form input[name=legal_name]',"+
      "'#organization-draft-form input[name=landline_phone]'];"+
      "return fields.map(s=>document.querySelector(s)?.value??null)})()")
    assert.equal(Array.isArray(draftBefore)&&draftBefore.length===2&&
      draftBefore.every((v:unknown)=>typeof v==='string'),true,
      "Both private Organization DRAFT fields must exist")
    const syntheticName='B20 özel test — henüz kaydedilmedi & 203'
    const syntheticPhone='0212 000 2030'
    const draftInputPreserved=()=>owner.eval(
      "(()=>{const f=document.getElementById('organization-draft-form');"+
      "return !f.hidden && f.elements.namedItem('legal_name').value==="+
      JSON.stringify(syntheticName)+" && f.elements.namedItem('landline_phone').value==="+
      JSON.stringify(syntheticPhone)+"})()")
    try{
      // Real CDP text entry, not mock DOM or artificial form submission.
      for(const selector of draftSelectors)
        await owner.eval("document.querySelector("+JSON.stringify(selector)+").value=''")
      await owner.input(draftSelectors[0],syntheticName)
      await owner.input(draftSelectors[1],syntheticPhone)
      assert.equal(await draftInputPreserved(),true,
        "Real Chrome must contain both unsaved draft values before navigation")
      const initialEntryUrl=await owner.eval("location.href")
      await owner.eval(`document.querySelector('#personal-entry a[href="#organizations-title"]').focus()`)
      await key("Enter","Enter",13)
      assert.equal(await owner.eval("location.href"),initialEntryUrl,
        "Keyboard shortcut must not fire the security popstate navigation guard")
      const firstFocus=await owner.eval("({focused:document.activeElement?.id,"+
        "tag:document.activeElement?.tagName,workspaceHidden:document.getElementById('workspace').hidden})")
      assert.deepEqual(firstFocus,{focused:'organizations-title',tag:'H2',workspaceHidden:false},
        "Native Enter must move focus to the first personal workspace destination")
      assert.equal(await draftInputPreserved(),true,
        "Navigating to existing Organizations must preserve private unsaved draft bytes")
      await owner.eval(`document.querySelector('#personal-entry a[href="#organizations-title"]').focus()`)
      await key("Tab","Tab",9)
      await owner.wait("document.activeElement?.getAttribute('href')==='#organization-draft-title'")
      await key("Enter","Enter",13)
      assert.equal(await owner.eval("location.href"),initialEntryUrl,
        "Second personal destination must preserve authenticated URL and scope")
      const draftFocus=await owner.eval("({focused:document.activeElement?.id,"+
        "tag:document.activeElement?.tagName,workspaceHidden:document.getElementById('workspace').hidden})")
      assert.deepEqual(draftFocus,{focused:'organization-draft-title',tag:'H2',workspaceHidden:false},
        "Real Chrome second native link must retain heading focus")
      assert.equal(await draftInputPreserved(),true,
        "Returning to new Organization DRAFT must preserve both unsaved field bytes")
      assert.equal(await owner.eval(
        "document.getElementById('organization-draft-panel').hidden"),false,
        "Keyboard navigation opens the existing allowed company application form")
      await owner.eval(`document.querySelector('#personal-entry a[href="#organization-draft-title"]').focus()`)
      for(const target of ['bindings','personal-appearance-panel']){
        await key("Tab","Tab",9)
        await owner.wait("document.activeElement?.getAttribute('href')==='#"+target+"'")
        await key("Enter","Enter",13)
        assert.equal(await owner.eval("location.href"),initialEntryUrl)
        assert.equal(await owner.eval("document.activeElement?.id"),target)
        assert.equal(await draftInputPreserved(),true)
        // Continue Tab order from the actual navigation control.
        await owner.callFunction("function(target){Array.from(document.querySelectorAll('#personal-entry a')).find(a=>a.getAttribute('href')==='#'+target).focus()}",target)
      }
      // Fragment navigation and unavailable Job Board status never add authority.
      assert.equal((await get(owner,organizationId)).status,200)
    }finally{
      // Restore even on test failure, never write these synthetic values to DB.
      await owner.callFunction(
        "function(previous){const values=JSON.parse(previous);"+
        "const form=document.getElementById('organization-draft-form');"+
        "form.elements.namedItem('legal_name').value=values[0];"+
        "form.elements.namedItem('landline_phone').value=values[1]}",
        JSON.stringify(draftBefore))
    }


    // Select the real Organization button; it opens a separate company document.
    await owner.select(organizationName,"owner")
    await owner.wait("location.pathname.startsWith('/organization') && !!document.querySelector('#workspace:not([hidden])')")
    assert.equal(await owner.callFunction("function(org){try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');return location.pathname==='/organization/'+(d.slug||org)&&d.id===org&&location.search===''}catch{return false}}",organizationId),true,"Canonical slug URL for the selected Organization")
    assert.equal(await owner.eval("!!document.getElementById('personal-entry')"),false)
    await owner.wait("!document.getElementById('company-launcher-panel').hidden && "+
      "document.querySelectorAll('#company-launcher-list > li').length===8")
    const accessible=await owner.eval("(()=>{const list=document.getElementById('company-launcher-list');"+
      "const p=document.getElementById('company-launcher-status');"+
      "return {list:!!list,role:p.getAttribute('role'),"+
      "handles:list.querySelectorAll('button[data-company-action=move][aria-pressed=false][aria-describedby=company-launcher-move-help]').length,"+
      "separate:list.querySelectorAll('button[data-company-action=up],button[data-company-action=down]').length}})()")
    assert.deepEqual(accessible,{list:true,role:"status",handles:8,separate:0})
    assert.equal(await owner.eval("document.querySelectorAll('#company-launcher-list button[data-company-action=position][aria-expanded=false]').length"),8)
    await verifyOpenTargets(organizationId,defaults,"owner")
    assert.equal((await get(owner,organizationId)).body.version,0,"All eight currently authorized target activations are read-only")
    const moveHandle="#company-launcher-list > li[data-company-app=memberships] button[data-company-action=move]"
    const launcherPostCount=()=>owner.companyLauncherPosts
    const beforeCancel=launcherPostCount()
    await tabTo(moveHandle)
    await key(" ","Space",32)
    await owner.wait("document.activeElement?.getAttribute('aria-pressed')==='true'")
    await key("ArrowUp","ArrowUp",38)
    await owner.wait("document.querySelector('#company-launcher-list > li:nth-child(2)').classList.contains('da-company-drop-target')")
    await key("Escape","Escape",27)
    await owner.wait("document.activeElement?.getAttribute('aria-pressed')==='false' && !document.querySelector('.da-company-drop-target')")
    assert.equal(launcherPostCount(),beforeCancel,"Escape must submit no preference write")
    assert.equal((await get(owner,organizationId)).body.version,0)
    assert.deepEqual((await get(owner,organizationId)).body.app_ids,defaults)
    assert.equal((await q("select count(*)::int n from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,organizationId]))[0].n,0)
    await key("Enter","Enter",13)
    await owner.wait("document.activeElement?.getAttribute('aria-pressed')==='true'")
    await key("ArrowUp","ArrowUp",38)
    await key("Enter","Enter",13)
    await until(async()=> {
      const result=await get(owner,organizationId)
      return result.status===200 && result.body.version===1
    },15000,"Real Chrome B20 keyboard reorder persisted")
    assert.equal(launcherPostCount(),beforeCancel+1,"One completed keyboard drop must submit exactly one POST")
    const ordered=await get(owner,organizationId)
    assert.deepEqual(ordered.body.app_ids,
      reordered)
    await owner.wait("document.activeElement?.closest('#company-launcher-list > li')?."+
      "dataset.companyApp==='memberships' && document.activeElement?."+
      "dataset.companyAction==='move' && document.activeElement?.getAttribute('aria-pressed')==='false' && !document.activeElement?.disabled")
    await tabTo("#company-launcher-list > li:nth-child(2) button[data-company-action='toggle']")
    await key(" ","Space",32)
    await until(async()=> {
      const result=await get(owner,organizationId)
      return result.status===200 && result.body.version===2
    },15000,"Real Chrome B20 keyboard collapse persisted")
    let folded=await get(owner,organizationId)
    assert.deepEqual(folded.body.collapsed_ids,["memberships"])
    await owner.wait("document.activeElement?.closest('#company-launcher-list > li')?."+
      "dataset.companyApp==='memberships' && document.activeElement?."+
      "dataset.companyAction==='toggle' && document.activeElement?."+
      "getAttribute('aria-expanded')==='false'")
    // No additional Tab: the same focused control must accept repeated Space.
    await key(" ","Space",32)
    await until(async()=> {
      const result=await get(owner,organizationId)
      return result.status===200 && result.body.version===3
    },15000,"Same focused toggle can expand using keyboard again")
    folded=await get(owner,organizationId)
    assert.deepEqual(folded.body.collapsed_ids,[])
    await owner.wait("document.activeElement?.closest('#company-launcher-list > li')?."+
      "dataset.companyApp==='memberships' && document.activeElement?."+
      "dataset.companyAction==='toggle' && document.activeElement?."+
      "getAttribute('aria-expanded')==='true'")
    await key(" ","Space",32)
    await until(async()=> {
      const result=await get(owner,organizationId)
      return result.status===200 && result.body.version===4
    },15000,"Keyboard collapses again without losing focus")
    folded=await get(owner,organizationId)
    assert.deepEqual(folded.body.collapsed_ids,["memberships"])
    await owner.wait("document.activeElement?.closest('#company-launcher-list > li')?."+
      "dataset.companyApp==='memberships' && document.activeElement?."+
      "dataset.companyAction==='toggle' && document.activeElement?."+
      "getAttribute('aria-expanded')==='false'")
    assert.equal((await post(owner,{
      organization:organizationId,app_ids:defaults,
      collapsed_ids:[],expected_version:1
    })).status,409,"Stale update cannot overwrite newer version")
    const savedOther=await post(owner,{
      organization:secondOrg.id,
      app_ids:otherOrder,
      collapsed_ids:["organization"],expected_version:0
    })
    assert.equal(savedOther.status,200)
    assert.equal(savedOther.body.version,1)
    assert.deepEqual((await get(owner,organizationId)).body.app_ids,
      reordered,
      "Changing Organization B must never overwrite Person X/Organization A")
    assert.equal((await get(other,organizationId)).body.version,0,
      "Person Y's preference for Organization A must be independent")
    const stored=await q(
      "select person_id,organization_id,app_ids,collapsed_ids,version "+
      "from da_company_launcher_preference where person_id=$1 "+
      "and organization_id in ($2,$3) order by organization_id",
      [ownerPersonId,organizationId,secondOrg.id])
    assert.equal(stored.length,2,"Person X has exactly two separate DB preferences")
    assert.deepEqual(stored.map(x=>Number(x.version)).sort(),[1,4])
    for(const row of stored){
      const gamma=row.organization_id===organizationId
      assert.deepEqual(typeof row.app_ids==="string"?JSON.parse(row.app_ids):row.app_ids,gamma?reordered:otherOrder)
      assert.deepEqual(typeof row.collapsed_ids==="string"?JSON.parse(row.collapsed_ids):row.collapsed_ids,gamma?["memberships"]:["organization"])
    }
    assert.equal((await q(
      "select count(*)::int n from da_company_launcher_preference "+
      "where person_id=$1 and organization_id=$2",
      [otherPersonId,organizationId]))[0].n,0,
      "Another Person's read never creates a preference row")
    await owner.select(secondOrg.name,"owner")
    await owner.wait("location.pathname==='/organization/'+(JSON.parse(document.getElementById('detail')?.textContent||'{}').slug||"+JSON.stringify(secondOrg.id)+") && !document.getElementById('company-launcher-panel').hidden && document.querySelector('#company-launcher-list li')?.dataset.companyApp==='memberships'")
    await owner.select(organizationName,"owner")
    await owner.wait("location.pathname==='/organization/'+(JSON.parse(document.getElementById('detail')?.textContent||'{}').slug||"+JSON.stringify(organizationId)+") && !document.getElementById('company-launcher-panel').hidden && document.querySelector('#company-launcher-list li:nth-child(2)')?.dataset.companyApp==='memberships'")
    const restored=await owner.eval("({names:Array.from(document.querySelectorAll("+
      "'#company-launcher-list li strong')).map(x=>x.textContent),"+
      "folded:document.querySelector('#company-launcher-list li:nth-child(2) "+
      "button[aria-expanded]')?.getAttribute('aria-expanded')})")
    assert.deepEqual(restored,{
      names:["Kuruluş bilgileri","Üyelik yönetimi","Kurumsal araçlar","Mağaza başvuruları","Mağazalar","Ürün taslakları","Satın alma","Denetim zaman çizelgesi"],
      folded:"false"
    },"A→B→A restores only the original company's saved visible order/collapse")
    // A real document reload must restore persisted layout; do not accept
    // an in-memory A→B→A projection alone as persistence proof.
    await owner.eval("window.__b20ReloadMarker=true")
    await owner.send("Page.reload",{ignoreCache:true})
    await owner.wait("window.__b20ReloadMarker!==true && location.pathname.startsWith('/organization') && !document.getElementById('company-launcher-panel').hidden && document.querySelector('#company-launcher-list li:nth-child(2)')?.dataset.companyApp==='memberships' && document.querySelector('#company-launcher-list li:nth-child(2) button[data-company-action=toggle]')?.getAttribute('aria-expanded')==='false'")
    await owner.click("#company-launcher-reset")
    await until(async()=>{
      const value=await get(owner,organizationId)
      return value.status===200&&value.body.version===5
    },15000,"Real Chrome standard layout reset")
    const reset=await get(owner,organizationId)
    assert.deepEqual(reset.body.app_ids,defaults)
    assert.deepEqual(reset.body.collapsed_ids,[])
    const [resetRow]=await q("select app_ids,collapsed_ids,version from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,organizationId])
    assert.equal(Number(resetRow.version),5)
    assert.deepEqual(typeof resetRow.app_ids==="string"?JSON.parse(resetRow.app_ids):resetRow.app_ids,defaults)
    assert.deepEqual(typeof resetRow.collapsed_ids==="string"?JSON.parse(resetRow.collapsed_ids):resetRow.collapsed_ids,[])
    assert.equal((await get(owner,secondOrg.id)).body.version,1,"Reset only affects selected company")
    assert.deepEqual((await get(owner,secondOrg.id)).body.app_ids,otherOrder)
    assert.equal((await get(other,organizationId)).body.version,0)
    // Real mouse and mobile touch on the same handle; DOM events are never
    // manufactured by evaluate/dispatchEvent. Adjacent cards fit the viewport.
    const drag=async(touch:boolean,from:string,to:string)=>{
      if(touch){
        await owner.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true})
        await owner.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1})
      }
      try{
        const points=await owner.callFunction(
          "function(from,to){const list=document.getElementById('company-launcher-list');"+
          "const a=Array.from(list.children).find(c=>c.dataset.companyApp===from);"+
          "const b=Array.from(list.children).find(c=>c.dataset.companyApp===to);"+
          "a.scrollIntoView({block:'center'});const h=a.querySelector('[data-company-action=move]').getBoundingClientRect();"+
          "const t=b.getBoundingClientRect();const start={x:h.x+h.width/2,y:h.y+h.height/2};"+
          "const end={x:t.x+t.width/2,y:t.y+t.height/2};"+
          "return {start,end,visible:[start,end].every(p=>p.x>=0&&p.x<innerWidth&&p.y>=0&&p.y<innerHeight)}}",from,to)
        assert.equal(points.visible,true,"Both actual drag endpoints must be visible")
        const {start,end}=points
        if(touch)await owner.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]})
        else await owner.send("Input.dispatchMouseEvent",{type:"mousePressed",...start,button:"left",buttons:1,clickCount:1})
        for(let i=1;i<=12;i++){
          const point={x:start.x+(end.x-start.x)*i/12,y:start.y+(end.y-start.y)*i/12}
          if(touch)await owner.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[point]})
          else await owner.send("Input.dispatchMouseEvent",{type:"mouseMoved",...point,button:"left",buttons:1})
        }
        if(touch)await owner.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})
        else await owner.send("Input.dispatchMouseEvent",{type:"mouseReleased",...end,button:"left",buttons:0,clickCount:1})
      }finally{
        if(touch){
          await owner.send("Emulation.setTouchEmulationEnabled",{enabled:false})
          await owner.send("Emulation.clearDeviceMetricsOverride")
        }
      }
    }
    const verifyDrag=async(version:number,order:string[])=>{
      await until(async()=>{const v=await get(owner,organizationId);return v.status===200&&v.body.version===version},15000,"Real pointer reorder persisted")
      assert.deepEqual((await get(owner,organizationId)).body.app_ids,order)
      await until(async()=>JSON.stringify(await owner.eval("Array.from(document.querySelectorAll('#company-launcher-list > li')).map(x=>x.dataset.companyApp)"))===JSON.stringify(order),15000,"Visible pointer reorder")
      const [row]=await q("select app_ids,version from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,organizationId])
      assert.equal(Number(row.version),version)
      assert.deepEqual(typeof row.app_ids==="string"?JSON.parse(row.app_ids):row.app_ids,order)
    }
    await owner.wait("!document.getElementById('company-launcher-reset').disabled")
    const beforePointer=launcherPostCount()
    await drag(false,"vehicles","organization")
    await verifyDrag(6,["vehicles","organization",...defaults.slice(2)])
    assert.equal(launcherPostCount(),beforePointer+1,"Mouse drop sends exactly one POST")
    await drag(true,"organization","vehicles")
    await verifyDrag(7,defaults)
    assert.equal(launcherPostCount(),beforePointer+2,"Touch drop sends exactly one additional POST")
    // Use the real personal appearance setting; do not fake dir on the
    // company document. Restore exactly the task browser's original cookie.
    const oldAppearance=(await owner.send("Network.getCookies",{urls:[owner.origin]})).cookies.find((c:any)=>c.name==="da_appearance")
    try{
      await owner.openWorkspace("/personal")
      await owner.wait("!!document.querySelector('#personal-appearance-panel select[name=ui_locale]')")
      await owner.eval("document.querySelector('#personal-appearance-panel select[name=ui_locale]').focus()")
      await key("End","End",35)
      await owner.wait("document.querySelector('#personal-appearance-panel select[name=ui_locale]').value==='ar'")
      await owner.click("#personal-appearance-panel button[type=submit]")
      await owner.wait("document.documentElement.dir==='rtl' && document.documentElement.lang==='tr-TR'")
      await owner.select(organizationName,"owner")
      await owner.wait("document.documentElement.dir==='rtl' && getComputedStyle(document.getElementById('company-launcher-list')).direction==='rtl' && !document.getElementById('company-launcher-panel').hidden")
      await tabTo(moveHandle)
      await key(" ","Space",32)
      await owner.wait("document.activeElement?.getAttribute('aria-pressed')==='true'")
      await key("ArrowUp","ArrowUp",38)
      await owner.wait("document.querySelector('#company-launcher-list > li:nth-child(2)').classList.contains('da-company-drop-target')")
      await key(" ","Space",32)
      await verifyDrag(8,reordered)
      await owner.wait("document.activeElement?.closest('li')?.dataset.companyApp==='memberships' && document.activeElement?.dataset.companyAction==='move'")
      await tabTo("#company-launcher-list > li[data-company-app=memberships] button[data-company-action=toggle]")
      await key(" ","Space",32)
      await until(async()=>{const v=await get(owner,organizationId);return v.status===200&&v.body.version===9},15000,"Real RTL fold persisted")
      assert.deepEqual((await get(owner,organizationId)).body.collapsed_ids,["memberships"])
    }finally{
      // Browser preference only; no production or server DB mutation.
      await owner.send("Network.deleteCookies",{name:"da_appearance",url:owner.origin})
      if(oldAppearance){
        const result=await owner.send("Network.setCookie",{name:oldAppearance.name,value:oldAppearance.value,url:owner.origin,
          path:oldAppearance.path,secure:oldAppearance.secure,httpOnly:oldAppearance.httpOnly,
          ...(oldAppearance.sameSite?{sameSite:oldAppearance.sameSite}:{}),
          ...(oldAppearance.expires>0?{expires:oldAppearance.expires}:{})})
        assert.equal(result.success,true)
      }
    }
    // Person Y writes a separate existing company layout, not just a GET.
    const ySaved=await post(other,{organization:organizationId,app_ids:otherOrder,collapsed_ids:["organization"],expected_version:0})
    assert.equal(ySaved.status,200);assert.equal(ySaved.body.version,1)
    assert.deepEqual((await get(other,organizationId)).body.app_ids,otherOrder)
    const [yRow]=await q("select app_ids,collapsed_ids,version from da_company_launcher_preference where person_id=$1 and organization_id=$2",[otherPersonId,organizationId])
    assert.equal(Number(yRow.version),1)
    assert.deepEqual(typeof yRow.app_ids==="string"?JSON.parse(yRow.app_ids):yRow.app_ids,otherOrder)
    assert.deepEqual(typeof yRow.collapsed_ids==="string"?JSON.parse(yRow.collapsed_ids):yRow.collapsed_ids,["organization"])
    assert.equal((await get(owner,secondOrg.id)).body.version,1)
    assert.deepEqual((await get(owner,organizationId)).body.app_ids,reordered)
    // Real logout, old-session replay denial, and a fresh native MFA login.
    const revoked=await session()
    await owner.click("#logout")
    await owner.wait("location.pathname==='/personal' && !document.getElementById('login').hidden && document.getElementById('workspace').hidden")
    assert.deepEqual(await raw("GET",revoked,owner.origin),{status:403,cache:"no-store"})
    assert.deepEqual(await raw("POST",revoked,owner.origin,{organization:organizationId,app_ids:defaults,collapsed_ids:[],expected_version:9}),{status:403,cache:"no-store"})
    const oldCookie=await owner.token()
    assert.ok(!oldCookie||oldCookie!==revoked.token,"Logged-out cookie cannot remain active")
    await owner.input("#login input[name=email]",ownerEmail)
    await owner.input("#login input[name=password]",ownerPassword)
    await owner.click("#login button")
    await owner.wait("!document.getElementById('challenge').hidden")
    await owner.input("#challenge input[name=code]",await owner.nextLoginOtp())
    await owner.click("#challenge button")
    await until(async()=>await owner.callFunction("function(person){return !document.getElementById('workspace').hidden&&document.getElementById('person').textContent==='Person: '+person}",ownerPersonId)===true,35000,"Same Person fresh MFA session")
    assert.ok((await session()).token!==revoked.token,"Fresh opaque session required")
    await owner.select(organizationName,"owner")
    await verifyDrag(9,reordered)
    await owner.wait("document.querySelector('#company-launcher-list > li[data-company-app=memberships] button[data-company-action=toggle]').getAttribute('aria-expanded')==='false'")
    assert.deepEqual((await get(owner,organizationId)).body.collapsed_ids,["memberships"])
    // Real server commits a fold change; CDP loses only its successful
    // response. No synthetic API success, no automatic retry.
    const beforeLoss=launcherPostCount()
    const foldSelector="#company-launcher-list > li[data-company-app=memberships] button[data-company-action=toggle]"
    await owner.loseCompanyLauncherResponse(()=>owner.click(foldSelector))
    await owner.wait("document.getElementById('company-launcher-status').textContent.includes('Kayıt sonucu belirsiz') && Array.from(document.querySelectorAll('#company-launcher-list button')).every(b=>b.disabled) && document.getElementById('company-launcher-reset').disabled")
    assert.equal(launcherPostCount(),beforeLoss+1)
    const committed=await get(owner,organizationId)
    assert.equal(committed.status,200);assert.equal(committed.body.version,10)
    assert.deepEqual(committed.body.collapsed_ids,[])
    await owner.click(foldSelector)
    assert.equal(launcherPostCount(),beforeLoss+1,"Uncertain result must prohibit a blind second POST")
    await owner.send("Page.reload",{ignoreCache:true})
    await verifyDrag(10,reordered)
    await owner.wait("!document.getElementById('company-launcher-reset').disabled && document.querySelector('#company-launcher-list > li[data-company-app=memberships] button[data-company-action=toggle]').getAttribute('aria-expanded')==='true'")
    assert.equal(launcherPostCount(),beforeLoss+1,"Readback must never repeat the write")
    assert.deepEqual((await get(other,organizationId)).body.app_ids,otherOrder)
    assert.equal((await get(owner,secondOrg.id)).body.version,1)
    // Actual six-ID GET -> real Chrome handle -> POST -> DB readback under
    // the live non-Owner membership, separate from the eight-ID unprovisioned Owner route.
    await owner.select(ordinaryOrg.name,ordinaryOrg.role)
    await owner.wait("!document.getElementById('company-launcher-panel').hidden && document.querySelectorAll('#company-launcher-list > li').length===6")
    const visibleOrdinary=await owner.eval("Array.from(document.querySelectorAll('#company-launcher-list > li')).map(x=>x.dataset.companyApp)")
    assert.deepEqual(visibleOrdinary,ordinaryDefaults)
    assert.equal(await owner.eval("document.querySelectorAll('#company-launcher-list [data-company-action=move]').length"),6)
    await verifyOpenTargets(ordinaryOrg.id,ordinaryDefaults,ordinaryOrg.role)
    assert.equal((await get(owner,ordinaryOrg.id)).body.version,0)
    const ordinaryPostCount=launcherPostCount()
    await tabTo("#company-launcher-list > li[data-company-app=vehicles] button[data-company-action=move]")
    await key(" ","Space",32)
    await owner.wait("document.activeElement?.getAttribute('aria-pressed')==='true'")
    await key("ArrowUp","ArrowUp",38)
    await key(" ","Space",32)
    const ordinaryOrdered=["vehicles","organization",...ordinaryDefaults.slice(2)]
    await until(async()=>{const v=await get(owner,ordinaryOrg.id);return v.status===200&&v.body.version===1},15000,"Real six-ID non-Owner preference")
    assert.deepEqual((await get(owner,ordinaryOrg.id)).body.app_ids,ordinaryOrdered)
    assert.equal(launcherPostCount(),ordinaryPostCount+1)
    const [ordinaryRow]=await q("select app_ids,version from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,ordinaryOrg.id])
    assert.equal(Number(ordinaryRow.version),1)
    assert.deepEqual(typeof ordinaryRow.app_ids==="string"?JSON.parse(ordinaryRow.app_ids):ordinaryRow.app_ids,ordinaryOrdered)
    await owner.select(organizationName,"owner")
    await verifyDrag(10,reordered)
    assert.equal((await get(owner,secondOrg.id)).body.version,1)
    // Non-dragging alternative: real clicks and taps, no movement during press.
    const positionOpen="#company-launcher-list > li[data-company-app=memberships] button[data-company-action=position]";
    const targetPosition=(to:number)=>"#company-launcher-list > li[data-company-app=memberships] button[data-company-position='"+to+"']";
    const positionPosts=launcherPostCount();
    await owner.click(positionOpen);
    await owner.wait("document.querySelector('#company-position-memberships:not([hidden])')!==null","B20 position choices visible");
    assert.equal(await owner.callFunction("function(selector){return document.querySelector(selector)?.disabled===true}",targetPosition(1)),true);
    assert.equal(launcherPostCount(),positionPosts,"Opening positions never writes");
    await owner.click(positionOpen);
    await owner.wait("document.getElementById('company-position-memberships').hidden","B20 position choices cancel");
    assert.equal(launcherPostCount(),positionPosts,"Closing positions never writes");
    await owner.click(positionOpen);
    await owner.click(targetPosition(0));
    const positionOrder=["memberships","organization",...reordered.slice(2)];
    await verifyDrag(11,positionOrder);
    assert.equal(launcherPostCount(),positionPosts+1);
    await owner.wait("document.activeElement?.closest('li')?.dataset.companyApp==='memberships'&&document.activeElement?.dataset.companyAction==='position'","B20 position focus restored");
    await owner.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await owner.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
    try{
      const tap=async(selector:string)=>{
        const point=await owner.callFunction(
          "function(selector){const b=document.querySelector(selector);if(!b||b.disabled)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return r.width>=44&&r.height>=44&&b.contains(document.elementFromPoint(x,y))?{x,y}:null}",selector);
        assert.ok(point,"Real visible touch position control");
        await owner.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
        await owner.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      };
      await tap(positionOpen);
      await owner.wait("document.querySelector('#company-position-memberships:not([hidden])')!==null","B20 touch position choices");
      assert.equal(launcherPostCount(),positionPosts+1);
      await tap(targetPosition(1));
      await verifyDrag(12,reordered);
      assert.equal(launcherPostCount(),positionPosts+2,"One POST per non-dragging selection");
    }finally{
      await owner.send("Emulation.setTouchEmulationEnabled",{enabled:false});
      await owner.send("Emulation.clearDeviceMetricsOverride");
    }
    assert.deepEqual((await get(owner,organizationId)).body.collapsed_ids,[]);
    assert.deepEqual((await get(other,organizationId)).body.app_ids,otherOrder);
    assert.equal((await get(owner,secondOrg.id)).body.version,1);
    process.stdout.write("\nPASS B20 Chrome/HTTPS/PG16: discrete mouse and touch position choice without drag, cancel zero POST, exact order and version, Person x Organization isolation\n");
    assert.deepEqual(await permissionSnapshot(),permissionsBefore,
      "Launcher operations cannot add, remove or change membership, actor binding or Staff grant")
    assert.deepEqual(await q(
      "select person_id,app_ids,collapsed_ids,version from da_launcher_preference "+
      "where person_id in ($1,$2) order by person_id",
      [ownerPersonId,otherPersonId]),legacyBefore,
      "Legacy Person-only data must remain bit-for-bit unchanged")
    process.stdout.write("PASS B20 Chrome/HTTPS/PG16: eight/six live role apps, Person x Organization separate writes, keyboard/mouse/touch/RTL and Escape zero POST, real MFA re-login, uncertain response recovery, DB permission invariance, CSRF/Origin/foreign/no-cookie/revoked/forged/CAS negatives, legacy preferences untouched\n")
  }finally{
    // All four exact Person+Org rows were absent at the verified start of
    // this CI-only test; do not delete preexisting/unknown or legacy data.
    await q("delete from da_company_launcher_preference "+
      "where person_id=$1 and organization_id in ($2,$3)",
      [ownerPersonId,organizationId,secondOrg.id])
    await q("delete from da_company_launcher_preference where person_id=$1 and organization_id=$2",[otherPersonId,organizationId])
    await q("delete from da_company_launcher_preference where person_id=$1 and organization_id=$2",[ownerPersonId,ordinaryOrg.id])
  }
}
