import type { IAuthModuleService } from "@medusajs/framework/types"
import { createHash } from "node:crypto"

type ConfirmationData = Parameters<IAuthModuleService["confirmAuthVerification"]>[0]
type TransactionManagerLike = { getTransactionContext?: () => any }
type RepositoryLike = {
  transaction: (callback: (transactionManager: TransactionManagerLike) => Promise<any>) => Promise<any>
}
type DiagnosticLoggerLike = {
  error?: (message: string, metadata: Record<string, unknown>) => void
}

/**
 * Medusa 2.22.3's native token provider reads then updates a verification row.
 * Use AuthModuleService.baseRepository_'s real MikroORM transaction, lock the
 * exact SHA-256 token row, then invoke native Auth with that same manager.
 * This serializes requests across API instances without replacing Medusa's
 * token validity, expiry, or persistence behavior.
 */
export async function confirmNativeVerificationOnce(
  repository: unknown,
  authService: IAuthModuleService,
  data: ConfirmationData,
  diagnosticLogger?: DiagnosticLoggerLike,
): Promise<Awaited<ReturnType<IAuthModuleService["confirmAuthVerification"]>>> {
  const provider = data.code_provider ?? "token"
  const input = { ...data, code_provider: provider }

  if (provider !== "token") {
    return authService.confirmAuthVerification(input)
  }

  const transactionalRepository = repository as RepositoryLike
  const tokenHash = createHash("sha256").update(data.code).digest("hex")
  let stage = "repository_transaction"

  try {
    if (!transactionalRepository || typeof transactionalRepository.transaction !== "function") {
      throw new Error("Native verification confirmation requires an Auth repository transaction")
    }

    return await transactionalRepository.transaction(async (transactionManager) => {
      stage = "transaction_context"
      const knex = transactionManager?.getTransactionContext?.()
      if (!knex) {
        throw new Error("Native verification confirmation requires an active transaction context")
      }

      stage = "token_row_lock"
      await knex("auth_verification")
        .whereRaw("provider_metadata->>'token_hash' = ?", [tokenHash])
        .whereNull("deleted_at")
        .forUpdate()
        .select("id")

      stage = "native_auth_confirmation"
      return authService.confirmAuthVerification(input, { transactionManager } as any)
    })
  } catch (error) {
    const failure = error as { name?: unknown; code?: unknown }
    const metadata = {
      stage,
      name: typeof failure?.name === "string" ? failure.name : "Error",
      code: typeof failure?.code === "string" && failure.code.length <= 64 ? failure.code : undefined,
    }
    if (typeof diagnosticLogger?.error === "function") {
      diagnosticLogger.error("[DogruAdres] native verification confirmation failed", metadata)
    } else {
      console.error("[DogruAdres] native verification confirmation failed", metadata)
    }
    throw error
  }
}
