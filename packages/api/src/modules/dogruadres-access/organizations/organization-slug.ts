// Permanent, user-visible Organization short name used in workspace URLs
// (/organization/<slug>). A slug is an identifier, never an authorization
// grant: resolution always re-checks live Person/Organization membership.
// Slugs are assigned once at provisioning and never change afterwards, so
// bookmarks, notification links and support references stay stable even if
// the legal display name later changes.

const LEGAL_SUFFIXES = new Set([
  "ltd", "limited", "sti", "sirketi", "as", "anonim", "company", "inc", "llc", "gmbh", "sarl",
])

// Reserved words must never be issued as slugs: platform areas, account
// flows, and every existing static segment under /organization (the page
// route is /organization/[slug], and static API segments must keep winning).
export const RESERVED_SLUGS = new Set([
  "personal", "organization", "organizations", "platform", "admin", "api", "app", "www",
  "destek", "support", "help", "yardim", "login", "giris", "register", "kayit", "davet",
  "invitation", "invitations", "sifre", "password", "reset", "lock-screen", "yeni", "new",
  "seller", "sellers", "daorg",
  "audit-timeline", "buyer-context", "buyer-permissions", "catalog", "contacts",
  "inventory", "launcher", "memberships", "notifications", "order-groups",
  "product-drafts", "quotes", "return-requests", "stores", "vehicles",
])

const FOLD: Record<string, string> = {
  "ş": "s", "ğ": "g", "ü": "u", "ö": "o", "ç": "c", "ı": "i", "â": "a", "î": "i", "û": "u", "ß": "ss",
}

export const ORGANIZATION_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isReservedOrganizationSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug) || slug.startsWith("store-")
}

export function isValidOrganizationSlug(slug: unknown): slug is string {
  return typeof slug === "string"
    && slug.length >= 3
    && slug.length <= 60
    && ORGANIZATION_SLUG_PATTERN.test(slug)
    && !isReservedOrganizationSlug(slug)
}

/** Derive the base slug from a legal/display name. Deterministic; the caller
 * resolves uniqueness with a numeric suffix. Turkish characters fold to
 * ASCII so URLs stay stable and typable everywhere. */
export function organizationSlugBase(name: string): string {
  const lowered = name.normalize("NFKC").replace(/İ/g, "i").replace(/I/g, "ı").toLocaleLowerCase("tr")
  const folded = lowered.replace(/[şğüöçıâîûß]/g, (ch) => FOLD[ch] ?? ch)
  const words = folded.split(/[^a-z0-9]+/).filter(Boolean)
  // Strip trailing legal forms, including dotted abbreviations that split
  // into single letters ("A.Ş." -> a+s, "Ş.T.İ." -> s+t+i).
  for (;;) {
    const joined = (n: number) => words.slice(-n).join("")
    if (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1])) { words.pop(); continue }
    if (words.length > 3 && LEGAL_SUFFIXES.has(joined(3))) { words.length -= 3; continue }
    if (words.length > 2 && LEGAL_SUFFIXES.has(joined(2))) { words.length -= 2; continue }
    break
  }
  let slug = words.join("-")
  // Every "store-*" slug is reserved (storefront namespace), so a derived
  // "store-..." base would never terminate in the candidate loop. Drop all
  // leading "store-" tokens instead; collisions use the numeric suffix.
  while (slug.startsWith("store-")) slug = slug.slice("store-".length)
  if (slug.length > 48) {
    const cut = slug.slice(0, 48)
    const boundary = cut.lastIndexOf("-")
    slug = (boundary >= 3 ? cut.slice(0, boundary) : cut).replace(/^-+|-+$/g, "")
  }
  if (slug.length < 3 || /^\d+$/.test(slug)) return "sirket"
  return slug
}

/** First free candidate for `base`. A reserved base starts at "-2" so the
 * issued slug itself is never reserved. */
export function organizationSlugCandidate(base: string, taken: ReadonlySet<string>): string {
  while (base.startsWith("store-")) base = base.slice("store-".length)
  if (!base) base = "sirket"
  let n = isReservedOrganizationSlug(base) ? 2 : 1
  for (;;) {
    const suffix = n === 1 ? "" : `-${n}`
    // Keep suffixed candidates inside the 60-char slug limit (a 60-char
    // preference that is taken must still be approvable as <stem>-2).
    const stem = suffix && base.length + suffix.length > 60
      ? base.slice(0, 60 - suffix.length).replace(/-+$/, "")
      : base
    const candidate = stem + suffix
    if (!taken.has(candidate) && !isReservedOrganizationSlug(candidate)) return candidate
    n += 1
  }
}
