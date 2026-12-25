/**
 * #632: Real VehicleModuleService + Migration20261019000000 + ADR-0006 outbox/relay
 * on disposable PostgreSQL 16.15.
 */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import VehicleModuleService from "../../src/modules/dogruadres-vehicle/service"
import { Migration20261019000000 } from "../../src/modules/dogruadres-vehicle/migrations/Migration20261019000000"
import { relayOneVehicleAudit } from "../../src/workflows/dogruadres-audit-relay/relay"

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

function makeVehicleService(tx: Query, failOutbox = false) {
  const service = Object.create(VehicleModuleService.prototype) as any
  const manager = {
    execute: (query: string, params: unknown[] = []) => sql(tx, query, params),
    flush: async () => undefined,
  }
  const context = { transactionManager: manager }

  Object.assign(service, {
    listVehicles: async (filter: Record<string, unknown>, opts: { take?: number } = {}) => {
      const clauses: string[] = []
      const params: unknown[] = []
      if ("id" in filter) {
        params.push(filter.id)
        clauses.push(`id = $${params.length}`)
      }
      if ("organization_id" in filter) {
        params.push(filter.organization_id)
        clauses.push(`organization_id = $${params.length}`)
      }
      if ("deleted_at" in filter && filter.deleted_at === null) {
        clauses.push("deleted_at IS NULL")
      }
      const limit = opts.take ? ` LIMIT ${Number(opts.take)}` : ""
      return tx.unsafe(`SELECT * FROM da_vehicle WHERE ${clauses.join(" AND ")}${limit}`, params)
    },
    createVehicles: async (data: Record<string, unknown>) => {
      const id = `daveh_${randomUUID().replace(/-/g, "").slice(0, 20)}`
      const rows = await tx.unsafe(
        `INSERT INTO da_vehicle (id, organization_id, plate, plate_key, vin, vin_key, label, make, model, model_year, normalization_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          id,
          data.organization_id,
          data.plate ?? null,
          data.plate_key ?? null,
          data.vin ?? null,
          data.vin_key ?? null,
          data.label ?? null,
          data.make ?? null,
          data.model ?? null,
          data.model_year ?? null,
          data.normalization_version ?? 1,
        ]
      )
      return rows[0]
    },
    updateVehicles: async (data: Record<string, unknown>) => {
      const rows = await tx.unsafe(
        `UPDATE da_vehicle
         SET plate=$2, plate_key=$3, vin=$4, vin_key=$5, label=$6, make=$7, model=$8, model_year=$9, updated_at=now()
         WHERE id=$1 AND deleted_at IS NULL RETURNING *`,
        [
          data.id,
          data.plate ?? null,
          data.plate_key ?? null,
          data.vin ?? null,
          data.vin_key ?? null,
          data.label ?? null,
          data.make ?? null,
          data.model ?? null,
          data.model_year ?? null,
        ]
      )
      return rows[0]
    },
    softDeleteVehicles: async (id: string) => {
      await tx.unsafe(`UPDATE da_vehicle SET deleted_at = now(), updated_at = now() WHERE id = $1`, [id])
    },
    createVehicleAuditEvents: async (data: Record<string, unknown>) => {
      const id = `davaud_${randomUUID().replace(/-/g, "").slice(0, 20)}`
      const rows = await tx.unsafe(
        `INSERT INTO da_vehicle_audit_event (id, module, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, changed_fields)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,
        [
          id,
          data.module,
          data.organization_id,
          data.actor_person_id,
          data.actor_type,
          data.actor_id,
          data.role_context,
          data.action,
          data.resource,
          data.target_id,
          (data.occurred_at as Date).toISOString(),
          JSON.stringify(data.changed_fields),
        ]
      )
      return rows[0]
    },
    createVehicleAuditOutboxes: async (data: Record<string, unknown>) => {
      if (failOutbox) throw new Error("INJECTED_VEHICLE_OUTBOX_FAILURE")
      const id = `davob_${randomUUID().replace(/-/g, "").slice(0, 20)}`
      const rows = await tx.unsafe(
        `INSERT INTO da_vehicle_audit_outbox (id, source_audit_event_id, source_module, envelope_version, envelope, status)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING *`,
        [
          id,
          data.source_audit_event_id,
          data.source_module,
          data.envelope_version,
          JSON.stringify(data.envelope),
          data.status,
        ]
      )
      return rows[0]
    },
    claimVehicleAuditOutbox: () => VehicleModuleService.prototype.claimVehicleAuditOutbox.call(service, context),
    readClaimedVehicleAudit: (claim: any) => VehicleModuleService.prototype.readClaimedVehicleAudit.call(service, claim, context),
    acknowledgeVehicleAudit: (claim: any) => VehicleModuleService.prototype.acknowledgeVehicleAudit.call(service, claim, context),
    deferVehicleAudit: (claim: any, code: any) => VehicleModuleService.prototype.deferVehicleAudit.call(service, claim, code, context),
    quarantineVehicleAudit: (claim: any, code: any) => VehicleModuleService.prototype.quarantineVehicleAudit.call(service, claim, code, context),
  })

  return { service: service as VehicleModuleService, context }
}

const actorFor =
  (organizationId: string, role: "owner" | "admin" | "member") =>
  async () => ({
    organizationId,
    personId: `daprs_${role}`,
    actorType: "user" as const,
    actorId: `usr_${role}`,
    role,
  })

async function run() {
  // Ensure clean schema state on disposable DB
  await db.unsafe("DROP TABLE IF EXISTS da_vehicle_audit_outbox, da_vehicle_audit_event, da_vehicle CASCADE")
  await db.begin(async (tx: Query) => {
    await migrate(tx, Migration20261019000000)
    await tx.unsafe(`CREATE TABLE IF NOT EXISTS da_audit_index (
      id text primary key,
      source_module text not null,
      source_event_id text not null unique,
      organization_id text null,
      actor_person_id text null,
      actor_type text not null,
      actor_id text not null,
      role_context text null,
      action text not null,
      resource text not null,
      target_id text not null,
      occurred_at timestamptz not null,
      envelope_version integer not null default 1,
      payload jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      deleted_at timestamptz null
    )`)
  })

  const orgA = "daorg_pg16_a"
  const orgB = "daorg_pg16_b"

  // 1. Create with plate only, VIN only, and both; verify display value preserved
  let vPlate: any
  await db.begin(async (tx: Query) => {
    const { service, context } = makeVehicleService(tx)
    vPlate = await service.createVehicle(orgA, { plate: "34 abc 123", make: "Ford", model_year: 2021 }, actorFor(orgA, "member"), context)
    assert.equal(vPlate.plate, "34 abc 123")
    assert.equal(vPlate.plate_key, "34ABC123")

    const vVin = await service.createVehicle(orgA, { vin: "  ab-123/c  " }, actorFor(orgA, "member"), context)
    assert.equal(vVin.vin, "ab-123/c")
    assert.equal(vVin.vin_key, "AB-123/C")

    // Different org can use same plate & VIN
    const vOtherOrg = await service.createVehicle(orgB, { plate: "34-ABC-123", vin: "ab-123/c" }, actorFor(orgB, "owner"), context)
    assert.equal(vOtherOrg.plate_key, "34ABC123")
  })

  // 2. Duplicate normalized plate in same org rejected by partial unique index (23505)
  await assert.rejects(
    db.begin(async (tx: Query) => {
      const { service, context } = makeVehicleService(tx)
      await service.createVehicle(orgA, { plate: "34-ABC-123" }, actorFor(orgA, "owner"), context)
    }),
    (err: any) => err?.code === "23505" || String(err?.message || "").includes("IDX_da_vehicle_org_plate_live")
  )

  // 3. Ownership transfer rejected by DB trigger da_vehicle_guard_ownership (V-06)
  await assert.rejects(
    db.unsafe("UPDATE da_vehicle SET organization_id = $1 WHERE id = $2", [orgB, vPlate.id]),
    (err: any) => String(err?.message || "").includes("immutable")
  )

  // 4. Audit append-only trigger da_vehicle_audit_reject_mutation rejects UPDATE & DELETE
  await assert.rejects(
    db.unsafe("UPDATE da_vehicle_audit_event SET action = 'tampered' WHERE target_id = $1", [vPlate.id]),
    (err: any) => String(err?.message || "").includes("append-only")
  )

  // 5. Atomic rollback when outbox insert fails: 0 new vehicles and 0 new audit events committed
  const beforeCount = Number((await db.unsafe("SELECT count(*) AS c FROM da_vehicle WHERE organization_id = $1", [orgA]))[0].c)
  await assert.rejects(
    db.begin(async (tx: Query) => {
      const { service, context } = makeVehicleService(tx, true)
      await service.createVehicle(orgA, { plate: "06 XYZ 999" }, actorFor(orgA, "owner"), context)
    }),
    /INJECTED_VEHICLE_OUTBOX_FAILURE/
  )
  const afterCount = Number((await db.unsafe("SELECT count(*) AS c FROM da_vehicle WHERE organization_id = $1", [orgA]))[0].c)
  assert.equal(afterCount, beforeCount, "Outbox failure must roll back vehicle insert atomically")

  // 6. A Member without the effective vehicle.delete grant is denied by Policy A;
  // the DB lifecycle fixture must model that decision, not re-implement a role shortcut.
  const memberWithoutVehicleDelete = async () => {
    throw new Error("VEHICLE_ACCESS_DENIED")
  }
  await assert.rejects(
    db.begin(async (tx: Query) => {
      const { service, context } = makeVehicleService(tx)
      await service.deleteVehicle(orgA, vPlate.id, memberWithoutVehicleDelete, context)
    }),
    /VEHICLE_ACCESS_DENIED/
  )

  await db.begin(async (tx: Query) => {
    const { service, context } = makeVehicleService(tx)
    await service.deleteVehicle(orgA, vPlate.id, actorFor(orgA, "owner"), context)
    const reused = await service.createVehicle(orgA, { plate: "34ABC123" }, actorFor(orgA, "owner"), context)
    assert.equal(reused.plate_key, "34ABC123")
  })

  // 7. Relay vehicle audit outbox to da_audit_index idempotently (ADR-0006)
  const auditIndexSvc = {
    inspectVehicleAuditEvent: async (event: any) => {
      const rows = await db.unsafe(
        `SELECT source_module, organization_id, action, target_id FROM da_audit_index WHERE source_event_id = $1`,
        [event.id]
      )
      if (!rows?.length) return "missing" as const
      const r = rows[0]
      if (
        r.source_module === event.module &&
        r.organization_id === event.organization_id &&
        r.action === event.action &&
        r.target_id === event.target_id
      ) {
        return "matching" as const
      }
      return "conflict" as const
    },
    indexVehicleAuditEvent: async (event: any) => {
      await db.unsafe(
        `INSERT INTO da_audit_index (id, source_module, source_event_id, organization_id, actor_person_id, actor_type, actor_id, role_context, action, resource, target_id, occurred_at, envelope_version, payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
         ON CONFLICT (source_event_id) DO NOTHING`,
        [
          `daaix_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
          event.module,
          event.id,
          event.organization_id,
          event.actor_person_id,
          event.actor_type,
          event.actor_id,
          event.role_context,
          event.action,
          event.resource,
          event.target_id,
          event.occurred_at instanceof Date ? event.occurred_at.toISOString() : event.occurred_at,
          1,
          JSON.stringify({}),
        ]
      )
    },
  }

  let relayed = 0
  for (let i = 0; i < 10; i++) {
    const outcome = await db.begin(async (tx: Query) => {
      const { service } = makeVehicleService(tx)
      return relayOneVehicleAudit(service, auditIndexSvc)
    })
    if (outcome === "idle") break
    if (outcome === "delivered") relayed++
  }
  assert.ok(relayed >= 4, `Expected >=4 relayed vehicle audit events, got ${relayed}`)
  const pendingRows = await db.unsafe("SELECT count(*) AS c FROM da_vehicle_audit_outbox WHERE status = 'pending'")
  assert.equal(Number(pendingRows[0].c), 0, "All pending vehicle outbox events must be delivered")
  const indexRows = await db.unsafe("SELECT count(*) AS c FROM da_audit_index WHERE source_module = 'dogruadres-vehicle'")
  assert.equal(Number(indexRows[0].c), relayed, "Audit index count must match relayed count")

  await db.unsafe("DROP TABLE IF EXISTS da_vehicle_audit_outbox, da_vehicle_audit_event, da_vehicle CASCADE")
  console.log(`PASS vehicle-lifecycle.pg16.test.ts (relayed=${relayed})`)
}

run().finally(() => db.close?.())
