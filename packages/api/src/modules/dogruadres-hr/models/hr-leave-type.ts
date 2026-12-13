import { model } from "@medusajs/framework/utils"

/** Company-configured leave type. No statutory entitlement is implied. */
export const HrLeaveType = model
  .define("da_hr_leave_type", {
    id: model.id({ prefix: "dahlt" }).primaryKey(),
    organization_id: model.text(),
    name: model.text(),
    unit: model.enum(["days", "hours"]).default("days"),
    paid: model.boolean().default(true),
    active: model.boolean().default(true),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_leave_type_org_name_live",
      on: ["organization_id", "name"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ])
