import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { randomBytes } from "node:crypto"
import { OrgContact, OrgContactAuditEvent, OrgContactAuditOutbox, OrgContactChannel, OrgContactRelationship } from "./models"
import {
  changedContactFields,
  RehberInputError,
  validateChannels,
  validateCreateContact,
  validateRelationships,
  validateUpdateContact,
  type ContactChannelValues,
  type ContactRelationshipValues,
  type ContactValues,
} from "./validation"
import { projectRehberAudit, REHBER_SOURCE } from "./audit-envelope"
import { retryDelaySeconds, type OutboxClaim, type DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"

export type VerifiedContactMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}

export type ContactOperation = "create" | "update" | "depart" | "delete" | "relationship" | "channel"

export type RehberAuthorizationAdapter = (
  operation: ContactOperation,
  organizationId: string,
  context?: Context
) => Promise<VerifiedContactMutation>

export type RehberMutationContext = Context & {
  mutationActor?: VerifiedContactMutation
}

const RehberBaseService = MedusaService({
  OrgContact,
  OrgContactAuditEvent,
  OrgContactAuditOutbox,
  OrgContactRelationship,
  OrgContactChannel,
}) as unknown as {
  new (...args: any[]): any
}

export default class RehberModuleService extends RehberBaseService {
  private async authorizeMutation_(
    operation: ContactOperation,
    organizationId: string,
    adapter?: RehberAuthorizationAdapter,
    context?: RehberMutationContext
  ): Promise<VerifiedContactMutation> {
    if (adapter) {
      return adapter(operation, organizationId, context)
    }
    const actor = context?.mutationActor
    if (actor && actor.organizationId === organizationId) {
      return actor
    }
    throw new Error("REHBER_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
  }

  @InjectTransactionManager()
  private async mutateContact_(
    operation: ContactOperation,
    organizationId: string,
    input: unknown,
    contactId?: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) {
      throw new Error("REHBER_TRANSACTION_REQUIRED")
    }
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }

    // Pre-lock authorization check: never disclose record existence (404) or
    // validation errors to a caller who lacks access to this Organization.
    const preAuth = await this.authorizeMutation_(
      operation,
      organizationId,
      adapter,
      sharedContext
    )
    if (
      preAuth.organizationId !== organizationId ||
      !preAuth.personId ||
      !preAuth.actorId ||
      !["user", "member", "customer"].includes(preAuth.actorType) ||
      !["owner", "admin", "member"].includes(preAuth.role)
    ) {
      throw new Error("REHBER_ACCESS_DENIED")
    }

    let existing: any
    if (operation !== "create") {
      if (!contactId) throw new Error("REHBER_CONTACT_NOT_FOUND")
      await manager.execute(
        "SELECT id FROM da_org_contact WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
        [contactId, organizationId]
      )
      const rows = await this.listOrgContacts(
        { id: contactId, organization_id: organizationId },
        { take: 2 },
        sharedContext
      )
      if (rows.length !== 1 || rows[0].deleted_at) {
        throw new Error("REHBER_CONTACT_NOT_FOUND")
      }
      existing = rows[0]
    }

    const values =
      operation === "create"
        ? validateCreateContact(input)
        : operation === "update"
          ? validateUpdateContact(input, this.values_(existing))
          : this.values_(existing)

    let createRelationships: ContactRelationshipValues[] = []
    let createChannels: ContactChannelValues[] = []
    if (operation === "create") {
      const raw = input as Record<string, unknown>
      createRelationships = validateRelationships(raw?.relationships)
      createChannels = validateChannels(raw?.channels)
    }

    // Policy A L-point: fresh authorization check AFTER FOR UPDATE lock, BEFORE domain write.
    const actor = await this.authorizeMutation_(
      operation,
      organizationId,
      adapter,
      sharedContext
    )
    if (
      actor.organizationId !== organizationId ||
      !actor.personId ||
      !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)
    ) {
      throw new Error("REHBER_ACCESS_DENIED")
    }

    if (operation === "create" && values.person_id) {
      const dup = await this.listOrgContacts(
        { organization_id: organizationId, person_id: values.person_id, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      if (dup.length > 0) {
        throw new Error("REHBER_PERSON_ALREADY_LINKED")
      }
    }

    let contact: any
    if (operation === "create") {
      contact = await this.createOrgContacts(
        {
          ...values,
          organization_id: organizationId,
          created_by_person_id: actor.personId,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
      for (const rel of createRelationships) {
        if (rel.relationship_type === "representative") {
          if (!rel.related_contact_id) throw new Error("REHBER_REPRESENTATIVE_TARGET_REQUIRED")
          const related = await this.listOrgContacts(
            { id: rel.related_contact_id, organization_id: organizationId },
            { take: 1 },
            sharedContext
          )
          if (related.length !== 1) throw new Error("REHBER_RELATED_NOT_FOUND")
        } else if (rel.related_contact_id) {
          const related = await this.listOrgContacts(
            { id: rel.related_contact_id, organization_id: organizationId },
            { take: 1 },
            sharedContext
          )
          if (related.length !== 1) throw new Error("REHBER_RELATED_NOT_FOUND")
        }
        await this.createOrgContactRelationships(
          {
            organization_id: organizationId,
            contact_id: contact.id,
            relationship_type: rel.relationship_type,
            related_contact_id: rel.related_contact_id,
            role_label: rel.role_label,
            starts_at: rel.starts_at ? new Date(rel.starts_at) : null,
            ends_at: rel.ends_at ? new Date(rel.ends_at) : null,
            notes: rel.notes,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      }
      for (const ch of createChannels) {
        await this.createOrgContactChannels(
          {
            organization_id: organizationId,
            contact_id: contact.id,
            channel_kind: ch.channel_kind,
            label: ch.label,
            purpose: ch.purpose,
            value: ch.value,
            is_default: ch.is_default,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      }
    } else if (operation === "update") {
      contact = await this.updateOrgContacts(
        {
          id: existing.id,
          ...values,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
    } else if (operation === "depart") {
      // Employee departure preserves the Rehber card and business history while
      // recording departed_at; post-departure global Person updates never auto-propagate.
      contact = await this.updateOrgContacts(
        {
          id: existing.id,
          departed_at: new Date(),
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
    } else {
      await this.softDeleteOrgContacts(existing.id, {}, sharedContext)
      contact = existing
    }

    const action =
      operation === "create"
        ? "contact.created"
        : operation === "update"
          ? "contact.updated"
          : operation === "depart"
            ? "contact.departed"
            : "contact.deleted"

    const fieldsChanged =
      operation === "delete"
        ? ["deleted_at"]
        : operation === "depart"
          ? ["departed_at"]
          : changedContactFields(existing ? this.values_(existing) : undefined, values)

    const audit = await this.createOrgContactAuditEvents(
      {
        module: REHBER_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action,
        resource: "org_contact",
        target_id: contact.id,
        occurred_at: new Date(),
        changed_fields: { fields: fieldsChanged },
      },
      sharedContext
    )

    if (
      !audit?.id ||
      audit.target_id !== contact.id ||
      audit.organization_id !== organizationId
    ) {
      throw new Error("REHBER_AUDIT_CARDINALITY")
    }

    const outbox = await this.createOrgContactAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: REHBER_SOURCE,
        envelope_version: 1,
        envelope: projectRehberAudit(audit),
        status: "pending",
      },
      sharedContext
    )

    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("REHBER_OUTBOX_CARDINALITY")
    }

    return contact
  }

  @InjectTransactionManager()
  async createContact(
    organizationId: string,
    input: unknown,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("create", organizationId, input, undefined, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async updateContact(
    organizationId: string,
    contactId: string,
    input: unknown,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("update", organizationId, input, contactId, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async markContactDeparted(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("depart", organizationId, {}, contactId, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async deleteContact(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("delete", organizationId, {}, contactId, adapter, sharedContext)
  }

  async listLiveContacts(
    organizationId: string,
    filters: { contact_type?: string; status?: string } = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const query: Record<string, any> = { organization_id: organizationId, deleted_at: null }
    if (filters.contact_type) query.contact_type = filters.contact_type
    if (filters.status) query.status = filters.status
    const all: any[] = []
    const pageSize = 100
    for (let skip = 0; ; skip += pageSize) {
      const batch = await this.listOrgContacts(
        query,
        { take: pageSize, skip, order: { created_at: "DESC", id: "ASC" } },
        sharedContext
      )
      all.push(...batch)
      if (!Array.isArray(batch) || batch.length < pageSize) break
    }
    return all
  }

  async listContactRelationships(
    organizationId: string,
    contactId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    return this.listOrgContactRelationships(
      { organization_id: organizationId, contact_id: contactId, deleted_at: null },
      { take: 100, order: { created_at: "ASC", id: "ASC" } },
      sharedContext
    )
  }

  async listContactChannels(
    organizationId: string,
    contactId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    return this.listOrgContactChannels(
      { organization_id: organizationId, contact_id: contactId, deleted_at: null },
      { take: 200, order: { created_at: "ASC", id: "ASC" } },
      sharedContext
    )
  }

  @InjectTransactionManager()
  async upsertContactRelationships(
    organizationId: string,
    contactId: string,
    relationships: ContactRelationshipValues[],
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContactWithChildren_(
      "relationship",
      organizationId,
      contactId,
      { relationships },
      adapter,
      sharedContext
    )
  }

  @InjectTransactionManager()
  async upsertContactChannels(
    organizationId: string,
    contactId: string,
    channels: ContactChannelValues[],
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContactWithChildren_(
      "channel",
      organizationId,
      contactId,
      { channels },
      adapter,
      sharedContext
    )
  }

  private async mutateContactWithChildren_(
    operation: "relationship" | "channel",
    organizationId: string,
    contactId: string,
    input: { relationships?: ContactRelationshipValues[]; channels?: ContactChannelValues[] },
    adapter?: RehberAuthorizationAdapter,
    sharedContext: RehberMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) {
      throw new Error("REHBER_TRANSACTION_REQUIRED")
    }
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    const preAuth = await this.authorizeMutation_(operation, organizationId, adapter, sharedContext)
    if (
      preAuth.organizationId !== organizationId ||
      !preAuth.personId ||
      !preAuth.actorId ||
      !["user", "member", "customer"].includes(preAuth.actorType) ||
      !["owner", "admin", "member"].includes(preAuth.role)
    ) {
      throw new Error("REHBER_ACCESS_DENIED")
    }
    await manager.execute(
      "SELECT id FROM da_org_contact WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [contactId, organizationId]
    )
    const rows = await this.listOrgContacts(
      { id: contactId, organization_id: organizationId },
      { take: 2 },
      sharedContext
    )
    if (rows.length !== 1 || rows[0].deleted_at) {
      throw new Error("REHBER_CONTACT_NOT_FOUND")
    }
    const actor = await this.authorizeMutation_(operation, organizationId, adapter, sharedContext)
    if (
      actor.organizationId !== organizationId ||
      !actor.personId ||
      !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)
    ) {
      throw new Error("REHBER_ACCESS_DENIED")
    }

    if (operation === "relationship") {
      const rels = input.relationships ?? []
      for (const rel of rels) {
        if (rel.relationship_type === "representative") {
          if (!rel.related_contact_id) throw new RehberInputError("Temsil ilişkisi için ilgili şirket kartı zorunludur")
          const related = await this.listOrgContacts(
            { id: rel.related_contact_id, organization_id: organizationId },
            { take: 1 },
            sharedContext
          )
          if (related.length !== 1) throw new RehberInputError("Temsil edilen kart bu kuruluşta bulunamadı")
          if (related[0].id === contactId) throw new RehberInputError("Kart kendini temsil edemez")
        } else if (rel.related_contact_id) {
          const related = await this.listOrgContacts(
            { id: rel.related_contact_id, organization_id: organizationId },
            { take: 1 },
            sharedContext
          )
          if (related.length !== 1) throw new RehberInputError("Bağlantılı kart bu kuruluşta bulunamadı")
        }
      }
      await this.deleteOrgContactRelationships(
        { organization_id: organizationId, contact_id: contactId },
        {},
        sharedContext
      )
      for (const rel of rels) {
        await this.createOrgContactRelationships(
          {
            organization_id: organizationId,
            contact_id: contactId,
            relationship_type: rel.relationship_type,
            related_contact_id: rel.related_contact_id,
            role_label: rel.role_label,
            starts_at: rel.starts_at ? new Date(rel.starts_at) : null,
            ends_at: rel.ends_at ? new Date(rel.ends_at) : null,
            notes: rel.notes,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      }
    } else {
      const channels = input.channels ?? []
      await this.deleteOrgContactChannels(
        { organization_id: organizationId, contact_id: contactId },
        {},
        sharedContext
      )
      for (const ch of channels) {
        await this.createOrgContactChannels(
          {
            organization_id: organizationId,
            contact_id: contactId,
            channel_kind: ch.channel_kind,
            label: ch.label,
            purpose: ch.purpose,
            value: ch.value,
            is_default: ch.is_default,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      }
    }

    const audit = await this.createOrgContactAuditEvents(
      {
        module: REHBER_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action: operation === "relationship" ? "contact.relationship_updated" : "contact.channel_updated",
        resource: "org_contact",
        target_id: contactId,
        occurred_at: new Date(),
        changed_fields: { fields: [operation] },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== contactId || audit.organization_id !== organizationId) {
      throw new Error("REHBER_AUDIT_CARDINALITY")
    }
    const outbox = await this.createOrgContactAuditOutboxes(
      {
        source_audit_event_id: audit.id,
        source_module: REHBER_SOURCE,
        envelope_version: 1,
        envelope: projectRehberAudit(audit),
        status: "pending",
      },
      sharedContext
    )
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) {
      throw new Error("REHBER_OUTBOX_CARDINALITY")
    }
    return rows[0]
  }

  async getLiveContact(
    organizationId: string,
    contactId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const rows = await this.listOrgContacts(
      { id: contactId, organization_id: organizationId, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    return rows[0] || null
  }

  async getLiveContactByPerson(
    organizationId: string,
    personId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const rows = await this.listOrgContacts(
      { organization_id: organizationId, person_id: personId, deleted_at: null },
      { take: 1 },
      sharedContext
    )
    return rows[0] || null
  }

  private values_(row: any): ContactValues {
    return {
      display_name: row.display_name,
      card_kind: row.card_kind ?? "unknown",
      first_name: row.first_name ?? null,
      last_name: row.last_name ?? null,
      legal_name: row.legal_name ?? null,
      needs_reconciliation: row.needs_reconciliation ?? row.card_kind === "unknown",
      contact_type: row.contact_type,
      person_id: row.person_id ?? null,
      linked_membership_id: row.linked_membership_id ?? null,
      business_email: row.business_email ?? null,
      business_phone: row.business_phone ?? null,
      tax_office: row.tax_office ?? null,
      tax_number: row.tax_number ?? null,
      notes: row.notes ?? null,
      status: row.status,
    }
  }

  private auditDeliveryManager_(context: Context): {
    execute(sql: string, params?: unknown[]): Promise<any[]>
  } {
    if (!context.transactionManager) throw new Error("REHBER_DELIVERY_TRANSACTION_REQUIRED")
    return context.transactionManager as unknown as {
      execute(sql: string, params?: unknown[]): Promise<any[]>
    }
  }

  @InjectTransactionManager()
  async claimRehberAuditOutbox(
    @MedusaContext() context: Context = {}
  ): Promise<OutboxClaim | null> {
    const manager = this.auditDeliveryManager_(context)
    const token = randomBytes(16).toString("hex")
    const rows = await manager.execute(
      `WITH candidate AS (
         SELECT "id", "attempt_count" AS "previous_attempt"
         FROM "da_org_contact_audit_outbox"
         WHERE "status" = 'pending'
           AND "deleted_at" IS NULL
           AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now())
           AND ("lease_expires_at" IS NULL OR "lease_expires_at" <= now())
         ORDER BY "created_at" ASC, "id" ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE "da_org_contact_audit_outbox" o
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
    return {
      id: String(rows[0].id),
      leaseToken: token,
      attempt,
      reconcileOnly: previousAttempt >= 5,
    }
  }

  @InjectTransactionManager()
  async readClaimedRehberAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<{ state: "lost" | "invalid" } | { state: "valid"; event: Record<string, unknown> }> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `SELECT o."source_audit_event_id", e.*
       FROM "da_org_contact_audit_outbox" o
       LEFT JOIN "da_org_contact_audit_event" e ON e."id" = o."source_audit_event_id"
       WHERE o."id" = ? AND o."status" = 'pending' AND o."lease_token" = ? AND o."lease_expires_at" > now()`,
      [claim.id, claim.leaseToken]
    )
    if (!rows?.length) return { state: "lost" }
    const row = rows[0]
    if (!row.id || row.deleted_at != null) return { state: "invalid" }
    return { state: "valid", event: row }
  }

  @InjectTransactionManager()
  async acknowledgeRehberAudit(
    claim: OutboxClaim,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_org_contact_audit_outbox"
       SET "status" = 'delivered', "delivered_at" = now(), "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = NULL, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async deferRehberAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_org_contact_audit_outbox"
       SET "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = now() + (? * interval '1 second'), "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [retryDelaySeconds(claim.attempt), code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }

  @InjectTransactionManager()
  async quarantineRehberAudit(
    claim: OutboxClaim,
    code: DeliveryErrorCode,
    @MedusaContext() context: Context = {}
  ): Promise<boolean> {
    const manager = this.auditDeliveryManager_(context)
    const rows = await manager.execute(
      `UPDATE "da_org_contact_audit_outbox"
       SET "status" = 'quarantined', "lease_token" = NULL, "lease_expires_at" = NULL, "next_attempt_at" = NULL, "last_error_code" = ?, "updated_at" = now()
       WHERE "id" = ? AND "status" = 'pending' AND "lease_token" = ? AND "lease_expires_at" > now()
       RETURNING "id"`,
      [code, claim.id, claim.leaseToken]
    )
    return Boolean(rows?.length)
  }
}