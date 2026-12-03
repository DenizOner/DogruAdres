import { model } from "@medusajs/framework/utils"

export const CatalogMergeAuditEvent = model.define("da_catalog_merge_audit_event", {
  id: model.id({ prefix: "dacmae" }).primaryKey(),
  module: model.enum(["dogruadres-catalog-merge"]).default("dogruadres-catalog-merge"),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  action: model.enum(["catalog.merged", "catalog.unmerged"]),
  resource: model.enum(["canonical_product_mapping"]).default("canonical_product_mapping"),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  details: model.json(),
})
