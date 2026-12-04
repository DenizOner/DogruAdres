import { model } from "@medusajs/framework/utils"

/**
 * Organization-scoped link between a Vehicle (da_vehicle) and a Rehber Contact (da_org_contact).
 * Preserves history via unlinked_at instead of hard deletion; never auto-merges with da_person.
 */
export const VehicleContactLink = model
  .define("da_vehicle_contact_link", {
    id: model.id({ prefix: "davcl" }).primaryKey(),
    organization_id: model.text(),
    vehicle_id: model.text(),
    contact_id: model.text(),
    role_label: model.enum(["driver", "owner", "manager", "contact"]).default("contact"),
    notes: model.text().nullable(),
    linked_by_person_id: model.text(),
    unlinked_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_da_vehicle_contact_live",
      on: ["organization_id", "vehicle_id", "contact_id"],
      unique: true,
      where: "deleted_at IS NULL AND unlinked_at IS NULL",
    },
    {
      name: "IDX_da_vehicle_contact_org_vehicle",
      on: ["organization_id", "vehicle_id"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_vehicle_contact_org_contact",
      on: ["organization_id", "contact_id"],
      where: "deleted_at IS NULL",
    },
  ])
