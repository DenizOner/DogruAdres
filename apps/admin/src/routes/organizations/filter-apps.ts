// Shared filter utilities for the Organizations admin page.
// Kept in a separate file so page.tsx only exports its component
// (required by the react-refresh/only-export-components lint rule).

export type TabType = "all" | "submitted" | "in_review" | "processed"

const PROCESSED_STATUSES = ["approved", "rejected", "withdrawn", "correction_requested"] as const

export function filterApps<T extends { status: string }>(apps: T[], tab: TabType): T[] {
  if (tab === "submitted") return apps.filter((a) => a.status === "submitted")
  if (tab === "in_review") return apps.filter((a) => a.status === "in_review")
  if (tab === "processed") return apps.filter((a) => (PROCESSED_STATUSES as readonly string[]).includes(a.status))
  return apps
}
