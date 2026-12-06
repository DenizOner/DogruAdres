import { FailureCategory } from "./timing.ts"

const ALLOWED_DIAGNOSTIC_KEYS = [
  "scenario",
  "phase",
  "headSha",
  "elapsedMs",
  "remainingMs",
  "chromeAlive",
  "cdpConnected",
  "documentVisible",
  "readyState",
  "workspaceVisible",
  "httpStatus",
  "failureCategory",
  "cleanupOk",
  "rssMb",
  "heapUsedMb",
  "listPresent",
  "listVisible",
  "buttonsPresent",
  "matchingButton",
  "matchingVisible",
  "pathnameMatched",
  "detailParsed",
] as const

export type AllowedDiagnosticKey = (typeof ALLOWED_DIAGNOSTIC_KEYS)[number]

export type SanitizedDiagnostic = Partial<Record<AllowedDiagnosticKey, string | number | boolean | null>>

export function collectProcessTelemetry(): { rssMb: number; heapUsedMb: number } {
  const mem = process.memoryUsage()
  return {
    rssMb: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
  }
}

export function classifyFailureCategory(err: unknown): FailureCategory {
  if (err && typeof err === "object" && "category" in err) {
    const cat = (err as { category?: unknown }).category
    if (typeof cat === "string" && Object.values(FailureCategory).includes(cat as FailureCategory)) {
      return cat as FailureCategory
    }
  }
  const msg = err instanceof Error ? err.message : String(err ?? "")
  if (msg.includes("Chrome exited") || msg.includes("BROWSER_PROCESS_EXITED")) {
    return FailureCategory.BROWSER_PROCESS_EXITED
  }
  if (msg.includes("CDP unavailable") || msg.includes("CDP closed") || msg.includes("CDP_CONNECTION_LOST")) {
    return FailureCategory.CDP_CONNECTION_LOST
  }
  if (msg.includes("Execution context was destroyed") || msg.includes("Cannot find context") || msg.includes("Navigation")) {
    return FailureCategory.NAVIGATION_TIMEOUT
  }
  if (msg.includes("TOTP") || msg.includes("challenge") || msg.includes("login")) {
    return FailureCategory.AUTHENTICATION_REJECTED
  }
  if (msg.includes("Cleanup") || msg.includes("rmSync")) {
    return FailureCategory.CLEANUP_FAILURE
  }
  if ((err as { name?: string })?.name === "AssertionError") {
    return FailureCategory.ASSERTION_FAILURE
  }
  return FailureCategory.UI_STATE_TIMEOUT
}

export function sanitizeDiagnosticRecord(
  input: Record<string, unknown>,
  forbiddenCanaries: string[] = [],
): SanitizedDiagnostic {
  const out: SanitizedDiagnostic = {}
  for (const key of ALLOWED_DIAGNOSTIC_KEYS) {
    if (!(key in input)) continue
    const val = input[key]
    if (typeof val === "boolean" || typeof val === "number" || val === null) {
      out[key] = Number.isNaN(val) ? null : val
    } else if (typeof val === "string") {
      // Bound string length and strip any whitespace/control characters; never emit raw URLs/tokens/HTML
      const trimmed = val.replace(/[\r\n\t]+/g, " ").trim().slice(0, 64)
      const leaked = forbiddenCanaries.some((c) => c && trimmed.includes(c))
      out[key] = leaked ? "[REDACTED]" : trimmed
    }
  }
  return out
}

export function formatSanitizedDiagnostic(
  prefix: string,
  input: Record<string, unknown>,
  forbiddenCanaries: string[] = [],
): string {
  return `${prefix}: ${JSON.stringify(sanitizeDiagnosticRecord(input, forbiddenCanaries))}`
}
