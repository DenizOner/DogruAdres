import { buildEmailHtml, primaryButton, securityNote, linkBox, escapeHtml } from "./email-layout"

/** Trusted process configuration only; no request Host/Origin or implicit local fallback. */
export function resolveVerificationOrigin(env: Record<string, string | undefined> = process.env): string {
  const value = env.STOREFRONT_URL || env.PUBLIC_ORIGIN || env.MEDUSA_STOREFRONT_URL
  try {
    if (!value) throw new Error()
    const url = new URL(value)
    // Reject canonicalized IPv4-mapped IPv6, including 127/8 loopback.
    if (url.hostname.startsWith("[::ffff:")) throw new Error()
    // WHATWG canonicalizes IP spellings; strip DNS trailing dots before
    // classifying the entire 127/8 range and localhost subdomains.
    const hostname = url.hostname.toLowerCase().replace(/\.+$/, "")
    const loopback = hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.startsWith("127.") || hostname === "[::1]"
    if (url.origin !== value || url.username || url.password ||
        (url.protocol !== "https:" && !(["development", "test"].includes(env.NODE_ENV || "") && url.protocol === "http:" && loopback)) ||
        (env.NODE_ENV === "production" && loopback)) throw new Error()
    return url.origin
  } catch {
    throw new Error("Verification storefront origin is missing or invalid")
  }
}

function formatExpiryNotice(expiresAt?: string | Date): { tr: string; durationLabel: string } {
  if (!expiresAt) {
    return {
      tr: "Bu doğrulama bağlantısı sınırlı bir süre için geçerlidir ve tek kullanımlıktır.",
      durationLabel: "sınırlı bir süre",
    }
  }

  const expDate = new Date(expiresAt)
  if (isNaN(expDate.getTime())) {
    return {
      tr: "Bu doğrulama bağlantısı sınırlı bir süre için geçerlidir ve tek kullanımlıktır.",
      durationLabel: "sınırlı bir süre",
    }
  }

  const now = new Date()
  const diffMs = expDate.getTime() - now.getTime()
  if (diffMs <= 0) {
    return {
      tr: "Bu doğrulama bağlantısının süresi dolmak üzeredir veya dolmuştur.",
      durationLabel: "süresi dolmuş",
    }
  }

  const diffHours = Math.round(diffMs / (1000 * 60 * 60))
  if (diffHours >= 1) {
    return {
      tr: `Bu doğrulama bağlantısı ${diffHours} saat süreyle geçerlidir ve tek kullanımlıktır.`,
      durationLabel: `${diffHours} saat`,
    }
  }

  const diffMinutes = Math.max(1, Math.round(diffMs / (1000 * 60)))
  return {
    tr: `Bu doğrulama bağlantısı ${diffMinutes} dakika süreyle geçerlidir ve tek kullanımlıktır.`,
    durationLabel: `${diffMinutes} dakika`,
  }
}

export function renderVerificationEmail(data: { entity_id: string; code?: string; expires_at?: string | Date }) {
  const storefrontUrl = resolveVerificationOrigin()
  if (typeof data.entity_id !== "string" || !data.entity_id || typeof data.code !== "string" || !data.code) {
    throw new Error("Verification notification data is invalid")
  }

  const verificationUrl = `${storefrontUrl}/auth/verify-email?token=${encodeURIComponent(data.code)}`
  const safeEntityId = escapeHtml(data.entity_id)
  const expiryInfo = formatExpiryNotice(data.expires_at)

  const subject = "DoğruAdres E-posta Doğrulama"
  const text = `Merhaba,\n\nDoğruAdres hesabınızı doğrulamak için lütfen aşağıdaki güvenli bağlantıyı tarayıcınızda açınız:\n${verificationUrl}\n\nGüvenlik Notu: ${expiryInfo.tr}\n\nEğer bu talebi siz yapmadıysanız, bu e-postayı güvenle yok sayabilirsiniz.\n\nDoğruAdres Platformu`

  const body = `
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">E-posta Adresinizi Doğrulayın</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      <strong>${safeEntityId}</strong> adresli hesabınızın e-posta doğrulama talebini aldık.
      Hesabınızı güvenle aktif etmek ve platform işlemlerine devam etmek için aşağıdaki butona tıklayınız:
    </p>

    ${primaryButton(verificationUrl, "E-posta Adresimi Doğrula")}

    ${securityNote(expiryInfo.tr)}

    ${linkBox(verificationUrl)}

    <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#64748b;">
      Eğer bu hesabı siz oluşturmadıysanız veya bu talebi siz yapmadıysanız, bu e-postayı güvenle yok sayabilirsiniz.
    </p>
  `

  const html = buildEmailHtml({
    subtitle: "Pazaryeri Güvenlik ve Kimlik Doğrulama",
    body,
  })

  return { subject, text, html }
}
