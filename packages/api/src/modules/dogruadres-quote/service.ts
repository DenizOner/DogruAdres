import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import { Quote, QuoteVersion, QuoteOrgSettings, QuoteAuditEvent, QuoteAuditOutbox } from "./models"
import {
  approveQuoteSchema,
  createQuoteSchema,
  updateQuoteSchema,
  transitionQuoteSchema,
  recordSendSchema,
  updateSettingsSchema,
  normalizeQuoteItems,
} from "./validation"
import { addBusinessDays, renderQuotePdf, renderQuoteJpgAsync } from "./document-renderer"
import { projectQuoteAudit } from "./audit-envelope"
import { QUOTE_SOURCE } from "./constants"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"

export type VerifiedQuoteMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
  /** F3 (#780): set ONLY by the Policy-A route adapter after a fresh
   * KM-02/KM-03 effective-permission read proved a group/personal grant
   * for quote.delete/quote.settings. Never client-supplied. */
  grantedViaPermissionGroups?: boolean
}
export type QuoteOperation = "create" | "update" | "delete" | "export" | "settings"
export type QuoteAuthorizationAdapter = (
  operation: QuoteOperation,
  organizationId: string,
  context?: Context
) => Promise<VerifiedQuoteMutation>
export type QuoteMutationContext = Context & { mutationActor?: VerifiedQuoteMutation }

const QuoteBaseService = MedusaService({
  Quote,
  QuoteVersion,
  QuoteOrgSettings,
  QuoteAuditEvent,
  QuoteAuditOutbox,
}) as unknown as {
  new (...args: any[]): any
}

export default class QuoteModuleService extends QuoteBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  private async authorizeMutation_(
    operation: QuoteOperation,
    organizationId: string,
    adapter?: QuoteAuthorizationAdapter,
    context?: QuoteMutationContext
  ): Promise<VerifiedQuoteMutation> {
    if (adapter) {
      return adapter(operation, organizationId, context)
    }
    const actor = context?.mutationActor
    if (actor && actor.organizationId === organizationId) {
      return actor
    }
    throw new Error("QUOTE_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
  }

  private assertActor_(actor: VerifiedQuoteMutation, organizationId: string, operation: QuoteOperation) {
    if (
      actor.organizationId !== organizationId ||
      !actor.personId ||
      !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role) ||
      ((operation === "delete" || operation === "settings") && actor.role !== "owner" && actor.grantedViaPermissionGroups !== true)
    ) {
      throw new Error("QUOTE_ACCESS_DENIED")
    }
  }

  private async emitAudit_(
    organizationId: string,
    actor: VerifiedQuoteMutation,
    action:
      | "quote.created"
      | "quote.updated"
      | "quote.version_created"
      | "quote.cloned"
      | "quote.approved"
      | "quote.status_changed"
      | "quote.sent_recorded"
      | "quote.settings_updated"
      | "quote.exported"
      | "quote.deleted",
    resource: "quote" | "quote_settings",
    targetId: string,
    changedFields: string[],
    sharedContext: QuoteMutationContext
  ) {
    const audit = await this.createQuoteAuditEvents(
      {
        module: QUOTE_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action,
        resource,
        target_id: targetId,
        occurred_at: new Date(),
        changed_fields: { fields: changedFields },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== targetId || audit.organization_id !== organizationId) {
      throw new Error("QUOTE_AUDIT_CARDINALITY")
    }
    const outbox = await this.createQuoteAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: QUOTE_SOURCE,
        envelope_version: 1,
        envelope: projectQuoteAudit(audit),
        status: "pending",
        next_attempt_at: null,
      },
      sharedContext
    )
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("QUOTE_OUTBOX_CARDINALITY")
    }
  }

  async listLiveQuotes(
    organizationId: string,
    vehicleId?: string | null,
    options?: { limit?: number; offset?: number }
  ) {
    const limit = Math.max(1, Math.min(100, Math.trunc(options?.limit ?? 100)))
    const offset = Math.max(0, Math.trunc(options?.offset ?? 0))
    const filters: Record<string, unknown> = { organization_id: organizationId, deleted_at: null }
    if (vehicleId) filters.vehicle_id = vehicleId

    const allRows: any[] = []
    let scanSkip = 0
    while (true) {
      const batch = await this.listQuotes(filters, {
        order: { created_at: "DESC", id: "DESC" },
        take: 100,
        skip: scanSkip,
      })
      if (!Array.isArray(batch) || batch.length === 0) break
      for (const r of batch) {
        if (!r.deleted_at) allRows.push(r)
      }
      if (batch.length < 100) break
      scanSkip += batch.length
    }

    const total = allRows.length
    const pageRows = allRows.slice(offset, offset + limit)
    const has_more = offset + pageRows.length < total
    const quoteIds = pageRows.map((q: any) => q.id)
    const byQuote = new Map<string, any[]>()

    if (quoteIds.length > 0) {
      let vSkip = 0
      while (true) {
        const vBatch = await this.listQuoteVersions(
          { organization_id: organizationId, quote_id: quoteIds },
          { order: { version_number: "DESC" }, take: 200, skip: vSkip }
        )
        if (!Array.isArray(vBatch) || vBatch.length === 0) break
        for (const v of vBatch) {
          if (v.deleted_at) continue
          const arr = byQuote.get(v.quote_id) ?? []
          arr.push(v)
          byQuote.set(v.quote_id, arr)
        }
        if (vBatch.length < 200) break
        vSkip += vBatch.length
      }
    }

    return {
      quotes: pageRows.map((q: any) => ({
        ...q,
        versions: byQuote.get(q.id) ?? [],
      })),
      total,
      limit,
      offset,
      has_more,
    }
  }

  async getOrgSettings(organizationId: string) {
    const rows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 })
    const live = (rows || []).filter((r: any) => !r.deleted_at)
    if (live.length === 1) return live[0]
    return {
      organization_id: organizationId,
      default_validity_business_days: 7,
      default_draft_watermark: true,
      watermark_text: "TASLAK",
      next_sequence: 1,
    }
  }

  @InjectTransactionManager()
  async updateOrgSettings(
    organizationId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = updateSettingsSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_quote_org_settings'), hashtext(?))`,
      [organizationId]
    )
    await manager.execute(
      `SELECT id FROM da_quote_org_settings WHERE organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [organizationId]
    )
    const actor = await this.authorizeMutation_("settings", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "settings")
    const existingRows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (existingRows || []).find((r: any) => !r.deleted_at)
    const updated = existing
      ? await this.updateQuoteOrgSettings(
          {
            id: existing.id,
            default_validity_business_days: parsed.default_validity_business_days,
            default_draft_watermark: parsed.default_draft_watermark,
            watermark_text: parsed.watermark_text,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      : await this.createQuoteOrgSettings(
          {
            organization_id: organizationId,
            default_validity_business_days: parsed.default_validity_business_days,
            default_draft_watermark: parsed.default_draft_watermark,
            watermark_text: parsed.watermark_text,
            next_sequence: 1,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.settings_updated",
      "quote_settings",
      updated.id,
      ["default_validity_business_days", "default_draft_watermark", "watermark_text"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async createQuote(
    organizationId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = createQuoteSchema.parse(input)
    const totals = normalizeQuoteItems(parsed.items)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    await manager.execute(
      `SELECT pg_advisory_xact_lock(hashtext('da_quote_org_settings'), hashtext(?))`,
      [organizationId]
    )
    await manager.execute(
      `SELECT id FROM da_quote_org_settings WHERE organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [organizationId]
    )
    const actor = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "create")

    const settingsRows = await this.listQuoteOrgSettings({ organization_id: organizationId }, { take: 2 }, sharedContext)
    const settings = (settingsRows || []).find((r: any) => !r.deleted_at)
    const seq = settings ? Number(settings.next_sequence || 1) : 1
    if (settings) {
      await this.updateQuoteOrgSettings({ id: settings.id, next_sequence: seq + 1 }, sharedContext)
    } else {
      await this.createQuoteOrgSettings(
        {
          organization_id: organizationId,
          default_validity_business_days: 7,
          default_draft_watermark: true,
          watermark_text: "TASLAK",
          next_sequence: 2,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
    }

    const validityDays = parsed.validity_business_days ?? settings?.default_validity_business_days ?? 7
    const draftWatermark = parsed.draft_watermark_enabled ?? settings?.default_draft_watermark ?? true
    const watermarkText = parsed.watermark_text ?? settings?.watermark_text ?? "TASLAK"
    const validUntil = addBusinessDays(new Date(), validityDays)
    const year = new Date().getUTCFullYear()
    const quoteNumber = `TKL-${year}-${String(seq).padStart(4, "0")}`

    const quote = await this.createQuotes(
      {
        organization_id: organizationId,
        vehicle_id: parsed.vehicle_id ?? null,
        quote_number: quoteNumber,
        title: parsed.title,
        status: "draft",
        currency: "TRY",
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        validity_business_days: validityDays,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: parsed.recipient_name ?? null,
        recipient_contact_id: parsed.recipient_contact_id ?? null,
        recipient_channel: null,
        approved_by_person_id: null,
        approved_at: null,
        approved_version: null,
        sent_at: null,
        sent_by_person_id: null,
        cloned_from_quote_id: null,
        active_version: 1,
        created_by_person_id: actor.personId,
        notes: parsed.notes ?? null,
      },
      sharedContext
    )

    const version = await this.createQuoteVersions(
      {
        organization_id: organizationId,
        quote_id: quote.id,
        version_number: 1,
        status: "draft",
        title: parsed.title,
        items_json: totals.items,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: parsed.recipient_name ?? null,
        notes: parsed.notes ?? null,
        created_by_person_id: actor.personId,
      },
      sharedContext
    )

    await this.emitAudit_(
      organizationId,
      actor,
      "quote.created",
      "quote",
      quote.id,
      ["title", "items", "valid_until", "draft_watermark_enabled"],
      sharedContext
    )

    return { ...quote, versions: [version] }
  }

  @InjectTransactionManager()
  async updateQuoteVersion(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = updateQuoteSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    // #761/GAP-FND-INT-03: pre-lock authorization — never disclose existence,
    // version or validation state to unauthorized callers. L-point below stays.
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")

    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (parsed.expected_version !== undefined && Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }

    const existingVersions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId },
      { order: { version_number: "DESC" }, take: 5 },
      sharedContext
    )
    const latestVersion = (existingVersions || []).find((v: any) => !v.deleted_at)
    const totals = parsed.items
      ? normalizeQuoteItems(parsed.items)
      : {
          items: latestVersion?.items_json ?? [],
          subtotal_kurus: existing.subtotal_kurus,
          tax_kurus: existing.tax_kurus,
          total_kurus: existing.total_kurus,
        }
    const nextVersionNumber = Number(existing.active_version || 1) + 1
    const validityDays = parsed.validity_business_days ?? existing.validity_business_days
    const validUntil = parsed.validity_business_days
      ? addBusinessDays(new Date(), validityDays)
      : existing.valid_until
    const draftWatermark = parsed.draft_watermark_enabled ?? existing.draft_watermark_enabled
    const watermarkText = parsed.watermark_text ?? existing.watermark_text
    const title = parsed.title ?? existing.title
    const notes = parsed.notes !== undefined ? parsed.notes : existing.notes

    const nextContactId =
      parsed.recipient_contact_id !== undefined ? parsed.recipient_contact_id : existing.recipient_contact_id
    if (!existing.vehicle_id && !nextContactId) {
      throw new Error("QUOTE_TARGET_REQUIRED")
    }
    const resetToDraft = existing.status !== "draft"

    const updated = await this.updateQuotes(
      {
        id: existing.id,
        ...(resetToDraft
          ? {
              status: "draft",
              approved_by_person_id: null,
              approved_at: null,
              approved_version: null,
              sent_at: null,
              sent_by_person_id: null,
            }
          : {}),
        title,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        validity_business_days: validityDays,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: parsed.recipient_name !== undefined ? parsed.recipient_name : existing.recipient_name,
        recipient_contact_id: nextContactId,
        notes,
        active_version: nextVersionNumber,
      },
      sharedContext
    )

    const newVersion = await this.createQuoteVersions(
      {
        organization_id: organizationId,
        quote_id: existing.id,
        version_number: nextVersionNumber,
        status: "draft",
        title,
        items_json: totals.items,
        subtotal_kurus: totals.subtotal_kurus,
        tax_kurus: totals.tax_kurus,
        total_kurus: totals.total_kurus,
        valid_until: validUntil,
        draft_watermark_enabled: draftWatermark,
        watermark_text: watermarkText,
        recipient_name: parsed.recipient_name !== undefined ? parsed.recipient_name : existing.recipient_name,
        notes,
        created_by_person_id: actor.personId,
      },
      sharedContext
    )

    await this.emitAudit_(
      organizationId,
      actor,
      "quote.version_created",
      "quote",
      existing.id,
      ["active_version", "title", "items", "total_kurus"],
      sharedContext
    )
    return { ...updated, latest_version: newVersion }
  }

  @InjectTransactionManager()
  async cloneQuote(
    organizationId: string,
    sourceQuoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [sourceQuoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: sourceQuoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const source = (rows || []).find((r: any) => !r.deleted_at)
    if (!source) throw new Error("QUOTE_NOT_FOUND")
    const versions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: sourceQuoteId },
      { order: { version_number: "DESC" }, take: 5 },
      sharedContext
    )
    const latest = (versions || []).find((v: any) => !v.deleted_at)
    const baseTitle = String(source.title ?? "").slice(0, 152).trimEnd() || "Teklif"
    const cloned = await this.createQuote(
      organizationId,
      {
        vehicle_id: source.vehicle_id ?? null,
        title: `${baseTitle} (Kopya)`,
        items: (latest?.items_json ?? []).map((it: any) => ({
          description: it.description,
          part_code: it.part_code ?? null,
          quantity: it.quantity,
          unit_price_kurus: it.unit_price_kurus,
          tax_rate_bps: it.tax_rate_bps ?? 2000,
        })),
        recipient_name: source.recipient_name ?? null,
        recipient_contact_id: source.recipient_contact_id ?? null,
        notes: source.notes ?? null,
      },
      adapter,
      sharedContext
    )
    const updatedClone = await this.updateQuotes(
      { id: cloned.id, cloned_from_quote_id: source.id },
      sharedContext
    )
    const actor = await this.authorizeMutation_("create", organizationId, adapter, sharedContext)
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.cloned",
      "quote",
      cloned.id,
      ["cloned_from_quote_id"],
      sharedContext
    )
    return { ...updatedClone, versions: cloned.versions }
  }

  @InjectTransactionManager()
  async approveQuote(
    organizationId: string,
    quoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    input?: unknown
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = approveQuoteSchema.parse(input ?? {})
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (parsed.expected_version !== undefined && Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    if (existing.status !== "draft") {
      throw new Error("QUOTE_APPROVAL_INVALID_STATE")
    }
    const updated = await this.updateQuotes(
      {
        id: existing.id,
        status: "approved",
        approved_by_person_id: actor.personId,
        approved_at: new Date(),
        approved_version: Number(existing.active_version || 1),
      },
      sharedContext
    )
    await this.syncActiveVersion_(organizationId, existing.id, Number(existing.active_version || 1), { status: "approved" }, sharedContext)
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.approved",
      "quote",
      existing.id,
      ["status", "approved_by_person_id", "approved_at", "approved_version"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async transitionStatus(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = transitionQuoteSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (parsed.expected_version !== undefined && Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    if (parsed.status === "sent" && existing.status !== "approved" && existing.status !== "sent") {
      throw new Error("QUOTE_APPROVAL_REQUIRED")
    }
    if ((parsed.status === "accepted" || parsed.status === "rejected") && existing.status === "draft") {
      throw new Error("QUOTE_APPROVAL_REQUIRED")
    }
    if (parsed.status === "approved") {
      if (existing.status !== "draft") throw new Error("QUOTE_APPROVAL_INVALID_STATE")
      const updatedApproved = await this.updateQuotes(
        {
          id: existing.id,
          status: "approved",
          approved_by_person_id: actor.personId,
          approved_at: new Date(),
          approved_version: Number(existing.active_version || 1),
        },
        sharedContext
      )
      await this.syncActiveVersion_(organizationId, existing.id, Number(existing.active_version || 1), { status: "approved" }, sharedContext)
      await this.emitAudit_(
        organizationId,
        actor,
        "quote.approved",
        "quote",
        existing.id,
        ["status", "approved_by_person_id", "approved_at", "approved_version"],
        sharedContext
      )
      return updatedApproved
    }
    const updated = await this.updateQuotes(
      {
        id: existing.id,
        status: parsed.status,
        ...(parsed.status === "draft"
          ? {
              approved_by_person_id: null,
              approved_at: null,
              approved_version: null,
              sent_at: null,
              sent_by_person_id: null,
            }
          : {}),
      },
      sharedContext
    )
    await this.syncActiveVersion_(organizationId, existing.id, Number(existing.active_version || 1), { status: parsed.status }, sharedContext)
    await this.emitAudit_(organizationId, actor, "quote.status_changed", "quote", existing.id, ["status"], sharedContext)
    return updated
  }

  private async syncActiveVersion_(
    organizationId: string,
    quoteId: string,
    versionNumber: number,
    patch: { status?: string; recipient_name?: string | null },
    sharedContext: QuoteMutationContext
  ) {
    const rows = await this.listQuoteVersions(
      { quote_id: quoteId, organization_id: organizationId, version_number: versionNumber },
      { take: 2 },
      sharedContext
    )
    const activeVer = (rows || []).find((v: any) => !v.deleted_at)
    if (activeVer?.id) {
      await this.updateQuoteVersions({ id: activeVer.id, ...patch }, sharedContext)
    }
  }

  @InjectTransactionManager()
  async recordSend(
    organizationId: string,
    quoteId: string,
    input: unknown,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const parsed = recordSendSchema.parse(input)
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "update")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("update", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "update")
    if (parsed.expected_version !== undefined && Number(existing.active_version || 1) !== parsed.expected_version) {
      throw new Error("QUOTE_VERSION_CONFLICT")
    }
    if (existing.status !== "approved" && existing.status !== "sent") {
      throw new Error("QUOTE_APPROVAL_REQUIRED")
    }
    const nextContactId =
      parsed.recipient_contact_id !== undefined ? parsed.recipient_contact_id : existing.recipient_contact_id
    if (!existing.vehicle_id && !nextContactId) {
      throw new Error("QUOTE_TARGET_REQUIRED")
    }
    const updated = await this.updateQuotes(
      {
        id: existing.id,
        status: "sent",
        recipient_name: parsed.recipient_name,
        recipient_contact_id:
          parsed.recipient_contact_id !== undefined ? parsed.recipient_contact_id : existing.recipient_contact_id,
        recipient_channel: parsed.recipient_channel,
        sent_at: new Date(),
        sent_by_person_id: actor.personId,
      },
      sharedContext
    )
    await this.syncActiveVersion_(
      organizationId,
      existing.id,
      Number(existing.active_version || 1),
      { status: "sent", recipient_name: parsed.recipient_name },
      sharedContext
    )
    await this.emitAudit_(
      organizationId,
      actor,
      "quote.sent_recorded",
      "quote",
      existing.id,
      ["status", "recipient_name", "recipient_channel", "sent_at"],
      sharedContext
    )
    return updated
  }

  @InjectTransactionManager()
  async exportQuoteDocument(
    organizationId: string,
    quoteId: string,
    format: "pdf" | "jpg",
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {},
    options?: { versionNumber?: number; vehicleLabel?: string | null }
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const actor = await this.authorizeMutation_("export", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "export")
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const quote = (rows || []).find((r: any) => !r.deleted_at)
    if (!quote) throw new Error("QUOTE_NOT_FOUND")
    const targetVersion = options?.versionNumber ?? Number(quote.active_version || 1)
    const versions = await this.listQuoteVersions(
      { organization_id: organizationId, quote_id: quoteId, version_number: targetVersion },
      { take: 2 },
      sharedContext
    )
    const versionRow = (versions || []).find((v: any) => !v.deleted_at)
    if (!versionRow) throw new Error("QUOTE_NOT_FOUND")
    const isActive = targetVersion === Number(quote.active_version || 1)
    const renderInput = {
      quote_number: quote.quote_number,
      title: versionRow.title ?? quote.title,
      status: isActive ? quote.status : (versionRow.status ?? "draft"),
      currency: quote.currency,
      active_version: targetVersion,
      subtotal_kurus: versionRow.subtotal_kurus ?? quote.subtotal_kurus,
      tax_kurus: versionRow.tax_kurus ?? quote.tax_kurus,
      total_kurus: versionRow.total_kurus ?? quote.total_kurus,
      valid_until: versionRow.valid_until ?? quote.valid_until,
      draft_watermark_enabled: versionRow.draft_watermark_enabled ?? quote.draft_watermark_enabled,
      watermark_text: versionRow.watermark_text ?? quote.watermark_text,
      vehicle_label: options?.vehicleLabel ?? null,
      recipient_name: isActive ? quote.recipient_name : (versionRow.recipient_name ?? null),
      notes: versionRow.notes ?? null,
      items: (versionRow.items_json ?? []) as any[],
    }
    const buffer = format === "pdf" ? renderQuotePdf(renderInput) : await renderQuoteJpgAsync(renderInput)
    await this.emitAudit_(organizationId, actor, "quote.exported", "quote", quote.id, [`export_${format}_v${targetVersion}`], sharedContext)
    return {
      buffer,
      contentType: format === "pdf" ? "application/pdf" : "image/jpeg",
      filename: `${quote.quote_number}-v${targetVersion}.${format}`,
    }
  }

  @InjectTransactionManager()
  async deleteQuote(
    organizationId: string,
    quoteId: string,
    adapter?: QuoteAuthorizationAdapter,
    @MedusaContext() sharedContext: QuoteMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("QUOTE_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as { execute(sql: string, params: unknown[]): Promise<unknown> }
    const preAuth = await this.authorizeMutation_("delete", organizationId, adapter, sharedContext)
    this.assertActor_(preAuth, organizationId, "delete")
    await manager.execute(
      `SELECT id FROM da_quote WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [quoteId, organizationId]
    )
    const rows = await this.listQuotes({ id: quoteId, organization_id: organizationId }, { take: 2 }, sharedContext)
    const existing = (rows || []).find((r: any) => !r.deleted_at)
    if (!existing) throw new Error("QUOTE_NOT_FOUND")
    const actor = await this.authorizeMutation_("delete", organizationId, adapter, sharedContext)
    this.assertActor_(actor, organizationId, "delete")
    await this.softDeleteQuotes(existing.id, {}, sharedContext)
    await this.emitAudit_(organizationId, actor, "quote.deleted", "quote", existing.id, ["deleted_at"], sharedContext)
    return existing
  }

  // Outbox relay contract (ADR-0006)
  private auditDeliveryManager_(context: Context): { execute(sql: string, params?: unknown[]): Promise<any[]> } {
    if (!context.transactionManager) throw new Error("QUOTE_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as { execute(sql: string, params?: unknown[]): Promise<any[]> }
  }

  @InjectTransactionManager()
  async claimQuoteAuditOutbox(@MedusaContext() context: Context = {}): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_quote_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_quote_audit_outbox" o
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
  async readClaimedQuoteAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_quote_audit_outbox" o
       LEFT JOIN "da_quote_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeQuoteAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineQuoteAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_quote_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}