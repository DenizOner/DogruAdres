import { model } from "@medusajs/framework/utils"

/**
 * Admin-controlled logical product merge mapping (DA-CAT-002).
 * Maps a duplicate source product (Y) to a visible canonical product (X)
 * without mutating historical Order/LineItem records or Offer ownership.
 */
export const CanonicalProductMapping = model
  .define("da_canonical_product_mapping", {
    id: model.id({ prefix: "dacpm" }).primaryKey(),
    source_product_id: model.text(),
    canonical_product_id: model.text(),
    status: model.enum(["active", "unmerged"]).default("active"),
    merge_reason: model.text(),
    unmerge_reason: model.text().nullable(),
    merged_by_actor_id: model.text(),
    merged_by_person_id: model.text(),
    merged_at: model.dateTime(),
    unmerged_by_actor_id: model.text().nullable(),
    unmerged_by_person_id: model.text().nullable(),
    unmerged_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_da_canonical_product_source_active",
      on: ["source_product_id"],
      unique: true,
      where: "status = 'active' AND deleted_at IS NULL",
    },
    {
      name: "IDX_da_canonical_product_canonical_active",
      on: ["canonical_product_id", "status"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_canonical_product_no_self_merge",
      expression: '"source_product_id" <> "canonical_product_id"',
    },
    {
      name: "da_canonical_product_merge_reason_nonempty",
      expression: 'length(btrim("merge_reason")) > 0',
    },
  ])
