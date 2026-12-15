import { model } from "@medusajs/framework/utils"

/** Leave request. Approval writes exactly one HrLeaveBalanceEntry
 * (kind=use, unique per request); cancellation of an approved request
 * writes the reversal. Pending requests never consume balance. */
export const HrLeaveRequest = model
  .define("da_hr_leave_request", {
    id: model.id({ prefix: "dahlr" }).primaryKey(),
    organization_id: model.text(),
    employee_id: model.text(),
    leave_type_id: model.text(),
    starts_at: model.dateTime(),
    ends_at: model.dateTime(),
    unit: model.enum(["day", "hour"]).default("day"),
    quantity_minutes: model.number(),
    minutes_per_day_snapshot: model.number().nullable(),
    reason: model.text().nullable(),
    status: model.enum(["pending", "approved", "rejected", "cancelled"]).default("pending"),
    decided_by_person_id: model.text().nullable(),
    decided_at: model.dateTime().nullable(),
    decision_reason: model.text().nullable(),
    created_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_leave_req_org_employee_live",
      on: ["organization_id", "employee_id"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_leave_req_range",
      expression: '"ends_at" >= "starts_at" AND "quantity_minutes" > 0',
    },
  ])
