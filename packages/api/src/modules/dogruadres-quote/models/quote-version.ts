import { model } from "@medusajs/framework/utils"

export const QuoteVersion = model.define("da_quote_version", {
  id: model.id({ prefix: "daqtv" }).primaryKey(),
  organization_id: model.text(),
  quote_id: model.text(),
  version_number: model.number(),
  status: model.text().default("draft"),
  title: model.text(),
  items_json: model.json(),
  subtotal_kurus: model.number(),
  tax_kurus: model.number(),
  total_kurus: model.number(),
  valid_until: model.dateTime(),
  draft_watermark_enabled: model.boolean().default(true),
  watermark_text: model.text().default("TASLAK"),
  recipient_name: model.text().nullable(),
  notes: model.text().nullable(),
  created_by_person_id: model.text(),
})
