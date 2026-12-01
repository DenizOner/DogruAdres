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
  el('platform-closing-refresh').onclick=()=>{
    platformClosingUncertain=false;platformClosingPage=0;void refreshPlatformClosings()
  };
  el('platform-closing-more').onclick=()=>{
    if(platformClosingPage<999){platformClosingPage++;void refreshPlatformClosings()}
  };
  el('platform-closing-form').onsubmit=async event=>{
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

  let platformOwnerRead=0,platformOwnerPending=false,platformOwnerUncertain=false;
  let platformFinalReviewPending=false,platformFinalReviewUncertain=false;
  let platformOwnerState=null;
  function clearPlatformClosingOwner(){
    platformOwnerRead++;platformOwnerState=null;
    platformOwnerPending=false;platformOwnerUncertain=false;
    platformFinalReviewPending=false;platformFinalReviewUncertain=false;
    el('store-platform-appeal-panel').hidden=true;
    el('store-platform-final-review-form').hidden=true;
    el('store-platform-final-review-form').reset();
    el('store-platform-final-review-form').querySelector('button').disabled=true;
    el('store-platform-appeal-reason').textContent='';
    el('store-platform-appeal-status').textContent='';
    el('store-platform-review-decision').textContent='';
    el('store-platform-review-decision').hidden=true;
    const form=el('store-platform-appeal-form');
    if(typeof form?.reset==='function')form.reset();
    const button=typeof form?.querySelector==='function'?form.querySelector('button'):null;
    if(button)button.disabled=true;
  }
  async function refreshPlatformClosingOwner(org,request){
    const choice=el('store-owner-pause-form')?.elements.namedItem('seller_id');
    const seller=choice?.value;
    if(!org||!seller||!selectedStoreOwner||document.hidden||
       el('store-owner-pause-panel').hidden)return;
    const seq=++platformOwnerRead,epoch=viewEpoch;
    platformOwnerState=null;
    const panel=el('store-platform-appeal-panel'),msg=el('store-platform-appeal-status');
    panel.hidden=true;
    try{
      const data=await api('/organization/store-platform-closing?'+new URLSearchParams({
        organization_id:org,seller_id:seller}).toString());
      if(seq!==platformOwnerRead||epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||seller!==choice.value||document.hidden)return;
      if(data.organization_id!==org||data.seller_id!==seller||
         !['none','notification_unverified','appealed'].includes(data.state)||
         !Number.isSafeInteger(data.version)||
         typeof data.deadline_started!=='boolean'||
         typeof data.first_appeal_open!=='boolean'||
         typeof data.final_review_open!=='boolean'||
         typeof data.final_review_requested!=='boolean'||
         ![null,'accepted','rejected'].includes(data.review_decision)||
         (data.review_decision!==null&&
           (typeof data.review_decision_reason!=='string'||
            typeof data.review_decided_at!=='string'))||
         data.permanent_finalization_enabled!==false||
         typeof data.mandatory_email_verified!=='boolean')
         throw Error('Geçersiz karar');
      platformOwnerState=data;
      panel.hidden=data.state==='none';
      if(data.state==='none')return;
      el('store-platform-appeal-reason').textContent=
        'Platform karar gerekçesi: '+data.reason;
      const decisionText=el('store-platform-review-decision');
      decisionText.hidden=data.review_decision===null;
      decisionText.textContent=data.review_decision===null?'':(
        (data.review_decision==='accepted'?'İtiraz kabul edildi. ':
          'İtiraz reddedildi. ')+
        'Kararın gerekçesi: '+data.review_decision_reason+
        '. Satışlar ayrıca yetkili karar verilmeden yeniden açılmaz.');
      msg.textContent=(data.review_decision!==null?
        'İtiraz hakkında gerekçeli karar verildi. Satışlar kapalı.':
        data.final_review_requested?
        'Bağımsız üst inceleme başvurusu kaydedildi; karar bekleniyor. Satışlar kapalı.':
        data.state==='appealed'?
        'İtiraz kaydedildi; sonuç bekleniyor. Satışlar kapalı.':
        data.final_review_open?
        'İlk 10 gün sona erdi. Kalan 20 günlük üst inceleme için başvurabilirsiniz. Satışlar kapalı.':
        'Satışlar yönetici kararıyla derhal durduruldu. İlk itiraz yalnız süresi içinde gönderilebilir.')+
        (data.deadline_started?
          ' 10+20 günlük itiraz saati başladı; ilk aşama sonu: '+
          new Date(data.first_appeal_until).toLocaleString('tr-TR')+
          ', ikinci aşama sonu: '+
          new Date(data.final_review_until).toLocaleString('tr-TR')+'.':
          ' Bildirim ve itiraz saati henüz doğrulanıyor.');
      el('store-platform-appeal-form').querySelector('button').disabled=
        !data.first_appeal_open||platformOwnerUncertain;
      const finalForm=el('store-platform-final-review-form');
      finalForm.hidden=!data.final_review_open;
      finalForm.querySelector('button').disabled=
        !data.final_review_open||platformFinalReviewUncertain;
    }catch(e){
      if(seq!==platformOwnerRead||epoch!==viewEpoch)return;
      clearPlatformClosingOwner();
      if(![401,403].includes(e.httpStatus)){
        panel.hidden=false;
        msg.textContent='Kapatma kararı güvenle doğrulanamadı; itiraz gönderilemez.';
      }
    }
  }
  el('store-platform-appeal-refresh').onclick=()=>{
    platformOwnerUncertain=false;platformFinalReviewUncertain=false;
    if(currentOrg)void refreshPlatformClosingOwner(currentOrg,organizationRequest);
  };
  el('store-platform-appeal-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,org=currentOrg,request=organizationRequest,epoch=viewEpoch;
    const seller=el('store-owner-pause-form').elements.namedItem('seller_id')?.value;
    const reason=form.elements.namedItem('reason').value.trim();
    if(!org||!seller||!selectedStoreOwner||document.hidden||platformOwnerPending||
       platformOwnerUncertain||platformOwnerState?.state!=='notification_unverified'||
       platformOwnerState.first_appeal_open!==true||
       platformOwnerState.seller_id!==seller||reason.length<10||reason.length>500)return;
    const button=form.querySelector('button');
    button.disabled=true;platformOwnerPending=true;
    const msg=el('store-platform-appeal-status');
    msg.textContent='İtiraz kaydediliyor…';
    try{
      const result=await api('/organization/store-platform-closing',{method:'POST',body:JSON.stringify({
        organization_id:org,seller_id:seller,
        request_id:'dapa_'+crypto.randomUUID().replaceAll('-',''),
        expected_version:1,reason})});
      if(epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||document.hidden)return;
      if(result.status!=='appealed'||result.version!==2||
         result.organization_id!==org||result.seller_id!==seller||
         typeof result.deadline_started!=='boolean'){
        const e=Error('İtiraz sonucu doğrulanamadı');e.uncertain=true;throw e;
      }
      platformOwnerUncertain=false;
      form.reset();
      await refreshPlatformClosingOwner(org,request);
    }catch(e){
      if(epoch!==viewEpoch||request!==organizationRequest)return;
      platformOwnerUncertain=!!e.uncertain||e.httpStatus>=500;
      msg.textContent=platformOwnerUncertain?
        'Sonuç belirsiz; tekrar göndermeyin. Önce özel karar durumunu yenileyin.':
        'İtiraz reddedildi. Yetki ve güncel kararı yeniden doğrulayın.';
    }finally{
      platformOwnerPending=false;
      button.disabled=platformOwnerUncertain||platformOwnerState?.first_appeal_open!==true;
    }
  };

  el('store-platform-final-review-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,org=currentOrg,request=organizationRequest,epoch=viewEpoch;
    const seller=el('store-owner-pause-form').elements.namedItem('seller_id')?.value;
    const reason=form.elements.namedItem('reason').value.trim();
    if(!org||!seller||!selectedStoreOwner||document.hidden||
       platformFinalReviewPending||platformFinalReviewUncertain||
       platformOwnerState?.final_review_open!==true||
       platformOwnerState.seller_id!==seller||
       reason.length<10||reason.length>500)return;
    const button=form.querySelector('button'),msg=el('store-platform-appeal-status');
    button.disabled=true;platformFinalReviewPending=true;
    msg.textContent='Üst inceleme başvurusu kaydediliyor…';
    try{
      const result=await api('/organization/store-platform-closing-final-review',{
        method:'POST',body:JSON.stringify({
          organization_id:org,seller_id:seller,
          request_id:'dasfr_'+crypto.randomUUID().replaceAll('-',''),
          expected_version:1,reason})});
      if(epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||document.hidden)return;
      if(result.status!=='review_requested'||
         result.final_review_requested!==true||
         result.permanent_finalization_enabled!==false||
         result.organization_id!==org||result.seller_id!==seller){
        const e=Error('Üst inceleme sonucu doğrulanamadı');
        e.uncertain=true;throw e;
      }
      platformFinalReviewUncertain=false;form.reset();
      await refreshPlatformClosingOwner(org,request);
    }catch(e){
      if(epoch!==viewEpoch||request!==organizationRequest)return;
      platformFinalReviewUncertain=!!e.uncertain||e.httpStatus>=500;
      msg.textContent=platformFinalReviewUncertain?
        'Üst inceleme sonucu belirsiz; yeniden göndermeyin, önce güncel durumu yenileyin.':
        'Üst inceleme başvurusu reddedildi. Yetki ve süreyi yeniden doğrulayın.';
    }finally{
      platformFinalReviewPending=false;
      button.disabled=platformFinalReviewUncertain||
        platformOwnerState?.final_review_open!==true;
    }
  };

  window.addEventListener('pagehide',concealPrivateView);
  window.addEventListener('pageshow',event=>{if(event.persisted){concealPrivateView();load()}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)concealPrivateView(true);else load()});
  window.addEventListener('focus',()=>{if(el('workspace').hidden&&loadedScope==='')load();else observeAccess()});
  // Keep a genuine same-page anchor, but transfer keyboard focus to
  // its heading synchronously. A background Chrome page may throttle RAF.
  // Neither fragment can grant Person/Organization/Store access.
  el('personal-entry').onclick=event=>{
    if(el('workspace').hidden)return;
    const node=event.target;
    const link=node instanceof Element?node.closest('a[href^="#"]'):null;
    if(!link||!el('personal-entry').contains(link))return;
    const hash=link.getAttribute('href');
    if(hash!=='#organizations-title'&&hash!=='#organization-draft-title')return;
    const heading=el(hash.slice(1));
    // Browser fragment history triggers the existing security popstate guard,
    // which must continue concealing private data on history traversal.
    // Navigate visually and by focus without mutating the URL/history.
    event.preventDefault();
    heading.scrollIntoView({block:'start'});
    heading.focus({preventScroll:true});
  };
  window.addEventListener('popstate',()=>{concealPrivateView();load()});
  setInterval(observeAccess,5000);
  el('audit-timeline-refresh').onclick=async()=>{timelineCursor=null;await loadTimeline(currentOrg);};
  el('audit-timeline-next').onclick=async()=>{if(timelineCursor&&currentOrg)await loadTimeline(currentOrg,timelineCursor,true);};
  el('select-org').onsubmit=async e=>{e.preventDefault();await selectOrg(new FormData(e.target).get('organization'))};
  el('session-lock').onclick=lockCurrentSession;el('logout').onclick=()=>logout(false);el('logout-all').onclick=()=>logout(true);let platformStorePolicy=null,platformStoreRequest=0;
  const policyForm=el('platform-store-policy-form');
  const policyStatus=el('platform-store-policy-status');
  const policyApply=el('platform-store-policy-apply');
  const policyInput=el('platform-store-policy-organization');
  function clearPlatformStorePolicy(){
    platformStoreRequest++;platformStorePolicy=null;
    policyApply.disabled=true;policyApply.textContent='Henüz durum doğrulanmadı';
    if(typeof policyForm.reset==='function')policyForm.reset();
    el('platform-store-policy-reason').value='';policyStatus.textContent='';
    el('platform-store-policy-panel').hidden=true;
  }
  policyInput.oninput=()=>{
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
