import type { MedusaContainer } from "@medusajs/framework/types"
import { relayFoundationAuditWorkflow, relayVehicleAuditWorkflow, relayRehberAuditWorkflow, relayInventoryAuditWorkflow, relayQuoteAuditWorkflow, relayCatalogMergeAuditWorkflow, relayJobBoardAuditWorkflow } from "../workflows/dogruadres-audit-relay"

const MAX_RELAY_BATCH_PER_RUN = 25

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

export default async function dogruadresAuditRelayJob(container: MedusaContainer) {
  await runAuditRelayBatch(container)
  await runVehicleAuditRelayBatch(container)
  await runRehberAuditRelayBatch(container)
  await runInventoryAuditRelayBatch(container)
  await runQuoteAuditRelayBatch(container)
  await runCatalogMergeAuditRelayBatch(container)
  await runJobBoardAuditRelayBatch(container)
}

export const config = {
  name: "dogruadres-audit-relay",
  schedule: "* * * * *", // Every minute in Medusa scheduled job loader
}
