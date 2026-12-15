import { model } from "@medusajs/framework/utils"

/** Sensitive compensation record (amount in minor units, e.g. kurus/cents).
 * History only — this is NOT payroll: no tax/SGK/net computation exists.
 * Overlapping effective ranges per employee+kind are rejected by service
 * checks and a DB exclusion constraint. */
export const HrCompensation = model
  .define("da_hr_compensation", {
    id: model.id({ prefix: "dahcp" }).primaryKey(),
    organization_id: model.text(),
    employee_id: model.text(),
    kind: model.enum(["gross", "net"]),
    basis: model.enum(["hourly", "daily", "weekly", "monthly"]).nullable(),
    amount_minor: model.number(),
    currency: model.text(),
    effective_from: model.dateTime(),
    effective_to: model.dateTime().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_compensation_org_employee_live",
      on: ["organization_id", "employee_id"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_compensation_amount_positive",
      expression: '"amount_minor" > 0',
    },
    {
      name: "da_hr_compensation_currency_len",
      expression: 'length("currency") = 3',
    },
    {
      name: "da_hr_compensation_date_order",
      expression: '("effective_to" IS NULL OR "effective_to" >= "effective_from")',
    },
  ])
