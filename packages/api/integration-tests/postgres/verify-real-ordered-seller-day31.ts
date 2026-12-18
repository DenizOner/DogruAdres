import {assert, createHash, randomBytes, B06Chrome, read, write, Db} from "./helpers-platform-closing-appeal";
import {assertStaffBlockers} from "./assert-staff-blockers";
export async function verifyB22RealOrderedSellerDay31(input:{
  q:Db;staff:B06Chrome;foreign:B06Chrome;foundation:any;
  sellerId:string;organizationId:string;sourceSellerId:string;
  ownerPersonId:string;staffPersonId:string
}):Promise<void>{
  const {q,staff,foreign,foundation,sellerId,organizationId,
    sourceSellerId,ownerPersonId,staffPersonId}=input
  assert.equal((await q("select count(*)::int n from da_store_platform_closing "+
    "where seller_id=$1",[sellerId]))[0].n,0,
    "The independent native Seller needs a fresh and distinct closing case")
  const sellerBefore=await q(
    "select id,status,name,handle from seller where id=$1",[sellerId])
  assert.equal(sellerBefore.length,1)
  assert.ok(["open","suspended"].includes(sellerBefore[0].status))
  const validOrigin=await q(
    "select o.id from da_organization_seller_ownership o "+
    "join da_audit_event e on e.id=o.verification_audit_event_id "+
    "join da_audit_outbox x on x.source_audit_event_id=e.id "+
    "where o.organization_id=$1 and o.seller_id=$2 "+
    "and o.revoked_at is null and o.verified_at is not null "+
    "and e.deleted_at is null and x.deleted_at is null",[
      organizationId,sellerId])
  assert.equal(validOrigin.length,1,
    "Native Seller must have an independently approved Organization Origin")
  const linkedOrders=await q(
    "select os.order_id,ogo.order_group_id from order_order_seller_seller os "+
    'join "order" o on o.id=os.order_id and o.deleted_at is null '+
    "join order_group_order ogo on ogo.order_id=os.order_id "+
    "and ogo.deleted_at is null where os.seller_id=$1 "+
    "and os.deleted_at is null order by os.order_id",[sellerId])
  assert.ok(linkedOrders.length>0,
    "Day-31 fixture must have an actual native Order belonging to this Seller")
  assert.equal(new Set(linkedOrders.map(x=>x.order_id)).size,linkedOrders.length)
  const groupsBefore=await q(
    "select id,cart_id from order_group where id=any($1::text[]) order by id",
    [[...new Set(linkedOrders.map(x=>x.order_group_id))]])
  assert.ok(groupsBefore.length>0)
  const countOrdersBefore=await q('select count(*)::int n from "order"')
  const transfersBefore=await q(
    "select * from da_store_name_transfer where "+
    "source_seller_id=$1 or target_seller_id=$1 order by id",[sellerId])
  const actors=await q(
    "select s.actor_person_id as staff_person,s.actor_type as staff_type,"+
    "s.actor_id as staff_actor,d.actor_person_id as owner_person,"+
    "d.actor_type as owner_type,d.actor_id as owner_actor "+
    "from da_store_platform_closing c "+
    "join da_audit_event s on s.id=c.source_audit_event_id "+
    "join da_audit_event d on d.id=c.deadline_audit_event_id "+
    "where c.seller_id=$1",[sourceSellerId])
  assert.equal(actors.length,1)
  assert.equal(actors[0].staff_person,staffPersonId)
  assert.equal(actors[0].owner_person,ownerPersonId)
  const [tick]=await q("select clock_timestamp() as now_at")
  const now=new Date(tick.now_at).getTime()
  const sourceAt=new Date(now-32*86400000).toISOString()
  const deadlineAt=new Date(now-31*86400000).toISOString()
  const appealedAt=new Date(now-30*86400000).toISOString()
  const requestId="dascp_"+randomBytes(16).toString("hex")
  const appealRequestId="dapa_"+randomBytes(16).toString("hex")
  const reason="B22 sentetik geçmiş siparişli mağaza kapanış kararı"
  const appealReason="B22 sentetik ilk on gün içinde Owner itirazı"
  const events=[
    {id:"daaud_"+randomBytes(16).toString("hex"),
      person:staffPersonId,type:actors[0].staff_type,
      actor:actors[0].staff_actor,role:"platform_staff",
      action:"organization.store_platform_closing_started",
      at:sourceAt,values:{request_id:requestId,
        state:"notification_unverified",
        reason_sha256:createHash("sha256").update(reason).digest("hex")}},
    {id:"daaud_"+randomBytes(16).toString("hex"),
      person:ownerPersonId,type:actors[0].owner_type,
      actor:actors[0].owner_actor,role:"owner",
      action:"organization.store_platform_closing_deadline_started",
      at:deadlineAt,values:{basis:"owner_delivery",
        deadline_started_at:deadlineAt}},
    {id:"daaud_"+randomBytes(16).toString("hex"),
      person:ownerPersonId,type:actors[0].owner_type,
      actor:actors[0].owner_actor,role:"owner",
      action:"organization.store_platform_closing_appealed",
      at:appealedAt,values:{request_id:appealRequestId,
        appeal_reason_sha256:createHash("sha256").update(appealReason).digest("hex")}}
  ]
  // These are immutable source-backed CI fixture events, not rewrites of
  // any existing Seller's real event or an attempt to backdate production.
  for(const event of events){
    await q("insert into da_audit_event "+
      "(id,actor_person_id,actor_type,actor_id,role_context,organization_id,"+
      "action,module,resource,target_id,new_values,occurred_at) "+
      "values ($1,$2,$3,$4,$5,$6,$7,'dogruadres-access',"+
      "'store-platform-closing',$8,$9::jsonb,$10::timestamptz)",[
      event.id,event.person,event.type,event.actor,event.role,organizationId,
      event.action,sellerId,JSON.stringify(event.values),event.at])
    const envelope={version:1,source_module:"dogruadres-access",
      source_audit_event_id:event.id,organization_id:organizationId,
      actor:{person_id:event.person,type:event.type,id:event.actor,
        role_context:event.role},action:event.action,
      resource:"store-platform-closing",target_id:sellerId,
      occurred_at:event.at}
    await q("insert into da_audit_outbox "+
      "(id,source_audit_event_id,source_module,envelope_version,envelope,status) "+
      "values ($1,$2,'dogruadres-access',1,$3::jsonb,'pending')",[
      "daaob_"+randomBytes(16).toString("hex"),event.id,
      JSON.stringify(envelope)])
  }
  await q("insert into da_store_platform_closing "+
    "(seller_id,organization_id,state,version,request_id,reason,"+
    "source_audit_event_id,started_at,deadline_started_at,deadline_basis,"+
    "deadline_audit_event_id,appeal_request_id,appeal_reason,"+
    "appeal_audit_event_id,appealed_at) values "+
    "($1,$2,'appealed',2,$3,$4,$5,$6::timestamptz,$7::timestamptz,"+
    "'owner_delivery',$8,$9,$10,$11,$12::timestamptz)",[
    sellerId,organizationId,requestId,reason,events[0].id,sourceAt,
    deadlineAt,events[1].id,appealRequestId,appealReason,events[2].id,appealedAt])
  const path="/platform/store-closing-email-readiness?"+
    new URLSearchParams({organization_id:organizationId,seller_id:sellerId})
  const matured=await read(staff,path)
  assert.equal(matured.status,200,
    "Source-backed +31d native Seller must give authorized Staff a real status")
  assert.equal(matured.body.native_order_history_observed,true)
  assert.equal(matured.body.terminal_preflight.appeal_window_elapsed,true)
  assert.equal(matured.body.terminal_preflight.appeal_review_pending,true)
  assert.equal(matured.body.terminal_preflight.appeal_accepted,false)
  assert.equal(matured.body.terminal_preflight.financial_legal_clearance_verified,false)
  assert.equal(matured.body.terminal_preflight.permanent_finalization_enabled,false)
  assert.equal(matured.body.permanent_finalization_enabled,false)
  assert.equal((await read(foreign,path)).status,403,
    "An Owner without the platform task cannot inspect private Staff preflight")
  for(const order of linkedOrders){
    assert.equal(JSON.stringify(matured.body).includes(order.order_id),false,
      "Staff aggregate state must not expose native Order identifiers")
  }
  await assertStaffBlockers(staff,sellerId,
    "sonuçlanmamış itiraz veya üst inceleme mevcut")
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),false)
  assert.deepEqual(await q(
    "select id,status,name,handle from seller where id=$1",[sellerId]),
    sellerBefore,"Elapsed clock never terminates or renames the native Seller")
  assert.deepEqual(await q(
    "select * from da_store_name_transfer where "+
    "source_seller_id=$1 or target_seller_id=$1 order by id",[sellerId]),
    transfersBefore,"No store name/URL is released by the elapsed clock")
  assert.deepEqual(await q(
    "select id,cart_id from order_group where id=any($1::text[]) order by id",
    [[...new Set(linkedOrders.map(x=>x.order_group_id))]]),
    groupsBefore,"Existing native OrderGroups remain intact")
  assert.deepEqual(await q(
    "select os.order_id,ogo.order_group_id from order_order_seller_seller os "+
    'join "order" o on o.id=os.order_id and o.deleted_at is null '+
    "join order_group_order ogo on ogo.order_id=os.order_id "+
    "and ogo.deleted_at is null where os.seller_id=$1 "+
    "and os.deleted_at is null order by os.order_id",[sellerId]),
    linkedOrders,"Existing per-Seller native Order attribution remains intact")
  assert.deepEqual(await q('select count(*)::int n from "order"'),countOrdersBefore)
  for(const event of events){
    assert.equal((await q("select count(*)::int n from da_audit_event "+
      "where id=$1",[event.id]))[0].n,1)
    assert.equal((await q("select count(*)::int n from da_audit_outbox "+
      "where source_audit_event_id=$1",[event.id]))[0].n,1)
  }
  process.stdout.write(
    "PASS B22 Chrome/HTTPS/PG16: native Seller-linked real Order and OrderGroup, "+
    "independent canonical source+deadline+appeal/outbox fixture at +31d, "+
    "Staff GET200 and accessible blockers, Owner GET403, appeal still pending, "+
    "finance/legal unknown and finalizer false; Seller name/URL, native Orders "+
    "and immutable audit/outbox retained; no external payment or finalization\n")

  // A different, strongly authenticated platform Staff decides the pending
  // first appeal through the real HTTPS route after day 30. A rejected appeal
  // is NEVER proof that the Seller has no unsettled payment/legal obligations.
  const reviewPath="/platform/store-closing-reviews"
  const reviewReason="B22 bağımsız görevli ilk itiraz incelemesi; başvuru reddedildi"
  const reviewRequestId="dasdr_"+randomBytes(16).toString("hex")
  const decision={organization_id:organizationId,seller_id:sellerId,
    source_request_id:appealRequestId,request_id:reviewRequestId,
    decision:"rejected",reason:reviewReason}
  assert.equal((await write(foreign,reviewPath,decision)).status,403,
    "Foreign Person must not decide a platform appeal even after day 30")
  assert.equal((await write(staff,reviewPath,decision,true)).status,403,
    "Staff review without a genuine first-party CSRF token is denied")
  const beforeDecision=await q("select review_decision_request_id from "+
    "da_store_platform_closing where seller_id=$1",[sellerId])
  assert.equal(beforeDecision[0].review_decision_request_id,null,
    "Negative review attempts must not persist a decision")
  const reviewed=await write(staff,reviewPath,decision)
  assert.equal(reviewed.status,200,
    "Independently granted Staff must decide the first appeal via HTTPS")
  assert.equal(reviewed.body?.decision,"rejected")
  assert.equal(reviewed.body?.replayed,false)
  const decided=await q("select review_decision,review_decision_request_id,"+
    "review_decision_source_request_id,review_decision_audit_event_id,"+
    "review_decided_by_person_id,appeal_request_id,deadline_started_at,"+
    "state from da_store_platform_closing where seller_id=$1",[sellerId])
  assert.equal(decided.length,1)
  assert.equal(decided[0].review_decision,"rejected")
  assert.equal(decided[0].review_decision_request_id,reviewRequestId)
  assert.equal(decided[0].review_decision_source_request_id,appealRequestId)
  assert.equal(decided[0].review_decided_by_person_id!==staffPersonId,true,
    "Original closing Staff must never review their own closing")
  assert.equal(decided[0].state,"appealed")
  assert.equal(new Date(decided[0].deadline_started_at).toISOString(),deadlineAt,
    "Independent review cannot reset the source-backed 30-day deadline")
  const decisionEvidence=await q(
    "select e.new_values,e.role_context,x.id as outbox_id "+
    "from da_audit_event e join da_audit_outbox x "+
    "on x.source_audit_event_id=e.id and x.deleted_at is null "+
    "where e.id=$1 and e.deleted_at is null",[
      decided[0].review_decision_audit_event_id])
  assert.equal(decisionEvidence.length,1)
  assert.equal(decisionEvidence[0].role_context,"platform_staff")
  assert.equal(decisionEvidence[0].new_values.request_id,reviewRequestId)
  assert.equal(decisionEvidence[0].new_values.source_request_id,appealRequestId)
  assert.equal(decisionEvidence[0].new_values.decision,"rejected")
  assert.equal(decisionEvidence[0].new_values.reason_sha256,
    createHash("sha256").update(reviewReason).digest("hex"))
  assert.ok((await q("select count(*)::int n from da_notification_receipt "+
    "where audit_event_id=$1",[
      decided[0].review_decision_audit_event_id]))[0].n>=1,
    "The independent reasoned decision must have a durable Owner notice")
  const afterDecision=await read(staff,path)
  assert.equal(afterDecision.status,200)
  assert.equal(afterDecision.body.native_order_history_observed,true)
  assert.equal(afterDecision.body.terminal_preflight.appeal_window_elapsed,true)
  assert.equal(afterDecision.body.terminal_preflight.appeal_review_pending,false)
  assert.equal(afterDecision.body.terminal_preflight.appeal_accepted,false)
  assert.equal(afterDecision.body.terminal_preflight.financial_legal_clearance_verified,false)
  assert.equal(afterDecision.body.terminal_preflight.permanent_finalization_enabled,false)
  assert.equal(afterDecision.body.permanent_finalization_enabled,false)
  assert.equal((await read(foreign,path)).status,403)
  await assertStaffBlockers(staff,sellerId,
    "mali ve hukuki yükümlülüklerin temizlendiği doğrulanmadı",
    ["sonuçlanmamış itiraz veya üst inceleme mevcut",
      "itiraz kabul edildi; ayrıca kapatma uygulanamaz"])
  assert.equal(await foundation.storeOwnerPauseAcceptingOrders([sellerId]),false)
  const same=await write(staff,reviewPath,decision)
  assert.equal(same.status,200)
  assert.equal(same.body?.replayed,true,
    "Exact review replay is read-only")
  assert.equal((await write(staff,reviewPath,{...decision,
    request_id:"dasdr_"+randomBytes(16).toString("hex")})).status,409,
    "A new request cannot rewrite the first independent review decision")
  assert.deepEqual(await q("select id,status,name,handle from seller where id=$1",
    [sellerId]),sellerBefore)
  assert.deepEqual(await q(
    "select os.order_id,ogo.order_group_id from order_order_seller_seller os "+
    'join "order" o on o.id=os.order_id and o.deleted_at is null '+
    "join order_group_order ogo on ogo.order_id=os.order_id "+
    "and ogo.deleted_at is null where os.seller_id=$1 "+
    "and os.deleted_at is null order by os.order_id",[sellerId]),linkedOrders)
  assert.deepEqual(await q("select * from da_store_name_transfer where "+
    "source_seller_id=$1 or target_seller_id=$1 order by id",[sellerId]),
    transfersBefore)
  assert.deepEqual(await q('select count(*)::int n from "order"'),countOrdersBefore)
  for(const event of events){
    assert.equal((await q("select count(*)::int n from da_audit_event where id=$1",
      [event.id]))[0].n,1)
    assert.equal((await q("select count(*)::int n from da_audit_outbox "+
      "where source_audit_event_id=$1",[event.id]))[0].n,1)
  }
  process.stdout.write(
    "PASS B22 Chrome/HTTPS/PG16: independent Staff rejected first appeal "+
    "after canonical +31d on native Seller with real Order; HTTPS 200/403, "+
    "CSRF and conflicting review denied, exact replay, decision audit/outbox "+
    "and Owner notice retained; appeal pending false, finance/legal unknown "+
    "and finalizer false, original clock, Seller name and Orders unchanged\n")
}

/** Keep the huge existing B22 browser runner within the TS control-flow limit.
 * This one disposable Staff task grant is created for the already-strong,
 * independently signed-in reviewer Person and revoked even on failure.
 */
