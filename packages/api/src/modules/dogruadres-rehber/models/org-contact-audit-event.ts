import { model } from "@medusajs/framework/utils"

export const OrgContactAuditEvent = model.define("da_org_contact_audit_event", {
  id: model.id({ prefix: "dacae" }).primaryKey(),
  module: model.enum(["dogruadres-rehber"]).default("dogruadres-rehber"),
  organization_id: model.text(),
  actor_person_id: model.text(),
  actor_type: model.enum(["user", "member", "customer"]),
  actor_id: model.text(),
  role_context: model.enum(["owner", "admin", "member"]),
  action: model.enum([
    "contact.created",
    "contact.updated",
    "contact.departed",
    "contact.deleted",
    "contact.relationship_updated",
    "contact.channel_updated",
    "contact.archived",
    "contact.restored",
    "contact.merged",
    "contact.unmerged",
    "contact.person_linked",
    "contact.person_unlinked",
  ]),
  resource: model.enum(["org_contact"]).default("org_contact"),
  target_id: model.text(),
  occurred_at: model.dateTime(),
  changed_fields: model.json(),
})
