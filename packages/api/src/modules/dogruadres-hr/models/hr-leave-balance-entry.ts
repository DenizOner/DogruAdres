import { model } from "@medusajs/framework/utils"

/** Append-only leave balance ledger (signed minutes). Balance = SUM(...).
 * Grants/adjustments require an authorized reason; use/reversal entries are
 * system-written from request decisions with idempotency keys. */
export const HrLeaveBalanceEntry = model
  .define("da_hr_leave_balance_entry", {
    id: model.id({ prefix: "dahlb" }).primaryKey(),
    organization_id: model.text(),
    employee_id: model.text(),
    leave_type_id: model.text(),
    kind: model.enum(["grant", "adjustment", "use", "reversal"]),
    amount_minutes: model.number(),
    source_request_id: model.text().nullable(),
    reason: model.text().nullable(),
    created_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_leave_bal_org_employee_live",
      on: ["organization_id", "employee_id", "leave_type_id"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_hr_leave_bal_source_kind_unique",
      on: ["source_request_id", "kind"],
      unique: true,
      where: "deleted_at IS NULL AND source_request_id IS NOT NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_leave_bal_nonzero",
      expression: '"amount_minutes" <> 0',
    },
    {
      name: "da_hr_leave_bal_use_negative",
      expression: '("kind" <> \'use\' OR "amount_minutes" < 0)',
    },
  ])
