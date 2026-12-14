import { model } from "@medusajs/framework/utils"
import { Person } from "./person"

/** DR-04 (#780): permanent-deletion request ledger. One live request per
 * Person. Processing is assessment-first: retained classes (memberships,
 * applications, HR periods, orders) block anonymization until their own
 * retention rules allow; only then are personal fields anonymized. */
export const PersonDeletionRequest = model
  .define("da_person_deletion_request", {
    id: model.id({ prefix: "dapdel" }).primaryKey(),
    person: model.belongsTo(() => Person),
    requested_by_person_id: model.text(),
    reason: model.text().nullable(),
    state: model.enum(["requested", "anonymized", "blocked_retention", "cancelled"]).default("requested"),
    assessment: model.json().nullable(),
    assessed_by_person_id: model.text().nullable(),
    assessed_at: model.dateTime().nullable(),
    executed_at: model.dateTime().nullable(),
    version: model.number().default(1),
  })
  .indexes([{ on: ["person_id", "state"] }])
