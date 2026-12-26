export const htmlPersonalJobs: string = `
  <section id="job-candidate-panel" class="da-card" hidden aria-labelledby="job-candidate-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <h2 id="job-candidate-title" class="da-card-header-title">İş İlanları</h2>
      <button id="job-candidate-refresh" type="button" class="da-btn da-btn-sm">İlanları yenile</button>
    </div>
    <p id="job-candidate-status" class="da-status-text" role="status" aria-live="polite"></p>
    <p class="da-muted-note">E-postası doğrulanmış kullanıcılar ilanların izin verilen önizlemesini görebilir. Tam ilan içeriği ve başvuru için gerçek kişi kimliği doğrulaması zorunludur. Telefon numarası başvuru sırasında zorunludur; numaranın kaydedilmiş olması sahipliğinin doğrulandığı anlamına gelmez.</p>
    <div id="job-candidate-list" class="da-list"></div>
    <hr>
    <p class="da-muted-note">Aday profili ve başvuru kaydı şimdilik kapalıdır. İş geçmişi gibi kişisel veriler, saklama ve silme politikası onaylanıp uygulanmadan kaydedilmez. Tam ilan içeriği ve başvuru ise güvenilir gerçek kişi kimliği doğrulaması etkinleştirilince açılacaktır.</p>
  </section>
`

export const htmlOrganizationJobs: string = `
  <section id="job-organization-panel" class="da-card" hidden aria-labelledby="job-organization-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <h2 id="job-organization-title" class="da-card-header-title">İş İlanları Yönetimi</h2>
      <button id="job-organization-refresh" type="button" class="da-btn da-btn-sm">İlanları yenile</button>
    </div>
    <p class="da-muted-note">Bu bölüm aktif ve platform tarafından onaylanmış kuruluş üyelerine açıktır. İlan yönetimi HR modülünden bağımsızdır. Yeni ilanlar platform moderatörünün onayından sonra yayımlanır. Yayımlanmış ilandaki içerik değişiklikleri yeniden moderasyona gönderilir.</p>
    <p id="job-organization-status" class="da-status-text" role="status" aria-live="polite"></p>
    <div id="job-organization-list" class="da-list"></div>
    <hr>
    <h3 id="job-organization-form-title">Yeni ilan oluştur</h3>
    <form id="job-organization-form" class="da-form">
      <label class="da-label">Pozisyon başlığı<input id="job-org-title" name="title" required maxlength="160" class="da-input"></label>
      <label class="da-label">Kısa özet<textarea id="job-org-summary" name="summary" required maxlength="500" rows="2" class="da-input"></textarea></label>
      <label class="da-label">İlan açıklaması<textarea id="job-org-description" name="description" required maxlength="12000" rows="6" class="da-input"></textarea></label>
      <label class="da-label">Çalışma biçimi
        <select id="job-org-employment-type" name="employment_type" class="da-input">
          <option value="full_time">Tam zamanlı</option>
          <option value="part_time">Yarı zamanlı</option>
          <option value="contract">Sözleşmeli</option>
          <option value="temporary">Geçici</option>
          <option value="internship">Staj</option>
        </select>
      </label>
      <label class="da-label">Çalışma yeri modeli
        <select id="job-org-workplace-type" name="workplace_type" class="da-input">
          <option value="on_site">İş yerinde</option>
          <option value="hybrid">Hibrit</option>
          <option value="remote">Uzaktan</option>
        </select>
      </label>
      <label class="da-label">Konum<input id="job-org-location" name="location" required maxlength="160" class="da-input"></label>
      <input id="job-org-listing-id" type="hidden">
      <input id="job-org-version" type="hidden">
      <div class="da-action-row">
        <button type="submit" class="da-btn da-btn-primary">Taslak ilanı kaydet</button>
        <button id="job-org-cancel-edit" type="button" class="da-btn da-btn-sm" hidden>Düzenlemeyi iptal et</button>
      </div>
    </form>
    <div id="job-organization-applications" class="da-list"></div>
    <section id="job-permission-panel" class="da-card da-card-inset" hidden aria-labelledby="job-permission-title">
      <h3 id="job-permission-title">İş İlanları Yetki Grupları</h3>
      <p class="da-muted-note">Yalnızca korunan Owner bu izinleri düzenleyebilir. İzinler, mevcut kuruluş gruplarına atanır; kişisel izin istisnaları Job Board hassas işlemlerini açmaz.</p>
      <form id="job-permission-create-form" class="da-form">
        <label class="da-label">Yeni grup adı<input id="job-permission-create-name" maxlength="120" required class="da-input"></label>
        <p class="da-muted-note">Yeni gruba verilecek Job Board yetkileri:</p>
        <div id="job-permission-create-actions"></div>
        <button type="submit" class="da-btn da-btn-sm">Yetki grubunu oluştur</button>
      </form>
      <hr>
      <form id="job-permission-edit-form" class="da-form">
        <label class="da-label">Mevcut grup<select id="job-permission-edit-group" class="da-input" required></select></label>
        <p class="da-muted-note">Seçili grubun Job Board yetkileri:</p>
        <div id="job-permission-edit-actions"></div>
        <button type="submit" class="da-btn da-btn-sm">Grup yetkilerini kaydet</button>
      </form>
      <form id="job-permission-member-form" class="da-form">
        <label class="da-label">Grup<select id="job-permission-member-group" class="da-input" required></select></label>
        <label class="da-label">Aktif kuruluş üyesi<select id="job-permission-member" class="da-input" required></select></label>
        <label class="da-label">İşlem<select id="job-permission-member-change" class="da-input"><option value="add">Gruba ekle</option><option value="remove">Gruptan çıkar</option></select></label>
        <button type="submit" class="da-btn da-btn-sm">Üyelik yetkisini uygula</button>
      </form>
      <p id="job-permission-status" class="da-status-text" role="status" aria-live="polite"></p>
    </section>
  </section>
`

export const htmlPlatformJobs: string = `
  <section id="job-moderation-panel" class="da-card" hidden aria-labelledby="job-moderation-title" style="grid-column:1/-1">
    <div class="da-card-header">
      <h2 id="job-moderation-title" class="da-card-header-title">İş İlanları Platform Moderasyonu</h2>
      <button id="job-moderation-refresh" type="button" class="da-btn da-btn-sm">İnceleme kuyruğunu yenile</button>
    </div>
    <p class="da-muted-note">Yalnızca job.moderate görevi verilmiş ve güçlü oturumu güncel platform görevlileri işlem yapabilir. Onay yayımlar; ret, askıya alma ve kaldırma işlemleri gerekçe gerektirir.</p>
    <p id="job-moderation-status" class="da-status-text" role="status" aria-live="polite"></p>
    <div id="job-moderation-list" class="da-list"></div>
  </section>
`
