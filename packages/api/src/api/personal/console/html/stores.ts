// Kişisel konsol HTML parçası: stores.ts
export const htmlPlatformStores: string = `  <section id="store-approval-panel" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
      <h2 class="da-card-header-title">Platform mağaza onayları</h2>
    </div>
    <p class="da-muted-note">Yalnız açık mağaza onay görevi ve güncel güçlü giriş ile bekleyen mağazalar onaylanabilir. Kuruluş ile mağaza bağı başvuruda kurulmuştur; ayrıca ilişki onayı yapılmaz.</p>
    <p id="store-approval-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="store-approval-list" class="da-list-container"></div>
    <div class="da-card-inset" style="margin-top:1rem">
      <h3 class="da-section-subheading">Askıdaki mağazalar</h3>
      <p class="da-muted-note">Askı nedeni giderilmiş ve adı/bağlantısı hâlâ kendisine ait mağaza, ayrı platform kararıyla aynı kimlikle yeniden açılabilir. Devredilen adla açılamaz.</p>
      <div id="store-reactivation-list" class="da-list-container"></div>
    </div>
    <div class="da-action-row" style="margin-top:.75rem">
      <button id="store-approval-refresh" type="button" class="da-btn da-btn-sm">Bekleyen mağazaları yenile</button>
      <button id="store-approval-older" type="button" class="da-btn da-btn-sm" hidden>Önceki başvuruları göster</button>
      <button id="store-approval-newer" type="button" class="da-btn da-btn-sm" hidden>Yeni başvurulara dön</button>
    </div>
  </section>

  <section id="store-rename-review-panel" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      <h2 class="da-card-header-title">Platform mağaza ad/bağlantı değişiklik başvuruları</h2>
    </div>
    <p class="da-muted-note">Yalnız mağaza onay görevi olan platform görevlisi inceleyebilir. Ret mağazayı değiştirmez. Onay, aynı mağazanın adını ve bağlantısını birlikte değiştirir; eski bağlantı yeni adrese yönlendirilmez. Belirsiz sonuçta aynı işlemi yeniden göndermeyin.</p>
    <p id="store-rename-review-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="store-rename-review-list" class="da-list-container"></div>
    <div class="da-action-row" style="margin-top:.75rem">
      <button id="store-rename-review-refresh" type="button" class="da-btn da-btn-sm">İsim değişikliği başvurularını yenile</button>
      <button id="store-rename-review-older" type="button" class="da-btn da-btn-sm" hidden>Daha eski başvuruları göster</button>
      <button id="store-rename-review-newer" type="button" class="da-btn da-btn-sm" hidden>Yeni başvurulara dön</button>
    </div>
  </section>
`;

export const htmlOrgStores: string = `  <section id="store-application-panel" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
      <h3 class="da-card-header-title">Kuruluşun mağaza başvuruları</h3>
    </div>
    <p class="da-muted-note">Kuruluş Owner'ı yeni mağaza başvurusu oluşturur. Mağaza doğrudan bu kuruluşa bağlanır; faaliyete geçmesi için platform yöneticisinin ayrıca mağazayı onaylaması gerekir.</p>
    <p class="da-muted-note">Kaydedilmiş taslağı yalnız korunan şirket Owner yetkilisi, güncel güçlü kimlik doğrulamasıyla gönderebilir. Çalışan taslak izni başvuru gönderme hakkı vermez.</p>
    <p id="store-application-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="store-application-list" class="da-list-container"></div>
    <form id="store-application-form" class="da-form" hidden>
      <label class="da-label">Mağaza adı<input class="da-input" name="name" required minlength="2" maxlength="120"></label>
      <label class="da-label">Mağaza iletişim e-postası<input class="da-input" name="email" type="email" required maxlength="254"></label>
      <label class="da-label">Para birimi (3 harf)<input class="da-input" name="currency_code" pattern="[a-z]{3}" maxlength="3" value="try" required></label>
      <button type="submit" class="da-btn da-btn-primary">Mağaza başvurusu oluştur</button>
    </form>
    <form id="store-draft-form" class="da-form" hidden>
      <p class="da-hint">Bu taslak yalnız seçili kuruluşa aittir. Kaydetmek başvuruyu göndermez ve mağaza açmaz.</p>
      <label class="da-label">Önerilen mağaza adı<input class="da-input" name="name" required minlength="3" maxlength="40"></label>
      <label class="da-label">Mağaza iletişim e-postası<input class="da-input" name="email" type="email" required maxlength="254"></label>
      <label class="da-label">Para birimi<input class="da-input" name="currency_code" pattern="[a-z]{3}" maxlength="3" value="try" required></label>
      <div class="da-action-row">
        <button type="submit" class="da-btn da-btn-primary">Taslağı kaydet</button>
        <button id="store-draft-new" type="button" class="da-btn">Yeni taslak</button>
      </div>
    </form>
    <button id="store-applications-refresh" type="button" class="da-btn da-btn-sm" style="margin-top:.5rem">Başvuruları ve taslakları yenile</button>
  </section>

  <section id="store-draft-grants-panel" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
      <h3 class="da-card-header-title">Çalışanın mağaza başvuru taslağı izni</h3>
    </div>
    <p class="da-muted-note">Yalnız korunan Owner, kendi şirketindeki etkin üyeye süresiz kişisel taslak izni verir veya geri alır. Bu izin mağaza başvurusu gönderme ya da mağaza açma hakkı vermez.</p>
    <p id="store-draft-grants-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="store-draft-grants-form" class="da-form">
      <label class="da-label">Şirket üyesi<select name="membership_id" required class="da-input"></select></label>
      <div class="da-action-row">
        <button type="submit" name="action" value="grant" class="da-btn da-btn-primary">Taslak için Yetkili yap</button>
        <button type="submit" name="action" value="revoke" class="da-btn da-btn-danger">Taslak için Yetkisiz yap</button>
      </div>
    </form>
    <div id="store-draft-grants-list" class="da-list-container" style="margin-top:.75rem"></div>
    <div class="da-action-row" style="margin-top:.5rem">
      <button type="button" id="store-draft-grants-newer" class="da-btn da-btn-sm" hidden>Önceki çalışanlar</button>
      <button type="button" id="store-draft-grants-older" class="da-btn da-btn-sm" hidden>Sonraki çalışanlar</button>
      <button type="button" id="store-draft-grants-refresh" class="da-btn da-btn-sm">İzinleri yenile</button>
    </div>
  </section>

  <section id="org-stores-panel" class="da-card" hidden aria-labelledby="org-stores-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
      <h3 id="org-stores-title" class="da-card-header-title">Seçili kuruluşun mağazaları</h3>
    </div>
    <p class="da-muted-note">Yalnızca bu kuruluşta oluşturulmuş, Mercur tarafından ayrıca onaylanmış ve erişim yetkiniz bulunan faal mağazalar listelenir. Bu görünüm satın alma veya satış işlemi yetkisi vermez.</p>
    <p id="org-stores-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="org-stores" class="da-list-container"></div>
    <button id="org-stores-refresh" type="button" class="da-btn da-btn-sm" hidden style="margin-top:.5rem">Mağazaları yenile</button>

    <section id="store-rename-panel" class="da-card da-card-inset" hidden aria-labelledby="store-rename-heading" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        <h3 id="store-rename-heading" class="da-card-header-title">Mağaza adı ve bağlantı değişikliği talebi</h3>
      </div>
      <p class="da-hint">Talep platform onayına kadar mevcut mağaza adını veya bağlantısını değiştirmez.</p>
      <form id="store-rename-form" class="da-form">
        <label class="da-label">Onaylı mağaza<select name="seller_id" required class="da-input"></select></label>
        <label class="da-label">Önerilen yeni mağaza adı<input class="da-input" name="name" minlength="3" maxlength="120" required autocomplete="off"></label>
        <label class="da-label">Önerilen yeni URL anahtarı<input class="da-input" name="handle" minlength="3" maxlength="60" pattern="[a-z0-9]+(-[a-z0-9]+)*" required autocomplete="off"></label>
        <fieldset class="da-fieldset da-fieldset-warn">
          <legend class="da-fieldset-legend">Mağaza adı değişikliği hakkında önemli uyarı</legend>
          <p class="da-hint">Mağaza adınızı değiştirdiğinizde mağaza bağlantınız da değişecektir. Eski bağlantınız yeni bağlantınıza yönlendirilmeyecektir.</p>
          <p class="da-hint">Eski mağaza adınız ve bağlantınız ileride başka bir mağaza tarafından kullanılabilir. Bu durumda daha önce paylaştığınız eski bağlantıyı kullanan kişiler farklı bir mağazaya ulaşabilir.</p>
          <label class="da-checkbox-label da-checkbox-warn"><input name="risk_acknowledged" type="checkbox" required>Bu sonuçları okudum, anladım ve mağaza adımı değiştirmeyi kabul ediyorum.</label>
        </fieldset>
        <button type="submit" class="da-btn da-btn-primary" disabled>Değişiklik başvurusu gönder</button>
      </form>
      <p id="store-rename-status" role="status" aria-live="polite" class="da-status-text"></p>
      <div id="store-rename-history" class="da-list-container" style="margin-top:.5rem"></div>
      <button id="store-rename-refresh" type="button" class="da-btn da-btn-sm" style="margin-top:.5rem">Talep geçmişini yenile</button>
    </section>

    <section id="store-owner-pause-panel" class="da-card da-card-inset" hidden aria-labelledby="store-owner-pause-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
        <h3 id="store-owner-pause-title" class="da-card-header-title">Mağazaya geçici ara ver</h3>
      </div>
      <p class="da-muted-note">Geçici ara verme yeni satışları durdurur. Mağaza kimliği, adı, geçmiş siparişleri ve isim hakkı korunur. Bu işlem platform askısını veya başka bir kapanış nedenini kaldırmaz.</p>
      <p id="store-owner-pause-status" role="status" aria-live="polite" class="da-status-text"></p>
      <form id="store-owner-pause-form" class="da-form">
        <label class="da-label">Mağaza<select name="seller_id" required class="da-input"></select></label>
        <div class="da-action-row">
          <button type="submit" name="action" value="pause" class="da-btn da-btn-danger" disabled>Geçici ara ver</button>
          <button type="submit" name="action" value="resume" class="da-btn da-btn-primary" disabled>Satışa devam et</button>
        </div>
      </form>
      <button type="button" id="store-owner-pause-refresh" class="da-btn da-btn-sm" style="margin-top:.5rem">Durumu yenile</button>
    </section>

    <section id="store-owner-closing-panel" class="da-card da-card-inset da-card-warn" hidden aria-labelledby="store-owner-closing-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
        <h3 id="store-owner-closing-title" class="da-card-header-title">Mağazayı kalıcı kapatma isteği (30 gün)</h3>
      </div>
      <p class="da-muted-note">Başlattığınız anda yeni satışlar durur. İlk 30 takvim günü mağaza kimliği, geçmiş işlemler ve ad/URL hakkı saklanır. Süre dolmadan geri çekebilirsiniz; başka askı/finans engelleri varsa satış otomatik açılmaz. Kesinleşen kalıcı kapatma aynı mağaza kimliğiyle ve yeni adla dahi geri alınamaz.</p>
      <p class="da-muted-note">Zorunlu bildirim ve son kontroller tamamlanmadan otomatik geri dönülmez kapatma yapılmaz.</p>
      <p id="store-owner-closing-choice"></p>
      <p id="store-owner-closing-status" role="status" aria-live="polite" class="da-status-text"></p>
      <form id="store-owner-closing-form" class="da-form">
        <label class="da-checkbox-label da-checkbox-warn"><input name="consequences_acknowledged" type="checkbox"> Kapatma sürecini başlatmadan önce 30 günlük süreyi ve geri dönülmez sonuçlarını okudum, anladım.</label>
        <div class="da-action-row">
          <button type="submit" name="action" value="start" class="da-btn da-btn-danger" disabled>30 günlük kapatma sürecini başlat</button>
          <button type="submit" name="action" value="withdraw" class="da-btn" disabled>Kapatma talebini geri çek</button>
        </div>
      </form>
      <button type="button" id="store-owner-closing-refresh" class="da-btn da-btn-sm" style="margin-top:.5rem">Kapatma durumunu yenile</button>
    </section>

    <section id="store-platform-appeal-panel" class="da-card da-card-inset" hidden aria-labelledby="store-platform-appeal-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 0 2 2z"/></svg>
        <h3 id="store-platform-appeal-title" class="da-card-header-title">Platform kapatma kararı ve itiraz</h3>
      </div>
      <p class="da-muted-note">Kapatma gerekçesini güvenle inceleyebilirsiniz. Satışlar platform kararıyla hemen durur. 10+20 günlük itiraz süresi güvenilir e-posta teslimiyle veya dört gönderim girişimi sonrasında zorunlu yönetici uyarısı güvenle kaydedilince başlayabilir. Kesin kapatma ayrı inceleme ve güvenlik koşullarına bağlıdır.</p>
      <p id="store-platform-appeal-reason"></p>
      <p id="store-platform-appeal-status" role="status" aria-live="polite" class="da-status-text"></p>
      <p id="store-platform-review-decision" hidden></p>
      <form id="store-platform-appeal-form" class="da-form">
        <label class="da-label">İtiraz gerekçesi<textarea class="da-textarea" name="reason" minlength="10" maxlength="500" rows="3" required></textarea></label>
        <button type="submit" class="da-btn da-btn-primary" disabled>İtirazı gönder</button>
      </form>
      <form id="store-platform-final-review-form" class="da-form" hidden>
        <p class="da-hint">İlk 10 gün içinde itiraz oluşturulmadıysa, 10–30. gün arasında bağımsız platform incelemesi isteyebilirsiniz. Bu başvuru satışları yeniden açmaz.</p>
        <label class="da-label">Üst inceleme gerekçesi<textarea class="da-textarea" name="reason" minlength="10" maxlength="500" rows="3" required></textarea></label>
        <button type="submit" class="da-btn da-btn-primary" disabled>Üst inceleme başvurusunu gönder</button>
      </form>
      <button type="button" id="store-platform-appeal-refresh" class="da-btn da-btn-sm" style="margin-top:.5rem">Kararı yenile</button>
    </section>

    <section id="store-block-panel" class="da-card da-card-inset" hidden aria-labelledby="store-block-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
        <h3 id="store-block-title" class="da-card-header-title">Mağazanın alıcı kuruluş engelleri</h3>
      </div>
      <p class="da-muted-note">Bu mağazanın bağlı olduğu kuruluşun Owner'ı, belirli bir alıcı kuruluşun bu mağazadan yeni satın alma uygunluğunu engelleyebilir veya engeli kaldırabilir. Diğer mağazalar etkilenmez. Bu işlem geçmiş siparişleri değiştirmez.</p>
      <p id="store-block-status" role="status" aria-live="polite" class="da-status-text"></p>
      <form id="store-block-form" class="da-form">
        <label class="da-label">Onaylı mağaza<select name="seller_id" required class="da-input"></select></label>
        <label class="da-label">Alıcı kuruluş kimliği<input class="da-input" name="buyer_organization_id" type="text" pattern="daorg_[A-Za-z0-9_-]{1,80}" required autocomplete="off" placeholder="daorg_..." /></label>
        <div class="da-action-row">
          <button type="submit" name="action" value="block" class="da-btn da-btn-danger">Kuruluşu bu mağazada engelle</button>
          <button type="submit" name="action" value="unblock" class="da-btn">Engeli kaldır</button>
        </div>
      </form>
    </section>

    <section id="store-price-group-panel" class="da-card da-card-inset" hidden aria-labelledby="store-price-group-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
        <h3 id="store-price-group-title" class="da-card-header-title">Mağazanın özel fiyat grubu alıcıları</h3>
      </div>
      <p class="da-muted-note">Kendi mağazanızın mevcut müşteri grubuna bir alıcı işletmeyi kabul edebilir veya gruptan çıkarabilirsiniz. Bu izin tek başına indirim ve ödeme açmaz.</p>
      <p id="store-price-group-status" role="status" aria-live="polite" class="da-status-text"></p>
      <form id="store-price-group-form" class="da-form">
        <label class="da-label">Onaylı mağaza<select name="seller_id" required class="da-input"></select></label>
        <label class="da-label">Mağazanın mevcut müşteri grupları<select id="store-price-group-choice" class="da-input" disabled><option value="">Mağazayı seçerek grupları yükleyin</option></select></label>
        <p id="store-price-group-options-status" role="status" aria-live="polite" class="da-status-text"></p>
        <label class="da-label">Seçilen grubun kimliği<input class="da-input" name="customer_group_id" pattern="cusgroup_[A-Za-z0-9_-]+" placeholder="cusgroup_..." required autocomplete="off"></label>
        <label class="da-label">Alıcı işletme kimliği<input class="da-input" name="buyer_organization_id" pattern="daorg_[A-Za-z0-9_-]{1,80}" placeholder="daorg_..." required autocomplete="off"></label>
        <div class="da-action-row">
          <button type="submit" name="action" value="grant" class="da-btn da-btn-primary">Gruba kabul et</button>
          <button type="submit" name="action" value="revoke" class="da-btn da-btn-danger">Gruptan çıkar</button>
          <button type="submit" name="action" value="read" class="da-btn">Kaydı kontrol et</button>
        </div>
      </form>
    </section>

    <section id="product-grants-panel" class="da-card da-card-inset" hidden aria-labelledby="product-grants-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
        <h3 id="product-grants-title" class="da-card-header-title">Mağaza ürün düzenleme yetkileri</h3>
      </div>
      <p class="da-muted-note">Korunan Owner grubunun izinleri sabittir; bu ekrandan değiştirilemez. Yalnız aktif sıradan çalışana, seçilen onaylı mağazada açık kişisel ürün izni verilebilir veya geri alınabilir. Grup Yetkisi henüz uygulanmadığından miras seçeneği gösterilmez. Mercur mağaza üyeliği ayrıca gerekir.</p>
      <p id="product-grants-status" role="status" aria-live="polite" class="da-status-text"></p>
      <p id="product-grants-effective" role="status" aria-live="polite" class="da-status-text"></p>
      <form id="product-grants-form" class="da-form">
        <label class="da-label">Onaylı mağaza<select name="seller_id" required class="da-input"></select></label>
        <label class="da-label">Aktif kuruluş üyesi<select name="membership_id" required class="da-input"></select></label>
        <div class="da-action-row">
          <button class="da-btn da-btn-primary" type="submit" name="action" value="grant">Yetkili — açık izin ver</button>
          <button class="da-btn da-btn-danger" type="submit" name="action" value="revoke">Yetkisiz — açık izni geri al</button>
        </div>
      </form>
      <div id="product-grants-list" class="da-list-container" style="margin-top:.75rem"></div>
      <button id="product-grants-refresh" type="button" class="da-btn da-btn-sm" style="margin-top:.5rem">İzinleri yenile</button>
    </section>
  </section>
`;
export const htmlStores: string = htmlPlatformStores + htmlOrgStores;
