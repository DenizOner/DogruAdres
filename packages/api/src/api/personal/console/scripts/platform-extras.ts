// Platform konsolu ek betikleri: platform-extras.ts
export const scriptPlatformExtras: string = `  let platformSessionPolicyVersion=null,sessionPolicyRead=0,sessionPolicyWrite=0,sessionPolicyBusy=false;
  function clearPlatformSessionPolicy(){
    ++sessionPolicyRead;++sessionPolicyWrite;platformSessionPolicyVersion=null;sessionPolicyBusy=false;
    el('platform-session-policy-panel').hidden=true;
    el('platform-session-policy-status').textContent='';
    el('platform-session-policy-idle').value='';
    el('platform-session-policy-save').disabled=true;
  }
  async function refreshPlatformSessionPolicy(){
    const panel=el('platform-session-policy-panel'),statusEl=el('platform-session-policy-status');
    const input=el('platform-session-policy-idle'),saveBtn=el('platform-session-policy-save');
    if(!panel||!statusEl||!input||!saveBtn||!currentPersonId||document.hidden||el('workspace').hidden||sessionPolicyBusy)return;
    const seq=++sessionPolicyRead,epoch=viewEpoch,person=currentPersonId;
    const current=()=>seq===sessionPolicyRead&&epoch===viewEpoch&&person===currentPersonId&&!document.hidden&&!el('workspace').hidden;
    platformSessionPolicyVersion=null;saveBtn.disabled=true;
    try{
      const p=await api('/platform/session-policy');
      if(!current())return;
      if(!p||!Number.isSafeInteger(p.version)||!Number.isSafeInteger(p.idle_timeout_seconds))throw Error('Geçersiz politika yanıtı');
      platformSessionPolicyVersion=p.version;
      input.value=String(p.idle_timeout_seconds);
      saveBtn.disabled=false;
      panel.hidden=false;
      statusEl.textContent='Sürüm '+p.version+' — Boşta kalma: '+p.idle_timeout_seconds+' sn, Mutlak: '+p.absolute_lifetime_seconds+' sn, Yakın doğrulama: '+p.recent_auth_seconds+' sn.';
    }catch{
      if(current())clearPlatformSessionPolicy();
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
      if(platformSessionPolicyVersion===null||!Number.isSafeInteger(idle)||sessionPolicyBusy||!currentPersonId||document.hidden||el('workspace').hidden||el('platform-session-policy-panel').hidden)return;
      const seq=++sessionPolicyWrite,epoch=viewEpoch,person=currentPersonId;
      const current=()=>seq===sessionPolicyWrite&&epoch===viewEpoch&&person===currentPersonId&&!document.hidden&&!el('workspace').hidden;
      sessionPolicyBusy=true;++sessionPolicyRead;saveBtn.disabled=true;
      try{
        const out=await api('/platform/session-policy',{method:'POST',body:JSON.stringify({
          idle_timeout_seconds:idle,expected_version:platformSessionPolicyVersion
        })});
        if(!current())return;
        if(!Number.isSafeInteger(out?.version))throw Object.assign(Error('Politika sonucu doğrulanamadı'),{uncertain:true});
        platformSessionPolicyVersion=out.version;sessionPolicyBusy=false;
        statusEl.textContent='Oturum politikası güncellendi.';
        await refreshPlatformSessionPolicy();
      }catch(err){
        if(!current())return;
        if([401,403].includes(err.httpStatus)||err.uncertain){clearPlatformSessionPolicy();return;}
        sessionPolicyBusy=false;statusEl.textContent=err?.message||'Oturum politikası güncellenemedi.';
        saveBtn.disabled=false;
      }
    };
  }
  let transferRequest=0,transferBusy=false,transferAllowed=false,transferOpening=false;
  // A pending/uncertain write is a document-local fence, independent of
  // visibility and Person/epoch changes. Retain no old form or response data.
  let transferPendingWrite=false,transferUncertain=false,transferWriteRevision=0;
  function syncNameTransferControls(){
    transferControls();
    // Only live DOM rows register a renderer; never retain detached rows or
    // their private previews in a document-level callback collection.
    document.querySelectorAll?.('[data-transfer-source]').forEach(box=>box.syncTransferControls?.());
  }
  async function writeNameTransfer(payload){
    if(transferPendingWrite||transferUncertain)throw Error('Önceki devir sonucu doğrulanmalı.');
    transferPendingWrite=true;++transferWriteRevision;syncNameTransferControls();
    let acknowledged=false,definiteRejection=false;
    try{
      const res=await api('/platform/store-name-transfers',{method:'POST',body:JSON.stringify(payload)});
      if(res?.status!=='assigned'||res.transfer_id!==payload.transfer_id||
         res.native_status!=='suspended'||res.awaiting_source_rename!==true)
        throw Object.assign(Error('Devir sonucu doğrulanamadı.'),{uncertain:true});
      acknowledged=true;return res;
    }catch(err){
      definiteRejection=!err?.uncertain&&[400,401,403,409].includes(err?.httpStatus);
      throw err;
    }finally{
      // This document-local fence has only one writer, regardless of surface.
      // No response or private identity survives a change of view in it.
      transferPendingWrite=false;
      if(!acknowledged&&!definiteRejection)transferUncertain=true;
      syncNameTransferControls();
    }
  }
  function transferControls(){
    const preview=el('platform-store-name-transfer-preview'),submit=el('platform-store-name-transfer-submit');
    const disabled=!transferAllowed||transferOpening||transferBusy||transferPendingWrite;
    if(preview)preview.disabled=disabled;
    if(submit)submit.disabled=disabled||transferUncertain;
  }
  function clearNameTransfer(){
    ++transferRequest;transferBusy=false;transferAllowed=false;transferOpening=false;
    const panel=el('platform-store-name-transfer-panel'),form=el('platform-store-name-transfer-form');
    if(panel)panel.hidden=true;
    if(form)form.reset();
    if(el('platform-store-name-transfer-status'))el('platform-store-name-transfer-status').textContent='';
    transferControls();
  }
  async function openNameTransfer(){
    const panel=el('platform-store-name-transfer-panel');
    if(!panel||!currentPersonId||document.hidden||el('workspace').hidden)return false;
    // Re-entry must not invalidate the request which owns the busy state.
    // The already-visible panel stays intact while its operation completes.
    if(transferBusy||transferOpening||transferPendingWrite)return false;
    const epoch=viewEpoch,person=currentPersonId,seq=++transferRequest;
    const current=()=>seq===transferRequest&&epoch===viewEpoch&&person===currentPersonId&&!document.hidden&&!el('workspace').hidden;
    transferOpening=true;transferAllowed=false;panel.hidden=true;transferControls();
    try{
      const data=await api('/platform/launcher');
      if(!current())return false;
      if(!validPlatformLauncherResponse(data)||!data.available_ids.includes('store-name-transfers'))throw Error('Denied');
      transferAllowed=true;panel.hidden=false;
      if(transferUncertain)el('platform-store-name-transfer-status').textContent='Kayıt sonucu belirsiz. Denetim kaydını doğrulamadan yeniden göndermeyin; doğrulama sonrası sayfayı yenileyin.';
      return true;
    }catch{
      if(current()){clearNameTransfer();el('platform-launcher-status').textContent='Güncel devir yetkisi doğrulanamadı.';}
      return false;
    }finally{
      if(current()){transferOpening=false;transferControls();}
    }
  }
  function transferCurrent(seq,epoch,person){
    return seq===transferRequest&&epoch===viewEpoch&&person===currentPersonId&&transferAllowed&&!document.hidden&&!el('workspace').hidden&&!el('platform-store-name-transfer-panel').hidden;
  }
  if(el('platform-store-name-transfer-preview')){
    el('platform-store-name-transfer-preview').onclick=async()=>{
      const form=el('platform-store-name-transfer-form'),statusEl=el('platform-store-name-transfer-status');
      if(!form||!statusEl||transferBusy||transferOpening||transferPendingWrite||!transferAllowed)return;
      const seq=++transferRequest,epoch=viewEpoch,person=currentPersonId;
      if(!transferCurrent(seq,epoch,person))return;
      transferBusy=true;transferControls();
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
        if(!transferCurrent(seq,epoch,person))return;
        const currentForm=new FormData(form);
        if(Array.from(q.entries()).some(([key,value])=>String(currentForm.get(key)||'').trim()!==value))return;
        if(data?.source?.name)form.elements.expected_name.value=data.source.name;
        if(data?.source?.handle)form.elements.expected_handle.value=data.source.handle;
        statusEl.textContent='Uygun: '+data.source?.name+' ('+data.source?.handle+') → '+data.target?.name+'. '+data.warning+(transferUncertain?' Önceki devir kaydının denetim doğrulaması gereklidir.':'');
      }catch(err){
        if(!transferCurrent(seq,epoch,person))return;
        if([401,403].includes(err.httpStatus)){clearNameTransfer();return;}
        statusEl.textContent=err?.message||'Devir önizlemesi alınamadı.';
      }finally{if(transferCurrent(seq,epoch,person)){transferBusy=false;transferControls();}}
    };
  }
  if(el('platform-store-name-transfer-form')){
    el('platform-store-name-transfer-form').onsubmit=async e=>{
      e.preventDefault();
      const form=e.target,statusEl=el('platform-store-name-transfer-status');
      if(transferBusy||transferOpening||transferPendingWrite||transferUncertain||!transferAllowed)return;
      const seq=++transferRequest,epoch=viewEpoch,person=currentPersonId;
      if(!transferCurrent(seq,epoch,person))return;
      const fd=new FormData(form);
      const hex=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      transferBusy=true;transferControls();
      statusEl.textContent='Ad hakkı devri gönderiliyor…';
      try{
        const res=await writeNameTransfer({
          transfer_id:'dastr_'+hex,
          source_application_id:String(fd.get('source_application_id')||'').trim(),
          source_seller_id:String(fd.get('source_seller_id')||'').trim(),
          target_application_id:String(fd.get('target_application_id')||'').trim(),
          target_seller_id:String(fd.get('target_seller_id')||'').trim(),
          expected_name:String(fd.get('expected_name')||'').trim(),
          expected_handle:String(fd.get('expected_handle')||'').trim(),
          reason:String(fd.get('reason')||'').trim()
        });
        if(!transferCurrent(seq,epoch,person))return;
        statusEl.textContent='Ad hakkı devri kaydedildi ('+res.transfer_id+').';
        form.reset();
      }catch(err){
        const definiteRejection=!err?.uncertain&&[400,401,403,409].includes(err?.httpStatus);
        if(!transferCurrent(seq,epoch,person))return;
        if(definiteRejection&&[401,403].includes(err.httpStatus)){clearNameTransfer();return;}
        statusEl.textContent=definiteRejection?(err?.message||'Ad hakkı devri reddedildi.'):
          'Kayıt sonucu belirsiz (dastr_'+hex+'). Denetim kaydını doğrulamadan yeniden göndermeyin; doğrulama sonrası sayfayı yenileyin.';
      }finally{
        if(transferCurrent(seq,epoch,person)){transferBusy=false;transferControls();}
      }
    };
  }
`;
