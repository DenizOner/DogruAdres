// Kişisel konsol HTML parçası: profile-security.ts (DoğruAdres kurumsal tasarım)
export const htmlProfileSecurity: string = `  <section id="workspace" hidden>
    <p id="person" style="grid-column:1/-1;margin:0;font-size:.9375rem;font-weight:600;color:var(--da-ink)"></p>
    <nav id="personal-entry" aria-label="Kişisel çalışma alanı başlangıç" style="grid-column:1/-1;padding:1.25rem 1.375rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface);box-shadow:0 1px 4px rgba(26,37,53,.04)">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem;padding-bottom:.875rem;margin-bottom:.875rem;border-bottom:1px solid var(--da-line-light)">
        <div>
          <h2 style="margin:0;font-size:1.125rem;font-weight:700;color:var(--da-ink)">Kişisel çalışma alanım</h2>
          <p style="margin:.25rem 0 0;font-size:.875rem;color:var(--da-ink-muted);line-height:1.6">Şirket üyeliğiniz olmasa da şirket başvurusuna başlayabilirsiniz. Mevcut şirketlere erişim her işlemde sunucuda yeniden doğrulanır.</p>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:.625rem">
        <a href="#organizations-title" style="display:inline-flex;align-items:center;gap:.375rem;padding:.5rem 1rem;background:var(--da-blue-pale);color:var(--da-blue-dark);border:1.5px solid var(--da-blue-muted);border-radius:.5rem;font-size:.875rem;font-weight:600;text-decoration:none">Şirket çalışma alanlarına erişim</a>
        <a href="#organization-draft-title" style="display:inline-flex;align-items:center;gap:.375rem;padding:.5rem 1rem;background:var(--da-blue-pale);color:var(--da-blue-dark);border:1.5px solid var(--da-blue-muted);border-radius:.5rem;font-size:.875rem;font-weight:600;text-decoration:none">Yeni Şirket Oluştur</a>
        <a href="#bindings" style="display:inline-flex;align-items:center;gap:.375rem;padding:.5rem 1rem;background:var(--da-blue-pale);color:var(--da-blue-dark);border:1.5px solid var(--da-blue-muted);border-radius:.5rem;font-size:.875rem;font-weight:600;text-decoration:none">Bağlı Hesaplarım</a>
        <a href="#personal-appearance-panel" style="display:inline-flex;align-items:center;gap:.375rem;padding:.5rem 1rem;background:var(--da-blue-pale);color:var(--da-blue-dark);border:1.5px solid var(--da-blue-muted);border-radius:.5rem;font-size:.875rem;font-weight:600;text-decoration:none">Görünüm ve Dil Tercihleri</a>
        <a id="job-candidate-entry" href="#job-candidate-title" style="display:inline-flex;align-items:center;gap:.375rem;padding:.5rem 1rem;background:var(--da-blue-pale);color:var(--da-blue-dark);border:1.5px solid var(--da-blue-muted);border-radius:.5rem;font-size:.875rem;font-weight:600;text-decoration:none">İş İlanları Panosu</a>
      </div>
    </nav>
    <form id="person-mobile-form" hidden style="grid-column:1/-1;padding:1.25rem 1.375rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h2 style="margin:0 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Kişisel cep telefonu</h2>
      <label>Cep telefonu <span style="font-weight:400;color:var(--da-ink-muted)">(başında + olabilir; rakamlardan oluşur)</span>
        <input name="mobile_phone" type="tel" autocomplete="tel" inputmode="tel" pattern="[+]?[0-9]{6,20}" minlength="6" maxlength="21" required placeholder="+905xxxxxxxxx">
      </label>
      <p style="margin:-.25rem 0 0;font-size:.8125rem;color:var(--da-ink-muted)">Bu numara kişisel hesabınıza aittir; henüz telefon doğrulaması yapılmıyor ve şirket sabit hattı değildir.</p>
      <button type="submit">Cep telefonumu kaydet</button>
      <p id="person-mobile-status" role="status" aria-live="polite" style="margin-top:.25rem;font-size:.8125rem;min-height:1.25rem"></p>
    </form>
    <section id="notification-preferences-section" aria-labelledby="notif-pref-heading" hidden tabindex="-1" style="grid-column:1/-1;padding:1.25rem 1.375rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h2 id="notif-pref-heading" style="margin:0 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Bildirim Ayarları</h2>
      <p id="notif-pref-summary" style="margin:0 0 .75rem;font-size:.875rem;color:var(--da-ink-muted)">Kritik güvenlik ve Owner/kapatma bildirimleri kilitlidir ve kapatılamaz. Mobil bildirim kanalı desteklenmediği için kapalıdır.</p>
      <details id="notif-pref-advanced">
        <summary style="font-size:.875rem;font-weight:600;color:var(--da-blue);padding:.375rem .5rem;border-radius:.375rem;cursor:pointer">Gelişmiş Ayarlar (Olay ve Kanal Tablosu)</summary>
        <div style="overflow-x:auto;margin-top:.75rem">
          <table id="notif-pref-table" style="width:100%;border-collapse:collapse;font-size:.8125rem">
            <thead><tr style="border-bottom:2px solid var(--da-line-light)"><th style="text-align:left;padding:.5rem .75rem;color:var(--da-ink-muted);font-weight:600">Olay Kategorisi</th><th style="padding:.5rem .75rem;color:var(--da-ink-muted);font-weight:600">Platform içi</th><th style="padding:.5rem .75rem;color:var(--da-ink-muted);font-weight:600">E-posta</th><th style="padding:.5rem .75rem;color:var(--da-ink-muted);font-weight:600">Mobil</th></tr></thead>
            <tbody id="notif-pref-rows"></tbody>
          </table>
        </div>
      </details>
      <div style="display:flex;gap:.625rem;flex-wrap:wrap;margin-top:.875rem">
        <button id="notif-pref-save" type="button">Tercihleri kaydet</button>
        <button id="notif-pref-reset" type="button">Varsayılanlara döndür</button>
      </div>
      <p id="notif-pref-status" role="status" aria-live="polite" style="margin-top:.5rem;font-size:.8125rem;min-height:1.25rem"></p>
    </section>
    <section id="verification-status" aria-labelledby="verification-status-title" style="grid-column:1/-1">
      <h2 id="verification-status-title" style="margin:0 0 .625rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Doğrulama durumları</h2>
      <p id="verification-email" role="status" aria-live="polite" style="margin:0 0 .375rem;font-size:.875rem"></p>
      <p style="margin:0 0 .25rem;font-size:.8125rem;color:var(--da-ink-muted)">Gerçek kişi kimliği: Bu çalışma alanında doğrulama durumu sunulmuyor.</p>
      <p style="margin:0 0 .25rem;font-size:.8125rem;color:var(--da-ink-muted)">Tüzel kuruluş: Bu çalışma alanında hukuki doğrulama durumu sunulmuyor.</p>
      <p style="margin:0 0 .25rem;font-size:.8125rem;color:var(--da-ink-muted)">Mağaza onayı: Doğrulanmış kuruluş–mağaza bağlantısı olmadan onay durumu gösterilmiyor.</p>
      <p style="margin:.25rem 0 0;font-size:.75rem;color:var(--da-ink-soft);padding:.5rem .75rem;background:var(--da-surface-raised);border-radius:.375rem;border:1px solid var(--da-line-light)">Bu bilgiler kimlik, tüzel kuruluş veya satın alma yetkisi sağlamaz.</p>
    </section>
    <h2 style="grid-column:1/-1;margin:1rem 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Güvenlik ve MFA ayarları</h2>
    <p id="mfa-info" role="status" aria-live="polite" style="grid-column:1/-1;margin:0 0 .5rem;font-size:.875rem;color:var(--da-ink-muted)">MFA ayarları henüz etkin değil.</p>
    <button id="mfa-enroll-launch" hidden type="button">TOTP doğrulama uygulamasını kur</button>
    <form id="mfa-person" hidden>
      <label style="display:flex;align-items:center;gap:.625rem;font-weight:600;font-size:.875rem">Kişisel MFA tercihim
        <input name="user_enabled" type="checkbox" role="switch" value="true" aria-describedby="mfa-override" style="width:auto;min-height:auto">Açık
      </label>
      <p id="mfa-override" style="margin:0;font-size:.8125rem;color:var(--da-ink-muted)"></p>
      <p style="margin:0;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Yalnız platformun "Seçime bağlı" modunda değiştirilebilir. Tercih, TOTP faktörünü tek başına kurmaz veya devre dışı bırakmaz.</p>
      <button type="submit">Tercihimi kaydet</button>
    </form>
    <section id="personal-badges-panel" style="grid-column:1/-1;margin-top:.75rem;padding:1rem 1.25rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h3 style="margin:0 0 .375rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Kişisel Doğrulama ve Rozet Durumu</h3>
      <p id="personal-badge-email" style="margin:.2rem 0;font-size:.8125rem;color:var(--da-ink-muted)">E-posta doğrulama durumu yükleniyor…</p>
      <p id="personal-badge-mfa" style="margin:.2rem 0;font-size:.8125rem;color:var(--da-ink-muted)">MFA durumu yükleniyor…</p>
      <p id="personal-badge-phone" style="margin:.2rem 0;font-size:.8125rem;color:var(--da-ink-muted)">Cep telefonu durumu yükleniyor…</p>
    </section>
    <form id="personal-appearance-panel" tabindex="-1" style="grid-column:1/-1;margin-top:.75rem;padding:1rem 1.25rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h3 style="margin:0 0 .375rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Kişisel Görünüm, Dil ve Gösterim Tercihleri</h3>
      <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Tema tercihi çalışma alanının renklerini değiştirir. Dil, gösterim para birimi ve gezinme ülkesi şimdilik yalnızca kişisel tercih olarak saklanır; konsol metinleri Türkçe kalır ve fiyat/ülke gezinimi davranışını değiştirmez. Bu tercihler mağaza fiyatlarını veya şirket yetkilerini değiştirmez.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.75rem">
        <label>Arayüz Dili<select name="ui_locale"><option value="tr">Türkçe (TR)</option><option value="en">English (EN)</option><option value="ar">العربية (AR - RTL)</option></select></label>
        <label>Gösterim Para Birimi<select name="display_currency"><option value="TRY">TRY (₺)</option><option value="USD">USD (\$)</option><option value="EUR">EUR (€)</option></select></label>
        <label>Gezinme Ülkesi<select name="navigation_country"><option value="TR">Türkiye</option></select></label>
        <label>Tema Modu<select name="theme_mode"><option value="system">Sistem (OS)</option><option value="light">Açık</option><option value="dark">Koyu</option></select></label>
      </div>
      <p id="personal-appearance-status" role="status" aria-live="polite" style="margin:.5rem 0;font-size:.8125rem;color:var(--da-ink-muted)"></p>
      <button type="submit">Görünüm tercihlerini kaydet</button>
    </form>
    <section id="mfa-management" hidden style="grid-column:1/-1">
      <h3 style="margin:0 0 .625rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Doğrulanmış faktör ve kurtarma</h3>
      <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Bu işlemler güncel MFA doğrulaması gerektirir. Belirsiz sonuçta yeniden göndermeyin.</p>
      <button id="mfa-recovery" type="button">Yeni kurtarma kodları oluştur</button>
      <section id="mfa-codes" hidden style="margin-top:.75rem;padding:1rem;background:var(--da-surface-raised);border:1px solid var(--da-line-light);border-radius:.625rem">
        <p style="margin:0 0 .5rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Kodlar yalnız bu yanıtta verilir; yenileri önceki kodları geçersiz kılar. Güvenli bir yerde saklayın.</p>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <button id="mfa-codes-reveal" type="button">Kodları göster</button>
          <button id="mfa-codes-clear" type="button">Bu ekrandan gizle ve sil</button>
        </div>
        <pre id="mfa-codes-value" hidden style="margin-top:.75rem"></pre>
      </section>
      <form id="mfa-disable" style="margin-top:.875rem;padding-top:.875rem;border-top:1px solid var(--da-line-light)">
        <p style="margin:0 0 .625rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Platform zorunlu değilse doğrulanmış native kaldırma yapılır ve tüm oturumlar kapanır. Seçime bağlı modda kişisel tercih Kapalı olur; Devre dışı modda saklı tercih korunur.</p>
        <label>Doğrulama yöntemi<select name="method"><option value="totp">TOTP</option><option value="recovery_code">Kurtarma kodu</option></select></label>
        <label>Güncel doğrulama kodu<input name="code" type="password" autocomplete="one-time-code" required maxlength="128"></label>
        <button type="submit">Faktörü doğrulayarak kaldır</button>
      </form>
    </section>
    <section id="account-deletion-panel" style="grid-column:1/-1;margin-top:1rem;padding:1rem 1.25rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h3 style="margin:0 0 .375rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Hesabımı Kalıcı Olarak Sil</h3>
      <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Silme talebi personel incelemesine gönderilir. Saklama sınıfı (üyelik, sipariş, başvuru vb.) bulunan hesaplarda talep anonimleştirme yerine <strong>engellendi</strong> olarak kalır. Anonimleştirme tamamlanırsa oturumunuz ve kimlik bağlantılarınız kapatılır.</p>
      <ol id="account-deletion-list" style="margin:0 0 .75rem;padding-inline-start:1.25rem"></ol>
      <p id="account-deletion-status" role="status" aria-live="polite" style="margin:.25rem 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);min-height:1.25rem"></p>
      <form id="account-deletion-request-form">
        <label>Silme nedeni (isteğe bağlı)<input name="reason" maxlength="500" autocomplete="off"></label>
        <button type="submit">Silme talebi oluştur</button>
      </form>
    </section>
`;

export const htmlPlatformSecurity: string = `    <form id="mfa-platform" hidden>
      <fieldset role="radiogroup">
        <legend>Platform için MFA</legend>
        <label><input type="radio" name="platform_mode" value="required" required>Herkes için zorunlu</label>
        <label><input type="radio" name="platform_mode" value="optional">Seçime bağlı</label>
        <label><input type="radio" name="platform_mode" value="disabled">Devre dışı</label>
      </fieldset>
      <p style="margin:0;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Bu işlem yalnız özel platform güvenlik yetkisi ve güncel güçlü doğrulamayla yapılır. Mevcut faktörleri kapatmak ayrıca güvenli geçiş gerektirir.</p>
      <button type="submit">Platform politikasını kaydet</button>
    </form>
    <section id="smtp-platform" hidden style="grid-column:1/-1;padding:1.25rem 1.375rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
      <h2 style="margin:0 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Platform SMTP ve Bildirim Ayarları</h2>
      <p id="smtp-status" role="status" aria-live="polite" style="margin:.25rem 0 1rem;font-size:.875rem;color:var(--da-ink-muted)">SMTP yapılandırması yükleniyor...</p>
      <form id="smtp-form" style="margin-bottom:1.25rem">
        <label>SMTP Servis Durumu<input name="enabled" type="checkbox" role="switch" value="true" style="width:auto;min-height:auto">Etkin</label>
        <label>Sunucu Adresi (Host)<input name="host" required maxlength="255" placeholder="smtp.example.com"></label>
        <label>Port<input name="port" type="number" required min="1" max="65535" value="465"></label>
        <label>Güvenlik Protokolü<select name="security">
          <option value="ssl">SSL / TLS (Port 465)</option>
          <option value="tls">STARTTLS (Port 587)</option>
        </select></label>
        <label>Kullanıcı Adı<input name="username" maxlength="255" autocomplete="off"></label>
        <label>Parola / Uygulama Şifresi<input name="password" type="password" maxlength="512" autocomplete="new-password" placeholder="(Kayıtlı parolayı korumak için boş bırakın)"></label>
        <label>Gönderen E-posta (From Email)<input name="from_email" type="email" required maxlength="255"></label>
        <label>Gönderen Adı (From Name)<input name="from_name" maxlength="255"></label>
        <button type="submit">SMTP Ayarlarını Kaydet</button>
      </form>
      <h3 style="margin:0 0 .75rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Canlı Bağlantı ve Test E-postası</h3>
      <form id="smtp-test-form">
        <label>Test Alıcısı (Hedef E-posta)<input name="target_recipient" type="email" required maxlength="255" placeholder="alici@dogruadres.net"></label>
        <button type="submit">Bağlantıyı ve Gönderimi Test Et</button>
      </form>
      <p id="smtp-test-result" role="status" aria-live="polite" style="margin-top:.5rem;font-size:.8125rem;min-height:1.25rem"></p>
    </section>
`;
