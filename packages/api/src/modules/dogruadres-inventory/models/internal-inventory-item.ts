import { model } from "@medusajs/framework/utils"

/**
 * Organization-private internal inventory item (DA-CAT-004 Option A).
 * Strictly separated from Mercur Offer inventory; marketplace checkout/reservations
 * never read or mutate this table.
 */
export const InternalInventoryItem = model
  .define("da_internal_inventory_item", {
    id: model.id({ prefix: "daii" }).primaryKey(),
    organization_id: model.text(),
    sku: model.text(),
    title: model.text(),
    unit: model.enum(["adet", "kg", "lt", "m", "paket", "kutu"]).default("adet"),
    quantity_on_hand: model.number().default(0),
    warehouse_label: model.text().nullable(),
    product_id: model.text().nullable(),
    status: model.enum(["active", "archived"]).default("active"),
    created_by_person_id: model.text(),
    updated_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_internal_inv_org_sku_live",
      on: ["organization_id", "sku"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_da_internal_inv_org_status_live",
      on: ["organization_id", "status"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_internal_inv_sku_nonempty",
      expression: 'length(btrim("sku")) > 0',
    },
    {
      name: "da_internal_inv_title_nonempty",
      expression: 'length(btrim("title")) > 0',
    },
    {
      name: "da_internal_inv_qty_nonnegative",
      expression: '"quantity_on_hand" >= 0',
    },
  ])
