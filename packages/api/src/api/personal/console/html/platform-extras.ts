// Platform konsolu ek HTML panelleri: platform-extras.ts
export const htmlPlatformExtras: string = `  <section id="platform-session-policy-panel" class="da-card" hidden aria-labelledby="platform-session-policy-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <h2 id="platform-session-policy-title" class="da-card-header-title">Platform oturum zaman aşımı politikası</h2>
    </div>
    <p class="da-muted-note">Kişisel oturum boşta kalma süresi (300–3600 saniye) yalnız yetkili platform güvenlik görevlisi tarafından güncellenebilir.</p>
    <p id="platform-session-policy-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="platform-session-policy-form" class="da-form">
      <label class="da-label">Boşta kalma zaman aşımı (saniye, 300–3600)
        <input id="platform-session-policy-idle" name="idle_timeout_seconds" type="number" min="300" max="3600" required class="da-input">
      </label>
      <div class="da-action-row">
        <button id="platform-session-policy-refresh" type="button" class="da-btn da-btn-sm">Mevcut politikayı oku</button>
        <button id="platform-session-policy-save" type="submit" class="da-btn da-btn-primary" disabled>Politikayı güncelle</button>
      </div>
    </form>
  </section>

  <section id="platform-store-name-transfer-panel" class="da-card" hidden aria-labelledby="platform-store-name-transfer-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <h2 id="platform-store-name-transfer-title" class="da-card-header-title">Askıdaki mağaza ad/bağlantı hakkı devri</h2>
    </div>
    <p class="da-muted-note">Askıdaki kaynak mağazanın ad ve URL hakkını onaylı hedef mağazaya atar; kaynak mağaza askıda kalır.</p>
    <p id="platform-store-name-transfer-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="platform-store-name-transfer-form" class="da-form">
      <label class="da-label">Kaynak başvuru kimliği<input name="source_application_id" pattern="daapp_[a-f0-9]{32}" placeholder="daapp_..." required class="da-input"></label>
      <label class="da-label">Kaynak mağaza kimliği<input name="source_seller_id" pattern="sel_[A-Za-z0-9_-]+" placeholder="sel_..." required class="da-input"></label>
      <label class="da-label">Hedef başvuru kimliği<input name="target_application_id" pattern="daapp_[a-f0-9]{32}" placeholder="daapp_..." required class="da-input"></label>
      <label class="da-label">Hedef mağaza kimliği<input name="target_seller_id" pattern="sel_[A-Za-z0-9_-]+" placeholder="sel_..." required class="da-input"></label>
      <label class="da-label">Beklenen ad<input name="expected_name" minlength="3" maxlength="120" required class="da-input"></label>
      <label class="da-label">Beklenen URL anahtarı<input name="expected_handle" minlength="3" maxlength="60" required class="da-input"></label>
      <label class="da-label">Karar gerekçesi (en az 10 karakter)<input name="reason" minlength="10" maxlength="500" required class="da-input"></label>
      <div class="da-action-row">
        <button id="platform-store-name-transfer-preview" type="button" class="da-btn da-btn-sm">Uygunluğu önizle</button>
        <button id="platform-store-name-transfer-submit" type="submit" class="da-btn da-btn-primary">Ad hakkını devret</button>
      </div>
    </form>
  </section>
`;
