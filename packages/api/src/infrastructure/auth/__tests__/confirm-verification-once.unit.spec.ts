import { createHash } from "node:crypto"
import { confirmNativeVerificationOnce } from "../confirm-verification-once"

describe("confirmNativeVerificationOnce", () => {
  it("locks the exact native token row and calls Medusa Auth in the same transaction", async () => {
    const code = "native-confirmation-token"
    const execute = jest.fn().mockResolvedValue([{ id: "authver_one" }])
    const transactionManager = { getConnection: () => ({ execute }) }
    const transactional = jest.fn(async (callback: (manager: any) => Promise<unknown>) =>
      callback(transactionManager),
    )
    const authService = {
      confirmAuthVerification: jest.fn().mockResolvedValue({ id: "authver_one" }),
    } as any

    await confirmNativeVerificationOnce(
      { transactional },
      authService,
      { code, code_provider: "token" } as any,
    )

    expect(transactional).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0][0]).toMatch(/for update/i)
    expect(execute.mock.calls[0][1]).toEqual([
      createHash("sha256").update(code).digest("hex"),
      "token",
    ])
    expect(authService.confirmAuthVerification).toHaveBeenCalledWith(
      { code, code_provider: "token" },
      { manager: transactionManager },
    )
  })

  it("does not call native Auth when the row lock cannot be acquired", async () => {
    const authService = { confirmAuthVerification: jest.fn() } as any
    const manager = {
      transactional: async (callback: (manager: any) => Promise<unknown>) => callback({
        getConnection: () => ({
          execute: jest.fn().mockRejectedValue(new Error("database unavailable")),
        }),
      }),
    }
    await expect(confirmNativeVerificationOnce(
      manager,
      authService,
      { code: "token", code_provider: "token" } as any,
    )).rejects.toThrow("database unavailable")
    expect(authService.confirmAuthVerification).not.toHaveBeenCalled()
  })

  it("preserves non-token provider behavior without imposing the token-row lock", async () => {
    const authService = {
      confirmAuthVerification: jest.fn().mockResolvedValue({ id: "authver_other" }),
    } as any
    const manager = { transactional: jest.fn() }
    const data = { code: "opaque-code", code_provider: "custom-provider" }
    await confirmNativeVerificationOnce(manager, authService, data as any)
    expect(manager.transactional).not.toHaveBeenCalled()
    expect(authService.confirmAuthVerification).toHaveBeenCalledWith(data)
  })
})
