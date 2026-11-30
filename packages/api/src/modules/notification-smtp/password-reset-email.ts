import { buildEmailHtml, primaryButton, securityNote, linkBox, escapeHtml } from "./email-layout"
import { resolveVerificationOrigin } from "./verification-email"

/**
 * Kurumsal şablona güncellendi: DoğruAdres renk sistemi ve tam Türkçe içerik.
 * Alıcı: müşteri (customer actor_type).
 * Token: Medusa native JWT (base64url), 15 dakika geçerli.
 */
export function renderCustomerPasswordResetEmail(data: { token?: unknown }) {
  if (
    typeof data?.token !== "string" ||
    data.token.length < 16 ||
    data.token.length > 4096 ||
    !/^[A-Za-z0-9._-]+$/.test(data.token)
  ) {
    throw new Error("Password reset notification token is invalid")
  }

  const url = new URL("/reset-password", resolveVerificationOrigin())
  url.searchParams.set("token", data.token)
  const resetUrl = url.toString()
  const safeUrl = escapeHtml(resetUrl)

  const subject = "DoğruAdres Parola Sıfırlama"

  const text = [
    "Merhaba,",
    "",
    "DoğruAdres hesabınız için parola sıfırlama isteği alındı.",
    "Yeni parolanızı belirlemek için aşağıdaki güvenli bağlantıyı açın:",
    "",
    resetUrl,
    "",
    "Bu bağlantı 15 dakika geçerlidir ve tek kullanımlıktır.",
    "Bu isteği siz yapmadıysanız bu e-postayı güvenle yok sayabilirsiniz.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const body = `
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">Parola Sıfırlama İsteği</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      DoğruAdres hesabınız için <strong>parola sıfırlama</strong> isteği alındı.
      Yeni parolanızı belirlemek için aşağıdaki butona tıklayınız:
    </p>

    ${primaryButton(resetUrl, "Yeni Parolam Belirle")}

    ${securityNote("Bu bağlantı 15 dakika süreyle geçerlidir ve tek kullanımlıktır.")}

    ${linkBox(resetUrl)}

    <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#64748b;">
      Bu isteği siz yapmadıysanız parolanız değişmeyecektir; bu e-postayı güvenle yok sayabilirsiniz.
    </p>
  `

  const html = buildEmailHtml({
    subtitle: "Güvenlik ve Kimlik Doğrulama",
    body,
  })

  return { subject, text, html }
}
