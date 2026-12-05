import { model } from "@medusajs/framework/utils"
import { QuoteAuditEvent } from "./quote-audit-event"

export const QuoteAuditOutbox = model
  .define("da_quote_audit_outbox", {
    id: model.id({ prefix: "daqob" }).primaryKey(),
    source_audit_event: model.belongsTo(() => QuoteAuditEvent, {
      mappedBy: "id",
    }),
    source_module: model.enum(["dogruadres-quote"]).default("dogruadres-quote"),
    envelope_version: model.number().default(1),
    envelope: model.json(),
    status: model.enum(["pending", "delivered", "quarantined"]).default("pending"),
    attempt_count: model.number().default(0),
    next_attempt_at: model.dateTime(),
    lease_token: model.text().nullable(),
    lease_expires_at: model.dateTime().nullable(),
    delivered_at: model.dateTime().nullable(),
    last_error_code: model.text().nullable(),
  })
  .indexes([
    {
      name: "IDX_da_quote_audit_outbox_source",
      on: ["source_module", "source_audit_event_id"],
      unique: true,
    },
    {
      name: "IDX_da_quote_audit_outbox_delivery",
      on: ["status", "next_attempt_at"],
    },
  ])
  .checks([
    {
      name: "CHK_da_quote_audit_outbox_attempt_bounds",
      expression: "attempt_count >= 0 AND attempt_count <= 20",
    },
    {
      name: "CHK_da_quote_audit_outbox_delivery_state",
      expression:
        "(status = 'delivered' AND delivered_at IS NOT NULL AND lease_token IS NULL AND lease_expires_at IS NULL) OR (status = 'quarantined' AND last_error_code IS NOT NULL AND lease_token IS NULL AND lease_expires_at IS NULL) OR (status = 'pending' AND delivered_at IS NULL)",
    },
  ])
