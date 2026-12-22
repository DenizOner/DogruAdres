import { createHash } from "node:crypto"
import { confirmNativeVerificationOnce } from "../confirm-verification-once"

describe("confirmNativeVerificationOnce", () => {
  const buildTransaction = (selectRows: unknown[] = [{ id: "authver_one" }]) => {
    const query = {
      whereRaw: jest.fn().mockReturnThis(),
      whereNull: jest.fn().mockReturnThis(),
      forUpdate: jest.fn().mockReturnThis(),
      select: jest.fn().mockResolvedValue(selectRows),
    }
    const knex = jest.fn(() => query)
    const transactionManager = { getTransactionContext: jest.fn(() => knex) }
    return { query, knex, transactionManager }
  }

  it("locks the exact native token row and invokes Auth with the same transaction manager", async () => {
    const code = "native-confirmation-token"
    const tx = buildTransaction()
    const transaction = jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback(tx.transactionManager))
    const authService = { confirmAuthVerification: jest.fn().mockResolvedValue({ id: "authver_one" }) } as any

    await confirmNativeVerificationOnce({ transaction }, authService, { code, code_provider: "token" } as any)

    expect(transaction).toHaveBeenCalledTimes(1)
    expect(tx.knex).toHaveBeenCalledWith("auth_verification")
    expect(tx.query.whereRaw).toHaveBeenCalledWith("provider_metadata->>'token_hash' = ?", [
      createHash("sha256").update(code).digest("hex"),
    ])
    expect(tx.query.whereNull).toHaveBeenCalledWith("deleted_at")
    expect(tx.query.forUpdate).toHaveBeenCalledTimes(1)
    expect(tx.query.select).toHaveBeenCalledWith("id")
    expect(authService.confirmAuthVerification).toHaveBeenCalledWith(
      { code, code_provider: "token" },
      { transactionManager: tx.transactionManager },
    )
  })

  it("fails closed when the root manager cannot open a transaction", async () => {
    const authService = { confirmAuthVerification: jest.fn() } as any
    await expect(confirmNativeVerificationOnce({}, authService, { code: "token", code_provider: "token" } as any))
      .rejects.toThrow("transaction-capable manager")
    expect(authService.confirmAuthVerification).not.toHaveBeenCalled()
  })

  it("fails closed when the transaction manager has no active Knex transaction context", async () => {
    const authService = { confirmAuthVerification: jest.fn() } as any
    const transaction = jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback({ getTransactionContext: () => undefined }))
    await expect(confirmNativeVerificationOnce({ transaction }, authService, { code: "token", code_provider: "token" } as any))
      .rejects.toThrow("active transaction context")
    expect(authService.confirmAuthVerification).not.toHaveBeenCalled()
  })

  it("preserves non-token provider behavior without imposing the token-row lock", async () => {
    const authService = { confirmAuthVerification: jest.fn().mockResolvedValue({ id: "authver_other" }) } as any
    const manager = { transaction: jest.fn(), transactional: jest.fn() }
    const data = { code: "opaque-code", code_provider: "custom-provider" }
    await confirmNativeVerificationOnce(manager, authService, data as any)
    expect(manager.transaction).not.toHaveBeenCalled()
    expect(manager.transactional).not.toHaveBeenCalled()
    expect(authService.confirmAuthVerification).toHaveBeenCalledWith(data)
  })
})
