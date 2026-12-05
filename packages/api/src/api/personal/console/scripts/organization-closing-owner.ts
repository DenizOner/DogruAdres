// Organization-owned closing and appeal controls; server authorization remains authoritative.
export const scriptOrganizationClosingOwner: string = `  let platformOwnerRead=0,platformOwnerPending=false,platformOwnerUncertain=false;
  let platformFinalReviewPending=false,platformFinalReviewUncertain=false;
  let platformOwnerState=null,platformOwnerWrite=0;
  let platformOwnerSeller='';
  function clearPlatformClosingOwner(){
    platformOwnerRead++;platformOwnerWrite++;platformOwnerState=null;platformOwnerSeller='';
    platformOwnerPending=false;platformOwnerUncertain=false;
    platformFinalReviewPending=false;platformFinalReviewUncertain=false;
    el('store-platform-appeal-panel').hidden=true;
    el('store-platform-final-review-form').hidden=true;
    if(typeof el('store-platform-final-review-form')?.reset==='function')el('store-platform-final-review-form').reset();
    const finalReviewBtn=typeof el('store-platform-final-review-form')?.querySelector==='function'?el('store-platform-final-review-form').querySelector('button'):null;
    if(finalReviewBtn)finalReviewBtn.disabled=true;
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
    if(seller!==platformOwnerSeller){clearPlatformClosingOwner();platformOwnerSeller=seller||'';}
    if(!org||!seller||!selectedStoreOwner||document.hidden||platformOwnerPending||platformFinalReviewPending||
       el('store-owner-pause-panel').hidden)return;
    const seq=++platformOwnerRead,epoch=viewEpoch,person=currentPersonId;
    platformOwnerState=null;
    const panel=el('store-platform-appeal-panel'),msg=el('store-platform-appeal-status');
    panel.hidden=true;
    try{
      const data=await api('/organization/store-platform-closing?'+new URLSearchParams({
        organization_id:org,seller_id:seller}).toString());
      if(seq!==platformOwnerRead||epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||seller!==choice.value||person!==currentPersonId||document.hidden)return;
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
      if(seq!==platformOwnerRead||epoch!==viewEpoch||request!==organizationRequest||org!==currentOrg||seller!==choice.value||person!==currentPersonId||document.hidden)return;
      clearPlatformClosingOwner();
      if(![401,403].includes(e.httpStatus)){
        panel.hidden=false;
        msg.textContent='Kapatma kararı güvenle doğrulanamadı; itiraz gönderilemez.';
      }
    }
  }
  if(el('store-platform-appeal-refresh'))el('store-platform-appeal-refresh').onclick=()=>{
    if(platformOwnerPending||platformFinalReviewPending)return;
    platformOwnerUncertain=false;platformFinalReviewUncertain=false;
    if(currentOrg)void refreshPlatformClosingOwner(currentOrg,organizationRequest);
  };
  if(el('store-platform-appeal-form'))el('store-platform-appeal-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,org=currentOrg,request=organizationRequest,epoch=viewEpoch;
    const seller=el('store-owner-pause-form').elements.namedItem('seller_id')?.value;
    const reason=form.elements.namedItem('reason').value.trim();
    if(!org||!seller||!currentPersonId||!selectedStoreOwner||document.hidden||el('workspace').hidden||platformOwnerPending||platformFinalReviewPending||
       platformOwnerUncertain||platformOwnerState?.state!=='notification_unverified'||
       platformOwnerState.first_appeal_open!==true||
       platformOwnerState.seller_id!==seller||reason.length<10||reason.length>500)return;
    const person=currentPersonId,seq=++platformOwnerWrite;
    const current=()=>seq===platformOwnerWrite&&epoch===viewEpoch&&request===organizationRequest&&org===currentOrg&&person===currentPersonId&&seller===el('store-owner-pause-form').elements.namedItem('seller_id')?.value&&!document.hidden&&!el('workspace').hidden;
    const button=form.querySelector('button');
    button.disabled=true;platformOwnerPending=true;
    const msg=el('store-platform-appeal-status');
    msg.textContent='İtiraz kaydediliyor…';
    try{
      const result=await api('/organization/store-platform-closing',{method:'POST',body:JSON.stringify({
        organization_id:org,seller_id:seller,
        request_id:'dapa_'+crypto.randomUUID().replaceAll('-',''),
        expected_version:1,reason})});
      if(!current())return;
      if(result.status!=='appealed'||result.version!==2||
         result.organization_id!==org||result.seller_id!==seller||
         typeof result.deadline_started!=='boolean'){
        const e=Error('İtiraz sonucu doğrulanamadı');e.uncertain=true;throw e;
      }
      platformOwnerUncertain=false;
      form.reset();platformOwnerPending=false;
      await refreshPlatformClosingOwner(org,request);
    }catch(e){
      if(!current())return;
      platformOwnerUncertain=!!e.uncertain||e.httpStatus>=500;
      msg.textContent=platformOwnerUncertain?
        'Sonuç belirsiz; tekrar göndermeyin. Önce özel karar durumunu yenileyin.':
        'İtiraz reddedildi. Yetki ve güncel kararı yeniden doğrulayın.';
    }finally{
      if(current()){
        platformOwnerPending=false;
        button.disabled=platformOwnerUncertain||platformOwnerState?.first_appeal_open!==true;
      }
    }
  };

  if(el('store-platform-final-review-form'))el('store-platform-final-review-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,org=currentOrg,request=organizationRequest,epoch=viewEpoch;
    const seller=el('store-owner-pause-form').elements.namedItem('seller_id')?.value;
    const reason=form.elements.namedItem('reason').value.trim();
    if(!org||!seller||!currentPersonId||!selectedStoreOwner||document.hidden||el('workspace').hidden||
       platformOwnerPending||platformFinalReviewPending||platformFinalReviewUncertain||
       platformOwnerState?.final_review_open!==true||
       platformOwnerState.seller_id!==seller||
       reason.length<10||reason.length>500)return;
    const person=currentPersonId,seq=++platformOwnerWrite;
    const current=()=>seq===platformOwnerWrite&&epoch===viewEpoch&&request===organizationRequest&&org===currentOrg&&person===currentPersonId&&seller===el('store-owner-pause-form').elements.namedItem('seller_id')?.value&&!document.hidden&&!el('workspace').hidden;
    const button=form.querySelector('button'),msg=el('store-platform-appeal-status');
    button.disabled=true;platformFinalReviewPending=true;
    msg.textContent='Üst inceleme başvurusu kaydediliyor…';
    try{
      const result=await api('/organization/store-platform-closing-final-review',{
        method:'POST',body:JSON.stringify({
          organization_id:org,seller_id:seller,
          request_id:'dasfr_'+crypto.randomUUID().replaceAll('-',''),
          expected_version:1,reason})});
      if(!current())return;
      if(result.status!=='review_requested'||
         result.final_review_requested!==true||
         result.permanent_finalization_enabled!==false||
         result.organization_id!==org||result.seller_id!==seller){
        const e=Error('Üst inceleme sonucu doğrulanamadı');
        e.uncertain=true;throw e;
      }
      platformFinalReviewUncertain=false;form.reset();platformFinalReviewPending=false;
      await refreshPlatformClosingOwner(org,request);
    }catch(e){
      if(!current())return;
      platformFinalReviewUncertain=!!e.uncertain||e.httpStatus>=500;
      msg.textContent=platformFinalReviewUncertain?
        'Üst inceleme sonucu belirsiz; yeniden göndermeyin, önce güncel durumu yenileyin.':
        'Üst inceleme başvurusu reddedildi. Yetki ve süreyi yeniden doğrulayın.';
    }finally{
      if(current()){
        platformFinalReviewPending=false;
        button.disabled=platformFinalReviewUncertain||platformOwnerState?.final_review_open!==true;
      }
    }
  };

`;
