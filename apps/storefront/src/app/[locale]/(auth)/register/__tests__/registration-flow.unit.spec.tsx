import { beforeAll, describe, expect, it, mock } from '../../../../../../../../quality/testing/bun-test.mjs'
import React from "react"

mock.module("next/link", () => ({
  default: ({ href, children, ...props }: Record<string, unknown>) =>
    React.createElement("a", { href: String(href), ...props }, children as React.ReactNode),
}))

import { renderToString } from "react-dom/server"
import { evaluatePasswordStrength } from "../password-strength"
import { createRegistrationSubmitter, textInputChange, toggleValue, type RegistrationSubmissionState } from "../registration-flow"

let RegisterClient: React.ComponentType
let RegistrationSuccessPanel: React.ComponentType<{
  visible: boolean
  emailVerificationPending: boolean
  submitting: boolean
  errorMessage: string
  onResend: () => Promise<void>
}>
let RegistrationPasswordStrength: React.ComponentType<{
  strength: import("../password-strength").PasswordEvaluation
}>

beforeAll(async () => {
  const registerClientModule = await import("../RegisterClient")
  RegisterClient = registerClientModule.RegisterClient
  RegistrationSuccessPanel = registerClientModule.RegistrationSuccessPanel
  RegistrationPasswordStrength = registerClientModule.RegistrationPasswordStrength
})

type RegistrationStateValues = Pick<
  RegistrationSubmissionState,
  | "firstName"
  | "lastName"
  | "email"
  | "mobilePhone"
  | "password"
  | "confirmPassword"
  | "strength"
  | "submitting"
>

function createState(overrides: Partial<RegistrationStateValues> = {}) {
  const values: RegistrationStateValues = {
    firstName: "  Ada  ",
    lastName: "  Yılmaz  ",
    email: "  ada@example.invalid  ",
    mobilePhone: " +90 555 123 45 67 ",
    password: "Kamyon9!Oto",
    confirmPassword: "Kamyon9!Oto",
    strength: evaluatePasswordStrength("Kamyon9!Oto"),
    submitting: false,
    ...overrides,
  }
  const changes: Record<string, unknown[]> = {}

  // Keep each setter tied to the corresponding production state field type.
  const valueSetter = <K extends keyof RegistrationStateValues,>(key: K) =>
    (value: RegistrationStateValues[K]) => {
      ;(changes[key] ??= []).push(value)
      values[key] = value
    }

  const textEffectSetter = (key: "errorMessage") => (value: string) => {
    ;(changes[key] ??= []).push(value)
  }

  const booleanEffectSetter =
    (key: "registered" | "emailVerificationPending") => (value: boolean) => {
      ;(changes[key] ??= []).push(value)
    }

  const state: RegistrationSubmissionState = {
    ...values,
    setSubmitting: valueSetter("submitting"),
    setErrorMessage: textEffectSetter("errorMessage"),
    setRegistered: booleanEffectSetter("registered"),
    setEmailVerificationPending: booleanEffectSetter("emailVerificationPending"),
    setFirstName: valueSetter("firstName"),
    setLastName: valueSetter("lastName"),
    setEmail: valueSetter("email"),
    setMobilePhone: valueSetter("mobilePhone"),
    setPassword: valueSetter("password"),
    setConfirmPassword: valueSetter("confirmPassword"),
  }

  return { state, values, changes }
}
function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

describe("personal registration flow", () => {
  it("maps text input and toggle events to their supplied state setters", () => {
    let text = ""
    textInputChange(value => { text = value })({ target: { value: "Yeşim" } })
    expect(text).toBe("Yeşim")
    let visible = false
    toggleValue(update => { visible = update(visible) })()
    expect(visible).toBe(true)
  })

  it("posts validated first-party fields and retains credentials while native email proof is pending", async () => {
    const { state, values, changes } = createState()
    let requestUrl = ""
    let requestInit: RequestInit | undefined
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(url)
      requestInit = init
      return response(201, { registered: true, next_step: "email_verification" })
    })
    const submitter = createRegistrationSubmitter(state, fetcher)
    let prevented = false
    await submitter.handleSubmit({ preventDefault: () => { prevented = true } })

    expect(prevented).toBe(true)
    expect(requestUrl).toBe("/personal/register")
    expect(requestInit?.method).toBe("POST")
    expect(requestInit?.credentials).toBe("omit")
    expect(requestInit?.headers).toEqual({ "content-type": "application/json" })
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      first_name: "Ada",
      last_name: "Yılmaz",
      email: "ada@example.invalid",
      mobile_phone: "+905551234567",
      password: "Kamyon9!Oto",
    })
    expect(changes.submitting).toEqual([true, false])
    expect(changes.registered).toEqual([true])
    expect(changes.emailVerificationPending).toEqual([true])
    expect(changes.firstName).toBeUndefined()
    expect(changes.password).toBeUndefined()
    expect(values.password).toBe("Kamyon9!Oto")
  })

  it("clears credentials only after the API reports an already-verified address", async () => {
    const { state, changes } = createState()
    const fetcher = (async () => response(200, {
      registered: true, next_step: "personal_login",
    }))
    await createRegistrationSubmitter(state, fetcher).submit()
    expect(changes.registered).toEqual([true])
    expect(changes.emailVerificationPending).toEqual([false])
    for (const field of ["firstName", "lastName", "email", "mobilePhone", "password", "confirmPassword"]) {
      expect(changes[field]).toEqual([""])
    }
  })

  it("fails closed on an unknown success step without clearing resumable credentials", async () => {
    const { state, changes, values } = createState()
    const fetcher = (async () => response(201, {
      registered: true, next_step: "unknown-step",
    }))
    await createRegistrationSubmitter(state, fetcher).submit()
    expect(changes.registered).toBeUndefined()
    expect(changes.password).toBeUndefined()
    expect(values.password).toBe("Kamyon9!Oto")
    expect(changes.errorMessage?.slice(-1)[0]).toContain("Kayıt sonucu doğrulanamadı")
  })

  it("does not send a weak or mismatched password", async () => {
    let calls = 0
    const fetcher = (async () => {
      calls++
      return response(201, { registered: true, next_step: "personal_login" })
    })
    const weak = createState({ strength: evaluatePasswordStrength("weak") })
    await createRegistrationSubmitter(weak.state, fetcher).submit()
    expect(calls).toBe(0)
    expect(weak.changes.errorMessage?.slice(-1)[0]).toContain("Parolanız şu koşulu karşılamıyor")

    const mismatch = createState({ confirmPassword: "Different9!Pass" })
    await createRegistrationSubmitter(mismatch.state, fetcher).submit()
    expect(calls).toBe(0)
    expect(mismatch.changes.errorMessage?.slice(-1)[0]).toContain("parolalar eşleşmiyor")
  })

  it("maps rate limiting, invalid input and upstream faults to safe messages", async () => {
    const cases = [
      [429, "Çok fazla deneme yapıldı"],
      [400, "Kayıt bilgileri geçersiz"],
      [403, "Kayıt bu bilgilerle tamamlanamadı"],
      [409, "Kayıt bu bilgilerle tamamlanamadı"],
      [503, "Kayıt sonucu doğrulanamadı"],
    ] as const
    for (const [status, expected] of cases) {
      const { state, changes } = createState()
      const fetcher = (async () => response(status, { message: "private upstream detail" }))
      await createRegistrationSubmitter(state, fetcher).submit()
      expect(changes.errorMessage?.slice(-1)[0]).toContain(expected)
      expect(JSON.stringify(changes)).not.toContain("private upstream detail")
      expect(changes.submitting).toEqual([true, false])
    }
  })

  it("keeps retry available after network failure or non-JSON response", async () => {
    const outage = createState()
    const throwingFetch = (async () => { throw Error("private transport detail") })
    await createRegistrationSubmitter(outage.state, throwingFetch).submit()
    expect(outage.changes.errorMessage?.slice(-1)[0]).toContain("Bağlantı koptu")
    expect(outage.changes.password).toBeUndefined()
    expect(outage.changes.submitting).toEqual([true, false])

    const malformed = createState()
    const malformedFetch = (async () => ({
      ok: false,
      status: 503,
      json: async () => { throw Error("invalid JSON") },
    }))
    await createRegistrationSubmitter(malformed.state, malformedFetch).submit()
    expect(malformed.changes.errorMessage?.slice(-1)[0]).toContain("Kayıt sonucu doğrulanamadı")
  })

  it("does not start another request while submission is active", async () => {
    let calls = 0
    const active = createState({ submitting: true })
    const fetcher = (async () => {
      calls++
      return response(201, { registered: true, next_step: "personal_login" })
    })
    await createRegistrationSubmitter(active.state, fetcher).submit()
    expect(calls).toBe(0)
    expect(active.changes.submitting).toBeUndefined()
  })

  it("renders all five password-strength label and progress colors", () => {
    const expected = [
      [0, "font-medium text-slate-500", "bg-slate-200"],
      [1, "font-semibold text-rose-700", "bg-rose-500"],
      [2, "font-semibold text-amber-700", "bg-amber-500"],
      [3, "font-semibold text-sky-700", "bg-sky-500"],
      [4, "font-semibold text-emerald-700", "bg-emerald-500"],
    ] as const
    for (const [score, labelClass, barClass] of expected) {
      const html = renderToString(React.createElement(RegistrationPasswordStrength, {
        strength: {
          minLength: score >= 3,
          hasLower: true,
          hasUpper: score >= 3,
          hasDigit: score >= 2,
          hasSpecial: score === 4,
          notCommon: true,
          score,
          label: "score-" + score,
          valid: score === 4,
        },
      }))
      expect(html).toContain(labelClass)
      expect(html).toContain(barClass)
      expect(html).toContain("score-" + score)
    }
  })

  it("reports each individual missing canonical password rule", async () => {
    const valid = evaluatePasswordStrength("Kamyon9!Oto")
    const cases = [
      ["minLength", "8–128 karakter arası uzunluk"],
      ["hasUpper", "en az bir büyük harf"],
      ["hasLower", "en az bir küçük harf"],
      ["hasDigit", "en az bir rakam"],
      ["hasSpecial", "en az bir özel karakter"],
      ["notCommon", "yaygın/zayıf bir parola olmama koşulu"],
    ] as const
    for (const [field, expected] of cases) {
      const { state, changes } = createState({
        strength: { ...valid, [field]: false, valid: false },
      })
      await createRegistrationSubmitter(state, (async () => {
        throw Error("Invalid password reached the registration API")
      })).submit()
      expect(changes.errorMessage?.slice(-1)[0]).toContain(expected)
      expect(changes.submitting).toBeUndefined()
    }
  })

  it("renders the real registration form, pending resend and already-verified panel states", () => {
    const noop = async () => {}
    const form = renderToString(React.createElement(RegisterClient))
    expect(form).toContain('data-testid="register-form"')
    expect(form).not.toContain("register-resend-verification-btn")

    const pending = renderToString(React.createElement(RegistrationSuccessPanel, {
      visible: true,
      emailVerificationPending: true,
      submitting: false,
      errorMessage: "Yeni bağlantı gönderilemedi",
      onResend: noop,
    }))
    expect(pending).toContain("E-posta Doğrulaması Bekleniyor")
    expect(pending).toContain("önce")
    expect(pending).toContain("Kişisel Hesabınız")
    expect(pending).toContain("yeni bir bağlantı gönderilir")
    expect(pending).toContain('data-testid="register-resend-verification-btn"')
    expect(pending).toContain("Yeni bağlantı gönderilemedi")

    const busy = renderToString(React.createElement(RegistrationSuccessPanel, {
      visible: true,
      emailVerificationPending: true,
      submitting: true,
      errorMessage: "",
      onResend: noop,
    }))
    expect(busy).toContain("Doğrulama kontrol ediliyor")
    expect(busy).toContain("disabled")

    const verified = renderToString(React.createElement(RegistrationSuccessPanel, {
      visible: true,
      emailVerificationPending: false,
      submitting: false,
      errorMessage: "",
      onResend: noop,
    }))
    expect(verified).toContain("Kişisel Hesabınız Oluşturuldu")
    expect(verified).not.toContain("register-resend-verification-btn")
    expect(verified).not.toContain("E-posta Doğrulaması Bekleniyor")

    const hidden = renderToString(React.createElement(RegistrationSuccessPanel, {
      visible: false,
      emailVerificationPending: true,
      submitting: false,
      errorMessage: "",
      onResend: noop,
    }))
    expect(hidden).toBe("")
  })
})
