import { model } from "@medusajs/framework/utils"

/**
 * Organization-private contact card ("Rehber", DA-CAT-003 / REH-K02).
 * Card kind (person/company) is a Rehber-owned classification, separate from
 * business relationships. Unknown legacy rows are never silently classified:
 * kind stays "unknown" and `needs_reconciliation` flags them for controlled
 * reconciliation. Never auto-creates a platform Person/User and never
 * auto-merges by email or phone.
 */
export const OrgContact = model
  .define("da_org_contact", {
    id: model.id({ prefix: "dacnt" }).primaryKey(),
    organization_id: model.text(),
    person_id: model.text().nullable(),
    linked_membership_id: model.text().nullable(),
    card_kind: model.enum(["person", "company", "unknown"]).default("unknown"),
    first_name: model.text().nullable(),
    last_name: model.text().nullable(),
    legal_name: model.text().nullable(),
    needs_reconciliation: model.boolean().default(false),
    contact_type: model.enum(["customer", "supplier", "employee", "other"]).default("other"),
    display_name: model.text(),
    business_email: model.text().nullable(),
    business_phone: model.text().nullable(),
    // Company-private alias for accountless employees (canonical owner for
    // the non-linked state; linked employees use Membership.company_alias).
    company_alias: model.text().nullable(),
    tax_office: model.text().nullable(),
    tax_number: model.text().nullable(),
    notes: model.text().nullable(),
    status: model.enum(["active", "archived"]).default("active"),
    departed_at: model.dateTime().nullable(),
    client_mutation_id: model.text().nullable(),
    client_payload_hash: model.text().nullable(),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_org_status_live",
      on: ["organization_id", "status"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_org_person_live",
      on: ["organization_id", "person_id"],
      unique: true,
      where: "deleted_at IS NULL AND person_id IS NOT NULL",
    },
    {
      name: "IDX_da_org_contact_org_kind_live",
      on: ["organization_id", "card_kind"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_org_client_mutation_live",
      on: ["organization_id", "client_mutation_id"],
      unique: true,
      where: "deleted_at IS NULL AND client_mutation_id IS NOT NULL",
    },
  ])
  .checks([
    {
      name: "da_org_contact_display_name_nonempty",
      expression: 'length(btrim("display_name")) > 0',
    },
    {
      name: "da_org_contact_kind_name_coherence",
      expression:
        '("card_kind" = \'person\' AND length(btrim(coalesce("first_name", \'\'))) > 0 AND length(btrim(coalesce("last_name", \'\'))) > 0) OR ("card_kind" = \'company\' AND length(btrim(coalesce("legal_name", \'\'))) > 0) OR ("card_kind" = \'unknown\' AND "needs_reconciliation" = true)',
    },
  ])
