import { describe, expect, it, mock } from "bun:test"

type ResetPasswordInput = {
  $actorType: "customer"
  $authProvider: "emailpass"
  identifier: string
}

let rejectReset = false
let receivedInput: ResetPasswordInput | undefined

const resetPasswordMutate = async (input: ResetPasswordInput) => {
  receivedInput = input
  if (rejectReset) throw new Error("synthetic provider detail must not escape")
  return { accepted: true }
}

// The direct public action and the compatibility customer export share the same SDK client.
mock.module("../../client", () => ({
  sdk: {
    auth: {
      $actorType: {
        $authProvider: {
          resetPassword: {
            mutate: resetPasswordMutate,
          },
        },
      },
    },
  },
}))

// customer.ts imports these helpers for other actions. Only the reset function
// is exercised here; the unrelated cookie/session/cache APIs stay synthetic.
mock.module("../cookies", () => ({
  getAuthHeaders: async () => ({}),
  getCacheOptions: async () => ({}),
  getCacheTag: async () => "",
  getCartId: async () => undefined,
  removeAuthToken: async () => undefined,
  removeCartId: async () => undefined,
  setAuthToken: async () => undefined,
}))
mock.module("next/cache", () => ({ revalidateTag: () => undefined }))
mock.module("next/navigation", () => ({ redirect: () => undefined }))

const directModule = await import("../customer-password-reset")
const compatibilityModule = await import("../customer")

describe("public password-reset email server action", () => {
  it("uses the customer emailpass reset endpoint and returns success", async () => {
    rejectReset = false
    receivedInput = undefined

    const result = await directModule.sendResetPasswordEmail("synthetic@example.invalid")

    const actualInput = receivedInput as ResetPasswordInput
    expect(actualInput.$actorType).toBe("customer")
    expect(actualInput.$authProvider).toBe("emailpass")
    expect(actualInput.identifier).toBe("synthetic@example.invalid")
    expect(result).toEqual({ success: true, error: null })
    expect(compatibilityModule.sendResetPasswordEmail).toBe(
      directModule.sendResetPasswordEmail,
    )
  })

  it("does not expose provider details when the reset request fails", async () => {
    rejectReset = true

    const result = await directModule.sendResetPasswordEmail("synthetic@example.invalid")

    expect(result).toEqual({
      success: false,
      error: "Password reset is temporarily unavailable. Please try again.",
    })
    expect(result.error).not.toContain("synthetic provider detail")
  })
})
