import type { PasswordEvaluation } from "./password-strength"

export interface RegistrationSubmissionState {
  firstName: string
  lastName: string
  email: string
  mobilePhone: string
  password: string
  confirmPassword: string
  strength: PasswordEvaluation
  submitting: boolean
  setSubmitting(value: boolean): void
  setErrorMessage(value: string): void
  setRegistered(value: boolean): void
  setEmailVerificationPending(value: boolean): void
  setFirstName(value: string): void
  setLastName(value: string): void
  setEmail(value: string): void
  setMobilePhone(value: string): void
  setPassword(value: string): void
  setConfirmPassword(value: string): void
}

export interface RegisterFormEvent {
  preventDefault(): void
}

type RegistrationResponse = Pick<Response, "ok" | "status" | "json">
type RegistrationFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<RegistrationResponse>

export function createRegistrationSubmitter(
  state: RegistrationSubmissionState,
  fetcher: RegistrationFetcher = fetch,
) {
  const submit = async (): Promise<void> => {
    if (state.submitting) return
    if (!state.strength.valid) {
      const missing: string[] = []
      if (!state.strength.minLength) missing.push("8–128 karakter arası uzunluk")
      if (!state.strength.hasUpper) missing.push("en az bir büyük harf")
      if (!state.strength.hasLower) missing.push("en az bir küçük harf")
      if (!state.strength.hasDigit) missing.push("en az bir rakam")
      if (!state.strength.hasSpecial) missing.push("en az bir özel karakter (boşluk sayılmaz)")
      if (!state.strength.notCommon) missing.push("yaygın/zayıf bir parola olmama koşulu")
      state.setErrorMessage(
        "Parolanız şu koşulu karşılamıyor: " + missing.join(", ") + ". Lütfen düzeltip yeniden deneyin.",
      )
      return
    }
    if (state.password !== state.confirmPassword) {
      state.setErrorMessage("Girdiğiniz parolalar eşleşmiyor. Lütfen her iki alana da aynı parolayı girin.")
      return
    }

    state.setSubmitting(true)
    state.setErrorMessage("")
    try {
      const response = await fetcher("/personal/register", {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          first_name: state.firstName.trim(),
          last_name: state.lastName.trim(),
          email: state.email.trim(),
          mobile_phone: state.mobilePhone.trim().replace(/\s+/g, ""),
          password: state.password,
        }),
      })

      let result: Record<string, unknown> | null = null
      try {
        result = (await response.json()) as Record<string, unknown>
      } catch {
        result = null
      }

      if (response.ok && result?.registered === true) {
        if (result.next_step !== "email_verification" && result.next_step !== "personal_login") {
          state.setErrorMessage("Kayıt sonucu doğrulanamadı. Lütfen daha sonra aynı bilgilerle tekrar deneyin.")
          return
        }
        const pendingEmailProof = result.next_step === "email_verification"
        state.setEmailVerificationPending(pendingEmailProof)
        state.setRegistered(true)
        // Keep credentials only while native mailbox verification is pending.
        // A same-credential retry finalizes the Person only after native proof is confirmed.
        if (pendingEmailProof) return
        state.setFirstName("")
        state.setLastName("")
        state.setEmail("")
        state.setMobilePhone("")
        state.setPassword("")
        state.setConfirmPassword("")
        return
      }

      if (response.status === 429) {
        state.setErrorMessage("Çok fazla deneme yapıldı. Lütfen bir süre sonra yeniden deneyin.")
      } else if (response.status === 400) {
        state.setErrorMessage(
          "Kayıt bilgileri geçersiz. Cep telefonu (+905XXXXXXXXX gibi 6-20 hane) ve parola kurallarını (8–128 karakter; büyük harf, küçük harf, rakam ve özel karakter) kontrol edin.",
        )
      } else if (response.status === 403 || response.status === 409) {
        state.setErrorMessage("Kayıt bu bilgilerle tamamlanamadı. Mevcut hesabınız varsa giriş yapmayı deneyin.")
      } else {
        state.setErrorMessage(
          "Kayıt sonucu doğrulanamadı. Aynı işlemi tekrar göndermeden önce giriş sayfasından hesabınızı kontrol edin.",
        )
      }
    } catch {
      state.setErrorMessage("Bağlantı koptu. Kayıt sonucu belirsiz; önce giriş sayfasından hesabınızı kontrol edin.")
    } finally {
      state.setSubmitting(false)
    }
  }

  const handleSubmit = (event: RegisterFormEvent): Promise<void> => {
    event.preventDefault()
    return submit()
  }

  return { submit, handleSubmit }
}

/** Creates a controlled text-input handler without coupling the form to React. */
export function textInputChange(setValue: (value: string) => void) {
  return (event: Readonly<{ target: Readonly<{ value: string }> }>) => {
    setValue(event.target.value)
  }
}

/** Creates the click handler for a boolean control from the current render state. */
export function toggleValue(setValue: (update: (current: boolean) => boolean) => void) {
  return () => setValue(current => !current)
}
