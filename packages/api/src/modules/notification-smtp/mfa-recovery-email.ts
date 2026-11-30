import { buildEmailHtml, escapeHtml } from "./email-layout"

/**
 * MFA kurtarma kodu teslimi e-postası.
 * İki adımlı doğrulama (MFA) sisteminde kurtarma kodlarını güvenle iletir.
 * Template key: "mfa-recovery-codes"
 *
 * GÜVENLİK: Kurtarma kodları tek kullanımlık ve saklama sorumluluğu kullanıcıya aittir.
 * Bu e-posta yalnızca kullanıcı bizzat talep ettiğinde gönderilir.
 */
export interface MfaRecoveryCodesData {
  /** Alıcı e-posta (hesap e-postası) */
  recipientEmail: string
  /**
   * Kurtarma kodları dizisi.
   * Her kod: 8–12 alfanumerik karakter (tire dahil).
   * En fazla 10 kod gösterilir.
   */
  recoveryCodes: string[]
}

const SAFE_CODE_RE = /^[A-Za-z0-9-]{6,16}$/

export function renderMfaRecoveryCodesEmail(data: MfaRecoveryCodesData) {
  if (
    typeof data.recipientEmail !== "string" ||
    !data.recipientEmail.includes("@") ||
    data.recipientEmail.length > 320
  ) {
    throw new Error("MFA recovery email recipient is invalid")
  }
  if (
    !Array.isArray(data.recoveryCodes) ||
    data.recoveryCodes.length < 1 ||
    data.recoveryCodes.length > 10 ||
    !data.recoveryCodes.every(
      (c) => typeof c === "string" && SAFE_CODE_RE.test(c)
    )
  ) {
    throw new Error("MFA recovery codes are invalid")
  }

  const safeEmail = escapeHtml(data.recipientEmail)
  const subject = "DoğruAdres İki Adımlı Doğrulama Kurtarma Kodları"

  const codeList = data.recoveryCodes
    .map((c, i) => `${i + 1}. ${c}`)
    .join("\n")

  const text = [
    "Merhaba,",
    "",
    `${data.recipientEmail} adresli DoğruAdres hesabınız için MFA kurtarma kodlarınız aşağıda listelenmiştir.`,
    "",
    "KURTARMA KODLARINIZ:",
    codeList,
    "",
    "ÖNEMLİ:",
    "- Her kod yalnızca bir kez kullanılabilir.",
    "- Bu kodları güvenli bir yerde saklayınız (parola yöneticisi önerilir).",
    "- Bu e-postayı başkasıyla paylaşmayınız.",
    "- Bu işlemi siz yapmadıysanız hemen destek@dogruadres.net ile iletişime geçiniz.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  // Kodları HTML satırlarına dönüştür
  const codeRows = data.recoveryCodes
    .map(
      (c, i) => `<tr>
        <td style="padding:8px 12px;font-size:13px;color:#64748b;width:24px;">${i + 1}.</td>
        <td style="padding:8px 12px;">
          <code style="font-family:'Courier New',Courier,monospace;font-size:16px;font-weight:700;letter-spacing:2px;color:#0f172a;">${escapeHtml(c)}</code>
        </td>
      </tr>`
    )
    .join("")

  const body = `
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">İki Adımlı Doğrulama Kurtarma Kodları</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      <strong>${safeEmail}</strong> adresli hesabınız için MFA kurtarma kodlarınız aşağıda listelenmiştir.
      Kimlik doğrulayıcı uygulamanıza erişemediğinizde bu kodları kullanabilirsiniz.
    </p>

    <!-- Kod tablosu -->
    <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px;margin:24px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
        ${codeRows}
      </table>
    </div>

    <!-- Uyarı kutusu -->
    <div style="background-color:#fffbeb;border-left:4px solid #f59e0b;padding:14px 18px;border-radius:6px;margin:24px 0;">
      <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#92400e;">⚠ Önemli Güvenlik Bilgisi</p>
      <ul style="margin:0;padding-left:20px;font-size:13px;line-height:1.8;color:#78350f;">
        <li>Her kod <strong>yalnızca bir kez</strong> kullanılabilir.</li>
        <li>Kodları güvenli bir yerde saklayınız (parola yöneticisi önerilir).</li>
        <li>Bu e-postayı <strong>başkasıyla paylaşmayınız</strong>.</li>
        <li>Bu işlemi siz yapmadıysanız hemen bizimle iletişime geçiniz.</li>
      </ul>
    </div>

    <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
      Şüpheli bir faaliyet tespit ederseniz <a href="mailto:destek@dogruadres.net" style="color:#0e66c2;text-decoration:underline;">destek@dogruadres.net</a> adresine ulaşınız.
    </p>
  `

  const html = buildEmailHtml({
    subtitle: "İki Adımlı Doğrulama Güvenliği",
    body,
  })

  return { subject, text, html }
}
