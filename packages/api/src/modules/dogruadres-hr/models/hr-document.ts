import { model } from "@medusajs/framework/utils"

/** Employee document (metadata + versions). File bytes live in platform
 * file storage; this row never holds content and never supports bulk
 * export. Archiving preserves history; versions are append-only. */
export const HrDocument = model
  .define("da_hr_document", {
    id: model.id({ prefix: "dahdc" }).primaryKey(),
    organization_id: model.text(),
    employee_id: model.text(),
    employment_period_id: model.text().nullable(),
    category: model.enum(["contract", "certificate", "policy_ack", "other"]).default("other"),
    title: model.text(),
    valid_from: model.dateTime().nullable(),
    valid_to: model.dateTime().nullable(),
    status: model.enum(["active", "archived"]).default("active"),
    current_version_number: model.number().default(0),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_document_org_employee_live",
      on: ["organization_id", "employee_id"],
      where: "deleted_at IS NULL",
    },
  ])
