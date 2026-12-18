import {B06Chrome, StoreRenameQuery, assert, randomBytes, suspendSellerWorkflow, assertWcag22AxeInChrome, until} from "./helpers"

export async function verifySuspendedStoreRenameBeforeReopen(
  owner:B06Chrome,reviewer:B06Chrome,organizationId:string,
  organizationName:string,sellerId:string,rand:string,
  container:any,q:(sql:string,params?:any[])=>Promise<any[]>,
  alreadySuspended=false
):Promise<void>{
  const before=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [sellerId]))[0]
  assert.equal(before.status,alreadySuspended?"suspended":"open")
  assert.ok(before.approved_at)
  const name="B22 Askıdan Sonra "+rand
  const handle=("b22-aski-"+rand).toLowerCase().replace(/[^a-z0-9-]/g,"")
  if(!alreadySuspended)await suspendSellerWorkflow(container).run({input:{
    seller_id:sellerId,reason:"B22 task-only suspended name change"
  }})
  assert.equal((await q("select status from seller where id=$1",[sellerId]))[0].status,
    "suspended")
  await owner.send("Page.bringToFront")
  await owner.wait("document.visibilityState==='visible'")
  await owner.select(organizationName,"owner")
  await owner.wait("!document.getElementById('store-rename-panel').hidden && "+
    "Array.from(document.getElementById('store-rename-form').elements.namedItem('seller_id').options).some(o=>o.value==="+
    JSON.stringify(sellerId)+") && !document.querySelector('#store-rename-form button[type=submit]').disabled")
  const requested=await owner.callFunction(
    "async function(id,name,handle){const f=document.getElementById('store-rename-form');"+
    "f.elements.namedItem('seller_id').value=id;"+
    "f.elements.namedItem('name').value=name;"+
    "f.elements.namedItem('handle').value=handle;"+
    "f.elements.namedItem('risk_acknowledged').checked=true;"+
    "const valid=f.checkValidity();if(valid)f.requestSubmit();return valid}",
    sellerId,name,handle)
  assert.equal(requested,true,"Owner native HTML form validity must hold before submission")
  try{
    await owner.wait("Array.from(document.querySelectorAll('#store-rename-history p')).some("+
      "p=>p.textContent.includes("+JSON.stringify(name)+") && p.textContent.includes('Platform incelemesinde'))")
  }catch(error){
    // Log bounded status categories ONLY, never Store names, request bodies,
    // private Person details, cookies, error text or identifiers.
    const http=owner.http.filter((x:any)=>x.path==="/organization/store-rename-requests")
      .slice(-4).map((x:any)=>({method:x.method,status:x.status}))
    const ui=await owner.callFunction(
      "function(){const f=document.getElementById('store-rename-form');"+
      "const x=document.getElementById('store-rename-status')?.textContent??'';"+
      "return {valid:!!f?.checkValidity(),disabled:!!f?.querySelector('button[type=submit]')?.disabled,"+
      "state:x.includes('Başvuru reddedildi')?'rejected':"+
      "x.includes('Sonuç belirsiz')?'uncertain':"+
      "x.includes('Talep kaydedildi')?'saved':"+
      "x.includes('Mevcut talep incelemede')?'pending':"+
      "x.includes('doğrulanamadı')?'unverified':'other'}}")
    const rows=await q(`select status from da_store_rename_request
      where organization_id=$1 and seller_id=$2 and proposed_name=$3
        and proposed_handle=$4`,[organizationId,sellerId,name,handle])
    const [candidate]=await q(`select encode(sha256(convert_to(lower(
      regexp_replace(btrim(normalize($1,NFKC)),'[[:space:]]+',' ','g')),
      'UTF8')),'hex') as hash`,[name])
    const hash=candidate.hash as string
    const n=async(sql:string,values:any[])=>Number((await q(sql,values))[0].n)
    const conflicts={
      pending:await n("select count(*)::int n from da_store_rename_request where seller_id=$1 and status in ('pending_review','approving')",[sellerId]),
      application:await n(`select count(*)::int n from da_store_application
        where store_name_hash=$1 and
          (name_claim_released_at is null or name_claim_released_at>clock_timestamp())
          and (seller_id is null or seller_id<>$2)`,[hash,sellerId]),
      native:await n(`select count(*)::int n from seller where id<>$1
        and (deleted_at is null or deleted_at>clock_timestamp()-interval '30 days')
        and (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(name,NFKC)),
        '[[:space:]]+',' ','g')),'UTF8')),'hex')=$2 or lower(handle)=$3)`,
        [sellerId,hash,handle]),
      renameHold:await n(`select count(*)::int n from da_store_rename_request r
        where (r.status='approving' or (r.status='approved' and
          r.approved_at>clock_timestamp()-interval '30 days'))
        and ((encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(r.old_name,NFKC)),
          '[[:space:]]+',' ','g')),'UTF8')),'hex')=$1 or r.old_handle=$2)
          or (r.status='approving' and
          (encode(sha256(convert_to(lower(regexp_replace(btrim(normalize(r.proposed_name,NFKC)),
          '[[:space:]]+',' ','g')),'UTF8')),'hex')=$1 or r.proposed_handle=$2)))`,
        [hash,handle]),
      transferReservation:await n(`select count(*)::int n from da_store_name_transfer
        where status='assigned' and target_seller_id<>$1
          and (name_hash=$2 or old_handle=$3)`,[sellerId,hash,handle])
    }
    // Only numeric conflict classes; never expose identifiers, names or
    // reasons in a public CI log.
    throw new Error("B22 Owner transferred-Store rename did not become pending: "+
      JSON.stringify({http,ui,durable:{count:rows.length,
        statuses:rows.map((x:any)=>x.status)},conflicts}))
  }
  // The real Owner form generates the opaque id in the browser. Query
  // the exact new, source-owned request rather than fabricating its id.
  const pending=await q(`select id,status from da_store_rename_request
    where organization_id=$1 and seller_id=$2 and proposed_name=$3
      and proposed_handle=$4 and status='pending_review'`,
    [organizationId,sellerId,name,handle])
  assert.equal(pending.length,1)
  assert.match(pending[0].id,/^dasrn_[a-f0-9]{32}$/)
  assert.equal(pending[0].status,"pending_review")
  const requestId=pending[0].id as string
  const afterRequest=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [sellerId]))[0]
  assert.equal(afterRequest.status,"suspended")
  assert.equal(afterRequest.name,before.name)
  assert.equal(afterRequest.handle,before.handle)
  const decision={action:"approve",request_id:requestId,seller_id:sellerId}
  const unauthorized=await owner.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/store-renames',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return r.status}",JSON.stringify(decision))
  assert.equal(unauthorized,403,"An Owner cannot approve even a suspended Store rename")
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  const invalidCsrf=await reviewer.callFunction(
    "async function(payload){const r=await fetch('/platform/store-renames',"+
    "{method:'POST',headers:{'content-type':'application/json','x-csrf-token':'invalid'},"+
    "body:payload});return r.status}",JSON.stringify(decision))
  assert.equal(invalidCsrf,403)
  const forged=await reviewer.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/store-renames',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return r.status}",JSON.stringify({...decision,organization_id:organizationId}))
  assert.equal(forged,400,"Staff request may not fabricate Organization authority")
  await reviewer.openWorkspace("/platform")
  await reviewer.clickPlatformControlWhenReady("#store-rename-review-refresh")
  await reviewer.wait("Array.from(document.querySelectorAll('#store-rename-review-list > div')).some("+
    "e=>e.textContent.includes("+JSON.stringify(name)+") && e.textContent.includes('Askıda'))")
  const queue=await reviewer.callFunction(
    "async function(id){const r=await fetch('/platform/store-renames?page=0');"+
    "const b=await r.json();return {status:r.status,row:b.pending?.find(x=>x.request_id===id)}}",
    requestId)
  assert.equal(queue.status,200)
  assert.equal(queue.row?.seller_status,"suspended",
    "Private Staff queue must identify that approval cannot open the Store")
  const clicked=await reviewer.callFunction(
    "function(name){const row=Array.from(document.querySelectorAll('#store-rename-review-list > div'))"+
    ".find(e=>e.textContent.includes(name));const b=Array.from(row?.querySelectorAll('button')??[])"+
    ".find(x=>x.textContent.includes('Yeni ad ve bağlantıyı onayla'));"+
    "if(!b||b.disabled)return false;const original=window.confirm;window.confirm=()=>true;"+
    "try{b.click()}finally{window.confirm=original}return true}",name)
  assert.equal(clicked,true)
  await reviewer.wait("document.getElementById('store-rename-review-status').textContent.includes('Mağaza hâlâ askıda')")
  const changed=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [sellerId]))[0]
  assert.equal(changed.id,before.id)
  assert.equal(changed.name,name)
  assert.equal(changed.handle,handle)
  assert.equal(changed.status,"suspended","Approval must never silently unsuspend")
  assert.equal(String(changed.approved_at),String(before.approved_at))
  const proof=await q(`select r.status,r.approved_at,e.id audit_id,x.id outbox_id
    from da_store_rename_request r
    join da_audit_event e on e.organization_id=r.organization_id
      and e.target_id=r.seller_id and e.action='organization.store_rename_approved'
      and e.new_values->>'request_id'=r.id
    join da_audit_outbox x on x.source_audit_event_id=e.id
    where r.id=$1`,[requestId])
  assert.equal(proof.length,1)
  assert.equal(proof[0].status,"approved")
  assert.ok(proof[0].approved_at&&proof[0].audit_id&&proof[0].outbox_id)
  assert.equal(await reviewer.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/store-renames',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return r.status}",JSON.stringify(decision)),409,
    "The same approval cannot be replayed")
  const application=(await q("select id from da_store_application where seller_id=$1",[sellerId]))[0]
  assert.ok(application?.id)
  const openAction={action:"unsuspend",application_id:application.id,seller_id:sellerId}
  const ownerOpen=await owner.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/stores',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return r.status}",JSON.stringify(openAction))
  assert.equal(ownerOpen,403,"Owner still cannot self-approve an open Store")
  const staffOpened=await reviewer.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/stores',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return {status:r.status,body:await r.json()}}",
    JSON.stringify(openAction))
  assert.equal(staffOpened.status,200,"A separate authorized Staff decision opens the Seller")
  assert.equal(staffOpened.body?.status,"open")
  const reopened=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [sellerId]))[0]
  assert.equal(reopened.id,before.id)
  assert.equal(reopened.name,name)
  assert.equal(reopened.handle,handle)
  assert.equal(reopened.status,"open")
  assert.equal(String(reopened.approved_at),String(before.approved_at))
  assert.equal((await reviewer.callFunction(
    "async function(payload){const s=await(await fetch('/personal/session')).json();"+
    "const r=await fetch('/platform/stores',{method:'POST',"+
    "headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},"+
    "body:payload});return r.status}",JSON.stringify(openAction))),409)
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: suspended Store Owner requests new name, Staff approves unchanged Store ID and suspended status with one audit/outbox, explicit later Staff unsuspend succeeds; Owner/CSRF/forged/replay denied\n")
}

/** Disposable real Staff/Owner UI + PostgreSQL: only a previously approved
 * suspended Store retaining its verified name/handle may be reopened. */
