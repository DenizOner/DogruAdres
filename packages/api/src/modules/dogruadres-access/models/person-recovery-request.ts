import { model } from "@medusajs/framework/utils"
import { Person } from "./person"

/** DR-03 (#780): exceptional recovery request. Proof kinds are enums;
 * proof material exists only as hashes. The platform reviewer sees
 * kinds + hashes, never secrets, and never sets the password. */
export const PersonRecoveryRequest = model
  .define("da_person_recovery_request", {
    id: model.id({ prefix: "daprec" }).primaryKey(),
    person: model.belongsTo(() => Person),
    requested_by_person_id: model.text(),
    state: model.enum([
      "pending_proof",
      "pending_review",
      "approved",
      "rejected",
      "consumed",
      "expired",
      "cancelled",
    ]).default("pending_proof"),
    proof_kinds: model.json().default("[]"),
    proof_session_hash: model.text().nullable(),
    proof_secondary_hash: model.text().nullable(),
    decided_by_person_id: model.text().nullable(),
    decision_reason: model.text().nullable(),
    decided_at: model.dateTime().nullable(),
    expires_at: model.dateTime(),
    consumed_at: model.dateTime().nullable(),
    version: model.number().default(1),
  })
  .indexes([{ on: ["person_id", "state"] }])
