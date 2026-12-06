import { model } from "@medusajs/framework/utils"

export const Quote = model.define("da_quote", {
  id: model.id({ prefix: "daqt" }).primaryKey(),
  organization_id: model.text(),
  vehicle_id: model.text().nullable(),
  quote_number: model.text(),
  title: model.text(),
  status: model
    .enum(["draft", "approved", "sent", "accepted", "rejected", "expired", "cancelled"])
    .default("draft"),
  currency: model.enum(["TRY"]).default("TRY"),
  subtotal_kurus: model.number().default(0),
  tax_kurus: model.number().default(0),
  total_kurus: model.number().default(0),
  validity_business_days: model.number().default(7),
  valid_until: model.dateTime(),
  draft_watermark_enabled: model.boolean().default(true),
  watermark_text: model.text().default("TASLAK"),
  recipient_name: model.text().nullable(),
  recipient_contact_id: model.text().nullable(),
  recipient_channel: model.enum(["email", "phone", "whatsapp", "manual"]).nullable(),
  approved_by_person_id: model.text().nullable(),
  approved_at: model.dateTime().nullable(),
  approved_version: model.number().nullable(),
  sent_at: model.dateTime().nullable(),
  sent_by_person_id: model.text().nullable(),
  cloned_from_quote_id: model.text().nullable(),
  active_version: model.number().default(1),
  created_by_person_id: model.text(),
  notes: model.text().nullable(),
})
