import { model } from "@medusajs/framework/utils"

/**
 * Multiple contact channels of a Rehber card (REH-K05).
 * Phones, e-mails and addresses live as labelled rows with a usage purpose
 * and an optional default per (kind, purpose). Updating a channel never
 * rewrites historical snapshots in other modules. Legacy single-value
 * business_email/business_phone columns remain for backward compatibility.
 */
export const OrgContactChannel = model
  .define("da_org_contact_channel", {
    id: model.id({ prefix: "dacch" }).primaryKey(),
    organization_id: model.text(),
    contact_id: model.text(),
    channel_kind: model.enum(["phone", "email", "address"]).default("phone"),
    label: model.text().nullable(),
    purpose: model
      .enum(["general", "billing", "shipping", "warehouse", "headquarters"])
      .default("general"),
    value: model.text(),
    is_default: model.boolean().default(false),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_ch_org_contact_live",
      on: ["organization_id", "contact_id"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_ch_org_default_live",
      on: ["organization_id", "contact_id", "channel_kind", "purpose"],
      where: "deleted_at IS NULL AND is_default = true",
    },
  ])
  .checks([
    {
      name: "da_org_contact_ch_value_nonempty",
      expression: 'length(btrim("value")) > 0',
    },
  ])
