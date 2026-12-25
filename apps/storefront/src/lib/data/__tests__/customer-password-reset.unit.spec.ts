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

const { sendResetPasswordEmail } = await import("../customer-password-reset")

describe("public password-reset email server action", () => {
  it("uses the customer emailpass reset endpoint and returns success", async () => {
    rejectReset = false
    receivedInput = undefined

    const result = await sendResetPasswordEmail("synthetic@example.invalid")

    const actualInput = receivedInput as ResetPasswordInput
    expect(actualInput.$actorType).toBe("customer")
    expect(actualInput.$authProvider).toBe("emailpass")
    expect(actualInput.identifier).toBe("synthetic@example.invalid")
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
