import type { MedusaContainer } from "@medusajs/framework/types"
import { DOGRUADRES_HR_MODULE } from "../modules/dogruadres-hr"

/** HR-REM-06: daily document-expiry warning pass. Recipient resolution
 * and dedup live in the HR service (queueDocumentExpiryNotifications);
 * this job only triggers it inside the module transaction. */
export default async function dogruadresHrDocumentExpiryJob(container: MedusaContainer) {
  const hr = container.resolve(DOGRUADRES_HR_MODULE) as unknown as {
    queueDocumentExpiryNotifications: () => Promise<{ queued: number }>
  }
  return hr.queueDocumentExpiryNotifications()
}

export const config = {
  name: "dogruadres-hr-document-expiry",
  schedule: "15 7 * * *",
}
