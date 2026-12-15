import { model } from "@medusajs/framework/utils"
import { Person } from "./person"

/** DR-05 (#780): two-step email change. Only hashes are stored
 * (token_hash, new_email_hash); the plain token exists solely in the
 * emailed link. Applying requires the verified token + fresh session. */
export const PersonEmailChange = model
  .define("da_person_email_change", {
    id: model.id({ prefix: "dapemc" }).primaryKey(),
    person: model.belongsTo(() => Person),
    auth_identity_id: model.text(),
    old_email_cipher_hash: model.text().nullable(),
    new_email_hash: model.text(),
    token_hash: model.text(),
    state: model.enum(["pending", "applied", "superseded", "cancelled"]).default("pending"),
    expires_at: model.dateTime(),
    applied_at: model.dateTime().nullable(),
    version: model.number().default(1),
  })
  .indexes([{ on: ["person_id", "state"] }])
