import {B06Chrome, StoreRenameQuery, assert, randomBytes} from "./store-rename-lifecycle-mods/helpers"

export async function verifyConcurrentOwnerStoreRenameRequests(
  browser:B06Chrome,org:string,storeId:string,person:string,rand:string,
  q:(sql:string,params?:any[])=>Promise<any[]>
):Promise<void>{
  const before=(await q("select name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0]
  assert.equal(before.status,"open")
  assert.ok(before.approved_at)
  const items=["a","b"].map(letter=>({
    request_id:"dasrn_"+randomBytes(16).toString("hex"),
    organization_id:org,seller_id:storeId,
    name:"B22 Rename Race "+letter.toUpperCase()+" "+rand,
    handle:"b22-rename-race-"+letter+"-"+rand.toLowerCase().replace(/[^a-z0-9-]/g,""),
    risk_acknowledged:true,risk_version:"store-rename-risks-v2"
  }))
  assert.notEqual(items[0].request_id,items[1].request_id)
  const responses=await browser.eval(`(async()=>{
    const session=await(await fetch('/personal/session')).json()
    return Promise.all(${JSON.stringify(items)}.map(async item=>{
      const r=await fetch('/organization/store-rename-requests',{
        method:'POST',headers:{'content-type':'application/json',
        'x-csrf-token':session.csrf_token},body:JSON.stringify(item)
      })
      return {status:r.status,body:await r.json()}
    }))
  })()`)
  assert.deepEqual(responses.map((result:any)=>result.status).sort((a:number,b:number)=>a-b),
    [201,409],"Only one same-Seller distinct-id request may win")
  const winnerIndex=responses.findIndex((result:any)=>result.status===201)
  const winner=items[winnerIndex],loser=items[1-winnerIndex]
  assert.equal(responses[winnerIndex].body.request_id,winner.request_id)
  const rows=await q(`select r.id,r.organization_id,r.seller_id,r.requested_by_person_id,
    r.old_name,r.old_handle,r.proposed_name,r.proposed_handle,r.status,
    r.source_audit_event_id,e.action,e.actor_person_id,
    x.id outbox_id from da_store_rename_request r
    join da_audit_event e on e.id=r.source_audit_event_id
    join da_audit_outbox x on x.source_audit_event_id=e.id
    where r.seller_id=$1`,[storeId])
  assert.equal(rows.length,1,"Only one durable pending Store rename request")
  assert.equal(rows[0].id,winner.request_id)
  assert.equal(rows[0].organization_id,org)
  assert.equal(rows[0].seller_id,storeId)
  assert.equal(rows[0].requested_by_person_id,person)
  assert.equal(rows[0].old_name,before.name)
  assert.equal(rows[0].old_handle,before.handle)
  assert.equal(rows[0].proposed_name,winner.name)
  assert.equal(rows[0].proposed_handle,winner.handle)
  assert.equal(rows[0].status,"pending_review")
  assert.equal(rows[0].action,"organization.store_rename_requested")
  assert.equal(rows[0].actor_person_id,person)
  assert.ok(rows[0].outbox_id&&rows[0].source_audit_event_id)
  const loserEffects=await q(`select
    (select count(*)::int from da_store_rename_request where id=$1) requests,
    (select count(*)::int from da_audit_event
      where action='organization.store_rename_requested'
        and new_values->>'request_id'=$1) audits,
    (select count(*)::int from da_audit_outbox x
      join da_audit_event e on e.id=x.source_audit_event_id
      where e.action='organization.store_rename_requested'
        and e.new_values->>'request_id'=$1) outboxes`,[loser.request_id])
  assert.deepEqual(loserEffects,[{requests:0,audits:0,outboxes:0}],
    "Losing concurrent request cannot persist request/audit/outbox")
  assert.deepEqual((await q("select name,handle,status,approved_at from seller where id=$1",
    [storeId]))[0],before,"Concurrent pending requests cannot mutate native Seller")
  process.stdout.write("PASS B22 Chrome/PG16: simultaneous distinct-id Store rename requests 201+409, one pending PG row and audit/outbox, loser zero effects and native Seller unchanged\n")
}


/** The approved B22 rename changes the native name AND URL under the existing
 * Seller identity, with immutable history and a 30-calendar-day former-name
 * claim. Only disposable Chrome and PG16 resources are used.
 */
