import { InjectTransactionManager, MedusaContext, MedusaService } from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"
import { createHash, randomBytes } from "node:crypto"
import { OrgContact, OrgContactAuditEvent, OrgContactAuditOutbox, OrgContactChannel, OrgContactMerge, OrgContactRelationship } from "./models"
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

export type ContactOperation = "create" | "update" | "depart" | "delete" | "relationship" | "channel" | "archive" | "restore" | "restore_deleted" | "merge" | "unmerge" | "link_person" | "unlink_person"

/** REH-K11 (#772 Denetçi bulgusu): each Rehber operation maps to exactly its
 * granular contacts.* permission. Legacy `contacts.manage` is never used by
 * routes anymore; adapters must pass the mapped action so an update-only
 * grant cannot create/delete/archive/merge. */
export const CONTACT_OPERATION_ACTIONS: Record<ContactOperation, string> = {
  create: "contacts.create",
  update: "contacts.update",
  depart: "contacts.update",
  delete: "contacts.delete",
  relationship: "contacts.update",
  channel: "contacts.update",
  archive: "contacts.archive",
  restore: "contacts.archive",
  restore_deleted: "contacts.delete",
  merge: "contacts.merge",
  unmerge: "contacts.merge",
  link_person: "contacts.identity.link",
  unlink_person: "contacts.identity.link",
}

/** REH-045 (#770): stable hash of the normalized create payload.
 * Same client_mutation_id + same hash -> idempotent return; same id +
 * different hash -> 409. Relationships/channels participate so a changed
 * child set is a conflict, not a silent replay. */
export function contactPayloadHash(values: ContactValues, relationships: ContactRelationshipValues[], channels: ContactChannelValues[]): string {
  const canonical = JSON.stringify({
    v: values,
    r: relationships.map((r) => ({ t: r.relationship_type, rc: r.related_contact_id, rl: r.role_label, s: r.starts_at, e: r.ends_at, n: r.notes })),
    c: channels.map((c) => ({ k: c.channel_kind, l: c.label, p: c.purpose, v: c.value, d: c.is_default })),
  })
  return createHash("sha256").update(canonical).digest("hex")
}

/** REH-045/F5 (#770): map PostgreSQL unique-violation errors from the
 * partial unique indexes (org+person, org+client_mutation) to the
 * fail-closed idempotency/duplicate contracts instead of leaking a 5xx.
 * The transaction has already aborted the loser; the route returns 409. */
export function mapRehberUniqueViolation(error: any): boolean {
  const code = String(error?.code ?? error?.cause?.code ?? "")
  const message = String(error?.message ?? error?.cause?.message ?? "")
  return (
    code === "23505" ||
    /duplicate key|unique constraint/i.test(message)
  )
}

export type RehberAuthorizationAdapter = (
  operation: ContactOperation,
  organizationId: string,
  context?: Context
) => Promise<VerifiedContactMutation>

/** REH-049 (#770): server-side keyset pagination over (created_at ASC, id ASC),
 * mirroring the quote/audit-index precedent. One bounded query per page
 * (limit+1 detects has_more); limit clamped to [1,100]. */
export type RehberCursorKey = { t: string; id: string }

export function clampRehberPageLimit(limit: unknown): number {
  const n = Number(limit ?? 50)
  if (!Number.isInteger(n) || n < 1) return 50
  return Math.min(100, n)
}

export function encodeRehberCursor(key: RehberCursorKey): string {
  return Buffer.from(JSON.stringify(key), "utf8").toString("base64url")
}

export function decodeRehberCursor(raw: unknown): RehberCursorKey | null {
  if (raw === undefined || raw === null || raw === "") return null
  try {
    const decoded = Buffer.from(String(raw), "base64url").toString("utf8")
    if (Buffer.from(decoded, "utf8").toString("base64url") !== String(raw)) throw new Error("bad cursor")
    const item = JSON.parse(decoded)
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("bad cursor")
    if (Object.keys(item).sort().join(",") !== "id,t" || typeof item.t !== "string" || typeof item.id !== "string") throw new Error("bad cursor")
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(item.id) || !Number.isFinite(Date.parse(item.t))) throw new Error("bad cursor")
    // Preserve PostgreSQL microseconds: converting through Date would truncate
    // the cursor timestamp and can repeat/skip contacts sharing one millisecond.
    return { t: item.t, id: item.id }
  } catch {
    throw new Error("REHBER_CURSOR_INVALID")
  }
}
 
/**
 * Resolve a query executor for the Rehber's exact keyset projection. Keep the
 * same ordering used by module services: transaction -> module connection ->
 * MikroORM connection. The injected seam is reserved for deterministic tests.
 */
export function resolveRehberPageExecutor_(
  sharedContext: any,
  moduleConnection: { raw?: (sql: string, params: unknown[]) => Promise<any> } | undefined,
  baseRepository: any,
  injected?: (sql: string, params: unknown[]) => Promise<any>,
) {
  type Executor = { execute: (sql: string, params: unknown[]) => Promise<any> }
  if (injected) return { execute: injected } as Executor
  const tm = sharedContext?.transactionManager as Executor | undefined
  if (tm && typeof tm.execute === "function") {
    return { execute: (sql: string, params: unknown[]) => tm.execute(sql, params) } as Executor
  }
  if (moduleConnection && typeof moduleConnection.raw === "function") {
    return {
      execute: async (sql: string, params: unknown[]) => {
        const result = await moduleConnection.raw!(sql, params)
        return result?.rows ?? result
      },
    } as Executor
  }
  const em = baseRepository?.__em__ as any
  const conn = typeof em?.getConnection === "function" ? em.getConnection() : undefined
  if (conn && typeof conn.execute === "function") {
    return { execute: (sql: string, params: unknown[]) => conn.execute(sql, params) } as Executor
  }
  const repoConn = baseRepository?.getConnection?.() as any
  if (repoConn && typeof repoConn.execute === "function") {
    return { execute: (sql: string, params: unknown[]) => repoConn.execute(sql, params) } as Executor
  }
  return {
    execute: async () => {
      throw new Error("REHBER_CURSOR_PG_UNAVAILABLE")
    },
  } as Executor
}


/** Escape LIKE/ILIKE wildcards so user search text cannot widen the match. */
export function escapeRehberLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

export type RehberPageConnection = {
  raw?: (sql: string, params: unknown[]) => Promise<any>
}
export type RehberMutationContext = Context & {
  /** Request-scoped Medusa PostgreSQL connection for route-level keyset reads. */
  rehberPageConnection?: RehberPageConnection
}

const RehberBaseService = MedusaService({
  OrgContact,
  OrgContactAuditEvent,
  OrgContactAuditOutbox,
  OrgContactRelationship,
  OrgContactChannel,
  OrgContactMerge,
}) as unknown as {
  new (...args: any[]): any
}

export default class RehberModuleService extends RehberBaseService {
  // INT-05 boundary: Medusa generated CRUD is an internal persistence primitive of adapter-guarded custom mutations only; routes must never call generated mutations directly (foundation-int05 lock). Internal calls always force organization scope.
  private async authorizeMutation_(
    operation: ContactOperation,
    organizationId: string,
    adapter?: RehberAuthorizationAdapter,
    context?: RehberMutationContext
  ): Promise<VerifiedContactMutation> {
    if (typeof adapter !== "function") {
      throw new Error("REHBER_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    }
    return adapter(operation, organizationId, context)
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
      if (operation === "restore_deleted") {
        // F5 (#770): soft-delete reversal loads the deleted row under lock.
        // Generated list/update filter deleted_at IS NULL (soft-deletable
        // filter), so both load and clear MUST go through raw SQL on the
        // transaction manager in this same transaction (Denetci A1).
        const lockedRows = (await manager.execute(
          "SELECT * FROM da_org_contact WHERE id = ? AND organization_id = ? FOR UPDATE",
          [contactId, organizationId]
        )) as any[]
        const lockedRow = Array.isArray(lockedRows) ? lockedRows[0] : ((lockedRows as any)?.rows ?? [])[0]
        if (!lockedRow || !lockedRow.deleted_at) {
          throw new Error("REHBER_CONTACT_NOT_FOUND")
        }
        existing = lockedRow
      } else {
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
    }

    const values =
      operation === "create"
        ? validateCreateContact(input)
        : operation === "update"
          ? validateUpdateContact(input, this.values_(existing))
          : this.values_(existing)

    let createRelationships: ContactRelationshipValues[] = []
    let createChannels: ContactChannelValues[] = []
    let clientMutationId: string | null = null
    let payloadHash: string | null = null
    if (operation === "create") {
      const raw = input as Record<string, unknown>
      createRelationships = validateRelationships(raw?.relationships)
      createChannels = validateChannels(raw?.channels)
      const cmid = raw?.client_mutation_id
      if (typeof cmid === "string" && cmid.length > 0 && cmid.length <= 128) clientMutationId = cmid
      if (clientMutationId) payloadHash = contactPayloadHash(values, createRelationships, createChannels)
    }

    // Policy A L-point: fresh authorization check AFTER FOR UPDATE lock, BEFORE domain write.
    // REH-045: the idempotent replay below is also gated by this fresh
    // decision — a revoked caller can never retrieve the prior record.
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

    if (operation === "create" && clientMutationId) {
      const prior = await this.listOrgContacts(
        { organization_id: organizationId, client_mutation_id: clientMutationId, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      if (prior.length === 1) {
        const priorHash = (prior[0] as any).client_payload_hash as string | null | undefined
        if (priorHash && payloadHash && priorHash !== payloadHash) {
          throw new Error("REHBER_IDEMPOTENCY_CONFLICT")
        }
        // Legacy rows written before REH-045 carry no hash: they are never
        // trusted as an equal-payload replay (fail closed with 409).
        if (!priorHash) throw new Error("REHBER_IDEMPOTENCY_CONFLICT")
        return prior[0]
      }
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
          client_mutation_id: clientMutationId,
          client_payload_hash: payloadHash,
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
      // REH-043 (#770): departure ends ONLY the employee relationship(s).
      // The card, its customer/supplier/representative relationships and
      // all business history stay intact. Idempotent: active employee
      // relationships get ends_at=now once; already-ended ones are untouched
      // (no duplicate audit/outbox churn on repeat calls... audit below
      // still records the operation once per call, but ends_at is stable).
      const relRows = await this.listOrgContactRelationships(
        { organization_id: organizationId, contact_id: existing.id, relationship_type: "employee", deleted_at: null },
        { take: 100 },
        sharedContext
      )
      const now = new Date()
      let endedCount = 0
      for (const rel of relRows) {
        if ((rel as any).ends_at) continue
        await this.updateOrgContactRelationships(
          { id: (rel as any).id, ends_at: now, updated_by_person_id: actor.personId },
          sharedContext
        )
        endedCount++
      }
      // Legacy cards without relationship rows: fall back to the card-level
      // departed_at marker so pre-multi-relationship data keeps its meaning.
      // New relationship rows are created by the backfill (S7); until then
      // this keeps single-type employee cards working without data loss.
      if (relRows.length === 0 && !existing.departed_at) {
        contact = await this.updateOrgContacts(
          {
            id: existing.id,
            departed_at: now,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
      } else {
        contact = existing
      }
      ;(contact as any).__departEndedCount = endedCount
    } else if (operation === "archive") {
      contact = await this.updateOrgContacts(
        { id: existing.id, status: "archived", updated_by_person_id: actor.personId },
        sharedContext
      )
    } else if (operation === "restore") {
      contact = await this.updateOrgContacts(
        { id: existing.id, status: "active", updated_by_person_id: actor.personId },
        sharedContext
      )
    } else if (operation === "restore_deleted") {
      // F5 (#770) + A1: generated update cannot reach soft-deleted rows;
      // clear deleted_at with raw SQL in this transaction. A live
      // replacement card holding the same person/mutation unique keys
      // surfaces as a PG unique violation mapped to 409 by the route.
      await manager.execute(
        "UPDATE da_org_contact SET deleted_at = NULL, status = 'active', updated_by_person_id = ?, updated_at = now() WHERE id = ? AND organization_id = ?",
        [actor.personId, existing.id, organizationId]
      )
      contact = { ...existing, deleted_at: null, status: "active", updated_by_person_id: actor.personId }
    } else {
      // Controlled delete (REH-K07, REH-046 #770): cards with live business
      // references (vehicle links, quote target/legacy/send recipients) or
      // relationships/channels must never be hard-removed here; the route
      // maps this to 409. Channels block so they never orphan silently.
      const blocked = await this.managerHasBusinessRefs_(manager, organizationId, existing.id)
      if (blocked) throw new Error("REHBER_CONTACT_HAS_BUSINESS_REFS")
      await this.softDeleteOrgContacts(existing.id, {}, sharedContext)
      // No live children remain by construction (refs check above blocks
      // cards with relationships/channels), so nothing orphans.
      contact = existing
    }

    const action =
      operation === "create"
        ? "contact.created"
        : operation === "update"
          ? "contact.updated"
          : operation === "depart"
            ? "contact.departed"
            : operation === "archive"
              ? "contact.archived"
              : operation === "restore" || operation === "restore_deleted"
                ? "contact.restored"
                : "contact.deleted"

    const fieldsChanged =
      operation === "delete"
        ? ["deleted_at"]
        : operation === "depart"
          ? ["relationships(employee.ends_at)"]
          : operation === "restore_deleted"
            ? ["deleted_at", "status"]
            : operation === "archive" || operation === "restore"
              ? ["status"]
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

  @InjectTransactionManager()
  async archiveContact(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("archive", organizationId, {}, contactId, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async restoreContact(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("restore", organizationId, {}, contactId, adapter, sharedContext)
  }

  /** F5 (#770): reverse a soft delete (deleted_at=null, status=active) in
   * the same Policy A + audit/outbox transaction family as delete. */
  @InjectTransactionManager()
  async restoreDeletedContact(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutateContact_("restore_deleted", organizationId, {}, contactId, adapter, sharedContext)
  }

  /** REH-044 (#770): controlled binding of an existing card to a verified
   * canonical Person. Requires the explicit contacts.identity.link grant
   * (adapter maps link_person -> contacts.identity.link) and a CURRENT
   * ACTIVE membership of that Person in this Organization, re-verified at
   * the L point inside the same transaction. Email/phone similarity never
   * binds. One active card per Person per Organization is enforced. */
  @InjectTransactionManager()
  async linkPersonToContact(
    organizationId: string,
    contactId: string,
    input: { person_id: string; linked_membership_id?: string | null },
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutatePersonLink_("link_person", organizationId, contactId, input, adapter, sharedContext)
  }

  /** REH-044 (#770): controlled unlink. Clears person_id +
   * linked_membership_id only; the card and its business history stay. */
  @InjectTransactionManager()
  async unlinkPersonFromContact(
    organizationId: string,
    contactId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mutatePersonLink_("unlink_person", organizationId, contactId, {}, adapter, sharedContext)
  }

  private async mutatePersonLink_(
    operation: "link_person" | "unlink_person",
    organizationId: string,
    contactId: string,
    input: { person_id?: string; linked_membership_id?: string | null },
    adapter?: RehberAuthorizationAdapter,
    sharedContext: RehberMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) {
      throw new Error("REHBER_TRANSACTION_REQUIRED")
    }
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    const assertActor = (a: VerifiedContactMutation) => {
      if (
        a.organizationId !== organizationId || !a.personId || !a.actorId ||
        !["user", "member", "customer"].includes(a.actorType) ||
        !["owner", "admin", "member"].includes(a.role)
      ) throw new Error("REHBER_ACCESS_DENIED")
    }
    // Pre-lock authorization: never disclose existence before access.
    assertActor(await this.authorizeMutation_(operation, organizationId, adapter, sharedContext))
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
    const existing = rows[0]
    // Policy A L point: fresh decision after the lock, before any write.
    const actor = await this.authorizeMutation_(operation, organizationId, adapter, sharedContext)
    assertActor(actor)

    let patch: Record<string, unknown>
    let action: "contact.person_linked" | "contact.person_unlinked"
    if (operation === "link_person") {
      const personId = typeof input?.person_id === "string" ? input.person_id : ""
      if (!/^daprs_[A-Za-z0-9_-]{1,80}$/.test(personId)) {
        throw new RehberInputError("Geçerli bir Person kimliği gereklidir")
      }
      const membershipId = input?.linked_membership_id ?? null
      if (membershipId !== null && !/^daomem_[A-Za-z0-9_-]{1,80}$/.test(membershipId)) {
        throw new RehberInputError("Geçerli bir üyelik kimliği gereklidir")
      }
      if (existing.person_id && existing.person_id !== personId) {
        throw new Error("REHBER_PERSON_ALREADY_LINKED_CARD")
      }
      // L-point re-verification that the target Person is a CURRENT ACTIVE
      // member of THIS Organization (and, when supplied, that exact
      // membership row). Runs through the transaction manager so it sees
      // the same MVCC snapshot point L as the authorization decision.
      // REH-044/F4: this verification runs BEFORE any idempotent shortcut,
      // so a revoked membership can never produce a false link success.
      let memberSql = "SELECT m.id, m.person_id FROM da_organization_membership m WHERE m.organization_id = ? AND m.person_id = ? AND m.status = 'active' AND m.deleted_at IS NULL AND m.revoked_at IS NULL"
      const memberParams: any[] = [organizationId, personId]
      if (membershipId) { memberSql += " AND m.id = ?"; memberParams.push(membershipId) }
      memberSql += " LIMIT 2"
      const memberRows = (await manager.execute(memberSql, memberParams)) as any[]
      if (!Array.isArray(memberRows) || memberRows.length !== 1) {
        throw new Error("REHBER_PERSON_NOT_ACTIVE_MEMBER")
      }
      if (existing.person_id === personId) {
        // Idempotent re-link: verified above; also require the supplied
        // membership (when given) to match the stored binding.
        if (membershipId && existing.linked_membership_id !== membershipId) {
          throw new Error("REHBER_PERSON_NOT_ACTIVE_MEMBER")
        }
        return existing
      }
      const dup = await this.listOrgContacts(
        { organization_id: organizationId, person_id: personId, deleted_at: null },
        { take: 1 },
        sharedContext
      )
      if (dup.length > 0) throw new Error("REHBER_PERSON_ALREADY_LINKED")
      patch = { person_id: personId, linked_membership_id: memberRows[0].id }
      action = "contact.person_linked"
    } else {
      if (!existing.person_id) return existing
      patch = { person_id: null, linked_membership_id: null }
      action = "contact.person_unlinked"
    }

    const contact = await this.updateOrgContacts(
      { id: existing.id, ...patch, updated_by_person_id: actor.personId },
      sharedContext
    )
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
        changed_fields: { fields: operation === "link_person" ? ["person_id", "linked_membership_id"] : ["person_id", "linked_membership_id"] },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== contact.id || audit.organization_id !== organizationId) {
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

  /** Duplicate candidates within one Organization only (REH-K04): normalized
   * display_name / business_email / business_phone / tax_number matches.
   * Read-only suggestion; never auto-merges and never crosses organizations.
   */
  async listDuplicateCandidates(
    organizationId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const rows = await this.listLiveContacts(organizationId, {}, sharedContext)
    const normalize = (v: unknown) =>
      typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : ""
    const byKey = new Map<string, any[]>()
    for (const row of rows) {
      const keys: string[] = []
      const name = normalize(row.display_name)
      if (name) keys.push(`name:${name}`)
      const email = normalize(row.business_email)
      if (email) keys.push(`email:${email}`)
      const phone = normalize(row.business_phone).replace(/[^0-9+]/g, "")
      if (phone.length >= 7) keys.push(`phone:${phone}`)
      const tax = normalize(row.tax_number).replace(/[^0-9]/g, "")
      if (tax.length >= 10) keys.push(`tax:${tax}`)
      for (const key of keys) {
        const group = byKey.get(key) ?? []
        group.push(row)
        byKey.set(key, group)
      }
    }
    const seen = new Set<string>()
    const groups: any[][] = []
    for (const group of byKey.values()) {
      if (group.length < 2) continue
      const ids = group.map((r: any) => r.id).sort().join(",")
      if (seen.has(ids)) continue
      seen.add(ids)
      groups.push(group)
    }
    return groups
  }

  @InjectTransactionManager()
  async mergeContacts(
    organizationId: string,
    canonicalContactId: string,
    sourceContactId: string,
    input: { reason?: string | null; preserved_fields?: Record<string, unknown> },
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {}
  ) {
    return this.mergeContacts_("merge", organizationId, canonicalContactId, sourceContactId, input, adapter, sharedContext)
  }

  @InjectTransactionManager()
  async unmergeContacts(
    organizationId: string,
    mergeId: string,
    adapter?: RehberAuthorizationAdapter,
    @MedusaContext() sharedContext: RehberMutationContext = {},
    options?: { conflict_resolution?: string | null }
  ) {
    return this.mergeContacts_("unmerge", organizationId, "", "", { merge_id: mergeId, conflict_resolution: options?.conflict_resolution ?? null }, adapter, sharedContext)
  }

  private async mergeContacts_(
    operation: "merge" | "unmerge",
    organizationId: string,
    canonicalContactId: string,
    sourceContactId: string,
    input: { reason?: string | null; preserved_fields?: Record<string, unknown>; merge_id?: string; conflict_resolution?: string | null },
    adapter?: RehberAuthorizationAdapter,
    sharedContext: RehberMutationContext = {}
  ) {
    if (!sharedContext.transactionManager) throw new Error("REHBER_TRANSACTION_REQUIRED")
    const manager = sharedContext.transactionManager as {
      execute(sql: string, params: unknown[]): Promise<unknown>
    }
    const op: ContactOperation = operation === "merge" ? "merge" : "unmerge"
    const preAuth = await this.authorizeMutation_(op, organizationId, adapter, sharedContext)
    if (
      preAuth.organizationId !== organizationId || !preAuth.personId || !preAuth.actorId ||
      !["user", "member", "customer"].includes(preAuth.actorType) ||
      !["owner", "admin", "member"].includes(preAuth.role)
    ) throw new Error("REHBER_ACCESS_DENIED")

    if (operation === "merge") {
      if (!canonicalContactId || !sourceContactId || canonicalContactId === sourceContactId) {
        throw new RehberInputError("Birleştirme için farklı iki kart gereklidir")
      }
      await manager.execute(
        "SELECT id FROM da_org_contact WHERE id IN (?, ?) AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
        [canonicalContactId, sourceContactId, organizationId]
      )
      const canonicalRows = await this.listOrgContacts(
        { id: canonicalContactId, organization_id: organizationId },
        { take: 1 },
        sharedContext
      )
      const sourceRows = await this.listOrgContacts(
        { id: sourceContactId, organization_id: organizationId },
        { take: 1 },
        sharedContext
      )
      const canonical = canonicalRows[0]
      const source = sourceRows[0]
      if (!canonical || !source) throw new Error("REHBER_CONTACT_NOT_FOUND")

      const actor = await this.authorizeMutation_(op, organizationId, adapter, sharedContext)
      if (
        actor.organizationId !== organizationId || !actor.personId || !actor.actorId ||
        !["user", "member", "customer"].includes(actor.actorType) ||
        !["owner", "admin", "member"].includes(actor.role)
      ) throw new Error("REHBER_ACCESS_DENIED")

      // REH-047 (#770): idempotent repeat of the same merge returns the
      // existing provenance without a second merge/audit. A source already
      // consumed by a different active merge, or a non-active card, is a
      // controlled 409 — never a silent second merge.
      const activePair = await this.listOrgContactMerges(
        { organization_id: organizationId, canonical_contact_id: canonicalContactId, source_contact_id: sourceContactId, unmerged_at: null },
        { take: 1 },
        sharedContext
      )
      if (activePair.length === 1) {
        // Denetci B (REH-047): a repeat whose reason/preserved_fields differ
        // from the stored merge is a conflict (409), not a silent replay —
        // mirrors the REH-045 create-replay pattern.
        const existing = activePair[0] as any
        const stable = (v: unknown): string => {
          if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`
          if (v && typeof v === "object") {
            return `{${Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, val]) => `${JSON.stringify(k)}:${stable(val)}`)
              .join(",")}}`
          }
          return JSON.stringify(v) ?? "null"
        }
        if (
          (existing.reason ?? null) !== (input.reason ?? null) ||
          stable(existing.preserved_fields ?? {}) !== stable(input.preserved_fields ?? {})
        ) {
          throw new Error("REHBER_MERGE_ALREADY_EXISTS")
        }
        return { canonical, source, merge: existing }
      }
      const activeSourceMerge = await this.listOrgContactMerges(
        { organization_id: organizationId, source_contact_id: sourceContactId, unmerged_at: null },
        { take: 1 },
        sharedContext
      )
      if (activeSourceMerge.length > 0) throw new Error("REHBER_MERGE_ALREADY_EXISTS")
      if (canonical.status !== "active" || source.status !== "active") {
        throw new Error("REHBER_MERGE_INVALID_STATE")
      }

      const sourceRels = await this.listOrgContactRelationships(
        { organization_id: organizationId, contact_id: sourceContactId, deleted_at: null },
        { take: 100 },
        sharedContext
      )
      const sourceChannels = await this.listOrgContactChannels(
        { organization_id: organizationId, contact_id: sourceContactId, deleted_at: null },
        { take: 200 },
        sharedContext
      )
      const movedRelIds: string[] = []
      const movedChannelIds: string[] = []
      const channelDefaults: Record<string, boolean> = {}
      for (const rel of sourceRels) {
        const created = await this.createOrgContactRelationships(
          {
            organization_id: organizationId,
            contact_id: canonicalContactId,
            relationship_type: rel.relationship_type,
            related_contact_id: rel.related_contact_id ?? null,
            role_label: rel.role_label ?? null,
            starts_at: rel.starts_at ?? null,
            ends_at: rel.ends_at ?? null,
            notes: rel.notes ?? null,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
        movedRelIds.push(String(created.id))
      }
      for (const ch of sourceChannels) {
        const created = await this.createOrgContactChannels(
          {
            organization_id: organizationId,
            contact_id: canonicalContactId,
            channel_kind: ch.channel_kind,
            label: ch.label ?? null,
            purpose: ch.purpose,
            value: ch.value,
            is_default: false,
            created_by_person_id: actor.personId,
            updated_by_person_id: actor.personId,
          },
          sharedContext
        )
        movedChannelIds.push(String(created.id))
        channelDefaults[String(created.id)] = Boolean((ch as any).is_default)
      }
      await this.deleteOrgContactRelationships(
        { organization_id: organizationId, contact_id: sourceContactId },
        {},
        sharedContext
      )
      await this.deleteOrgContactChannels(
        { organization_id: organizationId, contact_id: sourceContactId },
        {},
        sharedContext
      )
      const preserved = input.preserved_fields ?? {}
      // REH-047 snapshot: canonical patchable-field values BEFORE the merge
      // patch below, so unmerge can reverse exactly. Person/Membership
      // bindings are never part of the snapshot or the merge.
      const canonicalBeforeFields: Record<string, unknown> = {}
      for (const key of ["business_email", "business_phone", "tax_office", "tax_number", "notes"]) {
        canonicalBeforeFields[key] = (canonical as any)[key] ?? null
      }
      const merge = await this.createOrgContactMerges(
        {
          organization_id: organizationId,
          canonical_contact_id: canonicalContactId,
          source_contact_id: sourceContactId,
          merged_by_person_id: actor.personId,
          reason: input.reason ?? null,
          preserved_fields: preserved,
          moved_relationship_ids: movedRelIds,
          moved_channel_ids: movedChannelIds,
          canonical_before: { fields: canonicalBeforeFields, channel_defaults: channelDefaults },
        },
        sharedContext
      )
      await this.updateOrgContacts(
        { id: sourceContactId, status: "archived", updated_by_person_id: actor.personId },
        sharedContext
      )
      // Preserve chosen fields on canonical when explicitly provided.
      const patch: Record<string, unknown> = {}
      for (const key of ["business_email", "business_phone", "tax_office", "tax_number", "notes"]) {
        if (key in preserved && preserved[key] !== undefined) patch[key] = preserved[key]
      }
      if (Object.keys(patch).length > 0) {
        await this.updateOrgContacts(
          { id: canonicalContactId, ...patch, updated_by_person_id: actor.personId },
          sharedContext
        )
      }
      const audit = await this.createOrgContactAuditEvents(
        {
          module: REHBER_SOURCE,
          organization_id: organizationId,
          actor_person_id: actor.personId,
          actor_type: actor.actorType,
          actor_id: actor.actorId,
          role_context: actor.role,
          action: "contact.merged",
          resource: "org_contact",
          target_id: canonicalContactId,
          occurred_at: new Date(),
          changed_fields: { fields: ["merged_source", sourceContactId, "merge_id", merge.id] },
        },
        sharedContext
      )
      if (!audit?.id || audit.target_id !== canonicalContactId || audit.organization_id !== organizationId) {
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
      if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("REHBER_OUTBOX_CARDINALITY")
      return { canonical, source, merge }
    }

    // unmerge: restore moved relationships/channels to the source card and
    // reactivate it; canonical keeps its own pre-merge rows untouched.
    const mergeId = input.merge_id
    if (!mergeId) throw new RehberInputError("Ayırma için birleştirme kimliği gereklidir")
    await manager.execute(
      "SELECT id FROM da_org_contact_merge WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [mergeId, organizationId]
    )
    const merges = await this.listOrgContactMerges(
      { id: mergeId, organization_id: organizationId },
      { take: 1 },
      sharedContext
    )
    if (merges.length !== 1) throw new Error("REHBER_MERGE_NOT_FOUND")
    const merge = merges[0]
    if (merge.unmerged_at) throw new RehberInputError("Bu birleştirme zaten ayrıldı")
    const actor = await this.authorizeMutation_(op, organizationId, adapter, sharedContext)
    if (
      actor.organizationId !== organizationId || !actor.personId || !actor.actorId ||
      !["user", "member", "customer"].includes(actor.actorType) ||
      !["owner", "admin", "member"].includes(actor.role)
    ) throw new Error("REHBER_ACCESS_DENIED")

    // REH-047 (#770): lock canonical + source cards (deterministic order)
    // so concurrent edits/merges cannot race the reversal, then decide the
    // canonical-field conflict BEFORE any write.
    const lockIds = [String(merge.canonical_contact_id), String(merge.source_contact_id)].sort()
    await manager.execute(
      "SELECT id FROM da_org_contact WHERE id IN (?, ?) AND organization_id = ? AND deleted_at IS NULL FOR UPDATE",
      [lockIds[0], lockIds[1], organizationId]
    )
    const canonicalNowRows = await this.listOrgContacts(
      { id: merge.canonical_contact_id, organization_id: organizationId },
      { take: 1 },
      sharedContext
    )
    const canonicalNow = canonicalNowRows[0]
    if (!canonicalNow || canonicalNow.deleted_at) throw new Error("REHBER_CONTACT_NOT_FOUND")

    const keepCanonical = input.conflict_resolution === "keep_canonical"
    const preservedFields = (merge.preserved_fields ?? {}) as Record<string, unknown>
    const patchKeys = ["business_email", "business_phone", "tax_office", "tax_number", "notes"].filter(
      (k) => k in preservedFields && preservedFields[k] !== undefined
    )
    const snapshotFields = ((merge as any).canonical_before?.fields ?? null) as Record<string, unknown> | null
    const channelDefaults = (((merge as any).canonical_before?.channel_defaults ?? {}) as Record<string, boolean>)
    const revertPatch: Record<string, unknown> = {}
    if (patchKeys.length > 0) {
      if (!snapshotFields) {
        // Legacy merge without snapshot: never guess prior values.
        if (!keepCanonical) throw new Error("REHBER_UNMERGE_SNAPSHOT_MISSING")
      } else {
        for (const key of patchKeys) {
          const current = (canonicalNow as any)[key] ?? null
          const mergedValue = preservedFields[key] ?? null
          const snapshotValue = snapshotFields[key] ?? null
          if (current === mergedValue) {
            revertPatch[key] = snapshotValue
          } else if (current === snapshotValue) {
            // Already at snapshot value; nothing to revert for this key.
          } else if (!keepCanonical) {
            // Post-merge user edit: never silently overwrite.
            throw new Error("REHBER_UNMERGE_CONFLICT")
          }
        }
      }
    }

    const movedRelIds = (Array.isArray(merge.moved_relationship_ids) ? merge.moved_relationship_ids : []) as string[]
    const movedChannelIds = (Array.isArray(merge.moved_channel_ids) ? merge.moved_channel_ids : []) as string[]
    for (const relId of movedRelIds) {
      const rows = await this.listOrgContactRelationships(
        { id: relId, organization_id: organizationId },
        { take: 1 },
        sharedContext
      )
      const rel = rows[0]
      // REH-047: missing/misplaced provenance fails closed (whole tx rolls
      // back) — never silently skip a moved row.
      if (!rel || rel.contact_id !== merge.canonical_contact_id) {
        throw new Error("REHBER_UNMERGE_PROVENANCE_MISSING")
      }
      await this.createOrgContactRelationships(
        {
          organization_id: organizationId,
          contact_id: merge.source_contact_id,
          relationship_type: rel.relationship_type,
          related_contact_id: rel.related_contact_id ?? null,
          role_label: rel.role_label ?? null,
          starts_at: rel.starts_at ?? null,
          ends_at: rel.ends_at ?? null,
          notes: rel.notes ?? null,
          created_by_person_id: actor.personId,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
      await this.deleteOrgContactRelationships({ id: relId }, {}, sharedContext)
    }
    for (const chId of movedChannelIds) {
      const rows = await this.listOrgContactChannels(
        { id: chId, organization_id: organizationId },
        { take: 1 },
        sharedContext
      )
      const ch = rows[0]
      if (!ch || ch.contact_id !== merge.canonical_contact_id) {
        throw new Error("REHBER_UNMERGE_PROVENANCE_MISSING")
      }
      await this.createOrgContactChannels(
        {
          organization_id: organizationId,
          contact_id: merge.source_contact_id,
          channel_kind: ch.channel_kind,
          label: ch.label ?? null,
          purpose: ch.purpose,
          value: ch.value,
          is_default: typeof channelDefaults[chId] === "boolean" ? channelDefaults[chId] : (ch.is_default ?? false),
          created_by_person_id: actor.personId,
          updated_by_person_id: actor.personId,
        },
        sharedContext
      )
      await this.deleteOrgContactChannels({ id: chId }, {}, sharedContext)
    }
    if (Object.keys(revertPatch).length > 0) {
      await this.updateOrgContacts(
        { id: merge.canonical_contact_id, ...revertPatch, updated_by_person_id: actor.personId },
        sharedContext
      )
    }
    await this.updateOrgContacts(
      { id: merge.source_contact_id, status: "active", updated_by_person_id: actor.personId },
      sharedContext
    )
    await this.updateOrgContactMerges(
      { id: merge.id, unmerged_at: new Date(), unmerged_by_person_id: actor.personId },
      sharedContext
    )
    const refreshed = await this.listOrgContactMerges(
      { id: merge.id, organization_id: organizationId },
      { take: 1 },
      sharedContext
    )
    const currentMerge = refreshed[0] ?? merge
    const audit = await this.createOrgContactAuditEvents(
      {
        module: REHBER_SOURCE,
        organization_id: organizationId,
        actor_person_id: actor.personId,
        actor_type: actor.actorType,
        actor_id: actor.actorId,
        role_context: actor.role,
        action: "contact.unmerged",
        resource: "org_contact",
        target_id: merge.source_contact_id,
        occurred_at: new Date(),
        changed_fields: { fields: ["unmerged", merge.id] },
      },
      sharedContext
    )
    if (!audit?.id || audit.target_id !== merge.source_contact_id || audit.organization_id !== organizationId) {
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
    if (!outbox?.id || outbox.source_audit_event_id !== audit.id) throw new Error("REHBER_OUTBOX_CARDINALITY")
    return { merge: currentMerge }
  }

  async listLiveContacts(
    organizationId: string,
    filters: { contact_type?: string; status?: string } = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    // Internal controlled scan only (duplicate candidates, import preview).
    // Public routes must use listContactsPage; this scan fails closed
    // above a hard row cap instead of growing memory without bound.
    const MAX_INTERNAL_SCAN = 10000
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
      if (all.length > MAX_INTERNAL_SCAN) throw new Error("REHBER_LIST_TOO_LARGE")
      if (!Array.isArray(batch) || batch.length < pageSize) break
    }
    return all
  }

  /** REH-049 (#770): real server-side keyset pagination + org-scoped search
   * for the public Organization list route. Search covers the card's own
   * name/legal/contact fields plus relationship role/type and channel
   * values (bounded id resolution); limit is hard-clamped and the cursor
   * predicate is DB-level, so page size and response size stay bounded. */
  async listContactsPage(
    organizationId: string,
    options: { cursor?: string | null; limit?: number; q?: string | null; contact_type?: string; status?: string } = {},
    @MedusaContext() sharedContext: RehberMutationContext | undefined
  ) {
    // The context decorator may supply its own object before JavaScript
    // parameter defaults run. Normalize explicitly so both decorated runtime
    // calls and direct service tests share one stable context value.
    sharedContext ??= {}
    const limit = clampRehberPageLimit(options.limit)
    const cursor = decodeRehberCursor(options.cursor)
    const qRaw = typeof options.q === "string" ? options.q.trim() : ""
    if (qRaw.length > 100) throw new RehberInputError("Arama metni çok uzun")

    // Relationship/channel searches are resolved to a bounded contact-ID set;
    // the card page itself is fetched with exact PostgreSQL keyset precision.
    const matchedIds = new Set<string>()
    const pattern = qRaw ? "%" + escapeRehberLike(qRaw) + "%" : null
    if (qRaw) {
      const rels = await this.listOrgContactRelationships(
        {
          organization_id: organizationId,
          deleted_at: null,
          $or: [{ role_label: { $ilike: pattern } }, { relationship_type: { $ilike: pattern } }],
        },
        { take: 200 },
        sharedContext
      )
      for (const r of rels as any[]) matchedIds.add(String(r.contact_id))
      const chans = await this.listOrgContactChannels(
        {
          organization_id: organizationId,
          deleted_at: null,
          $or: [{ value: { $ilike: pattern } }, { label: { $ilike: pattern } }],
        },
        { take: 200 },
        sharedContext
      )
      for (const c of chans as any[]) matchedIds.add(String(c.contact_id))
    }

    const where = [
      'c."organization_id" = ?',
      'c."deleted_at" IS NULL',
      ' (?::timestamptz IS NULL OR (c."created_at", c."id") > (?::timestamptz, ?::text))',
      ' (?::text IS NULL OR c."contact_type" = ?::text)',
      ' (?::text IS NULL OR c."status" = ?::text)',
    ]
    const params: unknown[] = [
      organizationId,
      cursor?.t ?? null,
      cursor?.t ?? null,
      cursor?.id ?? null,
      options.contact_type ?? null,
      options.contact_type ?? null,
      options.status ?? null,
      options.status ?? null,
    ]
    if (qRaw && pattern !== null) {
      const search = [
        'c."display_name" ILIKE ?::text',
        'c."legal_name" ILIKE ?::text',
        'c."company_alias" ILIKE ?::text',
        'c."business_email" ILIKE ?::text',
        'c."business_phone" ILIKE ?::text',
      ]
      params.push(pattern, pattern, pattern, pattern, pattern)
      const ids = [...matchedIds]
      if (ids.length > 0) {
        search.push('c."id" IN (' + ids.map(() => "?::text").join(",") + ")")
        params.push(...ids)
      }
      where.push(" (" + search.join(" OR ") + ")")
    }

    const query = [
      `SELECT c."id", to_char(c."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursor_created_at"`,
      'FROM "da_org_contact" c',
      "WHERE " + where.join(" AND "),
      'ORDER BY c."created_at" ASC, c."id" ASC',
      "LIMIT ?",
    ].join(" ")
    params.push(limit + 1)

    const executor = resolveRehberPageExecutor_(
      sharedContext,
      sharedContext.rehberPageConnection ?? (this as any).__pg_connection__,
      (this as any).baseRepository_,
      (this as any).rehberPageExecute_,
    )
    const rawResult: any = await executor.execute(query, params)
    const rawRows: any[] = Array.isArray(rawResult?.rows)
      ? rawResult.rows
      : Array.isArray(rawResult?.[0])
        ? rawResult[0]
        : Array.isArray(rawResult)
          ? rawResult
          : []
    const liveRows = rawRows.filter((row: any) => row && typeof row.id === "string")
    const hasMore = liveRows.length > limit
    const pageKeys = liveRows.slice(0, limit)

    // Fetch canonical model rows through Medusa's generated service, then
    // restore the exact order from the raw SQL page. Cursor text remains
    // separate from Date-valued model fields so microseconds are not lost.
    const pageIds = pageKeys.map((row: any) => String(row.id))
    let contacts: any[] = []
    if (pageIds.length > 0) {
      const contactFilter: Record<string, any> = {
        organization_id: organizationId,
        deleted_at: null,
        id: { $in: pageIds },
      }
      if (options.contact_type) contactFilter.contact_type = options.contact_type
      if (options.status) contactFilter.status = options.status
      const contactResult: any = await this.listOrgContacts(
        contactFilter,
        { take: pageIds.length },
        sharedContext
      )
      const modelRows: any[] = (Array.isArray(contactResult?.[0]) ? contactResult[0] : contactResult) || []
      const byId = new Map(modelRows.filter((row: any) => row && !row.deleted_at).map((row: any) => [String(row.id), row]))
      contacts = pageIds.map((id) => byId.get(id)).filter(Boolean)
    }

    const last = pageKeys[pageKeys.length - 1]
    const lastTime = last?._cursor_created_at
    if (hasMore && (
      typeof lastTime !== "string" ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(lastTime) ||
      !Number.isFinite(Date.parse(lastTime)) ||
      !last?.id
    )) {
      throw new Error("REHBER_CURSOR_ROW_INVALID")
    }

    // S6b/A5: bounded relationship-state projection for the page so UIs
    // derive depart/badge from real relationships, not legacy columns.
    if (contacts.length > 0) {
      const contactsPageIds = contacts.map((c: any) => String(c.id))
      const rels = await this.listOrgContactRelationships(
        { organization_id: organizationId, deleted_at: null, contact_id: { $in: contactsPageIds } },
        { take: 500 },
        sharedContext
      )
      const byContact = new Map<string, any[]>()
      for (const r of rels as any[]) {
        const key = String(r.contact_id)
        const arr = byContact.get(key) ?? []
        arr.push(r)
        byContact.set(key, arr)
      }
      for (const c of contacts as any[]) {
        const list = byContact.get(String(c.id)) ?? []
        c.active_relationship_types = [...new Set(list.filter((r: any) => !r.ends_at).map((r: any) => String(r.relationship_type)))]
        c.employee_relationship_ended = list.some((r: any) => r.relationship_type === "employee" && r.ends_at)
      }
    }

    return {
      contacts,
      has_more: hasMore,
      next_cursor: hasMore && last ? encodeRehberCursor({ t: String(lastTime), id: String(last.id) }) : null,
      limit,
    }
  }

  /** REH-049 (#770): single-card existence resolution for cross-module
   * callers (HR contact resolver): one org+id+status scoped lookup, never
   * a full-list scan. Returns the card only when live AND active. */
  async resolveActiveContact(
    organizationId: string,
    contactId: string,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const row = await this.getLiveContact(organizationId, contactId, sharedContext)
    if (!row || (row as any).status !== "active") return null
    return row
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
    // A2-residual: subresource writes run the same domain validation as
    // create (single-default/date-order/enum discipline), never raw input.
    const validated = validateRelationships(relationships)
    return this.mutateContactWithChildren_(
      "relationship",
      organizationId,
      contactId,
      { relationships: validated },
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
    const validated = validateChannels(channels)
    return this.mutateContactWithChildren_(
      "channel",
      organizationId,
      contactId,
      { channels: validated },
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

  private async managerHasBusinessRefs_(
    manager: { execute(sql: string, params: unknown[]): Promise<unknown> },
    organizationId: string,
    contactId: string
  ): Promise<boolean> {
    // REH-046 (#770): every live reference surface that would be orphaned
    // or lose history on delete blocks with 409:
    // - vehicle contact links (Vehicle module)
    // - quote target (da_quote.target_contact_id, current model)
    // - quote legacy recipient mirror (da_quote.recipient_contact_id)
    // - per-send recipients (da_quote_send.recipient_contact_id) — a card
    //   used ONLY as a send recipient previously slipped through.
    // - quote versions target/recipient mirrors
    // - own relationship rows (contact or related side) and channels.
    // Reads stay within the shared transaction manager; tables are
    // org-scoped selects only (no cross-module writes, ADR-0005/0006 safe).
    const checks = [
      `select 1 from "da_vehicle_contact_link" where organization_id = ? and contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_quote" where organization_id = ? and target_contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_quote" where organization_id = ? and recipient_contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_quote_send" where organization_id = ? and recipient_contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_quote_version" where organization_id = ? and (target_contact_id = ? or recipient_contact_id = ?) and deleted_at is null limit 1`,
      `select 1 from "da_org_contact_relationship" where organization_id = ? and contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_org_contact_relationship" where organization_id = ? and related_contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_org_contact_channel" where organization_id = ? and contact_id = ? and deleted_at is null limit 1`,
      `select 1 from "da_hr_employee" where organization_id = ? and org_contact_id = ? and deleted_at is null limit 1`,
    ]
    for (const sql of checks) {
      // Fail closed: a failed reference check must never allow the delete.
      const isVersionCheck = sql.includes("da_quote_version")
      const rows = (await manager.execute(
        sql,
        isVersionCheck ? [organizationId, contactId, contactId] : [organizationId, contactId]
      )) as any[]
      if (Array.isArray(rows) && rows.length > 0) return true
    }
    return false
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
      company_alias: row.company_alias ?? null,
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