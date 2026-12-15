import { model } from "@medusajs/framework/utils"

/** One employment period. Rehire opens a NEW row; closed periods are never
 * deleted or overwritten. Overlap is rejected by service checks and by a
 * DB exclusion constraint (btree_gist, see migration). */
export const HrEmploymentPeriod = model
  .define("da_hr_employment_period", {
    id: model.id({ prefix: "dahep" }).primaryKey(),
    organization_id: model.text(),
    employee_id: model.text(),
    department_id: model.text().nullable(),
    title_id: model.text().nullable(),
    work_type: model.text().nullable(),
    store_id: model.text().nullable(),
    start_date: model.dateTime(),
    end_date: model.dateTime().nullable(),
    end_reason: model.text().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_period_org_employee_live",
      on: ["organization_id", "employee_id"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_period_date_order",
      expression: '("end_date" IS NULL OR "end_date" >= "start_date")',
    },
  ])
