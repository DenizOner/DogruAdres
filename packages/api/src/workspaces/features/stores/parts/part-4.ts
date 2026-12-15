// Kişisel konsol istemci betiği alt modülü: stores/part-4.ts
export const scriptStoresPart4: string = `    ownerPausePending=false;ownerPauseUncertain=false;
    const panel=el('store-owner-pause-panel'),form=el('store-owner-pause-form');
    panel.hidden=true;el('store-owner-pause-status').textContent='';
    const select=form?.elements&&typeof form.elements.namedItem==='function'?
      form.elements.namedItem('seller_id'):null;
    if(select)select.disabled=false; // Clear an in-flight mutation's UI lock.
    if(select?.replaceChildren)select.replaceChildren();
    if(typeof form?.querySelectorAll==='function')
      for(const b of form.querySelectorAll('button[type=submit]'))b.disabled=true;
    clearOwnerClosing();
    if(typeof clearPlatformClosingOwner==='function')clearPlatformClosingOwner();
  }
  function ownerPauseButtons(){
    const form=el('store-owner-pause-form');
    if(!form||typeof form.querySelectorAll!=='function')return;
    // A different Store selected mid-write would defer its GET until the
    // old mutation settles, leaving a misleading stale panel. Keep selection
    // stable for this short, pending-only window.
    const select=form.elements&&typeof form.elements.namedItem==='function'?
      form.elements.namedItem('seller_id'):null;
    if(select)select.disabled=ownerPausePending;
    for(const b of form.querySelectorAll('button[type=submit]')){
      b.disabled=ownerPausePending||ownerPauseUncertain||
        !ownerPauseState||ownerPauseState.platform_closed!==false||
        ownerPauseState.store_status!=='open'||
        ownerClosingState?.state==='closing'||
        (b.value==='pause'?ownerPauseState.paused:!ownerPauseState.paused);
    }
  }
  async function refreshOwnerPause(org,request){
    const form=el('store-owner-pause-form');
    const seller=form?.elements&&typeof form.elements.namedItem==='function'?
      form.elements.namedItem('seller_id')?.value:null;
    // A GET begun during a POST cannot reconcile its eventual outcome.
    if(!org||!seller||!selectedStoreOwner||document.hidden||ownerPausePending||
       el('store-owner-pause-panel').hidden)return;
    const seq=++ownerPauseRead,epoch=viewEpoch,st=el('store-owner-pause-status');
    ownerPauseVersion=null;ownerPauseState=null;ownerPauseButtons();ownerClosingButtons();
    st.textContent='Güncel mağaza durumu doğrulanıyor…';
    try{
      const data=await api('/organization/store-owner-pause?'+new URLSearchParams({
        organization_id:org,seller_id:seller
      }).toString());
      if(seq!==ownerPauseRead||epoch!==viewEpoch||
         request!==organizationRequest||org!==currentOrg||
         seller!==form.elements.namedItem('seller_id').value||document.hidden)return;
      if(data.organization_id!==org||data.seller_id!==seller||
         typeof data.paused!=='boolean'||typeof data.platform_closed!=='boolean'||
         !Number.isSafeInteger(data.version)||data.version<0||
         !['open','suspended','terminated'].includes(data.store_status))
        throw Error('Mağaza durumu doğrulanamadı');
      ownerPauseVersion=data.version;ownerPauseState=data;ownerPauseUncertain=false;
      ownerPauseButtons();ownerClosingButtons();
      st.textContent=ownerClosingState?.state==='closing'?
        'Mağaza kalıcı kapatma sürecinde. Geçici ara verme işlemleri kapalı.':
        data.platform_closed?
        'Mağaza platform kararıyla kapatıldı. Satışlar durduruldu; geçici ara verme ve satışa devam işlemleri kapalı.':
        data.store_status!=='open'?
        'Platform kaynaklı askı veya kapanış var. Owner bu ekrandan satış açamaz.':
        data.paused?'Mağaza geçici arada. Adınız korunuyor; yeni satış kabul edilmiyor.':
          'Mağaza satışa açık. Geçici ara verebilirsiniz.';
    }catch{
      if(seq!==ownerPauseRead||request!==organizationRequest||org!==currentOrg)return;
      ownerPauseUncertain=true;ownerPauseButtons();ownerClosingButtons();
      st.textContent='Durum güvenle doğrulanamadı; değişiklik kapatıldı. Yeniden kontrol edin.';
    }
  }
  const ownerPauseForm=el('store-owner-pause-form');
  if(ownerPauseForm?.elements&&typeof ownerPauseForm.elements.namedItem==='function')
  ownerPauseForm.elements.namedItem('seller_id').onchange=()=>{
    ownerPauseUncertain=false;
    if(currentOrg){
      void refreshOwnerPause(currentOrg,organizationRequest);
      void refreshOwnerClosing(currentOrg,organizationRequest);
      if(typeof refreshPlatformClosingOwner==='function')void refreshPlatformClosingOwner(currentOrg,organizationRequest);
    }
  };
  if(el('store-owner-pause-refresh'))el('store-owner-pause-refresh').onclick=()=>{
    if(currentOrg){
      void refreshOwnerPause(currentOrg,organizationRequest);
      void refreshOwnerClosing(currentOrg,organizationRequest);
      if(typeof refreshPlatformClosingOwner==='function')void refreshPlatformClosingOwner(currentOrg,organizationRequest);
    }
  };
  if(ownerPauseForm)ownerPauseForm.onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,action=event.submitter?.value,org=currentOrg;
    const request=organizationRequest,epoch=viewEpoch;
    const seller=form.elements.namedItem('seller_id')?.value;
    if(!org||!selectedStoreOwner||document.hidden||ownerPausePending||
       ownerPauseUncertain||!ownerPauseState||ownerPauseVersion===null||
       ownerPauseState.seller_id!==seller||
       !['pause','resume'].includes(action)||
       ownerPauseState.platform_closed!==false||
       ownerPauseState.store_status!=='open')return;
    if(!confirm(action==='pause'?
      'Bu mağazanın yeni satışlarını hemen durdurmak istiyor musunuz? Mevcut sepetler satın alınamaz.':
      'Bu mağazadaki size ait geçici arayı kaldırmak istiyor musunuz?'))return;
    const expectedVersion=ownerPauseVersion;
    ownerPausePending=true;
    // Cancel prior GET continuations and discard the pre-write version/state.
    ownerPauseRead++;ownerPauseVersion=null;ownerPauseState=null;
    ownerPauseButtons();
    const st=el('store-owner-pause-status');
    st.textContent='İşlem yetki ve mağaza durumuyla birlikte kaydediliyor…';
    const id='dasp_'+crypto.randomUUID().replace(/-/g,'');
    try{
      const result=await api('/organization/store-owner-pause',{method:'POST',body:JSON.stringify({
        action,organization_id:org,seller_id:seller,request_id:id,
        expected_version:expectedVersion
      })});
      if(request!==organizationRequest||epoch!==viewEpoch||
         org!==currentOrg||seller!==form.elements.namedItem('seller_id').value)return;
      if(result.organization_id!==org||result.seller_id!==seller||
         result.status!==(action==='pause'?'paused':'resumed')||
         !Number.isSafeInteger(result.version)||result.version<0||
         typeof result.replayed!=='boolean'){
        const error=Error('Sonuç doğrulanamadı');
        error.uncertain=true;throw error;
      }
      // Release the mutation gate only once settled. Keep controls locked
      // until a NEW authorized GET returns a valid post-write state.
      ownerPauseUncertain=true;ownerPausePending=false;
      await refreshOwnerPause(org,request);
      if(request===organizationRequest&&org===currentOrg)
        void organizationStores(org,request);
    }catch(e){
      if(request!==organizationRequest||epoch!==viewEpoch||org!==currentOrg)return;
      ownerPauseUncertain=!!e.uncertain||e.httpStatus>=500;
      st.textContent=ownerPauseUncertain?
        'Sonuç belirsiz; tekrar işlem göndermeyin. Durumu yenileyin.':
        'İşlem reddedildi. Güncel mağaza durumunu yeniden kontrol edin.';
      ownerPauseButtons();
    }finally{
      ownerPausePending=false;ownerPauseButtons();
    }
  };

  // Owner closing is independent of the temporary-pause ledger and cannot
  // invoke native reversible Seller termination from this page.
  let ownerClosingRead=0,ownerClosingPending=false,ownerClosingUncertain=false;
  let ownerClosingState=null;
  function clearOwnerClosing(){
    ownerClosingRead++;ownerClosingPending=false;ownerClosingUncertain=false;
    ownerClosingState=null;
    el('store-owner-closing-panel').hidden=true;
    el('store-owner-closing-choice').textContent='';
    el('store-owner-closing-status').textContent='';
    const form=el('store-owner-closing-form');
    if(form?.elements&&typeof form.elements.namedItem==='function'){
      const ack=form.elements.namedItem('consequences_acknowledged');
      if(ack)ack.checked=false;
    }
    if(typeof form?.querySelectorAll==='function')
      for(const b of form.querySelectorAll('button[type=submit]'))b.disabled=true;
  }
  function ownerClosingButtons(){
    const form=el('store-owner-closing-form');
    if(!form?.elements||typeof form.elements.namedItem!=='function'||
       typeof form.querySelectorAll!=='function')return;
    const agreed=form.elements.namedItem('consequences_acknowledged')?.checked===true;
    for(const b of form.querySelectorAll('button[type=submit]')){
      b.disabled=ownerClosingPending||ownerClosingUncertain||
        (b.value==='start'&&!agreed)||!ownerClosingState||
        (b.value==='start'?
          ownerPauseState?.platform_closed!==false||
          ownerClosingState.state==='closing'||ownerClosingState.store_status!=='open':
          ownerClosingState.state!=='closing'||ownerClosingState.can_withdraw!==true);
    }
  }
  async function refreshOwnerClosing(org,request){
    const choice=el('store-owner-pause-form')?.elements.namedItem('seller_id');
    const seller=choice?.value;
    if(!org||!seller||!selectedStoreOwner||document.hidden||
       el('store-owner-pause-panel').hidden)return;
    const seq=++ownerClosingRead,epoch=viewEpoch;
    const st=el('store-owner-closing-status'),panel=el('store-owner-closing-panel');
    ownerClosingState=null;panel.hidden=false;
    el('store-owner-closing-choice').textContent='Seçili mağaza: '+
      (choice.selectedOptions?.[0]?.textContent||seller);
    ownerClosingButtons();ownerPauseButtons();
    st.textContent='Kapatma durumu doğrulanıyor…';
    try{
      const data=await api('/organization/store-owner-closing?'+new URLSearchParams({
        organization_id:org,seller_id:seller
      }).toString());
      if(seq!==ownerClosingRead||epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||seller!==choice.value||document.hidden)return;
      if(data.organization_id!==org||data.seller_id!==seller||
         !['none','closing','withdrawn'].includes(data.state)||
         !['open','suspended','terminated'].includes(data.store_status)||
         !Number.isSafeInteger(data.version)||data.version<0||
         typeof data.can_withdraw!=='boolean'||
         !Number.isSafeInteger(data.remaining_seconds)||
         data.remaining_seconds<0||data.remaining_seconds>2592000||
         data.permanent_finalization_enabled!==false||
         !data.email_notice||
         !['not_applicable','queued','pending','inflight','accepted',
           'failed','unverified_identity','uncertain','invalidated']
           .includes(data.email_notice.status)||
         !Number.isSafeInteger(data.email_notice.attempts)||
         data.email_notice.attempts<0||data.email_notice.attempts>4||
         typeof data.email_notice.smtp_accepted!=='boolean'||
         data.email_notice.mailbox_delivery_verified!==false||
         !data.notification_coverage||
         !Number.isSafeInteger(data.notification_coverage.protected_owners)||
         data.notification_coverage.protected_owners<0||
         data.notification_coverage.protected_owners>100||
         !Number.isSafeInteger(data.notification_coverage.personal_receipts)||
         data.notification_coverage.personal_receipts<0||
         data.notification_coverage.personal_receipts>
           data.notification_coverage.protected_owners||
         data.notification_coverage.mailbox_delivery_verified!==false||
         (data.state!=='none'&&
           (!Number.isFinite(new Date(data.due_at).getTime())||
            !Number.isFinite(new Date(data.started_at).getTime()))))
        throw Error('Kapatma durumu doğrulanamadı');
      ownerClosingState=data;ownerClosingUncertain=false;
      ownerClosingButtons();ownerPauseButtons();
      if(data.state==='closing'){
        const deadline=new Date(data.due_at).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'});
        const left=data.remaining_seconds;
        const days=Math.floor(left/86400),hours=Math.floor((left%86400)/3600);
        const minutes=Math.floor((left%3600)/60),seconds=left%60;
        st.textContent=left===0?
          '30 günlük bekleme süresi doldu. Yeni satışlar hâlâ kapalı. '+
          'Kapatma güvenlik kontrolleri tamamlanmadan geri dönüşsüz işlem yapılmıyor. '+
          'Sürenin dolması mağaza adını veya geçmiş siparişleri kendiliğinden değiştirmez. '+
          'Geri çekme süresi sona erdi.':
          'Yeni satışlar durduruldu. Kalan süre (yenilendiğinde): '+
          days+' gün, '+hours+' saat, '+minutes+' dakika, '+seconds+
          ' saniye. 30 günlük sürenin bitişi: '+deadline+
          (data.can_withdraw?' — Süre dolmadan geri çekebilirsiniz.':
          ' — Güncel geri çekme hakkı doğrulanamadı; yeniden kontrol edin.');
        el('store-owner-pause-status').textContent=
          'Mağaza için kapatma talebi etkin; geçici ara verme kullanılamaz.';
      }else if(data.state==='withdrawn'){
        st.textContent='Kapatma talebi geri çekildi. Diğer satış engelleri geçerliliğini korur.';
      }else st.textContent='Aktif 30 günlük kapatma talebi bulunmuyor.';
      if(data.state!=='none'){
        // The current event's aggregate in-account receipts are visible in
        // BOTH closing and withdrawn states, never proof of mailbox delivery.
        const coverage=data.notification_coverage;
        st.textContent+=' Korunan Owner bildirim kayıtları: '+
          coverage.personal_receipts+'/'+coverage.protected_owners+
          ' kişiye özel kayıt oluşturuldu. E-posta teslimi veya okunma bu sayılardan doğrulanmaz.';
        // This is the current logged-in Person's private security notice.
        // SMTP acceptance is NOT mailbox delivery or proof of reading.
        const notice=data.email_notice;
        const labels={
          not_applicable:'Bu hesabınız için bildirim alıcısı kaydı bulunamadı.',
          queued:'Kişisel bildirim kaydedildi; e-posta denemesi sırada.',
          pending:'E-posta denemesi planlandı.',
          inflight:'E-posta denemesi sürüyor.',
          accepted:'SMTP sunucusu e-postayı kabul etti; posta kutusuna teslim doğrulanmadı.',
          failed:'Son e-posta denemesi başarısız; teslim doğrulanmadı.',
          unverified_identity:'Doğrulanmış e-posta kimliği bulunamadı; teslim doğrulanmadı.',
          uncertain:'E-posta gönderim sonucu belirsiz; teslim doğrulanmadı.',
          invalidated:'Bu olay için gönderim yetki veya kapatma değişimi nedeniyle geçersiz.'
        };
        st.textContent+=' Kişisel güvenlik e-postanız: '+
          labels[notice.status]+
          (notice.attempts>0?' Deneme sayısı: '+notice.attempts+'.':'')+
          (notice.status!=='accepted'&&notice.smtp_accepted?
            ' Önceki bir denemeyi SMTP kabul etmişti; teslim yine doğrulanmadı.':'');
      }
    }catch{
      if(seq!==ownerClosingRead||request!==organizationRequest||org!==currentOrg)return;
      ownerClosingUncertain=true;ownerClosingButtons();ownerPauseButtons();
      st.textContent='Kapatma durumu doğrulanamadı; işlem kapatıldı. Yeniden kontrol edin.';
    }
  }
  const ownerClosingForm=el('store-owner-closing-form');
  if(ownerClosingForm?.elements&&typeof ownerClosingForm.elements.namedItem==='function'){
    const ack=ownerClosingForm.elements.namedItem('consequences_acknowledged');
    if(ack)ack.onchange=ownerClosingButtons;
  }
  if(el('store-owner-closing-refresh'))el('store-owner-closing-refresh').onclick=()=>{
    if(currentOrg)void refreshOwnerClosing(currentOrg,organizationRequest);
  };
  if(ownerClosingForm)ownerClosingForm.onsubmit=async event=>{
    event.preventDefault();
    const action=event.submitter?.value,org=currentOrg,request=organizationRequest;
    const epoch=viewEpoch,choice=el('store-owner-pause-form').elements.namedItem('seller_id');
    const seller=choice?.value,state=ownerClosingState;
    if(!org||!selectedStoreOwner||document.hidden||ownerClosingPending||
       ownerClosingUncertain||!state||state.seller_id!==seller||
       (action==='start'&&
         !ownerClosingForm.elements.namedItem('consequences_acknowledged').checked)||
       !['start','withdraw'].includes(action)||
       (action==='start'&&(ownerPauseState?.platform_closed!==false||
         state.state==='closing'||state.store_status!=='open'))||
       (action==='withdraw'&&(state.state!=='closing'||!state.can_withdraw)))return;
    if(!confirm(action==='start'?
      'Bu mağazanın yeni satışlarını hemen durdurmak ve 30 günlük kalıcı kapatma sürecini başlatmak istiyor musunuz?':
      'Henüz kesinleşmemiş bu kapatma talebini geri çekmek istiyor musunuz?'))return;
    ownerClosingPending=true;ownerClosingButtons();ownerPauseButtons();
    const st=el('store-owner-closing-status');
    st.textContent='Güncel yetki, sürüm ve süre doğrulanarak kayıt yapılıyor…';
    const id='dasc_'+crypto.randomUUID().replace(/-/g,'');
    try{
      const result=await api('/organization/store-owner-closing',{method:'POST',body:JSON.stringify({
        action,organization_id:org,seller_id:seller,request_id:id,
        expected_version:state.version,
        ...(action==='start'?{consequences_acknowledged:true}:{})
      })});
      if(epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||choice.value!==seller||document.hidden)return;
      if(result.seller_id!==seller||result.status!==(action==='start'?'closing':'withdrawn')||
         !Number.isSafeInteger(result.version)){
        const err=Error('İşlemin sonucu doğrulanamadı');err.uncertain=true;throw err;
      }
      ownerClosingUncertain=false;
      ownerClosingForm.elements.namedItem('consequences_acknowledged').checked=false;
      await refreshOwnerClosing(org,request);
      if(request===organizationRequest&&org===currentOrg)
        void organizationStores(org,request);
    }catch(error){
      if(epoch!==viewEpoch||request!==organizationRequest||org!==currentOrg)return;
      ownerClosingUncertain=!!error.uncertain||error.httpStatus>=500;
      st.textContent=ownerClosingUncertain?
        'Sonuç belirsiz. Tekrar göndermeyin; özel durumu yeniden kontrol edin.':
        'İşlem reddedildi. Yeniden güçlü doğrulama veya güncel mağaza kaydı gerekebilir.';
      ownerClosingButtons();ownerPauseButtons();
    }finally{
      ownerClosingPending=false;ownerClosingButtons();ownerPauseButtons();
    }
  };

  let organizationStoresBusyKey=null;
  async function organizationStores(org,request){
    if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
    // A second refresh of this same Owner/Organization while the ordinary
    // or private rename-only GET is pending would see a temporarily empty
    // select and wrongly discard its prepared Store. Serialize that cycle.
    const key=org+'|'+request;
    if(organizationStoresBusyKey===key)return;
    organizationStoresBusyKey=key;
    const refreshButton=el('org-stores-refresh');
    refreshButton.disabled=true;
    const seq=++storeRequest;
    // Capture the exact prepared Store before the ordinary list clears the
    // native select. A later rename-only response must never select another.
    const existingRenameForm=el('store-rename-form');
    // Capture at the moment options are replaced (not before the HTTP GET):
    // the Owner may have changed selection while the request was pending.
    let preparedRenameSeller='',hadPreparedRename=false;
    const target=el('org-stores'),message=el('org-stores-status');
    el('org-stores-panel').hidden=false;
    target.replaceChildren();message.textContent='Mağazalar kontrol ediliyor…';
    el('org-stores-refresh').hidden=false;
    try{
      const data=await api('/organization/stores?organization='+encodeURIComponent(org));
      if(request!==organizationRequest||seq!==storeRequest||currentOrg!==org||document.hidden)return;
      if(data.organization_id!==org||!Array.isArray(data.stores)||
          data.stores.some(s=>typeof s?.id!=='string'||!/^sel_[A-Za-z0-9_-]+$/.test(s.id)||typeof s.name!=='string')||
          new Set(data.stores.map(s=>s.id)).size!==data.stores.length)throw new Error('Mağaza yanıtı doğrulanamadı');
      for(const store of data.stores){
        const line=document.createElement('p');
        line.textContent=store.name+' — '+store.id;
        target.append(line);
      }
      message.textContent=data.stores.length?'Yetkili mağazalar güncellendi.':'Bu kuruluşta görüntülenebilir onaylı mağaza bulunmuyor.';
      const renameForm=el('store-rename-form');
      const select=renameForm?.elements&&typeof renameForm.elements.namedItem==='function'?
        renameForm.elements.namedItem('seller_id'):null;
      if(select&&typeof select.replaceChildren==='function'){
        preparedRenameSeller=select.value||'';
        hadPreparedRename=!!(existingRenameForm.elements.namedItem('name').value||
          existingRenameForm.elements.namedItem('handle').value||
          existingRenameForm.elements.namedItem('risk_acknowledged').checked);
        select.replaceChildren();
        el('store-rename-panel').hidden=true;
        if(selectedStoreOwner){
          // A rename-only HTTP read may be slower than the ordinary Store
          // list or may fail. Never block open Store rendering or re-open
          // stale private values after a different Organization is selected.
          await (async()=>{
            try{
              const renameData=await api('/organization/stores?organization='+
                encodeURIComponent(org)+'&purpose=rename');
              if(request!==organizationRequest||seq!==storeRequest||
                 currentOrg!==org||document.hidden||!selectedStoreOwner)return;
              if(renameData.organization_id!==org||
                 !Array.isArray(renameData.stores)||renameData.stores.length>50||
                 renameData.stores.some(s=>typeof s?.id!=='string'||
                   !/^sel_[A-Za-z0-9_-]+$/.test(s.id)||
                   typeof s?.name!=='string'||
                   !['open','suspended'].includes(s?.status))||
                 new Set(renameData.stores.map(s=>s.id)).size!==renameData.stores.length)
                throw Error('Name-management Store response invalid');
              const sameSeller=preparedRenameSeller&&
                renameData.stores.some(store=>store.id===preparedRenameSeller);
              select.replaceChildren();
              for(const store of renameData.stores){
                const opt=document.createElement('option');
                opt.value=store.id;
                opt.textContent=store.name+
                  (store.status==='suspended'?' — askıda':'');
                select.append(opt);
              }
              if(sameSeller)select.value=preparedRenameSeller;
              else if(preparedRenameSeller||hadPreparedRename||renameTargetMustSelect){
                // Never bind a prepared name/handle/explicit risk consent to
                // the first option after the original Store loses authority.
                const placeholder=document.createElement('option');
                placeholder.value='';placeholder.textContent='Mağazayı yeniden seçin';
                select.prepend(placeholder);select.value='';
                existingRenameForm.elements.namedItem('name').value='';
                existingRenameForm.elements.namedItem('handle').value='';
                existingRenameForm.elements.namedItem('risk_acknowledged').checked=false;
                renameTargetMustSelect=true;
                renameRead++;renameUncertain=true;
                el('store-rename-history').replaceChildren();
                existingRenameForm.querySelector('button[type=submit]').disabled=true;
                el('store-rename-status').textContent=
                  'Önceki mağaza artık yetkili listede yok. Yeni mağazayı seçip adı, bağlantıyı ve risk kabulünü yeniden doldurun.';
              }
              el('store-rename-panel').hidden=renameData.stores.length===0;
              if(!el('store-rename-panel').hidden&&select.value)
                void refreshStoreRename(org,request);
              // Owner's pause selector is private and independent from the
              // commercial Store picker. It also lists a currently paused
              // native-OPEN Store so its Owner can safely resume.
              const pauseForm=el('store-owner-pause-form');
              const pauseChoice=pauseForm?.elements&&
                typeof pauseForm.elements.namedItem==='function'?
                pauseForm.elements.namedItem('seller_id'):null;
              if(pauseChoice&&typeof pauseChoice.replaceChildren==='function'&&
                 !ownerPausePending){
                // Native disabled selectors may still be changed by code.
                // Never rebind an in-flight pause to the first listed Store.
                const previousSeller=pauseChoice.value;
                pauseChoice.replaceChildren();
                for(const store of renameData.stores){
                  const opt=document.createElement('option');
                  opt.value=store.id;
                  opt.textContent=store.name+
                    (store.status==='suspended'?' — platform askısında':'');
                  pauseChoice.append(opt);
                }
                if(previousSeller&&renameData.stores.some(s=>s.id===previousSeller))
                  pauseChoice.value=previousSeller;
                else if(previousSeller){
                  const placeholder=document.createElement('option');
                  placeholder.value='';placeholder.textContent='Mağazayı yeniden seçin';
                  pauseChoice.prepend(placeholder);pauseChoice.value='';
                  clearPlatformClosingOwner();
                  ownerPauseRead++;ownerPauseVersion=null;ownerPauseState=null;
                  ownerPauseUncertain=true;ownerPauseButtons();ownerClosingButtons();
                  el('store-owner-pause-status').textContent=
                    'Önceki mağaza artık yetkili listede yok. Yeniden seçim ve durum doğrulaması gerekli.';
                }
                el('store-owner-pause-panel').hidden=renameData.stores.length===0;
                if(renameData.stores.length&&pauseChoice.value){
                  void refreshOwnerPause(org,request);
                  void refreshOwnerClosing(org,request);
                  if(typeof refreshPlatformClosingOwner==='function')void refreshPlatformClosingOwner(org,request);
                }
              }

            }catch{
              if(request!==organizationRequest||seq!==storeRequest||
                 currentOrg!==org||document.hidden)return;
              clearOwnerPause();
              renameRead++;renameUncertain=true;
              if(typeof existingRenameForm?.reset==='function')existingRenameForm.reset();
              existingRenameForm?.querySelector('button[type=submit]')?.setAttribute('disabled','');
              select.replaceChildren();
              el('store-rename-history').replaceChildren();
              el('store-rename-panel').hidden=true;
              el('store-rename-status').textContent=
                'Mağaza adı yönetimi doğrulanamadı. Yeniden deneyin.';
            }
          })();
        }
      }
    }catch(e){
      if(request!==organizationRequest||seq!==storeRequest||currentOrg!==org)return;
      // Preserve the selected Owner only for a transient list failure.
      // A definite access denial must not retain even client-side Owner UI state.
      target.replaceChildren();clearStoreRename(![401,403,404].includes(e.httpStatus));
      if(e.httpStatus===401){concealPrivateView();if(typeof showLoginAfterLockCheck==='function')void showLoginAfterLockCheck();else el('login').hidden=false;return}
      message.textContent=[403,404].includes(e.httpStatus)?'Bu kuruluşun mağazalarına erişim izniniz yok.':'Mağazalar doğrulanamadı. Yeniden deneyin.';
    }finally{
      if(organizationStoresBusyKey===key){
        organizationStoresBusyKey=null;
        refreshButton.disabled=false;
      }
    }
  }



  // Follow management is independent of the visible catalogue. A Store
  // may disappear from catalog while its Organization-owned follow persists.
  let buyerFollowRequest=0,buyerFollowCursor=null,buyerFollowNext=null;
`;
