import { model } from "@medusajs/framework/utils"

export const InventoryAuditEvent = model.define("da_inventory_audit_event", {
  id: model.id({ prefix: "daiae" }).primaryKey(),
  module: model.enum(["dogruadres-inventory"]).default("dogruadres-inventory"),
  organization_id: model.text(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  role_context: model.enum(["owner", "admin", "member"]),
  action: model.enum([
    "inventory.created",
    "inventory.adjusted",
    "inventory.transferred_to_offer",
    "inventory.transfer_compensated",
    "inventory.transfer_completed",
  ]),
  resource: model.enum(["internal_inventory_item"]).default("internal_inventory_item"),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  changed_fields: model.json(),
})
