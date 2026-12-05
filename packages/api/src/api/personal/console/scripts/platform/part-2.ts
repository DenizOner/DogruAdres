// Kişisel konsol istemci betiği alt modülü: platform/part-2.ts
export const scriptPlatformPart2: string = `          e.httpStatus===403?'Bu mağaza için henüz kapatma kaydı yok.':
          'E-posta durumları doğrulanamadı; sonuç iddia edilmiyor.';
    }
  }

  async function refreshPlatformClosings(){
    if(document.hidden||el('workspace').hidden)return;
    const seq=++platformClosingRead,epoch=viewEpoch;
    const panel=el('platform-closing-panel'),msg=el('platform-closing-status');
    msg.textContent='Yetkili mağazalar doğrulanıyor…';
    try{
      const data=await api('/platform/store-closings?page='+platformClosingPage);
      if(seq!==platformClosingRead||epoch!==viewEpoch||document.hidden)return;
      if(data.page!==platformClosingPage||!Array.isArray(data.candidates)||
         data.candidates.length>30||typeof data.has_more!=='boolean'||
         data.candidates.some(x=>!/^sel_[A-Za-z0-9_-]+$/.test(x?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(x?.organization_id)||
           typeof x.store_name!=='string'||typeof x.organization_name!=='string'))
        throw Error('Geçersiz kaynak listesi');
      platformClosingRows=data.candidates;
      const choice=el('platform-closing-form').elements.namedItem('seller_id');
      choice.replaceChildren();
      for(const row of data.candidates){
        const option=document.createElement('option');
        option.value=row.seller_id;
        option.textContent=row.organization_name+' / '+row.store_name+
          ' ('+row.store_status+')';
        choice.append(option);
      }
      el('platform-closing-more').hidden=!data.has_more;
      panel.hidden=false;
      const selected=data.candidates.find(x=>x.seller_id===platformClosingFocusSeller)
        ??data.candidates[0];
      if(selected)choice.value=selected.seller_id;
      if(selected)void refreshPlatformClosingMail(selected,epoch);
      msg.textContent=data.candidates.length?
        'Gerekçe ile yeni satışları derhal durdurabilirsiniz. Kesin kapanış etkin değildir.':
        'Bu sayfada işleme uygun mağaza bulunamadı.';
    }catch(e){
      if(seq!==platformClosingRead||epoch!==viewEpoch)return;
      if([401,403].includes(e.httpStatus)){clearPlatformClosings();return}
      panel.hidden=false;platformClosingRows=[];
      el('platform-closing-form').elements.namedItem('seller_id').replaceChildren();
      msg.textContent='Mağaza listesi doğrulanamadı. Yeni karar oluşturulamaz.';
    }
  }
  const closingControls=el('platform-closing-form')?.elements;
  const closingSelect=typeof closingControls?.namedItem==='function'?
    closingControls.namedItem('seller_id'):null;
  if(closingSelect)closingSelect.onchange=()=>{
    const row=platformClosingRows.find(x=>x.seller_id===closingSelect.value);
    void refreshPlatformClosingMail(row);
  };
  if(el('platform-closing-refresh'))el('platform-closing-refresh').onclick=()=>{
    platformClosingUncertain=false;platformClosingPage=0;void refreshPlatformClosings()
  };
  if(el('platform-closing-more'))el('platform-closing-more').onclick=()=>{
    if(platformClosingPage<999){platformClosingPage++;void refreshPlatformClosings()}
  };
  if(el('platform-closing-form'))el('platform-closing-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,epoch=viewEpoch;
    if(platformClosingBusy||platformClosingUncertain||document.hidden||
       el('platform-closing-panel').hidden)return;
    const chosen=platformClosingRows.find(x=>
      x.seller_id===form.elements.namedItem('seller_id').value);
    const reason=form.elements.namedItem('reason').value.trim();
    if(!chosen||reason.length<10||reason.length>500||
       form.elements.namedItem('confirmed').checked!==true)return;
    const button=form.querySelector('button[type=submit]');
    button.disabled=true;platformClosingBusy=true;
    const msg=el('platform-closing-status');
    msg.textContent='Gerekçeli karar güvenli biçimde kaydediliyor…';
    try{
      const result=await api('/platform/store-closings',{method:'POST',
        body:JSON.stringify({organization_id:chosen.organization_id,
          seller_id:chosen.seller_id,request_id:'dascp_'+crypto.randomUUID().replaceAll('-',''),
          reason})});
      if(epoch!==viewEpoch||document.hidden)return;
      if(result.organization_id!==chosen.organization_id||
         result.seller_id!==chosen.seller_id||
         result.status!=='notification_unverified'||
         result.mandatory_email_verified!==false||result.deadline_started!==false){
        const e=Error('Kayıt sonucu doğrulanamadı');e.uncertain=true;throw e;
      }
      msg.textContent='Yeni satışlar derhal durdu. Owner bildirimleri kaydedildi. E-posta denemeleri ve otomatik itiraz saati ayrı izlenir.';
      platformClosingFocusSeller=chosen.seller_id;
      await refreshPlatformClosingMail(chosen,epoch);
      form.reset();void refreshPlatformClosings();
    }catch(e){
      if(epoch!==viewEpoch)return;
      platformClosingUncertain=!!e.uncertain||e.httpStatus>=500;
      msg.textContent=platformClosingUncertain?
        'Sonuç belirsiz. Tekrar göndermeyin; yetkili kayıtları kontrol edin.':
        'Yetki veya mağaza kararı değişti; işlem reddedildi.';
    }finally{
      platformClosingBusy=false;
      button.disabled=platformClosingUncertain;
    }
  };

  // Shared lifecycle listeners, personal-entry, select-org, session-lock, logout moved to lifecycle.ts
  let platformStorePolicy=null,platformStoreRequest=0;
  const policyForm=el('platform-store-policy-form');
  const policyStatus=el('platform-store-policy-status');
  const policyApply=el('platform-store-policy-apply');
  const policyInput=el('platform-store-policy-organization');
  function clearPlatformStorePolicy(){
    platformStoreRequest++;platformStorePolicy=null;
    if(!policyForm)return;
    policyApply.disabled=true;policyApply.textContent='Henüz durum doğrulanmadı';
    if(typeof policyForm.reset==='function')policyForm.reset();
    el('platform-store-policy-reason').value='';policyStatus.textContent='';
    el('platform-store-policy-panel').hidden=true;
  }
  if(policyInput)policyInput.oninput=()=>{
    platformStorePolicy=null;platformStoreRequest++;
    policyApply.disabled=true;policyApply.textContent='Önce durumu doğrula';
    policyStatus.textContent='';
  };
  async function readPlatformStorePolicy(){
    const org=String(policyInput.value||'').trim(),epoch=viewEpoch;
    const seq=++platformStoreRequest;
    platformStorePolicy=null;policyApply.disabled=true;
    if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(org)){
      policyStatus.textContent='Geçerli şirket kimliği girin.';return;
    }
    policyStatus.textContent='Başvuru hakkı doğrulanıyor…';
    try{
      const result=await api('/platform/store-application-policy?organization_id='+
        encodeURIComponent(org));
      if(seq!==platformStoreRequest||epoch!==viewEpoch||document.hidden||
         el('workspace').hidden||policyInput.value.trim()!==org)return;
      if(result.organization_id!==org||typeof result.name!=='string'||
         typeof result.store_application_enabled!=='boolean'||
         !Number.isSafeInteger(result.store_application_version)||
         result.store_application_version<0||result.store_application_version>=2147483647)
        throw Error('Durum doğrulanamadı');
      platformStorePolicy={organization_id:org,enabled:result.store_application_enabled,
        version:result.store_application_version};
      policyApply.disabled=false;
      policyApply.textContent=result.store_application_enabled?
        'Yeni mağaza başvuru hakkını kapat':'Yeni mağaza başvuru hakkını aç';
      policyStatus.textContent=result.name+' — yeni mağaza başvuru hakkı '+
        (result.store_application_enabled?'açık.':'kapalı; bekleyen başvurular korunuyor.');
    }catch{
      if(seq!==platformStoreRequest||epoch!==viewEpoch)return;
      policyStatus.textContent='Şirket ve platform yetkisi doğrulanamadı. İşlem yapılamaz.';
    }
  }
`;
