// Kişisel konsol istemci betiği alt modülü: stores/part-3.ts
export const scriptStoresPart3: string = `        const e=new Error('İzin sonucu belirsiz');e.uncertain=true;throw e;
      }
      el('store-draft-grants-status').textContent=action==='grant'?
        'Çalışana taslak düzenleme izni verildi. Başvuru gönderme hakkı verilmedi.':
        'Çalışanın taslak düzenleme izni kaldırıldı. Şirket taslakları korundu.';
      storeDraftWritePending=false;
      void storeDraftPermissions(org,request,true);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      storeDraftWritePending=false;
      storeDraftWriteUncertain=!!e.uncertain;
      // An uncertain or denied write needs a fresh authorized read before
      // the next attempt; neither error may enable a stale grant button.
      storeDraftPermissionsVerified=false;
      updateStoreDraftActionButtons();
      el('store-draft-grants-status').textContent=e.uncertain?
        'İzin sonucu belirsiz; işlemi tekrarlamadan önce izinleri yenileyin.':
        'İzin işlemi reddedildi; yeniden denemeden önce izinleri yenileyin.';
    }
  };

  // Store Buyer Organization policy remains separate from member permissions.
  // Only this selected legal Organization's Owner sees the controls; the
  // server independently checks fresh Owner, verified Store origin and native
  // Seller/Member before every write. Visibility is NOT authorization.
  let storeBlockRequest=0,priceGroupListRequest=0,priceGroupActionRequest=0;
  let priceGroupActionPending=false,priceGroupCurrentAction=null;
  const priceGroupUncertain=new Map();
  const priceGroupWarning='Önceki mağazadaki işlem veya önceki grup/alıcı seçimi sonuçlanmış olabilir. İlgili kaydı kontrol edin.';
  function showPriceGroupStatus(value=''){
    const warning=priceGroupUncertain.size?priceGroupWarning:'';
    el('store-price-group-status').textContent=
      value&&warning?value+' '+warning:value||warning;
  }
  function clearStoreBlock(){
    storeBlockRequest++;priceGroupActionRequest++;
    priceGroupActionPending=false;priceGroupCurrentAction=null;
    // Never carry an earlier Person/Organization's private outcome across
    // the permission boundary or after workspace concealment.
    priceGroupUncertain.clear();
    el('store-price-group-panel').hidden=true;
    el('store-price-group-status').textContent='';
    clearStorePriceGroupChoices();
    const gf=el('store-price-group-form');
    const gs=gf?.elements&&typeof gf.elements.namedItem==='function'?
      gf.elements.namedItem('seller_id'):null;
    if(gs&&typeof gs.replaceChildren==='function')gs.replaceChildren();
    if(gf&&typeof gf.querySelectorAll==='function')
      for(const button of gf.querySelectorAll('button'))button.disabled=true;
    if(gf&&typeof gf.reset==='function')gf.reset();
    const panel=el('store-block-panel'),form=el('store-block-form');
    if(panel)panel.hidden=true;
    const msg=el('store-block-status');if(msg)msg.textContent='';
    if(form&&typeof form.querySelectorAll==='function'){
      for(const select of form.querySelectorAll('select'))select.replaceChildren();
      for(const button of form.querySelectorAll('button'))button.disabled=true;
      if(typeof form.reset==='function')form.reset();
    }
  }
  // This picker is convenience only; the existing grant endpoint still
  // verifies the current native Seller->CustomerGroup link on every write.
  function clearStorePriceGroupChoices(){
    priceGroupListRequest++;
    const choice=el('store-price-group-choice');
    if(choice&&typeof choice.replaceChildren==='function'){
      choice.replaceChildren();choice.disabled=true;
    }
    const msg=el('store-price-group-options-status');
    if(msg)msg.textContent='';
    const form=el('store-price-group-form');
    const field=form?.elements&&typeof form.elements.namedItem==='function'?
      form.elements.namedItem('customer_group_id'):null;
    if(field)field.value='';
  }
  async function storePriceGroupChoices(org,seller_id,request){
    clearStorePriceGroupChoices();
    if(request!==organizationRequest||currentOrg!==org||
       document.hidden||el('workspace').hidden||
       !/^sel_[A-Za-z0-9_-]+$/.test(seller_id))return;
    // A Store change invalidates the old UI action, not the server write.
    // Its result may be committed: never call the previous action cancelled.
    if(priceGroupActionPending&&priceGroupCurrentAction){
      const older=priceGroupUncertain.get(priceGroupCurrentAction.key);
      if(!older||(older.kind==='read'&&priceGroupCurrentAction.kind!=='read'))
        priceGroupUncertain.set(priceGroupCurrentAction.key,priceGroupCurrentAction);
    }
    ++priceGroupActionRequest;
    priceGroupActionPending=false;priceGroupCurrentAction=null;
    const actionForm=el('store-price-group-form');
    if(actionForm)for(const button of actionForm.querySelectorAll('button'))
      button.disabled=false;
    // The warning survives A->B->A and other switches until the same
    // scoped record has been rechecked after its original request settled.
    showPriceGroupStatus();
    const seq=priceGroupListRequest;
    const choice=el('store-price-group-choice'),
      message=el('store-price-group-options-status');
    if(!choice||!message)return;
    message.textContent='Bu mağazanın müşteri grupları kontrol ediliyor…';
    try{
      const data=await api('/organization/store-price-groups?'+new URLSearchParams({
        organization_id:org,seller_id,view:'list'
      }).toString());
      if(seq!==priceGroupListRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden||
         el('store-price-group-form')?.elements?.namedItem('seller_id')?.value!==seller_id)return;
      if(data.organization_id!==org||data.seller_id!==seller_id||
         !Array.isArray(data.groups)||data.groups.length>100||
         data.groups.some(g=>typeof g?.id!=='string'||
           !/^cusgroup_[A-Za-z0-9_-]+$/.test(g.id)||
           typeof g.name!=='string'||g.name.length>160)||
         new Set(data.groups.map(g=>g.id)).size!==data.groups.length)
        throw Error('Grup yanıtı doğrulanamadı');
      const options=document.createDocumentFragment();
      const blank=document.createElement('option');
      blank.value='';blank.textContent='Grup seçin';options.append(blank);
      for(const group of data.groups){
        const option=document.createElement('option');
        option.value=group.id;option.textContent=group.name;options.append(option);
      }
      choice.replaceChildren(options);
      choice.disabled=data.groups.length===0;
      message.textContent=data.groups.length?
        'Bu mağazanın gruplarından birini seçin; seçim başka mağazada geçerli değildir.':
        'Bu mağazada seçilebilir müşteri grubu bulunamadı.';
    }catch(e){
      if(seq!==priceGroupListRequest||request!==organizationRequest||currentOrg!==org)return;
      choice.replaceChildren();choice.disabled=true;
      message.textContent='Mağaza grupları yetki nedeniyle yüklenemedi.';
    }
  }
  const priceGroupChoice=el('store-price-group-choice');
  if(priceGroupChoice)priceGroupChoice.onchange=()=>{
    const field=el('store-price-group-form')?.elements?.namedItem('customer_group_id');
    if(field)field.value=/^cusgroup_[A-Za-z0-9_-]+$/.test(priceGroupChoice.value)?
      priceGroupChoice.value:'';
  };
  async function storeBlockStores(org,request){
    if(request!==organizationRequest||currentOrg!==org||
      document.hidden||el('workspace').hidden)return;
    const seq=++storeBlockRequest,panel=el('store-block-panel');
    const form=el('store-block-form'),msg=el('store-block-status');
    if(!panel||!form||!form.elements)return;
    panel.hidden=true;msg.textContent='Mağaza izinleri kontrol ediliyor…';
    try{
      const data=await api('/organization/stores?organization='+encodeURIComponent(org));
      if(seq!==storeBlockRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden)return;
      if(data.organization_id!==org||!Array.isArray(data.stores)||
         data.stores.length>50||
         data.stores.some(s=>typeof s.id!=='string'||
           !/^sel_[A-Za-z0-9_-]+$/.test(s.id)||typeof s.name!=='string')||
         new Set(data.stores.map(s=>s.id)).size!==data.stores.length)
        throw new Error('Mağazalar doğrulanamadı');
      const select=form.elements.namedItem('seller_id');
      select.replaceChildren();
      for(const store of data.stores){
        const option=document.createElement('option');
        option.value=store.id;option.textContent=store.name;select.append(option);
      }
      for(const button of form.querySelectorAll('button'))
        button.disabled=data.stores.length===0;
      panel.hidden=data.stores.length===0;
      const gf=el('store-price-group-form');
      const gs=gf?.elements&&typeof gf.elements.namedItem==='function'?
        gf.elements.namedItem('seller_id'):null;
      if(gs&&typeof gs.replaceChildren==='function'){
        gs.replaceChildren();
        for(const option of select.options)gs.append(option.cloneNode(true));
        for(const button of gf.querySelectorAll('button'))button.disabled=data.stores.length===0;
        el('store-price-group-panel').hidden=data.stores.length===0;
        gs.onchange=()=>storePriceGroupChoices(org,gs.value,request);
        if(data.stores.length)void storePriceGroupChoices(org,gs.value,request);
      }
      msg.textContent=data.stores.length?
        'Yalnız kendi mağazanız için alıcı kuruluş engeli koyabilirsiniz.':
        'Onaylı mağaza bulunamadı.';
    }catch(e){
      if(seq!==storeBlockRequest||request!==organizationRequest||currentOrg!==org)return;
      panel.hidden=true;
      msg.textContent='Mağaza politikası yönetme izniniz doğrulanamadı.';
    }
  }
  const storeBlockForm=el('store-block-form');
  if(storeBlockForm)storeBlockForm.onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden)return;
    const request=organizationRequest,org=currentOrg,form=event.currentTarget;
    const action=event.submitter?.value;
    if(!org||!['block','unblock'].includes(action))return;
    const seller_id=form.elements.namedItem('seller_id')?.value;
    const buyer_organization_id=String(
      form.elements.namedItem('buyer_organization_id')?.value||'').trim();
    if(!/^sel_[A-Za-z0-9_-]+$/.test(seller_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(buyer_organization_id))return;
    const msg=el('store-block-status');
    for(const button of form.querySelectorAll('button'))button.disabled=true;
    msg.textContent='Mağaza politikası sunucuda doğrulanıyor…';
    try{
      const result=await api('/organization/store-buyer-blocks',{method:'POST',body:JSON.stringify({
        action,organization_id:org,seller_id,buyer_organization_id
      })});
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(result.status!==(action==='block'?'blocked':'unblocked'))
        throw new Error('Yanıt doğrulanamadı');
      msg.textContent=action==='block'?
        'Alıcı kuruluş bu mağazada engellendi.':
        'Bu mağazadaki alıcı kuruluş engeli kaldırıldı.';
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      msg.textContent=e.uncertain?
        'Sonuç belirsiz. Yeniden işlem göndermeden önce yetkili kayıt kontrolü gerekli.':
        'İşlem reddedildi; mağaza politikasını değiştiremediniz.';
    }finally{
      if(request===organizationRequest&&currentOrg===org&&!document.hidden)
        for(const button of form.querySelectorAll('button'))button.disabled=false;
    }
  };

  const priceGroupForm=el('store-price-group-form');
  if(priceGroupForm)priceGroupForm.onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden)return;
    const request=organizationRequest,org=currentOrg,form=event.currentTarget;
    const action=event.submitter?.value;
    if(!org||!['grant','revoke','read'].includes(action))return;
    const seller_id=form.elements.namedItem('seller_id')?.value;
    const customer_group_id=String(form.elements.namedItem('customer_group_id')?.value||'').trim();
    const buyer_organization_id=String(form.elements.namedItem('buyer_organization_id')?.value||'').trim();
    if(!/^sel_[A-Za-z0-9_-]+$/.test(seller_id)||
       !/^cusgroup_[A-Za-z0-9_-]+$/.test(customer_group_id)||
       !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(buyer_organization_id))return;
    const key=JSON.stringify([org,seller_id,customer_group_id,buyer_organization_id]);
    // A Store switch only unlocks OTHER scopes. It must not permit a
    // duplicate grant/revoke while this exact record's outcome is unknown.
    const previous=priceGroupUncertain.get(key);
    if(action!=='read'&&((previous&&previous.kind!=='read')||
       (priceGroupActionPending&&priceGroupCurrentAction?.key===key&&
        priceGroupCurrentAction.kind!=='read'))){
      showPriceGroupStatus('Bu kayıt için önceki değişiklik henüz doğrulanmadı. Yeni işlem göndermeden önce sonucu kontrol edin.');
      return;
    }
    // An old GET is not a write and cannot bar a new authorized change.
    if(action!=='read'&&previous?.kind==='read')priceGroupUncertain.delete(key);
    const seq=++priceGroupActionRequest;
    const currentAction={key,settled:false,kind:action};
    const sameSelection=()=>form.elements.namedItem('seller_id')?.value===seller_id&&
      String(form.elements.namedItem('customer_group_id')?.value||'').trim()===customer_group_id&&
      String(form.elements.namedItem('buyer_organization_id')?.value||'').trim()===buyer_organization_id;
    // A read begun before an older write settles cannot clear an unknown
    // outcome: it could have observed the old state before the write commits.
    const recheck=action==='read'&&priceGroupUncertain.get(key)?.settled===true?
      priceGroupUncertain.get(key):null;
    priceGroupCurrentAction=currentAction;
    priceGroupActionPending=true;
    for(const button of form.querySelectorAll('button'))button.disabled=true;
    showPriceGroupStatus('Yetkili mağaza ve alıcı işletme denetleniyor…');
    try{
      const data={organization_id:org,seller_id,customer_group_id,buyer_organization_id};
      const result=action==='read'?
        await api('/organization/store-price-groups?'+new URLSearchParams(data).toString()):
        await api('/organization/store-price-groups',{method:'POST',body:JSON.stringify({...data,action})});
      if(seq!==priceGroupActionRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden||el('workspace').hidden||
         form.elements.namedItem('seller_id')?.value!==seller_id)return;
      if(!['active','revoked'].includes(result?.status)||
         (action==='grant'&&result.status!=='active')||
         (action==='revoke'&&result.status!=='revoked')){
        const e=new Error('Yetki sonucu doğrulanamadı');
        // A syntactically valid but unusable POST response is still unknown.
        e.uncertain=action!=='read';
        throw e;
      }
      if(!sameSelection()){
        // The response belongs to the submitted tuple, not the fields now
        // visible in the form. Keep the original write scoped for recheck.
        if(action!=='read'&&!priceGroupUncertain.has(key))
          priceGroupUncertain.set(key,currentAction);
        showPriceGroupStatus(action==='read'?
          'Seçim değişti. Yeni seçimin kaydını yeniden kontrol edin.':'');
        return;
      }
      if(recheck&&priceGroupUncertain.get(key)===recheck)
        priceGroupUncertain.delete(key);
      showPriceGroupStatus(result.status==='active'?
        'Alıcı işletme bu mağazanın özel fiyat grubuna kabul edilmiş.':
        'Bu işletmenin bu mağaza grubunda geçerli üyeliği yok.');
    }catch(e){
      if(e.uncertain&&action!=='read'){
        // A native route's completed 503 is a terminal response. Its
        // subsequent authorized read can confirm the persisted state. A
        // transport loss, or an unrelated 503, does not prove the write ended.
        currentAction.outcomeUnverified=!(
          e.httpStatus===503&&e.message==='Outcome uncertain; recheck group');
        currentAction.settled=!currentAction.outcomeUnverified;
        if(request===organizationRequest&&currentOrg===org&&!document.hidden&&
           !el('workspace').hidden&&!priceGroupUncertain.has(key))
          priceGroupUncertain.set(key,currentAction);
      }
      if(seq!==priceGroupActionRequest||request!==organizationRequest||currentOrg!==org||
         document.hidden||el('workspace').hidden||
         form.elements.namedItem('seller_id')?.value!==seller_id)return;
      if(!sameSelection()){
        // Never attach an old rejection or uncertain result to another Buyer
        // or Group selected while the original request was in flight.
        showPriceGroupStatus('Seçim değişti. Önceki işlemin sonucunu yalnız ilgili kayıtta kontrol edin.');
        return;
      }
      showPriceGroupStatus(e.uncertain?
        'Sonuç belirsiz. İşlemi tekrarlamadan önce kaydı kontrol edin.':
        'İşlem reddedildi; mağaza veya grup yetkisi doğrulanamadı.');
    }finally{
      if(!(action!=='read'&&priceGroupUncertain.get(key)===currentAction&&
           currentAction.outcomeUnverified))currentAction.settled=true;
      if(seq===priceGroupActionRequest){
        priceGroupActionPending=false;priceGroupCurrentAction=null;
        if(request===organizationRequest&&currentOrg===org&&!document.hidden&&
           form.elements.namedItem('seller_id')?.value===seller_id)
          for(const button of form.querySelectorAll('button'))button.disabled=false;
      }
    }
  };


  let renameRead=0,renamePending=false,renameUncertain=false;
  let renameTargetMustSelect=false;
  function clearStoreRename(preserveSelectedOwner=false){
    // A transient Store-list failure is not an Organization role change.
    // Only Organization switch/logout/concealment may discard that role.
    renameRead++;renameTargetMustSelect=false;
    if(!preserveSelectedOwner)selectedStoreOwner=false;
    renamePending=false;renameUncertain=false;
    el('store-rename-panel').hidden=true;
    el('store-rename-status').textContent='';
    el('store-rename-history').replaceChildren();
    clearOwnerPause();
    const form=el('store-rename-form');
    if(typeof form?.reset==='function')form.reset();
    const field=form?.elements&&typeof form.elements.namedItem==='function'?
      form.elements.namedItem('seller_id'):null;
    if(typeof field?.replaceChildren==='function')field.replaceChildren();
    const button=typeof form?.querySelector==='function'?
      form.querySelector('button[type=submit]'):null;
    if(button)button.disabled=true;
  }
  async function refreshStoreRename(org,request){
    const form=el('store-rename-form'),seller=form.elements.namedItem('seller_id').value;
    const seq=++renameRead,epoch=viewEpoch;
    if(!selectedStoreOwner||!org||!seller||document.hidden)return;
    const message=el('store-rename-status'),list=el('store-rename-history');
    message.textContent='Başvurular doğrulanıyor…';
    try{
      const data=await api('/organization/store-rename-requests?'+new URLSearchParams({
        organization_id:org,seller_id:seller
      }).toString());
      if(seq!==renameRead||epoch!==viewEpoch||request!==organizationRequest||
         org!==currentOrg||seller!==form.elements.namedItem('seller_id').value)return;
      if(data.organization_id!==org||data.seller_id!==seller||
         !Array.isArray(data.requests)||data.requests.length>10||
         data.requests.some(x=>!/^dasrn_[a-f0-9]{32}$/.test(x?.id)||
           !['pending_review','approving','approved','rejected','withdrawn'].includes(x?.status)||
           typeof x?.proposed_name!=='string'||typeof x?.proposed_handle!=='string'))
        throw Error('Talep bilgisi doğrulanamadı');
      renameUncertain=false;
      list.replaceChildren();
      for(const x of data.requests){
        const row=document.createElement('div'),item=document.createElement('p');
        item.textContent=x.proposed_name+' / '+x.proposed_handle+' — '+
          (x.status==='pending_review'?'Platform incelemesinde':
            x.status==='approving'?'Onay işlemi belirsiz; platform uzlaştırması gerekiyor':
            x.status==='withdrawn'?'Geri çekildi':x.status);
        row.append(item);
        if(x.status==='pending_review'){
          const cancel=document.createElement('button');
          cancel.type='button';cancel.textContent='Bekleyen talebi geri çek';
          cancel.setAttribute('aria-label',x.proposed_name+' değişiklik talebini geri çek');
          cancel.disabled=renamePending||renameUncertain;
          cancel.onclick=async()=>{
            if(renamePending||renameUncertain||document.hidden||!selectedStoreOwner||
               org!==currentOrg||seller!==form.elements.namedItem('seller_id').value||
               !confirm('Bu bekleyen mağaza adı değişikliği talebini geri çekmek istiyor musunuz?'))return;
            renamePending=true;
            cancel.disabled=true;form.querySelector('button[type=submit]').disabled=true;
            message.textContent='Talep geri çekiliyor…';
            try{
              const result=await api('/organization/store-rename-requests',{method:'POST',
                body:JSON.stringify({action:'withdraw',request_id:x.id,
                  organization_id:org,seller_id:seller})});
              if(seq!==renameRead||epoch!==viewEpoch||request!==organizationRequest||
                 currentOrg!==org||document.hidden)return;
              if(result.request_id!==x.id||result.seller_id!==seller||
                 result.status!=='withdrawn'){
                const err=Error('Geri çekme sonucu doğrulanamadı');
                err.uncertain=true;throw err;
              }
              renameUncertain=false;
              renamePending=false;
              // A fresh private GET is authoritative; no automatic second POST.
              await refreshStoreRename(org,request);
            }catch(error){
              if(epoch!==viewEpoch||request!==organizationRequest||currentOrg!==org||
                 document.hidden)return;
              renameUncertain=!!error.uncertain||error.httpStatus>=500;
              message.textContent=error.httpStatus===409?
                'Talep artık beklemede değil. Güncel durumu yenileyin.':
                'Sonuç belirsiz; işlemi tekrarlamayın. Talep geçmişini yenileyin.';
              // An uncertain write keeps the controls disabled until readback.
            }finally{renamePending=false;}
          };
          row.append(cancel);
        }
        list.append(row);
      }
      renameUncertain=false;
      const approving=data.requests.some(x=>x.status==='approving');
      const pending=approving||data.requests.some(x=>x.status==='pending_review');
      form.querySelector('button[type=submit]').disabled=renamePending||pending;
      message.textContent=approving?
        'Onay işleminin sonucu belirsiz. Yeni talep göndermeyin; platform uzlaştırması gerekir.':
        pending?'Mevcut talep incelemede; yeni talep oluşturulamaz.':
        'Yeni isim ve bağlantı için ayrı risk kabulüyle başvurabilirsiniz.';
    }catch{
      if(seq!==renameRead||request!==organizationRequest||org!==currentOrg)return;
      renameUncertain=true;list.replaceChildren();
      form.querySelector('button[type=submit]').disabled=true;
      message.textContent='Talep geçmişi doğrulanamadı. Başvuru göndermeden önce oturumu yeniden doğrulayın.';
    }
  }
  const renameForm=el('store-rename-form');
  if(renameForm?.elements&&typeof renameForm.elements.namedItem==='function')
    renameForm.elements.namedItem('seller_id').onchange=()=>{
      const selected=renameForm.elements.namedItem('seller_id').value;
      // Explicit Store switches never inherit the previous Store's name or
      // risk acknowledgement. A lost target requires a new manual choice.
      renameTargetMustSelect=!selected;
      renameRead++;renameUncertain=true;
      renameForm.elements.namedItem('name').value='';
      renameForm.elements.namedItem('handle').value='';
      renameForm.elements.namedItem('risk_acknowledged').checked=false;
      el('store-rename-history').replaceChildren();
      renameForm.querySelector('button[type=submit]').disabled=true;
      if(currentOrg&&selected)void refreshStoreRename(currentOrg,organizationRequest);
    };
  if(el('store-rename-refresh'))el('store-rename-refresh').onclick=()=>{
    if(currentOrg)void refreshStoreRename(currentOrg,organizationRequest);
  };
  if(el('store-rename-form'))el('store-rename-form').onsubmit=async event=>{
    event.preventDefault();const form=event.currentTarget,org=currentOrg;
    const request=organizationRequest,epoch=viewEpoch,seller=form.elements.namedItem('seller_id').value;
    if(!org||!selectedStoreOwner||el('store-rename-panel').hidden||document.hidden||
       renamePending||renameUncertain||!form.elements.namedItem('risk_acknowledged').checked)return;
    const id='dasrn_'+crypto.randomUUID().replace(/-/g,'');
    renamePending=true;const button=form.querySelector('button[type=submit]');button.disabled=true;
    try{
      const result=await api('/organization/store-rename-requests',{method:'POST',body:JSON.stringify({
        request_id:id,organization_id:org,seller_id:seller,
        name:form.elements.namedItem('name').value,handle:form.elements.namedItem('handle').value,
        risk_acknowledged:true,risk_version:'store-rename-risks-v2'
      })});
      if(request!==organizationRequest||epoch!==viewEpoch||org!==currentOrg)return;
      if(result.request_id!==id||result.status!=='pending_review'){
        const err=Error('Başvuru sonucu doğrulanamadı');err.uncertain=true;throw err;
      }
      form.elements.namedItem('risk_acknowledged').checked=false;
      el('store-rename-status').textContent='Talep kaydedildi; mağaza adı ve bağlantısı onaylanana kadar değişmedi.';
      void refreshStoreRename(org,request);
    }catch(e){
      if(request!==organizationRequest||epoch!==viewEpoch||org!==currentOrg)return;
      renameUncertain=!!e.uncertain;
      el('store-rename-status').textContent=e.uncertain?
        'Sonuç belirsiz; tekrar göndermeden önce talep geçmişini yenileyin.':
        'Başvuru reddedildi: '+e.message;
      if(!e.uncertain)button.disabled=false;
    }finally{renamePending=false;}
  };

  let ownerPauseRead=0,ownerPausePending=false,ownerPauseUncertain=false;
  let ownerPauseVersion=null,ownerPauseState=null;
  function clearOwnerPause(){
    ownerPauseRead++;ownerPauseVersion=null;ownerPauseState=null;`;
