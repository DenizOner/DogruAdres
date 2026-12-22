import type { IAuthModuleService } from "@medusajs/framework/types"
import { createHash } from "node:crypto"

type ConfirmationData = Parameters<IAuthModuleService["confirmAuthVerification"]>[0]
type ManagerLike = {
  transactional(callback: (transactionManager: any) => Promise<any>): Promise<any>
}

/**
 * Medusa 2.22.3's token provider reads and updates a token without locking it.
 * Lock the exact hash row in the same transaction manager passed into Auth,
 * preserving the installed provider as the authority for expiry and use.
 */
export async function confirmNativeVerificationOnce(
  manager: unknown,
  authService: IAuthModuleService,
  data: ConfirmationData,
): Promise<Awaited<ReturnType<IAuthModuleService["confirmAuthVerification"]>>> {
  const provider = data.code_provider ?? "token"
  const input = { ...data, code_provider: provider }

  // Only the installed token provider stores SHA-256(token) in this column.
  if (provider !== "token") {
    return authService.confirmAuthVerification(input)
  }

  const tokenHash = createHash("sha256").update(data.code).digest("hex")
  const transactionalManager = manager as ManagerLike
  return transactionalManager.transactional(async (transactionManager) => {
    await transactionManager.getConnection().execute(
      "select id from auth_verification " +
        "where provider_metadata->>'token_hash' = ? " +
        "and code_provider = ? and deleted_at is null for update",
      [tokenHash, provider],
    )

    // InjectManager honours the supplied manager, so provider list/update use
    // the same transaction that owns the row lock.
    return authService.confirmAuthVerification(input, {
      manager: transactionManager,
    } as any)
  })
}
