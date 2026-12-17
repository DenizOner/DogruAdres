import { PermissionGroupOperations } from "../permission-groups"

const ORG = "daorg_coverage_test"
const OWNER = {
  current: {
    person_id: "daprs_coverage_owner",
    actor_type: "user",
    actor_id: "usr_coverage_owner",
  },
}

function harness(execute: (sql: string, parameters?: unknown[]) => Promise<any[]> = async () => []) {
  const manager = {
    execute: jest.fn(execute),
    flush: jest.fn(async () => undefined),
  }
  const persistAuditEventsWithOutbox = jest.fn(async () => [{ id: "daaud_coverage_test" }])
  const operations = new PermissionGroupOperations({}, persistAuditEventsWithOutbox)
  const context = { transactionManager: manager } as any

  // The goal is to cover the SQL construction/parameter binding in this
  // operation module. Authorization remains covered by its dedicated unit
  // and native PG16 suites; this test does not claim authorization proof.
  ;(operations as any).requireProtectedOwner = jest.fn(async () => OWNER)
  ;(operations as any).lockOrg = jest.fn(async () => undefined)

  return { manager, operations, context, persistAuditEventsWithOutbox }
}

describe("PermissionGroupOperations JSONB parameter bindings", () => {
  it("lazily seeds the Owner action array as one serialized JSONB parameter", async () => {
    let ownerLookups = 0
    const { manager, operations, context } = harness(async (sql) => {
      if (sql.includes("pg_advisory_xact_lock")) return []
      if (sql.includes("select id, actions, version from da_organization_permission_group")) {
        ownerLookups += 1
        return ownerLookups === 1
          ? []
          : [{ id: "daggrp_owner", actions: ["buyer.purchase", "membership.manage"], version: 1 }]
      }
      if (sql.includes("insert into da_organization_permission_group")) return []
      if (sql.includes("select g.id, g.name")) {
        return [{
          id: "daggrp_owner",
          name: "Owner",
          is_system_owner_group: true,
          actions: ["buyer.purchase", "membership.manage"],
          version: 1,
          member_count: 0,
          member_membership_ids: [],
        }]
      }
      throw new Error("Unexpected SQL in Owner-group coverage test: " + sql)
    })

    const result = await operations.personalListPermissionGroups("synthetic-token", ORG, context)
    const insert = manager.execute.mock.calls.find(([sql]) =>
      String(sql).includes("insert into da_organization_permission_group")
    )
    expect(result).toHaveLength(1)
    expect(result[0].system_group_id).toBe("daggrp_owner")
    expect(insert).toBeDefined()
    expect(String(insert?.[0])).toContain("?::text::jsonb")
    expect(insert?.[1]).toHaveLength(5)
    expect(typeof insert?.[1][2]).toBe("string")
    expect(JSON.parse(String(insert?.[1][2]))).toEqual(
      expect.arrayContaining(["buyer.purchase", "membership.manage"])
    )
  })

  it("creates a normal group with the action array serialized into one JSONB parameter", async () => {
    const { manager, operations, context } = harness(async (sql) => {
      if (sql.includes("insert into da_security_outbox")) return []
      if (sql.includes("select id from da_organization_permission_group")) return []
      if (sql.includes("insert into da_organization_permission_group")) return []
      throw new Error("Unexpected SQL in create-group coverage test: " + sql)
    })
    ;(operations as any).systemGroup = jest.fn(async () => ({
      id: "daggrp_owner",
      actions: ["buyer.purchase", "membership.manage"],
      version: 1,
    }))

    const actions = ["vehicle.create", "quote.read"]
    const result = await operations.personalCreatePermissionGroup(
      "synthetic-token",
      { organization_id: ORG, name: "Destek", actions: actions as any },
      context
    )
    const insert = manager.execute.mock.calls.find(([sql]) =>
      String(sql).includes("insert into da_organization_permission_group")
    )
    expect(result).toMatchObject({ name: "Destek", is_system_owner_group: false, version: 1 })
    expect(insert).toBeDefined()
    expect(String(insert?.[0])).toContain("?::text::jsonb")
    expect(insert?.[1]).toHaveLength(6)
    expect(insert?.[1][3]).toBe(JSON.stringify(actions))
    expect(JSON.parse(String(insert?.[1][3]))).toEqual(actions)
    expect(manager.flush).toHaveBeenCalledTimes(1)
  })

  it("updates a normal group with the action array serialized into one JSONB parameter", async () => {
    const { manager, operations, context } = harness(async (sql) => {
      if (sql.includes("insert into da_security_outbox")) return []
      if (sql.includes("update da_organization_permission_group")) return []
      throw new Error("Unexpected SQL in update-group coverage test: " + sql)
    })
    ;(operations as any).groupRow = jest.fn(async () => ({
      id: "daggrp_support",
      organization_id: ORG,
      name: "Destek",
      is_system_owner_group: false,
      actions: ["vehicle.read"],
      version: 4,
    }))

    const actions = ["vehicle.read", "quote.read"]
    const result = await operations.personalUpdatePermissionGroup(
      "synthetic-token",
      {
        organization_id: ORG,
        group_id: "daggrp_support",
        actions: actions as any,
        expected_version: 4,
      },
      context
    )
    const update = manager.execute.mock.calls.find(([sql]) =>
      String(sql).includes("update da_organization_permission_group")
    )
    expect(result).toMatchObject({ id: "daggrp_support", name: "Destek", version: 5 })
    expect(update).toBeDefined()
    expect(String(update?.[0])).toContain("actions = ?::text::jsonb")
    expect(update?.[1]).toHaveLength(4)
    expect(update?.[1][1]).toBe(JSON.stringify(actions))
    expect(JSON.parse(String(update?.[1][1]))).toEqual(actions)
    expect(manager.flush).toHaveBeenCalledTimes(1)
  })
})
