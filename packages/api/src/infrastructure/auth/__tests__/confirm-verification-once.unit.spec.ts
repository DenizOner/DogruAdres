import { createHash } from "node:crypto"
import { confirmNativeVerificationOnce } from "../confirm-verification-once"

describe("confirmNativeVerificationOnce", () => {
  const diagnosticLog = jest.spyOn(console, "error").mockImplementation(() => undefined)
  afterAll(() => diagnosticLog.mockRestore())

  const buildTransaction = (
    selectRows: unknown[] = [{ id: "authver_one" }],
    lockError?: Error,
  ) => {
    const query = {
      whereRaw: jest.fn().mockReturnThis(),
      whereNull: jest.fn().mockReturnThis(),
      forUpdate: jest.fn().mockReturnThis(),
      select: lockError ? jest.fn().mockRejectedValue(lockError) : jest.fn().mockResolvedValue(selectRows),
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

  it("defaults an omitted provider to the native token provider", async () => {
    const code = "provider-omitted-native-token"
    const tx = buildTransaction()
    const transaction = jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback(tx.transactionManager))
    const authService = { confirmAuthVerification: jest.fn().mockResolvedValue({ id: "authver_default" }) } as any

    await confirmNativeVerificationOnce({ transaction }, authService, { code } as any)

    expect(tx.knex).toHaveBeenCalledWith("auth_verification")
    expect(tx.query.whereRaw).toHaveBeenCalledWith("provider_metadata->>'token_hash' = ?", [
      createHash("sha256").update(code).digest("hex"),
    ])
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

  it("logs only a sanitized stage when the token-row lock fails", async () => {
    const authService = { confirmAuthVerification: jest.fn() } as any
    const lockError = Object.assign(new Error("private SQL detail must not be logged"), {
      name: "alice@example.invalid",
      code: "secret-token-value",
    })
    const tx = buildTransaction([], lockError)
    const transaction = jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback(tx.transactionManager))
    await expect(confirmNativeVerificationOnce(
      { transaction },
      authService,
      { code: "sensitive-token-value", code_provider: "token" } as any,
    )).rejects.toThrow("private SQL detail")

    const logged = String(diagnosticLog.mock.calls.at(-1)?.[0] ?? "")
    expect(logged).toContain("[DogruAdres] native verification confirmation failed")
    expect(logged).toContain('"stage":"token_row_lock"')
    expect(logged).toContain('"name":"Error"')
    expect(logged).not.toContain('"code"')
    expect(logged).not.toContain("alice@example.invalid")
    expect(logged).not.toContain("secret-token-value")
    expect(logged).not.toContain("private SQL detail")
    expect(logged).not.toContain("sensitive-token-value")
    expect(authService.confirmAuthVerification).not.toHaveBeenCalled()
  })

  it("keeps allowlisted transport diagnostics while redacting provider details and unknown error names", async () => {
    class ProviderTransportError extends Error {
      code = "ETIMEDOUT"
    }
    const failure = new ProviderTransportError("private provider transport detail")
    const tx = buildTransaction()
    const transaction = jest.fn(async (callback: (manager: any) => Promise<unknown>) => callback(tx.transactionManager))
    const authService = { confirmAuthVerification: jest.fn().mockRejectedValue(failure) } as any

    await expect(confirmNativeVerificationOnce(
      { transaction },
      authService,
      { code: "safe-diagnostic-test-token", code_provider: "token" } as any,
    )).rejects.toBe(failure)

    const logged = String(diagnosticLog.mock.calls.at(-1)?.[0] ?? "")
    expect(logged).toContain('"name":"Error"')
    expect(logged).toContain('"code":"ETIMEDOUT"')
    expect(logged).not.toContain("ProviderTransportError")
    expect(logged).not.toContain("private provider transport detail")
    expect(logged).not.toContain("safe-diagnostic-test-token")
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
