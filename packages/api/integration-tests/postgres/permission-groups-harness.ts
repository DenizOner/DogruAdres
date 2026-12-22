/**
 * KM-22 harness: binds the REAL AccessService persist helper
 * (IdentityCoreOperations.persistAuditEventsWithOutbox_, the canonical
 * module-owned audit+outbox writer) to a Bun-SQL transaction, exactly
 * like the sibling foundation-membership-transaction harness does for
 * createAuditEvents/createAuditOutboxes. No production logic is faked:
 * the helper itself (audit event + outbox in one transaction, with
 * cardinality assertions) is the production implementation.
 */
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

export function identityCoreOperationsForTest(tx: any, sqlBind: (tx: any, text: string, params?: unknown[]) => Promise<any[]>) {
  const service = Object.create(AccessService.prototype) as any
  const manager = {
    execute: (query: string, params: unknown[] = []) => sqlBind(tx, query, params),
    flush: async () => undefined,
  }
  const context: any = { transactionManager: manager }
  Object.assign(service, {
    createAuditEvents: async (events: any[], ctx: any) => {
      const out: any[] = []
      for (const event of events) {
        const id = "daaud_" + randomUUID()
        const rows = await tx.unsafe(
          "insert into da_audit_event (id,actor_person_id,actor_type,actor_id,role_context,organization_id,action,module,resource,target_id,previous_values,new_values,occurred_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13) returning *",
          [id, event.actor_person_id, event.actor_type, event.actor_id, event.role_context ?? null, event.organization_id ?? null, event.action, event.module, event.resource, event.target_id ?? null, JSON.stringify(event.previous_values ?? null), JSON.stringify(event.new_values ?? null), event.occurred_at],
        )
        out.push(rows[0])
      }
      return out
    },
    createAuditOutboxes: async (items: any[], _ctx: any) => {
      const out: any[] = []
      for (const item of items) {
        const rows = await tx.unsafe(
          "insert into da_audit_outbox (id,source_audit_event_id,source_module,envelope_version,envelope,status) values ($1,$2,$3,$4,$5::jsonb,$6) returning *",
          ["daaob_" + randomUUID(), item.source_audit_event_id, item.source_module, item.envelope_version, JSON.stringify(item.envelope), item.status],
        )
        out.push(rows[0])
      }
      return out
    },
  })
  const core = Object.create(IdentityCoreOperations.prototype) as any
  // The real helper reads service CRUD through its own `svc` field; point
  // it at our SQL-bound service double (same pattern as siblings). The
  // canonical helper name is persistAuditEventsWithOutbox (no underscore)
  // on IdentityCoreOperations; service.ts exposes it as persistAuditEventsWithOutbox_.
  core.svc = service
  const persist = core.persistAuditEventsWithOutbox.bind(core)
  const ops = new PermissionGroupOperations(service, persist)
  const staffOps = new PlatformStaffOperations(service, persist)
  const ownerRemovals = new OwnerRemovalOperations(service, persist)
  const accountLifecycle = new AccountLifecycleOperations(service, persist)
  const emailChange = new EmailChangeOperations(service, persist)
  const exceptionalRecovery = new ExceptionalRecoveryOperations(service, persist)
  const appearance = new AppearancePreferencesOperations(service)
  const securityDb = { execute: (q: string, p: unknown[] = []) => sqlBind(tx, q, p) }
  return { service, ops, staffOps, ownerRemovals, accountLifecycle, emailChange, exceptionalRecovery, appearance, context, securityDb }
}
