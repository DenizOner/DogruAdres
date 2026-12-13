import { model } from "@medusajs/framework/utils"

/** Flat title list entry (no hierarchy/reporting lines). */
export const HrTitle = model
  .define("da_hr_title", {
    id: model.id({ prefix: "dahet" }).primaryKey(),
    organization_id: model.text(),
    name: model.text(),
    status: model.enum(["active", "archived"]).default("active"),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_title_org_name_live",
      on: ["organization_id", "name"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_title_name_nonempty",
      expression: 'length(btrim("name")) > 0',
    },
  ])
