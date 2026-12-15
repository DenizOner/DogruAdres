import { buildEmailHtml, primaryButton, securityNote, escapeHtml } from "./email-layout"
import { resolveVerificationOrigin } from "./verification-email"

/**
 * DR-05 (#780): two-step email-change templates.
 * - `email-change-verify`: sent to the NEW address; carries the
 *   single-use token link (24h). The token exists only here and in the
 *   pending row's hash — never in audit payloads.
 * - `email-changed-notice`: sent to the OLD address after a verified
 *   change; no token, no new-address disclosure beyond the action itself.
 */
export function renderEmailChangeVerifyEmail(data: { token?: unknown }) {
  if (
    typeof data?.token !== "string" ||
    data.token.length < 16 ||
    data.token.length > 512 ||
    !/^[A-Za-z0-9_-]+$/.test(data.token)
  ) {
    throw new Error("Email change verification token is invalid")
  }

  const url = new URL("/personal/email-change/verify", resolveVerificationOrigin())
  url.searchParams.set("token", data.token)
  const verifyUrl = url.toString()
  const safeUrl = escapeHtml(verifyUrl)

  const subject = "DoğruAdres E-posta Değişiklik Doğrulaması"

  const text = [
    "Merhaba,",
    "",
    "Hesabınız için yeni bir e-posta adresi doğrulaması istendi.",
    "Değişikliği tamamlamak için aşağıdaki güvenli bağlantıyı açın:",
    "",
    verifyUrl,
    "",
    "Bu bağlantı 24 saat geçerlidir ve tek kullanımlıktır.",
    "Bu isteği siz yapmadıysanız bu e-postayı güvenle yok sayabilirsiniz.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const body = `
<h2>E-posta Değişikliğini Doğrula</h2>
<p>Hesabınız için yeni bir e-posta adresi doğrulaması istendi. Değişikliği tamamlamak için aşağıdaki bağlantıyı açın:</p>
<div style="margin:20px 0">${primaryButton(verifyUrl, "E-posta Değişikliğini Onayla")}</div>
<p style="word-break:break-all"><a href="${safeUrl}">${safeUrl}</a></p>
${securityNote("Bu bağlantı 24 saat geçerlidir ve tek kullanımlıktır. Bu isteği siz yapmadıysanız e-postayı güvenle yok sayabilirsiniz.")}`

  return { subject, text, html: buildEmailHtml({ subtitle: "Güvenlik ve Kimlik Doğrulama", body }) }
}

export function renderEmailChangedNoticeEmail() {
  const subject = "DoğruAdres Hesabınızda E-posta Değişikliği Yapıldı"

  const text = [
    "Merhaba,",
    "",
    "Hesabınızın e-posta adresi az önce değiştirildi.",
    "Bu değişikliği siz yapmadıysanız hesabınızın güvenliğini derhal gözden geçirin ve platform destek ekibiyle iletişime geçin.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const body = `
<h2>E-posta Değişikliği Bildirimi</h2>
<p>Hesabınızın e-posta adresi az önce değiştirildi.</p>
<p>Bu değişikliği siz yapmadıysanız hesabınızın güvenliğini derhal gözden geçirin ve platform destek ekibiyle iletişime geçin.</p>
${securityNote("Bu bir güvenlik bildirimidir; işlem doğrulama bağlantısı içermez.")}`

  return { subject, text, html: buildEmailHtml({ subtitle: "Güvenlik ve Kimlik Doğrulama", body }) }
}

export function renderExceptionalRecoveryConsumedEmail() {
  const subject = "DoğruAdres Hesabınızda İstisnai Kurtarma Tamamlandı"

  const text = [
    "Merhaba,",
    "",
    "Hesabınızda denetimli istisnai kurtarma süreci tamamlandı ve parolanızı yenileme adımına geçebilirsiniz.",
    "Bu işlemi siz başlatmadıysanız hesabınızın güvenliğini derhal gözden geçirin ve platform destek ekibiyle iletişime geçin.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const body = `
<h2>İstisnai Kurtarma Tamamlandı</h2>
<p>Hesabınızda denetimli istisnai kurtarma süreci tamamlandı. Parolanızı yenilemek için hesabınıza giriş yapın.</p>
<p>Bu işlemi siz başlatmadıysanız hesabınızın güvenliğini derhal gözden geçirin ve platform destek ekibiyle iletişime geçin.</p>
${securityNote("Bu bir güvenlik bildirimidir; doğrulama bağlantısı veya parola içermez.")}`

  return { subject, text, html: buildEmailHtml({ subtitle: "Güvenlik ve Kimlik Doğrulama", body }) }
}
