/**
 * Paylaşılan DoğruAdres kurumsal e-posta düzeni ve yardımcı araçlar.
 * Tüm işlemsel e-posta şablonları bu modülden içe aktarılır.
 * Stitch tasarım referansı: kurumsal renk #0e66c2, koyu başlık #0f172a.
 */

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
}

export interface EmailLayout {
  subtitle: string
  body: string
}

/**
 * Kurumsal DoğruAdres e-posta kabuğu.
 * Tüm e-postalar aynı marka başlığı ve altbilgisini paylaşır.
 */
export function buildEmailHtml({ subtitle, body }: EmailLayout): string {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>DoğruAdres</title>
</head>
<body style="margin:0;padding:24px 0;background-color:#f8fafc;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e293b;">
  <div style="max-width:580px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 4px 6px -1px rgba(0,0,0,0.05);">

    <!-- Başlık -->
    <div style="background-color:#0f172a;padding:24px 32px;border-bottom:3px solid #0e66c2;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%">
        <tr>
          <td>
            <!-- Logo: SVG metin tabanlı (görsel istemci bağımsız) -->
            <span style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;">Doğru<span style="color:#0e66c2;">Adres</span></span>
          </td>
        </tr>
        <tr>
          <td style="padding-top:4px;">
            <span style="font-size:12px;color:#94a3b8;letter-spacing:0.3px;">${escapeHtml(subtitle)}</span>
          </td>
        </tr>
      </table>
    </div>

    <!-- İçerik -->
    <div style="padding:32px;">
      ${body}
    </div>

    <!-- Altbilgi -->
    <div style="background-color:#f8fafc;padding:20px 32px;border-top:1px solid #e2e8f0;text-align:center;">
      <p style="margin:0 0 4px;font-size:12px;color:#94a3b8;">DoğruAdres Pazaryeri Platformu</p>
      <p style="margin:0;font-size:12px;color:#94a3b8;">
        Destek: <a href="mailto:destek@dogruadres.net" style="color:#64748b;text-decoration:underline;">destek@dogruadres.net</a>
      </p>
    </div>

  </div>
</body>
</html>`
}

/** Birincil eylem butonu. */
export function primaryButton(href: string, label: string): string {
  return `<div style="text-align:center;margin:32px 0;">
    <a href="${escapeHtml(href)}"
       style="background-color:#0e66c2;color:#ffffff;font-weight:600;text-decoration:none;padding:14px 32px;border-radius:8px;font-size:15px;display:inline-block;min-height:48px;box-sizing:border-box;line-height:20px;">
      ${escapeHtml(label)}
    </a>
  </div>`
}

/** Mavi kenarlıklı güvenlik notu kutusu. */
export function securityNote(text: string): string {
  return `<div style="background-color:#f1f5f9;border-left:4px solid #0e66c2;padding:14px 18px;border-radius:6px;margin:24px 0;">
    <p style="margin:0;font-size:13px;line-height:1.5;color:#475569;">
      <strong>Güvenlik Notu:</strong> ${escapeHtml(text)}
    </p>
  </div>`
}

/** Kopyalanabilir bağlantı kutusu. */
export function linkBox(href: string): string {
  const safe = escapeHtml(href)
  return `<p style="margin:24px 0 8px;font-size:13px;color:#64748b;">
    Buton çalışmıyorsa aşağıdaki güvenli bağlantıyı tarayıcınızın adres çubuğuna kopyalayabilirsiniz:
  </p>
  <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px;font-size:12px;color:#0f172a;word-break:break-all;">
    <a href="${safe}" style="color:#0e66c2;text-decoration:underline;">${safe}</a>
  </div>`
}

/** Yeşil onay / kırmızı ret durumu etiketi. */
export function statusBadge(approved: boolean): string {
  if (approved) {
    return `<div style="display:inline-block;background-color:#dcfce7;color:#15803d;padding:6px 16px;border-radius:999px;font-size:13px;font-weight:600;margin-bottom:24px;">
      ✓ Onaylandı
    </div>`
  }
  return `<div style="display:inline-block;background-color:#fee2e2;color:#b91c1c;padding:6px 16px;border-radius:999px;font-size:13px;font-weight:600;margin-bottom:24px;">
    ✕ Reddedildi
  </div>`
}
