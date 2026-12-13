// Şirket çalışma alanı HTML parçası: insan kaynakları (İK) paneli.
// Çalışan kartı Rehber ortak kişi kaydına bağlanır; giriş hesabı oluşturulmaz.
export const htmlHrOrg: string = `  <section id="hr-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">İnsan Kaynakları</h3>
    <p style="margin:0 0 .75rem;font-size:.8125rem;color:var(--da-ink-muted);line-height:1.6">Çalışan kartları şirket Rehberi'ndeki ortak kişi kaydına bağlanır. Hesabı olmayan çalışan için giriş hesabı oluşturulmaz. Ücret ve özel belgelere yalnız ilgili izni olan kişiler erişir.</p>
    <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.75rem">
      <form id="hr-create-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end">
        <label>Rehber kişi kimliği<input id="hr-contact-id" name="org_contact_id" maxlength="128" required placeholder="dacnt_…" autocomplete="off"></label>
        <label>Çalışan numarası<input id="hr-employee-number" name="employee_number" maxlength="64" required autocomplete="off"></label>
        <button type="submit">Çalışan ekle</button>
      </form>
      <button type="button" id="hr-refresh">Listeyi yenile</button>
    </div>
    <div id="hr-employees" aria-busy="false"></div>
    <p id="hr-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    <div id="hr-detail" hidden style="margin-top:.75rem;border-top:1px solid var(--da-line-light);padding-top:.75rem">
      <h4 style="margin:0 0 .5rem;font-size:.875rem;font-weight:700;color:var(--da-ink)">Çalışan detayı</h4>
      <div id="hr-detail-body" style="font-size:.875rem;color:var(--da-ink)"></div>
      <form id="hr-period-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>İstihdam başlangıcı<input id="hr-period-start" name="start_date" type="date" required></label>
        <label>Departman kimliği (isteğe bağlı)<input id="hr-period-department" name="department_id" maxlength="128" autocomplete="off"></label>
        <label>Unvan kimliği (isteğe bağlı)<input id="hr-period-title" name="title_id" maxlength="128" autocomplete="off"></label>
        <button type="submit">Dönem aç</button>
      </form>
      <form id="hr-leave-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
        <label>İzin türü<select id="hr-leave-type" name="leave_type_id" required></select></label>
        <label>Başlangıç<input id="hr-leave-start" name="starts_at" type="date" required></label>
        <label>Bitiş<input id="hr-leave-end" name="ends_at" type="date" required></label>
        <button type="submit">İzin talebi oluştur</button>
      </form>
      <p id="hr-detail-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    </div>
    <section id="hr-permission-groups" style="margin-top:1rem;border-top:1px solid var(--da-line-light);padding-top:.75rem">
      <h4 style="margin:0 0 .5rem;font-size:.875rem;font-weight:700;color:var(--da-ink)">Yetki grupları (yalnız Owner yönetir)</h4>
      <p style="margin:0 0 .5rem;font-size:.8125rem;color:var(--da-ink-muted)">Grup üyeliği ve kişisel izin istisnaları kullanıcının etkin yetkisini belirler. İK Yönetici gibi adlar gizli rol değildir; normal yapılandırılabilir gruplardır.</p>
      <div id="hr-groups-list"></div>
      <form id="hr-group-create-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.5rem">
        <label>Grup adı<input id="hr-group-name" name="name" maxlength="120" required autocomplete="off"></label>
        <button type="submit">Grup oluştur</button>
      </form>
      <form id="hr-group-member-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.5rem">
        <label>Grup kimliği<input id="hr-group-id" name="group_id" maxlength="255" required autocomplete="off"></label>
        <label>Üyelik kimliği<input id="hr-group-membership" name="membership_id" maxlength="255" required autocomplete="off"></label>
        <label>İşlem<select id="hr-group-change" name="change"><option value="add">Ekle</option><option value="remove">Çıkar</option></select></label>
        <button type="submit">Uygula</button>
      </form>
      <form id="hr-personal-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.5rem">
        <label>Üyelik kimliği<input id="hr-personal-membership" name="membership_id" maxlength="255" required autocomplete="off"></label>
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
      <p id="hr-groups-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
    </section>
  </section>
`;

export const htmlHrSelf: string = `  <section id="hr-self-panel" hidden style="margin-top:.875rem;padding:1.125rem;border:1px solid var(--da-line-light);border-radius:.875rem;background:var(--da-surface)">
    <h3 style="margin:0 0 .5rem;font-size:.9375rem;font-weight:700;color:var(--da-ink)">Çalışan bilgilerim</h3>
    <div id="hr-self-body" style="font-size:.875rem;color:var(--da-ink)"></div>
    <form id="hr-self-leave-form" style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.75rem">
      <label>İzin türü kimliği<input id="hr-self-leave-type" name="leave_type_id" maxlength="128" required autocomplete="off"></label>
      <label>Başlangıç<input id="hr-self-leave-start" name="starts_at" type="date" required></label>
      <label>Bitiş<input id="hr-self-leave-end" name="ends_at" type="date" required></label>
      <button type="submit">İzin talebi gönder</button>
    </form>
    <p id="hr-self-status" role="status" aria-live="polite" style="font-size:.875rem;color:var(--da-ink-muted);min-height:1.25rem;margin-top:.5rem"></p>
  </section>
`;
