import { z } from "zod"

// Version 1 indexes Foundation only. Register other source contracts explicitly
// in a later checkpoint; this is not permission to ingest arbitrary domain data.
export const FOUNDATION_AUDIT_SOURCE = "dogruadres-access" as const
export const VEHICLE_AUDIT_SOURCE = "dogruadres-vehicle" as const
export const REHBER_AUDIT_SOURCE = "dogruadres-rehber" as const
export const INVENTORY_AUDIT_SOURCE = "dogruadres-inventory" as const
export const QUOTE_AUDIT_SOURCE = "dogruadres-quote" as const
export const CATALOG_MERGE_AUDIT_SOURCE = "dogruadres-catalog-merge" as const
export const HR_AUDIT_SOURCE = "dogruadres-hr" as const
const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).refine(value => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
})
const resources = {
  "organization.provisioned": "organization",
  "organization.owner_assigned": "membership",
  "organization.membership_changed": "membership",
  "organization.invitation_created": "invitation",
  "organization.invitation_revoked": "invitation",
  "organization.invitation_accepted": "invitation",
  "organization.store_followed": "buyer-store-follow",
  "organization.store_unfollowed": "buyer-store-follow",
  "organization.store_owner_paused": "store-owner-pause",
  "organization.store_owner_resumed": "store-owner-pause",
  "organization.store_owner_closing_started": "store-owner-closing",
  "organization.store_owner_closing_withdrawn": "store-owner-closing",
  "organization.store_platform_closing_started": "store-platform-closing",
  "organization.store_platform_closing_appealed": "store-platform-closing",
  "organization.store_platform_closing_final_review_requested": "store-platform-closing",
  "organization.store_platform_closing_review_decided": "store-platform-closing",
  "organization.store_platform_closing_deadline_started": "store-platform-closing",
  "organization.store_application_right_disabled": "organization",
  "organization.store_application_right_enabled": "organization",
  "organization.store_application_rejected": "store-application",
  "organization.store_rename_requested": "store-rename-request",
  "organization.store_rename_withdrawn": "store-rename-request",
  "organization.store_rename_rejected": "store-rename-request",
  "organization.store_rename_approved": "store-rename-request",
  "organization.store_reactivation_claimed": "store-application",
  "organization.store_reactivation_released": "store-application",
  "organization.store_reactivated": "store-application",
  "organization.store_application_draft_saved": "store-application-draft",
  "organization.store_draft_permission_granted": "store-draft-permission",
  "organization.store_draft_permission_revoked": "store-draft-permission",
} as const
const isCompanyPolicyAction = (action: string) =>
  action === "organization.store_application_right_disabled" ||
  action === "organization.store_application_right_enabled"
const foundationSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(FOUNDATION_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["platform_administrator", "platform_staff", "platform_automation", "owner", "admin", "member"]).nullable(),
  }).strict(),
  action: z.enum(Object.keys(resources) as [keyof typeof resources, ...(keyof typeof resources)[]]),
  resource: z.enum(["organization", "membership", "invitation", "buyer-store-follow", "store-application", "store-application-draft", "store-draft-permission", "store-owner-pause", "store-owner-closing", "store-platform-closing", "store-rename-request"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()
  .refine(value => resources[value.action] === value.resource)
  // A Buyer Organization follow is emitted only by an active protected Owner.
  // Keep the canonical Seller target and Organization scope distinct.
  .refine(value => value.resource !== "buyer-store-follow" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Only the protected Organization Owner's canonical Store action crosses Index.
  // A valid envelope alone never grants source-side mutation permission.
  .refine(value => value.resource !== "store-owner-pause" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // The closing intent is exclusively a protected Organization Owner action,
  // not a native Seller/Member capability or a platform Staff grant.
  .refine(value => value.resource !== "store-owner-closing" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Explicit platform decision, Owner appeal and automatic clock are distinct.
  // The clock's automation attribution is NOT a new Staff privilege.
  .refine(value => value.resource !== "store-platform-closing" ||
    (/^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id) &&
     (["organization.store_platform_closing_started",
        "organization.store_platform_closing_review_decided"].includes(value.action)
       ?value.actor.role_context==="platform_staff"
       :["organization.store_platform_closing_appealed",
          "organization.store_platform_closing_final_review_requested"].includes(value.action)
         ?value.actor.role_context==="owner"
         :value.action==="organization.store_platform_closing_deadline_started"
           ?["owner","platform_automation"].includes(value.actor.role_context??"")
           :false)))
  .refine(value => value.actor.role_context !== "platform_automation" ||
    value.action === "organization.store_platform_closing_deadline_started")
  // Owner or explicitly authorized Member may prepare private draft input.
  // The writer verifies the live membership+audited grant, not this envelope.
  .refine(value => value.action !== "organization.store_application_draft_saved" ||
    (["owner","member"].includes(value.actor.role_context??"") &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^dasdraft_[0-9a-f]{32}$/.test(value.target_id)))
  // Only the protected Owner may delegate/revoke an Organization draft action.
  .refine(value => !["organization.store_draft_permission_granted",
                     "organization.store_draft_permission_revoked"].includes(value.action) ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^daprs_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // The real Staff permission is granted to the canonical Person after
  // strong authentication, regardless of which verified native actor type
  // ('user' / 'member' / 'customer') their current Person session binds.
  // Keep role, Organization scope and target restrictions fail-closed.
  .refine(value => !isCompanyPolicyAction(value.action) ||
    (value.actor.role_context === "platform_staff" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     value.target_id === value.organization_id))
  // A pending Seller rejection is a platform Staff decision, never an
  // Organization Owner role or a native SellerMember implicit entitlement.
  .refine(value => !["organization.store_application_rejected","organization.store_reactivation_claimed","organization.store_reactivation_released","organization.store_reactivated"].includes(value.action) ||
    (value.actor.role_context === "platform_staff" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Source rename events record a real Store in an active Organization; the
  // Index accepts only the expected Owner/Staff role, never a native role grant.
  .refine(value => value.resource !== "store-rename-request" ||
    (/^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id) &&
     (["organization.store_rename_requested",
       "organization.store_rename_withdrawn"].includes(value.action)
       ? value.actor.role_context === "owner"
       : ["organization.store_rename_rejected",
          "organization.store_rename_approved"].includes(value.action) &&
         value.actor.role_context === "platform_staff")))
  // Only explicitly registered canonical Staff actions may cross the Index
  // boundary. A valid Staff role alone does not authorize arbitrary events.
  .refine(value => value.actor.role_context !== "platform_staff" ||
    value.action === "organization.provisioned" ||
    value.action === "organization.owner_assigned" ||
    value.action === "organization.store_application_rejected" ||
    value.action === "organization.store_rename_rejected" ||
    value.action === "organization.store_rename_approved" ||
    value.action === "organization.store_reactivation_claimed" ||
    value.action === "organization.store_reactivation_released" ||
    value.action === "organization.store_reactivated" ||
    value.action === "organization.store_platform_closing_started" ||
    value.action === "organization.store_platform_closing_review_decided" ||
    isCompanyPolicyAction(value.action))

const vehicleSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(VEHICLE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["vehicle.created", "vehicle.updated", "vehicle.deleted", "vehicle.contact_linked", "vehicle.contact_unlinked", "vehicle.order_assigned", "vehicle.order_unassigned"]),
  resource: z.literal("vehicle"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const rehberSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(REHBER_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["contact.created", "contact.updated", "contact.departed", "contact.deleted", "contact.relationship_updated", "contact.channel_updated", "contact.archived", "contact.restored", "contact.merged", "contact.unmerged", "contact.person_linked", "contact.person_unlinked"]),
  resource: z.literal("org_contact"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const inventorySchema = z.object({
  version: z.literal(1),
  source_module: z.literal(INVENTORY_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["inventory.created", "inventory.adjusted", "inventory.transferred_to_offer", "inventory.transfer_compensated", "inventory.transfer_completed"]),
  resource: z.literal("internal_inventory_item"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const quoteSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(QUOTE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum([
    "quote.created",
    "quote.updated",
    "quote.version_created",
    "quote.cloned",
    "quote.approved",
    "quote.status_changed",
    "quote.sent_recorded",
    "quote.settings_updated",
    "quote.exported",
    "quote.deleted",
  ]),
  resource: z.enum(["quote", "quote_settings"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

// Catalog merge is a platform-Staff action with no Organization scope. The
// Index contract still requires an organization_id column; use the stable
// platform scope identifier so timeline reads never match a real Org row.
export const CATALOG_MERGE_PLATFORM_SCOPE = "platform" as const
const catalogMergeSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(CATALOG_MERGE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: z.literal(CATALOG_MERGE_PLATFORM_SCOPE),
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.literal("platform_staff"),
  }).strict(),
  action: z.enum(["catalog.merged", "catalog.unmerged"]),
  resource: z.literal("canonical_product_mapping"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const hrSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(HR_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum([
    "employee.created", "employee.updated", "employee.person_linked",
    "employment_period.opened", "employment_period.closed",
    "department.created", "department.updated", "department.archived",
    "title.created", "title.updated", "title.archived",
    "compensation.created", "compensation.closed",
    "leave_type.created", "leave_type.updated",
    "leave.requested", "leave.approved", "leave.rejected", "leave.cancelled",
    "leave.balance_adjusted",
    "document.created", "document.version_added", "document.archived", "document.restored",
  ]),
  resource: z.enum(["hr_employee", "hr_employment_period", "hr_department", "hr_title", "hr_compensation", "hr_leave_type", "hr_leave_request", "hr_leave_balance_entry", "hr_document"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

export const JOB_BOARD_AUDIT_SOURCE = "dogruadres-job-board" as const
const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).refine(value => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
})
const resources = {
  "organization.provisioned": "organization",
  "organization.owner_assigned": "membership",
  "organization.membership_changed": "membership",
  "organization.invitation_created": "invitation",
  "organization.invitation_revoked": "invitation",
  "organization.invitation_accepted": "invitation",
  "organization.store_followed": "buyer-store-follow",
  "organization.store_unfollowed": "buyer-store-follow",
  "organization.store_owner_paused": "store-owner-pause",
  "organization.store_owner_resumed": "store-owner-pause",
  "organization.store_owner_closing_started": "store-owner-closing",
  "organization.store_owner_closing_withdrawn": "store-owner-closing",
  "organization.store_platform_closing_started": "store-platform-closing",
  "organization.store_platform_closing_appealed": "store-platform-closing",
  "organization.store_platform_closing_final_review_requested": "store-platform-closing",
  "organization.store_platform_closing_review_decided": "store-platform-closing",
  "organization.store_platform_closing_deadline_started": "store-platform-closing",
  "organization.store_application_right_disabled": "organization",
  "organization.store_application_right_enabled": "organization",
  "organization.store_application_rejected": "store-application",
  "organization.store_rename_requested": "store-rename-request",
  "organization.store_rename_withdrawn": "store-rename-request",
  "organization.store_rename_rejected": "store-rename-request",
  "organization.store_rename_approved": "store-rename-request",
  "organization.store_reactivation_claimed": "store-application",
  "organization.store_reactivation_released": "store-application",
  "organization.store_reactivated": "store-application",
  "organization.store_application_draft_saved": "store-application-draft",
  "organization.store_draft_permission_granted": "store-draft-permission",
  "organization.store_draft_permission_revoked": "store-draft-permission",
} as const
const isCompanyPolicyAction = (action: string) =>
  action === "organization.store_application_right_disabled" ||
  action === "organization.store_application_right_enabled"
const foundationSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(FOUNDATION_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["platform_administrator", "platform_staff", "platform_automation", "owner", "admin", "member"]).nullable(),
  }).strict(),
  action: z.enum(Object.keys(resources) as [keyof typeof resources, ...(keyof typeof resources)[]]),
  resource: z.enum(["organization", "membership", "invitation", "buyer-store-follow", "store-application", "store-application-draft", "store-draft-permission", "store-owner-pause", "store-owner-closing", "store-platform-closing", "store-rename-request"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()
  .refine(value => resources[value.action] === value.resource)
  // A Buyer Organization follow is emitted only by an active protected Owner.
  // Keep the canonical Seller target and Organization scope distinct.
  .refine(value => value.resource !== "buyer-store-follow" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Only the protected Organization Owner's canonical Store action crosses Index.
  // A valid envelope alone never grants source-side mutation permission.
  .refine(value => value.resource !== "store-owner-pause" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // The closing intent is exclusively a protected Organization Owner action,
  // not a native Seller/Member capability or a platform Staff grant.
  .refine(value => value.resource !== "store-owner-closing" ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Explicit platform decision, Owner appeal and automatic clock are distinct.
  // The clock's automation attribution is NOT a new Staff privilege.
  .refine(value => value.resource !== "store-platform-closing" ||
    (/^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id) &&
     (["organization.store_platform_closing_started",
        "organization.store_platform_closing_review_decided"].includes(value.action)
       ?value.actor.role_context==="platform_staff"
       :["organization.store_platform_closing_appealed",
          "organization.store_platform_closing_final_review_requested"].includes(value.action)
         ?value.actor.role_context==="owner"
         :value.action==="organization.store_platform_closing_deadline_started"
           ?["owner","platform_automation"].includes(value.actor.role_context??"")
           :false)))
  .refine(value => value.actor.role_context !== "platform_automation" ||
    value.action === "organization.store_platform_closing_deadline_started")
  // Owner or explicitly authorized Member may prepare private draft input.
  // The writer verifies the live membership+audited grant, not this envelope.
  .refine(value => value.action !== "organization.store_application_draft_saved" ||
    (["owner","member"].includes(value.actor.role_context??"") &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^dasdraft_[0-9a-f]{32}$/.test(value.target_id)))
  // Only the protected Owner may delegate/revoke an Organization draft action.
  .refine(value => !["organization.store_draft_permission_granted",
                     "organization.store_draft_permission_revoked"].includes(value.action) ||
    (value.actor.role_context === "owner" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^daprs_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // The real Staff permission is granted to the canonical Person after
  // strong authentication, regardless of which verified native actor type
  // ('user' / 'member' / 'customer') their current Person session binds.
  // Keep role, Organization scope and target restrictions fail-closed.
  .refine(value => !isCompanyPolicyAction(value.action) ||
    (value.actor.role_context === "platform_staff" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     value.target_id === value.organization_id))
  // A pending Seller rejection is a platform Staff decision, never an
  // Organization Owner role or a native SellerMember implicit entitlement.
  .refine(value => !["organization.store_application_rejected","organization.store_reactivation_claimed","organization.store_reactivation_released","organization.store_reactivated"].includes(value.action) ||
    (value.actor.role_context === "platform_staff" &&
     /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id)))
  // Source rename events record a real Store in an active Organization; the
  // Index accepts only the expected Owner/Staff role, never a native role grant.
  .refine(value => value.resource !== "store-rename-request" ||
    (/^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) &&
     /^sel_[A-Za-z0-9_-]+$/.test(value.target_id) &&
     (["organization.store_rename_requested",
       "organization.store_rename_withdrawn"].includes(value.action)
       ? value.actor.role_context === "owner"
       : ["organization.store_rename_rejected",
          "organization.store_rename_approved"].includes(value.action) &&
         value.actor.role_context === "platform_staff")))
  // Only explicitly registered canonical Staff actions may cross the Index
  // boundary. A valid Staff role alone does not authorize arbitrary events.
  .refine(value => value.actor.role_context !== "platform_staff" ||
    value.action === "organization.provisioned" ||
    value.action === "organization.owner_assigned" ||
    value.action === "organization.store_application_rejected" ||
    value.action === "organization.store_rename_rejected" ||
    value.action === "organization.store_rename_approved" ||
    value.action === "organization.store_reactivation_claimed" ||
    value.action === "organization.store_reactivation_released" ||
    value.action === "organization.store_reactivated" ||
    value.action === "organization.store_platform_closing_started" ||
    value.action === "organization.store_platform_closing_review_decided" ||
    isCompanyPolicyAction(value.action))

const vehicleSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(VEHICLE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["vehicle.created", "vehicle.updated", "vehicle.deleted", "vehicle.contact_linked", "vehicle.contact_unlinked", "vehicle.order_assigned", "vehicle.order_unassigned"]),
  resource: z.literal("vehicle"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const rehberSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(REHBER_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["contact.created", "contact.updated", "contact.departed", "contact.deleted", "contact.relationship_updated", "contact.channel_updated", "contact.archived", "contact.restored", "contact.merged", "contact.unmerged", "contact.person_linked", "contact.person_unlinked"]),
  resource: z.literal("org_contact"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const inventorySchema = z.object({
  version: z.literal(1),
  source_module: z.literal(INVENTORY_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(["inventory.created", "inventory.adjusted", "inventory.transferred_to_offer", "inventory.transfer_compensated", "inventory.transfer_completed"]),
  resource: z.literal("internal_inventory_item"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const quoteSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(QUOTE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum([
    "quote.created",
    "quote.updated",
    "quote.version_created",
    "quote.cloned",
    "quote.approved",
    "quote.status_changed",
    "quote.sent_recorded",
    "quote.settings_updated",
    "quote.exported",
    "quote.deleted",
  ]),
  resource: z.enum(["quote", "quote_settings"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

// Catalog merge is a platform-Staff action with no Organization scope. The
// Index contract still requires an organization_id column; use the stable
// platform scope identifier so timeline reads never match a real Org row.
export const CATALOG_MERGE_PLATFORM_SCOPE = "platform" as const
const catalogMergeSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(CATALOG_MERGE_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: z.literal(CATALOG_MERGE_PLATFORM_SCOPE),
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.literal("platform_staff"),
  }).strict(),
  action: z.enum(["catalog.merged", "catalog.unmerged"]),
  resource: z.literal("canonical_product_mapping"),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const hrSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(HR_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum([
    "employee.created", "employee.updated", "employee.person_linked",
    "employment_period.opened", "employment_period.closed",
    "department.created", "department.updated", "department.archived",
    "title.created", "title.updated", "title.archived",
    "compensation.created", "compensation.closed",
    "leave_type.created", "leave_type.updated",
    "leave.requested", "leave.approved", "leave.rejected", "leave.cancelled",
    "leave.balance_adjusted",
    "document.created", "document.version_added", "document.archived", "document.restored",
  ]),
  resource: z.enum(["hr_employee", "hr_employment_period", "hr_department", "hr_title", "hr_compensation", "hr_leave_type", "hr_leave_request", "hr_leave_balance_entry", "hr_document"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()

const jobBoardSchema = z.object({
  version: z.literal(1),
  source_module: z.literal(JOB_BOARD_AUDIT_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user","member","customer"]),
    id: reference,
    role_context: z.enum(["owner","admin","member","candidate","platform_staff"]),
  }).strict(),
  action: z.enum([
    "job.listing_created","job.listing_updated","job.listing_submitted","job.listing_closed",
    "job.listing_approve","job.listing_reject","job.listing_suspend","job.listing_remove",
    "job.candidate_profile_updated","job.application_submitted","job.application_reviewing",
    "job.application_accepted","job.application_rejected",
  ]),
  resource: z.enum(["listing","candidate-profile","application"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict().refine(value =>
  value.action === "job.candidate_profile_updated"
    ? value.resource === "candidate-profile" && value.organization_id === "personal" && value.actor.role_context === "candidate"
    : value.action.startsWith("job.application_")
      ? value.resource === "application" &&
        (value.action === "job.application_submitted"
          ? value.actor.role_context === "candidate"
          : ["owner","admin","member"].includes(value.actor.role_context))
      : value.resource === "listing" &&
        (["job.listing_approve","job.listing_reject","job.listing_suspend","job.listing_remove"].includes(value.action)
          ? value.actor.role_context === "platform_staff"
          : ["owner","admin","member"].includes(value.actor.role_context))
)

const schema = z.union([foundationSchema, vehicleSchema, rehberSchema, inventorySchema, quoteSchema, catalogMergeSchema, hrSchema, jobBoardSchema])

export type AuditIndexEnvelopeV1 = z.infer<typeof schema>
export function validateAuditIndexEnvelope(value: unknown): AuditIndexEnvelopeV1 {
  const result = schema.safeParse(value)
  // Do not include rejected input, identifiers, credentials or Zod issue details.
  if (!result.success) throw new Error("INVALID_AUDIT_INDEX_ENVELOPE")
  return result.data
}

export function projectFoundationAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_FOUNDATION_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== FOUNDATION_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_FOUNDATION_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_FOUNDATION_AUDIT_SOURCE")
  // Redaction by construction, not a blacklist: never spread source/actor input.
  // No display names, email, IP, free text, before/after or outbox transport state.
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: FOUNDATION_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context ?? null },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectVehicleAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_VEHICLE_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== VEHICLE_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_VEHICLE_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_VEHICLE_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: VEHICLE_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectRehberAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_REHBER_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== REHBER_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_REHBER_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_REHBER_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: REHBER_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectJobBoardAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== JOB_BOARD_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: JOB_BOARD_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: typeof source.organization_id === "string" ? source.organization_id : "personal",
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectHrAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_HR_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== HR_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_HR_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_HR_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: HR_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectInventoryAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_INVENTORY_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== INVENTORY_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_INVENTORY_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_INVENTORY_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: INVENTORY_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectQuoteAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_QUOTE_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== QUOTE_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_QUOTE_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_QUOTE_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: QUOTE_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: source.role_context },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

export function projectCatalogMergeAuditEvent(value: unknown): AuditIndexEnvelopeV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_CATALOG_MERGE_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== CATALOG_MERGE_AUDIT_SOURCE || source.deleted_at != null) throw new Error("INVALID_CATALOG_MERGE_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_CATALOG_MERGE_AUDIT_SOURCE")
  return validateAuditIndexEnvelope({
    version: 1,
    source_module: CATALOG_MERGE_AUDIT_SOURCE,
    source_event_id: source.id,
    organization_id: CATALOG_MERGE_PLATFORM_SCOPE,
    actor: { person_id: source.actor_person_id, type: source.actor_type, id: source.actor_id, role_context: "platform_staff" },
    action: source.action,
    resource: source.resource,
    target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
}

// Stable field order comes from validation, not the caller's object key order.
export const envelopeFingerprint = (value: unknown) => JSON.stringify(validateAuditIndexEnvelope(value))

// Inspect BOTH envelope and persisted indexing columns, never identity alone.
export function matchesAuditIndexProjection(value: unknown, expected: AuditIndexEnvelopeV1): boolean {
  try {
    if (!value || typeof value !== "object") return false
    const row = value as Record<string, unknown>
    if (row.deleted_at != null || row.envelope_version !== 1 || envelopeFingerprint(row.envelope) !== envelopeFingerprint(expected)) return false
    const actual = { source_module: row.source_module, source_event_id: row.source_event_id, organization_id: row.organization_id,
      actor_person_id: row.actor_person_id, actor_type: row.actor_type, actor_id: row.actor_id,
      action: row.action, resource: row.resource, target_id: row.target_id, occurred_at: new Date(row.occurred_at as string | Date).toISOString() }
    const wanted = { source_module: expected.source_module, source_event_id: expected.source_event_id, organization_id: expected.organization_id,
      actor_person_id: expected.actor.person_id, actor_type: expected.actor.type, actor_id: expected.actor.id,
      action: expected.action, resource: expected.resource, target_id: expected.target_id, occurred_at: expected.occurred_at }
    return JSON.stringify(actual) === JSON.stringify(wanted)
  } catch { return false }
}
