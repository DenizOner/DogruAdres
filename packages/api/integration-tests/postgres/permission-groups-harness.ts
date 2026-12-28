/**
 * KM-22 harness: binds the REAL AccessService persist helper
 * (IdentityCoreOperations.persistAuditEventsWithOutbox_, the canonical
 * module-owned audit+outbox writer) to a Bun-SQL transaction, exactly
 * like the sibling foundation-membership-transaction harness does for
 * createAuditEvents/createAuditOutboxes. No production logic is faked:
 * the helper itself (audit event + outbox in one transaction, with
 * cardinality assertions) is the production implementation.
 */
import type { Context } from "@medusajs/framework/types"
import AccessService from "../../src/modules/dogruadres-access/service"
import { IdentityCoreOperations } from "../../src/modules/dogruadres-access/identity/identity-core-operations"
import { PermissionGroupOperations } from "../../src/modules/dogruadres-access/authorization/permission-groups"
import { PlatformStaffOperations } from "../../src/modules/dogruadres-access/platform/staff-grants"
import { OwnerRemovalOperations } from "../../src/modules/dogruadres-access/authorization/owner-removals"
import { AccountLifecycleOperations } from "../../src/modules/dogruadres-access/platform/account-lifecycle"
import { EmailChangeOperations } from "../../src/modules/dogruadres-access/platform/email-change"
import { ExceptionalRecoveryOperations } from "../../src/modules/dogruadres-access/platform/exceptional-recovery"
import { AppearancePreferencesOperations } from "../../src/modules/dogruadres-access/platform/appearance-preferences"
import { randomUUID } from "node:crypto"
import type { FoundationAuditInput } from "../../src/modules/dogruadres-access/foundation-types"

type SqlResultRow = Record<string, unknown>
type SqlTransaction = {
  unsafe(query: string, params?: readonly unknown[]): Promise<SqlResultRow[]>
}
type SqlBind = (
  transaction: SqlTransaction,
  query: string,
  params?: unknown[],
) => Promise<SqlResultRow[]>
type AuditEventRow = FoundationAuditInput & { id: string }
type AuditOutboxInput = {
  source_audit_event_id: string
  source_module: string
  envelope_version: number
  envelope: Record<string, unknown>
  status: "pending"
}
type AuditOutboxRow = {
  id: string
  source_audit_event_id: string
  source_module: string
}

export function identityCoreOperationsForTest(tx: SqlTransaction, sqlBind: SqlBind) {
  const manager = {
    execute: (query: string, params: unknown[] = []) => sqlBind(tx, query, params),
    flush: async () => undefined,
  }
  const context = { transactionManager: manager } as Context

  // The test service double exposes only the two CRUD operations consumed by
  // the real IdentityCoreOperations audit/outbox writer.
  const service = Object.assign(Object.create(AccessService.prototype), {
    createAuditEvents: async (
      events: FoundationAuditInput[],
      ctx: Context,
    ): Promise<AuditEventRow[]> => {
      void ctx
      const out: AuditEventRow[] = []
      for (const event of events) {
        const id = "daaud_" + randomUUID()
        const rows = await tx.unsafe(
          "insert into da_audit_event (id,actor_person_id,actor_type,actor_id,role_context,organization_id,action,module,resource,target_id,previous_values,new_values,occurred_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13) returning *",
          [id, event.actor_person_id, event.actor_type, event.actor_id, event.role_context ?? null, event.organization_id ?? null, event.action, event.module, event.resource, event.target_id ?? null, JSON.stringify(event.previous_values ?? null), JSON.stringify(event.new_values ?? null), event.occurred_at],
        )
        const inserted = rows[0]
        if (!inserted || typeof inserted.id !== "string") {
          throw new Error("Audit event insert did not return its canonical ID")
        }
        out.push({ ...event, id: inserted.id })
      }
      return out
    },
    createAuditOutboxes: async (
      items: AuditOutboxInput[],
      ctx: Context,
    ): Promise<AuditOutboxRow[]> => {
      void ctx
      const out: AuditOutboxRow[] = []
      for (const item of items) {
        const rows = await tx.unsafe(
          "insert into da_audit_outbox (id,source_audit_event_id,source_module,envelope_version,envelope,status) values ($1,$2,$3,$4,$5::jsonb,$6) returning *",
          ["daaob_" + randomUUID(), item.source_audit_event_id, item.source_module, item.envelope_version, JSON.stringify(item.envelope), item.status],
        )
        const inserted = rows[0]
        if (
          !inserted ||
          typeof inserted.id !== "string" ||
          typeof inserted.source_audit_event_id !== "string" ||
          typeof inserted.source_module !== "string"
        ) {
          throw new Error("Audit outbox insert did not return its canonical identity")
        }
        out.push({
          id: inserted.id,
          source_audit_event_id: inserted.source_audit_event_id,
          source_module: inserted.source_module,
        })
      }
      return out
    },
  }) as AccessService

  const core = Object.assign(Object.create(IdentityCoreOperations.prototype), { svc: service }) as IdentityCoreOperations
  const persist = core.persistAuditEventsWithOutbox.bind(core)
  const ops = new PermissionGroupOperations(service, persist)
  const staffOps = new PlatformStaffOperations(persist)
  const ownerRemovals = new OwnerRemovalOperations(service, persist)
  const accountLifecycle = new AccountLifecycleOperations(service, persist)
  const emailChange = new EmailChangeOperations(service, persist)
  const exceptionalRecovery = new ExceptionalRecoveryOperations(service, persist)
  const appearance = new AppearancePreferencesOperations(service)
  const securityDb = { execute: (query: string, params: unknown[] = []) => sqlBind(tx, query, params) }
  return { service, ops, staffOps, ownerRemovals, accountLifecycle, emailChange, exceptionalRecovery, appearance, context, securityDb }
}
