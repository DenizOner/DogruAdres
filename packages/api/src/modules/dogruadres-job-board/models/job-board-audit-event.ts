import { model } from "@medusajs/framework/utils"
import { JOB_BOARD_ACTIONS } from "../audit-envelope"

export const JobBoardAuditEvent = model.define("da_job_board_audit_event", {
  id: model.id({ prefix: "dajbe" }).primaryKey(),
  module: model.enum(["dogruadres-job-board"]).default("dogruadres-job-board"),
  organization_id: model.text(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  role_context: model.enum(["owner", "admin", "member", "candidate", "platform_staff"]),
  action: model.enum([...JOB_BOARD_ACTIONS]),
  resource: model.enum(["job_listing", "job_application", "job_candidate_profile"]),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  changed_fields: model.json(),
})
