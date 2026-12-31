import { describe, expect, it, mock } from '../../../../../../quality/testing/bun-test.mjs'

type ResetPasswordInput = {
  $actorType: "customer"
  $authProvider: "emailpass"
  identifier: string
}

let rejectReset = false
const receivedInputs: ResetPasswordInput[] = []

const resetPasswordMutate = async (input: ResetPasswordInput) => {
  receivedInputs.push(input)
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

// customer.ts uses these unrelated cookie/session/cache APIs for other actions.
// They are mocked so this contract test measures the reset compatibility wrapper
// without importing Next's server-only cookie implementation.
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

const { sendResetPasswordEmail } = await import("../customer-password-reset")
const customerModule = await import("../customer")

describe("public password-reset email server action", () => {
  it("uses the customer emailpass reset endpoint and returns success", async () => {
    rejectReset = false
    receivedInputs.length = 0

    const result = await sendResetPasswordEmail("synthetic@example.invalid")

    const actualInput = receivedInputs[0]
    if (!actualInput) throw new Error("Customer password-reset SDK action was not called")
    expect(actualInput.$actorType).toBe("customer")
    expect(actualInput.$authProvider).toBe("emailpass")
    expect(actualInput.identifier).toBe("synthetic@example.invalid")
    expect(result).toEqual({ success: true, error: null })
  })

  it("keeps the existing customer data API compatible through the isolated action", async () => {
    rejectReset = false
    receivedInputs.length = 0

    const result = await customerModule.sendResetPasswordEmail("profile@example.invalid")

    const actualInput = receivedInputs[0]
    if (!actualInput) throw new Error("Customer compatibility wrapper did not call the SDK action")
    expect(actualInput.identifier).toBe("profile@example.invalid")
    expect(result).toEqual({ success: true, error: null })
  })

  it("does not expose provider details when the reset request fails", async () => {
    rejectReset = true

    const result = await sendResetPasswordEmail("synthetic@example.invalid")

    expect(result).toEqual({
      success: false,
      error: "Password reset is temporarily unavailable. Please try again.",
    })
    expect(result.error).not.toContain("synthetic provider detail")
  })
})
