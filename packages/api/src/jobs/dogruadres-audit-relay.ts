import type { MedusaContainer } from "@medusajs/framework/types"
import { relayFoundationAuditWorkflow, relayVehicleAuditWorkflow, relayRehberAuditWorkflow, relayInventoryAuditWorkflow, relayQuoteAuditWorkflow, relayCatalogMergeAuditWorkflow, relayJobBoardAuditWorkflow } from "../workflows/dogruadres-audit-relay"

const MAX_RELAY_BATCH_PER_RUN = 25

const NORMAL_AUDIT_RELAY_SCHEDULE = "* * * * *"
const PAUSED_AUDIT_RELAY_SCHEDULE = "0 0 1 1 *"

/**
 * The isolated B22 audit-recovery fixture reserves genuine pending outbox rows
 * before it starts the real worker cron. Pause only that explicitly scoped CI
 * fixture; the final worker child removes the flag and runs the normal schedule.
 */
export function isAuditRelayPaused(env: Record<string, string | undefined>): boolean {
  // Pause is deliberately restricted to the isolated B22 audit-recovery CI
  // fixture. A similarly named environment flag must never disable production
  // relay delivery or an unrelated CI workflow.
  const authorizedB22AuditRun = env.CI === "true" &&
    env.PG_MFA_TEST_SCOPE === "b22-audit" &&
    ((env.GITHUB_EVENT_NAME === "pull_request" &&
      env.B22_AUDIT_AUTO_SCOPE === "b22-audit") ||
      (env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
        env.B22_AUDIT_DISPATCH_SCOPE === "b22-audit"))

  return authorizedB22AuditRun && env.DOGRUADRES_AUDIT_RELAY_TEST_PAUSE === "true"
}

export function resolveAuditRelaySchedule(env: Record<string, string | undefined>): string {
  return isAuditRelayPaused(env)
    ? PAUSED_AUDIT_RELAY_SCHEDULE
    : NORMAL_AUDIT_RELAY_SCHEDULE
}

async function drainRelayBatch(
  runOne: () => Promise<{ result: string }>,
  max: number
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  let delivered = 0
  let lastOutcome = "idle"
  for (let i = 0; i < max; i++) {
    const { result } = await runOne()
    lastOutcome = result
    if (result === "delivered") {
      delivered++
    } else if (result === "idle" || result === "source_unavailable" || result === "ack_unconfirmed") {
      return { delivered, idle: result === "idle", lastOutcome }
    }
  }
  return { delivered, idle: false, lastOutcome }
}

export async function runAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayFoundationAuditWorkflow(container).run(), max)
}

export async function runVehicleAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayVehicleAuditWorkflow(container).run(), max)
}

export async function runRehberAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayRehberAuditWorkflow(container).run(), max)
}

export async function runInventoryAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayInventoryAuditWorkflow(container).run(), max)
}

export async function runQuoteAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayQuoteAuditWorkflow(container).run(), max)
}

export async function runCatalogMergeAuditRelayBatch(
  container: MedusaContainer,
  max = MAX_RELAY_BATCH_PER_RUN
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  return drainRelayBatch(() => relayCatalogMergeAuditWorkflow(container).run(), max)
}


export async function runJobBoardAuditRelayBatch(
  container: MedusaContainer,
  max?: number
): Promise<{ delivered: number; idle: boolean; lastOutcome: string }> {
  const batchLimit = max ?? MAX_RELAY_BATCH_PER_RUN
  return drainRelayBatch(() => relayJobBoardAuditWorkflow(container).run(), batchLimit)
}

export async function runDogruadresAuditRelayJob(
  container: MedusaContainer,
  env: Record<string, string | undefined> = process.env,
) {
  // A paused cron expression alone is not a safety boundary: schedulers may
  // invoke a registered handler during startup/reconciliation. Enforce the
  // same narrowly scoped pause at the execution boundary as well.
  if (isAuditRelayPaused(env)) return

  await runAuditRelayBatch(container)
  await runVehicleAuditRelayBatch(container)
  await runRehberAuditRelayBatch(container)
  await runInventoryAuditRelayBatch(container)
  await runQuoteAuditRelayBatch(container)
  await runCatalogMergeAuditRelayBatch(container)
  await runJobBoardAuditRelayBatch(container)
}

// Keep Medusa's scheduled-job entry signature unchanged. Tests call the
// execution function above with an explicit, isolated environment instead.
export default async function dogruadresAuditRelayJob(container: MedusaContainer) {
  await runDogruadresAuditRelayJob(container)
}

export const config = {
  name: "dogruadres-audit-relay",
  schedule: resolveAuditRelaySchedule(process.env), // Every minute except the isolated recovery fixture
}
