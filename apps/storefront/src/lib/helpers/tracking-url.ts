/**
 * Validates that a tracking value is a safe HTTP(S) URL without embedded
 * credentials before rendering it as an anchor href (#378 / #374 / ASVS V1/V3).
 * Plain tracking codes or unsafe schemes (javascript:, data:, etc.) return null.
 */
export function getSafeTrackingUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null
    }
    if (parsed.username || parsed.password) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}
