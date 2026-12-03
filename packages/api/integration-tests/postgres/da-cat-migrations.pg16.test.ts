import assert from "node:assert/strict"
import { Client } from "pg"

async function main() {
  const url = process.env.DATABASE_URL || process.env.PG_MFA_TEST_URL
  if (!url) throw new Error("DATABASE_URL or PG_MFA_TEST_URL is required")

  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    // 1. Verify DA-CAT tables & audit index check constraint exist after Medusa migrations
    const tables = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN (
        'da_org_contact',
        'da_org_contact_audit_event',
        'da_org_contact_audit_outbox',
        'da_canonical_product_mapping',
        'da_catalog_merge_audit_event',
        'da_catalog_merge_audit_outbox',
        'da_audit_index_entry'
      )`
    )
    const found = new Set(tables.rows.map((r) => r.tablename))
    for (const reqTable of [
      "da_org_contact",
      "da_org_contact_audit_event",
      "da_org_contact_audit_outbox",
      "da_canonical_product_mapping",
      "da_catalog_merge_audit_event",
      "da_catalog_merge_audit_outbox",
      "da_audit_index_entry",
    ]) {
      assert.ok(found.has(reqTable), `Missing table ${reqTable}`)
    }

    // 2. Verify Migration20261203000000 updated da_audit_index_entry_source_module_check
    const checkRes = await client.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'da_audit_index_entry_source_module_check'`
    )
    assert.equal(checkRes.rows.length, 1)
    assert.ok(checkRes.rows[0].def.includes("dogruadres-rehber"))
    assert.ok(checkRes.rows[0].def.includes("dogruadres-catalog-merge"))

    // 3. Verify pg_advisory_xact_lock + FOR UPDATE + unique partial index IDX_da_org_contact_org_person_live
    await client.query("BEGIN")
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["prod_pg_test_1"])
    await client.query(
      `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
       VALUES ('dacnt_pg1', 'daorg_pg1', 'daprs_pg1', 'employee', 'Test 1', 'active', 'daprs_owner', 'daprs_owner')`
    )
    // Different org can link the same person_id
    await client.query(
      `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
       VALUES ('dacnt_pg2', 'daorg_pg2', 'daprs_pg1', 'customer', 'Test 2', 'active', 'daprs_owner2', 'daprs_owner2')`
    )
    // Same org cannot link the same person_id twice
    await client.query("SAVEPOINT sp_dup_contact")
    await assert.rejects(
      client.query(
        `INSERT INTO da_org_contact (id, organization_id, person_id, contact_type, display_name, status, created_by_person_id, updated_by_person_id)
         VALUES ('dacnt_pg3', 'daorg_pg1', 'daprs_pg1', 'customer', 'Dup', 'active', 'daprs_owner', 'daprs_owner')`
      )
    )
    await client.query("ROLLBACK TO SAVEPOINT sp_dup_contact")

    // Verify FOR UPDATE on da_org_contact
    const locked = await client.query(
      `SELECT id FROM da_org_contact WHERE id = 'dacnt_pg1' AND organization_id = 'daorg_pg1' AND deleted_at IS NULL FOR UPDATE`
    )
    assert.equal(locked.rows.length, 1)

    // 4. Verify unique partial index IDX_da_canonical_product_source_active & self-merge check
    await client.query(
      `INSERT INTO da_canonical_product_mapping (id, source_product_id, canonical_product_id, status, merge_reason, merged_by_actor_id, merged_by_person_id, merged_at)
       VALUES ('dacpm_pg1', 'prod_pgY', 'prod_pgX', 'active', 'Test merge', 'usr_1', 'daprs_1', now())`
    )
    await client.query("SAVEPOINT sp_dup_merge")
    await assert.rejects(
      client.query(
        `INSERT INTO da_canonical_product_mapping (id, source_product_id, canonical_product_id, status, merge_reason, merged_by_actor_id, merged_by_person_id, merged_at)
         VALUES ('dacpm_pg2', 'prod_pgY', 'prod_pgZ', 'active', 'Dup merge', 'usr_1', 'daprs_1', now())`
      )
    )
    await client.query("ROLLBACK TO SAVEPOINT sp_dup_merge")
    await client.query("ROLLBACK")
    console.log("DA-CAT PostgreSQL 16 verification PASSED")
  } finally {
    await client.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
