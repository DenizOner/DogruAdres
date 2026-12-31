// Kişisel konsol HTML parçası: auth.ts (DoğruAdres kurumsal tasarım)
export const htmlAuth: string = `
  <p id="da-session-loading" role="status" style="max-width:28rem;margin:1.25rem auto;text-align:center;font-size:.9375rem;color:var(--da-ink-muted)">Oturum durumu kontrol ediliyor…</p>
  <form id="login" method="post" hidden style="max-width:28rem;margin:1.25rem auto;background:var(--da-surface);border:1px solid var(--da-line-light);border-radius:1.125rem;padding:2rem;box-shadow:0 2px 12px rgba(14,102,194,.08)">
    <div style="margin-bottom:1.5rem">
      <span style="font-size:.6875rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--da-blue)">Kurumsal AI4B Oturumu</span>
      <h2 style="margin:.25rem 0 .375rem;font-size:1.5rem;font-weight:700;color:var(--da-ink)">Giriş Yap</h2>
      <p style="margin:0;font-size:.875rem;color:var(--da-ink-muted)">Kişisel çalışma alanınıza güvenli erişim.</p>
    </div>
    <label>E-posta<input name="email" type="email" autocomplete="username" required placeholder="ornek@sirketiniz.com"></label>
    <label>Parola<input name="password" type="password" autocomplete="current-password" required placeholder="••••••••••••"></label>
    <button type="submit" class="da-btn-primary" style="width:100%;margin-top:.25rem;font-size:.9375rem">Giriş Yap</button>
    <p class="da-help-text" style="text-align:center;margin:.75rem 0 0;font-size:.8125rem;color:var(--da-ink-muted)">
      <a href="mailto:destek@dogruadres.com.tr" style="color:var(--da-blue);font-weight:600">Yardım veya erişim sorunu mu var?</a>
    </p>
  </form>
  <details id="register-details" hidden style="max-width:28rem;margin:0 auto 1.5rem;background:var(--da-surface);border:1px solid var(--da-line-light);border-radius:1.125rem;overflow:hidden">
    <summary style="padding:1rem 1.25rem;font-weight:700;font-size:.9375rem;color:var(--da-blue);cursor:pointer;list-style:none;display:flex;align-items:center;gap:.5rem">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      Yeni kişi hesabı oluştur
    </summary>
    <div style="padding:0 1.25rem 1.5rem">
      <p style="margin:.5rem 0 1rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Tek kişisel hesap oluşturun. İşletme ve mağaza yetkileri kayıtla birlikte verilmez; cep telefonu numaranızın sahipliği henüz doğrulanmaz.</p>
      <form id="register" method="post">
        <label>Ad<input name="first_name" autocomplete="given-name" maxlength="50" required placeholder="Adınız"></label>
        <label>Soyad<input name="last_name" autocomplete="family-name" maxlength="50" required placeholder="Soyadınız"></label>
        <label>E-posta<input name="email" type="email" autocomplete="email" maxlength="254" required placeholder="ornek@sirketiniz.com"></label>
        <label>Cep telefonu (zorunlu)<input name="mobile_phone" type="tel" autocomplete="tel" inputmode="tel" pattern="[+]?[0-9]{6,20}" minlength="6" maxlength="21" required placeholder="+905xxxxxxxxx"></label>
        <label>Parola <span style="font-weight:400;color:var(--da-ink-muted)">(8–128 karakter; büyük harf, küçük harf, rakam ve özel karakter zorunlu)</span><input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
        <button type="submit" class="da-btn-primary" style="width:100%;font-size:.9375rem">Kişi hesabı oluştur</button>
      </form>
      <p id="register-status" role="status" aria-live="polite" style="margin-top:.75rem;font-size:.8125rem;min-height:1.25rem"></p>
    </div>
  </details>
  <form id="challenge" method="post" hidden aria-labelledby="challenge-heading" style="max-width:28rem;margin:1.25rem auto;background:var(--da-surface);border:1px solid var(--da-line-light);border-radius:1.125rem;padding:2rem;box-shadow:0 2px 12px rgba(14,102,194,.08)">
    <div style="margin-bottom:1.5rem">
      <span style="font-size:.6875rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--da-blue)">Kurumsal AI4B Oturumu</span>
      <h2 id="challenge-heading" style="margin:.25rem 0 .375rem;font-size:1.5rem;font-weight:700;color:var(--da-ink)">İki Faktörlü Doğrulama</h2>
      <p style="margin:0;font-size:.875rem;color:var(--da-ink-muted)">Kimlik doğrulama uygulamanızdaki 6 haneli kodu veya kurtarma kodunuzu girin.</p>
    </div>
    <label>İkinci faktör yöntemi<select name="method">
      <option value="totp">Kimlik doğrulama uygulaması</option>
      <option value="recovery_code">Tek kullanımlık kurtarma kodu</option>
    </select></label>
    <label>Doğrulama veya kurtarma kodu
      <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="128" required aria-describedby="challenge-code-hint">
    </label>
    <p id="challenge-code-hint" style="font-size:.8125rem;color:var(--da-ink-muted);margin:-.4rem 0 0;line-height:1.5">TOTP uygulamasındaki 6 haneli kodu veya kurtarma kodunuzu girin.</p>
    <button type="submit" class="da-btn-primary" style="width:100%;font-size:.9375rem">İkinci faktörü doğrula</button>
  </form>
  <section id="mfa-enrollment" hidden aria-labelledby="mfa-enrollment-heading" style="max-width:28rem;margin:1.25rem auto;background:var(--da-surface);border:1px solid var(--da-line-light);border-radius:1.125rem;padding:2rem;box-shadow:0 2px 12px rgba(14,102,194,.08)">
    <div style="margin-bottom:1.5rem">
      <span style="font-size:.6875rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--da-blue)">Kurumsal AI4B Oturumu</span>
      <h2 id="mfa-enrollment-heading" style="margin:.25rem 0 .375rem;font-size:1.5rem;font-weight:700;color:var(--da-ink)">MFA İlk Kurulumu</h2>
      <p style="margin:0;font-size:.875rem;color:var(--da-ink-muted);line-height:1.6">Kurulum için mevcut hesabınızın parolasını yeniden doğrulayın. Daha önce başlanmış kurulum, aynı kimlik doğrulama uygulamasındaki kodla sürdürülebilir.</p>
    </div>
    <form id="mfa-enroll-start" method="post">
      <label>Kurulum işlemi<select name="setup_action">
        <option value="start">Yeni TOTP kurulumu</option>
        <option value="resume">Yarım kalan TOTP kurulumuna devam</option>
        <option value="reset_pending">Eski kurulum anahtarımı kaybettim; yalnız bekleyen kurulumu sıfırla</option>
      </select></label>
      <label>E-posta<input name="email" type="email" autocomplete="username" required placeholder="ornek@sirketiniz.com"></label>
      <label>Parolanızı yeniden girin<input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit" class="da-btn-primary" style="width:100%;font-size:.9375rem">Kurulum kodu oluştur</button>
    </form>
    <p id="mfa-enroll-secret" role="status" aria-live="polite" style="margin-top:.75rem;font-size:.8125rem;min-height:1.25rem"></p>
    <label id="mfa-seed-region" hidden style="margin-top:1rem">
      Tek seferlik kurulum anahtarı
      <div style="display:flex;gap:.5rem;align-items:center">
        <input id="mfa-seed" type="password" readonly autocomplete="off" style="font-family:ui-monospace,monospace;font-size:.8125rem;background:var(--da-surface-raised);flex:1">
        <button id="mfa-seed-toggle" type="button" style="flex-shrink:0;white-space:nowrap">Anahtarı göster veya gizle</button>
      </div>
    </label>
    <form id="mfa-enroll-verify" method="post" hidden style="margin-top:1.25rem;padding-top:1.25rem;border-top:1px solid var(--da-line-light)">
      <label>Kimlik doğrulama uygulamasındaki 6 haneli kod
        <input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required placeholder="123456">
      </label>
      <button type="submit" class="da-btn-primary" style="width:100%;font-size:.9375rem">Kurulumu doğrula ve oturumu aç</button>
    </form>
    <div style="margin-top:1.5rem;padding-top:1rem;border-top:1px solid var(--da-line-light)">
      <button id="mfa-enroll-exit" type="button" style="width:100%;font-size:.9375rem">Kurulumdan çık ve yeniden giriş yap</button>
      <p style="font-size:.8125rem;color:var(--da-ink-muted);line-height:1.5;margin-top:.5rem">Kurulumdan çıkmak, bu ekrandaki tek seferlik kurulum anahtarını temizler ve kurulum oturumunu kapatır. Yarım kalan kurulum, yeniden giriş yapılarak sürdürülebilir veya sıfırlanabilir.</p>
    </div>
  </section>
`;
