import { model } from "@medusajs/framework/utils"
import { InventoryAuditEvent } from "./inventory-audit-event"

export const InventoryAuditOutbox = model
  .define("da_inventory_audit_outbox", {
    id: model.id({ prefix: "daiao" }).primaryKey(),
    source_audit_event: model.belongsTo(() => InventoryAuditEvent),
    source_module: model.enum(["dogruadres-inventory"]).default("dogruadres-inventory"),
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
      name: "IDX_da_inventory_outbox_source_unique",
      on: ["source_module", "source_audit_event_id"],
      unique: true,
      where: null,
    },
    {
      name: "IDX_da_inventory_outbox_delivery_due",
      on: ["status", "next_attempt_at", "lease_expires_at", "created_at", "id"],
    },
  ])
  .checks([
    {
      name: "da_inventory_outbox_attempt_bounds",
      expression: '"attempt_count" between 0 and 5',
    },
  ])
