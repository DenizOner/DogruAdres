import type { IAuthModuleService } from "@medusajs/framework/types"
import { createHash } from "node:crypto"

type ConfirmationData = Parameters<IAuthModuleService["confirmAuthVerification"]>[0]
type TransactionManagerLike = { getTransactionContext: () => any }
type ManagerLike = {
  transaction?: (callback: (transactionManager: TransactionManagerLike) => Promise<any>) => Promise<any>
  transactional?: (callback: (transactionManager: TransactionManagerLike) => Promise<any>) => Promise<any>
}

/**
 * Medusa's native token provider reads then updates a verification row. Run
 * that provider inside a transaction and lock its exact token-hash row using
 * the transaction Knex context. Pass the same transactionManager back into
 * Auth so provider read/update remain inside the locked transaction.
 */
export async function confirmNativeVerificationOnce(
  manager: unknown,
  authService: IAuthModuleService,
  data: ConfirmationData,
): Promise<Awaited<ReturnType<IAuthModuleService["confirmAuthVerification"]>>> {
  const provider = data.code_provider ?? "token"
  const input = { ...data, code_provider: provider }

  // Only the installed token provider has the SHA-256 token_hash row used here.
  if (provider !== "token") {
    return authService.confirmAuthVerification(input)
  }

  const tokenHash = createHash("sha256").update(data.code).digest("hex")
  const rootManager = manager as ManagerLike
  const transactionMethod = rootManager?.transaction ?? rootManager?.transactional
  if (typeof transactionMethod !== "function") {
    throw new Error("Native verification confirmation requires a transaction-capable manager")
  }

  return transactionMethod.call(rootManager, async (transactionManager: TransactionManagerLike) => {
    const knex = transactionManager?.getTransactionContext?.()
    if (!knex) {
      throw new Error("Native verification confirmation requires an active transaction context")
    }
    await knex("auth_verification")
      .whereRaw("provider_metadata->>'token_hash' = ?", [tokenHash])
      .whereNull("deleted_at")
      .forUpdate()
      .select("id")

    return authService.confirmAuthVerification(input, { transactionManager } as any)
  })
}
