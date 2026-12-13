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
  recipient_contact_id: model.text().nullable(),
  // #779 G02: target snapshot frozen with this version. The legacy
  // recipient_* pair mirrors the same target for pre-G02 rows only;
  // sends never mutate version target fields.
  target_contact_id: model.text().nullable(),
  target_name: model.text().nullable(),
  vehicle_id: model.text().nullable(),
  // #779 G01: vehicle identity snapshot frozen with this version.
  // NULL on pre-G01 versions means "not recorded historically" —
  // readers must not substitute live vehicle rows for these fields.
  vehicle_plate: model.text().nullable(),
  vehicle_vin: model.text().nullable(),
  vehicle_make: model.text().nullable(),
  vehicle_model: model.text().nullable(),
  vehicle_model_year: model.number().nullable(),
  vehicle_label: model.text().nullable(),
  approved_by_person_id: model.text().nullable(),
  approved_at: model.dateTime().nullable(),
  approved_version: model.number().nullable(),
  sent_at: model.dateTime().nullable(),
  sent_by_person_id: model.text().nullable(),
  recipient_channel: model.enum(["email", "phone", "whatsapp", "manual"]).nullable(),
  company_legal_name: model.text().nullable(),
  company_tax_identifier: model.text().nullable(),
  company_phone: model.text().nullable(),
  company_address: model.text().nullable(),
  notes: model.text().nullable(),
  created_by_person_id: model.text(),
})
