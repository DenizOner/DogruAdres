import type { IAuthModuleService } from "@medusajs/framework/types"
import { createHash } from "node:crypto"

type ConfirmationData = Parameters<IAuthModuleService["confirmAuthVerification"]>[0]
type TransactionManagerLike = { getTransactionContext: () => any }
type DiagnosticLogger = { error?: (messageOrError: string | Error, error?: Error) => void }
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
  diagnosticLogger?: DiagnosticLogger,
): Promise<Awaited<ReturnType<IAuthModuleService["confirmAuthVerification"]>>> {
  const provider = data.code_provider ?? "token"
  const input = { ...data, code_provider: provider }

  // Only the installed token provider has the SHA-256 token_hash row used here.
  if (provider !== "token") {
    return authService.confirmAuthVerification(input)
  }

  const tokenHash = createHash("sha256").update(data.code).digest("hex")
  const rootManager = manager as ManagerLike
  let stage = "root_manager"
  try {
    const transactionMethod = rootManager?.transaction ?? rootManager?.transactional
    if (typeof transactionMethod !== "function") {
      throw new Error("Native verification confirmation requires a transaction-capable manager")
    }

    stage = "transaction"
    return await transactionMethod.call(rootManager, async (transactionManager: TransactionManagerLike) => {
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
    const details = {
      stage,
      name: typeof failure?.name === "string" ? failure.name : "Error",
      code: typeof failure?.code === "string" && failure.code.length <= 64 ? failure.code : undefined,
    }
    const diagnosticMessage = "[DogruAdres] native verification confirmation failed " + JSON.stringify(details)
    if (typeof diagnosticLogger?.error === "function") {
      diagnosticLogger.error(diagnosticMessage)
    } else {
      console.error(diagnosticMessage)
    }
    throw error
  }
}
