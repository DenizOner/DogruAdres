import { model } from "@medusajs/framework/utils"

export const InternalInventoryLedger = model
  .define("da_internal_inventory_ledger", {
    id: model.id({ prefix: "dail" }).primaryKey(),
    internal_item_id: model.text(),
    organization_id: model.text(),
    movement_type: model.enum([
      "initial",
      "manual_adjust",
      "transfer_to_offer",
      "transfer_compensate",
    ]),
    delta: model.number(),
    balance_after: model.number(),
    target_seller_id: model.text().nullable(),
    target_offer_id: model.text().nullable(),
    transfer_status: model.enum(["reserved", "completed", "compensated"]).nullable(),
    idempotency_key: model.text().nullable(),
    request_fingerprint: model.text().nullable(),
    reason: model.text(),
    actor_person_id: model.text(),
    occurred_at: model.dateTime(),
  })
  .indexes([
    {
      name: "IDX_da_internal_inv_ledger_item_time",
      on: ["internal_item_id", "occurred_at"],
    },
    {
      name: "IDX_da_internal_inv_ledger_idempotency",
      on: ["organization_id", "idempotency_key"],
      unique: true,
      where: "idempotency_key IS NOT NULL AND deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_internal_inv_ledger_balance_nonnegative",
      expression: '"balance_after" >= 0',
    },
  ])
