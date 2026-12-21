import { model } from "@medusajs/framework/utils"

/** HR-owned notification receipt (HR-REM-06): one row per recipient person
 * per HR audit event (or per deduped synthetic expiry warning). Read
 * projection lives in the Foundation PersonalNotifications list, which
 * unions these receipts with the canonical audit by hr_audit_event_id.
 * No audit payload is copied here — visibility re-derives from the
 * canonical HR audit row at read time. */
export const HrNotificationReceipt = model.define("da_hr_notification_receipt", {
  id: model.id({ prefix: "dahnt" }).primaryKey(),
  organization_id: model.text(),
  person_id: model.text(),
  hr_audit_event_id: model.text().nullable(),
  event_action: model.text(),
  dedup_key: model.text(),
  read_at: model.dateTime().nullable(),
})
