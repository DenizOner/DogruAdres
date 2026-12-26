/* eslint-disable @typescript-eslint/no-explicit-any */
import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import { Vehicle, VehicleAuditEvent, VehicleAuditOutbox, VehicleContactLink, VehicleOrderAssignment } from "./models"
import { vehicleValues, changedFields, type VehicleValues } from "./validation"
import { projectVehicleAudit, VEHICLE_SOURCE } from "./audit-envelope"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"

export type VerifiedMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}
export type Operation = "create" | "update" | "delete"
export type VehicleAuthorizationAdapter = (operation: Operation, organizationId: string, context?: Context) => Promise<VerifiedMutation>
// VehicleMutationContext is the plain Medusa Context. Every mutation requires a
// function adapter that freshly resolves the verified actor/Person/Organization/
// membership at call time (Policy A L-point); plain caller-supplied actor
// objects are never accepted (INT-05 seam closure, #761).
export type VehicleMutationContext = Context

const VehicleBaseService = MedusaService({ Vehicle, VehicleAuditEvent, VehicleAuditOutbox, VehicleContactLink, VehicleOrderAssignment }) as unknown as {
  new (...args: any[]): any
}

export default class VehicleModuleService extends VehicleBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  // CLOSED integration boundary: no public mutation entrypoint or caller-supplied
  // attribution is accepted. A reviewed adapter or verified workflow context must
  // resolve verified auth context/current Person/active Organization/membership here
  // immediately before mutation. Tests replace this seam ONLY with doubles.
  //
  // Note: VehicleModuleService is registered as a singleton in Medusa's root Awilix
  // container (medusa-app-loader: asValue). The former setAuthorizationAdapter() pattern
  // stored request-scoped identity on a shared instance field — a concurrency hazard.
  // The adapter is now passed explicitly as a call parameter; no instance state is mutated.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  private assertVehicleActor_(actor: VerifiedMutation, organizationId: string, _operation?: string) {
    // The request-scoped Policy A adapter is the sole authority for the action.
    // Do not re-apply a legacy role shortcut here: current permission groups may
    // explicitly grant vehicle.delete to a Member/Admin, and the L-point has
    // already revalidated that grant while the vehicle row is locked.
    if (actor.organizationId !== organizationId || !actor.personId || !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) || !["owner", "admin", "member"].includes(actor.role)) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }
  }

  private async authorizeMutation_(operation: Operation, organizationId: string, adapter?: VehicleAuthorizationAdapter, context?: VehicleMutationContext): Promise<VerifiedMutation> {
    if (typeof adapter !== "function") {
      throw new Error("VEHICLE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    }
    return adapter(operation, organizationId, context)
  }

  // Generated CRUD is internal persistence infrastructure, NOT an authorized API.
  // This private foundation must not be exposed as a workflow/route before the
  // closed authorization seam above is implemented and independently reviewed.
  @InjectTransactionManager()
  private async mutateVehicle_(operation: Operation, organizationId: string, input: unknown, vehicleId?: string, adapter?: VehicleAuthorizationAdapter,
    @MedusaContext() sharedContext: VehicleMutationContext = {}) {
    if (!sharedContext.transactionManager) throw new Error("VEHICLE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    // #761/GAP-FND-INT-03: pre-lock authorization (Rehber/Inventory pattern) —
    // never disclose record existence or validation errors to unauthorized
    // callers. The L-point check after the lock remains the final decision.
    const preAuth = await this.authorizeMutation_(operation, organizationId, adapter, sharedContext)
    this.assertVehicleActor_(preAuth, organizationId, operation)
    let existing: any
    if (operation !== "create") {
      if (!vehicleId) throw new Error("VEHICLE_NOT_FOUND")
      await manager.execute('SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE', [vehicleId, organizationId])
      const rows = await this.listVehicles({ id: vehicleId, organization_id: organizationId }, { take: 2 }, sharedContext)
      if (rows.length !== 1 || rows[0].deleted_at) throw new Error("VEHICLE_NOT_FOUND")
      existing = rows[0]
    }
    const values = operation === "delete" ? undefined : vehicleValues(input, existing ? this.values_(existing) : undefined)
    // Final current-permission check AFTER lock/validation, BEFORE domain write.
    // ADR-0007 Policy A: adapter() is the L-point — called here, after FOR UPDATE, before write.
    const actor = await this.authorizeMutation_(operation, organizationId, adapter, sharedContext)
    this.assertVehicleActor_(actor, organizationId)
    let vehicle: any
    if (operation === "create") vehicle = await this.createVehicles({ ...values!, organization_id: organizationId }, sharedContext)
    else if (operation === "update") vehicle = await this.updateVehicles({ id: existing.id, ...values! }, sharedContext)
    else { await this.softDeleteVehicles(existing.id, {}, sharedContext); vehicle = existing }
    const action = operation === "create" ? "vehicle.created" : operation === "update" ? "vehicle.updated" : "vehicle.deleted"
    const audit = await this.createVehicleAuditEvents({ module: VEHICLE_SOURCE, organization_id: organizationId,
      actor_person_id: actor.personId, actor_type: actor.actorType, actor_id: actor.actorId, role_context: actor.role,
      action, resource: "vehicle", target_id: vehicle.id, occurred_at: new Date(),
      changed_fields: { fields: operation === "delete" ? ["deleted_at"] : changedFields(existing ? this.values_(existing) : undefined, values!) },
    }, sharedContext)
    if (!audit?.id || audit.target_id !== vehicle.id || audit.organization_id !== organizationId) throw new Error("VEHICLE_AUDIT_CARDINALITY")
    const outbox = await this.createVehicleAuditOutboxes({ source_audit_event_id: audit.id, source_module: VEHICLE_SOURCE,
      envelope_version: 1, envelope: projectVehicleAudit(audit), status: "pending" }, sharedContext)
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("VEHICLE_OUTBOX_CARDINALITY")
    return vehicle
  }

  @InjectTransactionManager()
  async createVehicle(organizationId: string, input: unknown, adapter?: VehicleAuthorizationAdapter, @MedusaContext() sharedContext: VehicleMutationContext = {}) {
    return this.mutateVehicle_("create", organizationId, input, undefined, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async updateVehicle(organizationId: string, vehicleId: string, input: unknown, adapter?: VehicleAuthorizationAdapter, @MedusaContext() sharedContext: VehicleMutationContext = {}) {
    return this.mutateVehicle_("update", organizationId, input, vehicleId, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async deleteVehicle(organizationId: string, vehicleId: string, adapter?: VehicleAuthorizationAdapter, @MedusaContext() sharedContext: VehicleMutationContext = {}) {
    return this.mutateVehicle_("delete", organizationId, {}, vehicleId, adapter, sharedContext)
  }

  async listLiveVehicles(organizationId: string, @MedusaContext() sharedContext: Context = {}) {
    const all: any[] = []
    let skip = 0
    while (true) {
      const batch = await this.listVehicles(
        { organization_id: organizationId, deleted_at: null },
        { take: 100, skip },
        sharedContext
      )
      if (!Array.isArray(batch) || batch.length === 0) break
      all.push(...batch)
      if (batch.length < 100) break
      skip += batch.length
    }
    return all
  }

  /** Read every live and archived vehicle without relying on generated API defaults. */
  async listAllVehicles(organizationId: string, @MedusaContext() sharedContext?: Context) {
    // Normalize the optional request context in the method body.
    // This keeps the fallback explicit and observable to line-based coverage.
    const context = sharedContext ?? {}
    const all: any[] = []
    let skip = 0
    while (true) {
      const batch = await this.listVehicles(
        { organization_id: organizationId },
        { withDeleted: true, order: { created_at: "DESC" }, take: 100, skip },
        context
      )
      if (!Array.isArray(batch) || batch.length === 0) break
      all.push(...batch)
      if (batch.length < 100) break
      skip += batch.length
    }
    return all
  }

  async getLiveVehicle(organizationId: string, vehicleId: string, @MedusaContext() sharedContext: Context = {}) {
    const rows = await this.listVehicles({ id: vehicleId, organization_id: organizationId, deleted_at: null }, { take: 1 }, sharedContext)
    return rows[0] || null
  }

  async listVehicleContactLinks(organizationId: string, vehicleId: string, includeHistory = false, @MedusaContext() sharedContext: Context = {}) {
    const filter: Record<string, unknown> = { organization_id: organizationId, vehicle_id: vehicleId, deleted_at: null }
    if (!includeHistory) filter.unlinked_at = null
    return this.listVehicleContactLinks_(filter, sharedContext)
  }

  private async listVehicleContactLinks_(filter: Record<string, unknown>, sharedContext: Context) {
    const fn = (this as any).listVehicleContactLinksBase
      ? (f: Record<string, unknown>, c: Record<string, unknown>) => (this as any).listVehicleContactLinksBase(f, c, sharedContext)
      : (f: Record<string, unknown>, c: Record<string, unknown>) => super.listVehicleContactLinks(f, c, sharedContext)
    const all: any[] = []
    let skip = 0
    const take = 100
    while (true) {
      const batch = await fn(filter, { take, skip })
      if (!Array.isArray(batch) || batch.length === 0) break
      all.push(...batch)
      if (batch.length < take) break
      skip += batch.length
    }
    return all
  }

  protected listVehicleContactLinksRaw_(
    filter: Record<string, unknown>,
    config: Record<string, unknown>,
    sharedContext: VehicleMutationContext
  ) {
    return super.listVehicleContactLinks(filter, config, sharedContext)
  }

  @InjectTransactionManager()
  async linkContactToVehicle(
    organizationId: string,
    vehicleId: string,
    contactId: string,
    roleLabel: "driver" | "owner" | "manager" | "contact",
    notes: string | null,
    adapter?: VehicleAuthorizationAdapter,
    @MedusaContext() sharedContext: VehicleMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("VEHICLE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params?: unknown[]): Promise<unknown> }
    await manager.execute('SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE', [vehicleId, organizationId])
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertVehicleActor_(actor, organizationId, "update")
    const vehicles = await this.listVehicles({ id: vehicleId, organization_id: organizationId }, { take: 2 }, sharedContext)
    if (vehicles.length !== 1 || vehicles[0].deleted_at) throw new Error("VEHICLE_NOT_FOUND")
    const existing = await this.listVehicleContactLinksRaw_(
      { organization_id: organizationId, vehicle_id: vehicleId, contact_id: contactId, unlinked_at: null, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    const link = existing.length === 1
      ? await this.updateVehicleContactLinks({ id: existing[0].id, role_label: roleLabel, notes }, sharedContext)
      : await this.createVehicleContactLinks({
          organization_id: organizationId,
          vehicle_id: vehicleId,
          contact_id: contactId,
          role_label: roleLabel,
          notes,
          linked_by_person_id: actor.personId,
          unlinked_at: null,
        }, sharedContext)
    const audit = await this.createVehicleAuditEvents({
      module: VEHICLE_SOURCE,
      organization_id: organizationId,
      actor_person_id: actor.personId,
      actor_type: actor.actorType,
      actor_id: actor.actorId,
      role_context: actor.role,
      action: "vehicle.contact_linked",
      resource: "vehicle",
      target_id: vehicleId,
      occurred_at: new Date(),
      changed_fields: { fields: ["contact_links"], contact_id: contactId, role_label: roleLabel },
    }, sharedContext)
    if (!audit?.id || audit.target_id !== vehicleId || audit.organization_id !== organizationId) throw new Error("VEHICLE_AUDIT_CARDINALITY")
    const outbox = await this.createVehicleAuditOutboxes({
      source_audit_event_id: audit.id,
      source_module: VEHICLE_SOURCE,
      envelope_version: 1,
      envelope: projectVehicleAudit(audit),
      status: "pending",
    }, sharedContext)
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("VEHICLE_OUTBOX_CARDINALITY")
    return link
  }

  @InjectTransactionManager()
  async unlinkContactFromVehicle(
    organizationId: string,
    vehicleId: string,
    contactId: string,
    adapter?: VehicleAuthorizationAdapter,
    @MedusaContext() sharedContext: VehicleMutationContext = {},
    expectedLinkId?: string
  ) {
    if (!sharedContext.transactionManager) throw new Error("VEHICLE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params?: unknown[]): Promise<unknown> }
    await manager.execute('SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE', [vehicleId, organizationId])
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertVehicleActor_(actor, organizationId, "update")
    const vehicles = await this.listVehicles({ id: vehicleId, organization_id: organizationId }, { take: 2 }, sharedContext)
    if (vehicles.length !== 1 || vehicles[0].deleted_at) throw new Error("VEHICLE_NOT_FOUND")
    const existing = await this.listVehicleContactLinksRaw_(
      { organization_id: organizationId, vehicle_id: vehicleId, contact_id: contactId, unlinked_at: null, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (existing.length !== 1) throw new Error("VEHICLE_CONTACT_LINK_NOT_FOUND")
    if (expectedLinkId && existing[0].id !== expectedLinkId) return null
    const link = await this.updateVehicleContactLinks({ id: existing[0].id, unlinked_at: new Date() }, sharedContext)
    const audit = await this.createVehicleAuditEvents({
      module: VEHICLE_SOURCE,
      organization_id: organizationId,
      actor_person_id: actor.personId,
      actor_type: actor.actorType,
      actor_id: actor.actorId,
      role_context: actor.role,
      action: "vehicle.contact_unlinked",
      resource: "vehicle",
      target_id: vehicleId,
      occurred_at: new Date(),
      changed_fields: { fields: ["contact_links"], contact_id: contactId },
    }, sharedContext)
    if (!audit?.id || audit.target_id !== vehicleId || audit.organization_id !== organizationId) throw new Error("VEHICLE_AUDIT_CARDINALITY")
    const outbox = await this.createVehicleAuditOutboxes({
      source_audit_event_id: audit.id,
      source_module: VEHICLE_SOURCE,
      envelope_version: 1,
      envelope: projectVehicleAudit(audit),
      status: "pending",
    }, sharedContext)
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("VEHICLE_OUTBOX_CARDINALITY")
    return link
  }

  private async listVehicleOrderAssignments_(filter: Record<string, unknown>, sharedContext: Context) {
    const fn = (this as any).listVehicleOrderAssignmentsBase
      ? (f: Record<string, unknown>, c: Record<string, unknown>) => (this as any).listVehicleOrderAssignmentsBase(f, c, sharedContext)
      : (f: Record<string, unknown>, c: Record<string, unknown>) => super.listVehicleOrderAssignments(f, c, sharedContext)
    const all: any[] = []
    let skip = 0
    const take = 100
    while (true) {
      const batch = await fn(filter, { take, skip })
      if (!Array.isArray(batch) || batch.length === 0) break
      all.push(...batch)
      if (batch.length < take) break
      skip += batch.length
    }
    return all
  }

  async listVehicleOrderAssignments(
    organizationId: string,
    options: { vehicle_id?: string; order_item_id?: string; include_history?: boolean } = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const filter: Record<string, unknown> = { organization_id: organizationId, deleted_at: null }
    if (options.vehicle_id) filter.vehicle_id = options.vehicle_id
    if (options.order_item_id) filter.order_item_id = options.order_item_id
    if (!options.include_history) filter.unassigned_at = null
    return this.listVehicleOrderAssignments_(filter, sharedContext)
  }

  private async recordVehicleAudit_(
    actor: VerifiedMutation,
    organizationId: string,
    vehicleId: string,
    action: "vehicle.order_assigned" | "vehicle.order_unassigned",
    changedFieldsPayload: Record<string, unknown>,
    sharedContext: VehicleMutationContext
  ) {
    const audit = await this.createVehicleAuditEvents({
      module: VEHICLE_SOURCE,
      organization_id: organizationId,
      actor_person_id: actor.personId,
      actor_type: actor.actorType,
      actor_id: actor.actorId,
      role_context: actor.role,
      action,
      resource: "vehicle",
      target_id: vehicleId,
      occurred_at: new Date(),
      changed_fields: changedFieldsPayload,
    }, sharedContext)
    if (!audit?.id || audit.target_id !== vehicleId || audit.organization_id !== organizationId) throw new Error("VEHICLE_AUDIT_CARDINALITY")
    const outbox = await this.createVehicleAuditOutboxes({
      source_audit_event_id: audit.id,
      source_module: VEHICLE_SOURCE,
      envelope_version: 1,
      envelope: projectVehicleAudit(audit),
      status: "pending",
    }, sharedContext)
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("VEHICLE_OUTBOX_CARDINALITY")
  }

  @InjectTransactionManager()
  async assignOrderItemToVehicle(
    input: {
      organizationId: string
      vehicleId: string
      orderGroupId: string
      orderId: string
      orderItemId: string
      quantity: number
      lineItemTotalQuantity: number
      itemTitleSnapshot: string
      orderDisplayIdSnapshot: number | null
      orderStatusSnapshot: string | null
      unitPriceSnapshotTry: string | null
      notes: string | null
    },
    adapter?: VehicleAuthorizationAdapter,
    @MedusaContext() sharedContext: VehicleMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("VEHICLE_TRANSACTION_REQUIRED")
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 ||
        !Number.isSafeInteger(input.lineItemTotalQuantity) || input.lineItemTotalQuantity < 1) {
      throw new Error("VEHICLE_ORDER_QUANTITY_INVALID")
    }
    const manager = sharedContext.transactionManager as { execute(sql: string, params?: unknown[]): Promise<unknown> }
    await manager.execute('SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE', [input.vehicleId, input.organizationId])
    const actor = await this.authorizeMutation_("update", input.organizationId, adapter, sharedContext)
    this.assertVehicleActor_(actor, input.organizationId, "update")
    const vehicles = await this.listVehicles({ id: input.vehicleId, organization_id: input.organizationId }, { take: 2 }, sharedContext)
    if (vehicles.length !== 1 || vehicles[0].deleted_at) throw new Error("VEHICLE_NOT_FOUND")
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_vehicle_order_item'), hashtext(?))`,
      [`${input.organizationId}:${input.orderItemId}`]
    )
    await manager.execute(
      'SELECT id FROM da_vehicle_order_assignment WHERE organization_id = ? AND order_item_id = ? AND deleted_at IS NULL AND unassigned_at IS NULL FOR UPDATE',
      [input.organizationId, input.orderItemId]
    )
    const liveForItem = await this.listVehicleOrderAssignments_(
      { organization_id: input.organizationId, order_item_id: input.orderItemId, unassigned_at: null, deleted_at: null },
      sharedContext
    )
    const otherQty = liveForItem
      .filter((row: any) => row.vehicle_id !== input.vehicleId)
      .reduce((sum: number, row: any) => sum + Number(row.quantity || 0), 0)
    if (otherQty + input.quantity > input.lineItemTotalQuantity) {
      throw new Error("VEHICLE_ORDER_QUANTITY_EXCEEDED")
    }
    const existing = liveForItem.filter((row: any) => row.vehicle_id === input.vehicleId)
    const assignment = existing.length === 1
      ? await this.updateVehicleOrderAssignments({
          // Snapshot fields describe original assignment-time purchase
          // evidence. Quantity updates must not rewrite the historical title,
          // status, order display number, or purchase unit price.
          id: existing[0].id,
          quantity: input.quantity,
          notes: input.notes,
        }, sharedContext)
      : await this.createVehicleOrderAssignments({
          organization_id: input.organizationId,
          vehicle_id: input.vehicleId,
          order_group_id: input.orderGroupId,
          order_id: input.orderId,
          order_item_id: input.orderItemId,
          quantity: input.quantity,
          item_title_snapshot: input.itemTitleSnapshot,
          order_display_id_snapshot: input.orderDisplayIdSnapshot,
          order_status_snapshot: input.orderStatusSnapshot,
          unit_price_snapshot_try: input.unitPriceSnapshotTry,
          notes: input.notes,
          assigned_by_person_id: actor.personId,
          unassigned_at: null,
        }, sharedContext)
    await this.recordVehicleAudit_(actor, input.organizationId, input.vehicleId, "vehicle.order_assigned", {
      fields: ["order_assignments"],
      order_group_id: input.orderGroupId,
      order_id: input.orderId,
      order_item_id: input.orderItemId,
      quantity: input.quantity,
    }, sharedContext)
    return assignment
  }

  @InjectTransactionManager()
  async unassignOrderItemFromVehicle(
    organizationId: string,
    vehicleId: string,
    orderItemId: string,
    adapter?: VehicleAuthorizationAdapter,
    @MedusaContext() sharedContext: VehicleMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("VEHICLE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params?: unknown[]): Promise<unknown> }
    await manager.execute('SELECT id FROM da_vehicle WHERE id = ? AND organization_id = ? FOR UPDATE', [vehicleId, organizationId])
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertVehicleActor_(actor, organizationId, "update")
    // Normal user mutations must not alter historical assignments once a
    // vehicle has been archived. Any future system compensation must use a
    // separately authorized internal path, not this public user mutation.
    const vehicles = await this.listVehicles(
      { id: vehicleId, organization_id: organizationId, deleted_at: null },
      { take: 2 },
      sharedContext
    )
    if (vehicles.length !== 1 || vehicles[0].deleted_at) throw new Error("VEHICLE_NOT_FOUND")
    const existing = await this.listVehicleOrderAssignments_(
      { organization_id: organizationId, vehicle_id: vehicleId, order_item_id: orderItemId, unassigned_at: null, deleted_at: null },
      sharedContext
    )
    if (existing.length !== 1) throw new Error("VEHICLE_ORDER_ASSIGNMENT_NOT_FOUND")
    const updated = await this.updateVehicleOrderAssignments({ id: existing[0].id, unassigned_at: new Date() }, sharedContext)
    await this.recordVehicleAudit_(actor, organizationId, vehicleId, "vehicle.order_unassigned", {
      fields: ["order_assignments"],
      order_item_id: orderItemId,
    }, sharedContext)
    return updated
  }

  private values_(row: any): VehicleValues {
    return { plate: row.plate, plate_key: row.plate_key, vin: row.vin, vin_key: row.vin_key, label: row.label, make: row.make,
      model: row.model, model_year: row.model_year, normalization_version: row.normalization_version }
  }

  private auditDeliveryManager_(context: Context): { execute(sql: string, params?: unknown[]): Promise<any[]> } {
    if (!context.transactionManager) throw new Error("VEHICLE_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as { execute(sql: string, params?: unknown[]): Promise<any[]> }
  }

  @InjectTransactionManager()
  async claimVehicleAuditOutbox(@MedusaContext() context: Context = {}): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_vehicle_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_vehicle_audit_outbox" o
       SET "attempt_count" = LEAST(o."attempt_count" + 1, 5),
           "lease_token" = ?,
           "lease_expires_at" = now() + interval '60 seconds',
           "updated_at" = now()
       FROM candidate c
       WHERE o."id" = c."id"
       RETURNING o."id", o."attempt_count", c."previous_attempt"`,
      [token]
    )
    if (!rows?.length) return null
    const attempt = Number(rows[0].attempt_count)
    const previousAttempt = Number(rows[0].previous_attempt)
    return { id: String(rows[0].id), leaseToken: token, attempt, reconcileOnly: previousAttempt >= 5 }
  }

  @InjectTransactionManager()
  async readClaimedVehicleAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_vehicle_audit_outbox" o
       LEFT JOIN "da_vehicle_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeVehicleAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_vehicle_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferVehicleAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_vehicle_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineVehicleAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_vehicle_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}