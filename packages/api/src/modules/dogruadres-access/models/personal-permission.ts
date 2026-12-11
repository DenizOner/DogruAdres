import { model } from "@medusajs/framework/utils"
import { Membership } from "./membership"

/** KM-03 (#780, #253/6669852606 §D): three-option personal permission.
 * One row per (membership, action):
 *  - "allow"   explicit personal grant (delegable actions only)
 *  - "deny"    explicit personal veto — overrides every group allow
 *  - "inherit" follow the union of the member's normal groups ("Grup Yetkisi")
 * A user with NO group membership is never offered "inherit" in the API/UI
 * (the service rejects it). Absence of a row = inherit. Protected-Owner
 * memberships never get rows that narrow the fixed full Owner permission. */
export const PersonalPermission = model
  .define("da_organization_personal_permission", {
    id: model.id({ prefix: "dappm" }).primaryKey(),
    membership: model.belongsTo(() => Membership, { mappedBy: "personalPermissions" }),
    action: model.text(),
    mode: model.enum(["allow", "deny", "inherit"]),
    issued_by_person_id: model.text().nullable(),
    version: model.number().default(1),
  })
  .indexes([{ on: ["membership_id", "action"], unique: true }])
