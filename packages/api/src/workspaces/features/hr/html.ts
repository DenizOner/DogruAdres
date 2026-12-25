// Şirket çalışma alanı HTML parçası: insan kaynakları (İK) paneli.
// Çalışan kartı Rehber ortak kişi kaydına bağlanır; giriş hesabı oluşturulmaz.
export const htmlHrOrg: string = `  <section id="hr-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">İnsan Kaynakları</h3>
    <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Çalışan kartları şirket Rehberi'ndeki ortak kişi kaydına bağlanır. Hesabı olmayan çalışan için giriş hesabı oluşturulmaz. Ücret ve özel belgelere yalnız ilgili izni olan kişiler erişir.</p>
    <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem">
      <form id="hr-create-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>Rehber kişisi<select id="hr-contact-id" name="org_contact_id" required><option value="">Rehber kişisi seçin</option></select></label>
        <label>Kişi ara<input id="hr-contact-filter" name="contact_filter" maxlength="120" autocomplete="off" placeholder="Ad, mahlas, e-posta veya telefon"></label>
        <label>Çalışan numarası<input id="hr-employee-number" name="employee_number" maxlength="64" required autocomplete="off"></label>
        <button type="submit">Çalışan ekle</button>
      </form>
      <button type="button" id="hr-refresh">Listeyi yenile</button>
    </div>
    <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem">
      <form id="hr-dept-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>Departman adı<input id="hr-dept-name" name="name" maxlength="120" required autocomplete="off"></label>
        <button type="submit">Departman ekle</button>
      </form>
      <form id="hr-title-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>Unvan adı<input id="hr-title-name" name="name" maxlength="120" required autocomplete="off"></label>
        <button type="submit">Unvan ekle</button>
      </form>
      <form id="hr-leave-type-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>İzin türü adı<input id="hr-leave-type-name" name="name" maxlength="120" required autocomplete="off"></label>
        <label>Birim<select id="hr-leave-type-unit" name="unit"><option value="days">Gün</option><option value="hours">Saat</option></select></label>
        <label id="hr-leave-type-mpd-wrap">1 gün kaç dakika?<input id="hr-leave-type-mpd" name="minutes_per_day" type="number" min="1" max="1440" step="1" autocomplete="off"></label>
        <label style="display:inline-flex;gap:.25rem;align-items:center">Ücretli<input id="hr-leave-type-paid" name="paid" type="checkbox" checked></label>
        <button type="submit">İzin türü ekle</button>
      </form>
      <form id="hr-archive-list-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>Tür<select id="hr-archive-kind" name="archive_kind"><option value="department">Departman</option><option value="title">Unvan</option></select></label>
        <label>Liste öğesi<select id="hr-archive-id" name="archive_id" required><option value="">Öğe seçin</option></select></label>
        <button type="submit">Arşive kaldır</button>
      </form>
      <form id="hr-rename-list-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.5rem">
        <label>Tür<select id="hr-rename-kind" name="rename_kind"><option value="department">Departman</option><option value="title">Unvan</option></select></label>
        <label>Liste öğesi<select id="hr-rename-id" name="rename_id" required><option value="">Öğe seçin</option></select></label>
        <label>Yeni ad<input id="hr-rename-name" name="rename_name" maxlength="120" required autocomplete="off"></label>
        <button type="submit">Yeniden adlandır</button>
      </form>
    </div>
    <form id="hr-search-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-bottom:.5rem">
      <label>Çalışan ara (ad, mahlas, numara, e-posta, telefon)<input id="hr-search" name="search" maxlength="120" autocomplete="off"></label>
      <button type="submit">Ara</button>
      <button type="button" id="hr-search-clear">Aramayı temizle</button>
    </form>
    <div id="hr-employees" aria-busy="false"></div>
    <div style="display:flex;gap:.5rem;margin-top:.5rem">
      <button type="button" id="hr-prev" disabled>Önceki sayfa</button>
      <button type="button" id="hr-next" disabled>Sonraki sayfa</button>
    </div>
    <p id="hr-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    <div id="hr-detail" hidden style="margin-top:.75rem;border-top:1px solid var(--da-line-light);padding-top:.75rem">
      <h4 style="margin:0 0 .5rem;font-size:.875rem;font-weight:700;color:var(--da-ink)">Çalışan detayı</h4>
      <div id="hr-detail-body" style="font-size:.875rem;color:var(--da-ink)"></div>
      <form id="hr-period-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>İstihdam başlangıcı<input id="hr-period-start" name="start_date" type="date" required></label>
        <label>Departman (isteğe bağlı)<select id="hr-period-department" name="department_id"><option value="">(seçme)</option></select></label>
        <label>Unvan (isteğe bağlı)<select id="hr-period-title" name="title_id"><option value="">(seçme)</option></select></label>
        <label>Çalışma türü (şirket etiketi, isteğe bağlı)<input id="hr-period-worktype" name="work_type" maxlength="80" autocomplete="off"></label>
        <label>İş yeri / mağaza (isteğe bağlı)<select id="hr-period-store" name="store_id"><option value="">(bağlama)</option></select></label>
        <button type="submit">Dönem aç</button>
      </form>
      <form id="hr-leave-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>İzin türü<select id="hr-leave-type" name="leave_type_id" required></select></label>
        <label>Başlangıç<input id="hr-leave-start" name="starts_at" type="date" required></label>
        <label>Bitiş<input id="hr-leave-end" name="ends_at" type="date" required></label>
        <span id="hr-leave-unit-hint" style="font-size:.8125rem;color:var(--da-ink-muted)" aria-live="polite"></span>
        <label id="hr-leave-half-wrap">Yarım gün<select id="hr-leave-half" name="half_day"><option value="">Yok</option><option value="first">İlk yarı</option><option value="second">İkinci yarı</option></select></label>
        <label id="hr-leave-minutes-wrap" hidden>Miktar (dakika)<input id="hr-leave-minutes" name="minutes" type="number" min="1" max="1440" step="1"></label>
        <label>Talep gerekçesi<input id="hr-leave-reason" name="reason" maxlength="1000" autocomplete="off"></label>
        <button type="submit">İzin talebi oluştur</button>
      </form>
      <form id="hr-link-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Kişi kimliği (daprs_…)<input id="hr-link-person" name="person_id" maxlength="128" required autocomplete="off"></label>
        <button type="submit">Hesabımı bu çalışan kartına bağla</button>
      </form>
      <form id="hr-close-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Dönem kimliği<input id="hr-close-period" name="period_id" maxlength="128" required autocomplete="off"></label>
        <label>Ayrılış tarihi<input id="hr-close-date" name="end_date" type="date" required></label>
        <button type="submit">Dönemi kapat</button>
      </form>
      <form id="hr-comp-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Tutar (kuruş)<input id="hr-comp-amount" name="amount_minor" type="number" min="1" step="1" required></label>
        <label>Para birimi<input id="hr-comp-currency" name="currency" maxlength="3" value="TRY" required></label>
        <label>Nitelik<select id="hr-comp-kind" name="kind"><option value="gross">Brüt</option><option value="net">Net</option></select></label>
        <label>Ücret bazı<select id="hr-comp-basis" name="basis"><option value="monthly">Aylık</option><option value="hourly">Saatlik</option><option value="daily">Günlük</option><option value="weekly">Haftalık</option></select></label>
        <label>Geçerlilik başlangıcı<input id="hr-comp-from" name="effective_from" type="date" required></label>
        <button type="submit">Ücret kaydı ekle</button>
      </form>
      <form id="hr-balance-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>İzin türü<select id="hr-balance-type" name="leave_type_id" required></select></label>
        <label>İşlem<select id="hr-balance-kind" name="kind"><option value="grant">Bakiye tanımla</option><option value="adjustment">Düzeltme</option></select></label>
        <label id="hr-balance-amount-label">Miktar<input id="hr-balance-amount" name="amount_value" type="number" step="any" required></label>
        <span id="hr-balance-unit-hint" style="font-size:.8125rem;color:var(--da-ink-muted)" aria-live="polite"></span>
        <label>Gerekçe<input id="hr-balance-reason" name="reason" maxlength="1000" required autocomplete="off"></label>
        <button type="submit">Bakiyeyi kaydet</button>
      </form>
      <form id="hr-doc-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Belge başlığı<input id="hr-doc-title" name="title" maxlength="200" required autocomplete="off"></label>
        <label>Kategori<select id="hr-doc-category" name="category"><option value="contract">Sözleşme</option><option value="certificate">Belge</option><option value="policy_ack">Politika onayı</option><option value="other">Diğer</option></select></label>
        <label>Belge dosyası (PDF/JPG/PNG, en çok 10 MB)<input id="hr-doc-file" name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" required></label>
        <label>Dönem (isteğe bağlı)<select id="hr-doc-period" name="employment_period_id"><option value="">(bağlama)</option></select></label>
        <label>Geçerlilik başlangıcı<input id="hr-doc-valid-from" name="valid_from" type="date"></label>
        <label>Geçerlilik bitişi<input id="hr-doc-valid-to" name="valid_to" type="date"></label>
        <button type="submit">Belge ekle</button>
      </form>
      <form id="hr-doc-action-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Belge kimliği<input id="hr-doc-action-id" name="document_id" maxlength="128" required autocomplete="off"></label>
        <label>Yeni dosya<input id="hr-doc-version-file" name="version_file" type="file" accept=".pdf,.jpg,.jpeg,.png"></label>
        <button type="submit" id="hr-doc-version-btn">Yeni versiyon ekle</button>
        <button type="button" id="hr-doc-archive-btn">Arşivle</button>
        <button type="button" id="hr-doc-restore-btn">Geri yükle</button>
      </form>
      <p id="hr-detail-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    </div>
    <section id="hr-permission-groups" style="margin-top:1rem;border-top:1px solid var(--da-line-light);padding-top:.75rem">
      <h4 style="margin:0 0 .5rem;font-size:.875rem;font-weight:700;color:var(--da-ink)">Şirket yetki grupları (yalnız Owner yönetir)</h4>
      <p style="margin:0 0 .5rem;font-size:.8125rem;color:var(--da-ink-muted)">Grup üyeliği ve kişisel izin istisnaları kullanıcının etkin yetkisini belirler. İK veya İş İlanları gibi adlar gizli rol değildir; normal yapılandırılabilir gruplardır. Yeni grup yetkisiz başlar; yetkiler açıkça seçilir.</p>
      <div id="hr-groups-list"></div>
      <fieldset id="hr-groups-fieldset" style="border:0;padding:0;margin:0">
      <form id="hr-group-create-form" style="margin-top:.75rem">
        <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
          <label>Grup adı<input id="hr-group-name" name="name" maxlength="120" required autocomplete="off"></label>
          <button type="submit">Grup oluştur</button>
        </div>
        <p style="margin:.5rem 0 .25rem;font-size:.8125rem;color:var(--da-ink-muted)">Şirket yetkileri (İK ve İş İlanları; yalnızca seçtikleriniz verilir):</p>
        <div id="hr-group-create-actions" style="display:flex;flex-wrap:wrap;gap:.5rem"></div>
        <p id="hr-group-create-preview" style="margin:.25rem 0 0;font-size:.8125rem;color:var(--da-ink-muted)">Seçili yetki yok — grup yetkisiz oluşturulacak.</p>
      </form>
      <form id="hr-group-edit-form" style="margin-top:.75rem">
        <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
          <label>Grup seç<select id="hr-group-edit-select" name="group_id" required><option value="">Grup seçin</option></select></label>
          <label>Yeni ad<input id="hr-group-edit-name" name="name" maxlength="120" autocomplete="off"></label>
          <button type="submit">Grubu kaydet</button>
        </div>
        <p style="margin:.5rem 0 .25rem;font-size:.8125rem;color:var(--da-ink-muted)">Şirket yetkileri:</p>
        <div id="hr-group-edit-actions" style="display:flex;flex-wrap:wrap;gap:.5rem"></div>
        <p id="hr-group-edit-preview" style="margin:.25rem 0 0;font-size:.8125rem;color:var(--da-ink-muted)"></p>
      </form>
      <form id="hr-group-member-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Grup<select id="hr-group-member-group" name="group_id" required><option value="">Grup seçin</option></select></label>
        <label>Üye<select id="hr-group-member-person" name="membership_id" required><option value="">Üye seçin</option></select></label>
        <label>İşlem<select id="hr-group-change" name="change"><option value="add">Ekle</option><option value="remove">Çıkar</option></select></label>
        <button type="submit">Uygula</button>
      </form>
      <form id="hr-personal-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Üye<select id="hr-personal-member" name="membership_id" required><option value="">Üye seçin</option></select></label>
        <label>Yetki<select id="hr-personal-action" name="permission_action">
          <option value="hr.employees.read">Çalışanları görme</option>
          <option value="hr.employees.create">Çalışan oluşturma</option>
          <option value="hr.employees.update">Çalışan güncelleme</option>
          <option value="hr.periods.manage">İstihdam dönemleri</option>
          <option value="hr.departments.manage">Departmanlar</option>
          <option value="hr.titles.manage">Unvanlar</option>
          <option value="hr.compensation.read">Ücret kayıtlarını görme</option>
          <option value="hr.compensation.manage">Ücret kayıtlarını yönetme</option>
          <option value="hr.leave.read">İzinleri görme</option>
          <option value="hr.leave.create">İzin talebi</option>
          <option value="hr.leave.decide">İzin onaylama</option>
          <option value="hr.leave.balance">İzin bakiyesi</option>
          <option value="hr.documents.read">Belgeleri görme</option>
          <option value="hr.documents.manage">Belgeleri yönetme</option>
          <option value="hr.config.manage">İK yapılandırması</option>
          <option value="hr.audit.read">İK denetim kayıtları</option>
        </select></label>
        <label>Kişisel istisna<select id="hr-personal-mode" name="mode"><option value="allow">İzin ver</option><option value="deny">Engelle</option><option value="inherit">Grup yetkisine bırak</option></select></label>
        <button type="submit">Kaydet</button>
      </form>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>Etkin yetkilerini görmek için üye seç<select id="hr-effective-member"><option value="">Üye seçin</option></select></label>
        <button type="button" id="hr-effective-show">Etkin yetkileri göster</button>
      </div>
      <div id="hr-effective-results" style="margin-top:.5rem;font-size:.875rem"></div>
      </fieldset>
      <p id="hr-groups-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    </section>
  </section>
`;

export const htmlHrSelf: string = `  <section id="hr-self-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Çalışan bilgilerim</h3>
    <div id="hr-self-body" style="font-size:.875rem;color:var(--da-ink)"></div>
    <form id="hr-self-leave-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
      <label>İzin türü<select id="hr-self-leave-type" name="leave_type_id" required></select></label>
      <label>Başlangıç<input id="hr-self-leave-start" name="starts_at" type="date" required></label>
      <label>Bitiş<input id="hr-self-leave-end" name="ends_at" type="date" required></label>
      <span id="hr-self-leave-unit-hint" style="font-size:.8125rem;color:var(--da-ink-muted)" aria-live="polite"></span>
      <label id="hr-self-leave-half-wrap">Yarım gün<select id="hr-self-leave-half" name="half_day"><option value="">Yok</option><option value="first">İlk yarı</option><option value="second">İkinci yarı</option></select></label>
      <label id="hr-self-leave-minutes-wrap" hidden>Miktar (dakika)<input id="hr-self-leave-minutes" name="minutes" type="number" min="1" max="1440" step="1"></label>
      <label>Talep gerekçesi<input id="hr-self-leave-reason" name="reason" maxlength="1000" autocomplete="off"></label>
      <button type="submit">İzin talebi gönder</button>
    </form>
    <p id="hr-self-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
  </section>
`;
