import { model } from "@medusajs/framework/utils"

export const QuoteAuditEvent = model.define("da_quote_audit_event", {
  id: model.id({ prefix: "daqaud" }).primaryKey(),
  module: model.enum(["dogruadres-quote"]).default("dogruadres-quote"),
  organization_id: model.text(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  role_context: model.enum(["owner", "admin", "member"]),
  action: model.enum([
    "quote.created",
    "quote.updated",
    "quote.version_created",
    "quote.cloned",
    "quote.approved",
    "quote.status_changed",
    "quote.sent_recorded",
    "quote.settings_updated",
    "quote.exported",
    "quote.deleted",
  ]),
  resource: model.enum(["quote", "quote_settings"]).default("quote"),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  changed_fields: model.json(),
})
