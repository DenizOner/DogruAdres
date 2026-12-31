export type ChromeCoreCheckpoint = "all" | "q1" | "q2" | "q3" | "q4"

export const CHROME_CORE_MIDPOINT_MARKER =
  "PASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis"

const ALLOWED_CHECKPOINTS = new Set<ChromeCoreCheckpoint>(["all", "q1", "q2", "q3", "q4"])

/**
 * Resolves and validates the requested Chrome Core execution checkpoint.
 * Defaults to `"all"` when unset so existing single-job CI runs stay unchanged.
 * Unknown values fail closed with an explicit error.
 */
export function resolveChromeCoreCheckpoint(raw?: string): ChromeCoreCheckpoint {
  const value = (raw?.trim() || "all").toLowerCase()
  if (!ALLOWED_CHECKPOINTS.has(value as ChromeCoreCheckpoint)) {
    throw new Error(
      `REFUSED: invalid CHROME_CORE_CHECKPOINT "${raw}". Allowed: all, q1, q2, q3, q4`,
    )
  }
  return value as ChromeCoreCheckpoint
}
