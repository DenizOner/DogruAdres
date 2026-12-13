import { model } from "@medusajs/framework/utils"

export const QuoteSend = model.define("da_quote_send", {
  id: model.id({ prefix: "daqs" }).primaryKey(),
  organization_id: model.text(),
  quote_id: model.text(),
  version_number: model.number(),
  recipient_name: model.text(),
  recipient_contact_id: model.text().nullable(),
  recipient_channel: model.enum(["email", "phone", "whatsapp", "manual"]),
  sent_at: model.dateTime(),
  sent_by_person_id: model.text(),
  // #779 G02: optional client idempotency key; unique per
  // (organization, quote) when present so a retried send request
  // cannot create a duplicate append-only history row.
  idempotency_key: model.text().nullable(),
})
