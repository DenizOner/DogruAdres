import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import AccessService, { DOGRUADRES_AUDIT_MODULE } from "../service"
import { hashInvitationToken } from "../authorization/security"
import { IdentitySessions } from "../sessions/identity-session"

// Isolated method doubles test context/cardinality/error propagation, NOT SQL
// rollback or the trigger. No module/container/bootstrap/database is initialized.
function fixture() {
  const context = { transactionManager: {
    execute: jest.fn(async(sql:string)=>
      sql.includes("from da_organization where id=? and status='active'")
        ? [{id:"daorg_test"}]
        : sql.includes("from da_organization_membership") && sql.includes("for update")
          ? [{id:"member_target"}]
        : sql.includes("to_regclass('public.da_organization_store_draft_permission')")
          ? [{present:false}]
        : sql.includes("to_regclass('public.da_organization_permission_group_member')")
          ? [{present:false}]
        : sql.includes("to_regclass('public.da_notification_receipt')")
          || sql.includes("to_regclass('public.da_person_notification_preference')")
          ? [{present:false}]
        : sql.includes("m.protected_owner=true")?[{id:"damem_protected"}]:[]),
    flush: jest.fn(async () => undefined)
  } } as unknown as Context
  const service = Object.create(AccessService.prototype) as AccessService
  const audits = jest.fn(async (data: Record<string, unknown>[], _context?: Context) => data.map((event, index) => ({ ...event, id: `audit_${index}` })))
  const outbox = jest.fn(async (data: Record<string, unknown>[], _context?: Context) => data.map((event, index) => ({ ...event, id: `outbox_${index}` })))
  const organizations = jest.fn(async (_data: unknown, _context?: Context) => [{ id: "daorg_test", name: "Test", status: "active" }])
  const memberships = jest.fn(async (data: Record<string, unknown>[], _context?: Context) => data.map((value, index) => ({ ...value, id: `membership_${index}` })))
  const invitation = { id: "invitation_test", organization_id: "daorg_test", role: "member", status: "pending", expires_at: new Date(Date.now() + 60000), recipient_email: "recipient@example.invalid", token_hash: hashInvitationToken("unit-token") }
  Object.assign(service, {
    createAuditEvents: audits, createAuditOutboxes: outbox, createOrganizations: organizations, createMemberships: memberships,
    lockActor_: jest.fn(async () => undefined),
    ensureActorPerson_: jest.fn(async (actor: { actor_id: string }) => ({ id: `person_${actor.actor_id}` })),
    getActiveMembership: jest.fn(async () => ({ id: "owner", role: "owner", status: "active", protected_owner: true })),
    getMembershipInOrganization: jest.fn(async () => ({ id: "member_target", person_id: "target", role: "member", status: "active", protected_owner: false })),
    getOrganization: jest.fn(async () => ({ id: "daorg_test" })), listPeople: jest.fn(async () => [{ id: "daprs_owner" }]),
    updateMemberships: jest.fn(async (data: Record<string, unknown>) => data),
    createInvitations: jest.fn(async () => [invitation]), updateInvitations: jest.fn(async (data: Record<string, unknown>) => ({ ...invitation, ...data })),
    getInvitationInOrganization: jest.fn(async () => invitation),
    listInvitations: jest.fn(async (filter: Record<string, unknown>) =>
      // This fixture represents an invitation newly created in this test. It is
      // not an existing pending link during the preceding create operation.
      filter?.recipient_email ? [] : [invitation]),
    listMemberships: jest.fn(async () => []),
  })
  return { service, context, audits, outbox, organizations, memberships }
}
const actor = { actor_id: "owner", actor_type: "user" }
const provision = (f: ReturnType<typeof fixture>) => f.service.provisionOrganization({ name: "Test", provisioned_by: actor, initial_owners: [actor, { actor_id: "second", actor_type: "user" }] }, f.context)

describe("Foundation canonical audit and outbox persistence contract", () => {
  let oldSecret: string | undefined
  beforeEach(() => { oldSecret = process.env.DOGRUADRES_INVITATION_SECRET; process.env.DOGRUADRES_INVITATION_SECRET = randomBytes(32).toString("hex") })
  afterEach(() => { if (oldSecret === undefined) delete process.env.DOGRUADRES_INVITATION_SECRET; else process.env.DOGRUADRES_INVITATION_SECRET = oldSecret })

  it("writes one provisioning audit plus one per initial Owner, linked one-to-one to outbox", async () => {
    const f = fixture()
    await provision(f)
    expect(f.audits.mock.calls[0][0].map(event => event.action)).toEqual(["organization.provisioned", "organization.owner_assigned", "organization.owner_assigned"])
    expect(f.outbox.mock.calls[0][0].map(row => row.source_audit_event_id)).toEqual(["audit_0", "audit_1", "audit_2"])
    for (const mock of [f.organizations, f.memberships, f.audits, f.outbox]) expect(mock.mock.calls[0][1]).toBe(f.context)
    expect(f.organizations.mock.calls[0][0]).toEqual([{ name: "Test", slug: "test", status: "active" }])
    expect(((f.context as any).transactionManager.execute as jest.Mock).mock.calls.some(([sql]: any[]) => String(sql).includes("pg_advisory_xact_lock(hashtext('da-organization-slug'), 0)"))).toBe(true)
    expect(f.audits.mock.calls[0][0][0].new_values).toMatchObject({ slug: "test" })
  })

  it("issues the next suffix when an applicant slug preference is already taken", async () => {
    const f = fixture()
    const exec = (f.context as any).transactionManager.execute as jest.Mock
    const original = exec.getMockImplementation()
    exec.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("from da_organization where slug=")) return [{ slug: "atlas-x" }]
      return original ? original(sql, params) : []
    })
    try {
      await f.service.provisionOrganization({ name: "Atlas", slug_preference: "atlas-x", provisioned_by: actor, initial_owners: [actor] }, f.context)
      expect(f.organizations.mock.calls[0][0]).toEqual([{ name: "Atlas", slug: "atlas-x-2", status: "active" }])
    } finally { exec.mockImplementation(original) }
  })

  it("skips an already-issued truncated suffix candidate for a taken 60-char preference", async () => {
    const f = fixture()
    const exec = (f.context as any).transactionManager.execute as jest.Mock
    const original = exec.getMockImplementation()
    const preference = "a".repeat(60)
    exec.mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("from da_organization where slug=")) return [{ slug: preference }, { slug: `${"a".repeat(58)}-2` }]
      return original ? original(sql, params) : []
    })
    try {
      await f.service.provisionOrganization({ name: "Atlas", slug_preference: preference, provisioned_by: actor, initial_owners: [actor] }, f.context)
      expect(f.organizations.mock.calls[0][0]).toEqual([{ name: "Atlas", slug: `${"a".repeat(58)}-3`, status: "active" }])
      const slugCall = exec.mock.calls.find(([sql]: any[]) => String(sql).includes("from da_organization where slug="))
      expect(slugCall?.[1]?.[2]).toBe(`${"a".repeat(50)}%`)
    } finally { exec.mockImplementation(original) }
  })

  it("uses the same audit/outbox integration for the other four mutation paths", async () => {
    const f = fixture()
    const input = { organization_id: "daorg_test", actor_person_id: "daprs_owner", actor_type: "user", actor_id: "owner" }
    await f.service.changeMembership({ ...input, membership_id: "member_target", role: "admin" }, f.context)
    await f.service.createOrganizationInvitation({ ...input, email: "recipient@example.invalid", role: "member" }, f.context)
    await f.service.revokeOrganizationInvitation({ ...input, invitation_id: "invitation_test" }, f.context)
    const manager = f.context.transactionManager as any
    const flushCallsBeforeAcceptance = manager.flush.mock.calls.length
    const executeCallsBeforeAcceptance = manager.execute.mock.calls.length
    await f.service.acceptOrganizationInvitation({ token: "unit-token", email: "recipient@example.invalid", email_verified: true, actor }, f.context)
    expect(manager.flush).toHaveBeenCalledTimes(flushCallsBeforeAcceptance + 1)
    const receiptProbeIndex = manager.execute.mock.calls.findIndex(
      ([sql]: any[], index: number) => index >= executeCallsBeforeAcceptance &&
        String(sql).includes("to_regclass('public.da_notification_receipt')")
    )
    expect(receiptProbeIndex).toBeGreaterThanOrEqual(0)
    expect(manager.flush.mock.invocationCallOrder.at(-1)).toBeLessThan(
      manager.execute.mock.invocationCallOrder[receiptProbeIndex]
    )
    expect(f.audits.mock.calls.map(call => call[0][0].action)).toEqual([
      "organization.membership_changed", "organization.invitation_created", "organization.invitation_revoked", "organization.invitation_accepted", "organization.membership_joined",
    ])
    expect(f.outbox).toHaveBeenCalledTimes(5)
    for (const call of [...f.audits.mock.calls, ...f.outbox.mock.calls]) { expect(call[0]).toHaveLength(1); expect(call[1]).toBe(f.context) }
  })

  it("denies accepting an invitation for suspended/deleted/missing Organization before any write",async()=>{
    for(const unavailable of ["suspended","soft-deleted","missing"]){
      const f=fixture()
      const manager=f.context.transactionManager as any
      const original=manager.execute.getMockImplementation()
      manager.execute.mockImplementation(async(sql:string,...rest:unknown[])=>
        sql.includes("from da_organization where id=? and status='active'")
          ? []:original(sql,...rest))
      await expect(f.service.acceptOrganizationInvitation({
        token:"unit-token",email:"recipient@example.invalid",
        email_verified:true,actor
      },f.context)).rejects.toThrow("Invitation Organization is unavailable")
      expect(f.memberships).not.toHaveBeenCalled()
      expect(f.audits).not.toHaveBeenCalled()
      expect(f.outbox).not.toHaveBeenCalled()
      expect((f.service as any).updateInvitations).not.toHaveBeenCalled()
    }
  })

  it("preserves fixed protected Owner organization.read on personal and observer lists",async()=>{
    const previous=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    const owner={id:"daorg_owner",name:"Private Owner Organization",
      membership_id:"damem_owner",role:"owner"}
    const member={id:"daorg_member",name:"Member Organization",
      membership_id:"damem_member",role:"member"}
    const probe=jest.spyOn(IdentitySessions.prototype,"organizations")
      .mockImplementation(async(_token,organizationId)=>
        ({person_id:"daprs_owner",actor_type:"member" as string|undefined,actor_id:"actr_owner" as string|undefined,organizations:
          [owner,member].filter(item=>!organizationId||item.id===organizationId)}))
    const f=fixture()
    const manager=f.context.transactionManager as any
    manager.execute.mockImplementation(async(sql:string)=>
      sql.includes("m.protected_owner=true")?[{id:"damem_owner"}]:[])
    try{
      process.env.DOGRUADRES_OWNER_ROLE_ACTIONS="buyer.purchase"
      const fixedRead=await f.service.personalOrganizations("synthetic-session",undefined,f.context)
      expect(fixedRead?.organizations.map(x=>x.id)).toEqual(["daorg_owner","daorg_member"])
      const fixedReadOne=await f.service.personalOrganizations("synthetic-session","daorg_owner",f.context)
      expect(fixedReadOne?.organizations.map(x=>x.id)).toEqual(["daorg_owner"])
      const observed=await f.service.observePersonalOrganizations("synthetic-session",undefined,f.context)
      expect(observed?.organizations.map(x=>x.id)).toEqual(["daorg_owner","daorg_member"])
      expect(probe).toHaveBeenCalledWith("synthetic-session",undefined,false)
      // Legacy deployment changes cannot narrow the Owner; actual current
      // protected membership proof is still mandatory for each read.
      delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      const allowed=await f.service.personalOrganizations("synthetic-session",undefined,f.context)
      expect(allowed?.organizations.map(x=>x.id)).toEqual(["daorg_owner","daorg_member"])
      manager.execute.mockResolvedValue([])
      const unprotected=await f.service.personalOrganizations("synthetic-session","daorg_owner",f.context)
      expect(unprotected).toBeNull()
    }finally{
      probe.mockRestore()
      if(previous===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=previous
    }
  })

  it("allowlists the envelope and excludes arbitrary before/after values and secrets", async () => {
    const f = fixture()
    const persist = Reflect.get(f.service, "persistAuditEventsWithOutbox_")
    await persist.call(f.service, [{ actor_person_id: "daprs_owner", actor_type: "user", actor_id: "owner", module: DOGRUADRES_AUDIT_MODULE,
      action: "organization.membership_changed", resource: "membership", occurred_at: new Date("2026-10-18T00:00:00.000Z"),
      previous_values: { password: "synthetic-do-not-project" }, new_values: { token: "synthetic-do-not-project", email: "private@example.invalid" } }], f.context)
    const row = f.outbox.mock.calls[0][0][0]
    expect(row).toEqual(expect.objectContaining({ source_module: DOGRUADRES_AUDIT_MODULE, source_audit_event_id: "audit_0", envelope_version: 1, status: "pending" }))
    expect(Object.keys(row.envelope as object).sort()).toEqual(["action", "actor", "occurred_at", "organization_id", "resource", "source_audit_event_id", "source_module", "target_id", "version"])
    expect(JSON.stringify(row)).not.toContain("synthetic-do-not-project")
    expect(JSON.stringify(row)).not.toContain("private@example.invalid")
    expect(JSON.stringify(row)).not.toContain("previous_values")
    expect(JSON.stringify(row)).not.toContain("new_values")
  })

  it("refuses audit/outbox writes without the caller transaction", async () => {
    const f = fixture()
    await expect(Reflect.get(f.service, "persistAuditEventsWithOutbox_").call(f.service, [{}], {})).rejects.toThrow("active transaction")
    expect(f.audits).not.toHaveBeenCalled(); expect(f.outbox).not.toHaveBeenCalled()
  })

  it("propagates a domain failure without writing audit or outbox", async () => {
    const f = fixture(); f.organizations.mockRejectedValueOnce(new Error("synthetic domain failure"))
    await expect(provision(f)).rejects.toThrow("synthetic domain failure")
    expect(f.audits).not.toHaveBeenCalled(); expect(f.outbox).not.toHaveBeenCalled()
  })

  it("propagates audit failure and does not attempt outbox", async () => {
    const f = fixture(); f.audits.mockRejectedValueOnce(new Error("synthetic audit failure"))
    await expect(provision(f)).rejects.toThrow("synthetic audit failure")
    expect(f.outbox).not.toHaveBeenCalled()
  })

  it("propagates outbox failure rather than returning business success", async () => {
    const f = fixture(); f.outbox.mockRejectedValueOnce(new Error("synthetic outbox failure"))
    await expect(provision(f)).rejects.toThrow("synthetic outbox failure")
    expect(f.audits).toHaveBeenCalledTimes(1)
  })

  it("rejects incomplete canonical audit cardinality before outbox", async () => {
    const f = fixture(); f.audits.mockResolvedValueOnce([])
    await expect(provision(f)).rejects.toThrow("audit cardinality")
    expect(f.outbox).not.toHaveBeenCalled()
  })

  it("rejects duplicated canonical IDs before outbox", async () => {
    const f = fixture()
    f.audits.mockImplementationOnce(async data => data.map(event => ({ ...event, id: "duplicate" })))
    await expect(provision(f)).rejects.toThrow("audit cardinality")
    expect(f.outbox).not.toHaveBeenCalled()
  })
  it("rejects incomplete outbox cardinality", async () => {
    const f = fixture(); f.outbox.mockResolvedValueOnce([])
    await expect(provision(f)).rejects.toThrow("outbox cardinality")
  })
})
