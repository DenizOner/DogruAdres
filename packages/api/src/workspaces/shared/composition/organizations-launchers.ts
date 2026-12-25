// Kişisel konsol HTML parçası: organizations-launchers.ts
export const htmlPersonalOrgDrafts: string = `  <section id="organization-draft-panel" class="da-card">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6M9 12h6M9 15h4"/></svg>
      <h2 id="organization-draft-title" tabindex="-1" class="da-card-header-title"><span data-i18n="orgFormTitle">Yeni Şirket Oluştur — özel başvuru taslağı</span></h2>
    </div>
    <ol class="da-steps" aria-label="Başvuru adımları">
      <li id="org-step-1" aria-current="step"><span data-i18n="orgStep1">Başvuru bilgileri</span></li>
      <li id="org-step-2"><span data-i18n="orgStep2">Belge yükle ve kontrol et</span></li>
      <li id="org-step-3"><span data-i18n="orgStep3">Son kontrol ve gönderim</span></li>
    </ol>
    <p class="da-muted-note" data-i18n="orgIntro">Gerçek kişi ticari işletmesi ve tüzel şirket aynı başvuru yolunu kullanır. Bu aşama yalnız taslaktır: vergi levhası henüz yüklenmez, başvuru gönderilmez ve işletme/Owner/alışveriş yetkisi oluşmaz.</p>
    <form id="organization-draft-form" class="da-form">
    <div id="organization-step-panel-1">
      <label class="da-label"><span data-i18n="orgKind">İşletme türü</span>
        <select name="business_kind" required class="da-input">
          <option value="individual_business" data-i18n="orgKindIndividual">Gerçek kişi ticari işletmesi</option>
          <option value="legal_company" data-i18n="orgKindLegal">Tüzel şirket</option>
        </select>
      </label>
      <p id="organization-kind-hint" class="da-hint">Gerçek kişi ticari işletmesi: 10 haneli VKN veya 11 haneli TCKN kullanabilirsiniz.</p>
      <fieldset class="da-fieldset">
        <legend class="da-fieldset-legend"><span data-i18n="orgActivities">Faaliyet alanları (bir veya birkaçını seçin)</span></legend>
        <div class="da-checkbox-grid">
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="service_repair"> <span data-i18n="orgActService">Servis ve Onarım</span></label>
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="retail_store"> <span data-i18n="orgActRetail">Perakende Mağazası</span></label>
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="wholesale_distribution"> <span data-i18n="orgActWholesale">Toptancı / Distribütör</span></label>
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="manufacturing"> <span data-i18n="orgActManufacturing">Üretici</span></label>
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="fleet_operations"> <span data-i18n="orgActFleet">Filo / Kurumsal Araç İşletmecisi</span></label>
          <label class="da-checkbox-label"><input type="checkbox" name="declared_activities" value="insurance_claims"> <span data-i18n="orgActInsurance">Sigorta / Hasar Yönetimi</span></label>
        </div>
      </fieldset>
      <label class="da-label"><span data-i18n="orgPrimary">Ana faaliyet (işaretlediğiniz faaliyetlerden biri)</span>
        <select name="primary_activity" required class="da-input">
          <option value="" data-i18n="orgPrimaryChoose">Ana faaliyeti seçin</option>
          <option value="service_repair" data-i18n="orgActService">Servis ve Onarım</option>
          <option value="retail_store" data-i18n="orgActRetail">Perakende Mağazası</option>
          <option value="wholesale_distribution" data-i18n="orgActWholesale">Toptancı / Distribütör</option>
          <option value="manufacturing" data-i18n="orgActManufacturing">Üretici</option>
          <option value="fleet_operations" data-i18n="orgActFleet">Filo / Kurumsal Araç İşletmecisi</option>
          <option value="insurance_claims" data-i18n="orgActInsurance">Sigorta / Hasar Yönetimi</option>
        </select>
      </label>
      <p class="da-hint" data-i18n="orgActHint">Faaliyet seçimleri beyan niteliğindedir; doğrulanmadan indirim veya ticari yetki vermez.</p>
      <label class="da-label"><span data-i18n="orgLegalName">Resmî ticari unvan (taslak)</span><input class="da-input" name="legal_name" minlength="2" maxlength="200" required></label>
      <label class="da-label"><span data-i18n="orgSlug">Kısa [adres] adı (isteğe bağlı)</span><input class="da-input" name="requested_slug" minlength="3" maxlength="60" autocomplete="off" placeholder="örn. atlas-lojistik"></label>
      <p id="organization-slug-status" role="status" aria-live="polite" class="da-status-text"></p>
      <p class="da-hint" data-i18n="orgSlugHint">Çalışma alanı adresiniz dogruadres.net/organization/… biçiminde olur. Boş bırakırsanız resmî unvandan otomatik üretilir; onay anında doluysa sonuna numara eklenebilir.</p>
      <label class="da-label"><span data-i18n="orgPhone">İşletmenin sabit hattı (zorunlu; doğrulanmış değildir)</span><input class="da-input" name="landline_phone" type="tel" autocomplete="off" minlength="7" maxlength="40" required></label>
      <label class="da-label"><span id="organization-tax-label" data-i18n="orgTaxIndiv">Vergi Kimlik Numarası (10 hane VKN veya 11 hane TCKN)</span><input class="da-input" name="tax_identifier" pattern="[0-9]{10,11}" maxlength="11" minlength="10" autocomplete="off" aria-describedby="organization-tax-hint" placeholder="10 haneli VKN veya 11 haneli TCKN (başvuru gönderimi için zorunlu)"></label>
      <p id="organization-tax-hint" class="da-hint">Yalnızca rakam girin: 10 haneli VKN veya 11 haneli TCKN.</p>
      <button type="submit" class="da-btn da-btn-primary"><span data-i18n="orgSaveDraft">Taslağı kaydet</span></button>
      <button type="button" id="organization-step-to-document" class="da-btn"><span data-i18n="orgNextDocument">Devam et: Belge yükle ve kontrol et</span></button>
    </div>
    </form>
    <div id="organization-document-section" hidden>
      <div class="da-card da-card-inset" style="margin-top:1rem">
        <div class="da-card-header">
          <svg class="da-card-header-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <h3 class="da-card-header-title"><span data-i18n="orgDocTitle">Vergi levhası (başvuru belgesi)</span></h3>
        </div>
        <p class="da-muted-note" data-i18n="orgDocNote">PDF, JPEG veya PNG biçiminde, en fazla 10 MiB. İlk yüklemede virüs taraması ve güvenli önizleme hazırlanır; kontrol başarısızsa belge kabul edilmez. Dosya özel alanda saklanır; başvuru gönderilmeden işletme yetkisi verilmez.</p>
        <div id="organization-document-dropzone" class="da-dropzone" role="group" aria-label="Vergi levhası dosyası bırakma alanı">
          <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          <p data-i18n="orgDropzone">PDF, JPEG veya PNG dosyasını buraya sürükleyip bırakın ya da dosya seçicisini kullanın.</p>
          <label class="da-btn da-btn-sm"><span data-i18n="orgChooseFile">Belge dosyası seçin</span>
            <input type="file" id="organization-document-file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" style="position:absolute;width:1px;height:1px;opacity:0">
          </label>
          <button type="button" id="organization-document-upload" class="da-btn da-btn-primary da-btn-sm"><span data-i18n="orgUpload">Belgeyi yükle</span></button>
        </div>
        <p id="organization-document-status" role="status" aria-live="polite" class="da-status-text"></p>
        <div id="organization-document-info" class="da-info-box" hidden></div>
        <div class="da-action-row" style="margin-top:1rem;flex-wrap:wrap">
          <button type="button" id="organization-step-back-info" class="da-btn"><span data-i18n="orgBack">Geri</span></button>
          <button type="button" id="organization-step-to-review" class="da-btn"><span data-i18n="orgNextReview">Devam et: Son kontrol ve gönderim</span></button>
        </div>
      </div>
    </div>
    <div id="organization-step-panel-3" hidden>
      <div class="da-card da-card-inset" style="margin-top:1rem">
        <h3 class="da-card-header-title"><span data-i18n="orgReviewTitle">Son kontrol</span></h3>
        <p id="organization-review-summary" class="da-muted-note"></p>
        <div class="da-action-row" style="margin-top:1rem;flex-wrap:wrap">
          <button type="button" id="organization-step-back-document" class="da-btn"><span data-i18n="orgBack">Geri</span></button>
          <button type="button" id="organization-application-submit" class="da-btn da-btn-primary" hidden><span data-i18n="orgSubmitApp">Başvuruyu platform incelemesine gönder</span></button>
        </div>
      </div>
    </div>
    <p id="organization-draft-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div class="da-action-row" style="margin-top:1rem;flex-wrap:wrap">
      <button type="button" id="organization-draft-withdraw" class="da-btn da-btn-danger" hidden><span data-i18n="orgWithdraw">Seçili taslağı geri çek</span></button>
      <button type="button" id="organization-draft-new" class="da-btn"><span data-i18n="orgNewDraft">Yeni taslak</span></button>
      <button type="button" id="organization-draft-refresh" class="da-btn"><span data-i18n="orgRefresh">Taslaklarımı yenile</span></button>
    </div>
    <div id="organization-draft-list" class="da-list-container" style="margin-top:1rem"></div>
    <button id="organization-draft-more" type="button" class="da-btn da-btn-sm" hidden><span data-i18n="orgMore">Daha eski taslakları göster</span></button>
  </section>
`;

export const htmlPlatformPanels: string = `  <section id="platform-launcher-panel" class="da-card" hidden aria-labelledby="platform-launcher-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
      <h2 id="platform-launcher-title" class="da-card-header-title">Platform çalışma alanı başlatıcısı</h2>
    </div>
    <p class="da-muted-note">Yalnız yetkili olduğunuz platform işlevlerini sıralayın ve katlayın. Bu tercih yeni yetki vermez.</p>
    <p id="platform-launcher-status" role="status" aria-live="polite" class="da-status-text"></p>
    <ol id="platform-launcher-list" class="da-launcher-list"></ol>
    <button id="platform-launcher-reset" type="button" class="da-btn da-btn-sm" style="margin-top:.75rem">Standart düzeni geri yükle</button>
  </section>

  <section id="organization-review-panel" class="da-card" hidden>
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
      <h2 class="da-card-header-title">İncelenecek işletme başvuruları</h2>
    </div>
    <p class="da-muted-note">Yalnız açık platform organization.review görevi olan yetkili personel için gönderilmiş başvurular listelenir. Bu liste otomatik kuruluş veya mağaza yetkisi açmaz.</p>
    <p id="organization-review-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="organization-review-list" class="da-list-container"></div>
    <div class="da-action-row" style="margin-top:.75rem">
      <button id="organization-review-more" type="button" class="da-btn da-btn-sm" hidden>Daha eski başvuruları göster</button>
      <button id="organization-review-tab-active" type="button" class="da-btn da-btn-sm" aria-pressed="true">İnceleme Bekleyenler</button>
      <button id="organization-review-tab-processed" type="button" class="da-btn da-btn-sm" aria-pressed="false">İşlem Görmüş Başvurular</button>
      <button id="organization-review-refresh" type="button" class="da-btn da-btn-sm">Başvuru kuyruğunu yenile</button>
    </div>
  </section>

`;

export const htmlClosingEmailRecipient: string = `  <section id="platform-closing-email-link-panel" class="da-card" hidden aria-labelledby="platform-closing-email-link-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
      <h2 id="platform-closing-email-link-title" class="da-card-header-title">E-posta güvenlik bildirimi</h2>
    </div>
    <p class="da-muted-note">Bu bağlantı mağaza kapatma bildirimine aittir. Kendi güvenli hesabınızdan inceleyin; başka bir kişinin onayına gerek yoktur.</p>
    <button type="button" id="platform-closing-email-link-open" class="da-btn da-btn-primary">Kapatma bildirimini güvenle aç</button>
    <p id="platform-closing-email-link-status" role="status" aria-live="polite" class="da-status-text"></p>
  </section>
`;

export const htmlOrganizationsList: string = `  <div class="da-section-heading-row">
    <h2 id="organizations-title" tabindex="-1">Kuruluşlarım</h2>
  </div>
  <div id="organizations" class="da-list-container"></div>
`;

export const htmlOrganizationLauncherAndDetail: string = `  <div class="da-card da-card-compact">
    <form id="select-org" class="da-form da-form-inline">
      <label class="da-label da-label-inline">Kuruluş kimliği<input class="da-input" name="organization" required></label>
      <button class="da-btn da-btn-primary da-btn-sm">Kuruluş erişimini kontrol et</button>
    </form>
    <pre id="detail" class="da-pre"></pre>
  </div>

  <section id="company-launcher-panel" class="da-card" hidden aria-labelledby="company-launcher-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
      <h2 id="company-launcher-title" class="da-card-header-title">Şirket çalışma alanı başlatıcısı</h2>
    </div>
    <p class="da-muted-note">Yalnız mevcut, seçili kuruluşta yetkili olduğunuz işlevleri sıralayın ve katlayın. Bu tercih yeni yetki vermez.</p>
    <p id="company-launcher-move-help" class="da-muted-note">Sıralamak için aynı tutamacı fare veya dokunarak sürükleyin. Klavyede Tab ile tutamaca gelin, Boşluk veya Enter ile tutun, Yukarı/Aşağı oklarıyla taşıyın, Boşluk veya Enter ile bırakın. Escape ile iptal edin. Sürüklemeden sıralamak için Konum seç düğmesine, ardından istediğiniz sıraya tıklayın veya dokunun.</p>
    <p id="company-launcher-status" role="status" aria-live="polite" class="da-status-text"></p>
    <ol id="company-launcher-list" class="da-launcher-list"></ol>
    <button id="company-launcher-reset" type="button" class="da-btn da-btn-sm" style="margin-top:.75rem">Standart düzeni geri yükle</button>
  </section>
`;

export const htmlPlatformClosingPanels: string = `  <section id="platform-closing-panel" class="da-card da-card-warn" hidden aria-labelledby="platform-closing-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      <h2 id="platform-closing-title" class="da-card-header-title">Platform mağaza kapatma süreci</h2>
    </div>
    <p class="da-muted-note">Gerekçeli platform kararı yeni satışları derhal durdurur. Korunan Owner'lar gerekçeyi okuyabilir ve itiraz edebilir. E-posta bütün korunan Owner'lara gönderilir. En az bir doğrulanmış teslim veya dört denemeden sonra yöneticilere kalıcı uyarı ile 10+20 günlük itiraz süresi otomatik başlar. Owner onayı beklenmez. Kalıcı kapanış ve isim hakkı devri ayrı, henüz etkin değildir.</p>
    <p id="platform-closing-status" role="status" aria-live="polite" class="da-status-text"></p>
    <p id="platform-closing-mail-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="platform-closing-form" class="da-form">
      <label class="da-label">Mağaza<select name="seller_id" required class="da-input"></select></label>
      <label class="da-label">Gerekçe<textarea name="reason" class="da-textarea" minlength="10" maxlength="500" required rows="3"></textarea></label>
      <label class="da-checkbox-label da-checkbox-warn"><input name="confirmed" type="checkbox" required> Satışların hemen duracağını, e-posta denemeleri ve itiraz sayacının ayrı işleyeceğini anladım.</label>
      <button type="submit" class="da-btn da-btn-danger">Gerekçeli kapatma sürecini başlat</button>
    </form>
    <div class="da-action-row" style="margin-top:.5rem">
      <button type="button" id="platform-closing-refresh" class="da-btn da-btn-sm">Mağazaları yenile</button>
      <button type="button" id="platform-closing-more" class="da-btn da-btn-sm" hidden>Diğer mağazalar</button>
    </div>
  </section>

  <section id="platform-closing-review-panel" class="da-card" hidden aria-labelledby="platform-closing-review-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
      <h2 id="platform-closing-review-title" class="da-card-header-title">Bağımsız mağaza kapatma incelemesi</h2>
    </div>
    <p class="da-muted-note">Yalnız açık platform inceleme görevi ve güncel güçlü girişle gerekçeli karar verilebilir. Kapatmayı başlatan görevli aynı dosyayı karara bağlayamaz. Karar yeni satışları kendiliğinden açmaz.</p>
    <p id="platform-closing-review-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="platform-closing-review-list" class="da-list-container"></div>
    <div class="da-action-row" style="margin-top:.75rem">
      <button type="button" id="platform-closing-review-refresh" class="da-btn da-btn-sm">Dosyaları yenile</button>
      <button type="button" id="platform-closing-review-more" class="da-btn da-btn-sm" hidden>Diğer dosyalar</button>
    </div>
  </section>
`;

export const htmlCompanyModules: string = `  <section id="company-vehicles-panel" class="da-card" hidden aria-labelledby="company-vehicles-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
      <h2 id="company-vehicles-title" class="da-card-header-title">Araçlar (Şirket Filo Çalışma Alanı)</h2>
    </div>
    <p class="da-muted-note">Seçili şirketinize ait araç kayıtları kuruluş kapsamındadır; mağazası olmayan yetkili kuruluşlar da dahil olmak üzere tüm yetkili üyeler araç yönetebilir, Owner/Admin arşivleyebilir.</p>
    <div class="da-action-row" style="margin-bottom:.75rem">
      <label class="da-label" style="flex:1;min-width:14rem">Araç Ara
        <input id="company-vehicles-search" type="search" placeholder="Plaka, şasi no, marka, model veya not ara…" aria-label="Kurumsal araçlarda ara">
      </label>
      <label class="da-label" style="display:flex;align-items:center;gap:.35rem">
        <input id="company-vehicles-show-archived" type="checkbox"> Arşivlenenleri Göster
      </label>
      <button type="button" id="company-vehicles-create-open" class="da-btn da-btn-sm">Yeni Araç Ekle</button>
      <button type="button" id="company-vehicles-refresh" class="da-btn da-btn-sm">Yenile</button>
    </div>
    <p id="company-vehicles-status" role="status" aria-live="polite" class="da-status-text"></p>
    <ul id="company-vehicles-list" class="da-launcher-list" aria-live="polite"></ul>

    <div id="company-vehicle-detail-card" class="da-card da-card-inset" hidden aria-labelledby="company-vehicle-detail-title" style="margin-top:.75rem">
      <div class="da-card-header">
        <h3 id="company-vehicle-detail-title" class="da-card-header-title">Araç Detay Kartı</h3>
      </div>
      <dl id="company-vehicle-detail-fields" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.5rem 1rem;margin:.5rem 0"></dl>
      <div id="company-vehicle-contacts-section" class="da-card da-card-inset" style="margin:.75rem 0">
        <h4 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700">Bağlı Rehber Kişileri</h4>
        <p id="company-vehicle-contacts-status" role="status" aria-live="polite" class="da-status-text"></p>
        <ul id="company-vehicle-contacts-list" class="da-list-container" style="margin:.5rem 0"></ul>
        <form id="company-vehicle-contact-link-form" class="da-form da-form-inline" style="margin-top:.5rem">
          <label class="da-label">Rehber Kişisi
            <select id="company-vehicle-contact-select" name="contact_id" class="da-input" required></select>
          </label>
          <label class="da-label">Araç İlişkisi
            <select name="role_label" class="da-input">
              <option value="driver">Sürücü</option>
              <option value="owner">Araç Sahibi</option>
              <option value="manager">Filo Sorumlusu</option>
              <option value="contact">İlgili Kişi</option>
            </select>
          </label>
          <button type="submit" class="da-btn da-btn-sm da-btn-primary">Araca Bağla</button>
        </form>
      </div>
      <div id="company-vehicle-orders-section" class="da-card da-card-inset" style="margin:.75rem 0">
        <h4 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700">Satın Alma Geçmişi ve Sipariş Kalemi Ataması</h4>
        <p class="da-muted-note" style="margin:0 0 .5rem;font-size:.8125rem">Satın alma geçmişi yalnızca bu araca atanan sipariş kalemlerini gösterir; teknik parça uyumluluğu iddiası içermez.</p>
        <p id="company-vehicle-orders-status" role="status" aria-live="polite" class="da-status-text"></p>
        <ul id="company-vehicle-orders-list" class="da-list-container" style="margin:.5rem 0"></ul>
        <form id="company-vehicle-order-assign-form" class="da-form da-form-inline" style="margin-top:.5rem">
          <label class="da-label">Sipariş Kalemi
            <select id="company-vehicle-order-item-select" name="order_item_ref" class="da-input" required>
              <option value="">Atanabilir tamamlanmış sipariş kalemi yok</option>
            </select>
          </label>
          <label class="da-label">Adet
            <input name="quantity" type="number" min="1" value="1" required class="da-input" style="width:5rem">
          </label>
          <label class="da-label">Not
            <input name="notes" type="text" maxlength="300" placeholder="İsteğe bağlı not" class="da-input">
          </label>
          <button type="submit" class="da-btn da-btn-sm da-btn-primary">Araca Ata</button>
        </form>
      </div>
      <div id="company-vehicle-quotes-section" class="da-card da-card-inset" style="margin:.75rem 0">
        <h4 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700">Araç Teklifleri (Manuel)</h4>
        <p id="company-vehicle-quotes-status" role="status" aria-live="polite" class="da-status-text"></p>
        <ul id="company-vehicle-quotes-list" class="da-list-container" style="margin:.5rem 0"></ul>
        <form id="company-vehicle-quote-create-form" class="da-form da-card da-card-inset" hidden style="margin-top:.5rem" novalidate>
          <p id="company-vehicle-quote-form-error" role="alert" aria-live="assertive" class="da-status-text da-error-text"></p>
          <div class="da-form da-form-inline">
            <label class="da-label">Teklif Başlığı
              <input name="title" type="text" maxlength="160" required placeholder="Periyodik Bakım Teklifi" class="da-input">
            </label>
            <label class="da-label">Teklif Hedefi (Rehber Kişisi, İsteğe Bağlı)
              <select id="company-vehicle-quote-contact-select" name="recipient_contact_id" class="da-input">
                <option value="">Rehber kişisi seçilmedi</option>
              </select>
            </label>
            <label class="da-label">Hedef Adı (İsteğe Bağlı)
              <input name="recipient_name" type="text" maxlength="120" placeholder="Hedef adı" class="da-input">
            </label>
            <label class="da-label">Geçerlilik (İş Günü)
              <input name="validity_business_days" type="number" min="1" max="365" value="7" class="da-input" style="width:6.5rem">
            </label>
            <label class="da-label">Filigran Metni
              <input name="watermark_text" type="text" maxlength="24" placeholder="TASLAK" class="da-input" style="width:7rem">
            </label>
            <label class="da-label" style="display:flex;align-items:center;gap:.35rem">
              <input name="draft_watermark_enabled" type="checkbox" checked> Taslak Filigranı
            </label>
          </div>
          <div id="company-vehicle-quote-items-container" style="margin:.5rem 0;display:flex;flex-direction:column;gap:.4rem"></div>
          <div class="da-form da-form-inline">
            <label class="da-label" style="flex:1">Notlar (İsteğe Bağlı)
              <input name="notes" type="text" maxlength="1000" placeholder="Teslimat veya ödeme notu" class="da-input">
            </label>
            <button type="button" id="company-vehicle-quote-add-item" class="da-btn da-btn-sm">+ Kalem Ekle</button>
            <button type="submit" class="da-btn da-btn-sm da-btn-primary">Teklif Oluştur</button>
          </div>
        </form>
      </div>
      <div class="da-action-row">
        <button type="button" id="company-vehicle-detail-edit" class="da-btn da-btn-sm">Düzenle</button>
        <button type="button" id="company-vehicle-detail-delete" class="da-btn da-btn-sm da-btn-danger" hidden>Arşivle</button>
        <button type="button" id="company-vehicle-detail-close" class="da-btn da-btn-sm">Kapat</button>
      </div>
    </div>

    <form id="company-vehicle-form" class="da-form da-card da-card-inset" hidden style="margin-top:.75rem" novalidate>
      <h3 id="company-vehicle-form-title" class="da-section-subheading">Yeni Araç Ekle</h3>
      <p id="company-vehicle-form-error" role="alert" aria-live="assertive" class="da-status-text"></p>
      <label class="da-label">Plaka (ASCII A-Z, rakam, boşluk, tire)
        <input id="company-vehicle-plate" name="plate" type="text" maxlength="64" placeholder="34 ABC 123">
      </label>
      <p id="company-vehicle-plate-preview" class="da-hint" hidden></p>
      <label class="da-label">Şasi No / VIN (ASCII A-Z, rakam, ., /, -)
        <input id="company-vehicle-vin" name="vin" type="text" maxlength="128" placeholder="WVWZZZ3CZWE...">
      </label>
      <p id="company-vehicle-vin-preview" class="da-hint" hidden></p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.6rem">
        <label class="da-label">Marka
          <input id="company-vehicle-make" name="make" type="text" maxlength="100" placeholder="Ford">
        </label>
        <label class="da-label">Model
          <input id="company-vehicle-model" name="model" type="text" maxlength="100" placeholder="Focus">
        </label>
        <label class="da-label">Model Yılı (1886–2100)
          <input id="company-vehicle-year" name="model_year" type="text" inputmode="numeric" maxlength="4" placeholder="2020">
        </label>
      </div>
      <label class="da-label">Müşteri Notu / Etiket
        <input id="company-vehicle-label" name="label" type="text" maxlength="100" placeholder="Filo #4">
      </label>
      <div class="da-action-row">
        <button type="submit" id="company-vehicle-submit" class="da-btn da-btn-sm">Kaydet</button>
        <button type="button" id="company-vehicle-cancel" class="da-btn da-btn-sm">İptal</button>
      </div>
    </form>
  </section>

  <section id="company-contacts-panel" class="da-card" hidden aria-labelledby="company-contacts-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      <h2 id="company-contacts-title" class="da-card-header-title">Kuruluş Rehberi (Özel Kişi Kayıtları)</h2>
    </div>
    <p class="da-muted-note">Bu kuruluşa özel müşteri, tedarikçi ve çalışan kartlarıdır; diğer kuruluşlara veya genel kullanıcı profillerine otomatik bağlanmaz.</p>
    <p id="company-contacts-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="company-contact-form" class="da-form da-form-inline" style="margin-bottom:.75rem">
      <label class="da-label">Kart Türü
        <select class="da-input" name="card_kind" id="company-contact-kind">
          <option value="person">Gerçek kişi</option>
          <option value="company">Şirket / İşletme</option>
          <option value="unknown">Sınıflandırılmamış</option>
        </select>
      </label>
      <label class="da-label" id="company-contact-first-name-label">Ad<input class="da-input" name="first_name" maxlength="80"></label>
      <label class="da-label" id="company-contact-last-name-label">Soyad<input class="da-input" name="last_name" maxlength="80"></label>
      <label class="da-label" id="company-contact-legal-name-label" hidden>Ticari Unvan<input class="da-input" name="legal_name" maxlength="160"></label>
      <label class="da-label">Görünen Ad<input class="da-input" name="display_name" maxlength="160"></label>
      <label class="da-label">Tür
        <select class="da-input" name="contact_type" id="company-contact-type">
          <option value="customer">Müşteri</option>
          <option value="supplier">Tedarikçi</option>
          <option value="employee">Çalışan</option>
          <option value="other">Diğer</option>
        </select>
      </label>
      <label class="da-label">İş E-postası<input class="da-input" name="business_email" type="email"></label>
      <label class="da-label">İş Telefonu<input class="da-input" name="business_phone" maxlength="40"></label>
      <button type="submit" class="da-btn da-btn-primary da-btn-sm">Rehbere ekle</button>
      <button type="button" id="company-contact-cancel-edit" class="da-btn da-btn-sm" hidden>Düzenlemeyi İptal Et</button>
    </form>
    <div class="da-action-row" style="margin-bottom:.75rem">
      <label class="da-label">Ara
        <input class="da-input" id="company-contacts-search" type="search" maxlength="100" placeholder="Ad, e-posta, telefon, rol…">
      </label>
      <button type="button" id="company-contacts-search-btn" class="da-btn da-btn-sm">Ara</button>
      <button type="button" id="company-contacts-duplicates-btn" class="da-btn da-btn-sm">Tekrarlayanları Bul</button>
      <label class="da-label">CSV / Excel İçe Aktar
        <input class="da-input" id="company-contact-import-file" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
      </label>
    </div>
    <p id="company-contacts-import-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div id="company-contact-import-area" hidden></div>
    <div id="company-contacts-duplicates" hidden></div>
    <div id="company-contacts-list" class="da-list-container"></div>
  </section>

  <section id="company-inventory-panel" class="da-card" hidden aria-labelledby="company-inventory-title">
    <div class="da-card-header">
      <svg class="da-card-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
      <h2 id="company-inventory-title" class="da-card-header-title">İç Stok Yönetimi (Pazar Yeri Teklif Stoğundan Ayrı)</h2>
    </div>
    <p class="da-muted-note">Kuruluşunuzun kendi iç depo stoğudur. Pazar yeri tekliflerinden otomatik düşülmez; yalnızca açık ve gerekçeli manuel aktarımla mağaza teklifine aktarılır.</p>
    <p id="company-inventory-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="company-inventory-form" class="da-form da-form-inline" style="margin-bottom:.75rem">
      <label class="da-label">Stok Kodu (SKU)<input class="da-input" name="sku" maxlength="80" required></label>
      <label class="da-label">Ürün Adı<input class="da-input" name="title" maxlength="200" required></label>
      <label class="da-label">Birim
        <select class="da-input" name="unit">
          <option value="adet">Adet</option>
          <option value="kg">Kilogram (kg)</option>
          <option value="lt">Litre (lt)</option>
          <option value="m">Metre (m)</option>
          <option value="paket">Paket</option>
          <option value="kutu">Kutu</option>
        </select>
      </label>
      <label class="da-label">Başlangıç Miktarı<input class="da-input" name="quantity_on_hand" type="number" min="0" value="0" required></label>
      <label class="da-label">Depo / Raf<input class="da-input" name="warehouse_label" maxlength="120"></label>
      <button type="submit" class="da-btn da-btn-primary da-btn-sm">İç stoğa ekle</button>
    </form>
    <div id="company-inventory-list" class="da-list-container"></div>
  </section>
  <section id="company-quotes-panel" class="da-card" hidden aria-labelledby="company-quotes-title">
    <div class="da-card-header">
      <h2 id="company-quotes-title" class="da-card-header-title">Teklifler ve Teklif Ayarları (Manuel)</h2>
    </div>
    <p class="da-muted-note">Kuruluş genelindeki manuel teklifler, PDF/JPG dışa aktarım ve varsayılan geçerlilik (7 iş günü) / Taslak filigranı ayarları.</p>
    <p id="company-quote-settings-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="company-quote-settings-form" class="da-form da-form-inline" hidden style="margin-bottom:.75rem">
      <label class="da-label">Varsayılan Geçerlilik (İş Günü)
        <input class="da-input" name="default_validity_business_days" type="number" min="1" max="365" value="7" required style="width:6rem">
      </label>
      <label class="da-label" style="display:flex;align-items:center;gap:.4rem">
        <input name="default_draft_watermark" type="checkbox" checked> Taslaklarda kırmızı filigran göster
      </label>
      <label class="da-label">Filigran Metni
        <input class="da-input" name="watermark_text" type="text" maxlength="24" value="TASLAK" required style="width:8rem">
      </label>
      <button type="submit" class="da-btn da-btn-sm da-btn-primary">Ayarları Kaydet</button>
    </form>
    <h3 style="margin:.5rem 0 .25rem;font-size:.95rem">Kurumsal Bilgiler (Belgelerde Basılan Şirket Kimliği)</h3>
    <p id="company-quote-company-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="company-quote-company-form" class="da-form da-form-inline" hidden style="margin-bottom:.75rem">
      <label class="da-label">Resmî Ticari Unvan
        <input class="da-input" name="legal_name" type="text" maxlength="200" style="width:14rem">
      </label>
      <label class="da-label">Vergi Numarası
        <input class="da-input" name="tax_identifier" type="text" maxlength="11" inputmode="numeric" style="width:8rem">
      </label>
      <label class="da-label">Şirket Telefonu
        <input class="da-input" name="company_phone" type="text" maxlength="40" style="width:10rem">
      </label>
      <label class="da-label" style="flex:1">Resmî Şirket Adresi
        <input class="da-input" name="official_address" type="text" maxlength="500">
      </label>
      <button type="submit" class="da-btn da-btn-sm da-btn-primary">Kurumsal Bilgileri Kaydet</button>
    </form>
    <p id="company-quote-form-error" role="alert" aria-live="assertive" class="da-status-text da-error-text"></p>
    <form id="company-quote-create-form" class="da-form" novalidate hidden style="margin-bottom:.75rem">
      <div class="da-form da-form-inline">
        <label class="da-label">Teklif Hedefi (Rehber Kişisi)
          <select id="company-quote-contact-select" name="recipient_contact_id" class="da-input">
            <option value="">Rehber kişisi seçin</option>
          </select>
        </label>
        <label class="da-label">Hedef Adı (İsteğe Bağlı)
          <input name="recipient_name" type="text" maxlength="120" placeholder="Örn. ABC Lojistik" class="da-input">
        </label>
        <label class="da-label">Araç (İsteğe Bağlı)
          <select id="company-quote-vehicle-select" name="vehicle_id" class="da-input">
            <option value="">Araç seçilmedi</option>
          </select>
        </label>
        <label class="da-label">Teklif Başlığı
          <input name="title" type="text" maxlength="160" required placeholder="Kurumsal Bakım Teklifi" class="da-input">
        </label>
        <label class="da-label">Geçerlilik (İş Günü)
          <input name="validity_business_days" type="number" min="1" max="365" placeholder="Varsayılan" class="da-input" style="width:6.5rem">
        </label>
        <label class="da-label">Filigran Metni
          <input name="watermark_text" type="text" maxlength="24" placeholder="TASLAK" class="da-input" style="width:7rem">
        </label>
        <label class="da-label" style="display:flex;align-items:center;gap:.35rem">
          <input name="draft_watermark_enabled" type="checkbox" checked> Taslak Filigranı
        </label>
      </div>
      <div id="company-quote-items-container" style="margin:.5rem 0;display:flex;flex-direction:column;gap:.4rem">
        <div class="da-form da-form-inline da-quote-item-row">
          <label class="da-label">Kalem Açıklaması
            <input name="item_description" type="text" maxlength="200" required placeholder="Parça / Hizmet" class="da-input">
          </label>
          <label class="da-label">Parça Kodu
            <input name="part_code" type="text" maxlength="64" placeholder="İsteğe bağlı" class="da-input" style="width:7rem">
          </label>
          <label class="da-label">Adet
            <input name="quantity" type="number" min="1" value="1" required class="da-input" style="width:5rem">
          </label>
          <label class="da-label">Birim Fiyat (TL)
            <input name="unit_price_tl" type="text" inputmode="decimal" value="0" required class="da-input" style="width:7rem">
          </label>
          <label class="da-label">KDV (%)
            <select name="tax_rate_bps" class="da-input" style="width:5.5rem">
              <option value="2000" selected>%20</option>
              <option value="1000">%10</option>
              <option value="100">%1</option>
              <option value="0">%0</option>
            </select>
          </label>
        </div>
      </div>
      <div class="da-form da-form-inline">
        <label class="da-label" style="flex:1">Notlar (İsteğe Bağlı)
          <input name="notes" type="text" maxlength="1000" placeholder="Teslimat veya ödeme notu" class="da-input">
        </label>
        <button type="button" id="company-quote-add-item" class="da-btn da-btn-sm">+ Kalem Ekle</button>
        <button type="submit" class="da-btn da-btn-sm da-btn-primary">Teklif Oluştur</button>
      </div>
    </form>
    <p id="company-quote-edit-error" role="alert" aria-live="assertive" class="da-status-text da-error-text"></p>
    <form id="company-quote-edit-form" class="da-card da-card-inset da-form" novalidate hidden style="margin-bottom:.75rem">
      <h3 id="company-quote-edit-title" style="margin:0 0 .5rem;font-size:.95rem">Teklifi Düzenle (Yeni Taslak Sürüm)</h3>
      <div class="da-form da-form-inline">
        <label class="da-label">Başlık
          <input name="title" type="text" maxlength="160" required class="da-input">
        </label>
        <label class="da-label">Teklif Hedefi (Rehber Kişisi)
          <select id="company-quote-edit-contact-select" name="recipient_contact_id" class="da-input"></select>
        </label>
        <label class="da-label">Araç
          <select id="company-quote-edit-vehicle-select" name="vehicle_id" class="da-input"></select>
        </label>
        <label class="da-label">Hedef Adı
          <input name="recipient_name" type="text" maxlength="120" class="da-input">
        </label>
        <label class="da-label">Geçerlilik (İş Günü)
          <input name="validity_business_days" type="number" min="1" max="365" required class="da-input" style="width:6.5rem">
        </label>
        <label class="da-label" style="display:flex;align-items:center;gap:.35rem">
          <input name="renew_validity" type="checkbox"> Geçerliliği bugün itibarıyla yenile
        </label>
        <label class="da-label">Filigran Metni
          <input name="watermark_text" type="text" maxlength="24" required class="da-input" style="width:7rem">
        </label>
        <label class="da-label" style="display:flex;align-items:center;gap:.35rem">
          <input name="draft_watermark_enabled" type="checkbox"> Taslak Filigranı
        </label>
      </div>
      <div id="company-quote-edit-items-container" style="margin:.5rem 0;display:flex;flex-direction:column;gap:.4rem"></div>
      <div class="da-form da-form-inline">
        <label class="da-label" style="flex:1">Notlar
          <input name="notes" type="text" maxlength="1000" class="da-input">
        </label>
        <button type="button" id="company-quote-edit-add-item" class="da-btn da-btn-sm">+ Kalem Ekle</button>
        <button type="submit" class="da-btn da-btn-sm da-btn-primary">Yeni Sürüm Kaydet</button>
        <button type="button" id="company-quote-edit-cancel" class="da-btn da-btn-sm">Vazgeç</button>
      </div>
    </form>
    <p id="company-quote-send-error" role="alert" aria-live="assertive" class="da-status-text da-error-text"></p>
    <form id="company-quote-send-form" class="da-card da-card-inset da-form" novalidate hidden style="margin-bottom:.75rem">
      <div class="da-form da-form-inline">
        <strong id="company-quote-send-label">Teklif Gönderim Kaydı</strong>
        <label class="da-label">Gönderim Alıcısı (İsteğe Bağlı)
          <select id="company-quote-send-contact-select" name="recipient_contact_id" class="da-input"></select>
        </label>
        <button type="button" id="company-quote-send-new-contact-toggle" class="da-btn da-btn-sm">+ Yeni Rehber Kişisi</button>
        <label class="da-label">Gönderim Alıcısı Adı
          <input name="recipient_name" type="text" maxlength="120" required placeholder="Alıcı adı girin" class="da-input">
        </label>
        <label class="da-label">Kanal
          <select name="recipient_channel" class="da-input">
            <option value="manual">Manuel</option>
            <option value="email">E-posta</option>
            <option value="phone">Telefon</option>
            <option value="whatsapp">WhatsApp</option>
          </select>
        </label>
        <button type="submit" class="da-btn da-btn-sm da-btn-primary">Gönderimi Kaydet</button>
        <button type="button" id="company-quote-send-cancel" class="da-btn da-btn-sm">Vazgeç</button>
      </div>
      <div id="company-quote-send-new-contact-panel" hidden class="da-form da-form-inline" style="margin-top:.5rem;padding-top:.5rem;border-top:1px solid var(--da-border,#ddd)">
        <label class="da-label">Yeni Kişi Adı
          <input name="new_contact_display_name" type="text" maxlength="160" placeholder="Ad Soyad / Firma" class="da-input">
        </label>
        <label class="da-label">Tür
          <select name="new_contact_type" class="da-input">
            <option value="customer">Müşteri</option>
            <option value="supplier">Tedarikçi</option>
            <option value="employee">Çalışan</option>
            <option value="other">Diğer</option>
          </select>
        </label>
        <label class="da-label">İş E-postası
          <input name="new_contact_email" type="email" class="da-input">
        </label>
        <label class="da-label">İş Telefonu
          <input name="new_contact_phone" type="text" maxlength="40" class="da-input">
        </label>
        <button type="button" id="company-quote-send-new-contact-save" class="da-btn da-btn-sm da-btn-primary">Rehbere Kaydet ve Seç</button>
        <button type="button" id="company-quote-send-new-contact-cancel" class="da-btn da-btn-sm">İptal</button>
        <span id="company-quote-send-new-contact-status" role="status" aria-live="polite" class="da-status-text"></span>
      </div>
    </form>
    <p id="company-quotes-status" role="status" aria-live="polite" class="da-status-text"></p>
    <ul id="company-quotes-list" class="da-launcher-list" aria-live="polite"></ul>
  </section>
`;
export const htmlOrganizationsLaunchers: string =
  htmlPersonalOrgDrafts +
  htmlPlatformPanels +
  htmlClosingEmailRecipient +
  htmlOrganizationsList +
  htmlOrganizationLauncherAndDetail +
  htmlPlatformClosingPanels +
  htmlCompanyModules;
