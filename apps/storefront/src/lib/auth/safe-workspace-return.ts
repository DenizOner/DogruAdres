/** Same-origin workspace documents only; never API paths or external redirects. */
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
    default: return "/personal"
  }
}
