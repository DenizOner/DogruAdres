/**
 * MOVED: This route has been relocated to /organization/store-platform-closing-final-review (#482).
 * All handlers return 410 Gone to surface misrouted clients promptly.
 */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export const AUTHENTICATE = false

const gone = (_req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  return res.status(410).json({ message: "Moved to /organization/store-platform-closing-final-review" })
}

export const GET = gone
export const POST = gone
export const PUT = gone
export const PATCH = gone
export const DELETE = gone
