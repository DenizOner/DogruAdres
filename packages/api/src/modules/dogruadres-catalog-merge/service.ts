import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"
import {
  CanonicalProductMapping,
  CatalogMergeAuditEvent,
  CatalogMergeAuditOutbox,
} from "./models"
import { validateMergeInput, validateUnmergeInput } from "./validation"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "./constants"

export const CATALOG_MERGE_SOURCE = "dogruadres-catalog-merge" as const

export type PlatformMergeActor = {
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
}

export type CatalogMergeAuthorizationAdapter = (
  operation: "merge" | "unmerge",
  context?: Context
) => Promise<PlatformMergeActor>

const CatalogMergeBaseService = MedusaService({
  CanonicalProductMapping,
  CatalogMergeAuditEvent,
  CatalogMergeAuditOutbox,
}) as unknown as {
  new (...args: any[]): any
}

export default class CatalogMergeModuleService extends CatalogMergeBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  private async authorizeStaff_(
    operation: "merge" | "unmerge",
    authorizer: CatalogMergeAuthorizationAdapter,
    sharedContext: Context
  ): Promise<PlatformMergeActor> {
    // INT-05 seam closure (#761): staff authority must come from a fresh
    // adapter function evaluated at call time; plain caller-supplied actor
    // objects are never accepted as authority.
    if (typeof authorizer !== "function") {
      throw new Error("CATALOG_MERGE_ACCESS_DENIED")
    }
    const actor = await authorizer(operation, sharedContext)
    if (!actor?.personId || !actor?.actorId || !["user", "member", "customer"].includes(actor.actorType)) {
      throw new Error("CATALOG_MERGE_ACCESS_DENIED")
    }
    return actor
  }

  @InjectTransactionManager()
  async mergeProducts(
    input: unknown,
    authorizer: CatalogMergeAuthorizationAdapter,
    @MedusaContext() sharedContext: Context = {}
  ) {
    if (!sharedContext.transactionManager) {
      throw new Error("CATALOG_MERGE_TRANSACTION_REQUIRED")
    }

    const { source_product_id, canonical_product_id, reason } = validateMergeInput(input)
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }

    // Acquire deterministic transaction-scoped advisory locks on both product keys
    // so concurrent A->B and B->C / B->A requests serialize even when 0 rows exist yet.
    const lockKeys = [source_product_id, canonical_product_id].sort()
    for (const key of lockKeys) {
      await manager.execute(`SELECT pg_advisory_xact_lock(hashtext(?))`, [key])
    }

    // Lock any active mappings referencing either product to prevent concurrent cycle/chain races.
    await manager.execute(
      `SELECT id FROM da_canonical_product_mapping
       WHERE deleted_at IS NULL AND status = 'active'
         AND (source_product_id IN (?, ?) OR canonical_product_id IN (?, ?))
       FOR UPDATE`,
      [source_product_id, canonical_product_id, source_product_id, canonical_product_id]
    )

    // Policy A L-point: revalidate current staff authority AFTER locks, BEFORE any mapping read/write.
    const actor = await this.authorizeStaff_("merge", authorizer, sharedContext)

    const existingSource = await this.listCanonicalProductMappings(
      { source_product_id, status: "active", deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (existingSource.length > 0) {
      throw new Error("CATALOG_SOURCE_ALREADY_MERGED")
    }

    // Prevent multi-hop chains: canonical target X cannot itself be an alias of Z.
    const targetIsAlias = await this.listCanonicalProductMappings(
      { source_product_id: canonical_product_id, status: "active", deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (targetIsAlias.length > 0) {
      throw new Error("CATALOG_TARGET_IS_MERGED_ALIAS")
    }

    // Prevent multi-hop chains: source Y cannot already have other aliases pointing to it.
    const sourceHasChildren = await this.listCanonicalProductMappings(
      { canonical_product_id: source_product_id, status: "active", deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (sourceHasChildren.length > 0) {
      throw new Error("CATALOG_SOURCE_HAS_CHILDREN")
    }

    const now = new Date()
    const mapping = await this.createCanonicalProductMappings(
      {
        source_product_id,
        canonical_product_id,
        status: "active",
        merge_reason: reason,
        merged_by_actor_id: actor.actorId,
        merged_by_person_id: actor.personId,
        merged_at: now,
      },
      sharedContext
    )

    const audit = await this.createCatalogMergeAuditEvents(
      {
        module: CATALOG_MERGE_SOURCE,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        action: "catalog.merged",
        resource: "canonical_product_mapping",
        target_id: mapping.id,
        occurred_at: now,
        details: {
          source_product_id,
          canonical_product_id,
          reason,
        },
      },
      sharedContext
    )

    await this.createCatalogMergeAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: CATALOG_MERGE_SOURCE,
        envelope_version: 1,
        envelope: {
          version: 1,
          source_module: CATALOG_MERGE_SOURCE,
          source_event_id: audit.id,
          organization_id: "platform",
          actor: { person_id: actor.personId, type: actor.actorType, id: actor.actorId, role_context: "platform_staff" },
          action: "catalog.merged",
          resource: "canonical_product_mapping",
          target_id: mapping.id,
          occurred_at: now.toISOString(),
        },
        status: "pending",
      },
      sharedContext
    )

    return mapping
  }

  @InjectTransactionManager()
  async unmergeMapping(
    mappingId: string,
    reasonInput: string,
    authorizer: CatalogMergeAuthorizationAdapter,
    @MedusaContext() sharedContext: Context = {}
  ) {
    if (!sharedContext.transactionManager) {
      throw new Error("CATALOG_MERGE_TRANSACTION_REQUIRED")
    }

    const { mapping_id, reason } = validateUnmergeInput({
      mapping_id: mappingId,
      reason: reasonInput,
    })

    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    await manager.execute(
      `SELECT id FROM da_canonical_product_mapping WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
      [mapping_id]
    )

    // Policy A L-point: revalidate current staff authority AFTER FOR UPDATE lock, BEFORE mapping read/write.
    const actor = await this.authorizeStaff_("unmerge", authorizer, sharedContext)

    const rows = await this.listCanonicalProductMappings(
      { id: mapping_id, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (rows.length !== 1) {
      throw new Error("CATALOG_MAPPING_NOT_FOUND")
    }
    const existing = rows[0]
    if (existing.status !== "active") {
      throw new Error("CATALOG_MAPPING_ALREADY_UNMERGED")
    }

    const now = new Date()
    const updated = await this.updateCanonicalProductMappings(
      {
        id: existing.id,
        status: "unmerged",
        unmerge_reason: reason,
        unmerged_by_actor_id: actor.actorId,
        unmerged_by_person_id: actor.personId,
        unmerged_at: now,
      },
      sharedContext
    )

    const audit = await this.createCatalogMergeAuditEvents(
      {
        module: CATALOG_MERGE_SOURCE,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        action: "catalog.unmerged",
        resource: "canonical_product_mapping",
        target_id: existing.id,
        occurred_at: now,
        details: {
          source_product_id: existing.source_product_id,
          canonical_product_id: existing.canonical_product_id,
          reason,
        },
      },
      sharedContext
    )

    await this.createCatalogMergeAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: CATALOG_MERGE_SOURCE,
        envelope_version: 1,
        envelope: {
          version: 1,
          source_module: CATALOG_MERGE_SOURCE,
          source_event_id: audit.id,
          organization_id: "platform",
          actor: { person_id: actor.personId, type: actor.actorType, id: actor.actorId, role_context: "platform_staff" },
          action: "catalog.unmerged",
          resource: "canonical_product_mapping",
          target_id: existing.id,
          occurred_at: now.toISOString(),
        },
        status: "pending",
      },
      sharedContext
    )

    return updated
  }

  async resolveCanonicalProductId(
    productId: string,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<{ canonical_product_id: string; is_alias: boolean; mapping_id: string | null }> {
    const rows = await this.listCanonicalProductMappings(
      { source_product_id: productId, status: "active", deleted_at: null },
      { take: 1 },
      sharedContext
    )
    if (rows.length === 1) {
      return {
        canonical_product_id: rows[0].canonical_product_id,
        is_alias: true,
        mapping_id: rows[0].id,
      }
    }
    return { canonical_product_id: productId, is_alias: false, mapping_id: null }
  }

  async listProductFamilyIds(
    canonicalProductId: string,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const ids = new Set<string>([canonicalProductId])
    const pageSize = 100
    for (let skip = 0; ; skip += pageSize) {
      const rows = await this.listCanonicalProductMappings(
        { canonical_product_id: canonicalProductId, status: "active", deleted_at: null },
        { take: pageSize, skip, order: { id: "ASC" } },
        sharedContext
      )
      for (const r of rows) {
        if (typeof r.source_product_id === "string") {
          ids.add(r.source_product_id)
        }
      }
      if (!Array.isArray(rows) || rows.length < pageSize) break
    }
    return [...ids]
  }

  async listAllMappings(
    filters: { status?: "active" | "unmerged" } = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const query: Record<string, any> = { deleted_at: null }
    if (filters.status) query.status = filters.status
    const all: any[] = []
    const pageSize = 100
    for (let skip = 0; ; skip += pageSize) {
      const batch = await this.listCanonicalProductMappings(
        query,
        { take: pageSize, skip, order: { created_at: "DESC", id: "ASC" } },
        sharedContext
      )
      all.push(...batch)
      if (!Array.isArray(batch) || batch.length < pageSize) break
    }
    return all
  }

  // Outbox relay contract (ADR-0006) — #761/GAP-FND-INT-01: catalog merge
  // audit rows were written but stranded. Same claim/lease/quarantine shape
  // as the five wired sources; delivered to the derived Audit Index.
  private auditDeliveryManager_(context: Context): { execute(sql: string, params?: unknown[]): Promise<any[]> } {
    if (!context.transactionManager) throw new Error("CATALOG_MERGE_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as { execute(sql: string, params?: unknown[]): Promise<any[]> }
  }

  @InjectTransactionManager()
  async claimCatalogMergeAuditOutbox(@MedusaContext() context: Context = {}): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_catalog_merge_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_catalog_merge_audit_outbox" o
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
  async readClaimedCatalogMergeAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_catalog_merge_audit_outbox" o
       LEFT JOIN "da_catalog_merge_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeCatalogMergeAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_catalog_merge_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferCatalogMergeAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_catalog_merge_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineCatalogMergeAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_catalog_merge_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}

export { DOGRUADRES_CATALOG_MERGE_MODULE }