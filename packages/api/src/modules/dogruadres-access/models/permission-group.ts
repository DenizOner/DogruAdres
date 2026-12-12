import { model } from "@medusajs/framework/utils"
import { Organization } from "./organization"

/** KM-01 (#780, #253/6669852606): normal company permission group.
 * A group is a named permission set inside ONE Organization, managed only
 * by a current protected Owner. The protected Owner group is system-defined
 * by the `is_system_owner_group` flag: it is never undeletable-by-error,
 * never renameable through the ordinary group API, and its full permission
 * is fixed by the central catalog — personal/group edits never narrow it,
 * but it does NOT bypass the central live check (it still proves a current
 * active protected Owner + eligible Organization/resource).
 * `actions` is a jsonb array of cataloged OrganizationAction strings;
 * membership in a group never creates authority by the group NAME. */
export const PermissionGroup = model
  .define("da_organization_permission_group", {
    id: model.id({ prefix: "daggrp" }).primaryKey(),
    organization: model.belongsTo(() => Organization),
    name: model.text(),
    is_system_owner_group: model.boolean().default(false),
    actions: model.json(),
    version: model.number().default(1),
    created_by_person_id: model.text().nullable(),
    updated_by_person_id: model.text().nullable(),
  })
  .indexes([
    { on: ["organization_id", "name"], unique: true },
    { on: ["organization_id", "is_system_owner_group"] },
  ])
