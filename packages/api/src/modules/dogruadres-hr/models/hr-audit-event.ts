import { model } from "@medusajs/framework/utils"
import { HR_ACTIONS } from "../audit-envelope"

export const HrAuditEvent = model.define("da_hr_audit_event", {
  id: model.id({ prefix: "dahae" }).primaryKey(),
  module: model.enum(["dogruadres-hr"]).default("dogruadres-hr"),
  organization_id: model.text(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  role_context: model.enum(["owner", "admin", "member"]),
  action: model.enum([...HR_ACTIONS]),
  resource: model.text(),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  changed_fields: model.json(),
})
