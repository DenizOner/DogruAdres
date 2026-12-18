import {B06Chrome, StoreRenameQuery, assert, randomBytes} from "./helpers"

/** Real B22 Store rename REQUEST only: no native name/handle mutation or
 * 30-day release is claimed. Uses current disposable Chrome and PG16 Owner.
 */
export async function verifyOwnerStoreRenameRequest(
  browser:B06Chrome,reviewer:B06Chrome,org:string,foreignOrg:string,
  storeId:string,person:string,rand:string,
  q:StoreRenameQuery
):Promise<void>{
  const before=(await q("select name,handle,status,approved_at from seller where id=$1",[storeId]))[0]
  assert.equal(before.status,"open")
  assert.ok(before.approved_at)
  assert.equal(typeof before.handle,"string")
  const name="B22 Request "+rand
  const handle=("b22-request-"+rand).toLowerCase().replace(/[^a-z0-9-]/g,"")
  const id="dasrn_"+randomBytes(16).toString("hex")
  const input={request_id:id,organization_id:org,seller_id:storeId,
    name,handle,risk_acknowledged:true,risk_version:"store-rename-risks-v2"}
  const post=async(actor:B06Chrome,payload:Record<string,unknown>,invalidCsrf=false)=>
    actor.callFunction("async function(json,bad){"+
      "const s=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-rename-requests',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':bad?'bad':s.csrf_token},"+
      "body:json});return {status:r.status,body:await r.json()}}",
      JSON.stringify(payload),invalidCsrf?'true':'')
  // An Owner outside the selected Store's legal Organization has no scope.
  assert.equal((await post(browser,{...input,organization_id:foreignOrg})).status,403)
  assert.equal((await post(reviewer,input)).status,403)
  assert.equal((await post(browser,input,true)).status,403)
  assert.equal((await post(browser,{...input,risk_acknowledged:false})).status,400)
  assert.equal((await post(browser,{...input,name:"Mar\u200Dket"})).status,400)
  assert.equal((await q("select count(*)::int n from da_store_rename_request where seller_id=$1",
    [storeId]))[0].n,0,"Denied requests leave zero private write effects")
  await browser.wait("!document.getElementById('store-rename-panel').hidden && "+
    "Array.from(document.getElementById('store-rename-form').elements.namedItem('seller_id').options).some(o=>o.value==="+JSON.stringify(storeId)+") && "+
    "!document.querySelector('#store-rename-form button[type=submit]').disabled")
  // Reproduce a transient list-response failure in genuine Chrome without
  // mutating the protected backend or network. The second click uses real HTTPS.
  const once=await browser.eval(`(()=>{
    const original=globalThis.fetch;let failOnce=true;
    globalThis.fetch=function(input,options){
      if(failOnce&&typeof input==='string'&&
         input.startsWith('/organization/stores?')){
        failOnce=false;globalThis.fetch=original;
        return Promise.resolve(new Response(
          JSON.stringify({message:'Disposable browser-only Store list fault'}),
          {status:503,headers:{'content-type':'application/json'}}));
      }
      return original.call(this,input,options);
    };
    return true;
  })()`)
  assert.equal(once,true)
  await browser.click("#org-stores-refresh")
  await browser.wait("document.getElementById('org-stores-status').textContent.includes('Mağazalar doğrulanamadı')")
  assert.equal(await browser.eval("selectedStoreOwner"),true,
    "A failed Store list must not erase the previously verified Owner scope")
  assert.equal(await browser.eval("document.getElementById('store-rename-panel').hidden"),true,
    "Failed list cannot expose stale Store details")
  await browser.click("#org-stores-refresh")
  await browser.wait("!document.getElementById('store-rename-panel').hidden && "+
    "document.getElementById('org-stores-status').textContent.includes('Yetkili mağazalar güncellendi') && "+
    "Array.from(document.getElementById('store-rename-form').elements.namedItem('seller_id').options).some(o=>o.value==="+JSON.stringify(storeId)+") && "+
    "!document.querySelector('#store-rename-form button[type=submit]').disabled")
  assert.equal(await browser.eval("selectedStoreOwner"),true)
  process.stdout.write("PASS B22 Chrome/HTTPS: temporary Store list 503 hides private rename panel, same Owner refresh restores request form from fresh real authorized GET\n")
  const riskText=await browser.eval("document.getElementById('store-rename-panel').textContent")
  for(const phrase of [
    "Mağaza adı değişikliği hakkında önemli uyarı",
    "Mağaza adınızı değiştirdiğinizde mağaza bağlantınız da değişecektir. Eski bağlantınız yeni bağlantınıza yönlendirilmeyecektir.",
    "Eski mağaza adınız ve bağlantınız ileride başka bir mağaza tarafından kullanılabilir. Bu durumda daha önce paylaştığınız eski bağlantıyı kullanan kişiler farklı bir mağazaya ulaşabilir.",
    "Bu sonuçları okudum, anladım ve mağaza adımı değiştirmeyi kabul ediyorum."
  ])assert.ok(riskText.includes(phrase),"Owner must see approved risk: "+phrase)
  assert.ok(!/30\s*(?:takvim\s*)?gün/i.test(riskText),
    "User-facing risk consent must not promise a 30-day reuse date")
  // Actual visible HTML form rather than direct framework or service writes.
  const submitted=await browser.callFunction(
    "async function(id,label,key){const f=document.getElementById('store-rename-form');"+
    "f.elements.namedItem('seller_id').value=id;"+
    "f.elements.namedItem('name').value=label;"+
    "f.elements.namedItem('handle').value=key;"+
    "f.elements.namedItem('risk_acknowledged').checked=true;"+
    "f.requestSubmit();return true}",storeId,name,handle)
  assert.equal(submitted,true)
  await browser.wait("Array.from(document.querySelectorAll('#store-rename-history p')).some("+
    "p=>p.textContent.includes("+JSON.stringify(name)+") && "+
    "p.textContent.includes('Platform incelemesinde'))")
  const pending=await q(`select r.id,r.organization_id,r.seller_id,
    r.requested_by_person_id,r.old_name,r.old_handle,r.proposed_name,r.proposed_handle,
    r.risk_version,r.risk_acknowledged_at,r.status,e.action,e.actor_person_id,
    x.id outbox_id from da_store_rename_request r
    join da_audit_event e on e.id=r.source_audit_event_id
    join da_audit_outbox x on x.source_audit_event_id=e.id
    where r.organization_id=$1 and r.seller_id=$2`,[org,storeId])
  assert.equal(pending.length,1)
  const saved=pending[0]
  assert.match(saved.id,/^dasrn_[a-f0-9]{32}$/)
  assert.equal(saved.organization_id,org)
  assert.equal(saved.seller_id,storeId)
  assert.equal(saved.requested_by_person_id,person)
  assert.equal(saved.old_name,before.name)
  assert.equal(saved.old_handle,before.handle)
  assert.equal(saved.proposed_name,name)
  assert.equal(saved.proposed_handle,handle)
  assert.equal(saved.risk_version,"store-rename-risks-v2")
  assert.ok(saved.risk_acknowledged_at)
  assert.equal(saved.status,"pending_review")
  assert.equal(saved.action,"organization.store_rename_requested")
  assert.equal(saved.actor_person_id,person)
  assert.ok(saved.outbox_id)
  assert.deepEqual((await q("select name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0],before,"Submitting must not mutate approved native Seller")
  const replay=await post(browser,{...input,request_id:saved.id})
  assert.equal(replay.status,200,"Exact retry must return one existing request")
  assert.equal(replay.body.request_id,saved.id)
  assert.equal((await post(browser,{...input,request_id:"dasrn_"+randomBytes(16).toString("hex")})).status,409,
    "One pending change per Seller")
  assert.equal((await q("select count(*)::int n from da_store_rename_request where seller_id=$1",
    [storeId]))[0].n,1)
  assert.equal((await q(`select count(*)::int n from da_audit_event
    where organization_id=$1 and target_id=$2
      and action='organization.store_rename_requested'`,[org,storeId]))[0].n,1)
  const privateRead=await reviewer.callFunction(
    "async function(org,id){const r=await fetch('/organization/store-rename-requests?'+new URLSearchParams({"+
    "organization_id:org,seller_id:id}));return r.status}",org,storeId)
  assert.equal(privateRead,403,"Foreign Owner cannot see proposed private name")
  // Actual protected GET must lose access if native Seller status ceases to
  // authorize Store name management, even if Owner/Origin stays valid.
  const ownerHistory=async()=>browser.callFunction(
    "async function(org,id){const r=await fetch('/organization/store-rename-requests?'+new URLSearchParams({"+
    "organization_id:org,seller_id:id}));return {status:r.status,body:await r.json()}}",
    org,storeId)
  assert.equal((await ownerHistory()).status,200,"Current approved Owner sees its private history")
  try{
    await q("update seller set status='terminated' where id=$1",[storeId])
    const denied=await ownerHistory()
    assert.equal(denied.status,403,"Terminated native Seller must deny private rename history")
    assert.deepEqual(denied.body,{message:"Access denied"})
    // Suspension is a specific approved Owner name-management exception.
    await q("update seller set status='suspended' where id=$1",[storeId])
    assert.equal((await ownerHistory()).status,200,
      "Protected Owner may manage the rename of an approved suspended Store")
  }finally{
    await q("update seller set status=$1 where id=$2",[before.status,storeId])
  }
  assert.equal((await ownerHistory()).status,200,
    "Restored approved Seller must regain authorized historical read")
  process.stdout.write("PASS B22 Chrome: #286 private Store rename history denied for terminated Seller 403, approved suspended Owner 200, restored open Owner 200, foreign Owner 403\n")
  process.stdout.write("PASS B22 Chrome/PG16: Owner Store name+URL change request with explicit risk acknowledgement, one private pending record and audit/outbox; foreign/CSRF/invalid/duplicate denied; native Seller unchanged\n")
  // Platform Store approver is a distinct current Person. An ordinary Owner
  // may not even see the pending name-change queue.
  assert.equal(await browser.eval("(async()=>{return (await fetch('/platform/store-renames')).status})()"),
    403,"Organization Owner may not inspect platform rename queue")
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible' && "+
    "!document.getElementById('workspace').hidden")
  // Distinguish a server-side authorization/SQL error from asynchronous
  // visibility-driven refresh. Never treat a hidden panel as proof of 403.
  const reviewQueue=await reviewer.eval("(async()=>{const r=await fetch('/platform/store-renames?page=0');"+
    "return {status:r.status,body:await r.json()}})()")
  assert.equal(reviewQueue.status,200,"Current Store approver GET must succeed")
  assert.equal(reviewQueue.body.page,0)
  assert.equal(reviewQueue.body.has_more!==undefined,true)
  await reviewer.openWorkspace("/platform")
  await reviewer.clickPlatformControlWhenReady("#store-rename-review-refresh")
  await reviewer.wait("!document.getElementById('store-rename-review-panel').hidden && "+
    "Array.from(document.querySelectorAll('#store-rename-review-list > div'))"+
    ".some(e=>e.textContent.includes("+JSON.stringify(name)+"))")
  const target=reviewQueue.body.pending.find((entry:any)=>entry.request_id===saved.id)
  assert.ok(target,"Staff sees only genuine pending Store rename request")
  assert.equal(target.organization_id,org)
  assert.equal(target.seller_id,storeId)
  assert.equal(target.old_name,before.name)
  assert.equal(target.old_handle,before.handle)
  assert.equal(target.proposed_name,name)
  assert.equal(target.proposed_handle,handle)
  // Disposable browser-only 503; next refresh uses real authorized HTTPS.
  const onceReview=await reviewer.eval(`(()=>{
    const original=globalThis.fetch;let failOnce=true;
    globalThis.fetch=function(input,options){
      if(failOnce&&typeof input==='string'&&
         input.startsWith('/platform/store-renames?')){
        failOnce=false;globalThis.fetch=original;
        return Promise.resolve(new Response(
          JSON.stringify({message:'Disposable staff queue fault'}),
          {status:503,headers:{'content-type':'application/json'}}));
      }
      return original.call(this,input,options);
    };return true;
  })()`)
  assert.equal(onceReview,true)
  await reviewer.openWorkspace("/platform")
  await reviewer.clickPlatformControlWhenReady("#store-rename-review-refresh")
  await reviewer.wait("document.getElementById('store-rename-review-status').textContent.includes('Yeniden deneyin')")
  assert.equal(await reviewer.eval("document.getElementById('store-rename-review-panel').hidden"),false)
  assert.equal(await reviewer.eval("document.querySelectorAll('#store-rename-review-list > div').length"),0,
    "Private details must remain erased during temporary fault")
  await reviewer.openWorkspace("/platform")
  await reviewer.clickPlatformControlWhenReady("#store-rename-review-refresh")
  await reviewer.wait("!document.getElementById('store-rename-review-panel').hidden && "+
    "Array.from(document.querySelectorAll('#store-rename-review-list > div'))"+
    ".some(e=>e.textContent.includes("+JSON.stringify(name)+"))")
  process.stdout.write("PASS B22 Chrome/HTTPS: transient staff queue 503 clears private rows, visible retry and fresh authorized GET restores list\n")
  for(const invalidReason of [
    String.fromCodePoint(0x200B).repeat(10),
    String.fromCodePoint(0x3164).repeat(10),
    "R"+String.fromCodePoint(0x200B).repeat(9),
    "R"+String.fromCodePoint(0x3164).repeat(9),
    "R"+String.fromCodePoint(0x0301).repeat(9),
    "R"+" ".repeat(20)+"E"
  ]){
    const deniedInvisible=await reviewer.eval(`(async()=>{
      const sess=await(await fetch('/personal/session')).json();
      const r=await fetch('/platform/store-renames',{method:'POST',
        headers:{'content-type':'application/json','x-csrf-token':sess.csrf_token},
        body:JSON.stringify(${JSON.stringify({action:"reject",request_id:id,seller_id:storeId,reason:invalidReason})})
      });return r.status;
    })()`)
    assert.equal(deniedInvisible,400,"Invisible/padded ret reason must fail HTTP validation")
    assert.equal((await q("select status from da_store_rename_request where id=$1",[saved.id]))[0].status,
      "pending_review","Invisible/padded reason cannot decide request")
    assert.equal((await q(`select count(*)::int n from da_audit_event
      where action='organization.store_rename_rejected'
        and new_values->>'request_id'=$1`,[saved.id]))[0].n,0,
      "Invisible/padded reason must leave zero decision audits")
    process.stdout.write("PASS B22 Chrome/PG16: invisible or padded reason HTTP 400, pending request intact, zero rejection audit\n")
  }
  // Real visible form must reject an invisible-only explanation before POST.
  const clientDenied=await reviewer.eval(`(()=>{
    const row=Array.from(document.querySelectorAll('#store-rename-review-list > div'))
      .find(e=>e.textContent.includes(${JSON.stringify(name)}));
    if(!row)return false;
    const textarea=row.querySelector('textarea'),button=row.querySelector('button');
    if(!textarea||!button||button.disabled)return false;
    textarea.value=${JSON.stringify("R"+String.fromCodePoint(0x200B).repeat(9))};
    button.click();
    return document.getElementById('store-rename-review-status').textContent.includes('okunabilir');
  })()`)
  assert.equal(clientDenied,true,"Real Staff UI must reject invisible-only reason")
  assert.equal((await q("select status from da_store_rename_request where id=$1",[saved.id]))[0].status,
    "pending_review","UI-invalid reason cannot decide pending request")
  process.stdout.write("PASS B22 Chrome/PG16: visible Staff form rejects readable-letter + nine invisible padding without changing pending decision\n")
  const refusalReason="B22 disposable platform review rejected a proposed public Store name"
  const csrfDenied=await reviewer.eval(`(async()=>{
    const r=await fetch('/platform/store-renames',{method:'POST',
      headers:{'content-type':'application/json','x-csrf-token':'bad'},
      body:JSON.stringify(${JSON.stringify({
        action:"reject",request_id:id,seller_id:storeId,
        reason:refusalReason
      })})
    });return r.status
  })()`)
  assert.equal(csrfDenied,403)
  const beforeDecision=(await q("select status from da_store_rename_request where id=$1",
    [saved.id]))[0]
  assert.equal(beforeDecision.status,"pending_review")
  const rejectedUi=await reviewer.eval(`(()=>{
    const row=Array.from(document.querySelectorAll('#store-rename-review-list > div'))
      .find(e=>e.textContent.includes(${JSON.stringify(name)}))
    if(!row)return false
    const reason=row.querySelector('textarea'),button=row.querySelector('button')
    if(!reason||!button||button.disabled)return false
    reason.value=${JSON.stringify(refusalReason)}
    button.click();return true
  })()`)
  assert.equal(rejectedUi,true,"Staff must submit actual visible rejection UI")
  await reviewer.wait("document.getElementById('store-rename-review-status').textContent.includes('reddedildi')")
  const decision=await q(`select r.status,r.updated_at,
    e.action,e.actor_person_id,e.new_values->>'reason' reason,
    x.id outbox_id from da_store_rename_request r
    join da_audit_event e on e.organization_id=r.organization_id
      and e.resource='store-rename-request'
      and e.target_id=r.seller_id
      and e.action='organization.store_rename_rejected'
      and e.new_values->>'request_id'=r.id
    join da_audit_outbox x on x.source_audit_event_id=e.id
    where r.id=$1`,[saved.id])
  assert.equal(decision.length,1,"Exactly one durable decision + audit/outbox")
  assert.equal(decision[0].status,"rejected")
  assert.equal(decision[0].action,"organization.store_rename_rejected")
  assert.equal(decision[0].reason,refusalReason)
  assert.ok(decision[0].updated_at&&decision[0].outbox_id)
  const repeat=await reviewer.eval(`(async()=>{
    const s=await(await fetch('/personal/session')).json()
    const r=await fetch('/platform/store-renames',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
      body:JSON.stringify(${JSON.stringify({
        action:"reject",request_id:id,seller_id:storeId,reason:refusalReason
      })})
    });return r.status
  })()`)
  assert.equal(repeat,409,"Repeated staff decision cannot write another audit")
  assert.equal((await q(`select count(*)::int n from da_audit_event
    where action='organization.store_rename_rejected'
      and new_values->>'request_id'=$1`,[saved.id]))[0].n,1)
  assert.deepEqual((await q("select name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0],before,"Platform rejection must not mutate native Mercur Seller")
  await browser.send("Page.bringToFront")
  await browser.wait("document.visibilityState==='visible'")
  const ownerOutcome=await browser.callFunction(
    "async function(org,seller){const r=await fetch('/organization/store-rename-requests?'+new URLSearchParams({"+
    "organization_id:org,seller_id:seller}));return {status:r.status,body:await r.json()}}",
    org,storeId)
  assert.equal(ownerOutcome.status,200)
  assert.equal(ownerOutcome.body.requests.find((v:any)=>v.id===saved.id)?.status,"rejected")
  process.stdout.write("PASS B22 Chrome/PG16: authorized Store staff sees private pending name-change, rejects with reason using real UI; Owner reads final rejection; foreign Owner/CSRF/replay denied, single audit/outbox and native Seller unchanged\n")
}
