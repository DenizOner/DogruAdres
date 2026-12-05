import { model } from "@medusajs/framework/utils"

export const QuoteOrgSettings = model.define("da_quote_org_settings", {
  id: model.id({ prefix: "daqos" }).primaryKey(),
  organization_id: model.text(),
  default_validity_business_days: model.number().default(7),
  default_draft_watermark: model.boolean().default(true),
  watermark_text: model.text().default("TASLAK"),
  next_sequence: model.number().default(1),
  updated_by_person_id: model.text(),
})
