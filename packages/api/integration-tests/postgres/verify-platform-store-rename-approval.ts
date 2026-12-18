import {B06Chrome, StoreRenameQuery, assert, randomBytes, Client, until, verifyRepeatedApprovedStoreRenameHistory, suspendSellerWorkflow} from "./store-rename-lifecycle-mods/helpers"

export async function verifyPlatformStoreRenameApproval(
  owner:B06Chrome,reviewer:B06Chrome,org:string,storeId:string,
  q:(sql:string,params?:any[])=>Promise<any[]>,
  databaseUrl:string,container:any
):Promise<void>{
  const pending=await q(`select id,old_name,old_handle,proposed_name,proposed_handle
    from da_store_rename_request where organization_id=$1 and seller_id=$2
      and status='pending_review'`,[org,storeId])
  assert.equal(pending.length,1)
  const request=pending[0]
  const before=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0]
  assert.equal(before.id,storeId)
  assert.equal(before.name,request.old_name)
  assert.equal(before.handle,request.old_handle)
  const proposal={action:"approve",request_id:request.id,seller_id:storeId}
  // A business Owner never inherits platform Store approval authority.
  const ownerDenied=await owner.eval(`(async()=>{
    const s=await(await fetch('/personal/session')).json()
    const r=await fetch('/platform/store-renames',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
      body:JSON.stringify(${JSON.stringify(proposal)})
    });return r.status
  })()`)
  assert.equal(ownerDenied,403)
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  const csrfDenied=await reviewer.eval(`(async()=>{
    const r=await fetch('/platform/store-renames',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':'wrong'},
      body:JSON.stringify(${JSON.stringify(proposal)})
    });return r.status
  })()`)
  assert.equal(csrfDenied,403)
  assert.equal((await q("select status from da_store_rename_request where id=$1",
    [request.id]))[0].status,"pending_review")
  await reviewer.openWorkspace("/platform")
  await reviewer.clickPlatformControlWhenReady("#store-rename-review-refresh")
  await reviewer.wait("!document.getElementById('store-rename-review-panel').hidden && "+
    "Array.from(document.querySelectorAll('#store-rename-review-list > div'))"+
    ".some(e=>e.textContent.includes("+JSON.stringify(request.proposed_name)+"))")
  // #289: Two independently authenticated Chrome actors must really WAIT
  // on the SAME Seller advisory lock. Do not infer concurrency from promises.
  const barrier=new Client({connectionString:databaseUrl})
  const probe=new Client({connectionString:databaseUrl})
  await barrier.connect();await probe.connect()
  let barrierHeld=false,probeHeld=false
  let ownerRace:Promise<{value?:{status:number};error?:string}>|undefined
  const competing={request_id:"dasrn_"+randomBytes(16).toString("hex"),
    organization_id:org,seller_id:storeId,name:request.proposed_name,
    handle:request.proposed_handle,risk_acknowledged:true,
    risk_version:"store-rename-risks-v2"}
  const waiters=async()=>Number((await q(`select count(*)::int n from pg_locks
    where locktype='advisory' and not granted and objsubid=2
    and classid=hashtext('b22-store-rename')::oid
    and objid=hashtext($1)::oid`,[storeId]))[0].n)
  try{
    await barrier.query("BEGIN");barrierHeld=true
    await barrier.query("select pg_advisory_xact_lock(hashtext('b22-store-rename'),hashtext($1))",
      [storeId])
    ownerRace=owner.callFunction(
      "async function(payload){const sess=await(await fetch('/personal/session')).json();"+
      "const r=await fetch('/organization/store-rename-requests',{method:'POST',"+
      "headers:{'content-type':'application/json','x-csrf-token':sess.csrf_token},"+
      "body:payload,signal:AbortSignal.timeout(30000)});return {status:r.status}}",
      JSON.stringify(competing)).then(value=>({value}),error=>({error:String(error)}))
    await until(async()=>await waiters()>=1,15000,
      "#289 real Owner POST must wait for its Seller advisory lock")
    // Original P1 had Owner Seller FOR SHARE before advisory. NOWAIT proves
    // Seller is still unlocked while the Owner is waiting for advisory.
    await probe.query("BEGIN");probeHeld=true
    await probe.query("select id from seller where id=$1 for update nowait",[storeId])
    await probe.query("ROLLBACK");probeHeld=false
    // Staff approves via its existing REAL browser form, not an internal API.
    // Real Staff decision button; accept only the browser confirm prompt in the
    // disposable test, without changing production permissions or cookie state.
    const clicked=await reviewer.eval(`(()=>{
      const row=Array.from(document.querySelectorAll('#store-rename-review-list > div'))
        .find(e=>e.textContent.includes(${JSON.stringify(request.proposed_name)}))
      const button=Array.from(row?.querySelectorAll('button')??[])
        .find(b=>b.textContent.includes('Yeni ad ve bağlantıyı onayla'))
      if(!button||button.disabled)return false
      const original=window.confirm
      window.confirm=()=>true
      try{button.click()}finally{window.confirm=original}
      return true
    })()`)
    assert.equal(clicked,true,"Visible Staff approval UI must submit once")
    await until(async()=>await waiters()>=2,15000,
      "#289 two real Owner/Staff HTTP operations must wait on the same PG16 lock")
    await barrier.query("COMMIT");barrierHeld=false
    const ownerResult=await ownerRace!
    assert.equal(ownerResult.error,undefined,ownerResult.error||"Owner response must finish")
    assert.ok([400,409].includes(ownerResult.value?.status??-1),
      "Competing Owner POST must reject pending request or unchanged approved name")
    await reviewer.wait("document.getElementById('store-rename-review-status').textContent.includes('etkinleşti')")
    assert.ok(reviewer.http.some((x:any)=>x.method==='POST'&&
      x.path==='/platform/store-renames'&&x.status===200),
      "Staff native approval must produce real HTTPS 200")
    const [extraRequest]=await q("select count(*)::int n from da_store_rename_request where id=$1",
      [competing.request_id])
    assert.equal(extraRequest.n,0,"Losing Owner request must write no second pending row")
    const [extraAudit]=await q(`select count(*)::int n from da_audit_event
      where action='organization.store_rename_requested'
      and new_values->>'request_id'=$1`,[competing.request_id])
    assert.equal(extraAudit.n,0,"Losing Owner request must write no audit")
  }finally{
    if(probeHeld)await probe.query("ROLLBACK")
    if(barrierHeld)await barrier.query("ROLLBACK")
    await Promise.allSettled([ownerRace].filter(Boolean) as Promise<any>[])
    await probe.end();await barrier.end()
  }
  process.stdout.write("PASS B22 Chrome: #289 Owner versus Staff rename same PG16 lock, 2 observed advisory waiters, Seller NOWAIT free, HTTP200 Staff and Owner400/409, zero losing writes\n")

  const after=(await q("select id,name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0]
  assert.equal(after.id,before.id,"Rename must not create or replace Store")
  assert.equal(after.name,request.proposed_name)
  assert.equal(after.handle,request.proposed_handle)
  assert.equal(after.status,"open")
  assert.equal(String(after.approved_at),String(before.approved_at))
  const proof=await q(`select r.status,r.approved_at,a.name_claim_released_at,
    (a.name_claim_released_at=r.approved_at+interval '30 days') as hold_exact,
    e.action,x.id outbox_id
    from da_store_rename_request r
    join da_store_application a on a.seller_id=r.seller_id
    join da_audit_event e on e.organization_id=r.organization_id
      and e.target_id=r.seller_id and e.action='organization.store_rename_approved'
      and e.new_values->>'request_id'=r.id
    join da_audit_outbox x on x.source_audit_event_id=e.id
    where r.id=$1`,[request.id])
  assert.equal(proof.length,1,"Exactly one canonical rename decision and audit/outbox")
  assert.equal(proof[0].status,"approved")
  assert.ok(proof[0].approved_at&&proof[0].name_claim_released_at&&proof[0].outbox_id)
  assert.equal(proof[0].hold_exact,true,"Database-calculated 30-day boundary must be exact")
  // Future name claims must still see the original name as held before day 30.
  const blocked=await q(`select count(*)::int n from da_store_application
    where seller_id=$1 and store_name_hash is not null
      and name_claim_released_at>clock_timestamp()`,[storeId])
  assert.equal(blocked[0].n,1)
  // Exercise the real Owner Store application HTTP path at day 29 and after
  // day 30. Advance only task-owned disposable rows (never a production clock).
  const reuseId="daapp_"+randomBytes(16).toString("hex")
  const reuse={application_id:reuseId,organization_id:org,name:request.old_name,
    email:"b22-reuse-"+randomBytes(9).toString("hex")+"@example.invalid",
    currency_code:"eur"}
  const submitReuse=()=>owner.eval(`(async()=>{
    const s=await(await fetch('/personal/session')).json()
    const r=await fetch('/organization/store-applications',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
      body:JSON.stringify(${JSON.stringify(reuse)})
    });return {status:r.status,body:await r.json()}
  })()`)
  await owner.send("Page.bringToFront")
  await owner.wait("document.visibilityState==='visible'")
  assert.equal((await submitReuse()).status,409,"The vacated name is still held")
  await q(`update da_store_rename_request set approved_at=clock_timestamp()-interval '29 days'
    where id=$1`,[request.id])
  await q(`update da_store_application set name_claim_released_at=
    clock_timestamp()+interval '1 day' where seller_id=$1`,[storeId])
  assert.equal((await submitReuse()).status,409,"Day 29 must reject a second Store")
  assert.equal((await q("select count(*)::int n from da_store_application where id=$1",
    [reuseId]))[0].n,0,"Denied application leaves no committed claim")
  await q(`update da_store_rename_request set approved_at=clock_timestamp()-interval '30 days 1 second'
    where id=$1`,[request.id])
  await q(`update da_store_application set name_claim_released_at=
    clock_timestamp()-interval '1 second' where seller_id=$1`,[storeId])
  const afterExpiry=await submitReuse()
  assert.equal(afterExpiry.status,201,
    "After the 30-day hold the new *application* is possible, not auto-approved")
  assert.notEqual(afterExpiry.body.seller_id,storeId,"Historical Store identity never transfers")
  const reused=(await q("select name,handle,status,approved_at from seller where id=$1",
    [afterExpiry.body.seller_id]))[0]
  assert.equal(reused.name,request.old_name)
  assert.equal(reused.handle,request.old_handle)
  assert.equal(reused.status,"pending_approval")
  assert.equal(reused.approved_at,null)
  await reviewer.send("Page.bringToFront")
  await reviewer.wait("document.visibilityState==='visible'")
  const again=await reviewer.eval(`(async()=>{
    const s=await(await fetch('/personal/session')).json()
    const r=await fetch('/platform/store-renames',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
      body:JSON.stringify(${JSON.stringify(proposal)})
    });return r.status
  })()`)
  assert.equal(again,409,"Second approval must not repeat native name change")
  const ret=await reviewer.eval(`(async()=>{
    const s=await(await fetch('/personal/session')).json()
    const r=await fetch('/platform/store-renames',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':s.csrf_token},
      body:JSON.stringify(${JSON.stringify({...proposal,action:"reject",
        reason:"Previously approved Store cannot also be rejected"})})
    });return r.status
  })()`)
  assert.equal(ret,409,"An approved rename may not be rejected")
  await owner.send("Page.bringToFront")
  await owner.wait("document.visibilityState==='visible'")
  const history=await owner.callFunction(
    "async function(org,seller){const r=await fetch('/organization/store-rename-requests?'+new URLSearchParams({organization_id:org,seller_id:seller}));return {status:r.status,body:await r.json()}}",
    org,storeId)
  assert.equal(history.status,200)
  assert.equal(history.body.requests.find((x:any)=>x.id===request.id)?.status,"approved")
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: Staff approves native Seller name+handle via real UI; same Store identity, Owner private readback, original name+URL held 30 days, Owner/CSRF/repeat/conflicting reject denied, one durable audit/outbox\n")
  // Continue from the real A->B native approval with repeated lawful B
  // history. Keep this out of the huge top-level B22 TypeScript function.
  await verifyRepeatedApprovedStoreRenameHistory({
    owner,reviewer,organizationId:org,sellerId:storeId,q,
    suspend:async()=>{await suspendSellerWorkflow(container).run({input:{
      seller_id:storeId,reason:"B22 disposable repeated-name native reactivation"
    }})}
  })
}




/** B22 task-only fixture: a real approved native rename precedes the
 * exceptional name-right assignment. Kept outside the main acceptance body
 * so the oversized full-platform script stays within TypeScript CFA limits.
 */
