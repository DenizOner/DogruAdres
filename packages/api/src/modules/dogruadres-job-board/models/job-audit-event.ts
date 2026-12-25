import { model } from "@medusajs/framework/utils"

export const JobAuditEvent = model.define("da_job_audit_event", {
  id: model.id({ prefix:"dajev" }).primaryKey(),
  module: model.enum(["dogruadres-job-board"]).default("dogruadres-job-board"),
  organization_id: model.text().nullable(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user","member","customer"]),
  actor_id: model.text(),
  role_context: model.text(),
  action: model.text(),
  resource: model.text(),
  target_id: model.text(),
  changed_fields: model.json(),
  occurred_at: model.dateTime(),
}).indexes([
  { name:"IDX_da_job_audit_event_org_time", on:["organization_id","occurred_at"], where:"deleted_at IS NULL" },
  { name:"IDX_da_job_audit_event_target", on:["resource","target_id"], where:"deleted_at IS NULL" },
])
