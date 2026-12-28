/**
 * Keep Medusa's worker mode closed to the two supported runtime values.
 * Every unknown or unset value keeps the API in the shared process.
 */
export type MedusaWorkerMode = "worker" | "shared"

export function resolveMedusaWorkerMode(value: string | undefined): MedusaWorkerMode {
  return value === "worker" ? "worker" : "shared"
}
