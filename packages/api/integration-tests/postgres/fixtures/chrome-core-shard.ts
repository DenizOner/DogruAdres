export type ChromeCoreShard = "all" | "q1" | "q2" | "q3" | "q4"

export const CHROME_CORE_MIDPOINT_MARKER =
  "PASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis"

const ALLOWED_SHARDS = new Set<ChromeCoreShard>(["all", "q1", "q2", "q3", "q4"])

/**
 * Resolves and validates the requested Chrome Core execution shard.
 * Defaults to `"all"` when unset so existing single-job CI runs stay unchanged.
 * Unknown values fail closed with an explicit error.
 */
export function resolveChromeCoreShard(raw?: string): ChromeCoreShard {
  const value = (raw?.trim() || "all").toLowerCase()
  if (!ALLOWED_SHARDS.has(value as ChromeCoreShard)) {
    throw new Error(
      `REFUSED: invalid CHROME_CORE_SHARD "${raw}". Allowed: all, q1, q2, q3, q4`,
    )
  }
  return value as ChromeCoreShard
}
