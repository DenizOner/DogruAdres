import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { AuditIndexEntry } from "./models"
import { matchesAuditIndexProjection, projectFoundationAuditEvent, projectVehicleAuditEvent, projectRehberAuditEvent, projectInventoryAuditEvent, projectQuoteAuditEvent, projectCatalogMergeAuditEvent, projectHrAuditEvent, projectJobBoardAuditEvent, type AuditIndexEnvelopeV1 } from "./envelope"

type LockManager = { execute(query: string, parameters: string[]): Promise<unknown> }

export default class AuditIndexModuleService extends MedusaService({ AuditIndexEntry }) {
  // Internal read interface; caller must first authorize current Organization membership.
  async readOrganizationTimeline(organizationId: string, limit: number, boundary?: { occurred_at: string; id: string }) {
    if (!organizationId || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("INVALID_TIMELINE_SCOPE")
    const filters = { organization_id: organizationId, ...(boundary ? { $or: [
      { occurred_at: { $lt: new Date(boundary.occurred_at) } },
      { occurred_at: new Date(boundary.occurred_at), id: { $lt: boundary.id } },
    ] } : {}) }
    const rows = await this.listAuditIndexEntries(filters, {
      take: limit + 1, order: { occurred_at: "DESC", id: "DESC" },
      select: ["id", "source_module", "source_event_id", "occurred_at", "indexed_at", "action", "resource", "target_id", "actor_person_id"],
    })
    return rows.map(row => ({ ...row, occurred_at: new Date(row.occurred_at).toISOString() }))
  }
  // Fresh Index-owned read transaction; caller must NOT pass source context.
  @InjectTransactionManager()
  async inspectFoundationAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectFoundationAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectVehicleAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectVehicleAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectRehberAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectRehberAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectInventoryAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectInventoryAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectQuoteAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectQuoteAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectCatalogMergeAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectCatalogMergeAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectHrAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.inspectEnvelope_(projectHrAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async inspectJobBoardAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) { return this.inspectEnvelope_(projectJobBoardAuditEvent(sourceEvent), sharedContext) }
    return this.inspectEnvelope_(projectJobBoardAuditEvent(sourceEvent), sharedContext)
  }

  private async inspectEnvelope_(envelope: AuditIndexEnvelopeV1, sharedContext: Context) {
    const transaction = sharedContext.transactionManager as LockManager | undefined
    if (!transaction) throw new Error("AUDIT_INDEX_TRANSACTION_REQUIRED")
    await transaction.execute("SELECT pg_advisory_xact_lock(hashtext('dogruadres-audit-index'), hashtext(?))", [JSON.stringify([envelope.source_module, envelope.source_event_id])])
    const rows = await this.listAuditIndexEntries({ source_module: envelope.source_module, source_event_id: envelope.source_event_id }, { withDeleted: true }, sharedContext)
    if (!rows.length) return "missing" as const
    return rows.length === 1 && matchesAuditIndexProjection(rows[0], envelope) ? "matching" as const : "conflict" as const
  }
  // Internal persistence boundary only. The future AF-2B relay must obtain the
  // committed canonical event through supported source interfaces and authenticate
  // its provenance; field validation is NOT source authentication. No HTTP route.
  // Generated CRUD is infrastructure plumbing, not an untrusted ingestion API.
  @InjectTransactionManager()
  async indexFoundationAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectFoundationAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexVehicleAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectVehicleAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexRehberAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectRehberAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexInventoryAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectInventoryAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexQuoteAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectQuoteAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexCatalogMergeAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectCatalogMergeAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexHrAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) {
    return this.indexEnvelope_(projectHrAuditEvent(sourceEvent), sharedContext)
  }

  @InjectTransactionManager()
  async indexJobBoardAuditEvent(sourceEvent: unknown, @MedusaContext() sharedContext: Context = {}) { return this.indexEnvelope_(projectJobBoardAuditEvent(sourceEvent), sharedContext) }
    return this.indexEnvelope_(projectJobBoardAuditEvent(sourceEvent), sharedContext)
  }

  private async indexEnvelope_(envelope: AuditIndexEnvelopeV1, sharedContext: Context) {
    const transaction = sharedContext.transactionManager as LockManager | undefined
    if (!transaction) throw new Error("AUDIT_INDEX_TRANSACTION_REQUIRED")
    // Index-owned manager only. Never forward a source module EntityManager.
    // Serialize retries for the same identity, then re-read persisted projection.
    await transaction.execute("SELECT pg_advisory_xact_lock(hashtext('dogruadres-audit-index'), hashtext(?))", [JSON.stringify([envelope.source_module, envelope.source_event_id])])
    const existing = await this.listAuditIndexEntries({ source_module: envelope.source_module, source_event_id: envelope.source_event_id }, { withDeleted: true }, sharedContext)
    if (existing.length > 1) throw new Error("AUDIT_INDEX_IDENTITY_AMBIGUOUS")
    if (existing.length) {
      // Never resurrect or overwrite a mismatching source identity silently.
      if (!matchesAuditIndexProjection(existing[0], envelope)) throw new Error("AUDIT_INDEX_IDENTITY_CONFLICT")
      return { entry: existing[0], created: false }
    }
    const [entry] = await this.createAuditIndexEntries([{
      source_module: envelope.source_module, source_event_id: envelope.source_event_id,
      envelope_version: envelope.version, organization_id: envelope.organization_id,
      actor_person_id: envelope.actor.person_id, actor_type: envelope.actor.type, actor_id: envelope.actor.id,
      action: envelope.action, resource: envelope.resource, target_id: envelope.target_id,
      occurred_at: new Date(envelope.occurred_at), indexed_at: new Date(), envelope,
    }], sharedContext)
    return { entry, created: true }
  }
}
