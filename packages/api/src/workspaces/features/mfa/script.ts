// Kişisel konsol istemci betiği: mfa.ts
export const scriptMfa: string = `  async function refreshMfa(){
    try{
      const data=await api('mfa');
      if(!data||typeof data!=='object'||!data.platform||!data.personal||!data.effective_mfa_target||
         (data.runtime_enforcement!=='enforced'&&data.runtime_enforcement!=='not_yet_enabled'))
        throw new Error('MFA çalışma zamanı durumu doğrulanamadı');
      const mode=data.platform.platform_mode, native=data.native_factor_state;
      const user=data.personal.user_enabled, target=data.effective_mfa_target;
      // Trust only the documented Person MFA status contract. An unknown value
      // must not display a misleading switch or expose factor actions.
      if(!['required','optional','disabled'].includes(mode)||
         !['enabled','pending','not_enrolled'].includes(native)||
         typeof user!=='boolean'||typeof data.can_manage_platform!=='boolean'||
         typeof target.required!=='boolean'||typeof target.user_control_allowed!=='boolean'||
         !['enroll_mfa','verify_mfa','reconcile_native_factor','allow_primary'].includes(target.next_step))
        throw new Error('MFA durumu doğrulanamadı');
      const nativeEnabled=native==='enabled';
      const expectedRequired=mode==='required'||(mode==='optional'&&user)||nativeEnabled;
      const expectedStep=mode==='disabled'&&nativeEnabled?'reconcile_native_factor':
        nativeEnabled?'verify_mfa':expectedRequired?'enroll_mfa':'allow_primary';
      if(target.required!==expectedRequired||
         target.user_control_allowed!==(mode==='optional')||target.next_step!==expectedStep)
        throw new Error('MFA hedef durumu doğrulanamadı');
      mfaState=data;
      if(el('mfa-person'))el('mfa-person').hidden=false;if(el('mfa-platform'))el('mfa-platform').hidden=!data.can_manage_platform;
      if(el('mfa-enroll-launch'))el('mfa-enroll-launch').hidden=data.platform.platform_mode==='disabled'||data.native_factor_state==='enabled';
      if(el('mfa-person'))el('mfa-person').elements.user_enabled.checked=data.personal.user_enabled;
      if(el('mfa-override'))el('mfa-override').textContent=data.platform.platform_mode==='required'?'Platform tarafından zorunlu':data.platform.platform_mode==='disabled'?'Platform tarafından devre dışı; kişisel tercihiniz korunur':'Kişisel tercihinizi değiştirebilirsiniz';
      if(el('mfa-management'))el('mfa-management').hidden=data.native_factor_state!=='enabled';if(el('mfa-disable'))el('mfa-disable').hidden=data.platform.platform_mode==='required';
      if(el('mfa-platform'))el('mfa-platform').elements.platform_mode.value=data.platform.platform_mode;
      // #761/#614-7: a successful server re-read releases any recovery fence
      // left by an uncertain earlier attempt (codes may have rotated — the
      // user must be able to retry from verified state, never dead-fenced).
      if(el('mfa-recovery'))el('mfa-recovery').disabled=false;
      if(el('mfa-person')){el('mfa-person').elements.user_enabled.disabled=data.platform.platform_mode!=='optional';
      el('mfa-person').querySelector('button').disabled=data.platform.platform_mode!=='optional';}
      const names={required:'Herkes için zorunlu',optional:'Seçime bağlı',disabled:'Devre dışı'};
      const states={enabled:'Etkin native TOTP faktörü var',pending:'TOTP kurulumu doğrulanmamış',not_enrolled:'Etkin TOTP faktörü bulunmuyor'};
      const progress={enroll_mfa:'TOTP kurulumu gerekiyor',verify_mfa:'Native doğrulama gerekli',reconcile_native_factor:'Mevcut TOTP faktörü güvenli biçimde kapatılmadan MFA devre dışı sayılamaz',allow_primary:'İkinci faktör hedef politikada zorunlu değil'};
      const enforcement=data.runtime_enforcement==='enforced'
        ? 'MFA oturum kapsamı denetimi etkin.'
        : 'MFA politikası oturum akışına henüz uygulanmıyor.';
      const infoText='Platform: '+names[data.platform.platform_mode]+'. '+states[data.native_factor_state]+'. Hedef durum: '+progress[data.effective_mfa_target.next_step]+'. '+enforcement;
      if(el('mfa-info'))el('mfa-info').textContent=infoText;
      if(el('personal-badge-mfa'))el('personal-badge-mfa').textContent='MFA: '+states[data.native_factor_state]+'.';
    }catch{
      mfaState=null;if(typeof clearMfaCodes==='function')clearMfaCodes();if(el('mfa-management'))el('mfa-management').hidden=true;if(el('mfa-person'))el('mfa-person').hidden=true;if(el('mfa-platform'))el('mfa-platform').hidden=true;smtpSettings=null;if(el('smtp-platform'))el('smtp-platform').hidden=true;
      if(el('mfa-enroll-launch'))el('mfa-enroll-launch').hidden=true;
      if(el('mfa-info'))el('mfa-info').textContent='MFA ayarları henüz hizmete açılmadı.';
      if(el('personal-badge-mfa'))el('personal-badge-mfa').textContent='MFA durumu şu anda okunamıyor.';
    }
  }
`;

// Sentinel for quality/e2e/person-mfa-ui-negative.unit.test.mjs
export const sentinelLinks = `
  async function links(){
};`;

