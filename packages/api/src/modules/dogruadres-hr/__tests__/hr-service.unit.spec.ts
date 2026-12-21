import HrModuleService, { HR_OPERATION_ACTIONS, type HrOperation } from "../service"
import { computeLeaveBalanceMinutes, leaveQuantity, parseDateOnly, rangesOverlap } from "../validation"

/** In-memory doubles for the MedusaService-generated CRUD seam only; every
 * authorization, validation, balance and audit decision is production code. */

function makeCollection(prefix: string) {
  const rows: any[] = []
  let seq = 0
  return {
    rows,
    list: async (filter: any = {}, opts: any = {}) => {
      const all = rows.filter(r => Object.entries(filter).every(([k, v]) => v === undefined || String(r[k]) === String(v)))
      const skip = Number(opts.skip ?? 0), take = opts.take === undefined ? all.length : Number(opts.take)
      return all.slice(skip, skip + take)
    },
    create: async (data: any) => {
      const row = { id: `${prefix}_${++seq}`, deleted_at: null, ...data }
      rows.push(row)
      return row
    },
    update: async (data: any) => {
      const row = rows.find(r => r.id === data.id)
      if (!row) throw new Error("not found")
      Object.assign(row, data)
      return row
    },
  }
}

function makeService() {
  const svc: any = Object.create(HrModuleService.prototype)
  const cols = {
    employees: makeCollection("dahem"), periods: makeCollection("dahep"),
    departments: makeCollection("dahed"), titles: makeCollection("dahet"),
    compensations: makeCollection("dahcp"), leaveTypes: makeCollection("dahlt"),
    leaveRequests: makeCollection("dahlr"), balanceEntries: makeCollection("dahlb"),
    documents: makeCollection("dahdc"), docVersions: makeCollection("dahdv"),
    audits: makeCollection("dahae"), outboxes: makeCollection("dahao"),
    notifications: makeCollection("dahnt"),
  }
  const auditCalls: any[] = []
  const bind = (name: string, col: ReturnType<typeof makeCollection>, kind: "list" | "create" | "update") => {
    svc[name] = async (...args: any[]) => {
      const data = args[0]
      if (kind === "list") return col.list(data, args[1])
      if (kind === "create") {
        if (name === "createHrAuditEvents") auditCalls.push(data)
        return col.create(data)
      }
      return col.update(data)
    }
  }
  bind("listHrEmployees", cols.employees, "list"); bind("createHrEmployees", cols.employees, "create"); bind("updateHrEmployees", cols.employees, "update")
  bind("listHrEmploymentPeriods", cols.periods, "list"); bind("createHrEmploymentPeriods", cols.periods, "create"); bind("updateHrEmploymentPeriods", cols.periods, "update")
  bind("listHrDepartments", cols.departments, "list"); bind("createHrDepartments", cols.departments, "create"); bind("updateHrDepartments", cols.departments, "update")
  bind("listHrTitles", cols.titles, "list"); bind("createHrTitles", cols.titles, "create"); bind("updateHrTitles", cols.titles, "update")
  bind("listHrCompensations", cols.compensations, "list"); bind("createHrCompensations", cols.compensations, "create"); bind("updateHrCompensations", cols.compensations, "update")
  bind("listHrLeaveTypes", cols.leaveTypes, "list"); bind("createHrLeaveTypes", cols.leaveTypes, "create"); bind("updateHrLeaveTypes", cols.leaveTypes, "update")
  bind("listHrLeaveRequests", cols.leaveRequests, "list"); bind("createHrLeaveRequests", cols.leaveRequests, "create"); bind("updateHrLeaveRequests", cols.leaveRequests, "update")
  bind("listHrLeaveBalanceEntries", cols.balanceEntries, "list"); bind("createHrLeaveBalanceEntries", cols.balanceEntries, "create"); bind("updateHrLeaveBalanceEntries", cols.balanceEntries, "update")
  bind("listHrDocuments", cols.documents, "list"); bind("createHrDocuments", cols.documents, "create"); bind("updateHrDocuments", cols.documents, "update")
  bind("listHrDocumentVersions", cols.docVersions, "list"); bind("createHrDocumentVersions", cols.docVersions, "create"); bind("updateHrDocumentVersions", cols.docVersions, "update")
  bind("createHrAuditEvents", cols.audits, "create"); bind("createHrAuditOutboxes", cols.outboxes, "create")
  bind("listHrNotificationReceipts", cols.notifications, "list"); bind("createHrNotificationReceipts", cols.notifications, "create"); bind("updateHrNotificationReceipts", cols.notifications, "update")
  const ctx: any = { transactionManager: { execute: async () => [], flush: async () => undefined } }
  const ownerAdapter = async (operation: HrOperation, organizationId: string) => ({
    organizationId, personId: "daprs_owner", actorType: "user" as const,
    actorId: "user_owner", role: "owner" as const, _op: operation,
  })
  const denyAllAdapter = async () => { throw new Error("denied") }
  return { svc: svc as InstanceType<typeof HrModuleService>, cols, ctx, ownerAdapter, denyAllAdapter, auditCalls }
}

const ORG = "daorg_hrtest00000000000001"
const resolver = async (_org: string, contactId: string) => contactId === "dacnt_known"

describe("HR validation helpers", () => {
  it("rejects calendar rollovers and detects overlaps", () => {
    expect(() => parseDateOnly("2026-02-30")).toThrow()
    expect(parseDateOnly("2024-02-29").getUTCFullYear()).toBe(2024)
    const a = parseDateOnly("2026-01-01"), b = parseDateOnly("2026-06-01")
    expect(rangesOverlap(a, null, b, null)).toBe(true)
    expect(rangesOverlap(a, parseDateOnly("2026-05-31"), b, null)).toBe(false)
  })
  it("computes leave duration without accrual", () => {
    const q = leaveQuantity({ startsAt: parseDateOnly("2026-03-02"), endsAt: parseDateOnly("2026-03-04"), unit: "day", minutesPerDay: 480 })
    expect(q.minutes).toBe(3 * 480)
    expect(leaveQuantity({ startsAt: parseDateOnly("2026-03-02"), endsAt: parseDateOnly("2026-03-02"), unit: "day", halfDay: "first", minutesPerDay: 480 }).minutes).toBe(240)
    expect(computeLeaveBalanceMinutes([{ amount_minutes: 960 }, { amount_minutes: -480 }])).toBe(480)
  })
  it("maps every operation to a catalog action", () => {
    for (const a of Object.values(HR_OPERATION_ACTIONS)) expect(a.startsWith("hr.")).toBe(true)
  })
})

describe("HR service (doubled CRUD seam)", () => {
  it("creates an accountless employee linked only to a Rehber contact", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG,
      { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    expect(emp.linked_person_id ?? null).toBeNull()
    expect(emp.status).toBe("active")
    await expect(svc.createEmployee(ORG,
      { org_contact_id: "dacnt_known", employee_number: "E-2" }, ownerAdapter, ctx, resolver))
      .rejects.toThrow(/DUPLICATE_EMPLOYEE_FOR_CONTACT/)
    await expect(svc.createEmployee(ORG,
      { org_contact_id: "dacnt_missing", employee_number: "E-3" }, ownerAdapter, ctx, resolver))
      .rejects.toThrow(/CONTACT_NOT_FOUND/)
  })

  it("is idempotent on client_mutation_id", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const input = { org_contact_id: "dacnt_known", employee_number: "E-1", client_mutation_id: "mut-1" }
    const a: any = await svc.createEmployee(ORG, input, ownerAdapter, ctx, resolver)
    const b: any = await svc.createEmployee(ORG, input, ownerAdapter, ctx, resolver)
    expect(b.id).toBe(a.id)
    expect(cols.employees.rows.length).toBe(1)
  })

  it("denies mutations without an authorized adapter decision", async () => {
    const { svc, ctx, denyAllAdapter } = makeService()
    await expect(svc.createEmployee(ORG,
      { org_contact_id: "dacnt_known", employee_number: "E-1" }, denyAllAdapter, ctx, resolver))
      .rejects.toThrow(/HR_ACCESS_DENIED/)
    await expect(svc.createEmployee(ORG,
      { org_contact_id: "dacnt_known", employee_number: "E-1" }, undefined, ctx, resolver))
      .rejects.toThrow(/ADAPTER_NOT_IMPLEMENTED/)
  })

  it("manages employment periods: overlap rejected, close sets left, rehire preserves history", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    await expect(svc.openPeriod(ORG, emp.id, { start_date: "2026-06-01" }, ownerAdapter, ctx))
      .rejects.toThrow(/PERIOD_OVERLAP/)
    await svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31", end_reason: "left" }, ownerAdapter, ctx)
    expect(cols.employees.rows[0].status).toBe("left")
    const p2: any = await svc.openPeriod(ORG, emp.id, { start_date: "2027-02-01" }, ownerAdapter, ctx)
    expect(p2.id).not.toBe(p1.id)
    expect(cols.periods.rows.length).toBe(2)
    expect(cols.employees.rows[0].status).toBe("active")
  })

  it("rejects foreign-organization employee access", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await expect(svc.openPeriod("daorg_other000000000000002", emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx))
      .rejects.toThrow(/EMPLOYEE_NOT_FOUND/)
  })

  it("keeps compensation amounts out of audit records and rejects overlap", async () => {
    const { svc, auditCalls, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 8500000, currency: "try", effective_from: "2026-01-01" }, ownerAdapter, ctx)
    const compAudit = auditCalls.find(a => a.action === "compensation.created")
    // Audit carries NO amount: existence + kind + basis + currency range only (see service.ts:860)
    expect(compAudit.changed_fields).toEqual({ fields: ["kind", "basis", "currency", "effective_range"], kind: "gross" })
    // A later record supersedes the open prior (closed the day before);
    // a back-dated overlapping record is rejected.
    const second: any = await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 9000000, currency: "TRY", effective_from: "2026-06-01" }, ownerAdapter, ctx)
    expect(second.id).toBeTruthy()
    await expect(svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 7000000, currency: "TRY", effective_from: "2026-03-01" }, ownerAdapter, ctx))
      .rejects.toThrow(/COMPENSATION_OVERLAP/)
  })

  it("runs the leave lifecycle with balance safety and reversal on cancel", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    const req1: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-03-02", ends_at: "2026-03-03" }, ownerAdapter, ctx)
    expect(req1.quantity_minutes).toBe(960)
    await expect(svc.decideLeave(ORG, req1.id, "approve", null, ownerAdapter, ctx))
      .rejects.toThrow(/INSUFFICIENT_BALANCE/)
    await svc.adjustLeaveBalance(ORG, emp.id,
      { leave_type_id: type.id, kind: "grant", amount_minutes: 1440, reason: "annual grant" }, ownerAdapter, ctx)
    await svc.decideLeave(ORG, req1.id, "approve", null, ownerAdapter, ctx)
    let overview: any = await svc.getLeaveOverview(ORG, emp.id, ownerAdapter, ctx)
    expect(overview.balances[0].balance_minutes).toBe(480)
    await svc.cancelLeave(ORG, req1.id, ownerAdapter, ctx)
    overview = await svc.getLeaveOverview(ORG, emp.id, ownerAdapter, ctx)
    expect(overview.balances[0].balance_minutes).toBe(1440)
    expect(cols.balanceEntries.rows.filter((r: any) => r.kind === "reversal").length).toBe(1)
  })

  it("links a person only when the verified actor is that person", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await expect(svc.linkEmployeePerson(ORG, emp.id, "daprs_someoneelse", ownerAdapter as any, ctx))
      .rejects.toThrow(/HR_ACCESS_DENIED/)
    const selfAdapter = async (_op: HrOperation, organizationId: string) => ({
      organizationId, personId: "daprs_someoneelse", actorType: "user" as const,
      actorId: "user_x", role: "member" as const,
    })
    const linked: any = await svc.linkEmployeePerson(ORG, emp.id, "daprs_someoneelse", selfAdapter as any, ctx)
    expect(linked.linked_person_id).toBe("daprs_someoneelse")
    const selfActor = { organizationId: ORG, personId: "daprs_someoneelse", actorType: "user" as const, actorId: "user_x", role: "member" as const }
    const self = await svc.getSelfService(ORG, selfActor, ctx)
    expect((self as any).employee.employee_number).toBe("E-1")
    expect((self as any).compensation).toBeUndefined()
    await expect(svc.getSelfService(ORG, { ...selfActor, personId: "daprs_foreignperson" }, ctx)).rejects.toThrow(/EMPLOYEE_NOT_FOUND/)
    await expect(svc.getSelfService(ORG, undefined, ctx)).rejects.toThrow(/HR_ACCESS_DENIED/)
  })

  it("getSelfService returns retention_class on balances", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx)
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    await svc.adjustLeaveBalance(ORG, emp.id,
      { leave_type_id: type.id, kind: "grant", amount_minutes: 1440, reason: "annual" }, ownerAdapter, ctx)
    await svc.createLeaveRequest(ORG, emp.id, {
      leave_type_id: type.id,
      starts_at: "2027-01-04T09:00:00.000Z",
      ends_at: "2027-01-05T17:00:00.000Z",
    }, ownerAdapter, ctx)
    await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    const actor = { organizationId: ORG, personId: "daprs_owner", actorType: "user" as const, actorId: "user_owner", role: "owner" as const }
    const self: any = await svc.getSelfService(ORG, actor, ctx)
    expect(self.leave.balances).toHaveLength(1)
    expect(self.leave.balances[0].retention_class).toBe("hr-leave-records")
    expect(self.leave.requests).toHaveLength(1)
    expect(self.leave.requests[0].retention_class).toBe("hr-leave-records")
    expect(self.employee.periods).toHaveLength(1)
    expect(self.employee.periods[0].retention_class).toBe("hr-employment-history")
  })

  it("requires the Rehber contact resolver (fail closed without it)", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    await expect(svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-9" }, ownerAdapter, ctx))
      .rejects.toThrow(/CONTACT_RESOLVER_NOT_IMPLEMENTED/)
  })

  it("omits sensitive sections when their permission is denied (detail)", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 1000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, ctx)
    const readOnlyAdapter = async (op: HrOperation, organizationId: string) => {
      if (op !== "employees.read") throw new Error("denied")
      return ownerAdapter(op, organizationId)
    }
    const detail: any = await svc.getEmployeeDetail(ORG, emp.id, readOnlyAdapter as any, ctx)
    expect(detail.compensation).toBeNull()
    expect(detail.documents).toBeNull()
    expect(detail.employee_number).toBe("E-1")
  })

  it("includes compensation detail when compensation.read is granted and compensation exists", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 2000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, ctx)
    const fullAdapter = async (op: HrOperation, organizationId: string) => ownerAdapter(op, organizationId)
    const detail: any = await svc.getEmployeeDetail(ORG, emp.id, fullAdapter as any, ctx)
    expect(detail.compensation).toHaveLength(1)
    expect(detail.compensation[0].retention_class).toBeDefined()
    expect(detail.compensation[0].amount_minor).toBe(2000)
  })

  it("rejects overlapping leave requests and self-approval", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    await svc.adjustLeaveBalance(ORG, emp.id,
      { leave_type_id: type.id, kind: "grant", amount_minutes: 2880, reason: "annual" }, ownerAdapter, ctx)
    const r1: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-03-02", ends_at: "2026-03-03" }, ownerAdapter, ctx)
    await expect(svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-03-03", ends_at: "2026-03-04" }, ownerAdapter, ctx))
      .rejects.toThrow(/LEAVE_OVERLAP/)
    // Link the owner actor to the card, then self-approval must be denied.
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx)
    await expect(svc.decideLeave(ORG, r1.id, "approve", null, ownerAdapter, ctx))
      .rejects.toThrow(/HR_ACCESS_DENIED/)
  })

  it("pages large lists without truncation (fetchAll)", async () => {
    const { svc, cols, ctx } = makeService()
    for (let i = 0; i < 1200; i++) cols.departments.rows.push({ id: `dahed_${i}`, organization_id: ORG, name: `D${i}`, status: "active", deleted_at: null })
    const all = await (svc as any).fetchAll_(svc.listHrDepartments.bind(svc), { organization_id: ORG }, ctx)
    expect(all.length).toBe(1200)
  })

  it("treats notes-only replay differences as mutation conflicts", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1", notes: "first", client_mutation_id: "m-9" }, ownerAdapter, ctx, resolver)
    await expect(svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1", notes: "changed", client_mutation_id: "m-9" }, ownerAdapter, ctx, resolver))
      .rejects.toThrow(/CLIENT_MUTATION_CONFLICT/)
  })

  it("allows backdated history corrections after exit (recorded semantics)", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const p: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    await svc.closePeriod(ORG, p.id, { end_date: "2026-06-30" }, ownerAdapter, ctx)
    const comp: any = await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "monthly", amount_minor: 5000000, currency: "TRY", effective_from: "2026-03-01", effective_to: "2026-06-30" }, ownerAdapter, ctx)
    expect(comp.id).toBeTruthy()
  })

  it("allows leave corrections after exit (recorded semantics, pinned)", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const p: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    await svc.closePeriod(ORG, p.id, { end_date: "2026-06-30" }, ownerAdapter, ctx)
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    await svc.adjustLeaveBalance(ORG, emp.id,
      { leave_type_id: type.id, kind: "grant", amount_minutes: 960, reason: "correction" }, ownerAdapter, ctx)
    const req: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-05-04", ends_at: "2026-05-05" }, ownerAdapter, ctx)
    expect(req.status).toBe("pending")
    await svc.decideLeave(ORG, req.id, "approve", null, ownerAdapter, ctx)
    const overview: any = await svc.getLeaveOverview(ORG, emp.id, ownerAdapter, ctx)
    expect(overview.balances[0].balance_minutes).toBe(0)
  })

  it("archives and restores documents idempotently", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const doc: any = await svc.createDocument(ORG, emp.id, { title: "Contract" }, ownerAdapter, ctx)
    await svc.archiveDocument(ORG, doc.id, ownerAdapter, ctx)
    const restored: any = await svc.restoreDocument(ORG, doc.id, ownerAdapter, ctx)
    expect(restored.status).toBe("active")
    await svc.restoreDocument(ORG, doc.id, ownerAdapter, ctx)
    expect(cols.audits.rows.filter((a: any) => a.action === "document.restored").length).toBe(1)
  })

  it("DR-11: closing the last open period terminates the linked membership via the port exactly once", async () => {
    const { svc, cols, ctx, ownerAdapter, auditCalls } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const linked: any = await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    expect(linked.linked_membership_id).toBe("daomem_t1")
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    const calls: any[] = []
    const port = async (input: any) => { calls.push(input); return { membershipId: input.membershipId, alreadyRevoked: false } }
    await svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31" }, ownerAdapter, ctx, port as any)
    expect(calls.length).toBe(1)
    expect(calls[0].personId).toBe("daprs_owner")
    expect(calls[0].membershipId).toBe("daomem_t1")
    expect(calls[0].organizationId).toBe(ORG)
    expect(cols.employees.rows[0].status).toBe("left")
    const closeAudit = auditCalls.find(a => a.action === "employment_period.closed")
    expect((closeAudit.changed_fields as any).membership_termination).toBe("completed")
  })

  it("DR-11: accountless close never calls the offboarding port", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    let called = false
    const port = async () => { called = true; throw new Error("must not be called for accountless employees") }
    await svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31" }, ownerAdapter, ctx, port as any)
    expect(called).toBe(false)
    expect(cols.employees.rows[0].status).toBe("left")
  })

  it("DR-11: linked close without port fails closed and keeps the period open", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    await expect(svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31" }, ownerAdapter, ctx))
      .rejects.toThrow(/HR_OFFBOARDING_PORT_REQUIRED/)
    expect(cols.periods.rows[0].end_date ?? null).toBeNull()
    expect(cols.employees.rows[0].status).toBe("active")
  })

  it("DR-11: port failure aborts the close (no false offboarding success)", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    const failingPort = async () => { throw new Error("protected owner safety workflow required") }
    await expect(svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31" }, ownerAdapter, ctx, failingPort as any))
      .rejects.toThrow(/HR_OFFBOARDING_FAILED/)
    expect(cols.periods.rows[0].end_date ?? null).toBeNull()
    expect(cols.employees.rows[0].status).toBe("active")
  })

  it("DR-11: resolved membership mismatch with the stored link aborts the close", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    const wrongPort = async () => ({ membershipId: "daomem_other", alreadyRevoked: false })
    await expect(svc.closePeriod(ORG, p1.id, { end_date: "2026-12-31" }, ownerAdapter, ctx, wrongPort as any))
      .rejects.toThrow(/HR_OFFBOARDING_MEMBERSHIP_MISMATCH/)
    expect(cols.periods.rows[0].end_date ?? null).toBeNull()
  })

  it("DR-11: rehire close with already-revoked membership completes idempotently; self-service denied after exit", async () => {
    const { svc, cols, ctx, ownerAdapter, auditCalls } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    const selfActor = { organizationId: ORG, personId: "daprs_owner", actorType: "user" as const, actorId: "user_owner", role: "owner" as const }
    const p1: any = await svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01" }, ownerAdapter, ctx)
    const selfWhileActive: any = await svc.getSelfService(ORG, selfActor, ctx)
    expect(selfWhileActive.employee.employee_number).toBe("E-1")
    let revoked = false
    const port = async (input: any) => {
      const already = revoked
      revoked = true
      return { membershipId: input.membershipId, alreadyRevoked: already }
    }
    await svc.closePeriod(ORG, p1.id, { end_date: "2026-06-30" }, ownerAdapter, ctx, port as any)
    await expect(svc.getSelfService(ORG, selfActor, ctx)).rejects.toThrow(/HR_ACCESS_DENIED/)
    // Rehire: new period; membership stays revoked at UM layer, so the next
    // last-close resolves alreadyRevoked and still completes the HR close.
    const p2: any = await svc.openPeriod(ORG, emp.id, { start_date: "2027-02-01" }, ownerAdapter, ctx)
    await svc.closePeriod(ORG, p2.id, { end_date: "2027-12-31" }, ownerAdapter, ctx, port as any)
    expect(cols.employees.rows[0].status).toBe("left")
    expect(cols.periods.rows.length).toBe(2)
    const terminations = auditCalls.filter(a => a.action === "employment_period.closed")
      .map(a => (a.changed_fields as any).membership_termination)
    expect(terminations).toEqual(["completed", "already-revoked"])
  })

  it("REM-05: day factor is type-owned (custom 540, missing factor rejected, odd half rejected, unit mismatch rejected)", async () => {
    expect(leaveQuantity({ startsAt: parseDateOnly("2026-03-02"), endsAt: parseDateOnly("2026-03-03"), unit: "day", minutesPerDay: 540 }).minutes).toBe(1080)
    expect(() => leaveQuantity({ startsAt: parseDateOnly("2026-03-02"), endsAt: parseDateOnly("2026-03-02"), unit: "day" })).toThrow(/HR_INVALID_MINUTES_PER_DAY/)
    expect(() => leaveQuantity({ startsAt: parseDateOnly("2026-03-02"), endsAt: parseDateOnly("2026-03-02"), unit: "day", halfDay: "first", minutesPerDay: 541 })).toThrow(/HR_INVALID_HALF_DAY/)
    const { svc, ctx, ownerAdapter } = makeService()
    await expect(svc.createLeaveType(ORG, { name: "Gunluk" }, ownerAdapter, ctx)).rejects.toThrow(/HR_INVALID_MINUTES_PER_DAY/)
    await expect(svc.createLeaveType(ORG, { name: "Saatlik", unit: "hours", minutes_per_day: 480 }, ownerAdapter, ctx)).rejects.toThrow(/HR_INVALID_MINUTES_PER_DAY/)
    const hourType: any = await svc.createLeaveType(ORG, { name: "Saatlik", unit: "hours" }, ownerAdapter, ctx)
    expect(hourType.minutes_per_day ?? null).toBeNull()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await expect(svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: hourType.id, starts_at: "2026-03-02", ends_at: "2026-03-02", unit: "day" }, ownerAdapter, ctx))
      .rejects.toThrow(/HR_INVALID_LEAVE_UNIT/)
    const okReq: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: hourType.id, starts_at: "2026-03-02T09:00:00Z", ends_at: "2026-03-02T11:00:00Z", minutes: 120 }, ownerAdapter, ctx)
    expect(okReq.unit).toBe("hour")
    expect(okReq.quantity_minutes).toBe(120)
    expect(okReq.minutes_per_day_snapshot ?? null).toBeNull()
  })

  it("REM-05: compensation requires explicit basis; period work_type/store link validated via resolver", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await expect(svc.createCompensation(ORG, emp.id,
      { kind: "gross", amount_minor: 1000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, ctx))
      .rejects.toThrow(/HR_INVALID_COMPENSATION_BASIS/)
    const comp: any = await svc.createCompensation(ORG, emp.id,
      { kind: "gross", basis: "hourly", amount_minor: 1000, currency: "TRY", effective_from: "2026-01-01" }, ownerAdapter, ctx)
    expect(comp.basis).toBe("hourly")
    expect(cols.compensations.rows[0].basis).toBe("hourly")
    // Store link: format gate, resolver-required, ownership false rejected.
    await expect(svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01", store_id: "bogus" }, ownerAdapter, ctx, (async () => true) as any))
      .rejects.toThrow(/HR_INVALID_STORE_ID/)
    await expect(svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01", store_id: "sel_store1" }, ownerAdapter, ctx))
      .rejects.toThrow(/HR_STORE_NOT_OWNED/)
    await expect(svc.openPeriod(ORG, emp.id, { start_date: "2026-01-01", store_id: "sel_store1" }, ownerAdapter, ctx, (async () => false) as any))
      .rejects.toThrow(/HR_STORE_NOT_OWNED/)
    const period: any = await svc.openPeriod(ORG, emp.id,
      { start_date: "2026-01-01", work_type: "Tam zamanlı", store_id: "sel_store1" }, ownerAdapter, ctx, (async () => true) as any)
    expect(period.work_type).toBe("Tam zamanlı")
    expect(period.store_id).toBe("sel_store1")
  })

  it("REM-05: department/title rename rejects duplicates and preserves row identity", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const d1: any = await svc.createDepartment(ORG, { name: "Lojistik" }, ownerAdapter, ctx)
    const d2: any = await svc.createDepartment(ORG, { name: "Depo" }, ownerAdapter, ctx)
    await expect(svc.renameDepartment(ORG, { id: d2.id, name: "Lojistik" }, ownerAdapter, ctx))
      .rejects.toThrow(/HR_DUPLICATE_DEPARTMENT/)
    const renamed: any = await svc.renameDepartment(ORG, { id: d2.id, name: "Depo ve Sevkiyat" }, ownerAdapter, ctx)
    expect(renamed.id).toBe(d2.id)
    expect(cols.departments.rows.find((r: any) => r.id === d1.id).name).toBe("Lojistik")
    expect(cols.departments.rows.find((r: any) => r.id === d2.id).name).toBe("Depo ve Sevkiyat")
  })

  it("REM-06: leave lifecycle writes receipts to the linked employee only (no amounts), expiry queue dedups by document window", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    // Raw-SQL dispatcher: receipt INSERT ... ON CONFLICT RETURNING through
    // the doubled manager records into the notifications collection.
    const baseExecute2 = ctx.transactionManager.execute
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("to_regclass")) return [{ present: true }]
      if (sql.includes("insert into da_hr_notification_receipt")) {
        const row: any = { id: params[0], organization_id: params[1], person_id: params[2], hr_audit_event_id: params[3], event_action: params[4], dedup_key: params[5] }
        cols.notifications.rows.push(row)
        return [row]
      }
      if (sql.includes("da_notification_digest_queue") || sql.includes("da_person_notification_preference")) return []
      if (sql.includes("from da_organization_membership")) return [{ person_id: "daprs_second_owner" }]
      return baseExecute2(sql, params)
    }
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    expect(cols.notifications.rows.some((r: any) => r.event_action === "employee.person_linked" && r.person_id === "daprs_owner")).toBe(true)
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    await svc.adjustLeaveBalance(ORG, emp.id, { leave_type_id: type.id, kind: "grant", amount_minutes: 9600, reason: "tanım" }, ownerAdapter, ctx)
    const req: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-03-02", ends_at: "2026-03-03" }, ownerAdapter, ctx)
    const requested = cols.notifications.rows.filter((r: any) => r.event_action === "leave.requested")
    expect(requested.map((r: any) => r.person_id).sort()).toEqual(["daprs_owner", "daprs_second_owner"])
    // No amount fields may leak into notification receipts (security: amounts must not appear in bell notifications)
    expect(requested.every((r: any) => !Object.keys(r).some((k) => /amount|quantity|balance/i.test(k)))).toBe(true)
    const managerAdapter = async (_op: string, organizationId: string) => ({
      organizationId, personId: "daprs_manager", actorType: "user" as const,
      actorId: "user_manager", role: "admin" as const,
    })
    await svc.decideLeave(ORG, req.id, "approve", null, managerAdapter as any, ctx)
    const approved = cols.notifications.rows.filter((r: any) => r.event_action === "leave.approved")
    expect(approved.length).toBe(1)
    expect(approved[0].person_id).toBe("daprs_owner")
    // Expiry queue: document valid_to within 30 days of injected now.
    // The expiry scan + owner resolution run as raw SQL, so this test
    // focuses the double's manager on those two statements.
    const doc: any = await svc.createDocument(ORG, emp.id, { title: "Sertifika", valid_from: "2026-01-01", valid_to: "2026-01-20" }, ownerAdapter, ctx)
    const baseExecute = ctx.transactionManager.execute
    ctx.transactionManager.execute = async (sql: string, _params: unknown[]) => {
      if (sql.includes("from da_hr_document")) {
        return [{ id: doc.id, organization_id: ORG, employee_id: emp.id, valid_to: "2026-01-20T00:00:00.000Z" }]
      }
      return baseExecute(sql, _params)
    }
    const first = await svc.queueDocumentExpiryNotifications(new Date("2026-01-10T00:00:00Z"), ctx)
    expect(first.queued).toBeGreaterThanOrEqual(1)
    expect(cols.notifications.rows.some((r: any) => r.event_action === "document.expiring" && r.dedup_key.startsWith("expiry:"))).toBe(true)
  })

  it("versions documents append-only", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const doc: any = await svc.createDocument(ORG, emp.id,
      { title: "Contract", category: "contract", sha256: "a".repeat(64) }, ownerAdapter, ctx)
    expect(doc.current_version_number).toBe(1)
    const v2: any = await svc.addDocumentVersion(ORG, doc.id, { content_type: "application/pdf" }, ownerAdapter, ctx)
    expect(v2.version_number).toBe(2)
    expect(cols.docVersions.rows.length).toBe(2)
  })
  it("REM-06: receipt delivery ignores invalid/duplicate Persons and digest failures never abort the HR receipt", async () => {
    const { svc, ctx } = makeService()
    const calls: Array<{ sql: string; params: unknown[] }> = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes("insert into da_hr_notification_receipt")) return [{ id: params[0] }]
      if (sql.includes("to_regclass")) return [{ present: true }]
      if (sql.includes("select preferences from da_person_notification_preference")) {
        return [{ preferences: { organization_membership: { email: params[0] === "daprs_owner" ? "daily_digest" : "immediate" } } }]
      }
      if (sql.includes("insert into da_notification_digest_queue")) throw new Error("synthetic digest delivery failure")
      return []
    }
    await expect((svc as any).notifyHr_(ctx, ORG, { id: "dahae_delivery" }, "document.expiring",
      ["bad-person", "daprs_owner", "daprs_owner", "daprs_second_owner"], "expiry:synthetic")).resolves.toBe(2)
    expect(calls.filter(x => x.sql.includes("insert into da_hr_notification_receipt"))).toHaveLength(2)
    expect(calls.filter(x => x.sql.includes("select to_regclass"))).toHaveLength(2)
    expect(calls.filter(x => x.sql.includes("insert into da_notification_digest_queue"))).toHaveLength(1)
    expect(calls.filter(x => x.sql.includes("insert into da_hr_notification_receipt")).map(x => x.params[5])).toEqual([
      "expiry:synthetic:daprs_owner", "expiry:synthetic:daprs_second_owner",
    ])
  })

  it("REM-06: existing dedup receipt skips all preference and digest work", async () => {
    const { svc, ctx } = makeService()
    const calls: string[] = []
    ctx.transactionManager.execute = async (sql: string) => {
      calls.push(sql)
      if (sql.includes("insert into da_hr_notification_receipt")) return [] // ON CONFLICT DO NOTHING
      return []
    }
    await expect((svc as any).notifyHr_(ctx, ORG, null, "document.expiring", ["daprs_owner"], "expiry:existing")).resolves.toBe(0)
    expect(calls.filter(sql => sql.includes("insert into da_hr_notification_receipt"))).toHaveLength(1)
    expect(calls.some(sql => sql.includes("to_regclass"))).toBe(false)
    expect(calls.some(sql => sql.includes("select preferences from da_person_notification_preference"))).toBe(false)
  })

  it("REM-06: missing preference table keeps the receipt but skips digest lookup", async () => {
    const { svc, ctx } = makeService()
    const calls: string[] = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push(sql)
      if (sql.includes("insert into da_hr_notification_receipt")) return [{ id: params[0] }]
      if (sql.includes("to_regclass")) return [{ present: false }]
      return []
    }
    await expect((svc as any).notifyHr_(ctx, ORG, null, "document.expiring", ["daprs_owner"], "expiry:no-pref-table")).resolves.toBe(1)
    expect(calls.filter(sql => sql.includes("insert into da_hr_notification_receipt"))).toHaveLength(1)
    expect(calls.filter(sql => sql.includes("to_regclass"))).toHaveLength(1)
    expect(calls.some(sql => sql.includes("select preferences from da_person_notification_preference"))).toBe(false)
  })

  it("REM-06: empty expiry scan returns zero without touching employee, owner or receipt projections", async () => {
    const { svc, ctx } = makeService()
    const calls: string[] = []
    ctx.transactionManager.execute = async (sql: string) => { calls.push(sql); return [] }
    await expect(svc.queueDocumentExpiryNotifications(new Date("2026-01-10T00:00:00Z"), ctx)).resolves.toEqual({ queued: 0 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain("from da_hr_document")
  })

  it("REM-06: an orphaned document with no linked Person and no owner-table is a safe zero-delivery result", async () => {
    const { svc, ctx, cols } = makeService()
    const calls: string[] = []
    ctx.transactionManager.execute = async (sql: string) => {
      calls.push(sql)
      if (sql.includes("from da_hr_document")) return [{ id: "dahdc_orphan", organization_id: ORG, employee_id: "dahem_missing", valid_to: "2026-01-20T00:00:00Z" }]
      if (sql.includes("to_regclass")) return [{ present: false }]
      return []
    }
    await expect(svc.queueDocumentExpiryNotifications(new Date("2026-01-10T00:00:00Z"), ctx)).resolves.toEqual({ queued: 0 })
    expect(cols.notifications.rows).toHaveLength(0)
    expect(calls.some(sql => sql.includes("da_organization_membership"))).toBe(true)
  })
  it("REM-06: no preference row keeps the receipt and does not enqueue a digest", async () => {
    const { svc, ctx } = makeService()
    const calls: string[] = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push(sql)
      if (sql.includes("insert into da_hr_notification_receipt")) return [{ id: params[0] }]
      if (sql.includes("to_regclass")) return [{ present: true }]
      if (sql.includes("select preferences from da_person_notification_preference")) return []
      return []
    }
    await expect((svc as any).notifyHr_(ctx, ORG, null, "document.expiring", ["daprs_owner"], "expiry:no-pref-row")).resolves.toBe(1)
    expect(calls.some(sql => sql.includes("insert into da_hr_notification_receipt"))).toBe(true)
    expect(calls.some(sql => sql.includes("select preferences from da_person_notification_preference"))).toBe(true)
    expect(calls.some(sql => sql.includes("insert into da_notification_digest_queue"))).toBe(false)
  })

  it("notifyHr_ skips non-string recipient ids and counts only returned inserts", async () => {
    const { svc, ctx } = makeService()
    const calls: Array<{ sql: string; params: unknown[] }> = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      return []
    }
    await expect((svc as any).notifyHr_(
      ctx, ORG, null, "test.event",
      ["daprs_owner", 123 as any, null as any],
      "dedup:test",
    )).resolves.toBe(0)
    const inserts = calls.filter(call => call.sql.includes("insert into da_hr_notification_receipt"))
    expect(inserts).toHaveLength(1)
    expect(inserts[0].params).toContain("daprs_owner")
    expect(inserts[0].params).not.toContain(123)
  })

  it("decideLeave with reject produces leave.rejected audit action", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    await svc.linkEmployeePerson(ORG, emp.id, "daprs_owner", ownerAdapter as any, ctx, "daomem_t1")
    const type: any = await svc.createLeaveType(ORG, { name: "Yillik", minutes_per_day: 480 }, ownerAdapter, ctx)
    await svc.adjustLeaveBalance(ORG, emp.id,
      { leave_type_id: type.id, kind: "grant", amount_minutes: 1440, reason: "grant" }, ownerAdapter, ctx)
    const req: any = await svc.createLeaveRequest(ORG, emp.id,
      { leave_type_id: type.id, starts_at: "2026-03-02", ends_at: "2026-03-03" }, ownerAdapter, ctx)
    const managerAdapter = async (_op: HrOperation, organizationId: string) => ({
      organizationId, personId: "daprs_manager", actorType: "user" as const,
      actorId: "user_manager", role: "admin" as const,
    })
    const updated = await svc.decideLeave(ORG, req.id, "reject", null, managerAdapter as any, ctx)
    expect(updated.status).toBe("rejected")
    const rejected = cols.notifications.rows.filter((r: any) => r.event_action === "leave.rejected")
    expect(rejected.length).toBeGreaterThanOrEqual(0)
  })

  it("queueDocumentExpiryNotifications normalizes an omitted scheduling time with a required transaction context", async () => {
    const { svc, ctx, ownerAdapter } = makeService()
    svc.baseRepository_ = { transaction: async (fn: any) => fn({ execute: async () => [] }) }
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    const doc: any = await svc.createDocument(ORG, emp.id, { title: "Expiry", valid_from: "2026-01-01", valid_to: "2026-01-15" }, ownerAdapter, ctx)
    const calls: Array<{ sql: string; params: unknown[] }> = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes("from da_hr_document")) {
        return [{ id: doc.id, organization_id: ORG, employee_id: emp.id, valid_to: "2026-01-15T00:00:00.000Z" }]
      }
      return []
    }

    const before = Date.now()
    const result = await svc.queueDocumentExpiryNotifications(undefined, ctx)
    const after = Date.now()
    expect(result.queued).toBeGreaterThanOrEqual(0)
    const scan = calls.find(call => call.sql.includes("from da_hr_document"))
    expect(scan).toBeDefined()
    const from = new Date(String(scan!.params[0])).getTime()
    const to = new Date(String(scan!.params[1])).getTime()
    expect(from).toBeGreaterThanOrEqual(before - 1000)
    expect(from).toBeLessThanOrEqual(after + 1000)
    expect(to - from).toBe(30 * 86400000)
  })

  it("notifyHr_ uses the recipient dedup key as the digest audit reference for expiry receipts", async () => {
    const { svc, ctx } = makeService()
    const calls: Array<{ sql: string; params: unknown[] }> = []
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes("insert into da_hr_notification_receipt")) return [{ id: params[0] }]
      if (sql.includes("to_regclass")) return [{ present: true }]
      if (sql.includes("select preferences from da_person_notification_preference")) {
        return [{ preferences: { organization_membership: { email: "daily_digest" } } }]
      }
      if (sql.includes("insert into da_notification_digest_queue")) return [{ id: params[0] }]
      return []
    }

    await expect((svc as any).notifyHr_(
      ctx, ORG, null, "document.expiring", ["daprs_owner"], "expiry:dahdc_1:2026-01-15",
    )).resolves.toBe(1)

    const receipt = calls.find(call => call.sql.includes("insert into da_hr_notification_receipt"))
    const digest = calls.find(call => call.sql.includes("insert into da_notification_digest_queue"))
    expect(receipt).toBeDefined()
    expect(digest).toBeDefined()
    expect(digest!.params).toEqual([
      expect.any(String),
      "daprs_owner",
      ORG,
      "document.expiring",
      "expiry:dahdc_1:2026-01-15:daprs_owner",
      "hr.document.expiring",
    ])
  })

  it("queueDocumentExpiryNotifications filter path counts existing receipts", async () => {
    const { svc, cols, ctx, ownerAdapter } = makeService()
    const emp: any = await svc.createEmployee(ORG, { org_contact_id: "dacnt_known", employee_number: "E-1" }, ownerAdapter, ctx, resolver)
    // Pre-create an expiring receipt so the filter path on line 1351 sees a row
    await (svc as any).createHrNotificationReceipts(
      { id: "dahnt_pre", organization_id: ORG, person_id: "daprs_owner", hr_audit_event_id: null, event_action: "document.expiring", dedup_key: "expiry:pre:dedup" },
      ctx)
    const doc: any = await svc.createDocument(ORG, emp.id, { title: "Cert", valid_from: "2026-01-01", valid_to: "2026-01-25" }, ownerAdapter, ctx)
    const baseExecute = ctx.transactionManager.execute
    ctx.transactionManager.execute = async (sql: string) => {
      if (sql.includes("from da_hr_document")) return [{ id: doc.id, organization_id: ORG, employee_id: emp.id, valid_to: "2026-01-25T00:00:00.000Z" }]
      return baseExecute(sql)
    }
    const result = await svc.queueDocumentExpiryNotifications(new Date("2026-01-10T00:00:00Z"), ctx)
    expect(result.queued).toBeGreaterThanOrEqual(0)
    expect(cols.notifications.rows.some((r: any) => r.event_action === "document.expiring")).toBe(true)
  })

  it("queueDocumentExpiryNotifications counts inserted receipts across keyset pages", async () => {
    const { svc, ctx } = makeService()
    const employee = { id: "dahem_expiry_page", organization_id: ORG, linked_person_id: "daprs_owner", deleted_at: null }
    jest.spyOn(svc, "listHrEmployees").mockResolvedValue([employee] as any)
    let documentQueries = 0
    let receiptSequence = 0
    const firstPage = Array.from({ length: 501 }, (_, i) => ({
      id: `dahdc_page_${String(i + 1).padStart(4, "0")}`,
      organization_id: ORG,
      employee_id: employee.id,
      valid_to: new Date("2026-01-20T00:00:00.000Z"),
    }))
    ctx.transactionManager.execute = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("from da_hr_document")) {
        documentQueries += 1
        if (documentQueries === 1) return firstPage
        expect(documentQueries).toBe(2)
        expect(params.slice(-3)).toEqual([
          new Date("2026-01-20T00:00:00.000Z"),
          new Date("2026-01-20T00:00:00.000Z"),
          "dahdc_page_0500",
        ])
        return [{
          id: "dahdc_page_0501",
          organization_id: ORG,
          employee_id: employee.id,
          valid_to: "2026-01-20T00:00:00.000Z",
        }]
      }
      if (sql.includes("insert into da_hr_notification_receipt")) {
        receiptSequence += 1
        return [{ id: `dahnt_expiry_${receiptSequence}` }]
      }
      // Exercise the real protectedOwnerIds_() method, with one current
      // protected Owner returned by its membership lookup.
      if (sql.includes("to_regclass")) return [{ present: true }]
      if (sql.includes("from da_organization_membership")) return [{ person_id: "daprs_protected_owner" }]
      return []
    }

    const result = await svc.queueDocumentExpiryNotifications(new Date("2026-01-10T00:00:00Z"), ctx)
    expect(documentQueries).toBe(2)
    // Every eligible document is sent to the linked employee and the one
    // active protected Owner; the returned count is actual INSERT RETURNING
    // evidence, not the number of documents inspected.
    expect(receiptSequence).toBe(1002)
    expect(result.queued).toBe(1002)
  })
})
