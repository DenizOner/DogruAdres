import { model } from "@medusajs/framework/utils"

/**
 * Organization-private contact card ("Rehber", DA-CAT-003).
 *
 * Shared across User Management, Rehber, Personnel Management, and Commercial/Accounting
 * within a single Organization. Never auto-creates a platform Person/User and never
 * auto-merges by email or phone.
 */
export const OrgContact = model
  .define("da_org_contact", {
    id: model.id({ prefix: "dacnt" }).primaryKey(),
    organization_id: model.text(),
    person_id: model.text().nullable(),
    linked_membership_id: model.text().nullable(),
    contact_type: model.enum(["customer", "supplier", "employee", "other"]).default("other"),
    display_name: model.text(),
    business_email: model.text().nullable(),
    business_phone: model.text().nullable(),
    tax_office: model.text().nullable(),
    tax_number: model.text().nullable(),
    notes: model.text().nullable(),
    status: model.enum(["active", "archived"]).default("active"),
    departed_at: model.dateTime().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_org_status_live",
      on: ["organization_id", "status"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_org_person_live",
      on: ["organization_id", "person_id"],
      unique: true,
      where: "deleted_at IS NULL AND person_id IS NOT NULL",
    },
  ])
  .checks([
    {
      name: "da_org_contact_display_name_nonempty",
      expression: 'length(btrim("display_name")) > 0',
    },
  ])
