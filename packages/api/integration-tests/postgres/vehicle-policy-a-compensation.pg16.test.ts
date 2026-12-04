/**
 * #688 / #689 / #690 Stage 0 PG16 acceptance:
 * - Single-statement MVCC Policy A buyer.purchase decision (`authorizedBuyerOrganizationDecision`)
 * - Revocation before L vs after L boundaries (create, update qty, unassign)
 * - Split-qty `pg_advisory_xact_lock`, rollback on overflow, and Vehicle-Rehber compensation integrity
 */
import assert from "node:assert/strict"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { authorizedBuyerOrganizationDecision } from "../../src/modules/dogruadres-access/buyer-permission"
import { Migration20261017135550 } from "../../src/modules/dogruadres-access/migrations/Migration20261017135550"
import { Migration20261017150237 } from "../../src/modules/dogruadres-access/migrations/Migration20261017150237"
import { Migration20261018000000 } from "../../src/modules/dogruadres-access/migrations/Migration20261018000000"
import { Migration20261020230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230000"
import { Migration20261020230300 } from "../../src/modules/dogruadres-access/migrations/Migration20261020230300"
import { Migration20261021230000 } from "../../src/modules/dogruadres-access/migrations/Migration20261021230000"
import { Migration20261025120000 } from "../../src/modules/dogruadres-access/migrations/Migration20261025120000"
import { Migration20261030130000 } from "../../src/modules/dogruadres-access/migrations/Migration20261030130000"
import { Migration20261019000000 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261019000000"
import { Migration20261204000001 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261204000001"
import { Migration20261204000002 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261204000002"
import VehicleModuleService from "../../src/modules/dogruadres-vehicle/service"

const url = new URL(process.env.PG_MFA_TEST_URL ?? "postgres://bad/invalid")
if (
  process.env.CI !== "true" ||
  process.env.PG_MFA_TEST_SENTINEL !== "mfa-pg16-disposable-ci-v1" ||
  url.protocol !== "postgres:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== "5432" ||
  url.username !== "mfa_test" ||
  url.pathname !== "/mfa_ci_ephemeral"
) {
  throw Error("REFUSED: only the task-owned disposable PG16 CI service is permitted")
}

const SQL = (globalThis as any).Bun?.SQL
if (typeof SQL !== "function") throw Error("Bun PostgreSQL driver unavailable")
const db = new SQL(url.toString())

type Query = { unsafe(sql: string, params?: readonly unknown[]): Promise<any[]> }

const sql = (tx: Query, text: string, params: unknown[] = []) => {
  let n = 0
  const statement = text.replace(/\?/g, () => "$" + ++n)
  assert.equal(n, params.length, "SQL bind count")
  return tx.unsafe(statement, params)
}

async function migrate(tx: Query, Ctor: new (...args: any[]) => any) {
  const m = new Ctor()
  const statements: string[] = []
  m.addSql = (s: string) => statements.push(s)
  await m.up()
  for (const s of statements) await tx.unsafe(s)
}

function makeVehicleService(tx: Query) {
  const svc = Object.create(VehicleModuleService.prototype) as any
  const manager = {
    execute: (q: string, p: unknown[] = []) => sql(tx, q, p),
    flush: async () => undefined,
  }
  const ctx: any = { transactionManager: manager }

  svc.listVehicles = async (filter: Record<string, any>, cfg: Record<string, any> = {}) => {
    const withDel = cfg.withDeleted === true
    return tx.unsafe(
      `select * from da_vehicle where id = $1 and organization_id = $2 ${withDel ? "" : "and deleted_at is null"} limit $3`,
      [filter.id, filter.organization_id, cfg.take ?? 10]
    )
  }

  svc.listVehicleOrderAssignments_ = async (filter: Record<string, any>) => {
    const clauses = ["organization_id = $1", "deleted_at is null"]
    const params: unknown[] = [filter.organization_id]
    if (filter.vehicle_id) {
      params.push(filter.vehicle_id)
      clauses.push(`vehicle_id = $${params.length}`)
    }
    if (filter.order_item_id) {
      params.push(filter.order_item_id)
      clauses.push(`order_item_id = $${params.length}`)
    }
    if (filter.unassigned_at === null) clauses.push("unassigned_at is null")
    return tx.unsafe(`select * from da_vehicle_order_assignment where ${clauses.join(" and ")}`, params)
  }

  svc.createVehicleOrderAssignments = async (data: Record<string, any>) => {
    const id = `davoa_${randomUUID()}`
    const rows = await tx.unsafe(
      `insert into da_vehicle_order_assignment (
        id, organization_id, vehicle_id, order_group_id, order_id, order_item_id,
        quantity, item_title_snapshot, order_display_id_snapshot, order_status_snapshot,
        unit_price_snapshot_try, notes, assigned_by_person_id, unassigned_at, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,null,now(),now()) returning *`,
      [
        id, data.organization_id, data.vehicle_id, data.order_group_id, data.order_id, data.order_item_id,
        data.quantity, data.item_title_snapshot, data.order_display_id_snapshot ?? null,
        data.order_status_snapshot ?? null, data.unit_price_snapshot_try ?? null,
        data.notes ?? null, data.assigned_by_person_id,
      ]
    )
    return rows[0]
  }

  svc.updateVehicleOrderAssignments = async (data: Record<string, any>) => {
    const sets: string[] = ["updated_at = now()"]
    const params: unknown[] = []
    if ("quantity" in data) { params.push(data.quantity); sets.push(`quantity = $${params.length}`) }
    if ("notes" in data) { params.push(data.notes); sets.push(`notes = $${params.length}`) }
    if ("unassigned_at" in data) { params.push(data.unassigned_at); sets.push(`unassigned_at = $${params.length}`) }
    params.push(data.id)
    const rows = await tx.unsafe(
      `update da_vehicle_order_assignment set ${sets.join(", ")} where id = $${params.length} returning *`,
      params
    )
    return rows[0]
  }

  svc.createVehicleContactLinks = async (data: Record<string, any>) => {
    const id = `davcl_${randomUUID()}`
    const rows = await tx.unsafe(
      `insert into da_vehicle_contact_link (id, organization_id, vehicle_id, contact_id, role_label, notes, linked_by_person_id, unlinked_at, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,null,now(),now()) returning *`,
      [id, data.organization_id, data.vehicle_id, data.contact_id, data.role_label, data.notes ?? null, data.linked_by_person_id]
    )
    return rows[0]
  }

  svc.updateVehicleContactLinks = async (data: Record<string, any>) => {
    const rows = await tx.unsafe(
      `update da_vehicle_contact_link set unlinked_at = $1, updated_at = now() where id = $2 returning *`,
      [data.unassigned_at ?? data.unlinked_at, data.id]
    )
    return rows[0]
  }

  svc.createVehicleAuditEvents = async (data: Record<string, any>) => {
    const id = `davaud_${randomUUID()}`
    const rows = await tx.unsafe(
      `insert into da_vehicle_audit_event (
        id, module, organization_id, actor_person_id, actor_type, actor_id, role_context,
        action, resource, target_id, occurred_at, changed_fields, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,now(),now()) returning *`,
      [
        id, data.module, data.organization_id, data.actor_person_id, data.actor_type,
        data.actor_id, data.role_context, data.action, data.resource, data.target_id,
        data.occurred_at, JSON.stringify(data.changed_fields ?? null),
      ]
    )
    return rows[0]
  }

  svc.createVehicleAuditOutboxes = async (data: Record<string, any>) => {
    const id = `davob_${randomUUID()}`
    const rows = await tx.unsafe(
      `insert into da_vehicle_audit_outbox (id, source_audit_event_id, source_module, envelope_version, envelope, status, created_at, updated_at)
       values ($1,$2,$3,$4,$5::jsonb,$6,now(),now()) returning *`,
      [id, data.source_audit_event_id, data.source_module, data.envelope_version, JSON.stringify(data.envelope), data.status]
    )
    return rows[0]
  }

  return { svc, ctx }
}

async function run() {
  await db.begin(async (tx: Query) => {
    await migrate(tx, Migration20261017135550)
    await migrate(tx, Migration20261017150237)
    await migrate(tx, Migration20261018000000)
    await migrate(tx, Migration20261020230000)
    await migrate(tx, Migration20261020230300)
    await migrate(tx, Migration20261021230000)
    await migrate(tx, Migration20261025120000)
    await migrate(tx, Migration20261030130000)
    await migrate(tx, Migration20261019000000)
    await migrate(tx, Migration20261204000001)
    await migrate(tx, Migration20261204000002)
  })

  const suffix = randomUUID().slice(0, 8)
  const orgId = `daorg_pg_${suffix}`
  const ownerId = `daprs_ow_${suffix}`
  const memberId = `daprs_mb_${suffix}`
  const veh1 = `daveh_1_${suffix}`
  const veh2 = `daveh_2_${suffix}`
  const token = randomBytes(32).toString("base64url")
  const tokenHash = createHash("sha256").update(token).digest("hex")
  const sessionId = tokenHash
  const authId = `auth_${suffix}`
  const grantAuditId = `daaud_pg_${suffix}`
  const grantId = `dabpg_pg_${suffix}`
  const outboxId = `daaob_pg_${suffix}`

  await db.begin(async (tx: Query) => {
    await tx.unsafe(`insert into da_session_policy(id, version, absolute_lifetime_seconds, idle_timeout_seconds, recent_auth_seconds) values ('current', 1, 43200, 3600, 600) on conflict (id) do nothing`)
    await tx.unsafe(`insert into da_person(id) values ($1), ($2)`, [ownerId, memberId])
    await tx.unsafe(`insert into da_person_security(person_id, epoch) values ($1, 0), ($2, 0) on conflict do nothing`, [ownerId, memberId])
    await tx.unsafe(`insert into da_organization(id, name) values ($1, 'PG16 Test A.Ş.')`, [orgId])
    await tx.unsafe(`insert into da_organization_membership(id, organization_id, person_id, role, status, protected_owner) values ($1,$3,$4,'owner','active',true), ($2,$3,$5,'member','active',false)`, [`daom_ow_${suffix}`, `daom_mb_${suffix}`, orgId, ownerId, memberId])
    await tx.unsafe(`insert into da_actor_mapping(id, person_id, actor_type, actor_id, created_by_actor_type, created_by_actor_id) values ($1,$2,'member',$3,'user','usr_1')`, [`daam_${suffix}`, memberId, `mem_${suffix}`])
    await tx.unsafe(`insert into da_login_binding(auth_identity_id, person_id, actor_type, actor_id, verified_at) values ($1,$2,'member',$3,now())`, [authId, memberId, `mem_${suffix}`])
    await tx.unsafe(`insert into da_browser_session(id, person_id, auth_identity_id, actor_type, actor_id, epoch, csrf_hash, status, created_at, last_activity_at) values ($1,$2,$3,'member',$4,0,'fixture_csrf','active',now(),now())`, [sessionId, memberId, authId, `mem_${suffix}`])
    await tx.unsafe(
      `insert into da_audit_event(id, actor_person_id, actor_type, actor_id, action, module, resource, target_id, organization_id, new_values, occurred_at)
       values ($1,$2,'user','usr_1','organization.buyer_permission_granted','dogruadres-access','buyer-permission',$3,$4,$5::jsonb,now())`,
      [grantAuditId, ownerId, memberId, orgId, JSON.stringify({ grant_id: grantId, person_id: memberId, permission: "buyer.purchase" })]
    )
    await tx.unsafe(`insert into da_audit_outbox(id, source_audit_event_id, source_module, envelope_version, envelope, status, attempt_count, delivered_at) values ($1,$2,'dogruadres-access',1,'{}'::jsonb,'delivered',1,now())`, [outboxId, grantAuditId])
    await tx.unsafe(`insert into da_organization_buyer_permission(id, organization_id, person_id, permission, issued_by_person_id, source_audit_event_id) values ($1,$2,$3,'buyer.purchase',$4,$5)`, [grantId, orgId, memberId, ownerId, grantAuditId])
    await tx.unsafe(`insert into da_vehicle(id, organization_id, plate, plate_key, created_at, updated_at) values ($1,$3,'34PG16','34PG16',now(),now()), ($2,$3,'06PG16','06PG16',now(),now())`, [veh1, veh2, orgId])
  })

  try {
    // 1. Single-statement MVCC Policy A decision & split-qty create + update + overflow rollback + unassign
    const adapterForTx = (tx: Query) => async (_op: string, oId: string) => {
      const d = await authorizedBuyerOrganizationDecision({ execute: (q, p = []) => sql(tx, q, p) }, token, oId)
      if (!d || d.organization_id !== oId || !["owner", "admin", "member"].includes(d.role)) {
        const { IdentitySessions } = await import("../../src/modules/dogruadres-access/identity-session")
        const isess = new IdentitySessions({ execute: (q, p = []) => sql(tx, q, p) })
        const cur = await isess.current(token, false, false).catch((e: any) => ({ err: e?.message }))
        const dec = await isess.buyerOrganizationDecision(token, oId).catch((e: any) => ({ err: e?.message }))
        console.error("DEBUG_POLICY_A_NULL", JSON.stringify({ cur, dec, mfaEnv: [process.env.DOGRUADRES_IDENTITY_ENABLED, process.env.DOGRUADRES_MFA_RUNTIME_ENABLED] }))
        throw new Error("VEHICLE_ACCESS_DENIED")
      }
      return {
        organizationId: d.organization_id,
        personId: d.person_id,
        actorType: d.actor_type as any,
        actorId: d.actor_id,
        role: d.role as any,
      }
    }

    await db.begin(async (tx: Query) => {
      const { svc, ctx } = makeVehicleService(tx)
      const created = await svc.assignOrderItemToVehicle(
        {
          organizationId: orgId, vehicleId: veh1, orderGroupId: "og_pg1", orderId: "order_pg1",
          orderItemId: "ordli_pg1", quantity: 3, lineItemTotalQuantity: 5,
          itemTitleSnapshot: "PG16 Balata", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
          unitPriceSnapshotTry: "950.00", notes: "İlk atama",
        },
        adapterForTx(tx),
        ctx
      )
      assert.equal(created.quantity, 3)

      // Update quantity on same vehicle (3 -> 2)
      const updated = await svc.assignOrderItemToVehicle(
        {
          organizationId: orgId, vehicleId: veh1, orderGroupId: "og_pg1", orderId: "order_pg1",
          orderItemId: "ordli_pg1", quantity: 2, lineItemTotalQuantity: 5,
          itemTitleSnapshot: "PG16 Balata", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
          unitPriceSnapshotTry: "950.00", notes: "Güncel 2",
        },
        adapterForTx(tx),
        ctx
      )
      assert.equal(updated.quantity, 2)

      // Split to second vehicle (3 adet -> total 5 <= 5)
      const split = await svc.assignOrderItemToVehicle(
        {
          organizationId: orgId, vehicleId: veh2, orderGroupId: "og_pg1", orderId: "order_pg1",
          orderItemId: "ordli_pg1", quantity: 3, lineItemTotalQuantity: 5,
          itemTitleSnapshot: "PG16 Balata", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
          unitPriceSnapshotTry: "950.00", notes: "Bölünmüş",
        },
        adapterForTx(tx),
        ctx
      )
      assert.equal(split.quantity, 3)
    })

    // Overflow rollback test (veh2 trying to update 3 -> 4 when veh1 has 2 => total 6 > 5)
    await assert.rejects(
      db.begin(async (tx: Query) => {
        const { svc, ctx } = makeVehicleService(tx)
        await svc.assignOrderItemToVehicle(
          {
            organizationId: orgId, vehicleId: veh2, orderGroupId: "og_pg1", orderId: "order_pg1",
            orderItemId: "ordli_pg1", quantity: 4, lineItemTotalQuantity: 5,
            itemTitleSnapshot: "PG16 Balata", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
            unitPriceSnapshotTry: "950.00", notes: null,
          },
          adapterForTx(tx),
          ctx
        )
      }),
      /VEHICLE_ORDER_QUANTITY_EXCEEDED/
    )

    // 2. Revocation AFTER L (within transaction after L-point observation) vs Revocation BEFORE L
    await db.begin(async (tx: Query) => {
      const { svc, ctx } = makeVehicleService(tx)
      // Lock vehicle & observe L via Policy A, THEN revoke grant in concurrent connection
      const adapterAfterL = async (_op: string, oId: string) => {
        const res = await adapterForTx(tx)(_op, oId)
        await db.unsafe(`update da_organization_buyer_permission set revoked_at = now() where id = $1`, [grantId])
        return res
      }
      const un = await svc.unassignOrderItemFromVehicle(orgId, veh2, "ordli_pg1", adapterAfterL, ctx)
      assert.ok(un.unassigned_at, "L-point snapshot decision should complete in-flight unassign")
    })

    // Revocation BEFORE L: all three paths (create, update, unassign) must fail with VEHICLE_ACCESS_DENIED
    for (const [label, fn] of [
      ["create", (svc: any, ctx: any, tx: Query) => svc.assignOrderItemToVehicle({
        organizationId: orgId, vehicleId: veh2, orderGroupId: "og_pg1", orderId: "order_pg1",
        orderItemId: "ordli_pg1", quantity: 1, lineItemTotalQuantity: 5,
        itemTitleSnapshot: "X", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
        unitPriceSnapshotTry: "100", notes: null,
      }, adapterForTx(tx), ctx)],
      ["update", (svc: any, ctx: any, tx: Query) => svc.assignOrderItemToVehicle({
        organizationId: orgId, vehicleId: veh1, orderGroupId: "og_pg1", orderId: "order_pg1",
        orderItemId: "ordli_pg1", quantity: 1, lineItemTotalQuantity: 5,
        itemTitleSnapshot: "X", orderDisplayIdSnapshot: 101, orderStatusSnapshot: "completed",
        unitPriceSnapshotTry: "100", notes: null,
      }, adapterForTx(tx), ctx)],
      ["unassign", (svc: any, ctx: any, tx: Query) => svc.unassignOrderItemFromVehicle(orgId, veh1, "ordli_pg1", adapterForTx(tx), ctx)],
    ] as const) {
      await assert.rejects(
        db.begin(async (tx: Query) => {
          const { svc, ctx } = makeVehicleService(tx)
          await fn(svc, ctx, tx)
        }),
        /VEHICLE_ACCESS_DENIED/,
        `Revocation before L must deny ${label}`
      )
    }

    // 3. F24 Vehicle-Rehber compensation persistence & rollback on PG16
    await db.unsafe(`update da_organization_buyer_permission set revoked_at = null where id = $1`, [grantId])
    const contactId = `dacnt_pg_${suffix}`
    const linkRow = await db.begin(async (tx: Query) => {
      const { svc, ctx } = makeVehicleService(tx)
      return svc.linkContactToVehicle(orgId, veh1, contactId, "driver", null, adapterForTx(tx), ctx)
    })
    assert.ok(linkRow.id)
    // Compensate (unlink) via PG16 atomic transaction + audit/outbox
    await db.begin(async (tx: Query) => {
      const { svc, ctx } = makeVehicleService(tx)
      const unlinked = await svc.updateVehicleContactLinks({ id: linkRow.id, unlinked_at: new Date() })
      assert.ok(unlinked?.unlinked_at)
      const aud = await svc.createVehicleAuditEvents({
        module: "dogruadres-vehicle", organization_id: orgId, actor_person_id: memberId,
        actor_type: "member", actor_id: `mem_${suffix}`, role_context: "member",
        action: "vehicle.contact_unlinked", resource: "vehicle", target_id: veh1,
        occurred_at: new Date(), changed_fields: { fields: ["contact_links"], contact_id: contactId },
      })
      await svc.createVehicleAuditOutboxes({
        source_audit_event_id: aud.id, source_module: "dogruadres-vehicle",
        envelope_version: 1, envelope: {}, status: "pending",
      })
    })
    const liveLinks = await db.unsafe(`select * from da_vehicle_contact_link where id = $1 and unlinked_at is null`, [linkRow.id])
    assert.equal(liveLinks.length, 0, "Compensated link must not remain live in PG16")

    // Rollback check: failed compensation transaction leaves state unchanged
    await assert.rejects(
      db.begin(async (tx: Query) => {
        await tx.unsafe(`update da_vehicle_contact_link set unlinked_at = null where id = $1`, [linkRow.id])
        throw new Error("INJECTED_COMPENSATION_ROLLBACK")
      }),
      /INJECTED_COMPENSATION_ROLLBACK/
    )
    const afterRollback = await db.unsafe(`select unlinked_at from da_vehicle_contact_link where id = $1`, [linkRow.id])
    assert.ok(afterRollback[0]?.unlinked_at, "Rolled-back transaction must preserve unlinked_at")

    console.log("PASS vehicle-policy-a-compensation.pg16.test.ts")
  } finally {
    await db.unsafe(`delete from da_vehicle_order_assignment where organization_id = $1`, [orgId])
    await db.unsafe(`delete from da_vehicle_contact_link where organization_id = $1`, [orgId])
    await db.unsafe(`delete from da_vehicle where organization_id = $1`, [orgId])
    await db.unsafe(`delete from da_organization_buyer_permission where id = $1`, [grantId])
    await db.unsafe(`delete from da_browser_session where id = $1`, [sessionId])
    await db.unsafe(`delete from da_login_binding where person_id = $1`, [memberId])
    await db.unsafe(`delete from da_actor_mapping where person_id = $1`, [memberId])
    await db.unsafe(`delete from da_organization_membership where organization_id = $1`, [orgId])
    await db.unsafe(`delete from da_organization where id = $1`, [orgId])
    await db.unsafe(`delete from da_person_security where person_id in ($1, $2)`, [ownerId, memberId])
  }
}

run()
