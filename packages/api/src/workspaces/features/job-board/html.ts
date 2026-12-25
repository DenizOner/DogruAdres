/** Job Board workspace surfaces. APIs remain the authority for every operation. */
export const htmlJobBoardPersonal: string = `  <section id="personal-job-board-panel" class="da-card" hidden aria-labelledby="personal-job-board-title">
    <div class="da-card-header"><h2 id="personal-job-board-title" class="da-card-header-title">İş İlanları Panosu</h2></div>
    <p class="da-muted-note">Yayımlanmış ilanların sınırlı önizlemesini görüntüleyebilir, aday profilinizi düzenleyebilirsiniz. Tam ilan ayrıntısı ve başvuru için ayrıca gerçek kişi kimlik doğrulaması gerekir.</p>
    <p id="personal-job-board-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="personal-job-search-form" class="da-form da-form-inline">
      <label class="da-label">İlanlarda ara<input class="da-input" name="q" type="search" maxlength="120" placeholder="Pozisyon, özet veya konum"></label>
      <button type="submit" class="da-btn da-btn-primary da-btn-sm">İlanları ara</button>
      <button type="button" id="personal-job-search-refresh" class="da-btn da-btn-sm">Yenile</button>
    </form>
    <div id="personal-job-listings" class="da-list-container" aria-live="polite"></div>
    <section id="personal-job-detail" class="da-card da-card-inset" hidden aria-labelledby="personal-job-detail-title">
      <h3 id="personal-job-detail-title" class="da-card-header-title">İlan ayrıntısı</h3>
      <div id="personal-job-detail-body"></div>
      <p id="personal-job-detail-status" role="status" aria-live="polite" class="da-status-text"></p>
      <button type="button" id="personal-job-apply" class="da-btn da-btn-primary" disabled>Bu ilana başvur</button>
    </section>
    <section id="personal-job-profile" class="da-card da-card-inset" aria-labelledby="personal-job-profile-title">
      <h3 id="personal-job-profile-title" class="da-card-header-title">Aday profilim</h3>
      <p class="da-muted-note">Profiliniz kişisel hesabınıza aittir. Şirketler, yalnızca ilgili ilana yaptığınız başvuru üzerinden başvuru anındaki profil sürümünü görebilir.</p>
      <form id="personal-job-profile-form" class="da-form">
        <label class="da-label">Kısa profil özeti<textarea class="da-input" name="summary" maxlength="2000" rows="3"></textarea></label>
        <label class="da-checkbox-label"><input type="checkbox" name="no_prior_experience" value="true"> Daha önce iş deneyimim olmadı</label>
        <div id="personal-job-employment-rows"></div>
        <div class="da-action-row">
          <button type="button" id="personal-job-employment-add" class="da-btn da-btn-sm">İş deneyimi ekle</button>
          <button type="submit" class="da-btn da-btn-primary">Aday profilimi kaydet</button>
        </div>
      </form>
      <p id="personal-job-profile-status" role="status" aria-live="polite" class="da-status-text"></p>
    </section>
  </section>`;

export const htmlJobBoardOrganization: string = `  <section id="company-job-board-panel" class="da-card" hidden aria-labelledby="company-job-board-title">
    <div class="da-card-header"><h2 id="company-job-board-title" class="da-card-header-title">İş İlanları ve Başvurular</h2></div>
    <p class="da-muted-note">İlan yayımlanmadan önce platform incelemesinden geçer. İK (İnsan Kaynakları) modülünün etkinleştirilmesi gerekmez; erişim şirket üyeliği ve bu modüle özel izinlerle kontrol edilir.</p>
    <p id="company-job-board-status" role="status" aria-live="polite" class="da-status-text"></p>
    <form id="company-job-listing-form" class="da-form">
      <input type="hidden" name="listing_id">
      <input type="hidden" name="expected_version" value="0">
      <label class="da-label">Pozisyon başlığı<input class="da-input" name="title" maxlength="160" required></label>
      <label class="da-label">Kısa özet<textarea class="da-input" name="summary" maxlength="500" rows="2" required></textarea></label>
      <label class="da-label">İlan açıklaması<textarea class="da-input" name="description" maxlength="12000" rows="5" required></textarea></label>
      <div class="da-form da-form-inline">
        <label class="da-label">Çalışma türü<select class="da-input" name="employment_type" required>
          <option value="full_time">Tam zamanlı</option><option value="part_time">Yarı zamanlı</option>
          <option value="contract">Sözleşmeli</option><option value="temporary">Geçici</option><option value="internship">Staj</option>
        </select></label>
        <label class="da-label">Çalışma yeri<select class="da-input" name="workplace_type" required>
          <option value="on_site">İş yerinde</option><option value="hybrid">Hibrit</option><option value="remote">Uzaktan</option>
        </select></label>
        <label class="da-label">Konum<input class="da-input" name="location" maxlength="160" required placeholder="İl / ilçe"></label>
      </div>
      <div class="da-action-row">
        <button type="submit" id="company-job-listing-save" class="da-btn da-btn-primary">Taslak ilan oluştur</button>
        <button type="button" id="company-job-listing-cancel" class="da-btn" hidden>Vazgeç</button>
      </div>
    </form>
    <div class="da-action-row">
      <button type="button" id="company-job-listing-refresh" class="da-btn da-btn-sm">İlanları yenile</button>
    </div>
    <div id="company-job-listings" class="da-list-container"></div>
    <section id="company-job-applications" class="da-card da-card-inset" hidden aria-labelledby="company-job-applications-title">
      <h3 id="company-job-applications-title" class="da-card-header-title">İlana gelen başvurular</h3>
      <p id="company-job-applications-status" role="status" aria-live="polite" class="da-status-text"></p>
      <div id="company-job-applications-list"></div>
    </section>
    <section id="company-job-permissions" class="da-card da-card-inset" hidden aria-labelledby="company-job-permissions-title">
      <h3 id="company-job-permissions-title" class="da-card-header-title">İş İlanları Yetkileri</h3>
      <p class="da-muted-note">Bu bölüm İnsan Kaynakları modülünden bağımsızdır. Yalnızca korunan Owner, standart şirket yetki gruplarına İş İlanları izinleri ekleyebilir. Mevcut diğer modül izinleri korunur.</p>
      <p id="company-job-permissions-status" role="status" aria-live="polite" class="da-status-text"></p>
      <div id="company-job-permission-groups" class="da-list-container"></div>
      <form id="company-job-permission-create" class="da-form da-card da-card-inset">
        <h4>Yeni yetki grubu</h4>
        <label class="da-label">Grup adı<input class="da-input" name="name" maxlength="120" required></label>
        <fieldset class="da-fieldset">
          <legend>Verilecek İş İlanları izinleri</legend>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.listings.manage"> İlan oluşturma, düzenleme ve incelemeye gönderme</label>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.applications.read"> İlan başvurularını görüntüleme</label>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.applications.manage"> Başvuru durumunu yönetme</label>
        </fieldset>
        <button type="submit" class="da-btn da-btn-primary">Yetki grubunu oluştur</button>
      </form>
      <form id="company-job-permission-edit" class="da-form da-card da-card-inset">
        <h4>Mevcut yetki grubunu düzenle</h4>
        <label class="da-label">Grup<select class="da-input" name="group_id" required><option value="">Grup seçin</option></select></label>
        <label class="da-label">Grup adı<input class="da-input" name="name" maxlength="120" required></label>
        <fieldset class="da-fieldset">
          <legend>İş İlanları izinleri</legend>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.listings.manage"> İlan oluşturma, düzenleme ve incelemeye gönderme</label>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.applications.read"> İlan başvurularını görüntüleme</label>
          <label class="da-checkbox-label"><input type="checkbox" name="job_action" value="job.applications.manage"> Başvuru durumunu yönetme</label>
        </fieldset>
        <button type="submit" class="da-btn da-btn-primary">Grup izinlerini kaydet</button>
      </form>
      <form id="company-job-permission-member" class="da-form da-card da-card-inset">
        <h4>Üyeyi yetki grubuna ekle / çıkar</h4>
        <label class="da-label">Yetki grubu<select class="da-input" name="group_id" required><option value="">Grup seçin</option></select></label>
        <label class="da-label">Etkin şirket üyesi<select class="da-input" name="membership_id" required><option value="">Üye seçin</option></select></label>
        <label class="da-label">İşlem<select class="da-input" name="change"><option value="add">Gruba ekle</option><option value="remove">Gruptan çıkar</option></select></label>
        <button type="submit" class="da-btn">Üyelik değişikliğini kaydet</button>
      </form>
    </section>
  </section>`;

export const htmlJobBoardPlatform: string = `  <section id="platform-job-board-panel" class="da-card" hidden aria-labelledby="platform-job-board-title">
    <div class="da-card-header"><h2 id="platform-job-board-title" class="da-card-header-title">İş İlanları Moderasyonu</h2></div>
    <p class="da-muted-note">İlan kararları, güncel ve güçlü doğrulama gerektiren platform personeli göreviyle denetlenir. Şirket üyeliği bu ekran için yeterli değildir.</p>
    <p id="platform-job-board-status" role="status" aria-live="polite" class="da-status-text"></p>
    <div class="da-action-row"><button type="button" id="platform-job-board-refresh" class="da-btn da-btn-sm">Kuyruğu yenile</button></div>
    <div id="platform-job-board-queue" class="da-list-container"></div>
  </section>`;
