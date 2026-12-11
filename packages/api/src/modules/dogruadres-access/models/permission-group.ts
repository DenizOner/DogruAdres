import { model } from "@medusajs/framework/utils"
import { Organization } from "./organization"

// #778 Slice 2: Organization permission groups (Foundation-owned).
// A group is a named bundle of delegable Organization actions. The group
// *name* never grants anything; only audited action assignments below do.
// The protected Owner group is virtual (role=owner + protected_owner) and
// is never represented by a row here, so ordinary group CRUD cannot touch it.
export const PermissionGroup = model
  .define("da_permission_group", {
    id: model.id({ prefix: "dapgrp" }).primaryKey(),
    organization: model.belongsTo(() => Organization),
    name: model.text(),
    created_by_person_id: model.text(),
    source_audit_event_id: model.text(),
  })
  .indexes([{ on: ["organization_id", "name"], unique: true }])

export const PermissionGroupMember = model
  .define("da_permission_group_member", {
    id: model.id({ prefix: "dapgrm" }).primaryKey(),
    group: model.belongsTo(() => PermissionGroup),
    organization_id: model.text(),
    membership_id: model.text(),
    person_id: model.text(),
    added_by_person_id: model.text(),
    source_audit_event_id: model.text(),
  })
  .indexes([{ on: ["group_id", "membership_id"], unique: true }])

export const PermissionGroupAction = model
  .define("da_permission_group_action", {
    id: model.id({ prefix: "dapgra" }).primaryKey(),
    group: model.belongsTo(() => PermissionGroup),
    organization_id: model.text(),
    action: model.text(),
    assigned_by_person_id: model.text(),
    source_audit_event_id: model.text(),
  })
  .indexes([{ on: ["group_id", "action"], unique: true }])

// Three-state personal override per (person, organization, action):
//   allow  -> explicit personal allow (wins over group result)
//   deny   -> explicit personal deny (wins over group result)
//   inherit-> no row (group result applies); "Grup Yetkisi" in the UI.
// Protected Owners never get rows here; platform/Store/resource checks
// in callers are never overridden by these rows.
export const PersonalPermissionOverride = model
  .define("da_personal_permission_override", {
    id: model.id({ prefix: "dappo" }).primaryKey(),
    organization_id: model.text(),
    person_id: model.text(),
    membership_id: model.text(),
    action: model.text(),
    decision: model.enum(["allow", "deny"]),
    issued_by_person_id: model.text(),
    source_audit_event_id: model.text(),
  })
  .indexes([{ on: ["person_id", "organization_id", "action"], unique: true }])
