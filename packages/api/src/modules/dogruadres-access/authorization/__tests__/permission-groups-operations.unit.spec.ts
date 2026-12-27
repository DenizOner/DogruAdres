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
    if (!result) throw new Error("Owner group list unexpectedly denied")
    if (!insert) throw new Error("Lazy Owner group INSERT was not reached")
    const parameters = insert[1]
    if (!parameters) throw new Error("Lazy Owner group INSERT had no parameter array")
    expect(result).toHaveLength(1)
    expect(result[0].system_group_id).toBe("daggrp_owner")
    expect(String(insert[0])).toContain("?::text::jsonb")
    expect(parameters).toHaveLength(5)
    expect(typeof parameters[2]).toBe("string")
    expect(JSON.parse(String(parameters[2]))).toEqual(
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
    if (!result) throw new Error("Normal permission group creation was denied")
    if (!insert) throw new Error("Normal group INSERT was not reached")
    const parameters = insert[1]
    if (!parameters) throw new Error("Normal group INSERT had no parameter array")
    expect(result).toMatchObject({ name: "Destek", is_system_owner_group: false, version: 1 })
    expect(String(insert[0])).toContain("?::text::jsonb")
    expect(parameters).toHaveLength(6)
    expect(parameters[3]).toBe(JSON.stringify(actions))
    expect(JSON.parse(String(parameters[3]))).toEqual(actions)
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
    if (!result) throw new Error("Normal permission group update was denied")
    if (!update) throw new Error("Normal group UPDATE was not reached")
    const parameters = update[1]
    if (!parameters) throw new Error("Normal group UPDATE had no parameter array")
    expect(result).toMatchObject({ id: "daggrp_support", name: "Destek", version: 5 })
    expect(String(update[0])).toContain("actions = ?::text::jsonb")
    expect(parameters).toHaveLength(4)
    expect(parameters[1]).toBe(JSON.stringify(actions))
    expect(JSON.parse(String(parameters[1]))).toEqual(actions)
    expect(manager.flush).toHaveBeenCalledTimes(1)
  })
})


describe("Job Board effective permission projection", () => {
  const membershipId = "daomem_job_board_target"

  function effectiveHarness(target: {id:string;person_id:string;role:string;status:string;protected_owner:boolean},
    execute: (sql:string,parameters?:unknown[])=>Promise<any[]> = async()=>[]) {
    const h = harness(execute)
    ;(h.operations as any).systemGroup = jest.fn(async()=>({id:"daggrp_owner",actions:[],version:1}))
    ;(h.operations as any).resolveTargetMembership = jest.fn(async()=>target)
    return h
  }

  it("includes Job Board catalog actions in the protected Owner breakdown", async () => {
    const h = effectiveHarness({
      id:membershipId,person_id:"daprs_job_owner",role:"owner",status:"active",protected_owner:true,
    })
    const result = await h.operations.personalListEffectivePermissions("synthetic-token",ORG,membershipId,h.context)
    if (!result) throw new Error("Protected Owner effective permission detail was denied")
    const permissions = new Map(result.permissions.map((item:any)=>[item.action,item]))
    for (const action of ["job.listings.manage","job.applications.read","job.applications.manage"]) {
      expect(permissions.get(action)).toMatchObject({allowed:true,source:"owner",personal_mode:null,via_groups:[]})
    }
    expect(h.manager.execute).not.toHaveBeenCalled()
  })

  it("reports all Job Board capabilities as inactive for a revoked membership", async () => {
    const h = effectiveHarness({
      id:membershipId,person_id:"daprs_job_inactive",role:"member",status:"revoked",protected_owner:false,
    })
    const result = await h.operations.personalListEffectivePermissions("synthetic-token",ORG,membershipId,h.context)
    if (!result) throw new Error("Inactive membership detail unexpectedly denied")
    const permissions = new Map(result.permissions.map((item:any)=>[item.action,item]))
    for (const action of ["job.listings.manage","job.applications.read","job.applications.manage"]) {
      expect(permissions.get(action)).toMatchObject({allowed:false,source:"inactive-membership",personal_mode:null,via_groups:[]})
    }
    expect(h.manager.execute).not.toHaveBeenCalled()
  })

  it("applies current Job Board group grants and personal denies in the active membership breakdown", async () => {
    const h = effectiveHarness({
      id:membershipId,person_id:"daprs_job_member",role:"member",status:"active",protected_owner:false,
    },async sql=>{
      if(sql.includes("select action, mode from da_organization_personal_permission")) {
        return [{action:"job.applications.read",mode:"deny"}]
      }
      if(sql.includes("select g.id, g.name, g.actions")) {
        return [{id:"daggrp_job_reader",name:"İlan Okuyucu",actions:["job.listings.manage","job.applications.read","job.applications.read","unregistered.permission"]}]
      }
      throw new Error("Unexpected effective-permission SQL: "+sql)
    })
    const result = await h.operations.personalListEffectivePermissions("synthetic-token",ORG,membershipId,h.context)
    if (!result) throw new Error("Active member effective permission detail was denied")
    const permissions = new Map(result.permissions.map((item:any)=>[item.action,item]))
    expect(permissions.get("job.listings.manage")).toMatchObject({
      allowed:true,source:"group",personal_mode:null,
      via_groups:[{id:"daggrp_job_reader",name:"İlan Okuyucu"}],
    })
    expect(permissions.get("job.applications.read")).toMatchObject({
      allowed:false,source:"personal-deny",personal_mode:"deny",via_groups:[{id:"daggrp_job_reader",name:"İlan Okuyucu"}],
    })
    expect(permissions.get("job.applications.manage")).toMatchObject({
      allowed:false,source:"none",personal_mode:null,via_groups:[],
    })
    expect(h.manager.execute).toHaveBeenCalledTimes(2)
  })
})


describe("single-action effective permission decision", () => {
  const membershipId = "daomem_effective_decision_test"
  const operations = new PermissionGroupOperations({}, async () => [])

  function decisionDb(input: {
    membership?: Array<Record<string, unknown>>
    personal?: Array<Record<string, unknown>>
    groups?: Array<Record<string, unknown>>
  } = {}) {
    const execute = jest.fn(async (sql: string) => {
      if (sql.includes("select m.id, m.organization_id")) {
        return input.membership ?? [{
          id: membershipId, organization_id: ORG, role: "member",
          protected_owner: false, status: "active",
        }]
      }
      if (sql.includes("select mode from da_organization_personal_permission")) {
        return input.personal ?? []
      }
      if (sql.includes("select g.actions from da_organization_permission_group_member")) {
        return input.groups ?? []
      }
      throw new Error("Unexpected effective-permission SQL: " + sql)
    })
    return { execute }
  }

  it("uses the protected-Owner catalog and rejects an unprotected Owner before grant reads", async () => {
    const protectedOwner = decisionDb({
      membership: [{
        id: membershipId, organization_id: ORG, role: "owner",
        protected_owner: true, status: "active",
      }],
      personal: [{ mode: "deny" }],
      groups: [{ actions: [] }],
    })
    await expect(operations.personalEffectivePermission(
      protectedOwner as any, membershipId, "job.applications.read",
    )).resolves.toBe(true)
    expect(protectedOwner.execute).toHaveBeenCalledTimes(1)

    const roleOnlyOwner = decisionDb({
      membership: [{
        id: membershipId, organization_id: ORG, role: "owner",
        protected_owner: false, status: "active",
      }],
    })
    await expect(operations.personalEffectivePermission(
      roleOnlyOwner as any, membershipId, "job.applications.read",
    )).resolves.toBe(false)
    expect(roleOnlyOwner.execute).toHaveBeenCalledTimes(1)
  })

  it("rejects an unrecognized membership role before reading personal or group grants", async () => {
    const db = decisionDb({
      membership: [{
        id: membershipId, organization_id: ORG, role: "guest",
        protected_owner: false, status: "active",
      }],
      personal: [{ mode: "allow" }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      db as any, membershipId, "quote.approve",
    )).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(1)
  })

  it("fails closed on duplicate active personal rows without consulting groups", async () => {
    const db = decisionDb({
      personal: [{ mode: "deny" }, { mode: "allow" }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      db as any, membershipId, "quote.approve",
    )).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(2)
  })

  it("fails closed on a malformed personal mode without consulting groups", async () => {
    const db = decisionDb({
      personal: [{ mode: "corrupt" }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      db as any, membershipId, "quote.approve",
    )).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(2)
  })

  it("lets an explicit personal deny override a group grant", async () => {
    const db = decisionDb({
      personal: [{ mode: "deny" }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      db as any, membershipId, "quote.approve",
    )).resolves.toBe(false)
    expect(db.execute).toHaveBeenCalledTimes(2)
  })

  it("preserves the baseline fallback and grants a delegable action through an active group", async () => {
    const baseline = decisionDb()
    await expect(operations.personalEffectivePermission(
      baseline as any, membershipId, "vehicle.create",
    )).resolves.toBe(true)
    expect(baseline.execute).toHaveBeenCalledTimes(3)

    const groupGrant = decisionDb({
      personal: [{ mode: "inherit" }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      groupGrant as any, membershipId, "quote.approve",
    )).resolves.toBe(true)
    expect(groupGrant.execute).toHaveBeenCalledTimes(3)
  })

  it("allows an explicit personal grant only for a delegable action", async () => {
    const allowed = decisionDb({ personal: [{ mode: "allow" }] })
    await expect(operations.personalEffectivePermission(
      allowed as any, membershipId, "quote.approve",
    )).resolves.toBe(true)

    const nonDelegable = decisionDb({
      personal: [{ mode: "allow" }],
      groups: [{ actions: ["vehicle.delete"] }],
    })
    await expect(operations.personalEffectivePermission(
      nonDelegable as any, membershipId, "vehicle.delete",
    )).resolves.toBe(false)
    expect(nonDelegable.execute).toHaveBeenCalledTimes(2)
  })

  it("treats legacy Admin as a Member only for baseline and explicit audited grants", async () => {
    const adminBaseline = decisionDb({
      membership: [{
        id: membershipId, organization_id: ORG, role: "admin",
        protected_owner: false, status: "active",
      }],
    })
    await expect(operations.personalEffectivePermission(
      adminBaseline as any, membershipId, "vehicle.read",
    )).resolves.toBe(true)

    const adminGrant = decisionDb({
      membership: [{
        id: membershipId, organization_id: ORG, role: "admin",
        protected_owner: false, status: "active",
      }],
      groups: [{ actions: ["quote.approve"] }],
    })
    await expect(operations.personalEffectivePermission(
      adminGrant as any, membershipId, "quote.approve",
    )).resolves.toBe(true)
  })
})
