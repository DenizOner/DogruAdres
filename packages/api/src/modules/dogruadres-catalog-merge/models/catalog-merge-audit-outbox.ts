import { model } from "@medusajs/framework/utils"
import { CatalogMergeAuditEvent } from "./catalog-merge-audit-event"

export const CatalogMergeAuditOutbox = model
  .define("da_catalog_merge_audit_outbox", {
    id: model.id({ prefix: "dacmao" }).primaryKey(),
    source_audit_event: model.belongsTo(() => CatalogMergeAuditEvent),
    source_module: model.enum(["dogruadres-catalog-merge"]).default("dogruadres-catalog-merge"),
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
      name: "IDX_da_catalog_merge_outbox_source_unique",
      on: ["source_module", "source_audit_event_id"],
      unique: true,
      where: null,
    },
  ])
  .checks([
    {
      name: "da_catalog_merge_outbox_attempt_bounds",
      expression: '"attempt_count" between 0 and 5',
    },
  ])
