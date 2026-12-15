// Kişisel konsol HTML parçası: memberships.ts (DoğruAdres kurumsal tasarım)
export const htmlOrgMemberships: string = `  <form id="invite-member" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .75rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Kuruluşa Yeni Üye Davet Et</h3>
    <label>Davet edilecek e-posta adresi<input name="email" type="email" required maxlength="320" placeholder="yeni.uye@alanadi.invalid"></label>
    <label>Davet edilecek kişi rolü<select name="role" required><option value="member">Üye</option></select></label>
    <button type="submit">Üyelik Daveti Oluştur</button>
  </form>
  <p id="invite-result" role="status" aria-live="polite" style="margin-top:.5rem;font-size:.875rem;min-height:1.25rem"></p>
  <section id="pending-invitations-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .625rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Bekleyen kuruluş davetleri</h3>
    <p id="pending-invitations-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem"></p>
    <div id="pending-invitations"></div>
    <button id="pending-invitations-refresh" type="button" style="margin-top:.5rem">Davetleri yenile</button>
  </section>
  <section id="owner-removals-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Korumalı Owner Kaldırma Süreci (DR-01)</h3>
    <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Korumalı bir Owner ancak bu süreçle kaldırılabilir: bildirimden sonra 10 gün itiraz süresi, itiraz yoksa yürütme, yürütme sonrası 20 gün içinde inceleme talebi. Son faal Owner korumasına dokunulmaz.</p>
    <div id="owner-removals" aria-busy="false"></div>
    <p id="owner-removals-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    <form id="owner-removal-initiate-form" hidden style="margin-top:.75rem">
      <label style="display:block;margin-bottom:.5rem;font-size:.875rem;font-weight:600">Kaldırılacak üyelik kimliği<input id="owner-removal-membership-id" name="membership_id" required maxlength="255" autocomplete="off"></label>
      <label style="display:block;margin-bottom:.5rem;font-size:.875rem;font-weight:600">Gerekçe<input id="owner-removal-reason" name="reason" required minlength="1" maxlength="500" autocomplete="off"></label>
      <button type="submit">Süreci başlat</button>
      <button type="button" id="owner-removal-initiate-cancel">Vazgeç</button>
    </form>
    <form id="owner-removal-review-form" hidden style="margin-top:.75rem">
      <label style="display:block;margin-bottom:.5rem;font-size:.875rem;font-weight:600">İnceleme gerekçesi (isteğe bağlı)<input id="owner-removal-review-reason" name="reason" maxlength="500" autocomplete="off"></label>
      <button type="submit">İnceleme iste</button>
      <button type="button" id="owner-removal-review-cancel">Vazgeç</button>
    </form>
  </section>
  <section id="employees-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Çalışanlar</h3>
    <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Çalışan adları, şirket mahlasları ve iletişim bilgileri. Mahlas yalnız bu şirket içinde görünür; yetki vermez.</p>
    <form id="employees-search-form" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem">
      <label style="flex:1 1 12rem">Ara<input id="employees-search" name="q" type="search" maxlength="120" placeholder="Ad, mahlas veya e-posta ile ara" autocomplete="off"></label>
      <button type="submit">Ara</button>
      <button type="button" id="employees-search-clear">Temizle</button>
    </form>
    <div id="employees" aria-busy="false"></div>
    <p id="employees-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem">
      <button type="button" id="employees-prev">Önceki sayfa</button>
      <button type="button" id="employees-next">Sonraki sayfa</button>
    </div>
    <form id="employee-alias-form" hidden style="margin-top:.75rem">
      <label id="employee-alias-label">Şirket mahlası<input id="employee-alias-input" name="company_alias" maxlength="80" autocomplete="off"></label>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem">
        <button type="submit">Mahlası kaydet</button>
        <button type="button" id="employee-alias-clear">Mahlası kaldır</button>
        <button type="button" id="employee-alias-cancel">Vazgeç</button>
      </div>
      <p id="employee-alias-result" role="status" aria-live="polite" style="font-size:.875rem;min-height:1.25rem;margin-top:.5rem"></p>
    </form>
  </section>
`;

export const htmlPlatformMemberships: string = `  <button id="staff" style="margin-top:.5rem">Platform yetkisini kontrol et</button>
  <button id="platform-store-policy-open" type="button" style="margin-top:.5rem">Şirket mağaza başvuru hakkı yönetimi</button>
  <section id="platform-store-policy-panel" hidden style="grid-column:1/-1;margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Şirketin yeni mağaza başvuru hakkı</h3>
    <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Bu işlem yalnız yetkili platform görevlisine açıktır. Mevcut faal mağazalar bu ayardan etkilenmez. Bekleyen başvurular karar verilmeden korunur.</p>
    <form id="platform-store-policy-form">
      <label>Şirket kimliği<input id="platform-store-policy-organization" name="organization_id" pattern="daorg_[A-Za-z0-9_-]{1,80}" required></label>
      <label>İşlem gerekçesi<input id="platform-store-policy-reason" name="reason" minlength="10" maxlength="500" required></label>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap">
        <button id="platform-store-policy-read" type="button">Mevcut hakkı doğrula</button>
        <button id="platform-store-policy-apply" type="submit" disabled>Henüz durum doğrulanmadı</button>
      </div>
    </form>
    <p id="platform-store-policy-status" role="status" aria-live="polite" style="margin-top:.5rem;font-size:.8125rem;min-height:1.25rem"></p>
  </section>
  <h2 style="grid-column:1/-1;margin:1.5rem 0 .25rem;font-size:1rem;font-weight:700;color:var(--da-ink)">Kuruluş oluşturma</h2>
  <p style="grid-column:1/-1;margin:0 0 .5rem;font-size:.875rem;color:var(--da-ink-muted)">Bu işlem açık platform görevi ve güncel güçlü doğrulama gerektirir. İlk iki Owner sunucuda doğrulanır.</p>
`;
export const htmlMemberships: string = htmlOrgMemberships + htmlPlatformMemberships;
