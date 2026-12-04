// Platform konsolu ek betikleri: platform-extras.ts
export const scriptPlatformExtras: string = `  let platformSessionPolicyVersion=null;
  async function refreshPlatformSessionPolicy(){
    const panel=el('platform-session-policy-panel'),statusEl=el('platform-session-policy-status');
    const input=el('platform-session-policy-idle'),saveBtn=el('platform-session-policy-save');
    if(!panel||!statusEl||!input||!saveBtn)return;
    platformSessionPolicyVersion=null;saveBtn.disabled=true;
    try{
      const p=await api('/platform/session-policy');
      if(!p||!Number.isSafeInteger(p.version)||!Number.isSafeInteger(p.idle_timeout_seconds))throw Error('Geçersiz politika yanıtı');
      platformSessionPolicyVersion=p.version;
      input.value=String(p.idle_timeout_seconds);
      saveBtn.disabled=false;
      panel.hidden=false;
      statusEl.textContent='Sürüm '+p.version+' — Boşta kalma: '+p.idle_timeout_seconds+' sn, Mutlak: '+p.absolute_lifetime_seconds+' sn, Yakın doğrulama: '+p.recent_auth_seconds+' sn.';
    }catch{
      panel.hidden=true;statusEl.textContent='';
    }
  }
  if(el('platform-session-policy-refresh')){
    el('platform-session-policy-refresh').onclick=()=>void refreshPlatformSessionPolicy();
  }
  if(el('platform-session-policy-form')){
    el('platform-session-policy-form').onsubmit=async e=>{
      e.preventDefault();
      const saveBtn=el('platform-session-policy-save'),statusEl=el('platform-session-policy-status');
      const idle=Number(el('platform-session-policy-idle')?.value);
      if(platformSessionPolicyVersion===null||!Number.isSafeInteger(idle))return;
      saveBtn.disabled=true;
      try{
        const out=await api('/platform/session-policy',{method:'POST',body:JSON.stringify({
          idle_timeout_seconds:idle,expected_version:platformSessionPolicyVersion
        })});
        platformSessionPolicyVersion=out.version ?? (platformSessionPolicyVersion+1);
        statusEl.textContent='Oturum politikası güncellendi.';
        await refreshPlatformSessionPolicy();
      }catch(err){
        statusEl.textContent=err?.message||'Oturum politikası güncellenemedi.';
        saveBtn.disabled=false;
      }
    };
  }
  if(el('platform-store-name-transfer-preview')){
    el('platform-store-name-transfer-preview').onclick=async()=>{
      const form=el('platform-store-name-transfer-form'),statusEl=el('platform-store-name-transfer-status');
      if(!form||!statusEl)return;
      const fd=new FormData(form);
      const q=new URLSearchParams({
        source_application_id:String(fd.get('source_application_id')||'').trim(),
        source_seller_id:String(fd.get('source_seller_id')||'').trim(),
        target_application_id:String(fd.get('target_application_id')||'').trim(),
        target_seller_id:String(fd.get('target_seller_id')||'').trim()
      });
      statusEl.textContent='Önizleme kontrol ediliyor…';
      try{
        const data=await api('/platform/store-name-transfers?'+q.toString());
        if(data?.source?.name)form.elements.expected_name.value=data.source.name;
        if(data?.source?.handle)form.elements.expected_handle.value=data.source.handle;
        statusEl.textContent='Uygun: '+data.source?.name+' ('+data.source?.handle+') → '+data.target?.name+'. '+data.warning;
      }catch(err){
        statusEl.textContent=err?.message||'Devir önizlemesi alınamadı.';
      }
    };
  }
  if(el('platform-store-name-transfer-form')){
    el('platform-store-name-transfer-form').onsubmit=async e=>{
      e.preventDefault();
      const form=e.target,statusEl=el('platform-store-name-transfer-status');
      const fd=new FormData(form);
      const hex=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      statusEl.textContent='Ad hakkı devri gönderiliyor…';
      try{
        const res=await api('/platform/store-name-transfers',{method:'POST',body:JSON.stringify({
          transfer_id:'dastr_'+hex,
          source_application_id:String(fd.get('source_application_id')||'').trim(),
          source_seller_id:String(fd.get('source_seller_id')||'').trim(),
          target_application_id:String(fd.get('target_application_id')||'').trim(),
          target_seller_id:String(fd.get('target_seller_id')||'').trim(),
          expected_name:String(fd.get('expected_name')||'').trim(),
          expected_handle:String(fd.get('expected_handle')||'').trim(),
          reason:String(fd.get('reason')||'').trim()
        })});
        statusEl.textContent='Ad hakkı devri kaydedildi ('+res.transfer_id+').';
        form.reset();
      }catch(err){
        statusEl.textContent=err?.message||'Ad hakkı devri tamamlanamadı.';
      }
    };
  }
`;
