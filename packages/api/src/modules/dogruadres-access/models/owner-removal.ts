import { model } from "@medusajs/framework/utils"
import { Organization } from "./organization"
import { Membership } from "./membership"

/** DR-01 (#780, #253 5 Kasım 2026): protected-Owner removal process.
 * One row per removal case for ONE target membership:
 *  - pending_objection -> objected (target objects within 10 days)
 *  - pending_objection -> executed (day-10 effect; target demoted to member)
 *  - executed -> review_requested (target asks platform review within +20d)
 *  - review_requested -> review_upheld | review_reversed (platform staff)
 * Seniority at initiation decides extra protections (<30d: sensitive
 * session + immediate target notification; >=30d: standard 10+20).
 * The last active protected Owner can never enter or complete removal. */
export const OwnerRemoval = model
  .define("da_organization_owner_removal", {
    id: model.id({ prefix: "daownrem" }).primaryKey(),
    organization: model.belongsTo(() => Organization),
    target_membership: model.belongsTo(() => Membership),
    target_person_id: model.text(),
    initiated_by_person_id: model.text(),
    reason: model.text(),
    seniority_days_at_initiation: model.number(),
    state: model.enum([
      "pending_objection",
      "objected",
      "executed",
      "review_requested",
      "review_upheld",
      "review_reversed",
      "cancelled",
    ]).default("pending_objection"),
    effective_at: model.dateTime(),
    executed_at: model.dateTime().nullable(),
    review_requested_at: model.dateTime().nullable(),
    review_decided_at: model.dateTime().nullable(),
    review_decided_by_person_id: model.text().nullable(),
    review_outcome: model.enum(["upheld", "reversed"]).nullable(),
    version: model.number().default(1),
  })
  .indexes([
    { on: ["target_membership_id", "state"] },
    { on: ["organization_id", "state"] },
  ])
