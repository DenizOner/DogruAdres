"use client"

import React, { useCallback, useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import LocalizedClientLink from "@/components/molecules/LocalizedLink/LocalizedLink"
import { getDictionary, normalizeLocale } from "@/lib/i18n/dictionary"
import { safeWorkspaceReturnTo } from "@/lib/auth/safe-workspace-return"

type LockStage = "loading" | "password" | "challenge"

interface LockUserBadge {
  display_name: string
  email: string
  mfa_required_on_unlock: boolean
}

function initialsFrom(name: string, email: string): string {
  const source = (name || email || "DA").trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

export function LockScreenClient() {
  const params = useParams<{ locale?: string }>()
  const dict = getDictionary(params?.locale)
  const loginPath = `/${normalizeLocale(params?.locale)}/login`
  const [stage, setStage] = useState<LockStage>("loading")
  const [user, setUser] = useState<LockUserBadge | null>(null)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [csrfToken, setCsrfToken] = useState("")
  const [mfaMethod, setMfaMethod] = useState<"totp" | "recovery_code">("totp")
  const [mfaCode, setMfaCode] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  const [statusMessage, setStatusMessage] = useState("")

  const returnTo = useMemo(() => {
    if (typeof window === "undefined") return "/personal"
    return safeWorkspaceReturnTo(new URLSearchParams(window.location.search).get("return_to"))
  }, [])

  // Revalidate at the single navigation boundary. The query parameter may
  // select a workspace document, never the destination origin or URL scheme.
  const returnToWorkspace = useCallback(() => {
    const target = new URL(returnTo, window.location.origin)
    if (target.origin === window.location.origin &&
        (target.protocol === "https:" || target.protocol === "http:")) {
      window.location.replace(target.href)
    } else {
      window.location.replace("/personal")
    }
  }, [returnTo])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await fetch("/personal/lock", { credentials: "same-origin" })
        if (!res.ok) {
          window.location.replace(loginPath)
          return
        }
        const data = (await res.json()) as LockUserBadge & { locked?: boolean }
        if (!active) return
        if (data.locked === false) {
          returnToWorkspace()
          return
        }
        setUser(data)
        setStage("password")
      } catch {
        if (!active) return
        setErrorMessage("Oturum durumu doğrulanamadı. Lütfen yeniden giriş yapın.")
        setStage("password")
      }
    })()
    return () => {
      active = false
    }
  }, [loginPath, returnToWorkspace])

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("Parola doğrulanıyor…")

    try {
      const response = await fetch("/personal/lock", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      })

      let payload: Record<string, unknown> | null = null
      try {
        payload = (await response.json()) as Record<string, unknown>
      } catch {
        payload = null
      }

      if (response.status === 200) {
        setStatusMessage("Oturum açıldı. Kaldığınız çalışma alanına dönülüyor…")
        returnToWorkspace()
        return
      }

      if (response.status === 202 && payload?.challenge_required === true) {
        const nextCsrf = typeof payload.csrf_token === "string" ? payload.csrf_token : ""
        setCsrfToken(nextCsrf)
        setPassword("")
        setStage("challenge")
        setStatusMessage("MFA doğrulama süresi dolduğu için iki faktörlü doğrulama kodu gerekiyor.")
        return
      }

      if (response.status === 401 && payload?.reauth_required === true) {
        window.location.replace(loginPath)
        return
      }
      if (response.status === 429) {
        setErrorMessage("Çok fazla deneme yapıldı. Lütfen bir süre sonra yeniden deneyin.")
      } else if (response.status === 401 || response.status === 403) {
        setErrorMessage("Parola doğrulanamadı. Bilgilerinizi kontrol edin.")
      } else {
        setErrorMessage("Kilit açma işlemi şu anda tamamlanamadı. Lütfen tekrar deneyin.")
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

      if (response.ok) {
        setStatusMessage("Doğrulama tamamlandı. Kaldığınız çalışma alanına dönülüyor…")
        returnToWorkspace()
        return
      }

      setErrorMessage("Doğrulama kodu geçersiz veya süresi dolmuş. Lütfen kontrol edin.")
      setStatusMessage("")
    } catch {
      setErrorMessage("Doğrulama isteği gönderilemedi. Bağlantınızı kontrol edin.")
      setStatusMessage("")
    } finally {
      setSubmitting(false)
    }
  }

  const handleLogout = async () => {
    if (submitting) return
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("Oturum kapatılıyor…")
    try {
      await fetch("/personal/lock", {
        method: "DELETE",
        credentials: "same-origin",
      })
    } catch {
      // Redirect to login even on network uncertainty.
    }
    window.location.replace(loginPath)
  }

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
              <span className="w-2 h-2 rounded-full bg-amber-400" aria-hidden="true" />
              <span>Kilitli Çalışma Alanı Oturumu</span>
            </div>
            <h1 className="text-3xl lg:text-4xl font-bold leading-tight tracking-tight text-white">
              Oturumunuz güvenlik için kilitlendi.
            </h1>
            <p className="mt-4 text-blue-100 text-sm lg:text-base leading-relaxed max-w-md">
              Çalışma alanınız bir süre işlem yapılmadığı için veya manuel kilitleme ile koruma altına alındı.
              Kaldığınız yerden devam etmek için parolanızı doğrulayın.
            </p>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-white/15 flex items-center justify-between text-xs text-blue-100/90">
          <span>DoğruAdres Kapalı AI4B Oturumu</span>
          <span>© 2026 DoğruAdres</span>
        </div>
      </aside>

      {/* Sağ Panel: Kilit Açma Formu */}
      <section className="lg:w-7/12 flex-1 bg-slate-50/60 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-8 sm:p-10">
          <div className="mb-6">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#0e66c2]">
              Oturum Kilidi
            </span>
            <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              {stage === "challenge" ? "İki Faktörlü Doğrulama" : "Kilidi Aç"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {stage === "challenge"
                ? "MFA süreniz dolduğu için kimlik doğrulama uygulamanızdaki 6 haneli kodu veya kurtarma kodunu girin."
                : "Kaldığınız sayfaya dönmek için parolanızı girin."}
            </p>
          </div>

          {user && (
            <div
              data-testid="lock-user-badge"
              className="mb-6 flex items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"
            >
              <div
                aria-hidden="true"
                className="w-10 h-10 rounded-full bg-[#0e66c2] text-white flex items-center justify-center text-sm font-bold shrink-0"
              >
                {initialsFrom(user.display_name, user.email)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {user.display_name || user.email}
                </p>
                <p className="text-xs text-slate-600 truncate">{user.email}</p>
              </div>
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-800 border border-amber-200 shrink-0">
                Kilitli
              </span>
            </div>
          )}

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

          {stage === "loading" && (
            <p className="text-sm text-slate-600 py-4">Oturum durumu kontrol ediliyor…</p>
          )}

          {stage === "password" && (
            <form onSubmit={handleUnlockSubmit} className="space-y-5" data-testid="lock-unlock-form">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="lock-password"
                    className="block text-sm font-medium text-slate-700"
                  >
                    {dict.lockPasswordLabel}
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
                    id="lock-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    autoFocus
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
                data-testid="lock-unlock-btn"
                className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
              >
                {submitting ? "Doğrulanıyor…" : dict.lockUnlockBtn}
              </button>
            </form>
          )}

          {stage === "challenge" && (
            <form onSubmit={handleChallengeSubmit} className="space-y-5" data-testid="lock-mfa-form">
              <div>
                <label
                  htmlFor="lock-mfa-method"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Doğrulama Yöntemi
                </label>
                <select
                  id="lock-mfa-method"
                  value={mfaMethod}
                  onChange={(e) => setMfaMethod(e.target.value as "totp" | "recovery_code")}
                  className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                >
                  <option value="totp">Doğrulama Uygulaması (6 Haneli Kod)</option>
                  <option value="recovery_code">Kurtarma Kodu</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="lock-mfa-code"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Doğrulama Kodu
                </label>
                <input
                  id="lock-mfa-code"
                  name="code"
                  type="text"
                  required
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={mfaMethod === "totp" ? "123456" : "Kurtarma kodunuz"}
                  className="w-full h-12 px-3.5 rounded-lg border border-slate-300 text-slate-900 text-sm bg-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 rounded-lg bg-[#0e66c2] hover:bg-[#0b57a4] disabled:opacity-60 text-white font-semibold text-sm transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] focus-visible:ring-offset-2"
              >
                {submitting ? "Doğrulanıyor…" : "Doğrula ve Devam Et"}
              </button>
            </form>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">{dict.lockLogoutPrompt}</span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={submitting}
              data-testid="lock-logout-btn"
              className="text-xs font-semibold text-slate-700 hover:text-red-700 underline underline-offset-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0e66c2] rounded-xs px-1"
            >
              {dict.lockLogoutBtn}
            </button>
          </div>
        </div>
      </section>
    </main>
  )
}
