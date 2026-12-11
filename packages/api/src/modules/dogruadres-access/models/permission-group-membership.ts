import { model } from "@medusajs/framework/utils"
import { Membership } from "./membership"
import { PermissionGroup } from "./permission-group"

/** KM-02 (#780): multi-group membership. One active user may belong to
 * MANY normal groups at once; effective permission is the union across
 * groups (a group that does not allow an action never vetoes another
 * group's allow). Rows are removed with the group (no orphan membership). */
export const PermissionGroupMembership = model
  .define("da_organization_permission_group_member", {
    id: model.id({ prefix: "daggmem" }).primaryKey(),
    group: model.belongsTo(() => PermissionGroup, { mappedBy: "groupMembers" }),
    membership: model.belongsTo(() => Membership, { mappedBy: "groupMemberships" }),
    added_by_person_id: model.text().nullable(),
  })
  .indexes([{ on: ["group_id", "membership_id"], unique: true }])
