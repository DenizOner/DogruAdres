import { model } from "@medusajs/framework/utils"

/**
 * Business relationships of a Rehber card (REH-K03).
 * A card may carry many relationships at once, and a person/company card may
 * represent many organizations (representative relationship). Ending one
 * relationship never ends the card or its other relationships. Employment
 * periods, vehicle driving and digital permissions stay owned by their own
 * domain modules; this table only records Rehber business relationships.
 */
export const OrgContactRelationship = model
  .define("da_org_contact_relationship", {
    id: model.id({ prefix: "dacrel" }).primaryKey(),
    organization_id: model.text(),
    contact_id: model.text(),
    relationship_type: model
      .enum(["customer", "supplier", "employee", "representative", "other"])
      .default("other"),
    related_contact_id: model.text().nullable(),
    role_label: model.text().nullable(),
    starts_at: model.dateTime().nullable(),
    ends_at: model.dateTime().nullable(),
    notes: model.text().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_rel_org_contact_live",
      on: ["organization_id", "contact_id"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_rel_org_related_live",
      on: ["organization_id", "related_contact_id"],
      where: "deleted_at IS NULL AND related_contact_id IS NOT NULL",
    },
  ])
  .checks([
    {
      name: "da_org_contact_rel_representative_target",
      expression:
        '("relationship_type" <> \'representative\') OR ("related_contact_id" IS NOT NULL AND length(btrim("related_contact_id")) > 0)',
    },
    {
      name: "da_org_contact_rel_date_order",
      expression:
        '("starts_at" IS NULL OR "ends_at" IS NULL OR "ends_at" >= "starts_at")',
    },
  ])
