import { model } from "@medusajs/framework/utils"
import { OrgContactAuditEvent } from "./org-contact-audit-event"

export const OrgContactAuditOutbox = model
  .define("da_org_contact_audit_outbox", {
    id: model.id({ prefix: "dacao" }).primaryKey(),
    source_audit_event: model.belongsTo(() => OrgContactAuditEvent),
    source_module: model.enum(["dogruadres-rehber"]).default("dogruadres-rehber"),
    envelope_version: model.number().default(1),
    envelope: model.json(),
    status: model.enum(["pending", "delivered", "quarantined"]).default("pending"),
    attempt_count: model.number().default(0),
    next_attempt_at: model.dateTime().nullable(),
    lease_token: model.text().nullable(),
    lease_expires_at: model.dateTime().nullable(),
    delivered_at: model.dateTime().nullable(),
    last_error_code: model
      .enum([
        "SOURCE_INVALID",
        "ENVELOPE_INVALID",
        "INDEX_CONFLICT",
        "INDEX_UNAVAILABLE",
        "ATTEMPTS_EXHAUSTED",
        "RECONCILIATION_DEFERRED",
      ])
      .nullable(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_outbox_source_unique",
      on: ["source_module", "source_audit_event_id"],
      unique: true,
      where: null,
    },
    {
      name: "IDX_da_org_contact_outbox_delivery_due",
      on: ["status", "next_attempt_at", "lease_expires_at", "created_at", "id"],
    },
  ])
  .checks([
    {
      name: "da_org_contact_outbox_attempt_bounds",
      expression: '"attempt_count" between 0 and 5',
    },
  ])
