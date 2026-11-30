import { buildEmailHtml, primaryButton, securityNote, linkBox, escapeHtml } from "./email-layout"

/**
 * Kuruluş üyelik daveti e-postası.
 * Daha önce organization/invitations/route.ts içinde tanımlıydı;
 * bu modüle taşındı: test edilebilirlik ve bakım kolaylığı.
 * Davet bağlantısı 7 gün geçerli, tek kullanımlık.
 */
export function renderInvitationEmail(data: {
  inviteUrl: string
  recipientEmail: string
  organizationName?: string
}) {
  if (
    typeof data.inviteUrl !== "string" ||
    !data.inviteUrl.startsWith("https://") ||
    data.inviteUrl.length > 2048
  ) {
    throw new Error("Invitation email URL is invalid")
  }
  if (
    typeof data.recipientEmail !== "string" ||
    !data.recipientEmail.includes("@") ||
    data.recipientEmail.length > 320
  ) {
    throw new Error("Invitation email recipient is invalid")
  }

  const safeRecipient = escapeHtml(data.recipientEmail)
  const orgPart = data.organizationName
    ? ` "${escapeHtml(data.organizationName)}" kuruluşuna`
    : " bir DoğruAdres kuruluşuna"

  const subject = "DoğruAdres Kuruluş Üyelik Daveti"

  // Build plain-text org reference without HTML or regex tag stripping.
  // orgPart is already HTML-escaped for the HTML body; for plain text,
  // use the raw name directly (no HTML entities, no regex sanitization).
  const orgPlainText = data.organizationName
    ? ` "${data.organizationName}" kuruluşuna`
    : " bir DoğruAdres kuruluşuna"

  const text = [
    "Merhaba,",
    "",
    `DoğruAdres platformunda${orgPlainText} üyelik daveti aldınız.`,
    "Daveti onaylamak ve üyeliğinizi aktifleştirmek için lütfen aşağıdaki güvenli bağlantıyı tarayıcınızda açınız:",
    "",
    data.inviteUrl,
    "",
    "Güvenlik Notu: Bu davet bağlantısı 7 gün süreyle geçerlidir ve tek kullanımlıktır.",
    "Yalnızca bu e-posta adresine bağlı doğrulanmış DoğruAdres hesabıyla kabul edilebilir.",
    "",
    "Eğer bu daveti siz beklemiyorsanız, bu e-postayı güvenle yok sayabilirsiniz.",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const body = `
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">Kuruluş Üyelik Daveti</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      <strong>${safeRecipient}</strong> adresine${orgPart} üyelik daveti iletildi.
      Daveti incelemek ve üyeliğinizi onaylamak için aşağıdaki butonu kullanabilirsiniz:
    </p>

    ${primaryButton(data.inviteUrl, "Daveti Onayla ve Katıl")}

    ${securityNote("Bu davet bağlantısı 7 gün süreyle geçerlidir ve tek kullanımlıktır. Yalnızca bu e-posta adresine bağlı doğrulanmış DoğruAdres hesabıyla kabul edilebilir.")}

    ${linkBox(data.inviteUrl)}

    <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#64748b;">
      Eğer bu daveti siz beklemiyorsanız, bu e-postayı güvenle yok sayabilirsiniz.
    </p>
  `

  const html = buildEmailHtml({
    subtitle: "Kuruluş Yönetimi ve Üyelik Daveti",
    body,
  })

  return { subject, text, html }
}
