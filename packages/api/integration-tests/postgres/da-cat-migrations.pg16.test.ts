import assert from "node:assert/strict"
import { Migration20261018010000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261018010000"
import { Migration20261130000000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261130000000"
import { Migration20261203000000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261203000000"
import { Migration20261203010000 } from "../../src/modules/dogruadres-audit-index/migrations/Migration20261203010000"
import { Migration20261202000000 } from "../../src/modules/dogruadres-rehber/migrations/Migration20261202000000"
import { Migration20261202010000 } from "../../src/modules/dogruadres-catalog-merge/migrations/Migration20261202010000"
import { Migration20261203020000 } from "../../src/modules/dogruadres-inventory/migrations/Migration20261203020000"
import { Migration20261213010000 } from "../../src/modules/dogruadres-inventory/migrations/Migration20261213010000"

type QueryClient = {
  unsafe(sql: string, params?: readonly unknown[]): Promise<any[]>
}

const migrationSql = async (ctor: new (...args: any[]) => any): Promise<string[]> => {
  const statements: string[] = []
  const migration = new ctor()
  migration.addSql = (s: string) => statements.push(s)
  await migration.up()
  return statements
}

const apply = async (client: QueryClient, ctor: new (...args: any[]) => any) => {
  for (const statement of await migrationSql(ctor)) {
    await client.unsafe(statement)
  }
}

async function main() {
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
    throw new Error("REFUSED: target is not the unique disposable PostgreSQL 16 CI service")
  }

  const SQL = (globalThis as any).Bun?.SQL
  if (typeof SQL !== "function") {
    throw new Error("Bun built-in PostgreSQL SQL is not available")
  }
  const db: QueryClient & {
    begin<T>(fn: (tx: QueryClient) => Promise<T>): Promise<T>
    close(): Promise<void>
  } = new SQL(url.toString())

  try {
    await db.begin(async (tx) => {
      // Ensure audit index base table exists if not already migrated in this disposable DB
      const reg = await tx.unsafe(`SELECT to_regclass('da_audit_index_entry') AS tbl`)
      if (!reg[0]?.tbl) {
        await apply(tx, Migration20261018010000)
        await apply(tx, Migration20261130000000)
      }
      await apply(tx, Migration20261203000000)
      await apply(tx, Migration20261203010000)

      const rehberReg = await tx.unsafe(`SELECT to_regclass('da_org_contact') AS tbl`)
      if (!rehberReg[0]?.tbl) {
        await apply(tx, Migration20261202000000)
      }

      const mergeReg = await tx.unsafe(`SELECT to_regclass('da_canonical_product_mapping') AS tbl`)
      if (!mergeReg[0]?.tbl) {
        await apply(tx, Migration20261202010000)
      }

      const invReg = await tx.unsafe(`SELECT to_regclass('da_internal_inventory_item') AS tbl`)
      if (!invReg[0]?.tbl) {
        await apply(tx, Migration20261203020000)
      }
      // #798: extend audit action CHECK (idempotent within rolled-back tx).
      await apply(tx, Migration20261213010000)
    })

    // 1. Verify da_audit_index_entry_source_module_check allows new modules
    const checkRes = await db.unsafe(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'da_audit_index_entry_source_module_check'`
    )
    assert.equal(checkRes.length, 1)
    assert.ok(checkRes[0].def.includes("dogruadres-rehber"))
    assert.ok(checkRes[0].def.includes("dogruadres-catalog-merge"))
    assert.ok(checkRes[0].def.includes("dogruadres-inventory"))

    // 2. Verify pg_advisory_xact_lock, FOR UPDATE, and unique partial indexes
    await db.begin(async (tx) => {
      await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext($1))", ["prod_pg_test_1"])
      await tx.unsafe(
        `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
         VALUES ('dacnt_pg1', 'daorg_pg1', 'daprs_pg1', 'employee', 'Test 1', 'active', 'daprs_owner', 'daprs_owner')`
      )
      // Different organization can link the same person_id independently
      await tx.unsafe(
        `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
         VALUES ('dacnt_pg2', 'daorg_pg2', 'daprs_pg1', 'customer', 'Test 2', 'active', 'daprs_owner2', 'daprs_owner2')`
      )
      // Same organization cannot link the same person_id twice
      await tx.unsafe("SAVEPOINT sp_dup_contact")
      await assert.rejects(
        tx.unsafe(
          `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
           VALUES ('dacnt_pg3', 'daorg_pg1', 'daprs_pg1', 'customer', 'Dup', 'active', 'daprs_owner', 'daprs_owner')`
        )
      )
      await tx.unsafe("ROLLBACK TO SAVEPOINT sp_dup_contact")

      const locked = await tx.unsafe(
        `SELECT id FROM da_org_contact WHERE id = 'dacnt_pg1' AND organization_id = 'daorg_pg1' AND deleted_at IS NULL FOR UPDATE`
      )
      assert.equal(locked.length, 1)

      // Unique partial index on da_canonical_product_mapping
      await tx.unsafe(
        `INSERT INTO da_canonical_product_mapping (id, source_product_id, canonical_product_id, status, merge_reason, merged_by_actor_id, merged_by_person_id, merged_at)
         VALUES ('dacpm_pg1', 'prod_pgY', 'prod_pgX', 'active', 'Test merge', 'usr_1', 'daprs_1', now())`
      )
      await tx.unsafe("SAVEPOINT sp_dup_merge")
      await assert.rejects(
        tx.unsafe(
          `INSERT INTO da_canonical_product_mapping (id, source_product_id, canonical_product_id, status, merge_reason, merged_by_actor_id, merged_by_person_id, merged_at)
           VALUES ('dacpm_pg2', 'prod_pgY', 'prod_pgZ', 'active', 'Dup merge', 'usr_1', 'daprs_1', now())`
        )
      )
      await tx.unsafe("ROLLBACK TO SAVEPOINT sp_dup_merge")

      // 3. Verify da_internal_inventory_item constraints (non-negative qty, unique org+sku, idempotency)
      await tx.unsafe(
        `INSERT INTO da_internal_inventory_item (id, organization_id, sku, title, unit, quantity_on_hand, status, created_by_person_id, updated_by_person_id)
         VALUES ('daii_pg1', 'daorg_pg1', 'SKU-PG-1', 'Test Parça', 'adet', 5, 'active', 'daprs_owner', 'daprs_owner')`
      )
      await tx.unsafe("SAVEPOINT sp_neg_inv")
      await assert.rejects(
        tx.unsafe(
          `UPDATE da_internal_inventory_item SET quantity_on_hand = -1 WHERE id = 'daii_pg1'`
        )
      )
      await tx.unsafe("ROLLBACK TO SAVEPOINT sp_neg_inv")

      await tx.unsafe(
        `INSERT INTO da_internal_inventory_ledger (id, internal_item_id, organization_id, movement_type, delta, balance_after, idempotency_key, reason, actor_person_id, occurred_at)
         VALUES ('dail_pg1', 'daii_pg1', 'daorg_pg1', 'manual_adjust', 2, 7, 'idem_pg_1', 'Test', 'daprs_owner', now())`
      )
      await tx.unsafe("SAVEPOINT sp_dup_idem")
      await assert.rejects(
        tx.unsafe(
          `INSERT INTO da_internal_inventory_ledger (id, internal_item_id, organization_id, movement_type, delta, balance_after, idempotency_key, reason, actor_person_id, occurred_at)
           VALUES ('dail_pg2', 'daii_pg1', 'daorg_pg1', 'manual_adjust', 2, 9, 'idem_pg_1', 'Dup', 'daprs_owner', now())`
        )
      )
      await tx.unsafe("ROLLBACK TO SAVEPOINT sp_dup_idem")

      // 4. #798: transfer-completion audit action accepted by the extended
      // CHECK (Migration20261213010000); unknown actions still rejected.
      await tx.unsafe(
        `INSERT INTO da_inventory_audit_event (id, organization_id, actor_person_id, actor_type, actor_id, role_context, action, target_id, occurred_at, changed_fields)
         VALUES ('daiae_pg1', 'daorg_pg1', 'daprs_owner', 'user', 'usr_1', 'owner', 'inventory.transfer_completed', 'daii_pg1', now(), '{"fields":["transfer_status"]}'::jsonb)`
      )
      await tx.unsafe("SAVEPOINT sp_bad_action")
      await assert.rejects(
        tx.unsafe(
          `INSERT INTO da_inventory_audit_event (id, organization_id, actor_person_id, actor_type, actor_id, role_context, action, target_id, occurred_at, changed_fields)
           VALUES ('daiae_pg2', 'daorg_pg1', 'daprs_owner', 'user', 'usr_1', 'owner', 'inventory.bogus_action', 'daii_pg1', now(), '{}'::jsonb)`
        )
      )
      await tx.unsafe("ROLLBACK TO SAVEPOINT sp_bad_action")
      throw new Error("ROLLBACK_TEST_TX")
    }).catch((err: any) => {
      if (err?.message !== "ROLLBACK_TEST_TX") throw err
    })

    process.stdout.write("PASS real PG16: DA-CAT migrations, advisory locks, and partial indexes\n")
  } finally {
    await db.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
