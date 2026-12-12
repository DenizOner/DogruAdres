import { model } from "@medusajs/framework/utils"

/**
 * Controlled merge provenance (REH-K04, Slice 3). One row per merge records
 * the canonical card, the archived source card, the actor, the reason and
 * the exact moved relationship/channel ids so a controlled unmerge can
 * restore the source card. Automatic merge never happens; cross-organization
 * merges are impossible (both cards share organization_id).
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
