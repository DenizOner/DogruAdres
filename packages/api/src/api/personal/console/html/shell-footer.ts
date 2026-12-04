// Kişisel konsol HTML parçası: shell-footer.ts (DoğruAdres kurumsal tasarım)
export const htmlPlatformProvision: string = `  <form id="provision" style="grid-column:1/-1;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <label>Yeni kuruluş adı<input name="name" maxlength="200" required></label>
    <label>Birinci Owner türü<select name="type1"><option>user</option><option>member</option><option>customer</option></select></label>
    <label>Birinci Owner kimliği<input name="owner1" required></label>
    <label>İkinci Owner türü<select name="type2"><option>user</option><option>member</option><option>customer</option></select></label>
    <label>İkinci Owner kimliği<input name="owner2" required></label>
    <button type="submit">Kuruluş oluştur</button>
  </form>
  <pre id="provision-result" style="grid-column:1/-1"></pre>
`;

export const htmlOrgActorContext: string = `  <h2 style="grid-column:1/-1;margin:1.5rem 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Satıcı ve müşteri çalışma bağlamı</h2>
  <form id="seller" style="grid-column:span 1"><label>Satıcı kimliği<input name="seller" required></label><button type="submit">Satıcı erişimini doğrula</button></form>
  <div style="grid-column:span 1;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface);display:flex;align-items:center">
    <button id="customer" style="width:100%">Müşteri bağlamımı aç</button>
  </div>
  <pre id="actor-result" style="grid-column:1/-1"></pre>
`;

export const htmlPersonalBindings: string = `  <h2 style="grid-column:1/-1;margin:1.5rem 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Kişisel giriş ve doğrulanmış hesaplar</h2>
  <p style="grid-column:1/-1;margin:0 0 .5rem;font-size:.875rem;color:var(--da-ink-muted)">Giriş hesabına bağlı kayıt korunur; yalnız ayrıca doğrulanmış ek hesap bağlantıları kaldırılabilir.</p>
  <div id="bindings" tabindex="-1" aria-label="Bağlı hesaplarım" style="grid-column:1/-1"></div>
  <form id="link-account" style="grid-column:1/-1;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <label>Bağlanacak hesap türü<select name="actor_type"><option>member</option><option>customer</option></select></label>
    <label>İkincil hesap e-postası<input name="email" type="email" autocomplete="off" required></label>
    <label>İkincil hesap parolası<input name="password" type="password" autocomplete="off" required></label>
    <button type="submit">İkincil hesabı doğrula</button>
  </form>
  <form id="link-confirm" hidden style="grid-column:1/-1;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <p style="margin:0 0 .625rem;font-size:.8125rem;color:var(--da-ink-muted)">İki hesap sahipliği sunucuda doğrulanır; kuruluş veya platform yetkisi verilmez.</p>
    <label>İkincil hesap TOTP kodu<input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"></label>
    <button type="submit">Hesap bağlantısını tamamla</button>
  </form>
`;

export const htmlShellLogoutClose: string = `  <div style="grid-column:1/-1;display:flex;gap:.625rem;flex-wrap:wrap;padding-top:.25rem">
    <button id="logout" style="color:#9a3412;border-color:#fdba74;background:#fff7ed">Bu cihazdan çık</button>
    <button id="logout-all" style="color:#991b1b;border-color:#fca5a5;background:#fef2f2">Tüm cihazlardan çık</button>
  </div>
  </section></main>`;

export const htmlShellFooter: string = htmlPlatformProvision + htmlOrgActorContext + htmlPersonalBindings + htmlShellLogoutClose;
