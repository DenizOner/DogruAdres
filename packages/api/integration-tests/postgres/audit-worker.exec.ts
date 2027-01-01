/**
 * B22 Chrome-owned native audit relay acceptance. Runs after the Store UI
 * journey and validates business-event delivery/ACK on its task DB.
 * Long lease/crash/cron recovery is isolated in audit-worker-isolated.exec.ts.
 */
import assert from "node:assert/strict"
import {Client} from "@medusajs/framework/pg"
import {runAuditRelayBatch} from "../../src/jobs/dogruadres-audit-relay"
import {relayOneFoundationAudit} from "../../src/workflows/dogruadres-audit-relay/relay"
import {once} from "node:events"
import {setTimeout as delay} from "node:timers/promises"

export default async function({container}:any){
  const u=new URL(process.env.DATABASE_URL??"postgres://invalid/invalid")
  const isB22UiAuto=process.env.GITHUB_EVENT_NAME==="pull_request"&&process.env.B22_UI_AUTO_SCOPE==="b22-ui"
  const isB22UiDispatch=process.env.GITHUB_EVENT_NAME==="workflow_dispatch"&&process.env.B22_UI_DISPATCH_SCOPE==="b22-ui"
  const isB22AuditAuto=process.env.GITHUB_EVENT_NAME==="pull_request"&&process.env.B22_AUDIT_AUTO_SCOPE==="b22-audit"
  const isB22AuditDispatch=process.env.GITHUB_EVENT_NAME==="workflow_dispatch"&&process.env.B22_AUDIT_DISPATCH_SCOPE==="b22-audit"
  const isAllowedScope=
    ((isB22UiAuto||isB22UiDispatch)&&process.env.PG_MFA_TEST_SCOPE==="b22-ui")||
    ((isB22AuditAuto||isB22AuditDispatch)&&process.env.PG_MFA_TEST_SCOPE==="b22-audit")
  assert.ok(process.env.GITHUB_ACTIONS==="true"&&process.env.CI==="true"&&isAllowedScope&&
    process.env.PG_MFA_TEST_SENTINEL==="mfa-pg16-disposable-ci-v1"&&
    process.env.PG_MFA_NATIVE_TEST_DATABASE===u.pathname.slice(1)&&
    (process.env.PG_MFA_TEST_SCOPE!=="b22-ui"||process.env.DOGRUADRES_B22_PG_LOCK_TEST==="true")&&
    process.env.DOGRUADRES_IDENTITY_ENABLED==="true"&&
    u.protocol==="postgres:"&&u.hostname==="127.0.0.1"&&
    u.port==="5432"&&u.username==="mfa_test"&&
    u.password==="ci-disposable-only-not-a-real-secret"&&
    /^\/mfa_cli_ci_[0-9a-f]{16}$/.test(u.pathname),
    "REFUSED: native audit worker test requires exact disposable B22 CI database")
  const pg=new Client({connectionString:u.toString()})
  await pg.connect()
  const q=async(sql:string,args:unknown[]=[]) => (await pg.query(sql,args)).rows

  type AuditDeliveryRef = { id: string; outbox_id: string }
  type OutboxDeliveryState = {
    id: string
    source_audit_event_id: string
    status: string
    created_at: Date | string
    delivered_at: Date | string | null
    next_attempt_at: Date | string | null
    attempt_count: number
    lease_token: string | null
    lease_expires_at: Date | string | null
  }

  /**
   * The native Medusa relay scheduler is live during the long Chrome journey.
   * It can validly deliver these event groups before this script reaches its
   * manual relay step. Accept PENDING and DELIVERED as intermediate states,
   * but require the same final contract: durable ACK and one Index row.
   *
   * A live lease is never stolen. The production claim policy permits reclaim
   * only after lease_expires_at; this helper uses the same predicate and gives
   * the 60-second lease a bounded expiry window. Retry backoff is never cleared.
   */
  const ensureNativeAuditEventsDelivered = async (
    events: AuditDeliveryRef[],
    label: string,
  ): Promise<OutboxDeliveryState[]> => {
    assert.ok(events.length > 0, "BLOCKED: " + label + " has no canonical audit sources")
    const outboxIds = events.map(event => event.outbox_id)
    const eventIds = events.map(event => event.id)
    assert.equal(new Set(outboxIds).size, outboxIds.length, "Duplicate outbox identity in " + label)
    assert.equal(new Set(eventIds).size, eventIds.length, "Duplicate audit source identity in " + label)

    const readStates = async (): Promise<OutboxDeliveryState[]> => q(
      "select id,source_audit_event_id,status,created_at,delivered_at,next_attempt_at," +
      " attempt_count,lease_token,lease_expires_at from da_audit_outbox where id=any($1::text[])",
      [outboxIds],
    )
    const asMillis = (value: Date | string | null): number | null =>
      value === null ? null : value instanceof Date ? value.getTime() : new Date(value).getTime()
    const asIso = (value: Date | string | null): string =>
      value === null ? "none" : value instanceof Date ? value.toISOString() : new Date(value).toISOString()

    const startedAt = Date.now()
    const ordinaryDeadline = startedAt + 25000
    // The production lease is 60 seconds. A fresh, legitimate worker claim
    // may therefore need one lease window plus a short reconciliation margin.
    const hardDeadline = startedAt + 90000
    let manualRuns = 0
    while (true) {
      const states = await readStates()
      assert.equal(states.length, events.length,
        "BLOCKED: " + label + " must retain every canonical outbox row")
      const byOutbox = new Map(states.map(row => [row.id, row]))
      for (const event of events) {
        const row = byOutbox.get(event.outbox_id)
        assert.ok(row, "BLOCKED: " + label + " outbox row disappeared")
        assert.equal(row.source_audit_event_id, event.id,
          "Audit source/outbox identity changed in " + label)
        assert.ok(["pending", "delivered"].includes(row.status),
          "BLOCKED: " + label + " entered unexpected outbox state " + row.status)
        if (row.status === "delivered") {
          assert.ok(row.delivered_at, "Delivered " + label + " row must have durable ACK time")
          assert.equal(row.lease_token, null, "Delivered " + label + " row must release its lease")
          assert.ok(Number(row.attempt_count) >= 1,
            "Delivered " + label + " row must have at least one real claim")
        }
      }

      const pending = states.filter(row => row.status === "pending")
      if (pending.length === 0) break

      const now = Date.now()
      const futureRetry = pending.filter(row => {
        const retryAt = asMillis(row.next_attempt_at)
        return retryAt !== null && retryAt > now
      })
      assert.equal(futureRetry.length, 0,
        "BLOCKED: " + label + " contains a deferred retry whose production backoff has not elapsed")

      // Match claimAuditDelivery exactly: lease_expires_at NULL or expired
      // is reclaimable, regardless of whether an expired lease token remains.
      // A lease that is still live stays owned by its existing worker.
      const claimable = pending.filter(row => {
        const leaseExpiry = asMillis(row.lease_expires_at)
        return leaseExpiry === null || leaseExpiry <= now
      })
      const liveLeases = pending.filter(row => {
        const leaseExpiry = asMillis(row.lease_expires_at)
        return leaseExpiry !== null && leaseExpiry > now
      })

      if (claimable.length > 0) {
        const ids = claimable.map(row => row.id)
        const scheduled = await q(
          "with candidate as (" +
          " select id from da_audit_outbox where id=any($1::text[]) and status='pending'" +
          " and (lease_expires_at is null or lease_expires_at<=clock_timestamp())" +
          " and (next_attempt_at is null or next_attempt_at<=clock_timestamp())" +
          " order by id for update skip locked" +
          ") update da_audit_outbox o set created_at=" +
          "(select min(created_at) from da_audit_outbox)-interval '10 days'" +
          " +(array_position($1::text[],o.id)-1)*interval '1 second'" +
          " from candidate c where o.id=c.id returning o.id",
          [ids],
        )
        // A scheduled worker can win between our read and UPDATE. Re-read
        // authoritative state instead of requiring the test to own the race.
        if (scheduled.length > 0) {
          manualRuns += 1
          const batch = await runAuditRelayBatch(container, scheduled.length)
          if (manualRuns >= 4 && batch.delivered === 0 &&
              ["source_unavailable", "quarantined", "deferred"].includes(batch.lastOutcome)) {
            throw new Error(
              "BLOCKED: " + label + " relay made no progress; outcome=" + batch.lastOutcome,
            )
          }
        }
      }

      const latestLeaseExpiry = liveLeases.reduce((latest, row) => {
        const expiry = asMillis(row.lease_expires_at) ?? 0
        return Math.max(latest, expiry)
      }, 0)
      const deadline = Math.min(
        hardDeadline,
        Math.max(ordinaryDeadline, latestLeaseExpiry + 10000),
      )
      if (Date.now() >= deadline) {
        const latest = await readStates()
        throw new Error(
          "BLOCKED: " + label + " did not reach durable delivery before the lease deadline; " +
          latest.map(row =>
            row.id + ":" + row.status + ":attempt=" + row.attempt_count +
            ":lease=" + (row.lease_token ? "active" : "none") +
            ":lease_expires_at=" + asIso(row.lease_expires_at) +
            ":next=" + asIso(row.next_attempt_at),
          ).join(", "),
        )
      }
      await delay(250)
    }

    const finalStates = await readStates()
    assert.equal(finalStates.length, events.length)
    for (const row of finalStates) {
      assert.equal(row.status, "delivered", "Native audit relay must durably ACK " + label)
      assert.ok(row.delivered_at)
      assert.equal(row.lease_token, null)
      assert.ok(Number(row.attempt_count) >= 1)
    }

    // Validate canonical source-to-Index cardinality independently of each
    // scenario's envelope, privacy, resource and tenant-scope assertions.
    const indexed = await q(
      "select source_event_id,count(*)::int as n from da_audit_index_entry" +
      " where source_event_id=any($1::text[]) group by source_event_id",
      [eventIds],
    ) as Array<{ source_event_id: string; n: number }>
    assert.equal(indexed.length, events.length,
      "Every " + label + " source must have exactly one Index projection")
    const counts = new Map(indexed.map(row => [row.source_event_id, Number(row.n)]))
    for (const eventId of eventIds) {
      assert.equal(counts.get(eventId), 1,
        "Native Index must contain exactly one projection for " + label + " source " + eventId)
    }
    return finalStates
  }

  try{
    if(process.env.B22_AUDIT_RECOVERY_CHILD==='claim-crash'){
      const target=process.env.B22_AUDIT_RECOVERY_TARGET
      assert.ok(typeof target==='string'&&/^daaob_[A-Za-z0-9_-]+$/.test(target))
      const svc=container.resolve('dogruadresAccess') as any
      const claim=await svc.claimFoundationAuditOutbox()
      if(claim?.id!==target)
        throw Error('B22 crash child claimed an unexpected row; targetMatched=false; claimPresent='+String(Boolean(claim)))
      const [persisted]=await q('select status,attempt_count,lease_token from da_audit_outbox where id=$1',[target])
      if(persisted?.status!=='pending'||persisted?.attempt_count!==2||
         persisted?.lease_token!==claim.leaseToken)
        throw Error('B22 crash child did not persist the expected lease; status='+String(persisted?.status)+
          '; attempt='+String(persisted?.attempt_count)+'; leasePresent='+String(Boolean(persisted?.lease_token)))
      await pg.end()
      console.log('PASS B22 crash child: correct row claimed, attempt=2, PostgreSQL lease persisted; sending SIGKILL')
      // Flush prior stdout writes before SIGKILL so the proof line survives
      // the deliberate process termination used by this recovery fixture.
      await new Promise<void>(resolve=>process.stdout.write('',()=>resolve()))
      process.kill(process.pid,'SIGKILL')
      throw Error('Dedicated worker crash did not terminate')
    }
    const staffEvents=await q(
      "select e.id,e.organization_id,e.action,e.resource,o.id as outbox_id"+
      " from da_audit_event e join da_audit_outbox o on o.source_audit_event_id=e.id"+
      " join da_organization org on org.id=e.organization_id"+
      " where org.name like 'B22 Staff provision %' and e.role_context='platform_staff'"+
      " and e.action in ('organization.provisioned','organization.owner_assigned')"+
      " order by e.action")
    assert.deepEqual(staffEvents.map(e=>e.action),
      ["organization.owner_assigned","organization.provisioned"])
    const staffOrgId=staffEvents[0].organization_id
    assert.ok(staffEvents.every(e=>e.organization_id===staffOrgId))
    // Real Medusa Access/Index job: the two Staff HTTP audit events are
    // the only queue items reprioritized within this disposable database.
    const originals=await q("select id,created_at,status from da_audit_outbox where source_audit_event_id=any($1::text[])",
      [staffEvents.map(e=>e.id)])
    assert.equal(originals.length,2)
    // The live Medusa scheduler may already have delivered these records.
    // Both PENDING and DELIVERED are valid; durable Index/ACK is not optional.
    await ensureNativeAuditEventsDelivered(staffEvents,"Staff provisioning")
    const crashedId=staffEvents[0].outbox_id
    try{
      for(const e of staffEvents){
        const rows=await q("select o.status,o.delivered_at,o.lease_token,o.attempt_count,"+
          " i.source_module,i.organization_id,i.action,i.resource,i.envelope"+
          " from da_audit_outbox o join da_audit_index_entry i on i.source_event_id=o.source_audit_event_id"+
          " where o.id=$1",[e.outbox_id])
        assert.equal(rows.length,1)
        const row=rows[0]
        assert.equal(row.status,"delivered")
        assert.ok(row.delivered_at)
        assert.equal(row.lease_token,null)
        assert.equal(row.source_module,"dogruadres-access")
        assert.equal(row.organization_id,staffOrgId)
        assert.equal(row.action,e.action)
        assert.equal(row.resource,e.resource)
        const envelope=typeof row.envelope==="string"?JSON.parse(row.envelope):row.envelope
        assert.equal(envelope.actor.role_context,"platform_staff")
        assert.equal((await q("select count(*)::int n from da_audit_index_entry where source_event_id=$1",[e.id]))[0].n,1)
      }
      const staffAttemptsBeforeReplay=Number((await q(
        "select attempt_count from da_audit_outbox where id=$1",[crashedId]))[0].attempt_count)
      // Simulate a lost ACK after Index committed. Reconciliation must find
      // the existing Index row, ACK it and increment only the delivery attempt.
      assert.equal((await q("update da_audit_outbox set status='pending',delivered_at=null"+
        " where id=$1 and status='delivered' and lease_token is null returning id",[crashedId])).length,1)
      await ensureNativeAuditEventsDelivered([staffEvents[0]],"Staff lost-ACK replay")
      assert.equal(Number((await q("select attempt_count from da_audit_outbox where id=$1",[crashedId]))[0].attempt_count),
        staffAttemptsBeforeReplay+1)
      assert.equal((await q("select count(*)::int n from da_audit_index_entry where source_event_id=$1",[staffEvents[0].id]))[0].n,1)
      assert.equal((await q("select count(*)::int n from da_audit_event where id=any($1::text[])",[staffEvents.map(e=>e.id)]))[0].n,2)
      process.stdout.write("PASS B22 audit worker: real Medusa Access/Index job delivered canonical Staff events, ACK and single Index entry on lost-ACK replay; crash recovery NOT TESTED\n")

      // Reuse the installed Access/Index worker against the exact Owner
      // pause/resume sources created by the real Chrome/HTTPS journey above.
      // This is genuine same-disposable-DB outbox -> Index -> durable ACK.
      const ownerPauseEvents=await q(
        "select e.id,e.organization_id,e.target_id,e.role_context,e.action,e.resource,"+
        " e.new_values->>'request_id' as request_id,o.id as outbox_id,"+
        " o.created_at,o.status from da_audit_event e"+
        " join da_audit_outbox o on o.source_audit_event_id=e.id"+
        " where e.module='dogruadres-access' and e.resource='store-owner-pause'"+
        " and e.role_context='owner'"+
        " and e.action in ('organization.store_owner_paused','organization.store_owner_resumed')"+
        " order by e.occurred_at,e.id")
      assert.equal(ownerPauseEvents.length,4,
        "Real Chrome pause/resume + concurrent pause/resume must create four valid sources")
      assert.deepEqual(ownerPauseEvents.map(e=>e.action).sort(),
        ["organization.store_owner_paused","organization.store_owner_paused",
         "organization.store_owner_resumed","organization.store_owner_resumed"].sort())
      assert.equal(new Set(ownerPauseEvents.map(e=>e.target_id)).size,1)
      assert.ok(ownerPauseEvents.every(e=>e.organization_id===ownerPauseEvents[0].organization_id))
      try{
        await ensureNativeAuditEventsDelivered(ownerPauseEvents,"Owner pause/resume")
        for(const e of ownerPauseEvents){
          const [indexed]=await q(
            "select o.status,o.delivered_at,o.lease_token,o.attempt_count,"+
            " i.source_event_id,i.organization_id,i.target_id,i.action,i.resource,i.envelope"+
            " from da_audit_outbox o join da_audit_index_entry i"+
            " on i.source_event_id=o.source_audit_event_id where o.id=$1",[e.outbox_id])
          assert.ok(indexed&&indexed.delivered_at&&indexed.lease_token===null)
          assert.equal(indexed.status,"delivered")
          assert.ok(Number(indexed.attempt_count)>=1)
          assert.equal(indexed.source_event_id,e.id)
          assert.equal(indexed.organization_id,e.organization_id)
          assert.equal(indexed.target_id,e.target_id)
          assert.equal(indexed.action,e.action)
          assert.equal(indexed.resource,"store-owner-pause")
          const envelope=typeof indexed.envelope==="string"?
            JSON.parse(indexed.envelope):indexed.envelope
          assert.equal(envelope.actor.role_context,"owner")
          assert.equal(envelope.source_event_id,e.id)
          assert.equal(envelope.source_module,"dogruadres-access")
          assert.deepEqual(Object.keys(envelope).sort(),
            ["action","actor","occurred_at","organization_id","resource",
              "source_event_id","source_module","target_id","version"])
          assert.ok(!JSON.stringify(envelope).includes(e.request_id),
            "Owner pause request token never reaches the indexed envelope")
          assert.equal((await q(
            "select count(*)::int n from da_audit_index_entry where source_event_id=$1",
            [e.id]))[0].n,1)
        }
        const replayed=ownerPauseEvents[0]
        const pauseAttemptsBeforeReplay=Number((await q(
          "select attempt_count from da_audit_outbox where id=$1",[replayed.outbox_id]))[0].attempt_count)
        assert.equal((await q(
          "update da_audit_outbox set status='pending',delivered_at=null"+
          " where id=$1 and status='delivered' and lease_token is null returning id",
          [replayed.outbox_id])).length,1)
        await ensureNativeAuditEventsDelivered([replayed],"Owner pause/resume lost-ACK replay")
        assert.equal(Number((await q("select attempt_count from da_audit_outbox where id=$1",
          [replayed.outbox_id]))[0].attempt_count),pauseAttemptsBeforeReplay+1,
          "Reconciliation must ACK the existing Index record, not insert another")
        assert.equal((await q(
          "select count(*)::int n from da_audit_index_entry where source_event_id=$1",
          [replayed.id]))[0].n,1)
        process.stdout.write("PASS B22 real audit relay: Owner temporary pause/resume events delivered to Index with redacted envelopes, durable ACKs and single row on retry\n")
      }finally{
        for(const event of ownerPauseEvents)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [event.outbox_id,event.created_at])
      }
      // The real Owner 30-day closing and withdrawal also produce canonical
      // Foundation records. Verify delivery to the existing Index rather
      // than treating in-transaction outbox creation as successful delivery.
      const ownerClosingEvents=await q(
        "select e.id,e.organization_id,e.target_id,e.action,e.resource,"+
        " e.new_values->>'request_id' as request_id,"+
        " e.new_values->>'due_at' as due_at,"+
        " o.id as outbox_id,o.created_at,o.status"+
        " from da_audit_event e join da_audit_outbox o on o.source_audit_event_id=e.id"+
        " where e.module='dogruadres-access' and e.resource='store-owner-closing'"+
        " and e.new_values->>'fixture_source' is null"+
        " and e.role_context='owner' and e.action in"+
        " ('organization.store_owner_closing_started','organization.store_owner_closing_withdrawn')"+
        " order by e.occurred_at,e.id")
      assert.equal(ownerClosingEvents.length,6,
        "Three real closing start/withdraw pairs including late Owner enrollment")
      assert.deepEqual(ownerClosingEvents.map(e=>e.action).sort(),
        ["organization.store_owner_closing_started",
         "organization.store_owner_closing_started",
         "organization.store_owner_closing_started",
         "organization.store_owner_closing_withdrawn",
         "organization.store_owner_closing_withdrawn",
         "organization.store_owner_closing_withdrawn"].sort())
      assert.equal(new Set(ownerClosingEvents.map(e=>e.target_id)).size,1)
      assert.equal(new Set(ownerClosingEvents.map(e=>e.organization_id)).size,1)
      assert.ok(ownerClosingEvents.every(e=>/^dasc_[a-f0-9]{32}$/.test(e.request_id)))
      try{
        await ensureNativeAuditEventsDelivered(ownerClosingEvents,"Owner closing/withdrawal")
        for(const event of ownerClosingEvents){
          const rows=await q(
            "select o.status,o.delivered_at,o.attempt_count,o.lease_token,"+
            " i.source_module,i.source_event_id,i.organization_id,i.target_id,"+
            " i.action,i.resource,i.envelope"+
            " from da_audit_outbox o join da_audit_index_entry i"+
            " on i.source_event_id=o.source_audit_event_id"+
            " where o.id=$1",[event.outbox_id])
          assert.equal(rows.length,1)
          const indexed=rows[0]
          assert.equal(indexed.status,"delivered")
          assert.ok(indexed.delivered_at)
          assert.ok(Number(indexed.attempt_count)>=1)
          assert.equal(indexed.lease_token,null)
          assert.equal(indexed.source_module,"dogruadres-access")
          assert.equal(indexed.source_event_id,event.id)
          assert.equal(indexed.organization_id,event.organization_id)
          assert.equal(indexed.target_id,event.target_id)
          assert.equal(indexed.action,event.action)
          assert.equal(indexed.resource,"store-owner-closing")
          const envelope=typeof indexed.envelope==="string"?
            JSON.parse(indexed.envelope):indexed.envelope
          assert.equal(envelope.actor.role_context,"owner")
          assert.deepEqual(Object.keys(envelope).sort(),
            ["action","actor","occurred_at","organization_id","resource",
             "source_event_id","source_module","target_id","version"])
          assert.ok(!JSON.stringify(envelope).includes(event.request_id))
          assert.ok(!JSON.stringify(envelope).includes(event.due_at),
            "Private countdown and request keys must not reach derived Index")
          assert.equal(Number((await q(
            "select count(*)::int n from da_audit_index_entry where source_event_id=$1",
            [event.id]))[0].n),1)
        }
        const replayed=ownerClosingEvents[0]
        const closingAttemptsBeforeReplay=Number((await q(
          "select attempt_count from da_audit_outbox where id=$1",[replayed.outbox_id]))[0].attempt_count)
        assert.equal((await q(
          "update da_audit_outbox set status='pending',delivered_at=null"+
          " where id=$1 and status='delivered' and lease_token is null returning id",
          [replayed.outbox_id])).length,1)
        await ensureNativeAuditEventsDelivered([replayed],"Owner closing lost-ACK replay")
        assert.equal(Number((await q(
          "select attempt_count from da_audit_outbox where id=$1",[replayed.outbox_id]))[0].attempt_count),
          closingAttemptsBeforeReplay+1)
        assert.equal(Number((await q(
          "select count(*)::int n from da_audit_index_entry where source_event_id=$1",
          [replayed.id]))[0].n),1,
          "Lost ACK retry must never create a second Index record")
        process.stdout.write("PASS B22 real audit relay: Owner 30-day closing/withdrawal delivered to Index, private countdown redacted, durable ACK and lost-ACK retry deduplicated\n")
      }finally{
        for(const event of ownerClosingEvents)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [event.outbox_id,event.created_at])
      }
      // Real Owner-created follow/unfollow events must reach Index as well.
      // Exercise the installed Access/Index relay on the same disposable DB.
      const followEvents=await q(
        "select e.id,e.organization_id,e.target_id,e.action,e.resource,"+
        " o.id as outbox_id,o.created_at,o.status"+
        " from da_audit_event e join da_audit_outbox o on o.source_audit_event_id=e.id"+
        " where e.module='dogruadres-access' and e.resource='buyer-store-follow'"+
        " and e.role_context='owner' and e.action in"+
        " ('organization.store_followed','organization.store_unfollowed')"+
        " order by e.occurred_at,e.id")
      const followed=followEvents.find(e=>e.action==='organization.store_followed')
      const unfollowed=followEvents.find(e=>
        e.action==='organization.store_unfollowed'&&
        e.organization_id===followed?.organization_id&&
        e.target_id===followed?.target_id)
      assert.ok(followed&&unfollowed,"Real B22 Buyer×Store follow/unfollow source pair required")
      const pair=[followed,unfollowed]
      const outboxOriginal=await q("select id,created_at from da_audit_outbox where id=any($1::text[])",
        [pair.map(x=>x.outbox_id)])
      assert.equal(outboxOriginal.length,2)
      try{
        await ensureNativeAuditEventsDelivered(pair,"Store follow/unfollow")
        for(const event of pair){
          const rows=await q(
            "select o.status,i.source_event_id,i.organization_id,i.target_id,"+
            " i.action,i.resource,i.envelope from da_audit_outbox o"+
            " join da_audit_index_entry i on i.source_event_id=o.source_audit_event_id"+
            " where o.id=$1",[event.outbox_id])
          assert.equal(rows.length,1)
          assert.equal(rows[0].status,'delivered')
          assert.equal(rows[0].source_event_id,event.id)
          assert.equal(rows[0].organization_id,event.organization_id)
          assert.equal(rows[0].target_id,event.target_id)
          assert.equal(rows[0].action,event.action)
          assert.equal(rows[0].resource,'buyer-store-follow')
          const envelope=typeof rows[0].envelope==='string'?
            JSON.parse(rows[0].envelope):rows[0].envelope
          assert.equal(envelope.actor.role_context,'owner')
          assert.deepEqual(Object.keys(envelope).sort(),
            ['action','actor','occurred_at','organization_id','resource',
             'source_event_id','source_module','target_id','version'])
        }
        process.stdout.write("PASS B22 real audit relay: native Owner Store follow/unfollow delivered by Medusa worker to Buyer-only Audit Index, two matching envelopes and durable ACKs\n")
      }finally{
        for(const original of outboxOriginal)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [original.id,original.created_at])
      }
      // The real B22 Chrome Staff POSTs persist company-policy changes in
      // canonical Access audit/outbox. Exercise the EXISTING native Medusa
      // Access -> Index relay on User and Customer events (no synthetic producer).
      const policyReasons=[
        "B22 synthetic company application pause",
        "B22 synthetic company application reopen",
        "B22 primary Customer Staff policy pause",
        "B22 primary Customer Staff policy reopen",
      ]
      const policyEvents=await q(
        "select e.id,e.organization_id,e.target_id,e.action,e.resource,e.actor_type,e.actor_id,"+
        " o.id as outbox_id,o.created_at,o.status"+
        " from da_audit_event e join da_audit_outbox o on o.source_audit_event_id=e.id"+
        " where e.module='dogruadres-access' and e.role_context='platform_staff'"+
        " and e.resource='organization' and e.target_id=e.organization_id"+
        " and e.action in ('organization.store_application_right_disabled',"+
        " 'organization.store_application_right_enabled')"+
        " and e.new_values->>'reason'=any($1::text[])"+
        " order by e.action,e.actor_type",[policyReasons])
      assert.deepEqual(policyEvents.map(e=>e.action+"/"+e.actor_type),[
        "organization.store_application_right_disabled/customer",
        "organization.store_application_right_disabled/user",
        "organization.store_application_right_enabled/customer",
        "organization.store_application_right_enabled/user",
      ],"Both User and linked Customer Staff policy pairs must be pending")
      const policyOrg=policyEvents[0].organization_id
      assert.ok(policyEvents.every(e=>e.organization_id===policyOrg &&
        e.target_id===policyOrg && e.resource==="organization"))
      const policyOriginal=policyEvents.map(e=>({
        id:e.outbox_id,created_at:e.created_at,
      }))
      try{
        await ensureNativeAuditEventsDelivered(policyEvents,"Company policy disable/reopen")
        for(const event of policyEvents){
          const rows=await q(
            "select o.status,o.delivered_at,o.lease_token,"+
            " i.organization_id,i.source_event_id,i.action,i.resource,i.target_id,i.envelope"+
            " from da_audit_outbox o join da_audit_index_entry i"+
            " on i.source_event_id=o.source_audit_event_id"+
            " where o.id=$1",[event.outbox_id])
          assert.equal(rows.length,1,"Canonical policy outbox must join one Index record")
          const row=rows[0]
          assert.equal(row.status,"delivered")
          assert.ok(row.delivered_at)
          assert.equal(row.lease_token,null)
          assert.equal(row.organization_id,policyOrg)
          assert.equal(row.source_event_id,event.id)
          assert.equal(row.action,event.action)
          assert.equal(row.resource,"organization")
          assert.equal(row.target_id,policyOrg)
          const envelope=typeof row.envelope==="string"?JSON.parse(row.envelope):row.envelope
          assert.equal(envelope.actor.role_context,"platform_staff")
          assert.equal(envelope.actor.type,event.actor_type)
          assert.deepEqual(Object.keys(envelope).sort(),[
            "action","actor","occurred_at","organization_id","resource",
            "source_event_id","source_module","target_id","version"])
          for(const reason of policyReasons)
            assert.equal(JSON.stringify(envelope).includes(reason),false)
          assert.equal(JSON.stringify(envelope).includes("staff_grant_id"),false)
          assert.equal(JSON.stringify(envelope).includes("reason"),false)
        }
        // This is the Index-backed path behind the Owner-authorized HTTP
        // timeline. The separate HTTP privacy test already checks denied roles.
        const auditIndex=container.resolve("dogruadresAuditIndex") as any
        // The Chrome journey writes well over one page of newer audit events.
        // readOrganizationTimeline returns at most limit+1 rows; inspect
        // successive keyset pages rather than incorrectly assuming every
        // source event is among the latest 100 rows.
        const expectedPolicyEventIds=new Set(policyEvents.map(event=>event.id))
        const indexedPolicyEvents=new Map<string,any>()
        let boundary:{occurred_at:string;id:string}|undefined
        const visitedBoundaries=new Set<string>()
        // Explicitly prove that at least one expected source event is older
        // than page one. This prevents a future fixture change from making
        // the regression silently stop exercising keyset pagination.
        let page=await auditIndex.readOrganizationTimeline(policyOrg,100)
        assert.ok(Array.isArray(page),"Scoped Audit Index timeline must return an array")
        assert.equal(page.length,101,
          "B22 must create more than 100 scoped Audit Index entries to exercise pagination")
        const firstPageIds=new Set(page.slice(0,100).map((row:any)=>row.source_event_id))
        assert.ok(policyEvents.some(event=>!firstPageIds.has(event.id)),
          "At least one canonical company-policy event must require a continuation page")
        for(let pageNumber=0;pageNumber<100;pageNumber++){
          assert.ok(page.length<=101,"Audit Index keyset read must respect limit+1")
          const visible=page.slice(0,100)
          for(const row of visible){
            if(expectedPolicyEventIds.has(row.source_event_id))
              indexedPolicyEvents.set(row.source_event_id,row)
          }
          if(indexedPolicyEvents.size===expectedPolicyEventIds.size)break
          // One extra row proves another page exists. Advance from the final
          // visible row, matching the service's (occurred_at DESC, id DESC)
          // compound keyset predicate exactly.
          if(page.length<=100)break
          const last=visible[visible.length-1]
          assert.ok(last,"A non-final Audit Index page must have a visible row")
          const nextBoundary={
            occurred_at:new Date(last.occurred_at).toISOString(),
            id:last.id,
          }
          const boundaryKey=nextBoundary.occurred_at+"|"+nextBoundary.id
          assert.equal(visitedBoundaries.has(boundaryKey),false,
            "Audit Index pagination boundary must advance on every page")
          visitedBoundaries.add(boundaryKey)
          boundary=nextBoundary
          page=await auditIndex.readOrganizationTimeline(policyOrg,100,boundary)
          assert.ok(Array.isArray(page),"Scoped Audit Index continuation must return an array")
        }
        for(const event of policyEvents){
          const indexed=indexedPolicyEvents.get(event.id)
          assert.ok(indexed,
            "Company policy event must appear in the complete scoped Audit Index timeline")
          // The timeline is already SQL-filtered by policyOrg. Its DTO omits
          // organization_id; do not expose private fields just for this test.
          assert.equal(indexed.target_id,policyOrg)
          assert.equal(indexed.action,event.action)
        }
        process.stdout.write("PASS B22 real audit relay: platform company policy disable/reopen delivered by native Medusa Access/Index, redacted envelopes, durable ACKs and scoped timeline\n")
        process.stdout.write("PASS B22 real audit relay: primary native Customer Staff HTTPS policy events delivered with Customer actor, redacted durable ACKs and scoped Owner timeline\n")
      }finally{
        for(const row of policyOriginal)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [row.id,row.created_at])
      }
      // Deliver two genuine Owner draft events created by the Chrome journey
      // on this same disposable PostgreSQL database. The existing native
      // Medusa Access->Index relay and canonical outbox/ACK are reused.
      const draftEvents=await q(
        "select e.id,e.organization_id,e.target_id,e.action,e.resource,e.actor_type,"+
        " o.id as outbox_id,o.created_at,o.status,d.name as draft_name,d.email as draft_email"+
        " from da_audit_event e join da_audit_outbox o on o.source_audit_event_id=e.id"+
        " join da_store_application_draft d on d.id=e.target_id and d.organization_id=e.organization_id"+
        " where e.module='dogruadres-access' and e.role_context='owner'"+
        " and e.action='organization.store_application_draft_saved'"+
        " and e.resource='store-application-draft'"+
        " and (d.name like 'B22 late reply %' or d.name like 'B22 corrupt reply %')"+
        " order by e.target_id,e.occurred_at,e.id")
      const draftByTarget=new Map<string,any>()
      for(const event of draftEvents)
        if(!draftByTarget.has(event.target_id))draftByTarget.set(event.target_id,event)
      const draftPair=[...draftByTarget.values()]
      assert.equal(draftPair.length,2,
        "Real browser must persist two distinct draft targets and canonical pending audit events")
      assert.equal(draftPair[0].organization_id,draftPair[1].organization_id)
      assert.notEqual(draftPair[0].target_id,draftPair[1].target_id)
      const draftOriginal=draftPair.map(e=>({id:e.outbox_id,created_at:e.created_at}))
      try{
        await ensureNativeAuditEventsDelivered(draftPair,"Owner Store draft")
        for(const event of draftPair){
          const rows=await q(
            "select o.status,o.delivered_at,o.lease_token,o.attempt_count,"+
            " i.source_event_id,i.source_module,i.organization_id,i.target_id,"+
            " i.action,i.resource,i.envelope"+
            " from da_audit_outbox o join da_audit_index_entry i"+
            " on i.source_event_id=o.source_audit_event_id"+
            " where o.id=$1",[event.outbox_id])
          assert.equal(rows.length,1,"One native Index record per real draft audit source")
          const row=rows[0]
          assert.equal(row.status,'delivered')
          assert.ok(row.delivered_at,"Native worker ACK must be persisted")
          assert.equal(row.lease_token,null)
          assert.ok(Number(row.attempt_count)>=1)
          assert.equal(row.source_event_id,event.id)
          assert.equal(row.source_module,'dogruadres-access')
          assert.equal(row.organization_id,event.organization_id)
          assert.equal(row.target_id,event.target_id)
          assert.equal(row.action,'organization.store_application_draft_saved')
          assert.equal(row.resource,'store-application-draft')
          const envelope=typeof row.envelope==='string'?JSON.parse(row.envelope):row.envelope
          assert.equal(envelope.actor.role_context,'owner')
          assert.equal(envelope.actor.type,event.actor_type)
          assert.deepEqual(Object.keys(envelope).sort(),[
            'action','actor','occurred_at','organization_id','resource',
            'source_event_id','source_module','target_id','version'])
          assert.deepEqual(Object.keys(envelope.actor).sort(),[
            'id','person_id','role_context','type'])
          assert.equal(envelope.source_event_id,event.id)
          assert.equal(envelope.target_id,event.target_id)
          assert.equal(JSON.stringify(envelope).includes(event.draft_name),false)
          assert.equal(JSON.stringify(envelope).includes(event.draft_email),false)
          assert.equal((await q(
            "select count(*)::int n from da_audit_index_entry where source_event_id=$1",
            [event.id]))[0].n,1)
        }
        process.stdout.write("PASS B22 real audit relay: two Owner Store draft sources delivered by native Medusa worker; redacted per-Organization envelopes, single Index rows and durable ACKs\n")
      }finally{
        for(const original of draftOriginal)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [original.id,original.created_at])
      }
      // Deliver the real Owner grant, real Member draft save, and Owner
      // revocation from the same Chrome/HTTPS/PG16 task database. Native
      // relay must accept Member draft role but never private draft fields.
      const [memberDraft]=await q(`select id,organization_id,created_by_person_id,
        name,email from da_store_application_draft
        where name like 'B22 delegate %'`)
      assert.ok(memberDraft&&/^dasdraft_[0-9a-f]{32}$/.test(memberDraft.id),
        "The real Member draft must exist before audit indexing")
      const delegatedEvents=await q(`select e.id,e.action,e.resource,e.role_context,
        e.organization_id,e.target_id,o.id as outbox_id,o.created_at
        from da_audit_event e join da_audit_outbox o
          on o.source_audit_event_id=e.id
        where e.module='dogruadres-access'
          and e.organization_id=$1
          and ((e.action='organization.store_application_draft_saved'
                  and e.target_id=$2 and e.role_context='member')
            or (e.action in ('organization.store_draft_permission_granted',
                             'organization.store_draft_permission_revoked')
                  and e.target_id=$3 and e.role_context='owner'))
          order by e.action,e.id`,
        [memberDraft.organization_id,memberDraft.id,memberDraft.created_by_person_id])
      assert.equal(delegatedEvents.length,3,
        "Owner grant, Member save and Owner revoke each create one native audit/outbox")
      assert.deepEqual(delegatedEvents.map(e=>e.action).sort(),[
        "organization.store_application_draft_saved",
        "organization.store_draft_permission_granted",
        "organization.store_draft_permission_revoked"])
      const delegatedOriginal=delegatedEvents.map(e=>({
        id:e.outbox_id,created_at:e.created_at}))
      try{
        await ensureNativeAuditEventsDelivered(delegatedEvents,"Member draft permission delegation")
        for(const event of delegatedEvents){
          const rows=await q(`select o.status,o.delivered_at,o.attempt_count,
            o.lease_token,i.source_event_id,i.organization_id,i.target_id,
            i.action,i.resource,i.envelope
            from da_audit_outbox o join da_audit_index_entry i
              on i.source_event_id=o.source_audit_event_id
            where o.id=$1`,[event.outbox_id])
          assert.equal(rows.length,1,"One durable Index event per delegated source")
          const row=rows[0]
          assert.equal(row.status,"delivered")
          assert.ok(row.delivered_at)
          assert.ok(Number(row.attempt_count)>=1)
          assert.equal(row.lease_token,null)
          assert.equal(row.source_event_id,event.id)
          assert.equal(row.organization_id,event.organization_id)
          assert.equal(row.target_id,event.target_id)
          assert.equal(row.action,event.action)
          assert.equal(row.resource,event.resource)
          const envelope=typeof row.envelope==="string"?JSON.parse(row.envelope):row.envelope
          assert.equal(envelope.actor.role_context,event.role_context)
          assert.equal(envelope.source_event_id,event.id)
          assert.equal(envelope.target_id,event.target_id)
          assert.equal(JSON.stringify(envelope).includes(memberDraft.name),false)
          assert.equal(JSON.stringify(envelope).includes(memberDraft.email),false)
          assert.equal((await q(`select count(*)::int n from da_audit_index_entry
            where source_event_id=$1`,[event.id]))[0].n,1)
        }
        process.stdout.write("PASS B22 real audit relay: Owner grant, Member private Store draft and Owner revocation delivered through native Medusa worker, redacted envelopes, one Index row/ACK each\n")
      }finally{
        for(const original of delegatedOriginal)
          await q("update da_audit_outbox set created_at=$2 where id=$1",
            [original.id,original.created_at])
      }
      // The genuine 60s lease / SIGKILL / native cron recovery suite runs
      // in the independent b22-audit PG16 job. Keep this Chrome-owned audit
      // relay suite limited to real business-event delivery/ACK assertions.
    }finally{
      for(const row of originals)
        await q("update da_audit_outbox set created_at=$2 where id=$1",[row.id,row.created_at])
    }
  }finally{
    await pg.end()
  }
}


// B22 real native recovery: genuine PG16 claims and installed Medusa cron,
// no mocked database writes, timestamp rewinds or replacement scheduler.
export async function realAuditRelayRecovery(
  container:any,q:(sql:string,args?:unknown[])=>Promise<any[]>
) {
  const {spawn,spawnSync}=await import('node:child_process')
  const {setTimeout:sleep}=await import('node:timers/promises')
  const source=container.resolve('dogruadresAccess') as any
  const index=container.resolve('dogruadresAuditIndex') as any
  const actions=['organization.membership_changed','organization.invitation_created',
    'organization.invitation_revoked','organization.invitation_accepted']
  const eligible=await q(`select o.id,o.created_at,o.next_attempt_at,o.source_audit_event_id
    from da_audit_outbox o join da_audit_event e on e.id=o.source_audit_event_id
    where o.status='pending' and o.deleted_at is null and o.attempt_count=0
      and o.lease_token is null and (o.next_attempt_at is null or o.next_attempt_at<=clock_timestamp())
      and e.deleted_at is null and e.role_context in ('owner','admin','member')
      and e.action=any($1::text[])
    order by o.created_at,o.id limit 100`,[actions])
  assert.ok(eligible.length>=3,'BLOCKED: three genuine pending supported events required')
  const originals=new Map<string,{id:string;created_at:Date;next_attempt_at:Date|null;attempt_count:number;last_error_code:string|null}>()
  const remember=async(row:any)=>{
    if(originals.has(row.id))return
    const [current]=await q(`select created_at,next_attempt_at,attempt_count,last_error_code from da_audit_outbox where id=$1`,[row.id])
    assert.ok(current,'BLOCKED: audit recovery row disappeared before it could be reserved')
    originals.set(row.id,{
      id:row.id,created_at:current.created_at,next_attempt_at:current.next_attempt_at??null,
      attempt_count:Number(current.attempt_count),last_error_code:current.last_error_code??null,
    })
  }
  // Place the third genuine source into a valid deferred-retry state during
  // the 60s lease proof. The DB constraint requires next_attempt_at to stay
  // null while attempt_count=0, so this reservation is represented as a
  // prior deferred attempt rather than an impossible never-attempted row.
  const crashReservation=eligible[2]
  await remember(crashReservation)
  const reserved=await q(`update da_audit_outbox
    set attempt_count=1, next_attempt_at=clock_timestamp()+interval '10 minutes',
        last_error_code='RECONCILIATION_DEFERRED'
    where id=$1 and status='pending' and attempt_count=0 and lease_token is null
    returning id`,[crashReservation.id])
  assert.equal(reserved.length,1,'BLOCKED: could not reserve a genuine pending event in a valid deferred-retry state')
  const prioritize=async(row:any)=>{
    await remember(row)
    const updated=await q(`update da_audit_outbox set
      created_at=(select min(created_at) from da_audit_outbox)-interval '10 days',
      next_attempt_at=null,last_error_code=null
      where id=$1 and status='pending' and lease_token is null returning id`,[row.id])
    assert.equal(updated.length,1)
  }
  const state=async(id:string)=>{
    const rows=await q(`select status,attempt_count,lease_token,lease_expires_at,
      source_audit_event_id,
      extract(epoch from (lease_expires_at-clock_timestamp()))::float8 as remaining
      from da_audit_outbox where id=$1`,[id])
    assert.equal(rows.length,1)
    return rows[0]
  }
  const indexCount=async(eventId:string)=>Number((await q(
    'select count(*)::int n from da_audit_index_entry where source_event_id=$1',[eventId]))[0].n)
  const awaitNaturalExpiry=async(id:string)=>{
    const limit=Date.now()+85000
    while(Date.now()<limit){
      const [s]=await q(`select lease_expires_at<=clock_timestamp() as expired
        from da_audit_outbox where id=$1`,[id])
      if(s?.expired===true)return
      await sleep(950)
    }
    throw Error('BLOCKED: real 60s PostgreSQL lease did not expire naturally')
  }
  const nativeClaim=source.claimFoundationAuditOutbox.bind(source)
  const nativeAck=source.acknowledgeFoundationAudit.bind(source)
  const ambiguous=async(row:any,commits:boolean)=>{
    await prioritize(row)
    let claim:any=null
    source.claimFoundationAuditOutbox=async()=>{claim=await nativeClaim();return claim}
    source.acknowledgeFoundationAudit=async(c:any)=>{
      if(commits)assert.equal(await nativeAck(c),true)
      // Test-only lost response; never alter a persisted delivered outbox row.
      throw Error('B22_TEST_ONLY_ACK_REPLY_LOST')
    }
    let outcome:string
    try{outcome=await relayOneFoundationAudit(source,index)}
    finally{
      source.claimFoundationAuditOutbox=nativeClaim
      source.acknowledgeFoundationAudit=nativeAck
    }
    assert.equal(claim?.id,row.id)
    assert.equal(outcome,'ack_unconfirmed')
    const persisted=await state(row.id)
    assert.equal(persisted.attempt_count,1)
    assert.equal(persisted.status,commits?'delivered':'pending')
    assert.equal(await indexCount(row.source_audit_event_id),1)
    if(commits)assert.equal(persisted.lease_token,null)
    else{
      assert.equal(persisted.lease_token,claim.leaseToken)
      assert.ok(persisted.remaining>0&&persisted.remaining<=60)
    }
    return claim
  }
  try{
    // D1: ACK committed, its response lost; read the DB independently.
    const committed=await ambiguous(eligible[0],true)
    assert.equal(await nativeAck(committed),false)
    process.stdout.write('PASS B22 audit real ACK: committed receipt lost, PG16 delivered, exactly one Index record, stale ACK rejected\n')

    // D2/B: Index committed, ACK absent; let the original lease really expire.
    const uncommitted=await ambiguous(eligible[1],false)
    await awaitNaturalExpiry(eligible[1].id)
    assert.equal(await nativeAck(uncommitted),false)
    const retry=await nativeClaim()
    assert.equal(retry?.id,eligible[1].id)
    assert.notEqual(retry.leaseToken,uncommitted.leaseToken)
    assert.equal(retry.attempt,2)
    const record=await source.readClaimedFoundationAudit(retry)
    assert.equal(record.state,'valid')
    assert.equal(await index.inspectFoundationAuditEvent(record.event),'matching')
    assert.equal(await nativeAck(retry),true)
    const settled=await state(eligible[1].id)
    assert.equal(settled.status,'delivered')
    assert.equal(settled.attempt_count,2)
    assert.equal(settled.lease_token,null)
    assert.equal(await indexCount(eligible[1].source_audit_event_id),1)
    process.stdout.write('PASS B22 audit natural lease: DB clock 60s, new token, attempt=2, stale denial, noncommitted ACK recovery and one Index record\n')

    // C: a dedicated Medusa exec child takes a genuine lease and is then
    // terminated with SIGKILL. Start a native worker immediately afterwards:
    // the production claim query must respect the still-live lease, then
    // reclaim it only after PostgreSQL's original lease deadline. The parent
    // Medusa shared-mode scheduler may also be live during exec; both schedulers
    // safely compete through FOR UPDATE SKIP LOCKED and the lease predicate.
    const crashRow=crashReservation
    await prioritize(crashRow)
    const killed=spawnSync('node',[require.resolve('@medusajs/cli/cli.js'),'exec',
      './integration-tests/postgres/audit-worker.exec.ts'],{
      cwd:process.cwd(),encoding:'utf8',timeout:100000,maxBuffer:1024*1024,
      env:{...process.env,B22_AUDIT_RECOVERY_CHILD:'claim-crash',
        B22_AUDIT_RECOVERY_TARGET:crashRow.id,MEDUSA_DISABLE_TELEMETRY:'true'},
    })
    const crashChildDiagnostics=String(killed.stderr??'')+'\n'+String(killed.stdout??'')
    const safeCrashChildDiagnostics=crashChildDiagnostics.split(/\r?\n/)
      .filter(line=>/(error|fatal|warn|failed|unable|could not|cannot|ECONN|EADDR|MODULE_NOT_FOUND|B22 crash child)/i.test(line))
      .slice(-12)
      .map(line=>line
        .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi,'postgres://[redacted]')
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
        .replace(/(password|token|secret|authorization|cookie)(\s*[:=]\s*)[^\s,;]+/gi,'$1$2[redacted]')
        .slice(0,320))
      .join(' | ')
    if(!(killed.signal==='SIGKILL'||killed.status===137))
      throw Error('BLOCKED: dedicated worker did not end with SIGKILL; exitCode='+
        String(killed.status)+'; signal='+String(killed.signal)+'; spawnError='+
        String(killed.error?.message??'none')+'; childDiagnostics='+
        (safeCrashChildDiagnostics||'none'))
    const abandoned=await state(crashRow.id)
    if(abandoned.status!=='pending'||abandoned.attempt_count!==2||
       typeof abandoned.lease_token!=='string'||abandoned.lease_token.length<=10||
       !abandoned.lease_expires_at)
      throw Error('BLOCKED: SIGKILL child lease was not durable; status='+String(abandoned.status)+
        '; attempt='+String(abandoned.attempt_count)+'; leasePresent='+String(Boolean(abandoned.lease_token))+
        '; expiryPresent='+String(Boolean(abandoned.lease_expires_at))+
        '; childDiagnostics='+(safeCrashChildDiagnostics||'none'))
    if(await indexCount(crashRow.source_audit_event_id)!==0)
      throw Error('BLOCKED: crash child created an Index entry before ACK; expected zero projections')
    process.stdout.write('PASS B22 crash child: SIGKILL, pending row, attempt=2 and durable 60s lease; Index projection count=0\n')
    const crashedLeaseToken=abandoned.lease_token
    const originalLeaseExpired=async()=>{
      const [row]=await q(
        'select $1::timestamptz<=clock_timestamp() as expired',
        [abandoned.lease_expires_at],
      )
      return row?.expired===true
    }

    // Do not wait for a narrow "expired but not yet reclaimed" interval. The
    // one-minute shared scheduler can claim at the exact expiry tick, which is
    // valid native recovery and must not make this test flaky. A worker started
    // now cannot steal the row early: claimAuditDelivery enforces lease expiry.
    const workerEnv:NodeJS.ProcessEnv={
      ...process.env,NODE_ENV:'test',MEDUSA_WORKER_MODE:'worker',
      MEDUSA_DISABLE_TELEMETRY:'true',MEDUSA_FF_ANALYTICS:'false',
      SMTP_ENABLED:'false',SMTP_PASSWORD:undefined,REDIS_URL:undefined,
      STOREFRONT_REVALIDATE_URL:undefined,STOREFRONT_REVALIDATE_SECRET:undefined,
    }
    // Re-enable the real every-minute cron only in this final native worker.
    delete workerEnv.DOGRUADRES_AUDIT_RELAY_TEST_PAUSE
    const worker=spawn('node',[require.resolve('@medusajs/cli/cli.js'),
      'start','--host','127.0.0.1','--port','19067'],{
      cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:workerEnv,
    })
    // Retain only bounded, redacted error-level startup diagnostics. The
    // previous byte counter proved only that the process emitted output; it
    // discarded the startup failure that explained why cron never delivered.
    let outputBytes=0
    const workerDiagnostics:string[]=[]
    const addWorkerDiagnostic=(stream:string,line:string)=>{
      const trimmed=line.trim()
      if(!trimmed||!/(error|fatal|warn|failed|unable|could not|cannot|ECONN|EADDR|MODULE_NOT_FOUND|scheduler|cron)/i.test(trimmed))return
      let message=trimmed
      try{
        const parsed=JSON.parse(trimmed)
        const level=String(parsed.level??parsed.severity??"")
        const body=String(parsed.message??parsed.error??"")
        if(!/(error|fatal|warn)/i.test(level)&&
          !/(error|fatal|warn|failed|unable|could not|cannot|ECONN|EADDR|MODULE_NOT_FOUND|scheduler|cron)/i.test(body))return
        message=(level?level+": ":"")+body
      }catch{
        // Native Medusa logs are not always JSON; keep the already filtered
        // bounded plain-text line and continue applying redaction below.
      }
      message=message
        .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi,"postgres://[redacted]")
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[email]")
        .replace(/("(?:password|token|secret|authorization|cookie)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,'$1"[redacted]"')
        .replace(/\b(password|token|secret|authorization|cookie)\b\s*[:=]\s*[^\s,;]+/gi,"$1=[redacted]")
        .slice(0,360)
      workerDiagnostics.push(stream+": "+message)
      if(workerDiagnostics.length>16)workerDiagnostics.shift()
    }
    const attachWorkerDiagnostics=(stream:string,source:NodeJS.ReadableStream|null)=>{
      if(!source)return
      let pending=""
      source.setEncoding("utf8")
      source.on("data",(chunk:string|Buffer)=>{
        const value=String(chunk)
        outputBytes+=Buffer.byteLength(value)
        pending+=value
        let newline=pending.indexOf("\n")
        while(newline>=0){
          addWorkerDiagnostic(stream,pending.slice(0,newline))
          pending=pending.slice(newline+1)
          newline=pending.indexOf("\n")
        }
        if(pending.length>8192){
          addWorkerDiagnostic(stream,pending)
          pending=""
        }
      })
      source.on("end",()=>{if(pending)addWorkerDiagnostic(stream,pending)})
    }
    attachWorkerDiagnostics("stdout",worker.stdout)
    attachWorkerDiagnostics("stderr",worker.stderr)
    worker.on("error",error=>addWorkerDiagnostic("spawn",error.message))
    const workerDiagnosticSummary=()=>workerDiagnostics.length
      ?workerDiagnostics.join(" | ")
      :"no error-level worker output captured"
    const rowSummary=(row:any)=>"outbox="+row.status+
      ",attempt="+row.attempt_count+
      ",lease="+(row.lease_token?"active":"none")+
      ",lease_expires_at="+(row.lease_expires_at?new Date(row.lease_expires_at).toISOString():"none")+
      ",next_attempt_at="+(row.next_attempt_at?new Date(row.next_attempt_at).toISOString():"none")
    try{
      let delivered=false
      const until=Date.now()+180000
      while(Date.now()<until){
        const persisted=await state(crashRow.id)
        if(persisted.status==='delivered'){
          assert.equal(await originalLeaseExpired(),true,
            'Native recovery must wait for the SIGKILL lease to expire in PostgreSQL')
          assert.equal(persisted.attempt_count,3,
            'The crashed claim must be replaced by exactly one natural retry')
          assert.equal(persisted.lease_token,null)
          assert.equal(await nativeAck({
            id:crashRow.id,leaseToken:crashedLeaseToken,attempt:2,reconcileOnly:false,
          }),false,'The SIGKILL process lease token must remain stale after recovery')
          assert.equal(await indexCount(crashRow.source_audit_event_id),1)
          delivered=true
          break
        }
        assert.equal(persisted.status,'pending')
        if(persisted.attempt_count===2){
          assert.equal(persisted.lease_token,crashedLeaseToken,
            'No worker may replace the SIGKILL claim before its lease expires')
        }else{
          assert.equal(persisted.attempt_count,3,
            'A native worker may claim the crashed event only once after expiry')
          assert.notEqual(persisted.lease_token,crashedLeaseToken)
          assert.equal(await originalLeaseExpired(),true,
            'A replacement claim must follow the original PostgreSQL lease deadline')
        }
        if(worker.exitCode!==null||worker.signalCode!==null){
          const summary=await state(crashRow.id)
          throw Error('BLOCKED: native worker exited before durable post-crash delivery; '+
            'exitCode='+String(worker.exitCode)+
            '; signal='+String(worker.signalCode)+
            '; '+rowSummary(summary)+'; '+workerDiagnosticSummary())
        }
        await sleep(1000)
      }
      if(!delivered){
        const summary=await state(crashRow.id)
        throw Error('BLOCKED: native scheduled audit delivery not observed before recovery deadline; '+
          'workerExit='+(worker.exitCode!==null||worker.signalCode!==null
            ?JSON.stringify({code:worker.exitCode,signal:worker.signalCode}):"still-running")+
          '; '+rowSummary(summary)+'; '+workerDiagnosticSummary())
      }
      assert.ok(outputBytes<8*1024*1024,'BLOCKED: worker log growth exceeded bound')
    }finally{
      if(worker.exitCode===null&&worker.signalCode===null){
        worker.kill('SIGTERM')
        await Promise.race([once(worker,'exit'),sleep(12000)])
        if(worker.exitCode===null&&worker.signalCode===null){
          worker.kill('SIGKILL')
          await Promise.race([once(worker,'exit'),sleep(5000)])
        }
      }
    }
    process.stdout.write('PASS B22 audit native scheduler and crash restart: true Medusa cron, PostgreSQL-enforced natural lease expiry, stale token denial, durable ACK and one Index record\n')
  }finally{
    source.claimFoundationAuditOutbox=nativeClaim
    source.acknowledgeFoundationAudit=nativeAck
    for(const row of originals.values())
      await q(`update da_audit_outbox set created_at=$2,
        next_attempt_at=case when status='pending' and lease_token is null then $3 else next_attempt_at end,
        attempt_count=case when status='pending' and lease_token is null then $4 else attempt_count end,
        last_error_code=case when status='pending' and lease_token is null then $5 else last_error_code end
        where id=$1`,[row.id,row.created_at,row.next_attempt_at,row.attempt_count,row.last_error_code])
  }
}
