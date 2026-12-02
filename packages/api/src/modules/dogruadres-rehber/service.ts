import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { OrgContact, OrgContactAuditEvent, OrgContactAuditOutbox } from "./models"
import {
  changedContactFields,
  validateCreateContact,
  validateUpdateContact,
  type ContactValues,
} from "./validation"
import { projectRehberAudit, REHBER_SOURCE } from "./audit-envelope"

export type VerifiedContactMutation = {
  organizationId: string
  personId: string
  actorType: "user" | "member" | "customer"
  actorId: string
  role: "owner" | "admin" | "member"
}

export type ContactOperation = "create" | "update" | "depart" | "delete"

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
    return this.listOrgContacts(query, { order: { created_at: "DESC", id: "ASC" } }, sharedContext)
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
}
