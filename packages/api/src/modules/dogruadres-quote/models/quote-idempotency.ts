import { model } from "@medusajs/framework/utils"

export const QuoteIdempotency = model.define("da_quote_idempotency", {
  id: model.id({ prefix: "daqi" }).primaryKey(),
  organization_id: model.text(),
  actor_person_id: model.text(),
  operation: model.enum(["create", "clone"]),
  idempotency_key: model.text(),
  payload_hash: model.text().nullable(),
  quote_id: model.text(),
})
