import { existsSync } from "node:fs"
import { join } from "node:path"

// #482 contract: every legacy /personal/* company route moved to
// /organization/* (or /personal/platform/* to /platform/*) answers 410 Gone
// at the API layer so misrouted clients surface the permanent move instead
// of a generic 404. The live /personal/launcher route is the deliberate
// exception (403 "Company workspace required", pinned by launcher.spec).
const LEGACY_GONE: Record<string, string> = {
  vehicles: "/organization/vehicles",
  memberships: "/organization/memberships",
  invitations: "/organization/invitations",
  "audit-timeline": "/organization/audit-timeline",
  notifications: "/organization/notifications",
  catalog: "/organization/catalog",
  "buyer-context": "/organization/buyer-context",
  "buyer-permissions": "/organization/buyer-permissions",
  "order-groups": "/organization/order-groups",
  "return-requests": "/organization/return-requests",
  stores: "/organization/stores",
  "store-applications": "/organization/store-applications",
  "store-buyer-blocks": "/organization/store-buyer-blocks",
  "store-draft-permissions": "/organization/store-draft-permissions",
  "store-follows": "/organization/store-follows",
  "store-member-connections": "/organization/store-member-connections",
  "store-owner-closing": "/organization/store-owner-closing",
  "store-owner-pause": "/organization/store-owner-pause",
  "store-platform-closing": "/organization/store-platform-closing",
  "store-platform-closing-email-visit": "/organization/store-platform-closing-email-visit",
  "store-platform-closing-final-review": "/organization/store-platform-closing-final-review",
  "store-price-groups": "/organization/store-price-groups",
  "store-product-permissions": "/organization/store-product-permissions",
  "store-rename-requests": "/organization/store-rename-requests",
  platform: "/platform",
}

const response = () => {
  const res: any = {}
  for (const method of ["setHeader", "status", "json"])
    res[method] = jest.fn().mockReturnValue(res)
  return res
}

describe("legacy /personal/* routes return 410 Gone (#482)", () => {
  for (const [segment, target] of Object.entries(LEGACY_GONE)) {
    it(`/personal/${segment} -> 410 Moved to ${target} on all write/read methods`, async () => {
      const routePath = join(__dirname, "..", segment, "route.ts")
      expect(existsSync(routePath)).toBe(true)
      const mod = await import(routePath)
      expect(mod.AUTHENTICATE).toBe(false)
      for (const handlerName of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
        const handler = mod[handlerName]
        expect(typeof handler).toBe("function")
        const res = response()
        await handler({} as any, res)
        expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
        expect(res.status).toHaveBeenCalledWith(410)
        expect(res.json).toHaveBeenCalledWith({ message: `Moved to ${target}` })
      }
    })
  }
})
