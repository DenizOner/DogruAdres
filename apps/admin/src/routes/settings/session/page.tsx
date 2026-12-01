import React, { useCallback, useEffect, useRef, useState } from "react"
import { Button, Container, Heading, Input, Label, Text } from "@medusajs/ui"

export const config = {
  public: true,
  label: "Oturum & Kilit Ekranı",
  group: "settings",
  rank: 12,
}

interface SessionPolicyState {
  version: number
  idle_timeout_seconds: number
  absolute_lifetime_seconds: number
  recent_auth_seconds: number
}

export default function PlatformSessionPolicyPage() {
  const [policy, setPolicy] = useState<SessionPolicyState | null>(null)
  const [minutes, setMinutes] = useState("30")
  const [csrfToken, setCsrfToken] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [denied, setDenied] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const sequence = useRef(0)

  const refresh = useCallback(async () => {
    const seq = ++sequence.current
    setLoading(true)
    setDenied(false)
    setError("")
    try {
      const sessionRes = await fetch("/personal/session", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      })
      if (!sessionRes.ok) {
        if (seq === sequence.current) setDenied(sessionRes.status === 401 || sessionRes.status === 403)
        throw new Error("Oturum doğrulanamadı.")
      }
      const sessionBody = (await sessionRes.json()) as { csrf_token?: unknown }
      const csrf = typeof sessionBody.csrf_token === "string" ? sessionBody.csrf_token : ""
      if (!/^[A-Za-z0-9_-]{43}$/.test(csrf)) {
        throw new Error("Geçerli CSRF belirteci alınamadı.")
      }

      const res = await fetch("/platform/session-policy", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) {
        if (seq === sequence.current) setDenied(res.status === 401 || res.status === 403)
        throw new Error("Oturum politikası okunamadı.")
      }
      const data = (await res.json()) as SessionPolicyState
      if (seq !== sequence.current) return
      setPolicy(data)
      setMinutes(String(Math.round(data.idle_timeout_seconds / 60)))
      setCsrfToken(csrf)
    } catch (e) {
      if (seq !== sequence.current) return
      setPolicy(null)
      setError(e instanceof Error ? e.message : "Politika yüklenemedi.")
    } finally {
      if (seq === sequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!policy || saving) return
    const parsedMinutes = Number(minutes)
    if (!Number.isInteger(parsedMinutes) || parsedMinutes < 5 || parsedMinutes > 60) {
      setError("Bekleme süresi 5 ile 60 dakika arasında tam sayı olmalıdır.")
      return
    }
    setSaving(true)
    setMessage("")
    setError("")
    try {
      const res = await fetch("/platform/session-policy", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrfToken,
        },
        body: JSON.stringify({
          idle_timeout_seconds: parsedMinutes * 60,
          expected_version: policy.version,
        }),
      })
      const payload = (await res.json().catch(() => null)) as
        | (SessionPolicyState & { status?: string; message?: string })
        | null
      if (!res.ok) {
        if (res.status === 409) {
          setError("Politika başka bir yönetici tarafından güncellenmiş; sayfa yenileniyor.")
          await refresh()
          return
        }
        throw new Error(payload?.message || "Ayar kaydedilemedi.")
      }
      if (payload) {
        setPolicy(payload)
        setMinutes(String(Math.round(payload.idle_timeout_seconds / 60)))
      }
      setMessage(`Kilit ekranına geçiş süresi ${parsedMinutes} dakika olarak kaydedildi.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Kaydetme sırasında hata oluştu.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Container className="p-6 max-w-2xl space-y-6">
      <div>
        <Heading level="h1">Oturum ve Kilit Ekranı Politikası</Heading>
        <Text className="text-ui-fg-subtle mt-1">
          Kişisel (/personal) ve şirket çalışma alanlarında kullanıcı işlem yapmadan beklediğinde
          oturumun otomatik olarak kilit ekranına (/lock-screen) geçme süresini yönetin.
        </Text>
      </div>

      {loading && <Text>Yükleniyor…</Text>}

      {denied && !loading && (
        <div className="rounded-lg border border-ui-border-error bg-ui-bg-subtle p-4">
          <Text className="text-ui-fg-error font-medium">
            Bu ayarı görüntülemek veya değiştirmek için platform güvenlik yetkisi (security.mfa.manage)
            ve güncel güçlü doğrulama gerekir.
          </Text>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-ui-border-error p-3">
          <Text className="text-ui-fg-error">{error}</Text>
        </div>
      )}

      {message && (
        <div role="status" className="rounded-lg border border-ui-border-base bg-ui-bg-subtle p-3">
          <Text className="text-ui-fg-base font-medium">{message}</Text>
        </div>
      )}

      {policy && !denied && (
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <Label htmlFor="idle-timeout-minutes">Bekleme süresi (dakika, 5–60)</Label>
            <Input
              id="idle-timeout-minutes"
              type="number"
              min={5}
              max={60}
              step={1}
              required
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
            <Text size="small" className="text-ui-fg-subtle mt-1">
              Mevcut sürüm: v{policy.version} · Maksimum oturum (MFA) ömrü:{" "}
              {Math.round(policy.absolute_lifetime_seconds / 3600)} saat
            </Text>
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" isLoading={saving}>
              Kilit Süresini Kaydet
            </Button>
            <Button type="button" variant="secondary" onClick={() => void refresh()}>
              Yenile
            </Button>
          </div>
        </form>
      )}
    </Container>
  )
}
