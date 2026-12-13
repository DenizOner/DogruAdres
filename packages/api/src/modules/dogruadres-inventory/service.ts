import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import {
  InternalInventoryItem,
  InternalInventoryLedger,
  InventoryAuditEvent,
  InventoryAuditOutbox,
} from "./models"
import {
  validateAdjustInventory,
  validateCreateInventoryItem,
  validateTransferToOffer,
} from "./validation"
import { INVENTORY_SOURCE, projectInventoryAudit } from "./audit-envelope"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"

export type VerifiedInventoryMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}

export type InventoryOperation = "create" | "adjust" | "transfer_to_offer" | "compensate_transfer"

export type InventoryAuthorizationAdapter = (
  operation: InventoryOperation,
  organizationId: string,
  context?: Context
) => Promise<VerifiedInventoryMutation>

export type InventoryMutationContext = Context

const InventoryBaseService = MedusaService({
  InternalInventoryItem,
  InternalInventoryLedger,
  InventoryAuditEvent,
  InventoryAuditOutbox,
}) as unknown as {
  new (...args: any[]): any
}

export default class InventoryModuleService extends InventoryBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  private async authorizeMutation_(
    operation: InventoryOperation,
    organizationId: string,
    adapter?: InventoryAuthorizationAdapter,
    context?: InventoryMutationContext
  ): Promise<VerifiedInventoryMutation> {
    if (typeof adapter !== "function") {
      throw new Error("INVENTORY_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    }
    return adapter(operation, organizationId, context)
  }

  private assertActorValid(actor: VerifiedInventoryMutation, organizationId: string) {
    if (
      actor.organizationId !== organizationId ||
      !actor.personId ||
      !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)
    ) {
      throw new Error("INVENTORY_ACCESS_DENIED")
    }
  }

  private async writeAuditAndOutbox_(
    organizationId: string,
    actor: VerifiedInventoryMutation,
    action:
      | "inventory.created"
      | "inventory.adjusted"
      | "inventory.transferred_to_offer"
      | "inventory.transfer_compensated"
      | "inventory.transfer_completed",
    targetId: string,
    changedFields: string[],
    sharedContext: Context
  ) {
    const audit = await this.createInventoryAuditEvents(
      {
        module: INVENTORY_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action,
        resource: "internal_inventory_item",
        target_id: targetId,
        occurred_at: new Date(),
        changed_fields: { fields: changedFields },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== targetId || audit.organization_id !== organizationId) {
      throw new Error("INVENTORY_AUDIT_CARDINALITY")
    }
    const outbox = await this.createInventoryAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: INVENTORY_SOURCE,
        envelope_version: 1,
        envelope: projectInventoryAudit(audit),
        status: "pending",
      },
      sharedContext
    )
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("INVENTORY_OUTBOX_CARDINALITY")
    }
  }

  @InjectTransactionManager()
  async createItem(
    organizationId: string,
    input: unknown,
    adapter?: InventoryAuthorizationAdapter,
    @MedusaContext() sharedContext: InventoryMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("INVENTORY_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }

    const preAuth = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    this.assertActorValid(preAuth, organizationId)

    const values = validateCreateInventoryItem(input)
    await manager.execute(`SELECT pg_advisory_xact_lock(hashtext(?))`, [
      `${organizationId}:${values.sku}`,
    ])

    const actor = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    this.assertActorValid(actor, organizationId)

    const dup = await this.listInternalInventoryItems(
      { organization_id: organizationId, sku: values.sku, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (dup.length > 0) {
      throw new Error("INVENTORY_SKU_ALREADY_EXISTS")
    }

    const item = await this.createInternalInventoryItems(
      {
        ...values,
        organization_id: organizationId,
        created_by_person_id: actor.personId,
        updated_by_person_id: actor.personId,
      },
      sharedContext
    )

    if (values.quantity_on_hand > 0) {
      await this.createInternalInventoryLedgers(
        {
          internal_item_id: item.id,
          organization_id: organizationId,
          movement_type: "initial",
          delta: values.quantity_on_hand,
          balance_after: values.quantity_on_hand,
          reason: "İlk iç stok girişi",
          actor_person_id: actor.personId,
          occurred_at: new Date(),
        },
        sharedContext
      )
    }

    await this.writeAuditAndOutbox_(
      organizationId,
      actor,
      "inventory.created",
      item.id,
      ["sku", "title", "unit", "quantity_on_hand"],
      sharedContext
    )
    return item
  }

  @InjectTransactionManager()
  async adjustQuantity(
    organizationId: string,
    itemId: string,
    input: unknown,
    adapter?: InventoryAuthorizationAdapter,
    @MedusaContext() sharedContext: InventoryMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("INVENTORY_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }

    const preAuth = await this.authorizeMutation_("adjust", organizationId, adapter, sharedContext)
    this.assertActorValid(preAuth, organizationId)

    const { delta, reason, idempotency_key } = validateAdjustInventory(input)

    await manager.execute(`SELECT pg_advisory_xact_lock(hashtext(?))`, [
      `${organizationId}:${itemId}`,
    ])
    await manager.execute(
      `SELECT id FROM da_internal_inventory_item WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [itemId, organizationId]
    )

    const actor = await this.authorizeMutation_("adjust", organizationId, adapter, sharedContext)
    this.assertActorValid(actor, organizationId)

    const fingerprint = JSON.stringify({ op: "adjust", itemId, delta })
    if (idempotency_key) {
      const existingLedger = await this.listInternalInventoryLedgers(
        { organization_id: organizationId, idempotency_key, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      if (existingLedger.length > 0) {
        if (existingLedger[0].request_fingerprint && existingLedger[0].request_fingerprint !== fingerprint) {
          throw new Error("INVENTORY_IDEMPOTENCY_CONFLICT")
        }
        const rows = await this.listInternalInventoryItems(
          { id: itemId, organization_id: organizationId, deleted_at: null },
          { take: 1 },
          sharedContext
        )
        return { item: rows[0], ledger: existingLedger[0], idempotent_replay: true }
      }
    }

    const rows = await this.listInternalInventoryItems(
      { id: itemId, organization_id: organizationId, deleted_at: null },
      { take: 2 },
      sharedContext
    )
    if (rows.length !== 1) throw new Error("INVENTORY_ITEM_NOT_FOUND")
    const existing = rows[0]

    const nextQty = Number(existing.quantity_on_hand) + delta
    if (nextQty < 0) throw new Error("INVENTORY_INSUFFICIENT_STOCK")

    const updated = await this.updateInternalInventoryItems(
      {
        id: existing.id,
        quantity_on_hand: nextQty,
        updated_by_person_id: actor.personId,
      },
      sharedContext
    )

    const ledger = await this.createInternalInventoryLedgers(
      {
        internal_item_id: existing.id,
        organization_id: organizationId,
        movement_type: "manual_adjust",
        delta,
        balance_after: nextQty,
        idempotency_key: idempotency_key ?? null,
        request_fingerprint: idempotency_key ? fingerprint : null,
        reason,
        actor_person_id: actor.personId,
        occurred_at: new Date(),
      },
      sharedContext
    )

    await this.writeAuditAndOutbox_(
      organizationId,
      actor,
      "inventory.adjusted",
      existing.id,
      ["quantity_on_hand"],
      sharedContext
    )
    return { item: updated, ledger, idempotent_replay: false }
  }

  @InjectTransactionManager()
  async reserveInternalForOfferTransfer(
    organizationId: string,
    itemId: string,
    input: unknown,
    adapter?: InventoryAuthorizationAdapter,
    @MedusaContext() sharedContext: InventoryMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("INVENTORY_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }

    const preAuth = await this.authorizeMutation_(
      "transfer_to_offer",
      organizationId,
      adapter,
      sharedContext
    )
    this.assertActorValid(preAuth, organizationId)

    const { seller_id, offer_id, quantity, reason, idempotency_key } =
      validateTransferToOffer(input)

    await manager.execute(`SELECT pg_advisory_xact_lock(hashtext(?))`, [
      `${organizationId}:${itemId}`,
    ])
    await manager.execute(
      `SELECT id FROM da_internal_inventory_item WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [itemId, organizationId]
    )

    const actor = await this.authorizeMutation_(
      "transfer_to_offer",
      organizationId,
      adapter,
      sharedContext
    )
    this.assertActorValid(actor, organizationId)

    const fingerprint = JSON.stringify({
      op: "transfer",
      itemId,
      seller_id,
      offer_id,
      quantity,
    })
    if (idempotency_key) {
      const existingLedger = await this.listInternalInventoryLedgers(
        { organization_id: organizationId, idempotency_key, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      if (existingLedger.length > 0) {
        const prev = existingLedger[0]
        if (prev.request_fingerprint && prev.request_fingerprint !== fingerprint) {
          throw new Error("INVENTORY_IDEMPOTENCY_CONFLICT")
        }
        if (prev.transfer_status === "compensated") {
          throw new Error("INVENTORY_TRANSFER_ALREADY_COMPENSATED")
        }
        if (prev.transfer_status !== "completed") {
          throw new Error("INVENTORY_TRANSFER_PENDING")
        }
        const rows = await this.listInternalInventoryItems(
          { id: itemId, organization_id: organizationId, deleted_at: null },
          { take: 1 },
          sharedContext
        )
        return { item: rows[0], ledger: prev, actor, idempotent_replay: true }
      }
    }

    const rows = await this.listInternalInventoryItems(
      { id: itemId, organization_id: organizationId, deleted_at: null },
      { take: 2 },
      sharedContext
    )
    if (rows.length !== 1) throw new Error("INVENTORY_ITEM_NOT_FOUND")
    const existing = rows[0]

    const nextQty = Number(existing.quantity_on_hand) - quantity
    if (nextQty < 0) throw new Error("INVENTORY_INSUFFICIENT_STOCK")

    const updated = await this.updateInternalInventoryItems(
      {
        id: existing.id,
        quantity_on_hand: nextQty,
        updated_by_person_id: actor.personId,
      },
      sharedContext
    )

    const ledger = await this.createInternalInventoryLedgers(
      {
        internal_item_id: existing.id,
        organization_id: organizationId,
        movement_type: "transfer_to_offer",
        delta: -quantity,
        balance_after: nextQty,
        target_seller_id: seller_id,
        target_offer_id: offer_id,
        transfer_status: "reserved",
        idempotency_key: idempotency_key ?? null,
        request_fingerprint: idempotency_key ? fingerprint : null,
        reason,
        actor_person_id: actor.personId,
        occurred_at: new Date(),
      },
      sharedContext
    )

    await this.writeAuditAndOutbox_(
      organizationId,
      actor,
      "inventory.transferred_to_offer",
      existing.id,
      ["quantity_on_hand"],
      sharedContext
    )
    return { item: updated, ledger, actor, idempotent_replay: false }
  }

  @InjectTransactionManager()
  async completeOfferTransfer(
    organizationId: string,
    ledgerId: string,
    actor: VerifiedInventoryMutation,
    adapter?: InventoryAuthorizationAdapter,
    @MedusaContext() sharedContext: InventoryMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("INVENTORY_TRANSACTION_REQUIRED")
    // #761/INT-05: the captured reserve actor only pre-validates shape. The
    // completion transition requires a FRESH adapter decision after the
    // ledger lock (mirrors compensateOfferTransfer), so a revocation between
    // reserve and completion fails closed. Plain actor objects are never
    // sufficient authority on their own.
    this.assertActorValid(actor, organizationId)
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    await manager.execute(
      `SELECT id FROM da_internal_inventory_ledger WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [ledgerId, organizationId]
    )
    const rows = await this.listInternalInventoryLedgers(
      { id: ledgerId, organization_id: organizationId, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (rows.length !== 1) throw new Error("INVENTORY_LEDGER_NOT_FOUND")
    if (rows[0].transfer_status !== "reserved") return rows[0]
    const freshActor = await this.authorizeMutation_("transfer_to_offer", organizationId, adapter, sharedContext)
    this.assertActorValid(freshActor, organizationId)
    // #798: the completion flip is a canonical mutation — same-transaction
    // audit+outbox (replay returns above without a second audit).
    const completed = await this.updateInternalInventoryLedgers(
      { id: ledgerId, transfer_status: "completed" },
      sharedContext
    )
    await this.writeAuditAndOutbox_(
      organizationId,
      freshActor,
      "inventory.transfer_completed",
      rows[0].internal_item_id,
      ["transfer_status"],
      sharedContext
    )
    return completed
  }

  @InjectTransactionManager()
  async compensateOfferTransfer(
    organizationId: string,
    itemId: string,
    ledgerId: string,
    quantity: number,
    sellerId: string,
    offerId: string,
    actor: VerifiedInventoryMutation,
    adapter?: InventoryAuthorizationAdapter,
    @MedusaContext() sharedContext: InventoryMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("INVENTORY_TRANSACTION_REQUIRED")
    this.assertActorValid(actor, organizationId)
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    await manager.execute(`SELECT pg_advisory_xact_lock(hashtext(?))`, [
      `${organizationId}:${itemId}`,
    ])
    await manager.execute(
      `SELECT id FROM da_internal_inventory_ledger WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [ledgerId, organizationId]
    )
    const ledgerRows = await this.listInternalInventoryLedgers(
      { id: ledgerId, organization_id: organizationId, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (ledgerRows.length !== 1) throw new Error("INVENTORY_LEDGER_NOT_FOUND")
    if (ledgerRows[0].transfer_status !== "reserved") {
      const currentRows = await this.listInternalInventoryItems(
        { id: itemId, organization_id: organizationId, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      return currentRows[0] ?? null
    }

    // #761/GAP-FND-INT-04: fresh L-point AFTER the ledger lock. The captured
    // reserve actor only pre-validates shape; revocation between reserve and
    // compensation must be observed by this fresh adapter decision.
    const freshActor = await this.authorizeMutation_("compensate_transfer", organizationId, adapter, sharedContext)
    this.assertActorValid(freshActor, organizationId)

    await manager.execute(
      `SELECT id FROM da_internal_inventory_item WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [itemId, organizationId]
    )

    const rows = await this.listInternalInventoryItems(
      { id: itemId, organization_id: organizationId, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (rows.length !== 1) throw new Error("INVENTORY_ITEM_NOT_FOUND")
    const existing = rows[0]
    const nextQty = Number(existing.quantity_on_hand) + quantity

    await this.updateInternalInventoryLedgers(
      { id: ledgerId, transfer_status: "compensated" },
      sharedContext
    )

    const updated = await this.updateInternalInventoryItems(
      {
        id: existing.id,
        quantity_on_hand: nextQty,
        updated_by_person_id: freshActor.personId,
      },
      sharedContext
    )
    await this.createInternalInventoryLedgers(
      {
        internal_item_id: existing.id,
        organization_id: organizationId,
        movement_type: "transfer_compensate",
        delta: quantity,
        balance_after: nextQty,
        target_seller_id: sellerId,
        target_offer_id: offerId,
        reason: "Teklif stok artışı başarısız olduğu için iç stok geri yüklendi",
        actor_person_id: freshActor.personId,
        occurred_at: new Date(),
      },
      sharedContext
    )
    await this.writeAuditAndOutbox_(
      organizationId,
      freshActor,
      "inventory.transfer_compensated",
      existing.id,
      ["quantity_on_hand"],
      sharedContext
    )
    return updated
  }

  async listLiveItems(organizationId: string, @MedusaContext() sharedContext: Context = {}) {
    const all: any[] = []
    const pageSize = 100
    for (let skip = 0; ; skip += pageSize) {
      const batch = await this.listInternalInventoryItems(
        { organization_id: organizationId, deleted_at: null },
        { take: pageSize, skip, order: { created_at: "DESC", id: "ASC" } },
        sharedContext
      )
      if (Array.isArray(batch)) all.push(...batch)
      if (!Array.isArray(batch) || batch.length < pageSize) break
    }
    return all
  }

  private auditDeliveryManager_(context: Context): {
    execute(sql: string, params?: unknown[]): Promise<any[]>
  } {
    if (!context.transactionManager) throw new Error("INVENTORY_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as {
      execute(sql: string, params?: unknown[]): Promise<any[]>
    }
  }

  @InjectTransactionManager()
  async claimInventoryAuditOutbox(
    @MedusaContext() context: Context = {}
  ): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_inventory_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_inventory_audit_outbox" o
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
    return {
      id: String(rows[0].id),
      leaseToken: token,
      attempt: Number(rows[0].attempt_count),
      reconcileOnly: Number(rows[0].previous_attempt) >= 5,
    }
  }

  @InjectTransactionManager()
  async readClaimedInventoryAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_inventory_audit_outbox" o
       LEFT JOIN "da_inventory_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeInventoryAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_inventory_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferInventoryAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_inventory_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineInventoryAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_inventory_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}