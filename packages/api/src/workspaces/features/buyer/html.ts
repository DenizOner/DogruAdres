// Kişisel konsol HTML parçası: buyer.ts
export const htmlBuyer: string = `  <section id="buyer-context-panel" class="da-card" hidden aria-labelledby="buyer-context-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
      <h3 id="buyer-context-title" class="da-card-header-title">Bu kuruluş adına alışveriş</h3>
    </div>
    <p class="da-muted-note">Satın alma yetkiniz sunucuda doğrulanır. Bu doğrulama tek başına sepet, sipariş veya ödeme yetkisi vermez.</p>
    <p id="buyer-context-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div class="da-action-row">
      <button id="buyer-context-refresh" type="button" class="da-btn da-btn-sm">Satın alma yetkimi yeniden denetle</button>
      <button id="buyer-customer-check" type="button" class="da-btn da-btn-sm">Doğrulanmış müşteri bağımı kontrol et</button>
    </div>
    <p id="buyer-customer-status" role="status" aria-live="polite" class="da-status-text"></p>

    <section class="da-card da-card-inset" aria-labelledby="buyer-order-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
        <h4 id="buyer-order-title" class="da-card-header-title">Önceki siparişi görüntüle</h4>
      </div>
      <p class="da-muted-note">Yalnız bu kuruluşla ilişkilendirilmiş ve tamamlanmış bir sipariş gösterilebilir. Sepet ve ödeme hâlâ kapalıdır.</p>
      <form id="buyer-order-lookup" class="da-form">
        <label class="da-label">Sipariş grubu kodu
          <input class="da-input" name="order_group_id" type="text" pattern="og_[A-Za-z0-9_-]{1,123}"
            maxlength="126" placeholder="og_..." autocomplete="off" required>
        </label>
        <button type="submit" class="da-btn da-btn-primary">Siparişi görüntüle</button>
      </form>
      <p id="buyer-order-status" role="status" aria-live="polite" class="da-status-text"></p>
      <ul id="buyer-order-items" class="da-item-list"></ul>
    </section>

    <section id="buyer-catalog-panel" class="da-card da-card-inset" hidden aria-labelledby="buyer-catalog-title" style="margin-top:1.25rem">
      <div class="da-card-header">
        <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
        <h4 id="buyer-catalog-title" class="da-card-header-title">Bu kuruluşun görebildiği ürünler</h4>
      </div>
      <p class="da-muted-note">İlk onaylı mağazaların yayımlanmış ürünleri gösterilir. Doğrudan TRY liste fiyatı ve yalnız bu işletmeye mağazanın açıkça verdiği geçerli gruba ait özel TRY referans fiyatı varsa gösterilir. Bunlar nihai ödeme tutarı değildir; vergi, kur dönüşümü, sepet ve ödeme kapalıdır.</p>
      <p id="buyer-catalog-status" role="status" aria-live="polite" class="da-status-text"></p>
      <ul id="buyer-catalog-items" class="da-item-list"></ul>
      <div class="da-action-row" style="margin-top:.5rem">
        <button id="buyer-catalog-refresh" type="button" class="da-btn da-btn-sm">Ürünleri güncelle</button>
        <button id="buyer-catalog-prev" type="button" class="da-btn da-btn-sm" disabled>Önceki mağaza dilimi</button>
        <button id="buyer-catalog-next" type="button" class="da-btn da-btn-sm" disabled>Sonraki mağaza dilimi</button>
      </div>
    </section>
  </section>

  <section id="buyer-follow-panel" class="da-card" hidden aria-labelledby="buyer-follow-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
      <h3 id="buyer-follow-title" class="da-card-header-title">Bu işletmenin takip ettiği mağazalar</h3>
    </div>
    <p class="da-muted-note">Katalogdan kaldırılmış veya askıya alınmış mağazaları da takipten çıkarabilirsiniz. Bu liste yalnız seçili işletmenin kayıtlarını gösterir; mağaza veya alışveriş yetkisi vermez.</p>
    <p id="buyer-follow-status" role="status" aria-live="polite" class="da-status-text"></p>
    <ul id="buyer-follow-items" class="da-item-list"></ul>
    <div class="da-action-row" style="margin-top:.5rem">
      <button id="buyer-follow-refresh" type="button" class="da-btn da-btn-sm">Takipleri baştan yenile</button>
      <button id="buyer-follow-next" type="button" class="da-btn da-btn-sm" disabled>Sonraki takipler</button>
    </div>
  </section>

  <section id="buyer-grants-panel" class="da-card" hidden aria-labelledby="buyer-grants-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
      <h3 id="buyer-grants-title" class="da-card-header-title">Kuruluş satın alma izinleri</h3>
    </div>
    <p class="da-muted-note">Korunmuş Owner, kendi aktif kuruluşu için ayrıca satın alma izni almaz. Diğer aktif üyeler için satın alma iznini Owner verir veya iptal eder. Kişisel müşteri bağlantısı tek başına kuruluş adına işlem yetkisi vermez. Mağazanın alıcı kuruluş engeli herkese uygulanır. Bu ekrandan sipariş veya ödeme yapılamaz.</p>
    <p id="buyer-grants-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="buyer-grants-form" class="da-form">
      <label class="da-label">Kuruluş üyesi<select name="membership_id" required class="da-input"></select></label>
      <div class="da-action-row">
        <button type="submit" name="action" value="grant" class="da-btn da-btn-primary">Satın alma izni ver</button>
        <button type="submit" name="action" value="revoke" class="da-btn da-btn-danger">Satın alma iznini iptal et</button>
      </div>
    </form>
    <div id="buyer-grants-list" class="da-list-container" style="margin-top:.75rem"></div>
    <button id="buyer-grants-refresh" type="button" class="da-btn da-btn-sm" style="margin-top:.5rem">İzinleri yenile</button>
  </section>

  <section id="product-draft-panel" class="da-card" hidden aria-labelledby="product-draft-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
      <h3 id="product-draft-title" class="da-card-header-title">Mağazama ürün taslağı ekle</h3>
    </div>
    <p class="da-muted-note">Kendi kuruluşunun onaylı mağazalarında korunmuş Owner veya ayrı ürün düzenleme izni olan aktif üye taslak oluşturabilir. Sonuç belirsizse aynı işlemi yeniden göndermeyin.</p>
    <p id="product-draft-status" role="status" aria-live="polite" class="da-status-text"></p>
    <p id="product-draft-guidance" class="da-info-box" hidden>Bir ürün düzenleme izni, tek başına Mercur mağaza üyeliği oluşturmaz. İşlem için doğrulanmış üye hesabı, aynı mağazadaki canlı Mercur üyeliği ve geçerli kuruluş izni birlikte gerekir. <a href="#link-account">Mevcut üye hesabınızı doğrulayın</a>; mağaza üyeliğinin ayrıca yetkili biçimde kurulması gerekir. Hesap bağlamak tek başına işlem yetkisi vermez.</p>
    <form id="product-draft-form" class="da-form">
      <label class="da-label">Yetkili mağaza<select name="seller_id" required class="da-input"></select></label>
      <label class="da-label">Ürün başlığı<input class="da-input" name="title" required minlength="2" maxlength="120"></label>
      <button type="submit" class="da-btn da-btn-primary">Taslak oluştur</button>
    </form>
    <div class="da-action-row" style="margin-top:.5rem">
      <button id="product-draft-refresh" type="button" class="da-btn da-btn-sm">Yetkili mağazaları yenile</button>
      <button id="product-draft-check" type="button" class="da-btn da-btn-sm" hidden>İşlem sonucunu kontrol et</button>
    </div>
  </section>

  <p id="memberships-status" role="status" aria-live="polite" aria-atomic="true" class="da-status-text"></p><button id="memberships-refresh" type="button" hidden disabled>Üye listesini yenile</button>
  <div id="memberships" aria-describedby="memberships-status" aria-busy="false" class="da-list-container" style="grid-column:1/-1"></div>
`;
