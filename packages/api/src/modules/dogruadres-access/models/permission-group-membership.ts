import { model } from "@medusajs/framework/utils"
import { Membership } from "./membership"
import { PermissionGroup } from "./permission-group"

/** KM-02 (#780): multi-group membership. One active user may belong to
 * MANY normal groups at once; effective permission is the union across
 * groups (a group that does not allow an action never vetoes another
 * group's allow). Rows are removed with the group (no orphan membership).
 * Denetci F4 (#780): no `mappedBy` — sibling models in this codebase
 * (vehicle/quote) use bare belongsTo without inverses; a mappedBy without
 * a defined hasMany inverse risks MikroORM module-init failure. */
export const PermissionGroupMembership = model
  .define("da_organization_permission_group_member", {
    id: model.id({ prefix: "daggmem" }).primaryKey(),
    group: model.belongsTo(() => PermissionGroup),
    membership: model.belongsTo(() => Membership),
    added_by_person_id: model.text().nullable(),
  })
  .indexes([{ on: ["group_id", "membership_id"], unique: true }])
