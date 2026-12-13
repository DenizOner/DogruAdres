import { model } from "@medusajs/framework/utils"

/** Flat department list entry (no hierarchy, no org chart). Archived rows
 * stay referable from historical periods but cannot be newly assigned. */
export const HrDepartment = model
  .define("da_hr_department", {
    id: model.id({ prefix: "dahed" }).primaryKey(),
    organization_id: model.text(),
    name: model.text(),
    status: model.enum(["active", "archived"]).default("active"),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_department_org_name_live",
      on: ["organization_id", "name"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_department_name_nonempty",
      expression: 'length(btrim("name")) > 0',
    },
  ])
