import { model } from "@medusajs/framework/utils"

/**
 * Controlled merge provenance (REH-K04, Slice 3; REH-047 #770). One row per
 * merge records the canonical card, the archived source card, the actor, the
 * reason, the exact moved relationship/channel ids and a canonical_before
 * snapshot (prior patchable-field values + original channel default flags)
 * so a controlled unmerge can reverse the merge without guessing. Legacy
 * rows written before REH-047 carry canonical_before = null and are never
 * reinterpreted by assumption. Automatic merge never happens;
 * cross-organization merges are impossible (both cards share
 * organization_id). Person/Membership bindings are never merged.
 */
export const OrgContactMerge = model
  .define("da_org_contact_merge", {
    id: model.id({ prefix: "dacmrg" }).primaryKey(),
    organization_id: model.text(),
    canonical_contact_id: model.text(),
    source_contact_id: model.text(),
    merged_by_person_id: model.text(),
    reason: model.text().nullable(),
    preserved_fields: model.json(),
    moved_relationship_ids: model.json(),
    moved_channel_ids: model.json(),
    canonical_before: model.json().nullable(),
    unmerged_at: model.dateTime().nullable(),
    unmerged_by_person_id: model.text().nullable(),
  })
  .indexes([
    {
      name: "IDX_da_org_contact_merge_org_canonical_live",
      on: ["organization_id", "canonical_contact_id"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_org_contact_merge_org_source_live",
      on: ["organization_id", "source_contact_id"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_org_contact_merge_distinct_cards",
      expression: '"canonical_contact_id" <> "source_contact_id"',
    },
  ])
