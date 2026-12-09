/** Same-origin workspace documents only; never API paths or external redirects. */

// Static segments under /organization are API routes, never workspace
// documents, so they must not become lock-screen return destinations even
// though they look like organization slugs.
const ORGANIZATION_API_SEGMENTS = new Set([
  "audit-timeline", "buyer-context", "buyer-permissions", "catalog", "contacts",
  "inventory", "invitations", "launcher", "memberships", "notifications",
  "order-groups", "product-drafts", "quotes", "return-requests",
  "store-applications", "store-buyer-blocks", "store-draft-permissions",
  "store-follows", "store-member-connections", "store-owner-closing",
  "store-owner-pause", "store-platform-closing", "store-platform-closing-email-visit",
  "store-platform-closing-final-review", "store-price-groups",
  "store-product-permissions", "store-rename-requests", "stores", "vehicles",
])

export function safeWorkspaceReturnTo(raw: string | null): string {
  if (!raw || /[\\\u0000-\u001f\u007f]/.test(raw)) return "/personal"

  // Split the document path from its query/fragment before choosing a fixed
  // route. No caller-controlled bytes can become the authority or scheme.
  const boundary = raw.search(/[?#]/)
  const path = boundary === -1 ? raw : raw.slice(0, boundary)
  const suffix = boundary === -1 ? "" : raw.slice(boundary)
  switch (path) {
    case "/personal": return "/personal" + suffix
    case "/personal/": return "/personal/" + suffix
    case "/organization": return "/organization" + suffix
    case "/organization/": return "/organization/" + suffix
    case "/platform": return "/platform" + suffix
    case "/platform/": return "/platform/" + suffix
    default: {
      // Canonical workspace document: /organization/<slug> (legacy
      // /organization/<daorg_id> and /organization?organization=<id> remain
      // accepted through the cases above and resolution in the console).
      const segment = path.startsWith("/organization/") ? path.slice("/organization/".length) : ""
      if (
        (/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(segment) || /^daorg_[A-Za-z0-9_-]+$/.test(segment))
        && !ORGANIZATION_API_SEGMENTS.has(segment)
        && !segment.startsWith("store-")
      ) return path + suffix
      return "/personal"
    }
  }
}
