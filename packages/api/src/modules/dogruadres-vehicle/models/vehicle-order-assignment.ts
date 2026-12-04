import { model } from "@medusajs/framework/utils"

export const VehicleOrderAssignment = model.define("da_vehicle_order_assignment", {
  id: model.id({ prefix: "davoa" }).primaryKey(),
  organization_id: model.text(),
  vehicle_id: model.text(),
  order_group_id: model.text(),
  order_id: model.text(),
  order_item_id: model.text(),
  quantity: model.number(),
  item_title_snapshot: model.text(),
  order_display_id_snapshot: model.number().nullable(),
  order_status_snapshot: model.text().nullable(),
  unit_price_snapshot_try: model.text().nullable(),
  notes: model.text().nullable(),
  assigned_by_person_id: model.text(),
  unassigned_at: model.dateTime().nullable(),
})
