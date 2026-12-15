import { model } from "@medusajs/framework/utils"

/**
 * HR employee card. Linked to the shared Rehber OrgContact (org_contact_id);
 * deliberately has NO Person/login/membership creation semantics — a person
 * without a digital account is a normal employee. linked_person_id is set
 * only through the verified linking operation. One card per Rehber contact
 * per Organization; employment history lives in HrEmploymentPeriod rows.
 */
export const HrEmployee = model
  .define("da_hr_employee", {
    id: model.id({ prefix: "dahem" }).primaryKey(),
    organization_id: model.text(),
    org_contact_id: model.text(),
    linked_person_id: model.text().nullable(),
    // Explicit canonical User Management membership for DR-11 offboarding:
    // set only from a server-resolved membership (never client-asserted);
    // HR never writes membership rows itself.
    linked_membership_id: model.text().nullable(),
    employee_number: model.text(),
    status: model.enum(["active", "left"]).default("active"),
    notes: model.text().nullable(),
    client_mutation_id: model.text().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_employee_org_number_live",
      on: ["organization_id", "employee_number"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_hr_employee_org_contact_live",
      on: ["organization_id", "org_contact_id"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_hr_employee_org_client_mutation_live",
      on: ["organization_id", "client_mutation_id"],
      unique: true,
      where: "deleted_at IS NULL AND client_mutation_id IS NOT NULL",
    },
    {
      name: "IDX_da_hr_employee_org_status_live",
      on: ["organization_id", "status"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_hr_employee_org_linked_person_live",
      on: ["organization_id", "linked_person_id"],
      unique: true,
      where: "deleted_at IS NULL AND linked_person_id IS NOT NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_employee_number_nonempty",
      expression: 'length(btrim("employee_number")) > 0',
    },
  ])
