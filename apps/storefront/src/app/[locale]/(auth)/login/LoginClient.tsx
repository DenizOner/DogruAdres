"use client"

import React, { createElement, useEffect, useState } from "react"
import LocalizedClientLink from "@/components/molecules/LocalizedLink/LocalizedLink"

type AuthStage = "credentials" | "challenge" | "enrollment"

// Keep the locale-aware registration link creation independently testable.
// This is also used by LoginClient so the production link contract is exercised
// without needing to force the entire authentication state machine in a unit test.
export function createLoginRegisterLinkElement() {
  return createElement(
    LocalizedClientLink,
    {
      href: "/register",
      className:
        "font-semibold text-[#0e66c2] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] rounded-xs px-1",
    },
    "Hesap Oluştur",
  )
}

export function LoginClient() {
  const [stage, setStage] = useState<AuthStage>("credentials")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [csrfToken, setCsrfToken] = useState("")
  const [mfaMethod, setMfaMethod] = useState<"totp" | "recovery_code">("totp")
  const [mfaCode, setMfaCode] = useState("")
  const [enrollAction, setEnrollAction] = useState<"start" | "resume" | "reset_pending">("start")
  const [enrollPassword, setEnrollPassword] = useState("")
  const [enrollSeed, setEnrollSeed] = useState("")
  const [showEnrollSeed, setShowEnrollSeed] = useState(false)
  const [enrollVerifyReady, setEnrollVerifyReady] = useState(false)
  const [enrollCode, setEnrollCode] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  const [statusMessage, setStatusMessage] = useState("")
  // Canonical session gate: the credential form is painted only after the
  // server session has been checked. An authenticated visitor goes straight
  // to /personal and a locked visitor to the canonical lock screen; neither
  // ever sees this form, even briefly.
  const [sessionState, setSessionState] = useState<"checking" | "anonymous" | "error">("checking")
  const [sessionRetry, setSessionRetry] = useState(0)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const response = await fetch("/personal/session", {
          credentials: "same-origin",
          cache: "no-store",
        })
        if (!active) return
        if (response.ok) {
          window.location.assign("/personal")
          return
        }
        if (response.status === 401) {
          // Only a definitive "not locked" answer may fall through to the
          // credential form. An indeterminate lock probe (503, network,
          // malformed body) fails closed to the error state instead.
          let lockDefinitiveAnonymous = false
          try {
            const lockResponse = await fetch("/personal/lock", {
              credentials: "same-origin",
              cache: "no-store",
            })
            if (lockResponse.ok) {
              const lockBody = (await lockResponse.json()) as { locked?: unknown }
              if (lockBody?.locked === true) {
                const locale =
                  window.location.pathname.match(/^\/(tr|en|ar)(?:\/|$)/)?.[1] || "tr"
                window.location.assign(
                  `/${locale}/lock-screen?return_to=${encodeURIComponent("/personal")}`
                )
                return
              }
              lockDefinitiveAnonymous = lockBody?.locked === false
            } else if (lockResponse.status === 401) {
              lockDefinitiveAnonymous = true
            }
          } catch {
            lockDefinitiveAnonymous = false
          }
          if (!active) return
          if (!lockDefinitiveAnonymous) {
            setSessionState("error")
            return
          }
          const query = new URLSearchParams(window.location.search)
          if (query.get("sessionExpired") === "true") {
            setStatusMessage("Oturumunuzun süresi doldu. Devam etmek için yeniden giriş yapın.")
          } else if (query.get("sessionRequired") === "true") {
            setStatusMessage("Devam etmek için giriş yapın.")
          }
          setSessionState("anonymous")
          return
        }
        setSessionState("error")
      } catch {
        if (active) setSessionState("error")
      }
    })()
    return () => {
      active = false
    }
  }, [sessionRetry])

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("Kimlik bilgileri doğrulanıyor…")

    try {
      const response = await fetch("/personal/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      })

      let payload: Record<string, unknown> | null = null
      try {
        payload = (await response.json()) as Record<string, unknown>
      } catch {
        payload = null
      }

      if (response.status === 200) {
        setStatusMessage("Oturum açıldı. Kişisel çalışma alanına yönlendiriliyorsunuz…")
        window.location.assign("/personal")
        return
      }

      if (response.status === 202) {
        const nextCsrf = typeof payload?.csrf_token === "string" ? payload.csrf_token : ""
        setCsrfToken(nextCsrf)
        if (payload?.enrollment_required === true || payload?.status === "mfa_enrollment_required") {
          setStage("enrollment")
          setEnrollSeed("")
          setEnrollVerifyReady(false)
          setStatusMessage("Hesabınız için iki faktörlü doğrulama (MFA) ilk kurulumu gerekiyor.")
          return
        }
        setStage("challenge")
        setStatusMessage("İki faktörlü doğrulama kodu gerekiyor.")
        return
      }

      if (response.status === 429) {
        setErrorMessage("Çok fazla deneme yapıldı. Lütfen bir süre sonra yeniden deneyin.")
      } else if (response.status === 401 || response.status === 403) {
        setErrorMessage("E-posta veya parola doğrulanamadı. Bilgilerinizi kontrol edin.")
      } else {
        setErrorMessage("Giriş işlemi şu anda tamamlanamadı. Lütfen tekrar deneyin.")
      }
      setStatusMessage("")
    } catch {
      setErrorMessage("Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.")
      setStatusMessage("")
    } finally {
      setSubmitting(false)
    }
  }

  const handleChallengeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("Doğrulama kodu kontrol ediliyor…")

    try {
      const response = await fetch("/personal/challenge", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ method: mfaMethod, code: mfaCode.trim() }),
      })

      // #761/GAP-FND-614-2: never treat a bare 200 as completion. The
      // challenge success body carries a fresh csrf_token; anything else
      // (truncated/empty/malformed) is uncertain — re-login reconciles.
      let challengeBody: { csrf_token?: unknown } | null = null
      try {
        challengeBody = (await response.json()) as { csrf_token?: unknown }
      } catch {
        challengeBody = null
      }
      if (response.status === 200) {
        if (typeof challengeBody?.csrf_token !== "string" || challengeBody.csrf_token.length !== 43) {
          setErrorMessage(
            "Doğrulama sonucu doğrulanamadı. Lütfen yeniden giriş yaparak durumu kontrol edin; kodu tekrar göndermeyin."
          )
          setStatusMessage("")
          return
        }
        setStatusMessage("Doğrulama tamamlandı. /personal çalışma alanına yönlendiriliyorsunuz…")
        window.location.assign("/personal")
        return
      }

      if (response.status === 401 || response.status === 403) {
        setErrorMessage("Doğrulama kodu geçersiz veya süresi dolmuş. Lütfen kontrol edin.")
      } else {
        setErrorMessage("Doğrulama tamamlanamadı. Lütfen tekrar giriş yapın.")
      }
      setStatusMessage("")
    } catch {
      setErrorMessage(
        "Bağlantı kurulamadı; doğrulama sonucu belirsiz. Kodu tekrar göndermeyin, yeniden giriş yaparak durumu kontrol edin."
      )
      setStatusMessage("")
    } finally {
      setSubmitting(false)
    }
  }

  const handleEnrollStart = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("MFA kurulum adımı başlatılıyor…")

    try {
      const response = await fetch("/personal/mfa/enroll", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          action: enrollAction,
          email: email.trim(),
          password: enrollPassword,
        }),
      })

      let payload: Record<string, unknown> | null = null
      try {
        payload = (await response.json()) as Record<string, unknown>
      } catch {
        payload = null
      }

      if (!response.ok) {
        setErrorMessage(
          typeof payload?.message === "string"
            ? payload.message
            : "MFA kurulumu başlatılamadı. Bilgilerinizi kontrol edin."
        )
        setStatusMessage("")
        return
      }

      if (enrollAction === "reset_pending") {
        if (payload?.reset !== true) {
          setErrorMessage(
            "Sıfırlama sonucu doğrulanamadı. Lütfen yeniden giriş yaparak durumu kontrol edin."
          )
          setStatusMessage("")
          return
        }
        setEnrollSeed("")
        setEnrollVerifyReady(false)
        setStatusMessage("Bekleyen TOTP kurulumu sıfırlandı. Şimdi Yeni TOTP kurulumu başlatabilirsiniz.")
        return
      }

      // #761/GAP-FND-614-2: a 200 without secret/otpauth (or resumed flag)
      // is NOT ready. Show uncertainty and require re-login reconciliation.
      const seedValue =
        typeof payload?.secret === "string"
          ? payload.secret
          : typeof payload?.otpauth_url === "string"
            ? payload.otpauth_url
            : ""
      if (!seedValue && payload?.setup_required !== true && payload?.resumed !== true) {
        setErrorMessage(
          "Kurulum sonucu doğrulanamadı. Lütfen yeniden giriş yaparak durumu kontrol edin."
        )
        setStatusMessage("")
        setEnrollVerifyReady(false)
        return
      }
      setEnrollSeed(seedValue)
      setEnrollVerifyReady(true)
      setStatusMessage(
        enrollAction === "resume"
          ? "Mevcut kurulum anahtarınızdaki 6 haneli doğrulama kodunu girin."
          : "Kurulum anahtarını kimlik doğrulama uygulamanıza ekleyin ve üretilen 6 haneli kodu girin."
      )
    } catch {
      setErrorMessage("Bağlantı kurulamadı. Lütfen tekrar deneyin.")
      setStatusMessage("")
    } finally {
      setSubmitting(false)
    }
  }

  const handleEnrollVerify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("Kurulum doğrulanıyor…")

    try {
      const response = await fetch("/personal/mfa/enroll", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({ action: "verify", code: enrollCode.trim() }),
      })

      // #761/GAP-FND-614-2/6: verify success requires {verified:true,
      // csrf_token}; 5xx is uncertain (not "wrong code"); 4xx stays
      // definitive wrong-code. Network loss never invites blind retry.
      let verifyBody: { verified?: unknown; csrf_token?: unknown } | null = null
      try {
        verifyBody = (await response.json()) as { verified?: unknown; csrf_token?: unknown }
      } catch {
        verifyBody = null
      }
      if (response.ok) {
        if (verifyBody?.verified !== true || typeof verifyBody?.csrf_token !== "string") {
          setErrorMessage(
            "Kurulum doğrulama sonucu doğrulanamadı. Kodu tekrar göndermeyin; yeniden giriş yaparak durumu kontrol edin."
          )
          setStatusMessage("")
          return
        }
        setEnrollSeed("")
        setEnrollVerifyReady(false)
        setStatusMessage("MFA kurulumu tamamlandı. /personal çalışma alanına yönlendiriliyorsunuz…")
        window.location.assign("/personal")
        return
      }

      if (response.status >= 500) {
        setErrorMessage(
          "Kurulum doğrulanamadı; sonuç belirsiz. Kodu tekrar göndermeyin, yeniden giriş yaparak durumu kontrol edin."
        )
      } else {
        setErrorMessage("Doğrulama kodu geçersiz. Lütfen 6 haneli kodu kontrol edin.")
      }
      setStatusMessage("")
    } catch {
      setErrorMessage(
        "Bağlantı kurulamadı; doğrulama sonucu belirsiz. Kodu tekrar göndermeyin, yeniden giriş yaparak durumu kontrol edin."
      )
      setStatusMessage("")
    } finally {
      setSubmitting(false)
    }
  }

  if (sessionState === "checking") {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen flex items-center justify-center bg-slate-50/60 text-slate-900 focus:outline-none"
      >
        <p role="status" className="text-sm text-slate-600">
          Oturum durumu kontrol ediliyor…
        </p>
      </main>
    )
  }

  if (sessionState === "error") {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen flex items-center justify-center bg-slate-50/60 text-slate-900 focus:outline-none"
      >
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10">
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
          >
            Oturum durumu doğrulanamadı. Güvenlik nedeniyle giriş formu gösterilmiyor.
          </div>
          <button
            type="button"
            onClick={() => {
              setSessionState("checking")
              setSessionRetry((value) => value + 1)
            }}
            className="mt-5 w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] text-white font-semibold text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
          >
            Yeniden Dene
          </button>
        </div>
      </main>
    )
  }

  // Keep this as an explicit statement so line coverage records the
  // production registration-link creation independently of JSX transform.
  const loginRegisterLinkElement = createLoginRegisterLinkElement()

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen flex flex-col lg:flex-row bg-white text-slate-900 focus:outline-none"
    >
      {/* Sol Panel: DoğruAdres Kurumsal AI4B Marka Alanı */}
      <aside className="lg:w-5/12 bg-[#0e66c2] text-white p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div className="relative z-10">
          <LocalizedClientLink
            href=""
            className="inline-flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e66c2]"
            aria-label="DoğruAdres Ana Sayfa"
          >
            <div className="w-10 h-10 rounded-xl bg-white text-[#0e66c2] flex items-center justify-center shadow-md">
              <svg className="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm-1 12.5l-3.5-3.5 1.41-1.41L11 11.67l5.09-5.09L17.5 8 11 14.5z" />
              </svg>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-bold tracking-tight text-white">DoğruAdres</span>
              <span className="px-2 py-0.5 text-xs font-semibold rounded bg-[#0b57a4] text-blue-50 uppercase tracking-wider border border-white/15">
                AI4B Portalı
              </span>
            </div>
          </LocalizedClientLink>

          <div className="mt-12 lg:mt-16">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-xs font-medium text-blue-50 mb-4">
              <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
              <span>Tekil Kurumsal Giriş Kapısı</span>
            </div>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight tracking-tight text-white">
              Otomotiv dünyasında doğru adresiniz.
            </h1>
            <p className="mt-4 text-blue-100 text-sm lg:text-base leading-relaxed max-w-md">
              DoğruAdres kapalı AI4B ekosistemine kişisel hesabınızla giriş yaparak
              yetkili olduğunuz şirket ve mağaza çalışma alanlarınıza (/personal) güvenle erişin.
            </p>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/15 flex items-center justify-between text-xs text-blue-100/90">
          <span>DoğruAdres Kapalı AI4B Oturumu</span>
          <span>© 2026 DoğruAdres</span>
        </div>
      </aside>

      {/* Sağ Panel: Ayrı Kurumsal Giriş Formu */}
      <section className="lg:w-7/12 flex-1 bg-slate-50/60 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10">
          <div className="mb-8">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#0e66c2]">
              Kurumsal AI4B Oturumu
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              {stage === "credentials"
                ? "Giriş Yap"
                : stage === "challenge"
                  ? "İki Faktörlü Doğrulama"
                  : "MFA İlk Kurulumu"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {stage === "credentials"
                ? "Oturum açtıktan sonra tek giriş kapınız olan Kişisel Çalışma Alanına (/personal) yönlendirileceksiniz."
                : stage === "challenge"
                  ? "Kimlik doğrulama uygulamanızdaki 6 haneli kodu veya kurtarma kodunuzu girin."
                  : "Kurulumu tamamlamak için mevcut parolanızı yeniden doğrulayın."}
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              aria-live="polite"
              className="mb-5 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900"
            >
              {statusMessage}
            </div>
          )}

          {stage === "credentials" && (
            <form onSubmit={handleLoginSubmit} className="space-y-5" data-testid="login-form">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  E-posta Adresi
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ornek@sirketiniz.com"
                  className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Parola
                  </label>
                  <LocalizedClientLink
                    href="/forgot-password"
                    className="text-xs font-semibold text-[#0e66c2] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] rounded-xs px-1"
                  >
                    Parolamı Unuttum
                  </LocalizedClientLink>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full h-12 pl-3.5 pr-20 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-pressed={showPassword}
                    aria-label={showPassword ? "Parolayı gizle" : "Parolayı göster"}
                    className="absolute inset-y-0 right-1 my-1 px-3 text-xs font-semibold text-slate-600 hover:text-slate-900 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                  >
                    {showPassword ? "Gizle" : "Göster"}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="login-submit-btn"
                className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
              >
                {submitting ? "Giriş Yapılıyor…" : "Giriş Yap"}
              </button>
            </form>
          )}

          {stage === "challenge" && (
            <form onSubmit={handleChallengeSubmit} className="space-y-5" data-testid="mfa-challenge-form">
              <div>
                <label
                  htmlFor="mfa-method"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Doğrulama Yöntemi
                </label>
                <select
                  id="mfa-method"
                  value={mfaMethod}
                  onChange={(e) => setMfaMethod(e.target.value as "totp" | "recovery_code")}
                  className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                >
                  <option value="totp">Kimlik doğrulama uygulaması (6 haneli kod)</option>
                  <option value="recovery_code">Tek kullanımlık kurtarma kodu</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="mfa-code"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Doğrulama Kodu
                </label>
                <input
                  id="mfa-code"
                  name="code"
                  type="text"
                  inputMode={mfaMethod === "recovery_code" ? "text" : "numeric"}
                  autoComplete={mfaMethod === "recovery_code" ? "off" : "one-time-code"}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={mfaMethod === "recovery_code" ? "ABCD-EFGH" : "123456"}
                  className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                />
              </div>

              <div className="flex flex-col gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                >
                  {submitting ? "Doğrulanıyor…" : "Doğrula ve Oturumu Aç"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStage("credentials")
                    setMfaCode("")
                    setCsrfToken("")
                    setErrorMessage("")
                  }}
                  className="w-full h-11 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                >
                  Geri Dön
                </button>
              </div>
            </form>
          )}

          {stage === "enrollment" && (
            <div className="space-y-6" data-testid="mfa-enrollment-panel">
              <form onSubmit={handleEnrollStart} className="space-y-4">
                <div>
                  <label
                    htmlFor="enroll-action"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Kurulum İşlemi
                  </label>
                  <select
                    id="enroll-action"
                    value={enrollAction}
                    onChange={(e) =>
                      setEnrollAction(e.target.value as "start" | "resume" | "reset_pending")
                    }
                    className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                  >
                    <option value="start">Yeni TOTP kurulumu</option>
                    <option value="resume">Yarım kalan TOTP kurulumuna devam</option>
                    <option value="reset_pending">Bekleyen kurulumu sıfırla</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="enroll-password"
                    className="block text-sm font-medium text-slate-700 mb-1.5"
                  >
                    Parolanızı Yeniden Girin
                  </label>
                  <input
                    id="enroll-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={enrollPassword}
                    onChange={(e) => setEnrollPassword(e.target.value)}
                    className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                >
                  Kurulum Kodu Oluştur
                </button>
              </form>

              {enrollSeed && (
                <div className="space-y-2">
                  <label
                    htmlFor="enroll-seed"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Tek Seferlik Kurulum Anahtarı
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="enroll-seed"
                      type={showEnrollSeed ? "text" : "password"}
                      readOnly
                      value={enrollSeed}
                      autoComplete="off"
                      className="flex-1 h-11 px-3 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEnrollSeed((p) => !p)}
                      className="h-11 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {showEnrollSeed ? "Gizle" : "Göster"}
                    </button>
                  </div>
                </div>
              )}

              {enrollVerifyReady && (
                <form onSubmit={handleEnrollVerify} className="space-y-4 pt-4 border-t border-slate-200">
                  <div>
                    <label
                      htmlFor="enroll-code"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Kimlik Doğrulama Uygulamasındaki 6 Haneli Kod
                    </label>
                    <input
                      id="enroll-code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      autoComplete="one-time-code"
                      required
                      value={enrollCode}
                      onChange={(e) => setEnrollCode(e.target.value)}
                      placeholder="123456"
                      className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                  >
                    Kurulumu Doğrula ve Oturumu Aç
                  </button>
                </form>
              )}
              {/* #761/#614-5: safe exit from enrollment — clear secret state,
                  end the enrollment session, return to credentials. */}
              <div className="pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    setEnrollSeed("")
                    setShowEnrollSeed(false)
                    setEnrollVerifyReady(false)
                    setEnrollCode("")
                    setEnrollPassword("")
                    setErrorMessage("")
                    setStatusMessage("Kurulumdan çıkılıyor…")
                    try {
                      await fetch("/personal/session", {
                        method: "DELETE",
                        credentials: "same-origin",
                        headers: { "x-csrf-token": csrfToken },
                      })
                    } catch {
                      // Server session may still be closing; re-login reconciles.
                    }
                    setStage("credentials")
                    setStatusMessage("Kurulumdan çıkıldı. Devam etmek için yeniden giriş yapın.")
                  }}
                  className="w-full h-12 rounded-lg border border-slate-300 text-slate-700 font-semibold text-sm transition-colors hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2]"
                >
                  Kurulumdan Çık ve Yeniden Giriş Yap
                </button>
                <p className="text-sm text-slate-600 mt-2">
                  Kurulum anahtarı bu ekrandan temizlenir ve kurulum oturumu
                  kapatılır. Yarım kalan kurulum, yeniden giriş yapılarak
                  sürdürülebilir veya sıfırlanabilir.
                </p>
              </div>
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-slate-200 text-center text-sm text-slate-600">
            Hesabınız yok mu?{" "}
            {loginRegisterLinkElement}
          </div>
        </div>
      </section>
    </main>
  )
}
