import { buildEmailHtml, primaryButton, statusBadge, escapeHtml } from "./email-layout"

/**
 * Şirket (mağaza) başvurusu onay/red bildirimi.
 * Platform operatörü tarafından tetiklenir.
 * Template key: "store-application-decision"
 */
export interface StoreApplicationDecisionData {
  /** Başvuran kuruluşun adı */
  organizationName: string
  /** Başvuran e-posta (alıcı) */
  recipientEmail: string
  /** true = onaylandı, false = reddedildi */
  approved: boolean
  /** Reddetme sebebi (yalnızca approved === false durumunda gösterilir) */
  rejectionReason?: string
  /** Mağaza paneli URL'si (yalnızca approved === true) */
  storeDashboardUrl?: string
}

export function renderStoreApplicationDecisionEmail(data: StoreApplicationDecisionData) {
  if (
    typeof data.organizationName !== "string" ||
    data.organizationName.length < 1 ||
    data.organizationName.length > 500
  ) {
    throw new Error("Store application email organizationName is invalid")
  }
  if (
    typeof data.recipientEmail !== "string" ||
    !data.recipientEmail.includes("@") ||
    data.recipientEmail.length > 320
  ) {
    throw new Error("Store application email recipient is invalid")
  }
  if (data.approved && data.storeDashboardUrl) {
    if (
      !data.storeDashboardUrl.startsWith("https://") ||
      data.storeDashboardUrl.length > 2048
    ) {
      throw new Error("Store application email storeDashboardUrl is invalid")
    }
  }

  const orgName = escapeHtml(data.organizationName)
  const subject = data.approved
    ? `DoğruAdres Mağaza Başvurusu Onaylandı — ${data.organizationName}`
    : `DoğruAdres Mağaza Başvurusu Değerlendirme Sonucu — ${data.organizationName}`

  const approvedText = [
    "Merhaba,",
    "",
    `"${data.organizationName}" kuruluşunun DoğruAdres mağaza başvurusu değerlendirildi.`,
    "",
    "SONUÇ: ONAYLANDI",
    "",
    "Tebrikler! Mağazanız DoğruAdres platformunda satış yapmaya yetkili hale geldi.",
    ...(data.storeDashboardUrl
      ? ["", "Mağaza panelinize erişmek için:", data.storeDashboardUrl]
      : []),
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const rejectedText = [
    "Merhaba,",
    "",
    `"${data.organizationName}" kuruluşunun DoğruAdres mağaza başvurusu değerlendirildi.`,
    "",
    "SONUÇ: REDDEDİLDİ",
    ...(data.rejectionReason ? ["", `Sebep: ${data.rejectionReason}`] : []),
    "",
    "Başvurunuzda eksik veya uyumsuz belgeler bulunabilir.",
    "Lütfen bilgilerinizi güncelleyerek yeni bir başvuru yapınız.",
    "",
    "Destek: destek@dogruadres.net",
    "",
    "DoğruAdres Platformu",
  ].join("\n")

  const text = data.approved ? approvedText : rejectedText

  const approvedBody = `
    <div style="text-align:center;">
      ${statusBadge(true)}
    </div>
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">Mağaza Başvurusu Onaylandı</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      Tebrikler! <strong>${orgName}</strong> kuruluşunun DoğruAdres mağaza başvurusu
      <strong style="color:#15803d;">onaylandı</strong>.
      Artık DoğruAdres platformunda satış yapmaya yetkilisiniz.
    </p>
    ${
      data.storeDashboardUrl
        ? primaryButton(data.storeDashboardUrl, "Mağaza Paneline Git")
        : ""
    }
    <div style="background-color:#f0fdf4;border-left:4px solid #22c55e;padding:14px 18px;border-radius:6px;margin:24px 0;">
      <p style="margin:0;font-size:13px;line-height:1.5;color:#166534;">
        <strong>Sıradaki adım:</strong> Mağaza panelinden ürün ve hizmetlerinizi ekleyerek satışa başlayabilirsiniz.
      </p>
    </div>
    <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#64748b;">
      Herhangi bir sorunuz için <a href="mailto:destek@dogruadres.net" style="color:#0e66c2;text-decoration:underline;">destek@dogruadres.net</a> adresine ulaşabilirsiniz.
    </p>
  `

  const safeReason = data.rejectionReason
    ? escapeHtml(data.rejectionReason)
    : null

  const rejectedBody = `
    <div style="text-align:center;">
      ${statusBadge(false)}
    </div>
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:18px;font-weight:600;">Mağaza Başvurusu Değerlendirme Sonucu</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">
      Merhaba,<br><br>
      <strong>${orgName}</strong> kuruluşunun DoğruAdres mağaza başvurusu değerlendirildi.
      Üzgünüz; başvurunuz şu aşamada <strong style="color:#b91c1c;">onaylanamamıştır</strong>.
    </p>
    ${
      safeReason
        ? `<div style="background-color:#fef2f2;border-left:4px solid #ef4444;padding:14px 18px;border-radius:6px;margin:24px 0;">
            <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#b91c1c;">Değerlendirme Notu:</p>
            <p style="margin:0;font-size:13px;line-height:1.5;color:#7f1d1d;">${safeReason}</p>
          </div>`
        : ""
    }
    <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px 20px;margin:24px 0;">
      <p style="margin:0 0 8px;font-size:14px;font-weight:600;color:#0f172a;">Ne yapabilirsiniz?</p>
      <ul style="margin:0;padding-left:20px;font-size:13px;line-height:1.8;color:#334155;">
        <li>Eksik belgelerinizi tamamlayınız</li>
        <li>Bilgilerinizi güncelleyerek yeni bir başvuru yapınız</li>
        <li>Destek ekibimize sorunuzu iletiniz</li>
      </ul>
    </div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
      Yardım için <a href="mailto:destek@dogruadres.net" style="color:#0e66c2;text-decoration:underline;">destek@dogruadres.net</a> adresine ulaşabilirsiniz.
    </p>
  `

  const html = buildEmailHtml({
    subtitle: "Mağaza Başvurusu Değerlendirme Bildirimi",
    body: data.approved ? approvedBody : rejectedBody,
  })

  return { subject, text, html }
}
