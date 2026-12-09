import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { GET as organizationPageGET } from "../route"
import { isReservedOrganizationSlug } from "../../../modules/dogruadres-access/organizations/organization-slug"

export const AUTHENTICATE = false

// Canonical workspace URL: /organization/<slug> (legacy /organization/<daorg_id>
// and /organization?organization=<id> still resolve through the same console).
// The segment is only a display/lookup hint: the console script re-resolves it
// through the membership-checked organizations endpoint before showing data.
// Static API segments (memberships, stores, ...) keep their own handlers and
// are never valid slugs.
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const slug = req.params.slug
  const valid = typeof slug === "string" && slug.length <= 60
    && (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || /^daorg_[A-Za-z0-9_-]{1,80}$/.test(slug))
    && !isReservedOrganizationSlug(slug)
  if (!valid) return res.status(404).json({ message: "Not found" })
  return organizationPageGET(req, res)
}
