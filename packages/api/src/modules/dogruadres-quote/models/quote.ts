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
  // #779 G02: commercial target of the quote, independent of send
  // recipients. recipient_* columns above are the legacy mirror of the
  // target (kept lossless for pre-G02 rows); recordSend never writes
  // either target_* or (since G02) the legacy mirror. Rows whose
  // original target cannot be proven after a send are flagged
  // target_legacy_unknown instead of guessing the last send recipient.
  target_contact_id: model.text().nullable(),
  target_name: model.text().nullable(),
  target_legacy_unknown: model.boolean().default(false),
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
}).indexes([
  {
    name: "IDX_da_quote_org_created_live",
    on: ["organization_id", "created_at", "id"],
    where: "deleted_at IS NULL",
  },
  {
    name: "IDX_da_quote_org_vehicle_created_live",
    on: ["organization_id", "vehicle_id", "created_at", "id"],
    where: "deleted_at IS NULL",
  },
  {
    name: "IDX_da_quote_org_target_created_live",
    on: ["organization_id", "target_contact_id", "created_at", "id"],
    where: "deleted_at IS NULL",
  },
])
